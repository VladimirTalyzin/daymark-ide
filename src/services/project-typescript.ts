import type { DiagnosticMetadata } from './syntax';

export interface ProjectTypeDiagnostic extends DiagnosticMetadata {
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

export interface ProjectCodeLocation {
  path: string;
  line: number;
  column: number;
}

type ProjectTypescriptOperation =
  | { type: 'check'; files: ProjectTypeFiles }
  | { type: 'definition'; files: ProjectTypeFiles; path: string; offset: number };

export type ProjectTypescriptRequest = ProjectTypescriptOperation & { id: number };

type ProjectTypescriptResult =
  | { type: 'diagnostics'; id: number; diagnostics: ProjectTypeDiagnostic[] }
  | { type: 'definition'; id: number; locations: ProjectCodeLocation[] };

export type ProjectTypescriptResponse =
  | { type: 'ready' }
  | ProjectTypescriptResult
  | { type: 'error'; id: number; message: string };

interface PendingRequest {
  resolve: (result: ProjectTypescriptResult) => void;
  reject: (error: Error) => void;
}

export class ProjectTypeChecker {
  private readonly worker = new Worker(new URL('./project-typescript.worker.ts', import.meta.url), { type: 'module' });
  private readonly startup: Promise<void>;
  private readonly startupTimeout: ReturnType<typeof setTimeout>;
  private readonly pending = new Map<number, PendingRequest>();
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
        const request = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.type === 'error') request?.reject(new Error(data.message));
        else request?.resolve(data);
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
    const result = await this.request({ type: 'check', files });
    if (result.type !== 'diagnostics') throw new Error('Expected TypeScript diagnostics');
    return result.diagnostics;
  }

  async findDefinitions(files: ProjectTypeFiles, path: string, offset: number): Promise<ProjectCodeLocation[]> {
    const result = await this.request({ type: 'definition', files, path, offset });
    if (result.type !== 'definition') throw new Error('Expected TypeScript definitions');
    return result.locations;
  }

  private async request(operation: ProjectTypescriptOperation): Promise<ProjectTypescriptResult> {
    await this.ready();
    if (this.stopped) throw this.stopped;
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.worker.postMessage({ id, ...operation } satisfies ProjectTypescriptRequest);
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
