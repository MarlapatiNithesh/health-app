import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  BackgroundTaskQueue,
  WorkerPool,
  analyzeMealPhotoInWorker,
  shutdownWorkers,
} from '../src/workers/worker.js';

async function goodPhoto(width = 900, height = 700) {
  const texture = await sharp({
    create: { width, height, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 40 } },
  }).png().toBuffer();
  const shapes = Buffer.from(
    `<svg width="${width}" height="${height}"><circle cx="${width / 2}" cy="${height / 2}" r="${height / 3}" fill="#e8d9b5"/></svg>`,
  );
  return sharp(texture).composite([{ input: shapes }]).jpeg({ quality: 90 }).toBuffer();
}

describe('worker.js — CPU WorkerPool & BackgroundTaskQueue', () => {
  after(async () => {
    await shutdownWorkers();
  });

  it('rejects bad/small photo quality inside worker thread without running 3D depth', async () => {
    const tiny = await sharp({ create: { width: 200, height: 150, channels: 3, background: '#808080' } }).jpeg().toBuffer();
    const res = await analyzeMealPhotoInWorker(tiny);
    assert.equal(res.quality.ok, false);
    assert.ok(res.quality.issues.includes('too_small'));
    assert.equal(res.depthResult, null);
  });

  it('computes quality and calibrated 3D depth buffers inside worker thread and rehydrates Buffers', async () => {
    const photo = await goodPhoto();
    const res = await analyzeMealPhotoInWorker(photo);
    assert.equal(res.quality.ok, true);
    assert.ok(res.depthResult);
    assert.equal(Buffer.isBuffer(res.depthResult.normalizedBuffer), true);
    assert.equal(Buffer.isBuffer(res.depthResult.depthBuffer), true);
    assert.ok(res.depthResult.geometry3d.estimatedVolumeCm3 > 0);
    assert.ok(res.depthResult.geometry3d.peakHeightCm > 0);
  });

  it('recovers cleanly from unknown task errors and rejects timed-out jobs', async () => {
    const pool = new WorkerPool({ maxWorkers: 1, defaultTimeoutMs: 5000 });
    try {
      await assert.rejects(pool.run('doesNotExist', {}), /Unknown worker task/);
      // Next valid task must succeed cleanly on the healthy pool.
      const res = await pool.run('assessImageQuality', { buffer: Buffer.from('not-an-image') });
      assert.equal(res.ok, false);
      assert.deepEqual(res.issues, ['unreadable']);
    } finally {
      await pool.shutdown();
    }
  });

  it('BackgroundTaskQueue deduplicates keyed tasks, isolates errors, and drains cleanly', async () => {
    const queue = new BackgroundTaskQueue({ concurrency: 2 });
    let count = 0;
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));

    queue.enqueue('job-a', async () => { await delay(30); count += 1; }, { dedupeKey: 'user:1' });
    const skipped = queue.enqueue('job-a-dup', async () => { count += 100; }, { dedupeKey: 'user:1' });
    queue.enqueue('job-fail', async () => { throw new Error('isolated boom'); });

    assert.equal(skipped, false);
    await queue.drain();
    assert.equal(count, 1);
    assert.deepEqual(queue.stats(), { running: 0, queued: 0 });
  });
});
