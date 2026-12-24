# MAN ↔ PLQ Flight & Transfer Tracker

Mobile-first flight journey and connection tracker built for regular family trips between **Manchester (MAN)** and **Palanga (PLQ)** via **Amsterdam (AMS)** or **Copenhagen (CPH)** — with an optional **3D Globe** view for tracking from a laptop.

## Features
- **Journey-first mobile view** (default): instant loading with no WebGL required on phones, focused on one question — *will they make their connection?*
- **Live flight status & GPS**: AviationStack with automatic **AirLabs** fallback (`/api/flights`) and **ADSB.lol** live GPS position enrichment for airborne flights.
- **Schengen-aware connection risk engine**: correctly factors in **non-Schengen ↔ Schengen passport control** at Amsterdam and Copenhagen (unlike naive same-country checks), Copenhagen's transfer security check on UK arrivals, and a **Single ticket vs Separate tickets** toggle.
- **Focused AMS & CPH transfer checklists**: interactive step-by-step checklists covering passport control & EU EES / children eGate rules, pier walking times, security re-check rules, CPH silent-airport gate screen warning, and baggage reminders.
- **Quick MAN ↔ PLQ route templates**: one-tap setup for `MAN → AMS → PLQ`, `MAN → CPH → PLQ`, `PLQ → AMS → MAN`, and `PLQ → CPH → MAN`, while still allowing custom flight entry.
- **Plain-English airport weather**: live temperature, wind (mph), and simple conditions (no raw METAR/TAF jargon) via `/api/weather`, flagging fog/snow/thunderstorms/strong wind.
- **Collapsible aircraft photo & details**: optional Planespotters.net photo and airframe info (`/api/aircraft`).
- **Optional 3D Globe view**: lazy-loaded CesiumJS globe with `3D` / `2D` modes, RainViewer precipitation radar loop (`/api/radar`), and airport pins — only downloaded when switched to.
- **UK & Lithuania local clocks**: displays both `Europe/London` and `Europe/Vilnius` times side-by-side alongside airport-local DST-safe departure and arrival times.

## Environment Variables
Copy `.env.example` to `.env.local` (or configure in Vercel Project Settings → Environment Variables):

- `AVIATIONSTACK_API_KEY` *(server-only — required unless `AIRLABS_API_KEY` is set)*
- `AIRLABS_API_KEY` *(optional, server-only — primary or automatic fallback for `/api/flights`)*
- `ADSBLOL_API_KEY` *(optional, server-only — raises ADSB.lol live GPS quota from 500 to 1,000+ req/day)*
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
