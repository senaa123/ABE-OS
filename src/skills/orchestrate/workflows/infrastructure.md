# Workflow: Infrastructure & DevOps
Authorization: configuration files in the repo. **Never** deploy, push images, apply to clusters or change cloud resources unless explicitly requested.
1. Inspect existing Dockerfiles, compose, CI workflows, IaC, env/config handling, secrets references (never print secret values).
2. Requirements: build reproducibility, environments, health checks, resource limits, observability, security (non-root, minimal images, pinned versions).
3. Implement/recommend changes (`infrastructure-engineer`). Validate locally where possible: `docker build`, `docker compose config`, CI linting, `terraform validate/plan` (plan only).
4. Report changes + manual steps the user must perform (deploys, secrets).
