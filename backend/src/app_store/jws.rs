use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{
    Engine as _,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use rustls_pki_types::{CertificateDer, TrustAnchor, UnixTime};
use serde::Deserialize;
use thiserror::Error;
use webpki::{
    EndEntityCert, ExtendedKeyUsageValidator, KeyPurposeIdIter, anchor_from_trusted_cert,
    aws_lc_rs as webpki_algs,
};

use crate::error::ApiError;

use super::{
    der::{self, APPLE_LEAF_MARKER_OID, APPLE_WWDR_INTERMEDIATE_OID},
    types::{
        AppStoreEnvironment, JwsRenewalInfoDecodedPayload, JwsTransactionDecodedPayload,
        ResponseBodyV2DecodedPayload, VerifiedNotification,
    },
};

/// Official Apple Root CA - G3 (ECDSA P-384, valid 2014–2039).
pub const APPLE_ROOT_CA_G3_DER: &[u8] = include_bytes!("../../certs/AppleRootCA-G3.cer");

struct AnyExtendedKeyUsage;

impl ExtendedKeyUsageValidator for AnyExtendedKeyUsage {
    fn validate(&self, iter: KeyPurposeIdIter<'_, '_>) -> Result<(), webpki::Error> {
        // Still iterate so a malformed EKU extension is rejected if present.
        for oid in iter {
            let _ = oid?;
        }
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
struct JwsHeader {
    alg: String,
    #[serde(default)]
    x5c: Vec<String>,
    #[serde(default)]
    crit: Vec<String>,
}

#[derive(Debug, Error)]
enum VerifyError {
    #[error("invalid JWS structure")]
    InvalidStructure,
    #[error("unsupported JWS algorithm: {0}")]
    UnsupportedAlgorithm(String),
    #[error("unsupported critical JWS header")]
    UnsupportedCrit,
    #[error("invalid x5c certificate chain length: {0}")]
    InvalidChainLength(usize),
    #[error("invalid base64 encoding")]
    InvalidBase64,
    #[error("invalid JSON payload: {0}")]
    InvalidJson(String),
    #[error("invalid DER certificate or signature: {0}")]
    InvalidDer(String),
    #[error("missing required Apple certificate extension OID")]
    MissingAppleOid,
    #[error("certificate chain or signature verification failed: {0}")]
    Crypto(String),
}

struct ParsedJws<'a> {
    header: &'a str,
    payload: &'a str,
    signature: &'a str,
}

fn split_compact_jws(token: &str) -> Result<ParsedJws<'_>, VerifyError> {
    let mut parts = token.split('.');
    let (Some(header), Some(payload), Some(signature), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(VerifyError::InvalidStructure);
    };
    Ok(ParsedJws {
        header,
        payload,
        signature,
    })
}

fn decode_and_validate_chain(header: &JwsHeader) -> Result<(Vec<u8>, Vec<u8>), VerifyError> {
    if header.alg != "ES256" {
        return Err(VerifyError::UnsupportedAlgorithm(header.alg.clone()));
    }
    if !header.crit.is_empty() {
        return Err(VerifyError::UnsupportedCrit);
    }
    if header.x5c.len() != 3 {
        return Err(VerifyError::InvalidChainLength(header.x5c.len()));
    }
    let leaf_der = STANDARD
        .decode(&header.x5c[0])
        .map_err(|_| VerifyError::InvalidBase64)?;
    let intermediate_der = STANDARD
        .decode(&header.x5c[1])
        .map_err(|_| VerifyError::InvalidBase64)?;
    // Validate the supplied root is well-formed base64, but never trust it as a root anchor.
    STANDARD
        .decode(&header.x5c[2])
        .map_err(|_| VerifyError::InvalidBase64)?;

    let leaf_has_oid = der::has_extension_oid(&leaf_der, APPLE_LEAF_MARKER_OID)
        .map_err(|e| VerifyError::InvalidDer(e.to_string()))?;
    if !leaf_has_oid {
        return Err(VerifyError::MissingAppleOid);
    }
    let int_has_oid = der::has_extension_oid(&intermediate_der, APPLE_WWDR_INTERMEDIATE_OID)
        .map_err(|e| VerifyError::InvalidDer(e.to_string()))?;
    if !int_has_oid {
        return Err(VerifyError::MissingAppleOid);
    }
    Ok((leaf_der, intermediate_der))
}

fn effective_verification_time(payload_json: &serde_json::Value) -> UnixTime {
    let signed_ms = payload_json
        .get("signedDate")
        .and_then(serde_json::Value::as_i64);
    if let Some(ms) = signed_ms
        && ms > 0
        && let Ok(secs) = u64::try_from(ms / 1_000)
    {
        return UnixTime::since_unix_epoch(Duration::from_secs(secs));
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    UnixTime::since_unix_epoch(now)
}

/// Cryptographic verifier for Apple App Store Server Notifications V2 JWS payloads.
#[derive(Debug, Clone)]
pub struct AppStoreVerifier {
    root_certs_der: Vec<Vec<u8>>,
    bundle_id: String,
    app_apple_id: Option<i64>,
}

impl AppStoreVerifier {
    /// Creates a verifier pinned to the bundled Apple Root CA - G3 certificate.
    pub fn new(bundle_id: String, app_apple_id: Option<i64>) -> Self {
        Self {
            root_certs_der: vec![APPLE_ROOT_CA_G3_DER.to_vec()],
            bundle_id,
            app_apple_id,
        }
    }

    #[cfg(test)]
    pub fn with_root_certs(
        root_certs_der: Vec<Vec<u8>>,
        bundle_id: String,
        app_apple_id: Option<i64>,
    ) -> Self {
        Self {
            root_certs_der,
            bundle_id,
            app_apple_id,
        }
    }

    pub fn bundle_id(&self) -> &str {
        &self.bundle_id
    }

    fn verify_jws_raw(&self, token: &str) -> Result<serde_json::Value, VerifyError> {
        let parsed = split_compact_jws(token)?;
        let header_bytes = URL_SAFE_NO_PAD
            .decode(parsed.header)
            .map_err(|_| VerifyError::InvalidBase64)?;
        let header: JwsHeader = serde_json::from_slice(&header_bytes)
            .map_err(|e| VerifyError::InvalidJson(e.to_string()))?;
        let (leaf_der, intermediate_der) = decode_and_validate_chain(&header)?;

        let payload_bytes = URL_SAFE_NO_PAD
            .decode(parsed.payload)
            .map_err(|_| VerifyError::InvalidBase64)?;
        let payload_json: serde_json::Value = serde_json::from_slice(&payload_bytes)
            .map_err(|e| VerifyError::InvalidJson(e.to_string()))?;

        let raw_sig = URL_SAFE_NO_PAD
            .decode(parsed.signature)
            .map_err(|_| VerifyError::InvalidBase64)?;
        let der_sig = der::ecdsa_p256_raw_to_der(&raw_sig)
            .map_err(|e| VerifyError::InvalidDer(e.to_string()))?;

        let effective_time = effective_verification_time(&payload_json);
        let signing_input = format!("{}.{}", parsed.header, parsed.payload);
        self.verify_chain_and_signature(
            &leaf_der,
            &intermediate_der,
            signing_input.as_bytes(),
            &der_sig,
            effective_time,
        )?;
        Ok(payload_json)
    }

    fn verify_chain_and_signature(
        &self,
        leaf_der: &[u8],
        intermediate_der: &[u8],
        signing_input: &[u8],
        der_sig: &[u8],
        time: UnixTime,
    ) -> Result<(), VerifyError> {
        let root_ders: Vec<CertificateDer<'_>> = self
            .root_certs_der
            .iter()
            .map(|bytes| CertificateDer::from(bytes.as_slice()))
            .collect();
        let mut anchors: Vec<TrustAnchor<'_>> = Vec::with_capacity(root_ders.len());
        for cert in &root_ders {
            anchors.push(
                anchor_from_trusted_cert(cert).map_err(|e| VerifyError::Crypto(e.to_string()))?,
            );
        }
        let leaf_cert = CertificateDer::from(leaf_der);
        let end_entity =
            EndEntityCert::try_from(&leaf_cert).map_err(|e| VerifyError::Crypto(e.to_string()))?;
        let intermediates = [CertificateDer::from(intermediate_der)];
        let algs = &[
            webpki_algs::ECDSA_P256_SHA256,
            webpki_algs::ECDSA_P256_SHA384,
            webpki_algs::ECDSA_P384_SHA256,
            webpki_algs::ECDSA_P384_SHA384,
        ];
        end_entity
            .verify_for_usage(
                algs,
                &anchors,
                &intermediates,
                time,
                AnyExtendedKeyUsage,
                None,
                None,
            )
            .map_err(|e| VerifyError::Crypto(e.to_string()))?;
        end_entity
            .verify_signature(webpki_algs::ECDSA_P256_SHA256, signing_input, der_sig)
            .map_err(|e| VerifyError::Crypto(e.to_string()))
    }

    /// Verifies an App Store Server Notification V2 `signedPayload` and its nested JWS fields.
    pub fn verify_notification(
        &self,
        signed_payload: &str,
        expected_env: AppStoreEnvironment,
    ) -> Result<VerifiedNotification, ApiError> {
        let payload_json = self
            .verify_jws_raw(signed_payload)
            .map_err(|e| ApiError::Unauthorized(format!("invalid App Store JWS: {e}").into()))?;
        let payload: ResponseBodyV2DecodedPayload = serde_json::from_value(payload_json.clone())
            .map_err(|e| {
                ApiError::BadRequest(format!("invalid App Store notification payload: {e}").into())
            })?;

        let (environment, bundle_id, app_apple_id) =
            self.validate_payload_metadata(&payload, expected_env)?;
        let (transaction, transaction_json) = self.verify_transaction(&payload, expected_env)?;
        let (renewal_info, renewal_info_json) = self.verify_renewal_info(&payload, expected_env)?;

        Ok(VerifiedNotification {
            environment,
            bundle_id,
            app_apple_id,
            payload,
            payload_json,
            transaction,
            transaction_json,
            renewal_info,
            renewal_info_json,
        })
    }

    fn validate_payload_metadata(
        &self,
        payload: &ResponseBodyV2DecodedPayload,
        expected_env: AppStoreEnvironment,
    ) -> Result<(AppStoreEnvironment, String, Option<i64>), ApiError> {
        if !payload.version.starts_with('2') {
            return Err(ApiError::BadRequest(
                format!(
                    "unsupported App Store notification version: {}",
                    payload.version
                )
                .into(),
            ));
        }
        let meta = payload.metadata().ok_or_else(|| {
            ApiError::BadRequest("notification payload missing data/summary metadata".into())
        })?;
        if meta.environment != expected_env {
            return Err(ApiError::BadRequest(
                format!(
                    "notification environment mismatch: expected {}, got {}",
                    expected_env.as_str(),
                    meta.environment.as_str()
                )
                .into(),
            ));
        }
        if meta.bundle_id != self.bundle_id {
            return Err(ApiError::BadRequest(
                format!(
                    "notification bundleId mismatch: expected {}, got {}",
                    self.bundle_id, meta.bundle_id
                )
                .into(),
            ));
        }
        if expected_env == AppStoreEnvironment::Production
            && let Some(expected_id) = self.app_apple_id
            && meta.app_apple_id != Some(expected_id)
        {
            return Err(ApiError::BadRequest(
                "notification appAppleId mismatch".into(),
            ));
        }
        Ok((
            meta.environment,
            meta.bundle_id.to_owned(),
            meta.app_apple_id,
        ))
    }

    fn verify_transaction(
        &self,
        payload: &ResponseBodyV2DecodedPayload,
        expected_env: AppStoreEnvironment,
    ) -> Result<
        (
            Option<JwsTransactionDecodedPayload>,
            Option<serde_json::Value>,
        ),
        ApiError,
    > {
        let Some(token) = payload
            .data
            .as_ref()
            .and_then(|d| d.signed_transaction_info.as_deref())
        else {
            return Ok((None, None));
        };
        let tx_json = self.verify_jws_raw(token).map_err(|e| {
            ApiError::Unauthorized(format!("invalid signedTransactionInfo JWS: {e}").into())
        })?;
        let tx: JwsTransactionDecodedPayload =
            serde_json::from_value(tx_json.clone()).map_err(|e| {
                ApiError::BadRequest(format!("invalid signedTransactionInfo payload: {e}").into())
            })?;
        if tx.bundle_id != self.bundle_id {
            return Err(ApiError::BadRequest("transaction bundleId mismatch".into()));
        }
        if tx.environment != expected_env {
            return Err(ApiError::BadRequest(
                "transaction environment mismatch".into(),
            ));
        }
        Ok((Some(tx), Some(tx_json)))
    }

    fn verify_renewal_info(
        &self,
        payload: &ResponseBodyV2DecodedPayload,
        expected_env: AppStoreEnvironment,
    ) -> Result<
        (
            Option<JwsRenewalInfoDecodedPayload>,
            Option<serde_json::Value>,
        ),
        ApiError,
    > {
        let Some(token) = payload
            .data
            .as_ref()
            .and_then(|d| d.signed_renewal_info.as_deref())
        else {
            return Ok((None, None));
        };
        let renewal_json = self.verify_jws_raw(token).map_err(|e| {
            ApiError::Unauthorized(format!("invalid signedRenewalInfo JWS: {e}").into())
        })?;
        let renewal: JwsRenewalInfoDecodedPayload = serde_json::from_value(renewal_json.clone())
            .map_err(|e| {
                ApiError::BadRequest(format!("invalid signedRenewalInfo payload: {e}").into())
            })?;
        if let Some(env) = renewal.environment
            && env != expected_env
        {
            return Err(ApiError::BadRequest(
                "renewalInfo environment mismatch".into(),
            ));
        }
        Ok((Some(renewal), Some(renewal_json)))
    }
}

#[cfg(test)]
mod tests {
    use aws_lc_rs::digest::{SHA256, digest};
    use uuid::Uuid;

    use super::*;
    use crate::app_store::test_pki::der_builder::{ChainOptions, TestChain};

    fn test_payload(env: &str, bundle_id: &str) -> serde_json::Value {
        serde_json::json!({
            "notificationType": "TEST",
            "notificationUUID": Uuid::new_v4(),
            "version": "2.0",
            "signedDate": 1_766_580_000_000_i64,
            "data": {
                "bundleId": bundle_id,
                "bundleVersion": "1",
                "environment": env
            }
        })
    }

    #[test]
    fn bundled_apple_root_ca_g3_has_expected_fingerprint_and_loads() {
        use std::fmt::Write as _;

        let hash = digest(&SHA256, APPLE_ROOT_CA_G3_DER);
        let hex = hash.as_ref().iter().fold(String::new(), |mut out, b| {
            let _ = write!(out, "{b:02x}");
            out
        });
        assert_eq!(
            hex,
            "63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179"
        );
        let cert = CertificateDer::from(APPLE_ROOT_CA_G3_DER);
        assert!(anchor_from_trusted_cert(&cert).is_ok());
    }

    #[test]
    fn verifies_valid_jws_and_rejects_tampered_or_untrusted() {
        let chain = TestChain::generate(&ChainOptions::default());
        let verifier = AppStoreVerifier::with_root_certs(
            vec![chain.root_der.clone()],
            "com.jgexpenses".into(),
            None,
        );
        let jws = chain.sign_jws(&test_payload("Sandbox", "com.jgexpenses"));
        let notification = verifier
            .verify_notification(&jws, AppStoreEnvironment::Sandbox)
            .unwrap();
        assert_eq!(notification.environment, AppStoreEnvironment::Sandbox);
        assert_eq!(notification.bundle_id, "com.jgexpenses");

        // Tampered payload
        let parts: Vec<&str> = jws.split('.').collect();
        let tampered_payload = URL_SAFE_NO_PAD
            .encode(serde_json::to_vec(&test_payload("Production", "com.jgexpenses")).unwrap());
        let tampered = format!("{}.{tampered_payload}.{}", parts[0], parts[2]);
        assert!(matches!(
            verifier.verify_notification(&tampered, AppStoreEnvironment::Production),
            Err(ApiError::Unauthorized(_))
        ));

        // Untrusted root
        let other = TestChain::generate(&ChainOptions::default());
        let other_verifier =
            AppStoreVerifier::with_root_certs(vec![other.root_der], "com.jgexpenses".into(), None);
        assert!(matches!(
            other_verifier.verify_notification(&jws, AppStoreEnvironment::Sandbox),
            Err(ApiError::Unauthorized(_))
        ));
    }

    #[test]
    fn rejects_bad_jws_headers() {
        let chain = TestChain::generate(&ChainOptions::default());
        let verifier = AppStoreVerifier::with_root_certs(
            vec![chain.root_der.clone()],
            "com.jgexpenses".into(),
            None,
        );
        let payload = test_payload("Sandbox", "com.jgexpenses");
        let full_x5c = serde_json::json!([
            STANDARD.encode(&chain.leaf_der),
            STANDARD.encode(&chain.intermediate_der),
            STANDARD.encode(&chain.root_der),
        ]);

        let headers = [
            serde_json::json!({ "alg": "RS256", "x5c": full_x5c }),
            serde_json::json!({ "alg": "ES256", "crit": ["exp"], "x5c": full_x5c }),
            serde_json::json!({ "alg": "ES256", "x5c": [STANDARD.encode(&chain.leaf_der)] }),
        ];
        for header in &headers {
            assert!(matches!(
                verifier.verify_notification(
                    &chain.sign_jws_with_header(header, &payload),
                    AppStoreEnvironment::Sandbox
                ),
                Err(ApiError::Unauthorized(_))
            ));
        }
    }

    #[test]
    fn rejects_missing_oids_and_expired_cert() {
        let payload = test_payload("Sandbox", "com.jgexpenses");
        let cases = [
            ChainOptions {
                include_leaf_oid: false,
                ..ChainOptions::default()
            },
            ChainOptions {
                include_intermediate_oid: false,
                ..ChainOptions::default()
            },
            ChainOptions {
                leaf_not_before: "20200101000000Z",
                leaf_not_after: "20210101000000Z",
                ..ChainOptions::default()
            },
        ];
        for opts in &cases {
            let chain = TestChain::generate(opts);
            let verifier = AppStoreVerifier::with_root_certs(
                vec![chain.root_der.clone()],
                "com.jgexpenses".into(),
                None,
            );
            assert!(matches!(
                verifier
                    .verify_notification(&chain.sign_jws(&payload), AppStoreEnvironment::Sandbox),
                Err(ApiError::Unauthorized(_))
            ));
        }
    }
}
