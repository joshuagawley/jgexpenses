//! Signing in and out, and the user's own account.

use super::{NO_BODY, json};
use crate::api::Me;
use crate::auth::UserProfile;
use crate::core::{AppCore, StorageKeys};
use crate::error::AppError;
use crate::operation::Operation;
use crate::workspace::initials;

impl AppCore {
    pub(crate) async fn account_op(&self, operation: Operation) -> Result<String, AppError> {
        match operation {
            Operation::SwitchDevUser { user_id } => self.auth.switch_dev_user(user_id).await,
            Operation::SendEmailOtp { email } => {
                self.auth.send_email_otp(&email).await?;
                return json(&());
            }
            Operation::VerifyEmailOtp { email, otp } => {
                self.auth.verify_email_otp(&email, &otp).await?;
            }
            Operation::UpdateDisplayName { display_name } => {
                self.ensure_initialized().await?;
                self.update_display_name(&display_name).await?;
                return json(&self.workspace().await?);
            }
            Operation::ExportAccountData => {
                self.ensure_initialized().await?;
                return Ok(self.send("GET", "/v1/me/export", NO_BODY, 0).await?.body);
            }
            Operation::DeleteAccount => self.delete_account().await?,
            _ => self.auth.sign_out().await,
        }
        json(&self.reset_and_reload().await?)
    }

    async fn update_display_name(&self, display_name: &str) -> Result<(), AppError> {
        let body = serde_json::json!({ "display_name": display_name });
        let profile: UserProfile = self
            .call::<Me>("PATCH", "/v1/me", Some(&body))
            .await?
            .into();
        self.auth.set_profile(profile.clone()).await;
        {
            let mut state = self.state();
            state.groups_version += 1;
            for member in state.groups.iter_mut().flat_map(|g| &mut g.members) {
                if member.user_id == profile.user_id {
                    member.full_name.clone_from(&profile.display_name);
                    member.initials = initials(&profile.display_name);
                }
            }
            state.snapshots.clear();
        }
        self.save_groups().await;
        Ok(())
    }

    async fn delete_account(&self) -> Result<(), AppError> {
        self.ensure_initialized().await?;
        let keys = StorageKeys::new(&self.user_id());
        let groups = self.state().groups.clone();
        self.send("DELETE", "/v1/me", NO_BODY, 0).await?;
        for key in [keys.groups(), keys.bank_inbox(), keys.bank_dismissals()] {
            self.remove(&key).await;
        }
        for group in groups {
            self.remove(&keys.group(&group.group_id)).await;
            self.remove(&keys.unreadable_group(&group.group_id)).await;
        }
        self.auth.clear_saved_dev_user().await;
        self.auth.sign_out().await;
        Ok(())
    }
}
