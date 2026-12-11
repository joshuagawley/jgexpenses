terraform {
  required_version = ">= 1.9.0"
}

# Phase 5: Plug in your chosen lowest-TCO provider modules here (e.g. single VPS or free-tier PaaS).
# Application code depends only on standard Postgres + S3-compatible ObjectStore + OIDC JWKS URL.
locals {
  project_name = var.project_name
  environment  = var.environment
}
