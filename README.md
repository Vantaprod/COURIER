# COURIER

COURIER is a logistics and delivery platform starter with a responsive Next.js
website and an Expo / React Native mobile application. Both apps use a shared
navy, electric-blue, and warm-orange glass visual direction.

## Apps

- `apps/web` - Next.js App Router marketing and tracking experience.
- `apps/mobile` - Expo React Native mobile experience.

## Run locally

Install dependencies in each app:

```sh
npm --prefix apps/web install
npm --prefix apps/mobile install
```

Start the website with `npm run dev:web` and the mobile app with
`npm run dev:mobile`.

The mobile app can be opened in Expo Go or run on a configured simulator.

## Validation

- `npm run lint:web`
- `npm run typecheck:web`
- `npm run typecheck:mobile`
- `npm run build:web`

## Integration status

Shipment tracking is a frontend integration boundary only. No tracking API,
shipment records, business registration, or rider application backend was
provided, so the interface does not fabricate shipment results or submit
applications.
