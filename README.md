# COURIER

COURIER is a logistics and delivery platform monorepo:

- **API** - Fastify 5 + PostgreSQL 17 + PostGIS + Socket.IO (`apps/api`)
- **Website** - Next.js App Router marketing, customer, tracking and dispatch UI (`apps/web`)
- **Rider app** - Expo / React Native rider console (`apps/mobile`)

Shared visual direction: navy, electric blue, warm orange glass.

## Repository layout

| Path | Description |
| --- | --- |
| `apps/api` | REST API, realtime gateway, migrations, webhook worker |
| `apps/web` | Next.js site + `/api/courier/*` proxy to the API |
| `apps/mobile` | Expo rider app (job acceptance, GPS sharing, proof of delivery) |
| `docker-compose.yml` | PostgreSQL + PostGIS database for local development |

## API surface

Platform endpoints (JWT via `POST /auth/login`):

- Auth - `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `GET /auth/socket-token`
- Ops - `GET /healthz`, `GET /readyz`
- Customer - `POST /deliveries`, `GET /tracking/:trackingCode`
- Public - `GET /api/v1/public/tracking/:trackingCode` (no auth, rate-limited; tracking code, state and event timeline only - no addresses, contacts or coordinates)
- Rider - `GET /rider/jobs`, `GET /rider/active-delivery`, `GET /rider/profile`, `GET /rider/colleagues`, `POST /rider/availability`, `GET /rider/handovers`, `POST /rider/jobs/:deliveryId/accept`, `POST /rider/deliveries/:deliveryId/location-sharing`, `POST /rider/locations`, `POST /rider/deliveries/:deliveryId/state`, `POST /rider/deliveries/:deliveryId/handovers`, `POST /rider/handovers/:handoverId/confirm`, `POST /rider/deliveries/:deliveryId/proof/upload-url`, `POST /rider/deliveries/:deliveryId/proof/complete`
- Dispatch/Admin - `POST /admin/riders`, `GET /admin/riders`, `PATCH /admin/riders/:id`, `DELETE /admin/riders/:id`, `GET /dispatch/overview`, `GET /dispatch/deliveries/:deliveryId/history`, `POST /dispatch/deliveries/:deliveryId/search`, `POST /dispatch/deliveries/:deliveryId/assign`

Partner API - prefix `/api/v1`, authenticated with an API key (`Authorization: Bearer cr_...` or `x-api-key`):

- `GET /api/v1/health`, `GET /api/v1/partners/me`
- `GET /api/v1/openapi.json` - machine-readable OpenAPI 3.1 contract for the partner API, public tracking and ops endpoints (no auth)
- API keys - `POST /api/v1/keys` (rotate; optional revoke current), `GET /api/v1/keys`, `DELETE /api/v1/keys/:id`
- Quotations - `POST /api/v1/quotes`, `GET /api/v1/quotes/:id`, `POST /api/v1/quotes/:id/accept`
- Shipments - `GET /api/v1/shipments`, `GET /api/v1/shipments/:id`, `GET /api/v1/shipments/:id/tracking`, `POST /api/v1/shipments`, `POST /api/v1/shipments/:id/events`, `POST /api/v1/shipments/:id/cancel`
- Proof of delivery - `POST /api/v1/shipments/:id/proof-of-delivery`, `GET /api/v1/shipments/:id/proof-of-delivery`
- Driver GPS ingest - `POST /api/v1/driver/location`
- Webhooks - `POST /api/v1/webhooks`, `GET /api/v1/webhooks`, `DELETE /api/v1/webhooks/:id`, `GET /api/v1/webhooks/:id/deliveries`

### Quotation pricing

Hardcoded in `apps/api/src/domain/pricing.ts` (NGN, minor units / kobo):

- Base fee 50,000 - 12,000 per km - 4,000 per kg
- Size multiplier - S x1.00, M x1.25, L x1.60, XL x2.00
- Weight 0.01-1000 kg, quote TTL 24 h
## Run locally

Requirements: Node 22+, Docker. Set `POSTGRES_PASSWORD` in your shell first - docker-compose reads it.

    docker compose up -d
    cp apps/api/.env.example apps/api/.env   # set DATABASE_URL + JWT_SECRET (>= 32 chars)

    npm --prefix apps/api install
    npm --prefix apps/api run migrate        # applies apps/api/src/migrations/*.sql
    npm --prefix apps/api run dev            # http://localhost:4000

    npm --prefix apps/web install
    npm --prefix apps/web run dev            # http://localhost:3000

    npm --prefix apps/mobile install
    npm --prefix apps/mobile run start       # Expo Go / simulator

Create the first partner + API key: `npm --prefix apps/api run bootstrap-partner`.

## Validation

    npm run typecheck:api
    npm run test:api
    npm run typecheck:web
    npm run lint:web
    npm run test:web
    npm run build:web
    npm run typecheck:mobile
    npm run test:mobile
    npm run lint:mobile

CI (`.github/workflows/ci.yml`) runs all of the above on every push and pull request: API typecheck + tests, web typecheck + lint + test + build, mobile typecheck. A fourth job (`api-db-smoke`) boots PostgreSQL 17 + PostGIS, applies every migration from scratch, re-runs them to prove idempotency, verifies the schema (9 migrations, `quotes` table, `partner_api_keys.expires_at`), then starts the API and hits `/healthz`, `/readyz` and `/api/v1/openapi.json`. Each job runs `npm ci --dry-run` before installing so lockfile drift fails fast.

## Environment

- `apps/api/.env.example` - `DATABASE_URL`, `JWT_SECRET` (>= 32 chars), `PORT`, `CORS_ORIGINS`, optional `GOOGLE_MAPS_SERVER_KEY` (geocoding/routing; quotes and shipment creation return 503 when missing), S3 proof storage, `LOCATION_RETENTION_DAYS`
- `apps/web/.env.example` - `COURIER_API_URL`, `NEXT_PUBLIC_COURIER_SOCKET_URL`, `NEXT_PUBLIC_GOOGLE_MAPS_KEY`
- `apps/mobile/.env.example` - `EXPO_PUBLIC_API_URL`