use jgexpenses_domain::Problem;
use std::{path::Path, sync::Arc};

use axum::body::Bytes;
use object_store::{
    ClientOptions, Error, ObjectStore, ObjectStoreExt, RetryConfig, gcp::GoogleCloudStorageBuilder,
    local::LocalFileSystem, memory::InMemory, path::Path as ObjectPath, prefix::PrefixStore,
};

use crate::error::ApiError;

#[derive(Clone)]
pub struct ReceiptObjectStore(Arc<dyn ObjectStore>);

impl ReceiptObjectStore {
    /// The folder is created by the first upload, so a read-only disk does not stop startup.
    pub fn local(root: impl AsRef<Path>) -> Result<Self, Error> {
        let root = std::path::absolute(root).map_err(|e| Error::Generic {
            store: "receipts",
            source: e.into(),
        })?;
        let prefix = ObjectPath::from_absolute_path(root)?;
        Ok(Self(Arc::new(PrefixStore::new(
            LocalFileSystem::new(),
            prefix,
        ))))
    }

    pub fn memory() -> Self {
        Self(Arc::new(InMemory::new()))
    }

    /// Without a static token, credentials come from ADC or the GCE metadata server.
    pub fn gcs(bucket: &str, api_base: &str, static_token: Option<String>) -> Result<Self, Error> {
        // The local store rejects per-object attributes, so the type follows the key's suffix.
        let mut client = ClientOptions::new().with_allow_http(true);
        for (suffix, content_type) in super::RECEIPT_TYPES {
            client = client.with_content_type_for_suffix(suffix, content_type);
        }
        let mut builder = GoogleCloudStorageBuilder::new()
            .with_bucket_name(bucket)
            .with_base_url(api_base)
            .with_client_options(client)
            // Uploads run inside a request: the default would retry for up to 3 minutes.
            .with_retry(RetryConfig {
                max_retries: 2,
                ..RetryConfig::default()
            });
        if let Some(token) = static_token {
            builder = builder.with_bearer_token(token);
        }
        Ok(Self(Arc::new(builder.build()?)))
    }

    pub async fn put_object(&self, key: &str, bytes: Bytes) -> Result<(), ApiError> {
        self.0
            .put(&object_path(key)?, bytes.into())
            .await
            .map(drop)
            .map_err(store_error)
    }

    pub async fn get_object(&self, key: &str) -> Result<Bytes, ApiError> {
        let object = self.0.get(&object_path(key)?).await.map_err(store_error)?;
        object.bytes().await.map_err(store_error)
    }
}

/// `ObjectPath::parse` refuses `..` and empty segments but strips outer slashes.
fn object_path(key: &str) -> Result<ObjectPath, ApiError> {
    ObjectPath::parse(key)
        .ok()
        .filter(|path| !key.is_empty() && path.as_ref() == key)
        .ok_or_else(|| ApiError::BadRequest("invalid object key".into()))
}

fn store_error(err: Error) -> ApiError {
    match err {
        Error::NotFound { .. } => ApiError::NotFound(Problem::ReceiptNotFound.into()),
        err => ApiError::Internal(format!("receipt object store: {err}").into()),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    #[tokio::test]
    async fn local_object_store_round_trips_and_rejects_traversal() {
        let dir = std::env::temp_dir().join(format!("jgexpenses-test-{}", uuid::Uuid::now_v7()));
        let store = ReceiptObjectStore::local(&dir).unwrap();

        store
            .put_object("groups/g1/receipts/r1.txt", Bytes::from_static(b"hello"))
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
                .put_object("/abs/path", Bytes::from_static(&[1]))
                .await,
            Err(ApiError::BadRequest(_))
        ));
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    fn assert_gcs_req(bucket: &str, headers: &axum::http::HeaderMap) {
        assert_eq!(bucket, "test-receipts-bucket");
        // Not `assert_eq!`, which would print whatever credential was sent.
        assert!(
            headers.get("authorization").and_then(|v| v.to_str().ok())
                == Some("Bearer gcs-test-token"),
            "unexpected bearer token"
        );
    }

    async fn spawn_mock_gcs_server() -> (String, Arc<std::sync::atomic::AtomicUsize>) {
        use axum::{
            Json,
            extract::Path,
            http::{HeaderMap, StatusCode},
            routing::get,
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
                "/computeMetadata/v1/instance/service-accounts/default/token",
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
                "/{bucket}/{*key}",
                get(
                    move |Path((bucket, key)): Path<(String, String)>, headers: HeaderMap| async move {
                        assert_gcs_req(&bucket, &headers);
                        let meta = [
                            ("etag", "\"1\""),
                            ("last-modified", "Fri, 11 Dec 2026 12:00:00 GMT"),
                        ];
                        match get_objs.lock().unwrap().get(&key).cloned() {
                            Some(data) => (StatusCode::OK, meta, data),
                            None => (StatusCode::NOT_FOUND, meta, Vec::new()),
                        }
                    },
                )
                .put(
                    move |Path((bucket, key)): Path<(String, String)>,
                          headers: HeaderMap,
                          body: Bytes| async move {
                        assert_gcs_req(&bucket, &headers);
                        assert_eq!(
                            headers.get("content-type").and_then(|v| v.to_str().ok()),
                            Some("image/jpeg")
                        );
                        put_objs.lock().unwrap().insert(key, body.to_vec());
                        [("etag", "\"1\"")]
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

        let metadata_host = base_url.trim_start_matches("http://").to_owned();
        // An empty home hides the developer's own gcloud credentials.
        let home = std::env::temp_dir().join(format!("jgexpenses-home-{}", uuid::Uuid::now_v7()));
        temp_env::async_with_vars(
            [
                ("GCE_METADATA_HOST", Some(metadata_host)),
                ("HOME", Some(home.to_string_lossy().into_owned())),
            ],
            assert_gcs_round_trip(&base_url),
        )
        .await;
        // Token was cached after the first request.
        assert_eq!(token_hits.load(SeqCst), 1);
    }

    async fn assert_gcs_round_trip(base_url: &str) {
        let store = ReceiptObjectStore::gcs("test-receipts-bucket", base_url, None).unwrap();
        let key = "groups/g1/receipts/r1.jpg";
        store
            .put_object(key, Bytes::from_static(b"jpeg-bytes"))
            .await
            .unwrap();
        let fetched = store.get_object(key).await.unwrap();
        assert_eq!(fetched.as_ref(), b"jpeg-bytes");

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
