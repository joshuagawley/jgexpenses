variable "project_name" {
  type        = string
  description = "Project identifier used for resource naming and tags."
  default     = "jgexpenses"
}

variable "environment" {
  type        = string
  description = "Deployment environment name."
  default     = "prod"
}

variable "region" {
  type        = string
  description = "Primary deployment region (UK/EU preferred for low latency to UK banks)."
  default     = "eu-west"
}
