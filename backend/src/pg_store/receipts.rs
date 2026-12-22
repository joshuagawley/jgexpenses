use chrono::{DateTime, Utc};
use jgexpenses_domain::EventKind;
use sqlx::{Row, types::Json};
use uuid::Uuid;

use crate::{error::ApiError, group_log::GroupLog, receipts::ParsedReceipt};

use super::PgLedgerStore;

#[derive(Debug, Clone)]
pub struct ReceiptRecord {
    pub id: Uuid,
    pub group_id: Uuid,
    pub expense_id: Option<Uuid>,
    pub uploaded_by: Uuid,
    pub object_key: String,
    pub parse_status: String,
    pub parsed_payload: Option<ParsedReceipt>,
    pub created_at: DateTime<Utc>,
}

fn receipt_parsed_event(expense_id: Uuid, receipt_id: Uuid, parsed: &ParsedReceipt) -> EventKind {
    EventKind::ReceiptParsed {
        expense_id,
        receipt_id,
        merchant: parsed.merchant.clone(),
        items: parsed.items.clone(),
        tax_minor: parsed.tax_minor,
        tip_minor: parsed.tip_minor,
        discount_minor: parsed.discount_minor,
        needs_review: true,
    }
}

impl PgLedgerStore {
    #[allow(clippy::too_many_arguments)]
    pub async fn save_receipt_and_append_event(
        &self,
        receipt_id: Uuid,
        group_id: Uuid,
        expense_id: Uuid,
        uploaded_by: Uuid,
        object_key: String,
        parse_status: &str,
        parsed: ParsedReceipt,
    ) -> Result<ReceiptRecord, ApiError> {
        let mut tx = self.pool.begin().await?;
        let mut log = GroupLog::lock(&mut tx, group_id).await?;
        log.require_member(&mut tx, uploaded_by).await?;

        let now = Utc::now();

        sqlx::query(
            "INSERT INTO receipts
                 (id, group_id, expense_id, uploaded_by, object_key, parse_status, parsed_payload, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(receipt_id)
        .bind(group_id)
        .bind(expense_id)
        .bind(uploaded_by)
        .bind(&object_key)
        .bind(parse_status)
        .bind(Json(&parsed))
        .bind(now)
        .execute(&mut *tx)
        .await?;

        let event = receipt_parsed_event(expense_id, receipt_id, &parsed);
        log.append(&mut tx, uploaded_by, event).await?;
        tx.commit().await?;

        Ok(ReceiptRecord {
            id: receipt_id,
            group_id,
            expense_id: Some(expense_id),
            uploaded_by,
            object_key,
            parse_status: parse_status.to_owned(),
            parsed_payload: Some(parsed),
            created_at: now,
        })
    }

    pub async fn update_receipt_parse_and_append_event(
        &self,
        receipt_id: Uuid,
        group_id: Uuid,
        caller_id: Uuid,
        parse_status: &str,
        parsed: ParsedReceipt,
    ) -> Result<ReceiptRecord, ApiError> {
        let mut tx = self.pool.begin().await?;
        let mut log = GroupLog::lock(&mut tx, group_id).await?;
        log.require_member(&mut tx, caller_id).await?;

        let row = sqlx::query(
            "UPDATE receipts
             SET parse_status = $3, parsed_payload = $4
             WHERE id = $1 AND group_id = $2
             RETURNING id, group_id, expense_id, uploaded_by, object_key, parse_status, created_at",
        )
        .bind(receipt_id)
        .bind(group_id)
        .bind(parse_status)
        .bind(Json(&parsed))
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("receipt {receipt_id} not found")))?;

        let expense_id: Option<Uuid> = row.try_get("expense_id")?;
        if let Some(exp_id) = expense_id {
            let event = receipt_parsed_event(exp_id, receipt_id, &parsed);
            log.append(&mut tx, caller_id, event).await?;
        }

        let record = ReceiptRecord {
            id: row.try_get("id")?,
            group_id: row.try_get("group_id")?,
            expense_id,
            uploaded_by: row.try_get("uploaded_by")?,
            object_key: row.try_get("object_key")?,
            parse_status: row.try_get("parse_status")?,
            parsed_payload: Some(parsed),
            created_at: row.try_get("created_at")?,
        };
        tx.commit().await?;
        Ok(record)
    }

    pub async fn get_receipt(
        &self,
        group_id: Uuid,
        receipt_id: Uuid,
        caller_id: Uuid,
    ) -> Result<ReceiptRecord, ApiError> {
        let row = sqlx::query(
            "SELECT
                 (gm.user_id IS NOT NULL) AS is_member,
                 r.id AS r_id,
                 r.group_id AS r_group_id,
                 r.expense_id AS r_expense_id,
                 r.uploaded_by AS r_uploaded_by,
                 r.object_key AS r_object_key,
                 r.parse_status AS r_parse_status,
                 r.parsed_payload AS r_parsed_payload,
                 r.created_at AS r_created_at
             FROM groups g
             LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = $2
             LEFT JOIN receipts r ON r.group_id = g.id AND r.id = $3
             WHERE g.id = $1",
        )
        .bind(group_id)
        .bind(caller_id)
        .bind(receipt_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("group {group_id} not found")))?;

        let is_member: bool = row.try_get("is_member")?;
        if !is_member {
            return Err(ApiError::Forbidden("not a member of this group".into()));
        }

        let id: Option<Uuid> = row.try_get("r_id")?;
        let id = id.ok_or_else(|| ApiError::NotFound(format!("receipt {receipt_id} not found")))?;
        let parsed_payload: Option<Json<ParsedReceipt>> = row.try_get("r_parsed_payload")?;

        Ok(ReceiptRecord {
            id,
            group_id: row.try_get("r_group_id")?,
            expense_id: row.try_get("r_expense_id")?,
            uploaded_by: row.try_get("r_uploaded_by")?,
            object_key: row.try_get("r_object_key")?,
            parse_status: row.try_get("r_parse_status")?,
            parsed_payload: parsed_payload.map(|j| j.0),
            created_at: row.try_get("r_created_at")?,
        })
    }
}
