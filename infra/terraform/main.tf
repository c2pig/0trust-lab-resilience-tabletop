provider "cloudflare" {}

provider "google" {
  project = var.gcp_project_id
  region  = var.gcp_region
}

# Static SPA hosting only (dist/); API traffic is routed by 0trust-lab-router to Cloud Run.
module "resilience_tabletop_lab" {
  source = "git::https://github.com/c2pig/managed-infrastructure.git//modules/cloudflare-pages-lab?ref=v1.1.0"

  cloudflare_account_id = var.cloudflare_account_id
  cloudflare_zone_id    = var.cloudflare_zone_id
  state_kv_namespace_id = var.state_kv_namespace_id
  pages_project_name    = "0trust-lab-resilience-tabletop"
  enable_custom_domain  = false

  plain_env_vars = {
    ENVIRONMENT = var.environment
  }

  secret_env_vars = {}
}

# Dedicated sandbox bucket with Object Retention enabled for real WORM probes ($0/mo idle via 1d lifecycle cleanup).
resource "google_storage_bucket" "worm_vault" {
  name                        = "0trust-lab9-worm-${var.gcp_project_id}"
  project                     = var.gcp_project_id
  location                    = var.gcp_region
  uniform_bucket_level_access = true
  enable_object_retention     = true
  force_destroy               = true

  lifecycle_rule {
    condition {
      age = 1
    }
    action {
      type = "Delete"
    }
  }

  labels = {
    managed-by  = "terraform"
    environment = var.environment
    lab         = "resilience-tabletop"
    purpose     = "worm-object-lock-sandbox"
  }
}

# Cloud Run API backend + Firestore Native state (min_instance_count = 0, $0 idle cost).
module "cloud_run_lab" {
  source = "git::https://github.com/c2pig/managed-infrastructure.git//modules/cloud-run-lab?ref=v1.1.0"

  gcp_project_id                 = var.gcp_project_id
  gcp_region                     = var.gcp_region
  lab_slug                       = "resilience-tabletop"
  image                          = var.cloud_run_image
  environment                    = var.environment
  firestore_collection           = var.firestore_collection
  lab_router_secret_id           = var.lab_router_secret_id
  deployer_service_account_email = var.deployer_service_account_email

  plain_env_vars = merge(
    {
      WORM_BUCKET_NAME = google_storage_bucket.worm_vault.name
    },
    var.otlp_endpoint != "" ? { OTLP_ENDPOINT = var.otlp_endpoint } : {}
  )

  secret_env_vars = merge(
    var.otlp_auth_header_secret_id != "" ? { OTLP_AUTH_HEADER = var.otlp_auth_header_secret_id } : {}
  )
}

# Scoped Object Admin on the sandbox WORM bucket only (Locked object retention still blocks delete/shorten with 403).
resource "google_storage_bucket_iam_member" "worm_vault_object_admin" {
  bucket = google_storage_bucket.worm_vault.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${module.cloud_run_lab.service_account_email}"
}
