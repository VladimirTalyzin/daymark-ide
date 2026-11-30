export interface ProjectTypeDiagnostic {
  path?: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  code: number;
  message: string;
  syntax?: boolean;
}

export type ProjectTypeFiles = ReadonlyArray<readonly [path: string, content: string]>;

export interface ProjectTypescriptRequest {
  id: number;
  files: ProjectTypeFiles;
}

export type ProjectTypescriptResponse =
  | { type: 'ready' }
  | { type: 'result'; id: number; diagnostics: ProjectTypeDiagnostic[] }
  | { type: 'error'; id: number; message: string };

interface PendingCheck {
  resolve: (diagnostics: ProjectTypeDiagnostic[]) => void;
  reject: (error: Error) => void;
}

export class ProjectTypeChecker {
  private readonly worker = new Worker(new URL('./project-typescript.worker.ts', import.meta.url), { type: 'module' });
  private readonly startup: Promise<void>;
  private readonly startupTimeout: ReturnType<typeof setTimeout>;
  private readonly pending = new Map<number, PendingCheck>();
  private nextId = 0;
  private stopped?: Error;
  private rejectStartup!: (error: Error) => void;

  constructor() {
    this.startup = new Promise((resolve, reject) => {
      this.rejectStartup = reject;
      this.worker.onmessage = ({ data }: MessageEvent<ProjectTypescriptResponse>) => {
        if (data.type === 'ready') {
          clearTimeout(this.startupTimeout);
          resolve();
          return;
        }
        const check = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.type === 'result') check?.resolve(data.diagnostics);
        else check?.reject(new Error(data.message));
      };
    });
    this.worker.onerror = (event) => this.stop(new Error(event.message || 'TypeScript compiler worker failed'));
    this.worker.onmessageerror = () => this.stop(new Error('TypeScript compiler worker returned an unreadable message'));
    this.startupTimeout = setTimeout(() => this.stop(new Error('TypeScript compiler loading timed out')), 60_000);
  }

  ready(): Promise<void> {
    return this.startup;
  }

  get failed(): boolean {
    return this.stopped !== undefined;
  }

  async check(files: ProjectTypeFiles): Promise<ProjectTypeDiagnostic[]> {
    await this.ready();
    if (this.stopped) throw this.stopped;
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.worker.postMessage({ id, files } satisfies ProjectTypescriptRequest);
      this.pending.set(id, { resolve, reject });
    });
  }

  dispose(): void {
    this.stop(new Error('TypeScript compiler stopped'));
  }

  private stop(error: Error): void {
    if (this.stopped) return;
    this.stopped = error;
    clearTimeout(this.startupTimeout);
    this.worker.terminate();
    this.rejectStartup(error);
    for (const { reject } of this.pending.values()) reject(error);
    this.pending.clear();
  }
}
