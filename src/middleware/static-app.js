import express from 'express';
import fs from 'node:fs';
import path from 'node:path';

const STARTING_PAGE = '<!DOCTYPE html><html><head><title>FitSure</title><meta http-equiv="refresh" content="3"></head><body style="background:#050811;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><p>Starting FitSure…</p></body></html>';

const distPath = () => {
  const candidates = [
    path.resolve(process.cwd(), 'fitsure-mobile-app/mobile-app/dist'),
    path.resolve(process.cwd(), 'fitsure-app/mobile-app/dist'),
    path.resolve(process.cwd(), 'mobile-app/dist'),
  ];
  return candidates.find((p) => fs.existsSync(path.join(p, 'index.html'))) || candidates[0];
};

/** Serves the built mobile web app at /app (never cached, so a new build shows up straight away). */
export function mountStaticApp(app) {
  app.use('/app', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });
  app.use('/app', (req, res, next) => express.static(distPath(), { etag: false, lastModified: false })(req, res, next));
  app.use('/assets', (req, res, next) => express.static(path.join(distPath(), 'assets'))(req, res, next));
  app.use((req, res, next) => express.static(distPath())(req, res, next));
  app.use('/app', (_req, res) => {
    const indexFile = path.join(distPath(), 'index.html');
    if (fs.existsSync(indexFile)) res.sendFile(indexFile);
    else res.status(200).send(STARTING_PAGE);
  });
}
