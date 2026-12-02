# Santa's Secret 384 — deployment and handover

## Deployment
- GitHub is private; Vercel Hobby project `natal14/santas-secret-384` is linked to this repo.
- Supabase project ref: `uybwxnknvkwtmesgiret`, Singapore, Free plan. SQL migration and Edge Function have already been applied/deployed.
- Upload the **unchanged** original ZIP, named `Santas_Secret_384(1).zip` or `Santas_Secret_384.zip`, to the root of the `main` branch. Do not unzip it.
- Build command: `node build.mjs`. Output: `dist`. The build extracts the original assets, styles, and participant/admin pages and substitutes a REST API adapter for Apps Script. No npm dependencies.
- Participant path: `/`; admin path: `/admin.html` or `/?view=admin`.
- Frontend uses only the publishable Supabase API key. No service role key should ever be added to the repository or frontend.

## Admin enrollment (required before event)
1. In Supabase Authentication > Users, create or invite the actual committee user. Use a private password or invitation; never publish credentials.
2. In the project's SQL editor, add the verified user's UUID to public.santa_admins: `insert into public.santa_admins(user_id) values ('ACTUAL_AUTH_USER_UUID');` (replace placeholder). Do not grant admin permission to arbitrary email addresses.
3. Sign in through /admin.html. Import CSV using the original header `Nomor_Serdik,Nama_Lengkap,Kelas`. Generate codes and share each code privately.
4. Run a real end-to-end test in an isolated preview with dummy participants before importing real data. Check browser, touch scratch, countdown, claim, exports, and 500-client load.
5. Event: 2026-12-16 10:00 WIB. The database enforces event timestamp, finalized draw, and admin scratch gate. Never advance the production event time for a test.

## Test results to date
- PostgreSQL transaction: 384/384 random assignments, zero duplicate / self / unassigned / undistributed.
- 13 additional transactional workflow checks passed: auth, wrong code, unique and idempotent number, derangement, early reveal denied, unrevealed result hidden, reveal correctness and idempotence, duplicate claim denied, claim persistence, logout invalidation, admin denied.
- SQL tests rolled back; production contains zero participants, zero admin grants, and zero sessions.
- Local generated HTML preserved original Assets.html and Styles.html verbatim and passed JavaScript syntax checks. Browser navigation was blocked by the test environment, so no real browser test passed.
- Edge Function status ACTIVE; real HTTP integration, production Vercel build, admin actual login, and 500-user concurrent load test remain unverified.
- Check current free-plan limits and ensure Supabase is not paused before the event. Do not publish participant codes in the repo.
