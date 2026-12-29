locals {
  services = toset([
    "run.googleapis.com",
    "artifactregistry.googleapis.com",
    "secretmanager.googleapis.com",
    "cloudbuild.googleapis.com",
    "storage.googleapis.com",
    "cloudscheduler.googleapis.com",
  ])
  service_name          = "${var.project_name}-${var.environment}"
  runner_account_id     = var.service_account_id != "" ? var.service_account_id : "${var.project_name}-runner"
  fx_scheduler_audience = "https://fx-scheduler.${var.project_name}.${var.environment}.internal"
}

resource "google_project_service" "enabled" {
  for_each           = var.manage_shared_resources ? local.services : toset([])
  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

moved {
  from = google_artifact_registry_repository.containers
  to   = google_artifact_registry_repository.containers[0]
}

resource "google_artifact_registry_repository" "containers" {
  count         = var.manage_shared_resources ? 1 : 0
  project       = var.project_id
  location      = var.region
  repository_id = var.project_name
  description   = "Container images for ${var.project_name}"
  format        = "DOCKER"

  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 5
    }
  }

  depends_on = [google_project_service.enabled]
}

resource "google_service_account" "runner" {
  project      = var.project_id
  account_id   = local.runner_account_id
  display_name = var.service_account_id != "" ? "JGExpenses Cloud Run Runtime (${var.environment})" : "JGExpenses Cloud Run Runtime"
}

resource "google_secret_manager_secret" "database_url" {
  project   = var.project_id
  secret_id = "${var.project_name}-${var.environment}-database-url"

  replication {
    auto {}
  }

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret_iam_member" "runner_access" {
  project   = var.project_id
  secret_id = google_secret_manager_secret.database_url.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runner.email}"
}

resource "google_storage_bucket" "receipts" {
  project                     = var.project_id
  name                        = "${var.project_id}-${var.environment}-receipts"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  depends_on = [google_project_service.enabled]
}

resource "google_storage_bucket_iam_member" "runner_receipts" {
  bucket = google_storage_bucket.receipts.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${google_service_account.runner.email}"
}

resource "google_secret_manager_secret" "receipt_parser_api_key" {
  project   = var.project_id
  secret_id = "${var.project_name}-${var.environment}-receipt-parser-api-key"

  replication {
    auto {}
  }

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret_iam_member" "runner_receipt_parser_access" {
  project   = var.project_id
  secret_id = google_secret_manager_secret.receipt_parser_api_key.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runner.email}"
}

resource "google_service_account" "scheduler" {
  project      = var.project_id
  account_id   = "${var.project_name}-${var.environment}-scheduler"
  display_name = "JGExpenses FX Scheduler (${var.environment})"
}

resource "google_cloud_run_v2_service" "app" {
  project  = var.project_id
  name     = local.service_name
  location = var.region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    service_account = google_service_account.runner.email

    scaling {
      min_instance_count = 0
      max_instance_count = 3
    }

    containers {
      image = var.image_uri

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle          = true
        startup_cpu_boost = true
      }

      env {
        name  = "STATIC_DIR"
        value = "/app/web"
      }

      env {
        name  = "ALLOW_DEV_AUTH"
        value = "false"
      }

      env {
        name  = "RECEIPT_GCS_BUCKET"
        value = google_storage_bucket.receipts.name
      }

      env {
        name  = "FX_SCHEDULER_SERVICE_ACCOUNT"
        value = google_service_account.scheduler.email
      }

      env {
        name  = "FX_SCHEDULER_AUDIENCE"
        value = local.fx_scheduler_audience
      }

      dynamic "env" {
        for_each = var.receipt_parser_api_url != "" ? [var.receipt_parser_api_url] : []
        content {
          name  = "RECEIPT_PARSER_API_URL"
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.receipt_parser_model != "" ? [var.receipt_parser_model] : []
        content {
          name  = "RECEIPT_PARSER_MODEL"
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.receipt_parser_enabled ? [1] : []
        content {
          name = "RECEIPT_PARSER_API_KEY"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.receipt_parser_api_key.secret_id
              version = "latest"
            }
          }
        }
      }

      dynamic "env" {
        for_each = var.neon_auth_base_url != "" ? [var.neon_auth_base_url] : []
        content {
          name  = "NEON_AUTH_BASE_URL"
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.oidc_issuer != "" ? [var.oidc_issuer] : []
        content {
          name  = "OIDC_ISSUER"
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.oidc_client_id != "" ? [var.oidc_client_id] : []
        content {
          name  = "OIDC_CLIENT_ID"
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.oidc_audience != "" ? [var.oidc_audience] : []
        content {
          name  = "OIDC_AUDIENCE"
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.oidc_jwks_uri != "" ? [var.oidc_jwks_uri] : []
        content {
          name  = "OIDC_JWKS_URI"
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.cors_origins != "" ? [var.cors_origins] : []
        content {
          name  = "CORS_ORIGINS"
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.app_store_bundle_id != "" ? [var.app_store_bundle_id] : []
        content {
          name  = "APP_STORE_BUNDLE_ID"
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.app_store_apple_id != "" ? [var.app_store_apple_id] : []
        content {
          name  = "APP_STORE_APPLE_ID"
          value = env.value
        }
      }

      env {
        name = "DATABASE_URL"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.database_url.secret_id
            version = "latest"
          }
        }
      }

      startup_probe {
        http_get {
          path = "/healthz"
          port = 8080
        }
        initial_delay_seconds = 1
        # Startup takes about a second, so a slower check makes many cold starts wait for a second try.
        period_seconds    = 1
        timeout_seconds   = 1
        failure_threshold = 60
      }

      liveness_probe {
        http_get {
          path = "/healthz"
          port = 8080
        }
        period_seconds = 30
      }
    }
  }

  depends_on = [
    google_project_service.enabled,
    google_secret_manager_secret_iam_member.runner_access,
    google_secret_manager_secret_iam_member.runner_receipt_parser_access,
    google_storage_bucket_iam_member.runner_receipts,
  ]
}

resource "google_cloud_scheduler_job" "fx_daily" {
  project     = var.project_id
  region      = var.region
  name        = "${var.project_name}-${var.environment}-fx-daily"
  description = "Refresh daily ECB/Frankfurter FX rates into Postgres on weekdays"
  schedule    = "30 16 * * 1-5"
  time_zone   = "Etc/UTC"

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.app.uri}/v1/internal/fx/refresh"

    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = local.fx_scheduler_audience
    }
  }

  depends_on = [
    google_project_service.enabled,
    google_cloud_run_v2_service_iam_member.public_invoker,
  ]
}

resource "google_cloud_scheduler_job" "scheduled_settlements_daily" {
  project     = var.project_id
  region      = var.region
  name        = "${var.project_name}-${var.environment}-scheduled-settlements-daily"
  description = "Materialize due recurring scheduled settlements into group ledgers daily"
  schedule    = "0 6 * * *"
  time_zone   = "Etc/UTC"

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.app.uri}/v1/internal/scheduled-settlements/run"

    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = local.fx_scheduler_audience
    }
  }

  depends_on = [
    google_project_service.enabled,
    google_cloud_run_v2_service_iam_member.public_invoker,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "public_invoker" {
  project  = google_cloud_run_v2_service.app.project
  location = google_cloud_run_v2_service.app.location
  name     = google_cloud_run_v2_service.app.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_domain_mapping" "custom" {
  count    = var.custom_domain != null ? 1 : 0
  project  = var.project_id
  location = var.region
  name     = var.custom_domain

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.app.name
  }
}
