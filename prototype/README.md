# Santa’s Secret — Participant UI prototype

Open index.html locally in a modern browser. No dependencies or build required. The isolated mock demo is published at /demo.html; the real participant root remains excluded from the production build. The participant site remains closed; admin and database are unchanged.

## Flow
1. Input P3MD ITB email (@p3md.sbm-itb.ac.id only; format/domain only, no OTP or SSO).
2. Enter nomor serdik.
3. Confirm dummy identity.
4. Scratch with touch/mouse or accessible open button.
5. Recipient card and screenshot reminder.

## Backend handover
Replace mockAPI.lookup, confirm and reveal with backend calls. Preserve the existing production routes and participant closure until quality checks pass.

Suggested audit fields: opener_email (unverified self-declared), nosis, opened_at (server timestamp), status, recipient_nosis (successful reveal only). Enforce email normalization, exact domain p3md.sbm-itb.ac.id, one successful serdik per email, atomic reveal and audit, and record rejected attempts. Do not trust client timestamps or client-provided recipient identifiers. Require admin authorization for audit reads. Do not send recipient details before successful reveal. Without email ownership verification, a person can impersonate another email; the log is not verified identity. Do not expose service-role credentials.

Incident redraw is a separate operation; do not call reset or release from this prototype. Keep request and Kepompong mappings intact.
