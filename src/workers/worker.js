import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { logger } from '../logger.js';

const WORKER_FILE_URL = new URL('./cpu-worker.js', import.meta.url);
const DEFAULT_POOL_SIZE = Math.max(1, Math.min(3, (os.availableParallelism?.() ?? os.cpus().length ?? 2) - 1 || 1));
const DEFAULT_IDLE_TIMEOUT_MS = process.env.NODE_ENV === 'test' ? 1_000 : 30_000;

/**
 * Bounded Node.js worker_threads pool for offloading CPU-heavy tasks (3D relief & image quality checks)
 * with crash recovery, idle reclamation, per-task timeouts, and clean shutdown.
 */
export class WorkerPool {
  constructor({ maxWorkers = DEFAULT_POOL_SIZE, defaultTimeoutMs = 15_000, idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS } = {}) {
    this.maxWorkers = Math.max(1, maxWorkers);
    this.defaultTimeoutMs = defaultTimeoutMs;
    this.idleTimeoutMs = idleTimeoutMs;
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.inFlight = new Map();
    this.nextTaskId = 1;
    this.closed = false;
  }

  #clearIdleTimer(slot) {
    if (slot.idleTimer) {
      clearTimeout(slot.idleTimer);
      slot.idleTimer = null;
    }
  }

  #scheduleIdleReclaim(slot) {
    this.#clearIdleTimer(slot);
    if (!this.idleTimeoutMs || this.closed) return;
    slot.idleTimer = setTimeout(() => {
      if (!slot.busy && !this.closed) {
        this.#retireSlot(slot, new Error('Idle worker reclaimed'));
      }
    }, this.idleTimeoutMs);
    slot.idleTimer.unref?.();
  }

  #spawnWorker() {
    const worker = new Worker(WORKER_FILE_URL);
    worker.unref();
    const slot = { worker, busy: false, activeTask: null, idleTimer: null };

    worker.on('message', (msg) => {
      const pending = this.inFlight.get(msg?.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.inFlight.delete(msg.id);
      slot.busy = false;
      slot.activeTask = null;

      if (msg.ok) pending.resolve(msg.result);
      else pending.reject(new Error(msg.error || 'Worker task failed'));

      if (!this.closed) {
        this.idle.push(slot);
        this.#scheduleIdleReclaim(slot);
        this.#drain();
      }
    });

    worker.on('error', (err) => {
      logger.warn('[worker-pool] worker thread error', { err: err?.message });
      this.#retireSlot(slot, err);
    });

    worker.on('exit', (code) => {
      if (code !== 0 && !this.closed) {
        logger.warn('[worker-pool] worker exited unexpectedly', { code });
      }
      this.#retireSlot(slot, new Error(`Worker exited with code ${code}`));
    });

    this.workers.push(slot);
    return slot;
  }

  #retireSlot(slot, err) {
    this.#clearIdleTimer(slot);
    this.workers = this.workers.filter((s) => s !== slot);
    this.idle = this.idle.filter((s) => s !== slot);
    if (slot.activeTask) {
      const pending = this.inFlight.get(slot.activeTask);
      if (pending) {
        clearTimeout(pending.timer);
        this.inFlight.delete(slot.activeTask);
        pending.reject(err instanceof Error ? err : new Error(String(err || 'Worker stopped')));
      }
      slot.activeTask = null;
    }
    try { slot.worker.terminate().catch?.(() => {}); } catch {}
    if (!this.closed) this.#drain();
  }

  #dispatch(slot, job) {
    this.#clearIdleTimer(slot);
    slot.busy = true;
    slot.activeTask = job.id;
    const timer = setTimeout(() => {
      const pending = this.inFlight.get(job.id);
      if (!pending) return;
      this.inFlight.delete(job.id);
      slot.activeTask = null;
      pending.reject(new Error(`Worker task "${job.task}" timed out after ${job.timeoutMs}ms`));
      // Recycle hung worker so queue stays healthy.
      this.#retireSlot(slot, new Error('Worker recycled after timeout'));
    }, job.timeoutMs);
    timer.unref?.();

    this.inFlight.set(job.id, { resolve: job.resolve, reject: job.reject, timer });
    slot.worker.postMessage({ id: job.id, task: job.task, payload: job.payload });
  }

  #drain() {
    while (this.queue.length > 0 && !this.closed) {
      let slot = this.idle.pop();
      if (!slot && this.workers.length < this.maxWorkers) {
        slot = this.#spawnWorker();
      }
      if (!slot) break;
      const job = this.queue.shift();
      this.#dispatch(slot, job);
    }
  }

  run(task, payload, { timeoutMs = this.defaultTimeoutMs } = {}) {
    if (this.closed) return Promise.reject(new Error('WorkerPool is shut down'));
    return new Promise((resolve, reject) => {
      const id = this.nextTaskId++;
      this.queue.push({ id, task, payload, timeoutMs, resolve, reject });
      this.#drain();
    });
  }

  async shutdown() {
    this.closed = true;
    while (this.queue.length > 0) {
      const job = this.queue.shift();
      job.reject(new Error('WorkerPool shut down before task started'));
    }
    for (const [id, pending] of this.inFlight.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('WorkerPool shut down during execution'));
      this.inFlight.delete(id);
    }
    for (const slot of this.workers) this.#clearIdleTimer(slot);
    const terminations = this.workers.map((slot) => slot.worker.terminate().catch(() => {}));
    this.workers = [];
    this.idle = [];
    await Promise.all(terminations);
  }
}

/**
 * Non-blocking asynchronous background job queue with concurrency bounds and optional per-key deduplication.
 * Prevents HTTP endpoints from stalling on secondary post-commit computations (wellness scores, alerts, disk saves).
 */
export class BackgroundTaskQueue {
  constructor({ concurrency = 4 } = {}) {
    this.concurrency = Math.max(1, concurrency);
    this.running = 0;
    this.pending = [];
    this.pendingKeys = new Set();
    this.activePromises = new Set();
  }

  enqueue(name, fn, { dedupeKey = null } = {}) {
    if (typeof fn !== 'function') return false;
    if (dedupeKey && this.pendingKeys.has(dedupeKey)) {
      return false;
    }
    if (dedupeKey) this.pendingKeys.add(dedupeKey);
    this.pending.push({ name, fn, dedupeKey });
    this.#pump();
    return true;
  }

  #pump() {
    while (this.running < this.concurrency && this.pending.length > 0) {
      const job = this.pending.shift();
      this.running += 1;

      const exec = Promise.resolve()
        .then(() => job.fn())
        .catch((err) => {
          logger.warn('[background-worker] job failed', { job: job.name, err: err?.message });
        })
        .finally(() => {
          if (job.dedupeKey) this.pendingKeys.delete(job.dedupeKey);
          this.running -= 1;
          this.activePromises.delete(exec);
          this.#pump();
        });

      this.activePromises.add(exec);
    }
  }

  async drain() {
    while (this.pending.length > 0 || this.activePromises.size > 0) {
      await Promise.all([...this.activePromises]);
    }
  }

  stats() {
    return { running: this.running, queued: this.pending.length };
  }
}

export const workerPool = new WorkerPool();
export const backgroundQueue = new BackgroundTaskQueue();

export async function runCpuTask(task, payload, opts) {
  return workerPool.run(task, payload, opts);
}

/**
 * Runs photo quality validation + 3D relief reconstruction off the main event loop in worker.js.
 * Rehydrates returned Uint8Array views back into Node Buffers seamlessly.
 */
export async function analyzeMealPhotoInWorker(buffer) {
  const out = await workerPool.run('analyzeMealPhoto', { buffer });
  if (out?.depthResult) {
    if (out.depthResult.normalizedBuffer && !Buffer.isBuffer(out.depthResult.normalizedBuffer)) {
      out.depthResult.normalizedBuffer = Buffer.from(out.depthResult.normalizedBuffer);
    }
    if (out.depthResult.depthBuffer && !Buffer.isBuffer(out.depthResult.depthBuffer)) {
      out.depthResult.depthBuffer = Buffer.from(out.depthResult.depthBuffer);
    }
  }
  return out;
}

export function enqueueBackground(name, fn, opts) {
  return backgroundQueue.enqueue(name, fn, opts);
}

export async function shutdownWorkers() {
  await Promise.allSettled([
    backgroundQueue.drain(),
    workerPool.shutdown(),
  ]);
}
