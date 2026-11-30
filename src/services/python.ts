export type PythonRequest = { id: number; code: string; path?: string };

export type PythonResponse =
  | { type: 'ready'; version: string }
  | { type: 'init-error'; message: string }
  | { type: 'output'; kind: 'out' | 'err'; text: string }
  | { type: 'result'; id: number; error?: string };

export class PythonRunner {
  private readonly worker = new Worker(new URL('./python.worker.ts', import.meta.url), { type: 'module' });
  private readonly requests = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
  private requestId = 0;
  private failure: Error | null = null;
  private rejectReady!: (error: Error) => void;
  private readonly startupTimeout: ReturnType<typeof setTimeout>;
  readonly ready: Promise<string>;

  constructor(onOutput: (text: string, kind: 'out' | 'err') => void) {
    this.ready = new Promise((resolve, reject) => {
      this.worker.onmessage = ({ data }: MessageEvent<PythonResponse>) => {
        if (data.type === 'ready') {
          clearTimeout(this.startupTimeout);
          resolve(data.version);
        }
        if (data.type === 'init-error') this.dispose(new Error(data.message));
        if (data.type === 'output') onOutput(data.text, data.kind);
        if (data.type === 'result') {
          const request = this.requests.get(data.id);
          this.requests.delete(data.id);
          if (data.error === undefined) request?.resolve();
          else request?.reject(new Error(data.error));
        }
      };
      this.worker.onerror = (event) => this.dispose(new Error(event.message || 'Python worker failed'));
      this.rejectReady = reject;
    });
    this.startupTimeout = setTimeout(() => this.dispose(new Error('Python initialization timed out')), 60_000);
  }

  run(code: string, path?: string): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const id = ++this.requestId;
      this.worker.postMessage({ id, code, path } satisfies PythonRequest);
      this.requests.set(id, { resolve, reject });
    });
  }

  dispose(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    clearTimeout(this.startupTimeout);
    this.worker.terminate();
    this.rejectReady(error);
    for (const request of this.requests.values()) request.reject(error);
    this.requests.clear();
  }
}
