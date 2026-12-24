pub mod der;
pub mod jws;
#[cfg(test)]
pub(crate) mod test_pki;
pub mod types;

pub use jws::AppStoreVerifier;
pub use types::{
    AppStoreEnvironment, JwsRenewalInfoDecodedPayload, JwsTransactionDecodedPayload,
    NotificationRequest, SubscriptionStatus, VerifiedNotification, ms_to_datetime,
};

/// Rejects unexpectedly large webhook bodies before JSON deserialization.
pub const MAX_NOTIFICATION_BODY_BYTES: usize = 256 * 1024;
