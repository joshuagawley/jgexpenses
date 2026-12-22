mod object_store;
mod parser;

pub use object_store::{GcsObjectStore, ReceiptObjectStore};
pub use parser::{ConfiguredReceiptParser, parse_text_receipt};
