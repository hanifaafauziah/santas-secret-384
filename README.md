# Santa’s Secret 384

**“A Little Gift, A New Connection · Korps Soedirman”**

Santa’s Secret 384 is a Secret Santa gift-exchange management, constraint-based pairing, and one-time scratch-card reveal web application built for a 384-participant cohort (`Nomor Serdik` / `nosis`). It pairs a zero-framework static frontend and Vercel serverless OIDC participant API with a Supabase PostgreSQL backend and Edge Functions.

For step-by-step preview verification and production launch procedures, see [DEPLOYMENT.md](DEPLOYMENT.md).

---

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Routes and Entry Points](#routes-and-entry-points)
- [Participant Flow (P3MDI Truth SSO & One-Time Reveal)](#participant-flow-p3mdi-truth-sso--one-time-reveal)
- [Committee / Admin Dashboard](#committee--admin-dashboard)
- [Pairing Rules & Matching Engine](#pairing-rules--matching-engine)
- [Security & Privacy Controls](#security--privacy-controls)
- [Repository Structure](#repository-structure)
- [Environment Configuration](#environment-configuration)
- [Local Setup, Testing, and Build](#local-setup-testing-and-build)
- [Database & Edge Function Assets](#database--edge-function-assets)
- [CI & Deployment](#ci--deployment)

---

## Architecture Overview

```text
Browser (Participant)                  Browser (Committee)
   │ /participant.html                    │ /admin.html
   ▼                                      ▼
Vercel Static Hosting (dist/)          Supabase Auth (Email + Password)
   │                                      │
   ├─► /api/participant.mjs               └─► Supabase Edge Function
   │   /api/truth-callback.mjs                (supabase/functions/santa-v2)
   │   (Node.js + openid-client PKCE)             │
   │                                              │
   └──────────────────────┬───────────────────────┘
                          ▼
             Supabase PostgreSQL (RPCs + RLS)
       (service_role only; public/anon/auth revoked)
```

1. **Static Frontend (`frontend/`)**: Vanilla HTML, CSS, and JavaScript (`app.js`, `participant.js`, `style.css`) compiled into `dist/` by `build.mjs` with zero frontend runtime dependencies.
2. **Same-Origin Participant API (`api/`)**: Vercel Node.js serverless handlers (`api/participant.mjs`, `api/truth-callback.mjs`) implementing P3MDI Truth OAuth2/OIDC Authorization Code + S256 PKCE authentication, HttpOnly session cookies, and audited RPC calls.
3. **Database & Pairing Engine (`supabase/*.sql`)**: PostgreSQL tables, row-level security policies, advisory-locked matching/redraw functions (`pg_advisory_xact_lock`), audit logs, and reporting RPCs.
4. **Admin Edge Function (`supabase/functions/santa-v2/index.ts`)**: Verifies Supabase Auth JWTs against `public.santa_admins` and routes committee actions to PostgreSQL RPCs using `service_role`.

---

## Routes and Entry Points

`build.mjs` intentionally keeps the public root closed (`dist/index.html` is removed) and publishes the following routes under `dist/`:

| Route | Source | Audience | Purpose |
| :--- | :--- | :--- | :--- |
| `/` (404) | `build.mjs` (`dist/404.html`) | Public | Closed placeholder (`"Halaman peserta sementara tidak tersedia."`). |
| `/participant.html` | `frontend/participant.html`, `frontend/participant.js` | Participants | Truth SSO sign-in, serdik lookup, identity confirmation, scratch card, and one-time recipient reveal. |
| `/admin.html` | `frontend/index.html`, `frontend/app.js` | Committee | Authenticated admin dashboard (overview, roster, requests, categories, resets, CSV exports, audit trail). |
| `/admin.html?demo=1` | `frontend/index.html`, `frontend/app.js` | Demo / QA | In-browser dummy dashboard (384 synthetic participants in `localStorage`) with production mutations disabled. |
| `/demo.html` | `prototype/index.html` → `dist/demo.html` + `dist/demo.js` | Demo / QA | Isolated 5-step participant UI prototype backed by `mockAPI` (no backend calls; CSP-compliant external script). |
| `/truth-demo.html` | `frontend/participant.html`, `frontend/participant.js` | Demo / QA | Truth SSO demo flow (`mode=demo`, gated by `SANTA_DEMO_ENABLED=true`) backed by isolated dummy sessions/audit (`supabase/truth_sso_demo.sql`) and `__Host-santa-demo-session`. |
| `/api/participant` | `api/participant.mjs` | Participant UI | Same-origin endpoint supporting `login`, `me`, `lookup`, `reveal`, and `logout` actions (plus `mode=demo` isolation). |
| `/api/truth-callback` | `api/truth-callback.mjs` | OIDC Provider | OAuth2/OIDC callback endpoint exchanging the authorization code and opening a participant session. |

---

## Participant Flow (P3MDI Truth SSO & One-Time Reveal)

Participant access is gated server-side by `SANTA_PARTICIPANTS_ENABLED=true` (and the isolated Truth SSO demo at `/truth-demo.html` is gated separately by `SANTA_DEMO_ENABLED=true`). When disabled, `/api/participant` returns HTTP `503` (`{ "error": "closed" }`) and `participant.js` displays an unavailable screen.

### Authentication & Session Lifecycle (`api/participant.mjs`)

1. **Login (`GET /api/participant?action=login`)**:
   - Discovers the OIDC provider configured via `TRUTH_ISSUER` using `openid-client` with non-repudiation checks enabled (`oidc.enableNonRepudiationChecks`).
   - Requests `scope: 'openid profile email'` and generates a PKCE code verifier (`S256`), `state`, and `nonce`, serialized into a 10-minute `__Host-santa-flow` cookie signed with HMAC-SHA256 (`SANTA_FLOW_SECRET`).
2. **Callback (`GET /api/truth-callback`)**:
   - Validates the signed flow cookie and completes `oidc.authorizationCodeGrant`.
   - Extracts `sub`, `iss`, `email`, and `name` / `given_name` (falling back to `oidc.fetchUserInfo` if needed).
   - Parses `Nomor Serdik` from `name` (`^Serdik\s+([0-9]{1,12})$`). In production, accounts without a valid `Serdik <number>` are rejected (`?error=serdik_missing`); in `mode=demo`, `nosis` is optional.
   - Generates a 32-byte hex session token, logs out any prior session cookie, binds `identity_nosis` via `santa_truth_audit_login` (or `santa_truth_demo_login` in `mode=demo`), and sets `__Host-santa-session` (or `__Host-santa-demo-session` for demo; `Max-Age=7200`, `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`).
3. **Audited Operations (`me`, `lookup`, `reveal`, `logout`)**:
   - `POST` actions (`lookup`, `reveal`, `logout`) enforce same-origin checks (`req.headers.origin === SANTA_ORIGIN`).
   - In production, `santa_truth_audit_participant` resolves the participant solely from the session-bound `nosis` (ignoring any client-supplied `X-Serdik`), and `me` returns the participant's own profile directly. In `mode=demo`, `X-Serdik` remains optional for testing other dummy numbers.
   - `reveal` requires a 64-hex `X-Reveal-Key` header, hashes it together with the session token (`sha256(session + ':' + retryKey)`), and passes it to `santa_truth_audit_participant`.

### 4-Step Participant UI (`frontend/participant.js`)

1. **Step 1 — Sign-In**: Displays Truth SSO sign-in when unauthenticated; once signed in, production skips manual `Nomor Serdik` entry and loads the participant's own profile directly (while `/truth-demo.html` supports both auto-resolved Step 2 and optional manual dummy lookup).
2. **Step 2 — Identity Confirmation (*Is This You?*)**: Displays the participant’s `Nomor Serdik`, `Nama`, `Asal Perusahaan`, `Grup`, `Elemen`, `Kelas`, and mapped `Keluarga Asuh` name (1–20 mapped to `Meteor` through `Galaksi`).
3. **Step 3 — Interactive Scratch Card (*Your Little Secret*)**:
   - Renders a metallic gold-foil HTML5 `<canvas>` (`640×420`).
   - Crossing `6%` erased coverage calls `POST /api/participant?action=reveal` with a `sessionStorage`-persisted `X-Reveal-Key` (`santaTruthPendingReveal:<nosis>`).
   - Crossing `55%` coverage (or clicking the accessible **Buka kartu tanpa menggosok** button) reveals the recipient name and unlocks the detail view.
   - If the network drops right after reveal, reloading within the 5-minute `reveal_retry_until` window automatically recovers the recipient card using the stored `X-Reveal-Key`.
4. **Step 4 — One-Time Reveal & Keepsake Download**:
   - Displays the recipient’s full profile card, confetti celebration (respecting `prefers-reduced-motion`), screenshot reminder, and committee WhatsApp contact link.
   - **Unduh kartu rahasia** renders a `1080×1440` festive PNG keepsake on an offscreen canvas (`my-little-secret-<nosis>.png`) with automatic multi-line text fitting.
   - Subsequent attempts to open the same `nosis` after the retry window expires show the *"Kartu sudah dibuka!"* state without re-exposing the recipient.
   - `beforeunload` warns before closing while a recipient is displayed, `pagehide` scrubs `#result` and `#scratchName` from the DOM, and `pageshow` (`event.persisted`) reloads to avoid stale bfcache state.

---

## Committee / Admin Dashboard

The committee UI (`frontend/index.html` + `frontend/app.js`) authenticates via Supabase Auth password grant and requires an active row in `public.santa_admins`.

### Dashboard Tabs

- **Ringkasan (`overview`)**:
  - Top-level stat cards (Total peserta, Pasangan kado, Sudah konfirmasi, Sudah scratch, Belum scratch) with click-through filtering to the People tab.
  - Overall scratch-card progress bar and per-group / per-element / per-category breakdown.
  - **Salin daftar belum scratch** clipboard helper.
  - **Validasi integritas undian** (`santa_v2_admin_diagnostics`) separating hard-rule checks from permitted exceptions/completeness checks, with modal drill-downs listing affected pairs.
- **Peserta (`people`)**:
  - Paginated (20 rows/page) giver → recipient table sorted by `Nomor Serdik`.
  - Search by name, `nosis`, or company; filter by confirmation/scratch status, giver vs recipient scope, `Grup`, `Elemen`, `Kelas`, `Keluarga Asuh`, `Perusahaan`, and `Kategori` (`Reguler` / `Kepompong`).
- **Request (`request`) & Kategori (`category`)**:
  - **Kategori Kepompong**: Manage participants assigned to the `kepompong` sub-pool via search picker or bulk `nosis` list, with single-member removal validation.
  - **Request penerima tertentu**: Assign or cancel (`BATAL REQUEST`) manual giver → recipient requests.
  - Both flows run a server-side preview (`categoryPreview` / `requestPreview`) returning an MD5 `signature` and exact diff of affected pairs before requiring typed confirmation (`SIMPAN`) on apply.
- **Pengaturan (`settings`)**:
  - **Import & Randomize** (before lock): Import UTF-8 CSV master data (up to 384 participants) and run initial pairing (`ACAK`).
  - **Buka undian (`release`)**: Opens participant access once locked.
  - **Reset & Recovery**:
    - *Reset individu* (typed `RESET`): Clears a single participant's confirmation/reveal/given timestamps while keeping their recipient unchanged.
    - *Reset semua progress* (typed `RESET SEMUA`): Clears progress for all participants while keeping existing pairings.
    - *Reset randomisasi* (typed `RESET RANDOMISASI`): Backs up current pairings to `santa_v2_draw_backup`, re-runs weighted matching for mutable participants, and protects frozen pairs.
  - **Exports**:
    - `Unduh master gabungan` (`masterExport` → `master-gabungan-santas-secret.csv`, 23 columns with WIB timestamps).
    - `Unduh progress Truth` (`progressReport` → `santa-progress-truth.csv`, excluding recipient identities and OIDC subjects).
    - `Export semua CSV` (`santa-tracking.csv`) and `Export hasil filter` (`santa-tracking-filtered.csv`).
- **Riwayat aktivitas (`activity`)**:
  - Server-recorded audit trail (`santa_v2_admin_activity`) filterable by search query, action type, and WIB (`Asia/Jakarta`) date range.

---

## Pairing Rules & Matching Engine

The PostgreSQL matching engine (`santa_v2_ranked_match`, `santa_v2_redraw`, `santa_v2_adjust`) solves a constrained maximum-cardinality bipartite matching problem over the 384-participant roster under `pg_advisory_xact_lock(3842026)`:

### Hard Rules (Mandatory)
- **384-Participant Bijection**: Every participant gives to and receives from exactly one unique participant; no self-pairing.
- **Category Isolation**: `reguler` participants only pair within `reguler`; `kepompong` participants only pair within `kepompong`.
- **Foster Family (`foster_family` 1–20)**: Givers and recipients must belong to different foster families (with the sole documented Kepompong exception between `nosis` `358` and `384`).
- **Class Separation**: `reguler` participants without a `manual_request` must have a different `class_name` from their recipient (`kepompong` and approved `manual_request` pairs are exempt).
- **Group + Element Separation**: A giver and recipient cannot share **both** the same `group_name` and the same `element_name`.
- **Protected Pairs**: Participants who already have `revealed_at`, `given_at`, or `manual_request` set keep their locked pairing during redraws and adjustments.

### Tiered Optimization Preferences (`supabase/group4_fallback_priority.sql`)
When selecting mutable pairs, `santa_v2_ranked_match` prefers candidates in ranked tiers:
1. Different `group_name` **and** different `element_name` (highest priority).
2. Different `group_name`, same `element_name`.
3. Same `group_name = '4'` fallback (with different `element_name`).
4. Other same `group_name` fallback (with different `element_name`).
5. Within tiers, random exponential weighting applies a `0.65` multiplier when `company_match` matches so different companies are favored.

---

## Security & Privacy Controls

- **Strict HTTP Headers (`vercel.json`)**:
  - `Content-Security-Policy`: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://uybwxnknvkwtmesgiret.supabase.co; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`
  - `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`.
- **Cookie & Token Hygiene**:
  - `__Host-santa-flow` and `__Host-santa-session` use `Secure`, `HttpOnly`, `SameSite=Lax`, and `Path=/`.
  - Session tokens and reveal retry keys are SHA-256 hashed before database storage (`santa_truth_login_sessions`, `santa_v2_people.reveal_retry_hash`).
  - `santa_flow_secret` validation uses `crypto.timingSafeEqual`.
- **Database Privilege Isolation**:
  - RLS is enabled on all tables; `public`, `anon`, and `authenticated` privileges are revoked from tables and RPCs. Only `service_role` invokes privileged RPCs.
- **Injection & XSS Defenses**:
  - Frontend DOM rendering escapes dynamic values (`esc()`); CSV exports neutralize spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).

---

## Repository Structure

```text
.
├── .github/workflows/
│   └── verify.yml                     # PR CI: npm ci, npm test, npm run build (Node 22)
├── api/
│   ├── participant.mjs                # Vercel serverless OIDC & participant session/reveal handler
│   └── truth-callback.mjs             # Vercel serverless OIDC callback wrapper
├── frontend/
│   ├── app.js                         # Admin dashboard & legacy demo logic
│   ├── index.html                     # Admin dashboard HTML shell (built to dist/admin.html)
│   ├── participant.html               # Truth SSO participant HTML shell + inline SVG sprites
│   ├── participant.js                 # Truth SSO 4-step UI, scratch canvas & PNG keepsake generator
│   └── style.css                      # Shared festive design system & admin dashboard styles
├── original/
│   └── part0.b64 .. part6.b64         # Base64-encoded archival reference slices
├── prototype/
│   ├── index.html                     # Standalone 5-step mock participant UI prototype
│   └── README.md                      # Prototype handover notes & audit design guidelines
├── supabase/
│   ├── functions/
│   │   ├── santa-v2/index.ts          # Active V2 Edge Function (status, admin & committee RPC router)
│   │   └── santa-api/index.ts         # Legacy V1 Edge Function (santa_rpc)
│   ├── schema.sql                     # Original V1 schema & santa_rpc
│   ├── personal_v2.sql                # V2 schema (santa_v2_people, santa_v2_settings, santa_v2_rpc)
│   ├── truth_identity_audit.sql       # Truth OIDC sessions & open audit RPCs (used by api/participant.mjs)
│   ├── truth_participants.sql         # Truth link table & santa_truth_committee RPC (used by santa-v2)
│   ├── truth_sso_demo.sql             # Isolated Truth SSO demo sessions & audit RPCs (mode=demo)
│   └── *.sql                          # Incremental SQL migrations & matching/audit updates
├── test/
│   ├── participant-ui.test.mjs        # Unit/integration tests for participant.html & participant.js
│   └── truth-participants.test.mjs    # PGlite & API tests for participant gating, sessions & reporting
├── .env.example                       # Required server-side environment variable template
├── .gitignore                         # Ignores node_modules, dist, .env*, .vercel
├── build.mjs                          # Syntax checks & builds static dist/ output
├── DEPLOYMENT.md                      # Preview verification & production launch runbook
├── package.json                       # Node 22 engine, openid-client, @electric-sql/pglite
└── vercel.json                        # Vercel build config & security/CSP headers
```

---

## Environment Configuration

Copy `.env.example` for local/server configuration (never commit `.env*` files or expose `SUPABASE_SERVICE_ROLE_KEY` or `SANTA_FLOW_SECRET` to the client):

| Variable | Description |
| :--- | :--- |
| `SANTA_PARTICIPANTS_ENABLED` | Feature gate for `/api/participant` and `/api/truth-callback`. Keep `false` until roster links and launch checks pass; set `true` to open participant access. |
| `SANTA_DEMO_ENABLED` | Optional feature gate (`true`/`false`) for the isolated Truth SSO demo route (`/truth-demo.html` / `mode=demo`). |
| `SANTA_ORIGIN` | Canonical HTTPS origin without a trailing path (e.g., `https://your-santa-host.example`). Used for redirect URI construction and POST `Origin` checks. |
| `SANTA_FLOW_SECRET` | 32 random bytes encoded as 64 lowercase hex characters (`[a-f0-9]{64}`) for HMAC-signing the short-lived OIDC PKCE flow cookie. |
| `TRUTH_ISSUER` | Exact HTTPS OIDC issuer URL of the dedicated P3MDI Truth confidential application. |
| `TRUTH_CLIENT_ID` | OAuth2/OIDC client ID registered in P3MDI Truth. |
| `TRUTH_CLIENT_SECRET` | OAuth2/OIDC client secret registered in P3MDI Truth. |
| `SUPABASE_URL` | Target Supabase project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase `service_role` key used exclusively server-side to call restricted PostgreSQL RPCs. |

---

## Local Setup, Testing, and Build

### Prerequisites
- **Node.js 22.x** (specified in `package.json` `engines` and `.github/workflows/verify.yml`).

### Commands

```bash
# Install exact dependencies
npm ci

# Run the Node.js test suite (node --test)
npm test

# Syntax-check frontend/API scripts and build static assets into dist/
npm run build
```

### What `npm test` Covers
- `test/participant-ui.test.mjs`: Validates strict CSP compliance of `frontend/participant.html` (no inline scripts or event handlers, required SVG symbols), closed `503` handling, Truth SSO login prompts, full lookup → confirm → scratch → PNG card download → logout flow, `X-Reveal-Key` reuse on transient failure, reload recovery within the retry window, and `pagehide` DOM scrubbing.
- `test/truth-participants.test.mjs`: Verifies `api/participant.mjs` defaults to closed (`503`), and runs an in-process PostgreSQL instance (`@electric-sql/pglite`) to verify `anon` privilege denial, `santa_truth_session_open`, `santa_truth_participant` isolation, event-clock & release gating, one-time reveal + 5-minute retry window, logout/link disablement, and `santa_truth_committee` `progressReport` scoping & audit logging.

### What `npm run build` Produces (`dist/`)
- Runs `node --check` on `frontend/app.js`, `frontend/participant.js`, `api/participant.mjs`, and `api/truth-callback.mjs`.
- Copies `style.css`, `app.js`, `participant.html`, and `participant.js` to `dist/`.
- Copies `frontend/index.html` to `dist/admin.html` (removing `dist/index.html`).
- Copies `frontend/participant.html` to `dist/truth-demo.html`.
- Generates `dist/404.html` for the closed participant root.
- Extracts the inline script from `prototype/index.html` into `dist/demo.js`, syntax-checks it, and writes `dist/demo.html` so `/demo.html` complies with `script-src 'self'`.

---

## Database & Edge Function Assets

Key SQL files in `supabase/` represent the V1 baseline, the V2 overhaul, and incremental operational rules:

- **Core V1 & V2 Schemas**: `schema.sql` (V1), `personal_v2.sql` (V2 core tables & RPCs), `one_time_reveal.sql` (one-time reveal & retry hash), `display_foster_family.sql`.
- **Matching & Constraints**: `foster_family_matching.sql`, `strict_syndicate_matching.sql`, `strict_element_pairing.sql`, `ranked_matching.sql`, `weighted_natural_pairing.sql`, `constrained_redraw.sql`, `protected_redraw.sql`, `category_aware_redraw.sql`, `gift_category_request.sql`, `cancel_request.sql`, `class_exception_policy.sql`, `final_group_class_policy.sql`, `special_kepompong_exception.sql`, `group4_fallback_priority.sql`.
- **Admin Operations & Reporting**: `admin_reset.sql`, `reset_safe_where.sql`, `security_redraw.sql`, `recovery_diagnostics.sql`, `validation_drilldown.sql`, `admin_activity.sql`, `master_export.sql`, `adjust_alias_fix.sql`.
- **Truth SSO & Audit**: `truth_identity_audit.sql` (identity-only sessions & `santa_truth_open_audit` used by `api/participant.mjs`) and `truth_participants.sql` (`santa_truth_links` & `santa_truth_committee` progress report used by `supabase/functions/santa-v2/index.ts`).

> **Note**: When deploying changes, follow the exact migration and Edge Function ordering in [DEPLOYMENT.md](DEPLOYMENT.md) (apply database migrations **before** deploying `santa-v2`, and verify `santa_truth_links` / `event_at` before enabling `SANTA_PARTICIPANTS_ENABLED=true`).

---

## CI & Deployment

- **Pull Request Verification (`.github/workflows/verify.yml`)**: Automatically runs `npm ci`, `npm test`, and `npm run build` on Node 22 for every pull request.
- **Hosting**: Deployed via Vercel (`vercel.json` builds with `node build.mjs`, serves `dist/` and `api/*.mjs`) connected to Supabase (`supabase/functions/santa-v2/index.ts`).
- **Release & Handover Checklist**: Refer to [DEPLOYMENT.md](DEPLOYMENT.md) for isolated preview testing, `santa_truth_links` reconciliation, production rollout, and post-event closeout.
