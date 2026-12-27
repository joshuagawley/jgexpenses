use jgexpenses_domain::Problem;
use serde::Deserialize;

use crate::error::AppError;

const MIB: usize = 1024 * 1024;
const MAX_TEXT_MB: u32 = 5;
const MAX_RECEIPT_MB: u32 = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UploadKind {
    Receipt,
    Statement,
    Splitwise,
}

fn receipt_type(name: &str, mime_type: &str) -> Option<&'static str> {
    const TYPES: [(&str, &[&str]); 4] = [
        ("text/plain", &["txt"]),
        ("image/jpeg", &["jpg", "jpeg"]),
        ("image/png", &["png"]),
        ("image/webp", &["webp"]),
    ];
    let mime = mime_type.trim().to_ascii_lowercase();
    let extension = name
        .rsplit_once('.')
        .map_or_default(|(_, ext)| ext.to_ascii_lowercase());
    TYPES
        .iter()
        .find(|(known, _)| *known == mime)
        .or_else(|| {
            TYPES
                .iter()
                .find(|(_, extensions)| extensions.contains(&extension.as_str()))
        })
        .map(|(known, _)| *known)
}

/// Checks a file before it is read or sent, and returns the content type to send it as.
pub fn check_upload(
    kind: UploadKind,
    name: &str,
    mime_type: &str,
    size: usize,
) -> Result<&'static str, AppError> {
    let (content_type, max_mb, wrong_size) = match kind {
        UploadKind::Receipt => (
            receipt_type(name, mime_type)
                .ok_or_else(|| AppError::local(Problem::UnsupportedReceipt))?,
            MAX_RECEIPT_MB,
            Problem::ReceiptSize {
                max_mb: MAX_RECEIPT_MB,
            },
        ),
        UploadKind::Statement => (
            "text/plain",
            MAX_TEXT_MB,
            Problem::StatementSize {
                max_mb: MAX_TEXT_MB,
            },
        ),
        UploadKind::Splitwise => (
            "text/plain",
            MAX_TEXT_MB,
            Problem::SplitwiseSize {
                max_mb: MAX_TEXT_MB,
            },
        ),
    };
    if (1..=max_mb as usize * MIB).contains(&size) {
        Ok(content_type)
    } else {
        Err(AppError::local(wrong_size))
    }
}
