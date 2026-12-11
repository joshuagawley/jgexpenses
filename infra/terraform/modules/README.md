# Infrastructure (Terraform)

Provider-agnostic Terraform structure designed to keep hosting cheap and low-TCO:

- `modules/`: Reusable building blocks (`compute`, `database`, `object_storage`, `dns`) to be implemented once the production hoster is chosen in **Phase 5** (e.g. single ~£4/mo Hetzner VPS with Caddy + Docker, or $0 free-tier PaaS such as Fly.io / Cloud Run + Neon + Cloudflare R2).
- `envs/prod/`: Environment composition wiring the chosen provider modules together without coupling application code to any cloud vendor.
