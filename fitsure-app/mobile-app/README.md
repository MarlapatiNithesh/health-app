# FitSure mobile app

React 18 + Vite + Tailwind screens for older adults (large text, plain words, history on every screen), shown inside the Expo shell in `../expo-mobile`.

## Run

```bash
npm install
npm run dev        # http://localhost:5173, proxies the API on :4000
npm run build      # production bundle served by the backend at /app/
```

Start the backend (`npm start` in the repository root) first. For a phone or emulator, run `npm run expo` from `fitsure-app`; it forwards the ports with `adb reverse`.

## Layout

- `src/services/api.js` – the single API client (auth, token refresh, error handling)
- `src/context/AuthContext.jsx` – session and sign-in state
- `src/components/screens/` – Home, Medicines, Vitals, Records, More, Meals, MediBot, Guardians
- `src/components/ui/senior.jsx` – shared large-text UI kit
