use std::{
    collections::HashMap,
    fmt::Write as _,
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
    time::{Duration, Instant},
};

use axum::body::Bytes;
use serde::Deserialize;

use crate::{error::ApiError, ports::ObjectStore};

const GCS_TOKEN_REFRESH_MARGIN: Duration = Duration::from_secs(60);

#[derive(Clone)]
struct CachedGcsToken {
    access_token: String,
    expires_at: Instant,
}

#[derive(Deserialize)]
struct GcsMetadataTokenResponse {
    access_token: String,
    #[serde(default = "default_gcs_token_ttl")]
    expires_in: u64,
}

const fn default_gcs_token_ttl() -> u64 {
    3600
}

#[derive(Clone)]
pub struct GcsObjectStore {
    http: reqwest::Client,
    bucket: String,
    api_base: String,
    static_token: Option<String>,
    metadata_url: String,
    token_cache: Arc<tokio::sync::RwLock<Option<CachedGcsToken>>>,
    refresh_lock: Arc<tokio::sync::Mutex<()>>,
}

impl GcsObjectStore {
    fn new(
        bucket: String,
        api_base: &str,
        static_token: Option<String>,
        metadata_url: String,
    ) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            http,
            bucket,
            api_base: api_base.trim_end_matches('/').to_owned(),
            static_token,
            metadata_url,
            token_cache: Arc::new(tokio::sync::RwLock::new(None)),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
        }
    }

    async fn read_cached_token(&self) -> Option<String> {
        let guard = self.token_cache.read().await;
        let cached = guard.as_ref()?;
        (Instant::now() < cached.expires_at).then(|| cached.access_token.clone())
    }

    async fn bearer_token(&self) -> Result<String, ApiError> {
        if let Some(token) = &self.static_token {
            return Ok(token.clone());
        }
        if let Some(token) = self.read_cached_token().await {
            return Ok(token);
        }

        let _refresh_guard = self.refresh_lock.lock().await;
        if let Some(token) = self.read_cached_token().await {
            return Ok(token);
        }

        let resp = self
            .http
            .get(&self.metadata_url)
            .header("Metadata-Flavor", "Google")
            .send()
            .await
            .map_err(|e| ApiError::Internal(format!("GCS metadata token fetch failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(ApiError::Internal(format!(
                "GCS metadata token endpoint returned HTTP {}",
                resp.status()
            )));
        }
        let payload: GcsMetadataTokenResponse = resp
            .json()
            .await
            .map_err(|e| ApiError::Internal(format!("decode GCS metadata token: {e}")))?;
        let ttl = Duration::from_secs(payload.expires_in)
            .saturating_sub(GCS_TOKEN_REFRESH_MARGIN)
            .max(Duration::from_secs(1));
        let token = payload.access_token;
        *self.token_cache.write().await = Some(CachedGcsToken {
            access_token: token.clone(),
            expires_at: Instant::now() + ttl,
        });
        Ok(token)
    }

    async fn put_object(
        &self,
        key: &str,
        bytes: Bytes,
        content_type: &str,
    ) -> Result<(), ApiError> {
        let token = self.bearer_token().await?;
        let encoded_bucket = percent_encode_component(&self.bucket);
        let encoded_key = percent_encode_component(key);
        let url = format!(
            "{}/upload/storage/v1/b/{encoded_bucket}/o?uploadType=media&name={encoded_key}",
            self.api_base
        );
        let resp = self
            .http
            .post(url)
            .bearer_auth(token)
            .header(reqwest::header::CONTENT_TYPE, content_type)
            .body(bytes)
            .send()
            .await
            .map_err(|e| ApiError::Internal(format!("GCS upload request failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(ApiError::Internal(format!(
                "GCS upload returned HTTP {}",
                resp.status()
            )));
        }
        Ok(())
    }

    async fn get_object(&self, key: &str) -> Result<Bytes, ApiError> {
        let token = self.bearer_token().await?;
        let encoded_bucket = percent_encode_component(&self.bucket);
        let encoded_key = percent_encode_component(key);
        let url = format!(
            "{}/storage/v1/b/{encoded_bucket}/o/{encoded_key}?alt=media",
            self.api_base
        );
        let resp = self
            .http
            .get(url)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|e| ApiError::Internal(format!("GCS download request failed: {e}")))?;
        let status = resp.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err(ApiError::NotFound("receipt object not found".into()));
        }
        if !status.is_success() {
            return Err(ApiError::Internal(format!(
                "GCS download returned HTTP {status}"
            )));
        }
        resp.bytes()
            .await
            .map_err(|e| ApiError::Internal(format!("read GCS response body: {e}")))
    }
}

fn percent_encode_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if matches!(
            byte,
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~'
        ) {
            out.push(char::from(byte));
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

#[derive(Clone)]
pub enum ReceiptObjectStore {
    Local { root: PathBuf },
    Memory(Arc<RwLock<HashMap<String, Bytes>>>),
    Gcs(GcsObjectStore),
}

impl ReceiptObjectStore {
    pub fn local(root: impl Into<PathBuf>) -> Self {
        Self::Local { root: root.into() }
    }

    pub fn memory() -> Self {
        Self::Memory(Arc::new(RwLock::new(HashMap::new())))
    }

    pub fn gcs(
        bucket: String,
        api_base: &str,
        static_token: Option<String>,
        metadata_url: String,
    ) -> Self {
        Self::Gcs(GcsObjectStore::new(
            bucket,
            api_base,
            static_token,
            metadata_url,
        ))
    }

    fn resolve_safe_path(root: &Path, key: &str) -> Result<PathBuf, ApiError> {
        if key.is_empty()
            || key.starts_with('/')
            || key.contains('\\')
            || key.contains('\0')
            || key
                .split('/')
                .any(|seg| seg.is_empty() || seg == "." || seg == "..")
        {
            return Err(ApiError::BadRequest("invalid object key".into()));
        }
        Ok(root.join(key))
    }
}

impl ObjectStore for ReceiptObjectStore {
    async fn put_object(
        &self,
        key: &str,
        bytes: Bytes,
        content_type: &str,
    ) -> Result<(), ApiError> {
        match self {
            Self::Local { root } => {
                let path = Self::resolve_safe_path(root, key)?;
                if let Some(parent) = path.parent() {
                    tokio::fs::create_dir_all(parent)
                        .await
                        .map_err(|e| ApiError::Internal(format!("create receipt dir: {e}")))?;
                }
                tokio::fs::write(&path, &bytes)
                    .await
                    .map_err(|e| ApiError::Internal(format!("write receipt object: {e}")))
            }
            Self::Memory(map) => {
                Self::resolve_safe_path(Path::new("."), key)?;
                let mut guard = map
                    .write()
                    .map_err(|_| ApiError::Internal("receipt store lock poisoned".into()))?;
                guard.insert(key.to_owned(), bytes);
                Ok(())
            }
            Self::Gcs(gcs) => {
                Self::resolve_safe_path(Path::new("."), key)?;
                gcs.put_object(key, bytes, content_type).await
            }
        }
    }

    async fn get_object(&self, key: &str) -> Result<Bytes, ApiError> {
        match self {
            Self::Local { root } => {
                let path = Self::resolve_safe_path(root, key)?;
                tokio::fs::read(&path).await.map(Bytes::from).map_err(|e| {
                    if e.kind() == std::io::ErrorKind::NotFound {
                        ApiError::NotFound("receipt object not found".into())
                    } else {
                        ApiError::Internal(format!("read receipt object: {e}"))
                    }
                })
            }
            Self::Memory(map) => {
                Self::resolve_safe_path(Path::new("."), key)?;
                let guard = map
                    .read()
                    .map_err(|_| ApiError::Internal("receipt store lock poisoned".into()))?;
                guard
                    .get(key)
                    .cloned()
                    .ok_or_else(|| ApiError::NotFound("receipt object not found".into()))
            }
            Self::Gcs(gcs) => {
                Self::resolve_safe_path(Path::new("."), key)?;
                gcs.get_object(key).await
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn local_object_store_round_trips_and_rejects_traversal() {
        let dir = std::env::temp_dir().join(format!("jgexpenses-test-{}", uuid::Uuid::now_v7()));
        let store = ReceiptObjectStore::local(&dir);

        store
            .put_object(
                "groups/g1/receipts/r1.txt",
                Bytes::from_static(b"hello"),
                "text/plain",
            )
            .await
            .unwrap();
        let bytes = store.get_object("groups/g1/receipts/r1.txt").await.unwrap();
        assert_eq!(bytes.as_ref(), b"hello");

        assert!(matches!(
            store.get_object("../etc/passwd").await,
            Err(ApiError::BadRequest(_))
        ));
        assert!(matches!(
            store
                .put_object("/abs/path", Bytes::from_static(&[1]), "image/jpeg")
                .await,
            Err(ApiError::BadRequest(_))
        ));
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    fn assert_gcs_req(bucket: &str, headers: &axum::http::HeaderMap) {
        assert_eq!(bucket, "test-receipts-bucket");
        assert_eq!(
            headers.get("authorization").and_then(|v| v.to_str().ok()),
            Some("Bearer gcs-test-token")
        );
    }

    async fn spawn_mock_gcs_server() -> (String, Arc<std::sync::atomic::AtomicUsize>) {
        use axum::{
            Json,
            extract::Path,
            http::{HeaderMap, StatusCode, Uri},
            routing::{get, post},
        };
        use std::sync::{
            Mutex,
            atomic::{AtomicUsize, Ordering::SeqCst},
        };

        let token_hits = Arc::new(AtomicUsize::new(0));
        let objects: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::new(Mutex::new(HashMap::new()));
        let (hits_srv, put_objs, get_objs) = (token_hits.clone(), objects.clone(), objects);

        let app = axum::Router::new()
            .route(
                "/metadata/token",
                get(move |headers: HeaderMap| async move {
                    assert_eq!(
                        headers.get("metadata-flavor").and_then(|v| v.to_str().ok()),
                        Some("Google")
                    );
                    hits_srv.fetch_add(1, SeqCst);
                    Json(
                        serde_json::json!({ "access_token": "gcs-test-token", "expires_in": 3600 }),
                    )
                }),
            )
            .route(
                "/upload/storage/v1/b/{bucket}/o",
                post(
                    move |Path(bucket): Path<String>, uri: Uri, headers: HeaderMap, body: Bytes| {
                        let objs = put_objs.clone();
                        async move {
                            assert_gcs_req(&bucket, &headers);
                            assert_eq!(
                                headers.get("content-type").and_then(|v| v.to_str().ok()),
                                Some("image/jpeg")
                            );
                            let name = uri
                                .query()
                                .unwrap_or("")
                                .split('&')
                                .find_map(|p| p.strip_prefix("name="))
                                .unwrap()
                                .replace("%2F", "/");
                            objs.lock().unwrap().insert(name, body.to_vec());
                            StatusCode::OK
                        }
                    },
                ),
            )
            .route(
                "/storage/v1/b/{bucket}/o/{key}",
                get(
                    move |Path((bucket, key)): Path<(String, String)>, headers: HeaderMap| {
                        let objs = get_objs.clone();
                        async move {
                            assert_gcs_req(&bucket, &headers);
                            match objs.lock().unwrap().get(&key).cloned() {
                                Some(data) => (StatusCode::OK, data),
                                None => (StatusCode::NOT_FOUND, Vec::new()),
                            }
                        }
                    },
                ),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base_url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (base_url, token_hits)
    }

    #[tokio::test]
    async fn gcs_object_store_fetches_and_caches_metadata_token_and_round_trips() {
        use std::sync::atomic::Ordering::SeqCst;

        let (base_url, token_hits) = spawn_mock_gcs_server().await;

        let store = ReceiptObjectStore::gcs(
            "test-receipts-bucket".into(),
            &base_url,
            None,
            format!("{base_url}/metadata/token"),
        );

        let key = "groups/g1/receipts/r1.jpg";
        store
            .put_object(key, Bytes::from_static(b"jpeg-bytes"), "image/jpeg")
            .await
            .unwrap();
        let fetched = store.get_object(key).await.unwrap();
        assert_eq!(fetched.as_ref(), b"jpeg-bytes");
        // Token was cached after the first request.
        assert_eq!(token_hits.load(SeqCst), 1);

        assert!(matches!(
            store.get_object("groups/g1/receipts/missing.jpg").await,
            Err(ApiError::NotFound(_))
        ));
        assert!(matches!(
            store.get_object("../etc/passwd").await,
            Err(ApiError::BadRequest(_))
        ));
    }
}
