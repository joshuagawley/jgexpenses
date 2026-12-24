terraform {
  required_version = ">= 1.9.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

locals {
  project_name = var.project_name
  environment  = var.environment
}

module "cloud_run" {
  source = "../../modules/cloud_run"

  project_id              = var.project_id
  project_name            = local.project_name
  environment             = local.environment
  region                  = var.region
  image_uri               = var.image_uri
  neon_auth_base_url      = var.neon_auth_base_url
  oidc_issuer             = var.oidc_issuer
  oidc_audience           = var.oidc_audience
  oidc_jwks_uri           = var.oidc_jwks_uri
  oidc_client_id          = var.oidc_client_id
  cors_origins            = var.cors_origins
  custom_domain           = var.custom_domain
  manage_shared_resources = false
  service_account_id      = "${local.project_name}-${local.environment}-runner"
  receipt_parser_enabled  = var.receipt_parser_enabled
  receipt_parser_api_url  = var.receipt_parser_api_url
  receipt_parser_model    = var.receipt_parser_model
  app_store_bundle_id     = var.app_store_bundle_id
  app_store_apple_id      = var.app_store_apple_id
}
