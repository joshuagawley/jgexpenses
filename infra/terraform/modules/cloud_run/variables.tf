variable "project_id" {
  type        = string
  description = "Google Cloud project ID."
}

variable "project_name" {
  type        = string
  description = "Project prefix for GCP resources."
  default     = "jgexpenses"
}

variable "environment" {
  type        = string
  description = "Environment name (e.g. prod)."
  default     = "prod"
}

variable "region" {
  type        = string
  description = "GCP region (europe-west2 London)."
  default     = "europe-west2"
}

variable "image_uri" {
  type        = string
  description = "Full Artifact Registry container image URI to deploy."
}

variable "neon_auth_base_url" {
  type        = string
  description = "Optional Neon Managed Auth base URL (e.g. https://ep-xxx.neonauth.<region>.aws.neon.tech/neondb/auth)."
  default     = ""
}

variable "oidc_issuer" {
  type        = string
  description = "Optional OIDC issuer URL (derived automatically when neon_auth_base_url is set)."
  default     = ""
}

variable "oidc_audience" {
  type        = string
  description = "Expected OIDC token audience (derived automatically when neon_auth_base_url is set; empty disables strict aud check for generic OIDC)."
  default     = ""
}

variable "oidc_jwks_uri" {
  type        = string
  description = "Optional explicit JWKS URI (derived automatically when neon_auth_base_url is set)."
  default     = ""
}

variable "oidc_client_id" {
  type        = string
  description = "Optional public OIDC PKCE client ID exposed to the Web SPA (unused for Neon Managed Auth)."
  default     = ""
}

variable "cors_origins" {
  type        = string
  description = "Optional comma-separated allowed CORS origins (leave empty when SPA is same-origin)."
  default     = ""
}

variable "custom_domain" {
  type        = string
  description = "Optional custom domain mapped to the Cloud Run service."
  default     = null
}

variable "manage_shared_resources" {
  type        = bool
  description = "Whether this environment manages project-wide shared resources (enabled APIs and Artifact Registry repository). Set false for secondary environments in the same GCP project."
  default     = true
}

variable "service_account_id" {
  type        = string
  description = "Optional override for the Cloud Run runtime service account ID (defaults to <project_name>-runner)."
  default     = ""
}

variable "receipt_parser_enabled" {
  type        = bool
  description = "When true, mounts the receipt-parser-api-key Secret Manager secret into Cloud Run."
  default     = false
}

variable "receipt_parser_api_url" {
  type        = string
  description = "Optional override for the vision receipt parser chat-completions URL."
  default     = ""
}

variable "receipt_parser_model" {
  type        = string
  description = "Optional override for the vision receipt parser model ID."
  default     = ""
}

variable "app_store_bundle_id" {
  type        = string
  description = "Optional iOS bundle ID expected on App Store Server Notifications V2 (defaults to com.jgexpenses in the server)."
  default     = ""
}

variable "app_store_apple_id" {
  type        = string
  description = "Optional numeric App Store appAppleId enforced on Production App Store Server Notifications V2."
  default     = ""
}
