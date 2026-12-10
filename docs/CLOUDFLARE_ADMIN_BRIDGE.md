# Cloudflare administration bridge

## Purpose

Use GitHub Actions as the controlled bridge between ChatGPT-assisted repository work and the Cloudflare API, without requiring a ChatGPT plan change or sharing Cloudflare credentials in chat.

The first increment is deliberately **read-only**. It inventories whether the GomoGie Cloudflare account exposes its Workers, D1, R2, Pages, KV and `hellogomogie.com` DNS resources to a dedicated audit token. It does not deploy, change DNS, write data, run migrations, or delete resources.

## Existing deployment is preserved

The repository already has Cloudflare deployment workflows using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Do not replace, rename, broaden, or reuse the existing deployment token for this audit bridge. Keep the current production deployment workflow unchanged.

The audit workflow uses a separate secret named `CLOUDFLARE_ADMIN_READ_TOKEN`.

## One-time setup

1. In Cloudflare, open **My Profile → API Tokens → Create Token → Create Custom Token**.
2. Name it `GomoGie GitHub Read-only Audit`.
3. Add only these read permissions:
   - Account: **Workers Scripts Read**
   - Account: **D1 Read**
   - Account: **Workers R2 Storage Read**
   - Account: **Cloudflare Pages Read**
   - Account: **Workers KV Storage Read**
   - Zone: **Zone Read**
   - Zone: **DNS Read**
4. Scope the account policy to the Cloudflare account that owns GomoGie. Scope the zone policy to `hellogomogie.com` only.
5. Do not add Billing, Memberships, User Details, API Tokens, or any Edit/Write permission.
6. Create the token. Cloudflare displays the token secret once; copy it directly into GitHub Actions Secrets. Never paste it into an issue, commit, workflow input, or ChatGPT conversation.
7. In the GitHub repository, open **Settings → Secrets and variables → Actions → New repository secret** and add:
   - `CLOUDFLARE_ADMIN_READ_TOKEN` = the new read-only token
   - `CLOUDFLARE_ACCOUNT_ID` = the existing account ID already used by the deployment workflows, if this secret is not already configured.
8. Run **Actions → Cloudflare infrastructure audit → Run workflow**.

Official references:
- [Cloudflare API token permissions](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)
- [Create a Cloudflare API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)
- [GitHub Actions secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)

## Interpreting the audit

Each resource group reports whether its list endpoint was accessible and, if so, the number of items returned. A permission or scope gap is reported as an HTTP status without printing the response body. The workflow summary intentionally excludes resource names, DNS record values, account identifiers, and secrets because this repository is public.

A successful audit proves only that the selected list endpoints are readable. It does not prove every Cloudflare API operation is permitted or that production has been changed.

## Controlled technical administration

The manual-only `.github/workflows/cloudflare-admin.yml` workflow adds a narrow allowlist of operations:

- `inventory`: read-only inventory of Workers, D1, R2, Pages, KV and the `hellogomogie.com` zone/DNS list.
- `dns_upsert`: create or update one DNS record inside `hellogomogie.com`.
- `dns_delete`: delete only the exact DNS record ID supplied at dispatch.
- `worker_deploy`: deploy the repository's existing `workers/api` Worker configuration.
- `r2_create_bucket`: create a new R2 bucket; it does not delete or overwrite a bucket.
- `kv_create_namespace`: create a new KV namespace; it does not delete or overwrite a namespace.

Every write operation requires the exact approval phrase `I_APPROVE_PRODUCTION_CHANGE` in the workflow input. The workflow does not accept arbitrary API URLs, arbitrary shell commands, credential values, or arbitrary D1 SQL. It does not expose billing, account ownership, membership, token management, database migration, database deletion, R2 deletion, KV deletion or Worker deletion operations.

D1 migration execution is intentionally disabled in this bridge pending a complete audit of all migration SQL, migration ordering, and production-applied migration state. Do not add a blanket `wrangler d1 migrations apply --remote` operation until that audit is complete.

The Cloudflare token stored in `CLOUDFLARE_ADMIN_READ_TOKEN` must actually have the relevant **Edit/Write** permissions for whichever write operation is selected. The GitHub secret name is only a label; it does not grant or restrict Cloudflare permissions. A token with Read-only permissions will allow inventory where scoped correctly but write jobs will fail. Review the token's actual Cloudflare permission list; never paste its value into chat or workflow inputs.

The workflow checks for the approval phrase before performing a write. It is manual-only and uses the repository `main` branch as the source for Worker deployment and D1 migrations. Existing production deployment workflows remain unchanged. Run the read-only inventory first, then use only the operation required for an approved task.

For GomoGie, GitHub `main` remains the source of truth. Cloudflare changes must be traceable to reviewed repository changes or a narrowly scoped approved operation. Fix the source rather than stacking patches, and never alter production just to test an unverified assumption.
