//! Receipt images.

use serde::Serialize;

use super::{NO_BODY, group_path, json};
use crate::api::{ReceiptImage, segment};
use crate::core::AppCore;
use crate::error::AppError;
use crate::operation::Operation;
use crate::upload::{UploadKind, check_upload};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReceiptPreview {
    receipt_id: String,
    content_type: String,
    data_base64: String,
}

impl AppCore {
    pub(crate) async fn receipt_op(&self, operation: Operation) -> Result<String, AppError> {
        let group_id = match operation {
            Operation::UploadReceipt {
                group_id,
                expense_id,
                file_name,
                mime_type,
                data_base64,
            } => {
                let size = data_base64.trim_end_matches('=').len() * 3 / 4;
                let content_type = check_upload(UploadKind::Receipt, &file_name, &mime_type, size)?;
                let body = serde_json::json!({
                    "content_type": content_type,
                    "data_base64": data_base64,
                });
                let path = group_path(
                    &group_id,
                    &format!("/expenses/{}/receipt", segment(&expense_id)),
                );
                self.send("POST", &path, Some(&body), 0).await?;
                group_id
            }
            Operation::ReparseReceipt {
                group_id,
                receipt_id,
            } => {
                let path = group_path(
                    &group_id,
                    &format!("/receipts/{}/reparse", segment(&receipt_id)),
                );
                self.send("POST", &path, NO_BODY, 0).await?;
                group_id
            }
            Operation::LoadReceiptImage {
                group_id,
                receipt_id,
            } => {
                let path = group_path(
                    &group_id,
                    &format!("/receipts/{}/image", segment(&receipt_id)),
                );
                let image: ReceiptImage = self.get(&path).await?;
                return json(&ReceiptPreview {
                    receipt_id,
                    content_type: image.content_type,
                    data_base64: image.data_base64,
                });
            }
            _ => return Err(AppError::local("Not a receipt operation")),
        };
        self.sync_group(&group_id, false).await?;
        json(&self.workspace().await?)
    }
}
