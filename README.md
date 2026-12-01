# FitSure

Health, wearable telemetry, nutrition, medication care, and MediBot clinical triage platform.

## Setup (1 command per step)

1. **Install**: `npm install && npm --prefix fitsure-mobile-app/mobile-app install`
2. **Env**: `cp .env.example .env` (set `DATABASE_URL`, `JWT_SECRET`, and `GEMINI_API_KEY`)
3. **Database**: `docker compose up -d && npm run db:migrate`
4. **Build frontend**: `npm run build:mobile`
5. **Run server**: `npm start` (API + app at `http://localhost:4000/app/`, docs at `http://localhost:4000/docs`)
6. **Run tests**: `npm test`

Optional mobile shell: `npm run expo` (`fitsure-mobile-app/expo-mobile`).
