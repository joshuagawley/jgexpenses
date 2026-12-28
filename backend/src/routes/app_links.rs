//! Tells iOS and Android that the mobile apps may open this site's invite links.

use axum::Json;
use serde_json::{Value, json};

const APPLE_APP_ID: &str = "FW8SUJAUTR.com.jgexpenses";
const ANDROID_PACKAGE: &str = "com.jgexpenses";

/// SHA-256 fingerprints of the certificates that sign the Android app people install. Google Play
/// signs it with its own key, not the upload key: Play Console → Test and release → App integrity.
/// Until there is one here, Android opens invite links in the browser.
const ANDROID_CERT_FINGERPRINTS: &[&str] = &[];

pub async fn apple_app_site_association() -> Json<Value> {
    Json(json!({
        "applinks": {
            "details": [{
                "appIDs": [APPLE_APP_ID],
                "components": [
                    { "/": "/join/*" },
                    { "/": "/", "#": "/join/*", "comment": "The form invite links used to take" },
                ],
            }],
        },
    }))
}

pub async fn android_asset_links() -> Json<Value> {
    Json(asset_links(ANDROID_CERT_FINGERPRINTS))
}

fn asset_links(fingerprints: &[&str]) -> Value {
    if fingerprints.is_empty() {
        return json!([]);
    }
    json!([{
        "relation": ["delegate_permission/common.handle_all_urls"],
        "target": {
            "namespace": "android_app",
            "package_name": ANDROID_PACKAGE,
            "sha256_cert_fingerprints": fingerprints,
        },
    }])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claims_android_links_only_with_a_fingerprint() {
        assert_eq!(asset_links(&[]), json!([]));
        let links = asset_links(&["AB:CD"]);
        assert_eq!(links[0]["target"]["package_name"], "com.jgexpenses");
        assert_eq!(
            links[0]["target"]["sha256_cert_fingerprints"],
            json!(["AB:CD"])
        );
    }
}
