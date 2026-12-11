output "deployment_summary" {
  description = "Active deployment metadata."
  value = {
    project     = local.project_name
    environment = local.environment
    region      = var.region
  }
}
