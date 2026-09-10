// Cross-worker cache coherence for clustered mode.
//
// WHY THIS IS REQUIRED, not optional
// ──────────────────────────────────
// Every heavy cache in this app (the IIS base snapshot, the glitch candidate
// scan, the upload-date series, VERA's config) lives in the Node process's own
// memory. Run N processes behind a balancer without this and an upload handled
// by worker 2 invalidates ONLY worker 2 — workers 1, 3 and 4 keep serving the
// pre-upload dashboard for the next 30 minutes, and which one a user hits is
// pure luck. Silently serving stale figures to some users and not others is a
// worse failure than being slow.
//
// So: a worker that invalidates locally announces it; the primary relays the
// announcement to every OTHER worker; each applies the same invalidation without
// re-announcing (which would loop).
//
// This is a coherence bus, not a shared cache — each worker still holds and
// rebuilds its own copy. That is the honest trade of shared-nothing clustering,
// and it is why `CLUSTER_WORKERS` should be raised deliberately (see server.js).

import cluster from 'node:cluster';

const CHANNEL = 'embr3:cache-invalidate';

// Local handlers, keyed by scope. Registered by the modules that own a cache.
const handlers = new Map();

/**
 * Register what to do when another worker invalidates `scope`.
 * The handler MUST NOT re-broadcast.
 */
export const onRemoteInvalidate = (scope, handler) => {
  const existing = handlers.get(scope) || new Set();
  existing.add(handler);
  handlers.set(scope, existing);
};

const applyLocally = (scope) => {
  (handlers.get(scope) || []).forEach((handler) => {
    try {
      handler();
    } catch (error) {
      console.warn(`[cluster-bus] handler for "${scope}" failed:`, error.message);
    }
  });
};

/**
 * Announce that this worker invalidated `scope`. A no-op in single-process mode,
 * so callers never need to branch on it.
 */
export const broadcastInvalidate = (scope) => {
  if (!cluster.isWorker || typeof process.send !== 'function') return;
  process.send({ channel: CHANNEL, scope });
};

/** Primary side: relay one worker's announcement to all the others. */
export const attachPrimaryRelay = () => {
  cluster.on('message', (sender, message) => {
    if (message?.channel !== CHANNEL) return;
    Object.values(cluster.workers).forEach((worker) => {
      // Skip the announcer — it has already applied the change locally.
      if (!worker || worker.id === sender.id || worker.isDead()) return;
      worker.send(message);
    });
  });
};

/** Worker side: apply invalidations relayed from the primary. */
export const attachWorkerListener = () => {
  process.on('message', (message) => {
    if (message?.channel !== CHANNEL) return;
    applyLocally(message.scope);
  });
};

export const CACHE_SCOPES = {
  IIS_DATA: 'iis-data',
  GLITCHES: 'glitches',
  UPLOAD_SERIES: 'upload-series',
  VERA_CONFIG: 'vera-config',
};
