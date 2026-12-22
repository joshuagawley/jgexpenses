//! Groups, their members and invites.

use serde::Serialize;

use super::{NO_BODY, group_path, json};
use crate::api::{Group, Invite, Invites, RemovedMember, segment};
use crate::core::AppCore;
use crate::error::AppError;
use crate::operation::Operation;
use crate::workspace::{GroupConfig, Workspace};

const INVITE_HOURS: u32 = 168;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InGroup {
    workspace: Workspace,
    group_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MemberRemoved {
    workspace: Workspace,
    removed_self: bool,
    group_deleted: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InviteView {
    code: String,
    group_id: String,
    expires_at: String,
    use_count: i64,
}

impl From<Invite> for InviteView {
    fn from(i: Invite) -> Self {
        Self {
            code: i.code,
            group_id: i.group_id,
            expires_at: i.expires_at,
            use_count: i.use_count,
        }
    }
}

impl AppCore {
    async fn save_group(&self, group: Group) -> Result<String, AppError> {
        let config = GroupConfig::from_api(group, &self.user_id());
        let group_id = config.group_id.clone();
        self.upsert_group(config).await?;
        Ok(group_id)
    }

    /// Syncs a group whose membership just changed. The next sync covers a failure.
    async fn try_sync(&self, group_id: &str) {
        if let Err(e) = self.sync_group(group_id, false).await {
            self.platform
                .warn(&format!("Failed to sync group {group_id}: {e}"));
        }
    }

    pub(crate) async fn group_op(&self, operation: Operation) -> Result<String, AppError> {
        match operation {
            Operation::CreateGroup {
                name,
                base_currency,
            } => {
                let body = serde_json::json!({ "name": name, "base_currency": base_currency });
                let group = self.call("POST", "/v1/groups", Some(&body)).await?;
                let group_id = self.save_group(group).await?;
                let workspace = self.workspace().await?;
                return json(&InGroup {
                    workspace,
                    group_id,
                });
            }
            Operation::JoinByInvite { code } => {
                let path = format!("/v1/invites/{}/join", segment(&code));
                let group = self.call("POST", &path, NO_BODY).await?;
                let group_id = self.save_group(group).await?;
                self.try_sync(&group_id).await;
                let workspace = self.workspace().await?;
                return json(&InGroup {
                    workspace,
                    group_id,
                });
            }
            Operation::RemoveMember { group_id, user_id } => {
                return self.remove_member(&group_id, &user_id).await;
            }
            Operation::RenameGroup { group_id, name } => {
                let body = serde_json::json!({ "name": name });
                let path = group_path(&group_id, "");
                self.save_group(self.call("PATCH", &path, Some(&body)).await?)
                    .await?;
            }
            Operation::AddMemberByEmail { group_id, email } => {
                let body = serde_json::json!({ "email": email });
                let path = group_path(&group_id, "/members");
                self.save_group(self.call("POST", &path, Some(&body)).await?)
                    .await?;
            }
            Operation::DeleteGroup { group_id } => {
                self.send("DELETE", &group_path(&group_id, ""), NO_BODY, 0)
                    .await?;
                self.forget_group(&group_id).await;
            }
            _ => return Err(AppError::local("Not a group operation")),
        }
        json(&self.workspace().await?)
    }

    async fn remove_member(&self, group_id: &str, user_id: &str) -> Result<String, AppError> {
        let path = group_path(group_id, &format!("/members/{}", segment(user_id)));
        let removed: RemovedMember = self.call("DELETE", &path, NO_BODY).await?;
        let removed_self = user_id == self.user_id();
        match removed.group {
            Some(group) if !removed.group_deleted && !removed_self => {
                self.save_group(group).await?;
                self.try_sync(group_id).await;
            }
            _ => self.forget_group(group_id).await,
        }
        json(&MemberRemoved {
            workspace: self.workspace().await?,
            removed_self,
            group_deleted: removed.group_deleted,
        })
    }

    pub(crate) async fn invite_op(&self, operation: Operation) -> Result<String, AppError> {
        match operation {
            Operation::ListInvites { group_id } => {
                let list: Invites = self.get(&group_path(&group_id, "/invites")).await?;
                let views: Vec<InviteView> = list.invites.into_iter().map(Into::into).collect();
                json(&views)
            }
            Operation::CreateInvite { group_id } => {
                let body = serde_json::json!({ "expires_in_hours": INVITE_HOURS });
                let invite: Invite = self
                    .call("POST", &group_path(&group_id, "/invites"), Some(&body))
                    .await?;
                json(&InviteView::from(invite))
            }
            Operation::RevokeInvite { group_id, code } => {
                let path = group_path(&group_id, &format!("/invites/{}", segment(&code)));
                self.send("DELETE", &path, NO_BODY, 0).await?;
                json(&())
            }
            _ => Err(AppError::local("Not an invite operation")),
        }
    }
}
