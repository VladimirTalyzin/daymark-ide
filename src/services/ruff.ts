export function createRuffWorker(): Worker {
  return new Worker(new URL('./ruff.worker.ts', import.meta.url), { type: 'module' });
}
