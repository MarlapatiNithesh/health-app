import { parentPort } from 'node:worker_threads';
import { assessImageQuality } from '../domain/image-quality.js';
import { reconstructMeal3DDepth } from '../domain/image-depth-3d.js';

/**
 * Isolated worker thread entrypoint for CPU-bound pixel analysis and 3D depth relief math.
 * Keeps the main HTTP event loop responsive under concurrent meal photo uploads.
 */
const HANDLERS = {
  async assessImageQuality(payload) {
    const buf = Buffer.isBuffer(payload?.buffer) ? payload.buffer : Buffer.from(payload?.buffer || []);
    return assessImageQuality(buf);
  },

  async reconstructMeal3DDepth(payload) {
    const buf = Buffer.isBuffer(payload?.buffer) ? payload.buffer : Buffer.from(payload?.buffer || []);
    return reconstructMeal3DDepth(buf);
  },

  async analyzeMealPhoto(payload) {
    const buf = Buffer.isBuffer(payload?.buffer) ? payload.buffer : Buffer.from(payload?.buffer || []);
    const quality = await assessImageQuality(buf);
    if (!quality.ok) {
      return { quality, depthResult: null };
    }
    const depthResult = await reconstructMeal3DDepth(buf);
    return { quality, depthResult };
  },
};

if (parentPort) {
  parentPort.on('message', async (msg) => {
    const { id, task, payload } = msg || {};
    const handler = HANDLERS[task];
    if (!handler) {
      parentPort.postMessage({ id, ok: false, error: `Unknown worker task: ${String(task)}` });
      return;
    }
    try {
      const result = await handler(payload);
      parentPort.postMessage({ id, ok: true, result });
    } catch (err) {
      parentPort.postMessage({ id, ok: false, error: err?.message || 'Worker execution failed' });
    }
  });
}
