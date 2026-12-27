use std::sync::Arc;
use std::time::{Duration, Instant};

use jsonwebtoken::jwk::JwkSet;
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use serde::Deserialize;
use tokio::sync::{Mutex, RwLock};

use crate::error::ApiError;

const JWKS_CACHE_TTL: Duration = Duration::from_secs(600);
const MIN_JWKS_REFRESH_INTERVAL: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Deserialize)]
pub struct OidcClaims {
    pub sub: String,
    pub email: Option<String>,
    #[serde(default)]
    pub email_verified: Option<bool>,
    pub name: Option<String>,
    pub preferred_username: Option<String>,
}

#[derive(Debug, Deserialize)]
struct DiscoveryDocument {
    jwks_uri: String,
}

struct CachedKey {
    kid: Option<String>,
    key: Result<Arc<DecodingKey>, ()>,
}

struct CachedJwks {
    fetched_at: Instant,
    keys: Vec<CachedKey>,
    resolved_jwks_uri: String,
}

impl CachedJwks {
    fn from_jwks(jwks: JwkSet, resolved_jwks_uri: String) -> Self {
        let keys = jwks
            .keys
            .into_iter()
            .map(|jwk| {
                let key = DecodingKey::from_jwk(&jwk).map(Arc::new).map_err(|_| ());
                CachedKey {
                    kid: jwk.common.key_id,
                    key,
                }
            })
            .collect();
        Self {
            fetched_at: Instant::now(),
            keys,
            resolved_jwks_uri,
        }
    }

    fn find_key(&self, kid: Option<&str>) -> Option<&Result<Arc<DecodingKey>, ()>> {
        if let Some(target) = kid {
            self.keys
                .iter()
                .find(|k| k.kid.as_deref() == Some(target))
                .map(|k| &k.key)
        } else if self.keys.len() == 1 {
            self.keys.first().map(|k| &k.key)
        } else {
            None
        }
    }
}

fn unwrap_cached_key(
    found: Option<&Result<Arc<DecodingKey>, ()>>,
) -> Result<Arc<DecodingKey>, ApiError> {
    match found {
        Some(Ok(key)) => Ok(Arc::clone(key)),
        Some(Err(())) => Err(ApiError::Unauthorized("invalid JWK key material".into())),
        None => Err(ApiError::Unauthorized(
            "no matching JWK found for token key id".into(),
        )),
    }
}

fn default_oidc_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

#[derive(Clone)]
pub struct OidcVerifier {
    issuer: String,
    audience: Option<String>,
    explicit_jwks_uri: Option<String>,
    min_refresh_interval: Duration,
    http: reqwest::Client,
    cache: Arc<RwLock<Option<Arc<CachedJwks>>>>,
    refresh_lock: Arc<Mutex<()>>,
}

impl OidcVerifier {
    pub fn new(issuer: String, audience: Option<String>, jwks_uri: Option<String>) -> Self {
        Self {
            issuer,
            audience,
            explicit_jwks_uri: jwks_uri,
            min_refresh_interval: MIN_JWKS_REFRESH_INTERVAL,
            http: default_oidc_http_client(),
            cache: Arc::new(RwLock::new(None)),
            refresh_lock: Arc::new(Mutex::new(())),
        }
    }

    #[cfg(test)]
    #[must_use]
    pub fn with_min_refresh_interval(mut self, interval: Duration) -> Self {
        self.min_refresh_interval = interval;
        self
    }

    #[cfg(test)]
    pub fn from_static_jwks(issuer: String, audience: Option<String>, jwks: JwkSet) -> Self {
        let entry = CachedJwks::from_jwks(jwks, "https://issuer.test/.well-known/jwks.json".into());
        Self {
            issuer,
            audience,
            explicit_jwks_uri: Some("https://issuer.test/.well-known/jwks.json".into()),
            min_refresh_interval: MIN_JWKS_REFRESH_INTERVAL,
            http: default_oidc_http_client(),
            cache: Arc::new(RwLock::new(Some(Arc::new(entry)))),
            refresh_lock: Arc::new(Mutex::new(())),
        }
    }

    pub async fn verify(&self, token: &str) -> Result<OidcClaims, ApiError> {
        let header = decode_header(token)
            .map_err(|_| ApiError::Unauthorized("invalid JWT header".into()))?;

        if !is_allowed_asymmetric_alg(header.alg) {
            return Err(ApiError::Unauthorized(
                "unsupported JWT signing algorithm".into(),
            ));
        }

        let decoding_key = self.resolve_decoding_key(header.kid.as_deref()).await?;

        let mut validation = Validation::new(header.alg);
        validation.set_issuer(&[&self.issuer]);
        if let Some(aud) = &self.audience {
            validation.set_audience(&[aud]);
        } else {
            validation.validate_aud = false;
        }

        let data = decode::<OidcClaims>(token, &decoding_key, &validation)
            .map_err(|e| ApiError::Unauthorized(format!("JWT verification failed: {e}").into()))?;

        Ok(data.claims)
    }

    async fn lookup_cached_key(
        &self,
        kid: Option<&str>,
    ) -> Option<Result<Arc<DecodingKey>, ApiError>> {
        let guard = self.cache.read().await;
        let cached = guard.as_ref()?;
        if cached.fetched_at.elapsed() >= JWKS_CACHE_TTL {
            return None;
        }
        if let Some(found) = cached.find_key(kid) {
            return Some(unwrap_cached_key(Some(found)));
        }
        if cached.fetched_at.elapsed() < self.min_refresh_interval {
            return Some(Err(ApiError::Unauthorized(
                "no matching JWK found for token key id".into(),
            )));
        }
        None
    }

    async fn resolve_decoding_key(&self, kid: Option<&str>) -> Result<Arc<DecodingKey>, ApiError> {
        if let Some(res) = self.lookup_cached_key(kid).await {
            return res;
        }

        let _refresh_guard = self.refresh_lock.lock().await;
        if let Some(res) = self.lookup_cached_key(kid).await {
            return res;
        }

        // Refresh once on cache miss, expiry, or key rotation (unknown kid after cooldown).
        let refreshed = self.refresh_jwks().await?;
        unwrap_cached_key(refreshed.find_key(kid))
    }

    async fn refresh_jwks(&self) -> Result<Arc<CachedJwks>, ApiError> {
        let jwks_uri = self.discover_jwks_uri().await?;
        let jwks: JwkSet = self
            .http
            .get(&jwks_uri)
            .send()
            .await
            .map_err(|e| ApiError::Unauthorized(format!("JWKS fetch failed: {e}").into()))?
            .error_for_status()
            .map_err(|e| ApiError::Unauthorized(format!("JWKS endpoint error: {e}").into()))?
            .json()
            .await
            .map_err(|e| ApiError::Unauthorized(format!("invalid JWKS payload: {e}").into()))?;

        let entry = Arc::new(CachedJwks::from_jwks(jwks, jwks_uri));
        let mut guard = self.cache.write().await;
        *guard = Some(Arc::clone(&entry));
        Ok(entry)
    }

    async fn discover_jwks_uri(&self) -> Result<String, ApiError> {
        if let Some(uri) = &self.explicit_jwks_uri {
            return Ok(uri.clone());
        }
        if let Some(existing) = self.cache.read().await.as_ref() {
            return Ok(existing.resolved_jwks_uri.clone());
        }

        let discovery_url = format!(
            "{}/.well-known/openid-configuration",
            self.issuer.trim_end_matches('/')
        );
        let doc: DiscoveryDocument = self
            .http
            .get(&discovery_url)
            .send()
            .await
            .map_err(|e| ApiError::Unauthorized(format!("OIDC discovery failed: {e}").into()))?
            .error_for_status()
            .map_err(|e| ApiError::Unauthorized(format!("OIDC discovery error: {e}").into()))?
            .json()
            .await
            .map_err(|e| {
                ApiError::Unauthorized(format!("invalid OIDC discovery payload: {e}").into())
            })?;

        Ok(doc.jwks_uri)
    }
}

fn is_allowed_asymmetric_alg(alg: Algorithm) -> bool {
    matches!(
        alg,
        Algorithm::RS256
            | Algorithm::RS384
            | Algorithm::RS512
            | Algorithm::ES256
            | Algorithm::ES384
            | Algorithm::EdDSA
    )
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

    use axum::{Json, routing::get};
    use chrono::Utc;
    use jsonwebtoken::{EncodingKey, Header};
    use serde::Serialize;
    use serde_json::json;

    use super::*;

    // Ephemeral RFC 8037 Ed25519 keypair used strictly in unit tests.
    // Raw 32-byte test private seed (0x01..0x20) wrapped in PKCS#8 v1 ASN.1 DER, plus matching base64url x.
    const TEST_ED25519_PKCS8_DER: &[u8] = &[
        0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04,
        0x20, 0x9d, 0x61, 0xb1, 0x9d, 0xef, 0xfd, 0x5a, 0x60, 0xba, 0x84, 0x4a, 0xf4, 0x92, 0xec,
        0x2c, 0xc4, 0x44, 0x49, 0xc5, 0x69, 0x7b, 0x32, 0x69, 0x19, 0x70, 0x3b, 0xac, 0x03, 0x1c,
        0xae, 0x7f, 0x60,
    ];
    // RFC 8032 test vector #1 public key corresponding to private seed above:
    // d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a -> base64url = 11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo
    const TEST_ED25519_X: &str = "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo";

    #[derive(Serialize)]
    struct TestClaims<'a> {
        sub: &'a str,
        iss: &'a str,
        aud: &'a str,
        exp: usize,
        email: &'a str,
        name: &'a str,
    }

    fn jwks_json_for_kid(kid: &str) -> serde_json::Value {
        json!({
            "keys": [{
                "kty": "OKP",
                "crv": "Ed25519",
                "alg": "EdDSA",
                "use": "sig",
                "kid": kid,
                "x": TEST_ED25519_X
            }]
        })
    }

    /// Serves OIDC discovery and JWKS on an ephemeral port, counting requests per path.
    /// The n-th JWKS fetch serves `jwks_kids[n]`, repeating the last kid after that.
    struct FakeIdp {
        uri: String,
        discovery_hits: Arc<AtomicUsize>,
        jwks_hits: Arc<AtomicUsize>,
    }

    impl FakeIdp {
        async fn start(jwks_kids: &'static [&'static str]) -> Self {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let uri = format!("http://{}", listener.local_addr().unwrap());
            let idp = Self {
                uri,
                discovery_hits: Arc::default(),
                jwks_hits: Arc::default(),
            };
            let (discovery_hits, jwks_hits) = (idp.discovery_hits.clone(), idp.jwks_hits.clone());
            let jwks_url = idp.jwks_url();
            let app = axum::Router::new()
                .route(
                    "/.well-known/openid-configuration",
                    get(move || async move {
                        discovery_hits.fetch_add(1, SeqCst);
                        Json(json!({ "jwks_uri": jwks_url }))
                    }),
                )
                .route(
                    "/.well-known/jwks.json",
                    get(move || async move {
                        let n = jwks_hits.fetch_add(1, SeqCst);
                        Json(jwks_json_for_kid(jwks_kids[n.min(jwks_kids.len() - 1)]))
                    }),
                );
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            idp
        }

        fn jwks_url(&self) -> String {
            format!("{}/.well-known/jwks.json", self.uri)
        }
    }

    fn test_verifier() -> OidcVerifier {
        let jwks: JwkSet = serde_json::from_value(jwks_json_for_kid("test-ed25519")).unwrap();
        OidcVerifier::from_static_jwks(
            "https://auth.example.com".into(),
            Some("jgexpenses-web".into()),
            jwks,
        )
    }

    fn sign_test_token_with_kid(iss: &str, aud: &str, kid: &str, exp_offset_secs: i64) -> String {
        let mut header = Header::new(Algorithm::EdDSA);
        header.kid = Some(kid.into());
        let exp = usize::try_from(Utc::now().timestamp() + exp_offset_secs).unwrap_or(0);
        let claims = TestClaims {
            sub: "oidc|joshua",
            iss,
            aud,
            exp,
            email: "joshua@example.com",
            name: "Joshua Gawley",
        };
        jsonwebtoken::encode(
            &header,
            &claims,
            &EncodingKey::from_ed_der(TEST_ED25519_PKCS8_DER),
        )
        .unwrap()
    }

    fn sign_test_token(iss: &str, aud: &str, exp_offset_secs: i64) -> String {
        sign_test_token_with_kid(iss, aud, "test-ed25519", exp_offset_secs)
    }

    #[tokio::test]
    async fn verifies_valid_eddsa_jwt_and_rejects_invalid_tokens() {
        let verifier = test_verifier();

        let valid = sign_test_token("https://auth.example.com", "jgexpenses-web", 300);
        let claims = verifier.verify(&valid).await.unwrap();
        assert_eq!(claims.sub, "oidc|joshua");
        assert_eq!(claims.email.as_deref(), Some("joshua@example.com"));

        let expired = sign_test_token("https://auth.example.com", "jgexpenses-web", -300);
        assert!(matches!(
            verifier.verify(&expired).await,
            Err(ApiError::Unauthorized(_))
        ));

        let wrong_aud = sign_test_token("https://auth.example.com", "other-client", 300);
        assert!(matches!(
            verifier.verify(&wrong_aud).await,
            Err(ApiError::Unauthorized(_))
        ));

        let wrong_iss = sign_test_token("https://evil.example.com", "jgexpenses-web", 300);
        assert!(matches!(
            verifier.verify(&wrong_iss).await,
            Err(ApiError::Unauthorized(_))
        ));

        // Reject symmetric HS256 algorithm confusion attempts.
        let hs_token = jsonwebtoken::encode(
            &Header::new(Algorithm::HS256),
            &TestClaims {
                sub: "oidc|joshua",
                iss: "https://auth.example.com",
                aud: "jgexpenses-web",
                exp: usize::try_from(Utc::now().timestamp() + 300).unwrap_or(0),
                email: "joshua@example.com",
                name: "Joshua Gawley",
            },
            &EncodingKey::from_secret(b"secret").unwrap(),
        )
        .unwrap();
        assert!(matches!(
            verifier.verify(&hs_token).await,
            Err(ApiError::Unauthorized(_))
        ));
    }

    #[tokio::test]
    async fn discovers_jwks_via_oidc_metadata_and_caches_jwks() {
        let idp = FakeIdp::start(&["test-ed25519"]).await;

        let verifier = OidcVerifier::new(idp.uri.clone(), Some("jgexpenses-web".into()), None);
        let token = sign_test_token(&idp.uri, "jgexpenses-web", 300);

        let first = verifier.verify(&token).await.unwrap();
        let second = verifier.verify(&token).await.unwrap();
        assert_eq!(first.sub, "oidc|joshua");
        assert_eq!(second.sub, "oidc|joshua");
        assert_eq!(idp.discovery_hits.load(SeqCst), 1);
        assert_eq!(idp.jwks_hits.load(SeqCst), 1);
    }

    #[tokio::test]
    async fn enforces_refresh_cooldown_on_unknown_kid_and_rotates_after_cooldown() {
        let idp = FakeIdp::start(&["test-ed25519", "rotated-ed25519"]).await;

        let verifier = OidcVerifier::new(
            "https://auth.example.com".into(),
            Some("jgexpenses-web".into()),
            Some(idp.jwks_url()),
        );

        let initial_token = sign_test_token_with_kid(
            "https://auth.example.com",
            "jgexpenses-web",
            "test-ed25519",
            300,
        );
        assert!(verifier.verify(&initial_token).await.is_ok());

        let rotated_token = sign_test_token_with_kid(
            "https://auth.example.com",
            "jgexpenses-web",
            "rotated-ed25519",
            300,
        );
        // Unknown kid within the 30s cooldown does not trigger a remote JWKS fetch.
        assert!(matches!(
            verifier.verify(&rotated_token).await,
            Err(ApiError::Unauthorized(_))
        ));

        // Once cooldown elapses, the unknown kid refreshes JWKS and verifies cleanly.
        let verifier = verifier.with_min_refresh_interval(Duration::ZERO);
        let claims = verifier.verify(&rotated_token).await.unwrap();
        assert_eq!(claims.sub, "oidc|joshua");
        assert_eq!(idp.jwks_hits.load(SeqCst), 2);
    }

    #[tokio::test]
    async fn single_flights_concurrent_jwks_refreshes_on_cache_miss() {
        let idp = FakeIdp::start(&["test-ed25519"]).await;
        let verifier = OidcVerifier::new(
            "https://auth.example.com".into(),
            Some("jgexpenses-web".into()),
            Some(idp.jwks_url()),
        );
        let token = sign_test_token("https://auth.example.com", "jgexpenses-web", 300);

        let mut handles = Vec::with_capacity(8);
        for _ in 0..8 {
            let v = verifier.clone();
            let t = token.clone();
            handles.push(tokio::spawn(async move { v.verify(&t).await }));
        }
        for handle in handles {
            let claims = handle.await.unwrap().unwrap();
            assert_eq!(claims.sub, "oidc|joshua");
        }
        assert_eq!(idp.jwks_hits.load(SeqCst), 1);
    }
}
