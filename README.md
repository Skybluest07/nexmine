# NEXMINE — Mine. Earn. Grow.

NEXMINE is a Telegram mining platform consisting of three connected applications inside a single monorepo:

1. **Telegram Bot (`@GetNexMineBot`) & Express API** — `apps/api` (deploy on Render)
2. **Customer Telegram Mini App** — `apps/web` (deploy on Cloudflare Pages)
3. **Private Owner Admin Dashboard** — `apps/admin` (deploy on a **separate** Cloudflare Pages project, e.g. `admin.nexmine.com`)
4. **Shared Constants & Economy Rules** — `packages/shared`

> Built on top of the original `novamine-app` fork and upgraded with real ledger accounting, row-level security hardening, TON Center verification, RBAC admin authentication, and live platform configuration.

---

## Architecture Overview

```
Telegram Users (@GetNexMineBot)
        │
        ▼
Customer Mini App (Cloudflare Pages: apps/web)
        │  Bearer User JWT
        ▼
NEXMINE API + Grammy Bot (Render: apps/api)  ◄── Bearer Admin JWT (separate secret/audience)
        │                                             ▲
        ├── Supabase PostgreSQL (Migrations 0001+0002)│
        ├── TON Center v2 API (incoming tx verify)    │
        └── Telegram Bot API (webhook + broadcasts)   │
                                                      │
Owner Admin Console (Cloudflare Pages: apps/admin ────┘)
```

- **Local / Unified Preview**: On port `3000`, `apps/api` serves the Customer App at `/` and the Owner Admin Dashboard at `/admin/`.
- **Production**: Deploy `apps/api` on Render, `apps/web` on Cloudflare Pages Project #1, and `apps/admin` on Cloudflare Pages Project #2.

---

## Database Setup (Supabase)

1. Create a new Supabase project.
2. Open **SQL Editor** and run migrations in order:
   - `supabase/migrations/0001_init.sql`
   - `supabase/migrations/0002_nexmine_upgrade.sql`
3. Migration `0002_nexmine_upgrade.sql` adds:
   - `app_config`, `tasks`, `shop_tiers`, `streak_claims`, `milestone_claims`
   - `ledger_transactions`, `idempotency_keys`, `ad_events`
   - `admin_users`, `admin_audit_logs`, `announcements`, `announcement_deliveries`
   - Atomic RPCs: `atomic_swap_hashes_to_ton`, `atomic_request_withdrawal`
   - `leaderboard_public` view
   - Security hardening: removes permissive `users_update_own` and `users_select_all_authed` RLS policies and enables RLS on every new table.
4. Note: When `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are not set (e.g. local preview), the API falls back to an in-memory database stub so all flows can be tested immediately.

---

## Environment Variables

### 1. Render (`apps/api` — service `nexmine-api`)

| Variable | Required | Purpose |
|---|---|---|
| `NODE_ENV` | Yes | `production` |
| `PORT` | Yes | `10000` (Render default) |
| `ALLOW_DEV_AUTH` | Yes | **`false`** in production |
| `PUBLIC_API_URL` | Yes | e.g. `https://nexmine-api.onrender.com` |
| `PUBLIC_APP_URL` | Yes | Customer Mini App URL (for bot Launch button) |
| `ADMIN_APP_URL` | Optional | Separate Admin Dashboard URL (e.g. `https://admin.nexmine.com`) |
| `CORS_ORIGINS` | Yes | Comma-separated origins: `https://app.nexmine.com,https://admin.nexmine.com` |
| `BOT_TOKEN` | Yes | Telegram bot token from `@BotFather` for `@GetNexMineBot` |
| `BOT_USERNAME` | Yes | `GetNexMineBot` |
| `BOT_WELCOME_IMAGE_URL` | Optional | HTTPS image URL sent on `/start` |
| `TELEGRAM_WEBHOOK_SECRET` | Yes | Auto-generated secret validating Telegram webhooks |
| `SUPABASE_URL` | Yes | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service-role key (server-side only, NEVER expose in `VITE_*`) |
| `SUPABASE_JWT_SECRET` | Yes | Supabase JWT secret (signs user JWTs) |
| `ADMIN_JWT_SECRET` | Yes | Distinct secret for Owner Admin JWTs (audience: `nexmine-admin`) |
| `ADMIN_SECRET` | Optional | Break-glass env secret for emergency owner login |
| `TON_WALLET_ADDRESS` | Yes (for shop) | Platform TON receiving wallet |
| `TONCENTER_API_URL` | Optional | Defaults to `https://toncenter.com/api/v2` |
| `TONCENTER_API_KEY` | Recommended | TON Center API key for higher rate limits |
| `AD_POSTBACK_SECRET` | Optional | Secret for server-to-server rewarded ad postbacks |

### 2. Cloudflare Pages Project #1 — Customer Mini App (`apps/web`)

- **Build command**: `npm run build:web`
- **Build output directory**: `apps/web/dist`
- **Root directory**: `/` (monorepo root)

| Variable | Purpose |
|---|---|
| `VITE_API_BASE_URL` | Render API URL (e.g. `https://nexmine-api.onrender.com`) |
| `VITE_APP_URL` | Public URL of this customer Mini App |
| `VITE_BOT_USERNAME` | `GetNexMineBot` |
| `VITE_SUPABASE_URL` | Supabase project URL (optional for realtime balance updates) |
| `VITE_SUPABASE_ANON_KEY` | Supabase anon/publishable key |
| `VITE_TON_WALLET_ADDRESS` | Platform TON wallet address (public) |

### 3. Cloudflare Pages Project #2 — Owner Admin Console (`apps/admin`)

- **Build command**: `npm run build:admin:standalone`
- **Build output directory**: `apps/admin/dist`
- **Root directory**: `/` (monorepo root)

| Variable | Purpose |
|---|---|
| `VITE_API_BASE_URL` | Render API URL (e.g. `https://nexmine-api.onrender.com`) |
| `VITE_BASE_PATH` | `/` (default for dedicated subdomain) |

> **Never** place `SUPABASE_SERVICE_ROLE_KEY`, `BOT_TOKEN`, `ADMIN_SECRET`, or `ADMIN_JWT_SECRET` inside any `VITE_*` variable.

---

## Automated GitHub-Push Deployment

Pushing to `main` runs `.github/workflows/deploy.yml` automatically in safe order (with `concurrency: cancel-in-progress: false` so migrations never collide or get interrupted):

1. **CI validation** — typecheck, build (`web`, `admin`, `api`), and integration tests.
2. **Change detection** — deploys only the services affected by the push (`workflow_dispatch` deploys all).
3. **Supabase migrations** — `supabase db push --linked --yes` applies pending SQL files in `supabase/migrations/` (`0001_init.sql`, `0002_nexmine_upgrade.sql`, `0003_owner_bootstrap_lock.sql`, and any future migrations) in order and tracks applied versions automatically.
4. **Render backend deploy** — triggers `RENDER_DEPLOY_HOOK_URL` *only after* migrations succeed (`autoDeploy: false` in `render.yaml`), then polls `/health` until the new commit SHA is live.
5. **Telegram webhook sync & verification** — runs `scripts/register-telegram-webhook.mjs` to register and verify `https://<api>/telegram/webhook` with `TELEGRAM_WEBHOOK_SECRET`.
6. **Cloudflare Pages deploys** — builds and publishes `apps/web/dist` and `apps/admin/dist` to their two separate Cloudflare Pages projects.
7. **Post-deploy health check** — confirms HTTP 200 on `/health`, `/shop`, `/api/admin/auth/status`, the Customer Mini App, and the Owner Admin Console.

### One-Time GitHub Actions Secrets (`Settings -> Secrets and variables -> Actions`)

| Secret | Used By | Notes |
|---|---|---|
| `SUPABASE_ACCESS_TOKEN` | Migrations | Supabase personal access token |
| `SUPABASE_PROJECT_REF` | Migrations | Project reference ID from Supabase Settings → General |
| `SUPABASE_DB_PASSWORD` | Migrations | Database password for the Supabase project |
| `SUPABASE_URL` | Customer Web build | Same URL set on Render |
| `VITE_SUPABASE_ANON_KEY` | Customer Web build | Public anon/publishable key |
| `RENDER_DEPLOY_HOOK_URL` | Render trigger | Render service Settings → Deploy Hook |
| `PUBLIC_API_URL` | Render wait + Webhook + Web/Admin builds | e.g. `https://nexmine-api.onrender.com` |
| `PUBLIC_APP_URL` | Web build + health check | Customer Mini App URL |
| `ADMIN_APP_URL` | Health check | e.g. `https://admin.nexmine.com` |
| `BOT_TOKEN` | Webhook sync | From `@BotFather` for `@GetNexMineBot` |
| `BOT_USERNAME` | Web build | Optional (defaults to `GetNexMineBot`) |
| `TELEGRAM_WEBHOOK_SECRET` | Webhook sync | Paste the **exact same value** set on Render |
| `TON_WALLET_ADDRESS` | Web build | Platform public TON wallet |
| `CLOUDFLARE_API_TOKEN` | Cloudflare Pages deploy | Token with `Cloudflare Pages: Edit` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Pages deploy | Account ID from Cloudflare dashboard |
| `CLOUDFLARE_WEB_PROJECT` | Cloudflare Pages deploy | Project name for `apps/web` |
| `CLOUDFLARE_ADMIN_PROJECT` | Cloudflare Pages deploy | Project name for `apps/admin` |

### First-Run Owner Setup
Once deployed, open your Owner Admin Console URL (`https://admin.nexmine.com`). When no owner exists in `admin_users`, the console presents the one-time **Create Owner Account** form (password hashed with `scrypt`). Migration `0003_owner_bootstrap_lock.sql` enforces a database-level single-owner unique index so initialization can only succeed once and cannot be raced.

---

## Local Development & Verification

```bash
npm install
npm run build        # Builds apps/web, apps/admin (/admin/), and apps/api
npm run lint         # Type-checks apps/api
npm test             # Runs automated integration test suite (apps/api/tests/economy.test.mjs)
npm run dev          # Serves Customer App (/) + Admin Console (/admin/) + API on port 3000
```

## Notes on On-Chain Verification & Payouts
- **Incoming TON Shop Payments**: Verified server-side via TON Center v2 (`getTransactions`). If `TON_WALLET_ADDRESS` is unset or TON Center cannot confirm the tx, the order stays honestly marked `unconfigured` or `pending_verification` — credits are never granted from unverified client hashes.
- **Withdrawals**: Reviewed manually by an administrator in the Owner Console (`Withdrawals`). Marking a withdrawal **Approved** records the operator-supplied tx hash; **Reject & Refund** restores the user's TON balance atomically with an immutable ledger entry.
- **Rewarded Ads**: Provider-ready server-side endpoints (`/ads/status`, `/ads/session`, secret-protected `/ads/postback`). No unverified client ad scripts are bundled.
