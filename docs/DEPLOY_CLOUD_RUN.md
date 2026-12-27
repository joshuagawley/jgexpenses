# Deploying JGExpenses to Google Cloud Run (`europe-west2`)

Terraform ([infra/terraform/envs/prod](../infra/terraform/envs/prod/main.tf)) is the single source of truth for the Cloud Run service, Artifact Registry, Secret Manager secret shell, IAM, and enabled GCP APIs, with versioned remote state stored in `gs://jgexpenses-prod-jg-tfstate`.

Both the Rust API and the static Web/WASM bundle are served from the same origin (`STATIC_DIR=/app/web`).

---

## 1. Prerequisites

1. **Neon Postgres & Neon Managed Auth (`aws-eu-west-2` London):**
   - Project `purple-tooth-21010148` (`production` branch `br-empty-tooth-bjbvy597`) is connected via GCP Secret Manager secret `jgexpenses-prod-database-url` (migrations in `backend/migrations/` run automatically on container boot).
   - Neon Managed Auth (`better_auth`) is enabled on the branch and provides passwordless Email OTP sign-in and EdDSA JWTs (`NEON_AUTH_BASE_URL`).
   - Add your Cloud Run origin `https://<service-url>` (no trailing slash) to **Trusted Domains** in Neon Auth (`neon neon-auth domain add <service-url>`). Local `http://localhost:5173` works while `allow_localhost` is enabled.
2. **GCP Application Default Credentials** (one-time on your laptop so Terraform can authenticate):
   ```bash
   gcloud auth application-default login
   ```

---

## 2. Bootstrap & Apply with Terraform

If the Artifact Registry repository or Secret Manager secret was provisioned beforehand, import them into the GCS state once before applying:

```bash
cd infra/terraform/envs/prod
cp terraform.tfvars.example terraform.tfvars
# Verify project_id, image_uri, and neon_auth_base_url in terraform.tfvars

terraform init

# Import existing resources if they already exist in GCP:
terraform import module.cloud_run.google_artifact_registry_repository.containers \
  projects/jgexpenses-prod-jg/locations/europe-west2/repositories/jgexpenses
terraform import module.cloud_run.google_secret_manager_secret.database_url \
  projects/jgexpenses-prod-jg/secrets/jgexpenses-prod-database-url

terraform apply
```

Terraform outputs `service_url` — add `${service_url}` (without a trailing slash) to Neon Managed Auth's **Trusted Domains**.

---

## 3. Pushing New Releases

### Recommended: Publish a GitHub Release

Publishing a GitHub Release automatically triggers [deploy-prod.yml](../.github/workflows/deploy-prod.yml) (non-prerelease only):

```bash
gh release create v0.1.0 --generate-notes
```

Or publish a release in the GitHub UI. When published:
1. `domain`, `core`, `backend`, `web`, `design`, and `infra` run selectively based on Moon's affected graph, executing each project's CI tasks (`moon run domain:ci`, `moon run '#core:ci'`, `moon run backend:ci`, `moon run web:ci`, etc.) and reusing `backend-binary` and `web-dist` artifacts for `e2e` and deploys.
2. `deploy` packages them in [Dockerfile.runtime](../Dockerfile.runtime) (~15s container build), tags the image with the release tag, pushes it to Artifact Registry, validates and applies Terraform against `gs://jgexpenses-prod-jg-tfstate`, and smoke-tests `/healthz`.
3. Marking a release as a **pre-release** skips the production deploy.
4. Manual `workflow_dispatch` remains available as a fallback (with an optional `image_tag` input, defaulting to the commit SHA).
5. The Terraform plan is written to the job summary, and the deploy stops before applying if it deletes or replaces any resource. After reviewing it, run the CI workflow manually from the release tag with `allow_destroy` enabled.

To configure [deploy-prod.yml](../.github/workflows/deploy-prod.yml) in GitHub:
- **Secrets:** `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_DEPLOY_SERVICE_ACCOUNT`
- **Variables (required):** `GCP_PROJECT_ID`, `NEON_AUTH_BASE_URL`
- **Variables (optional):** `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_AUDIENCE`, `OIDC_JWKS_URI`, `CORS_ORIGINS`, `CUSTOM_DOMAIN`, `RECEIPT_PARSER_ENABLED`, `RECEIPT_PARSER_API_URL`, `RECEIPT_PARSER_MODEL`, `APP_STORE_BUNDLE_ID` (defaults to `com.jgexpenses`), `APP_STORE_APPLE_ID`

---

## 3a. Live Receipts, Daily FX & Bank Statement Ingestion

- **Durable receipt storage (GCS):** Terraform provisions a private `europe-west2` GCS bucket (`<project>-<env>-receipts`) with `roles/storage.objectUser` granted to the Cloud Run service account and `RECEIPT_GCS_BUCKET` injected automatically (zero static keys).
- **Gemini vision receipt parsing:** Terraform provisions a Secret Manager secret shell (`jgexpenses-<env>-receipt-parser-api-key`). Add a Gemini API key version before enabling it:
  ```bash
  printf '%s' "$GEMINI_API_KEY" | gcloud secrets versions add jgexpenses-prod-receipt-parser-api-key --data-file=-
  ```
  Then set `receipt_parser_enabled = true` (or GitHub variable `RECEIPT_PARSER_ENABLED=true`). Defaults target `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` with `gemini-2.5-flash`.
- **Daily FX ingestion (Frankfurter / ECB):** Terraform creates a Cloud Scheduler job (`jgexpenses-<env>-fx-daily`) at `30 16 * * 1-5` (`Etc/UTC`) that `POST`s to `/v1/internal/fx/refresh` with an OIDC token verified against `FX_SCHEDULER_SERVICE_ACCOUNT` and `FX_SCHEDULER_AUDIENCE`. The backend also catches up missing/stale rates on startup and when creating a group in a new base currency.
- **Daily scheduled settlements:** Terraform creates a Cloud Scheduler job (`jgexpenses-<env>-scheduled-settlements-daily`) at `0 6 * * *` (`Etc/UTC`) that `POST`s to `/v1/internal/scheduled-settlements/run` with the same scheduler OIDC identity. The backend also materializes due scheduled settlements on startup and during group syncs.
- **Bank statement inbox:** Users can import owner-private CSV (Monzo, Starling, Barclays, HSBC, Lloyds, Amex, Revolut, generic) and OFX/QFX statements directly in the Bank inbox UI via `POST /v1/bank-inbox/import`.

### Alternative: Local Cloud Build + Terraform

Build & push a new image via Cloud Build using [cloudbuild.yaml](../cloudbuild.yaml) (uses `E2_HIGHCPU_8` + BuildKit remote layer caching against `:buildcache` in Artifact Registry, plus prebuilt `wasm-pack` and Cargo dependency stub layers):

```bash
gcloud builds submit \
  --project=jgexpenses-prod-jg \
  --region=europe-west2 \
  --config=cloudbuild.yaml \
  --substitutions=_TAG=v3 .
```

Or via `TAG=v3 moon run root:deploy-image`. Update `image_uri` in `terraform.tfvars` and run `terraform -chdir=infra/terraform/envs/prod apply`.

---

## 4. Custom Domains (Cloudflare)

| Environment | URL | Upstream |
| --- | --- | --- |
| dev | https://jgexpenses-dev.joshuagawley.com | `jgexpenses-dev-301977695947.europe-west2.run.app` |
| prod | https://jgexpenses.joshuagawley.com | `jgexpenses-prod-301977695947.europe-west2.run.app` |

Cloud Run domain mappings cannot be created in `europe-west2`, so a Cloudflare Worker ([infra/cloudflare/proxy](../infra/cloudflare/proxy)) proxies each domain to its run.app URL. The Worker Custom Domain creates the DNS record and edge certificate. Names stay one level deep because Cloudflare's free Universal SSL only covers `*.joshuagawley.com`.

```bash
cd infra/cloudflare/proxy
wrangler login            # once
wrangler deploy --env dev
wrangler deploy --env prod
```

Each domain must also be listed in Neon Managed Auth's **Trusted Domains** for its branch, and in the `CORS_ORIGINS` GitHub variable if that is set.
