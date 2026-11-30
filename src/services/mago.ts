export function createMagoWorker(): Worker {
  return new Worker(new URL('./mago.worker.ts', import.meta.url), { type: 'module' });
}
