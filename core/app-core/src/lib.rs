//! The application shared by every client: sign-in, sync, offline storage and the operations
//! the UI offers. Web reaches it through `core-wasm`, iOS and Android through `core-uniffi`.
//! Each supplies a [`Platform`] and renders the workspace it gets back.

mod api;
mod auth;
mod core;
mod error;
mod filter;
mod labels;
mod operation;
mod ops;
mod platform;
#[cfg(test)]
mod tests;
mod upload;
mod workspace;

pub use crate::core::AppCore;
pub use error::{AppError, ErrorKind};
pub use filter::filter_ledger;
pub use labels::Labels;
pub use operation::Operation;
pub use platform::{HttpRequest, HttpResponse, IdentityFailure, Platform, PlatformBounds};
pub use upload::{UploadKind, check_upload};
