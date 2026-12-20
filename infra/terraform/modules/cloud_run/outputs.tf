output "service_url" {
  description = "Public HTTPS URL of the Cloud Run service."
  value       = google_cloud_run_v2_service.app.uri
}

output "artifact_registry_repo" {
  description = "Artifact Registry repository path for container pushes."
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${var.project_name}"
}

output "database_url_secret_id" {
  description = "Secret Manager secret ID holding the Neon DATABASE_URL."
  value       = google_secret_manager_secret.database_url.secret_id
}

output "service_account_email" {
  description = "Cloud Run runtime service account email."
  value       = google_service_account.runner.email
}

output "receipts_bucket_name" {
  description = "Private GCS bucket storing uploaded receipt images and text files."
  value       = google_storage_bucket.receipts.name
}

output "receipt_parser_secret_id" {
  description = "Secret Manager secret ID holding the Gemini/OpenAI-compatible receipt parser API key."
  value       = google_secret_manager_secret.receipt_parser_api_key.secret_id
}
