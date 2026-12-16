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
