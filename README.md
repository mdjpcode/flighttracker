# AeroFlight 3D

Mobile-first 3D multi-leg flight journey & connection risk tracker built with Next.js, TypeScript, Tailwind CSS, and CesiumJS.

## Features
- **Live multi-leg flight tracking** via AviationStack with automatic **AirLabs** fallback/primary support (`/api/flights`) and **ADSB.lol** (ODbL 1.0) live 3D GPS enrichment for airborne legs. Supports both passenger IATA codes (`BA117`, `U2801`, `AA1`) and ICAO callsigns (`BAW117`, `EZY801`).
- **Aircraft photo & route enrichment**: Planespotters.net photos (with photographer attribution & link) and adsbdb.com airframe/owner/route metadata (`/api/aircraft`).
- **DST-safe timezone handling**: converts local-time timestamps accurately into true UTC and displays airport-local times and dates.
- **Connection risk engine + FAA NAS alerts**: evaluates layovers using airport Minimum Connection Time (MCT), terminal changes, airport transfers (e.g., `LHR → LGW`), and international immigration/customs rules, alongside live US ground stops, ground delay programs, and closures (`/api/disruptions`).
- **Global airport coverage**: resolves ~10,200 commercial airports server-side via `airport-data-js/lite` overlaid with curated hub MCT and transfer notes.
- **3D globe & chase camera**: powered by CesiumJS with optional Cesium Ion World Imagery & World Terrain (automatically falls back to OpenStreetMap if the Ion token is absent or restricted) and on-demand rendering to stay responsive on mobile.
- **Live weather, hazards & animated radar**: NOAA METAR + TAF forecasts (`/api/weather`), global NOAA SIGMET hazard polygons (`/api/hazards`), and animated RainViewer precipitation playback (`/api/radar`).
- **Live ADS-B traffic layer**: OpenSky Network (`/api/opensky`) with optional OAuth2 client-credentials auth for higher rate limits.

## Environment Variables
Copy `.env.example` to `.env.local` (for local runs) or configure these encrypted in Vercel Project Settings → Environment Variables:

- `AVIATIONSTACK_API_KEY` *(server-only — required unless `AIRLABS_API_KEY` is set)*
- `AIRLABS_API_KEY` *(optional, server-only — primary or automatic fallback for `/api/flights`)*
- `ADSBLOL_API_KEY` *(optional, server-only — raises ADSB.lol live GPS quota from 500 to 1,000+ req/day)*
- `NEXT_PUBLIC_CESIUM_ION_TOKEN` *(optional — enables Cesium World Imagery & World Terrain)*
- `OPENSKY_CLIENT_ID` / `OPENSKY_CLIENT_SECRET` *(optional — OpenSky OAuth2 client credentials for higher ADS-B quota)*

Never commit `.env` or `.env.local` files.

## Development & Verification
```bash
npm install
npm run dev     # local dev server
npm test        # Vitest unit & API route tests
npm run lint    # ESLint
npm run build   # copies Cesium assets & runs Next.js production build
```

## Troubleshooting Live Flight Lookups
- **`503` / Missing API key**: Add `AVIATIONSTACK_API_KEY` in Vercel Environment Variables and trigger a redeploy.
- **`401` / Invalid key**: Verify there are no trailing spaces or quotes around `AVIATIONSTACK_API_KEY`.
- **`403` / HTTPS restricted**: Legacy keys without HTTPS support cannot be queried securely; reissue a free-tier key on AviationStack (HTTPS is included on current free plans) or upgrade.
- **`429` / Monthly limit reached**: AviationStack's free plan allows 100 requests/month. Results are cached for 10 minutes on the server with a 60-second manual refresh cooldown, and stale real data is preserved when quota is exhausted.
- **`404` / Not found**: Double-check airline code (e.g., easyJet IATA is `U2`, ICAO is `EZY`).
