terraform {
  backend "gcs" {
    bucket = "jgexpenses-prod-jg-tfstate"
    prefix = "prod"
  }
}
