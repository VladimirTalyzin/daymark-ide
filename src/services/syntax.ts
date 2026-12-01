export type SyntaxLanguage = 'php' | 'python';

/** An edit in the analyzed source, using absolute UTF-16 offsets and an exclusive end. */
export interface DiagnosticEdit {
  from: number;
  to: number;
  insert: string;
}

export interface DiagnosticFix {
  title: string;
  edits: DiagnosticEdit[];
}

export interface DiagnosticMetadata {
  source?: string;
  details?: string[];
  documentationUrl?: string;
  fixes?: DiagnosticFix[];
}

/** One-based UTF-16 positions with an exclusive end, where available. */
export interface SyntaxIssue extends DiagnosticMetadata {
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  message: string;
  severity?: 'error' | 'warning';
  rule?: string;
}

export interface SyntaxRequest {
  id: number;
  source: string;
  path?: string;
}

export type SyntaxResponse =
  | { type: 'ready' }
  | { type: 'startup-error'; message: string }
  | { type: 'result'; id: number; issues: SyntaxIssue[] }
  | { type: 'check-error'; id: number; message: string };

interface PendingCheck {
  resolve: (issues: SyntaxIssue[]) => void;
  reject: (error: Error) => void;
}

export function createSyntaxWorker(language: SyntaxLanguage): Worker {
  return language === 'php'
    ? new Worker(new URL('./syntax-php.worker.ts', import.meta.url), { type: 'module' })
    : new Worker(new URL('./syntax-python.worker.ts', import.meta.url), { type: 'module' });
}

export class FileChecker {
  private readonly startup: Promise<void>;
  private readonly pending = new Map<number, PendingCheck>();
  private nextRequest = 0;
  private stopped?: Error;
  private rejectStartup!: (error: Error) => void;
  private readonly startupTimeout: ReturnType<typeof setTimeout>;

  constructor(private readonly worker: Worker) {
    this.startup = new Promise((resolve, reject) => {
      this.rejectStartup = reject;
      this.worker.onmessage = ({ data }: MessageEvent<SyntaxResponse>) => {
        switch (data.type) {
          case 'ready':
            clearTimeout(this.startupTimeout);
            resolve();
            break;
          case 'startup-error':
            this.stop(new Error(data.message));
            break;
          case 'result':
          case 'check-error': {
            const check = this.pending.get(data.id);
            this.pending.delete(data.id);
            if (data.type === 'result') check?.resolve(data.issues);
            else check?.reject(new Error(data.message));
            break;
          }
        }
      };
    });
    this.worker.onerror = (event) => this.stop(new Error(event.message || 'Checker worker failed'));
    this.worker.onmessageerror = () => this.stop(new Error('Checker worker returned an invalid message'));
    this.startupTimeout = setTimeout(() => this.stop(new Error('Checker loading timed out')), 60_000);
  }

  ready(): Promise<void> {
    return this.startup;
  }

  async check(source: string, path?: string): Promise<SyntaxIssue[]> {
    await this.ready();
    if (this.stopped) throw this.stopped;
    const id = ++this.nextRequest;
    return new Promise((resolve, reject) => {
      this.worker.postMessage({ id, source, path } satisfies SyntaxRequest);
      this.pending.set(id, { resolve, reject });
    });
  }

  dispose(): void {
    this.stop(new Error('Checker stopped'));
  }

  private stop(error: Error): void {
    if (this.stopped) return;
    this.stopped = error;
    clearTimeout(this.startupTimeout);
    this.worker.terminate();
    this.rejectStartup(error);
    for (const check of this.pending.values()) check.reject(error);
    this.pending.clear();
  }
}
