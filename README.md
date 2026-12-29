# MAN ↔ PLQ Flight & Transfer Tracker

Mobile-first flight journey and connection tracker built for regular family trips between **Manchester (MAN)** and **Palanga (PLQ)** via **Amsterdam (AMS)** or **Copenhagen (CPH)** — with an optional **3D Globe** view for tracking from a laptop.

## Features
- **Material Design 3 mobile-first view** (default): tonal dark surfaces with no WebGL required on phones, focused on one question — *how much transfer buffer is left?*
- **Simple two-box setup & share links**: enter `Flight 1` and `Flight 2` (or enter times manually), then share a clean `?f1=...&f2=...` link (or compact `?trip=...` link for manual trips).
- **Single-ticket transfer buffer**: displays one simple number in minutes — **Red** (`< 45 min` or cancelled), **Amber** (`45–70 min`), **Green** (`71+ min`).
- **Last-update status & prominent refresh**: shows how long ago the live data was fetched alongside a high-visibility **Refresh** button; both turn **red** if data is 20+ minutes old.
- **One-tap WhatsApp status summary**: opens WhatsApp (`wa.me`) with a message auto-tailored to the trip phase — pre-departure, Leg 1 airborne, layover countdown/gate, final-leg pickup mode, landed (+ baggage belt), or tight/missed/cancelled alerts.
- **Arrival baggage belt**: maps and displays `arrival.baggage` (AviationStack) / `arr_baggage` (AirLabs) as a badge on arrival legs (`Belt TBD` on final/landed arrivals until published).
- **Offline PWA support**: includes app icons, web manifest, and a production service worker (`public/sw.js`) that caches the app shell, static assets, and last-known API responses alongside `localStorage` trip persistence and an offline indicator.
- **CPH gate walk, security & passport lookup**: when both CPH gates are known, estimates pier-to-pier walking time locally (calibrated from CPH map samples, with a direct link to verify live on `cph.dk/en/practical/cph-map`) and fetches live queue times from the official CPH Wait Time API (`/api/cph-transfer`) with a manual Refresh button. Displays live Security wait times when CPH only publishes `security`, alongside live passport queues (or a clearly labeled `est. 2–8 min` typical range if CPH does not expose a passport checkpoint).
- **Pre-departure inbound aircraft check**: checks whether the incoming aircraft has arrived at the departure airport via ADSB.lol (with optional AirLabs fallback) and `adsbdb` route lookup (`/api/inbound`).
- **Live flight status & GPS**: AeroDataBox Direct, AviationStack and **AirLabs** with automatic fallback (`/api/flights`) and **ADSB.lol** live GPS position enrichment for airborne flights.
- **Unified Airport Weather**: live temperature, wind (mph), gusts, and plain-English conditions via `/api/weather` — including **Palanga / Klaipėda (`PLQ`)** wind direction, runway `01/19` crosswind, and calm/breezy/strong/severe status inline.
- **Collapsible aircraft photo & details**: optional Planespotters.net photo and airframe info (`/api/aircraft`).
- **Optional 3D Globe view**: lazy-loaded CesiumJS globe with `3D` / `2D` modes, RainViewer precipitation radar loop (`/api/radar`), and airport pins — only downloaded when switched to.
- **UK, transfer airport & Lithuania local clocks**: displays `Europe/London`, the active transfer airport's local time (e.g. `AMS`, `CPH`), and `Europe/Vilnius` side-by-side alongside airport-local DST-safe departure and arrival times.

## Environment Variables
Copy `.env.example` to `.env.local` (or configure in Vercel Project Settings → Environment Variables):

- `AERODATABOX_API_KEY` *(server only, optional [AeroDataBox Direct](https://doc.aerodatabox.com/direct.html) key for api.aerodatabox.com, incompatible with RapidAPI and API.Market keys)*
- `AVIATIONSTACK_API_KEY` *(server only, optional fallback)*
- `AIRLABS_API_KEY` *(optional, server-only — primary or automatic fallback for `/api/flights`)*
- `ADSBLOL_API_KEY` *(optional, server-only — raises ADSB.lol live GPS quota from 500 to 1,000+ req/day)*
- `CPH_API_KEY` *(optional, server-only — Copenhagen Airport Developer Portal Starter key for live passport control wait times at CPH)*
- `NEXT_PUBLIC_CESIUM_ION_TOKEN` *(optional — enables Cesium World Imagery & World Terrain in Globe view; falls back to OpenStreetMap)*

Never commit `.env` or `.env.local` files.

## Development & Verification
```bash
npm install
npm run dev     # local dev server
npm test        # Vitest unit & API route tests
npm run lint    # ESLint
npm run build   # copies Cesium assets & runs Next.js production build
```

## Refresh and transfer estimates

Each live flight refreshes independently while the app is visible and online. Checks begin two hours before departure and stop when the flight lands, is cancelled or leaves the tracking window two hours after expected arrival. Manually entered flights remain manual until synced. Returning to the app or reconnecting checks for overdue updates immediately. GPS positions older than two minutes fall back to scheduled progress.

- The app checks every 10 minutes during boarding, from one hour before departure until takeoff and from 45 minutes before arrival. Other travel updates run every 20 minutes. Failed attempts are spaced at least five minutes apart during the session.
- Dated searches try AeroDataBox Direct first, then AirLabs and AviationStack. Manual refresh tries AviationStack, AeroDataBox and AirLabs. Automatic updates and undated searches use AirLabs, AeroDataBox and AviationStack in that order. Missing keys are skipped. Automatic checks reuse the ten-minute schedule cache. Set the server keys in Vercel and redeploy. The /api/health flags confirm key presence only. When entering ticket times, select **Try live tracking near departure** to enable automatic matching during the travel window. A monthly quota error pauses that provider for six hours, other rate limits for a minute. These cooldowns and the cache apply per warm server instance. They cannot guarantee a monthly budget across deployments or devices.
- Automatic inbound aircraft checks near departure use ADSB.lol. Use the aircraft check button for an additional AirLabs fallback. Flight refresh stops 24 hours after arrival. Saved times remain available offline.

The transfer card accepts your airline's gate closure allowance in minutes. For matching Copenhagen gates it can deduct walking and passport time when available. The result excludes security and deplaning. Always verify the boarding deadline with the airline. Completed journeys appear in Archive in the trip switcher.

Use Node.js 24 and `npm ci` for the same checks as GitHub Actions. Tests block unmocked fetch requests.
