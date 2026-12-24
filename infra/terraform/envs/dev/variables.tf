variable "project_id" {
  type        = string
  description = "Google Cloud project ID hosting the dev Cloud Run environment."
}

variable "project_name" {
  type        = string
  description = "Project identifier used for resource naming and tags."
  default     = "jgexpenses"
}

variable "environment" {
  type        = string
  description = "Deployment environment name (dev)."
  default     = "dev"
}

variable "region" {
  type        = string
  description = "Primary deployment region (London for low latency to UK users and Neon eu-west-2)."
  default     = "europe-west2"
}

variable "image_uri" {
  type        = string
  description = "Full Artifact Registry container image URI."
}

variable "neon_auth_base_url" {
  type        = string
  description = "Neon Managed Auth base URL (including /<db>/auth path)."
  default     = ""
}

variable "oidc_issuer" {
  type        = string
  description = "Optional OIDC issuer URL (when not using Neon Managed Auth)."
  default     = ""
}

variable "oidc_audience" {
  type        = string
  description = "Optional OIDC JWT audience claim."
  default     = ""
}

variable "oidc_jwks_uri" {
  type        = string
  description = "Optional explicit JWKS URI."
  default     = ""
}

variable "oidc_client_id" {
  type        = string
  description = "Optional OIDC PKCE public client ID (unused for Neon Managed Auth)."
  default     = ""
}

variable "cors_origins" {
  type        = string
  description = "Optional comma-separated allowed CORS origins."
  default     = ""
}

variable "custom_domain" {
  type        = string
  description = "Optional custom domain mapped to the Cloud Run service."
  default     = null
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
  description = "Optional iOS bundle ID expected on App Store Server Notifications V2."
  default     = ""
}

variable "app_store_apple_id" {
  type        = string
  description = "Optional numeric App Store appAppleId enforced on Production App Store Server Notifications V2."
  default     = ""
}
