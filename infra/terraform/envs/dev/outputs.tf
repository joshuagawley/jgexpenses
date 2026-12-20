output "deployment_summary" {
  description = "Active deployment metadata."
  value = {
    project     = local.project_name
    environment = local.environment
    region      = var.region
  }
}

output "service_url" {
  description = "Public HTTPS URL of the Cloud Run service."
  value       = module.cloud_run.service_url
}

output "artifact_registry_repo" {
  description = "Artifact Registry repository path for container pushes."
  value       = module.cloud_run.artifact_registry_repo
}

output "database_url_secret_id" {
  description = "Secret Manager secret ID where Neon DATABASE_URL must be added."
  value       = module.cloud_run.database_url_secret_id
}

output "receipts_bucket_name" {
  description = "Private GCS bucket storing uploaded receipts."
  value       = module.cloud_run.receipts_bucket_name
}

output "receipt_parser_secret_id" {
  description = "Secret Manager secret ID where the receipt parser API key can be added."
  value       = module.cloud_run.receipt_parser_secret_id
}
