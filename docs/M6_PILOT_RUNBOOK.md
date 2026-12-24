# COURIER M6 — Lagos pilot runbook

## Pilot scope
- Coverage: Victoria Island, Ikoyi, Lekki Phase 1, Ikeja.
- Customer onboarding: open registration.
- Rider onboarding: admin-provisioned through `/dispatch` (Rider administration).
- Payments: outside the platform for the pilot.
- Support: WhatsApp, phone and email channels configured through web env vars.
- Proof of delivery: rider mobile photo upload plus recipient name; recipient PIN optional 4 digits.

## Required environment variables
API:
- `DATABASE_URL`, `JWT_SECRET`
- `GOOGLE_MAPS_SERVER_KEY` (restricted to the pilot coverage)
- S3-compatible proof storage: `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, optional `S3_ENDPOINT`

Web:
- `COURIER_API_URL`, `NEXT_PUBLIC_COURIER_SOCKET_URL`
- `NEXT_PUBLIC_GOOGLE_MAPS_KEY` (restricted browser key)
- `NEXT_PUBLIC_SUPPORT_WHATSAPP`, `NEXT_PUBLIC_SUPPORT_PHONE`, `NEXT_PUBLIC_SUPPORT_EMAIL`

## Monitoring endpoints
- API liveness: `GET /healthz`
- API readiness: `GET /readyz`
- API health: `GET /health` and `GET /api/v1/health`
- OpenAPI: `GET /api/v1/openapi.json`

Recommended alerts:
- `/healthz` non-200 for 2 consecutive checks.
- `/readyz` non-200 for 2 consecutive checks.
- elevated 5xx rate on API routes.
- web build/health endpoint unreachable.
- database connection failures or migration drift (`node scripts/verify-schema.mjs`).

## Pilot checklist
- [ ] Google Maps server key restricted to pilot areas and server IPs.
- [ ] Google Maps browser key restricted to the web origin.
- [ ] S3 bucket private; CORS configured for mobile PUT uploads only.
- [ ] At least one ADMIN and one DISPATCHER account provisioned.
- [ ] Rider accounts created via Rider administration and shared securely.
- [ ] Support WhatsApp/phone/email env vars set in web deployment.
- [ ] CI green on `main` before opening the pilot.
- [ ] Test delivery completed end-to-end: quote, dispatch, pickup, tracking, proof, DELIVERED.

## Incident response
1. Check `/healthz`, `/readyz`, and CI/deployment status.
2. Inspect `/dispatch` for active deliveries and rider availability.
3. If proof storage fails, use partner proof path only for operations-approved cases; do not bypass proof requirements in code.
4. If a delivery is stuck, use dispatch/rider state tools; do not edit database state manually without recording the reason.
5. Collect tracking code, delivery id, timestamps and actor ids before escalation.