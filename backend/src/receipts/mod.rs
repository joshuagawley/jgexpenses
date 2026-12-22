mod object_store;
mod parser;

pub use object_store::ReceiptObjectStore;
pub use parser::{ConfiguredReceiptParser, ParsedReceipt};

/// Accepted receipt uploads, as (object key suffix, content type).
pub const RECEIPT_TYPES: [(&str, &str); 4] = [
    ("jpg", "image/jpeg"),
    ("png", "image/png"),
    ("webp", "image/webp"),
    ("txt", "text/plain"),
];
