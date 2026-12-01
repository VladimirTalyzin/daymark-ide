import type { Capability, CapabilityStatus } from './types';
import { t, type MessageKey } from './i18n';
import type { FileSyntaxLanguage } from './capability-context';
import { PythonRunner } from './services/python';
import type { FileChecker, SyntaxIssue, SyntaxLanguage as WorkerLanguage } from './services/syntax';
import type { ProjectCodeLocation, ProjectTypeChecker, ProjectTypeDiagnostic, ProjectTypeFiles } from './services/project-typescript';

const AUTOLOAD_KEY = 'daymark.capabilities.autoload';
export const PROJECT_TYPES_CAPABILITY = 'typescript-project';
type SyntaxCapabilityId = `${FileSyntaxLanguage}-syntax`;
type AnalysisCapabilityId = 'mago' | 'ruff';
type FileCheckCapabilityId = `${WorkerLanguage}-syntax` | AnalysisCapabilityId;

const SYNTAX_LANGUAGES: Record<SyntaxCapabilityId, FileSyntaxLanguage> = {
  'php-syntax': 'php',
  'python-syntax': 'python',
  'javascript-syntax': 'javascript',
  'typescript-syntax': 'typescript',
};

export function syntaxCapabilityId<Language extends FileSyntaxLanguage>(language: Language): `${Language}-syntax` {
  return `${language}-syntax`;
}

export function isSyntaxCapability(id: string): id is SyntaxCapabilityId {
  return Object.hasOwn(SYNTAX_LANGUAGES, id);
}

export function syntaxLanguageFromCapability(id: SyntaxCapabilityId): FileSyntaxLanguage {
  return SYNTAX_LANGUAGES[id];
}

export function analysisCapabilityId(language: WorkerLanguage): AnalysisCapabilityId {
  return language === 'php' ? 'mago' : 'ruff';
}

export function isAnalysisCapability(id: string): id is AnalysisCapabilityId {
  return id === 'mago' || id === 'ruff';
}

export function analysisLanguageFromCapability(id: AnalysisCapabilityId): WorkerLanguage {
  return id === 'mago' ? 'php' : 'python';
}

export interface CapabilityCallbacks {
  onChange: (id: string) => void;
  onOutput: (text: string, kind: 'out' | 'err' | 'sys') => void;
  onPythonReady: () => void;
}

interface CapabilityBase {
  id: string;
  nameKey: MessageKey;
  descKey: MessageKey;
  kind: Capability['kind'];
  sizeKey: MessageKey;
  icon: string;
  planned?: boolean;
  supportsAutoload?: boolean;
}

const BASE: CapabilityBase[] = [
  {
    id: 'javascript-syntax', nameKey: 'cap.name.javascriptSyntax', descKey: 'cap.desc.javascriptSyntax',
    kind: 'light', sizeKey: 'cap.size.lightSyntax', icon: 'file-code', supportsAutoload: true,
  },
  {
    id: 'typescript-syntax', nameKey: 'cap.name.typescriptSyntax', descKey: 'cap.desc.typescriptSyntax',
    kind: 'light', sizeKey: 'cap.size.lightSyntax', icon: 'file-code', supportsAutoload: true,
  },
  {
    id: PROJECT_TYPES_CAPABILITY, nameKey: 'cap.name.typescriptProject', descKey: 'cap.desc.typescriptProject',
    kind: 'checker', sizeKey: 'cap.size.typescriptProject', icon: 'file-code', supportsAutoload: true,
  },
  {
    id: 'php-syntax', nameKey: 'cap.name.phpSyntax', descKey: 'cap.desc.phpSyntax',
    kind: 'checker', sizeKey: 'cap.size.phpSyntax', icon: 'php', supportsAutoload: true,
  },
  {
    id: 'python-syntax', nameKey: 'cap.name.pythonSyntax', descKey: 'cap.desc.pythonSyntax',
    kind: 'checker', sizeKey: 'cap.size.python', icon: 'python', supportsAutoload: true,
  },
  {
    id: 'mago', nameKey: 'cap.name.mago', descKey: 'cap.desc.mago',
    kind: 'checker', sizeKey: 'cap.size.mago', icon: 'php', supportsAutoload: true,
  },
  {
    id: 'ruff', nameKey: 'cap.name.ruff', descKey: 'cap.desc.ruff',
    kind: 'checker', sizeKey: 'cap.size.ruff', icon: 'python', supportsAutoload: true,
  },
  {
    id: 'python',
    nameKey: 'cap.name.python',
    descKey: 'cap.desc.python',
    kind: 'browser',
    sizeKey: 'cap.size.python',
    icon: 'python',
    supportsAutoload: true,
  },
  {
    id: 'php',
    nameKey: 'cap.name.php',
    descKey: 'cap.desc.php',
    kind: 'browser',
    sizeKey: 'cap.size.php',
    icon: 'php',
    planned: true,
  },
  {
    id: 'jupyter',
    nameKey: 'cap.name.jupyter',
    descKey: 'cap.desc.jupyter',
    kind: 'browser',
    sizeKey: 'cap.size.jupyter',
    icon: 'file-code',
    planned: true,
  },
  {
    id: 'agent-local',
    nameKey: 'cap.name.agentLocal',
    descKey: 'cap.desc.agentLocal',
    kind: 'agent',
    sizeKey: 'cap.size.agentLocal',
    icon: 'server',
    supportsAutoload: true,
  },
  {
    id: 'agent-remote',
    nameKey: 'cap.name.agentRemote',
    descKey: 'cap.desc.agentRemote',
    kind: 'agent',
    sizeKey: 'cap.size.agentRemote',
    icon: 'cloud',
    planned: true,
  },
  {
    id: 'github',
    nameKey: 'cap.name.github',
    descKey: 'cap.desc.github',
    kind: 'integration',
    sizeKey: 'cap.size.github',
    icon: 'github',
  },
];

export class CapabilityManager {
  private statuses = new Map<string, CapabilityStatus>();
  private progress = new Map<string, number>();
  private readonly autoload = this.readAutoload();
  private readonly fileCheckers = new Map<FileCheckCapabilityId, FileChecker>();
  private readonly fileCheckLoads = new Map<FileCheckCapabilityId, symbol>();
  private readonly fileCheckErrors = new Map<string, string>();
  private projectTypes: ProjectTypeChecker | null = null;
  private projectTypesStartup: Promise<ProjectTypeChecker> | undefined;
  private projectTypesLoad: symbol | undefined;
  private projectTypesError = '';
  private python: PythonRunner | null = null;
  private pythonVersion = '3.x';
  private pythonError = '';
  private agentError = '';

  constructor(private readonly callbacks: CapabilityCallbacks) {
    for (const item of BASE) {
      this.statuses.set(item.id, item.planned ? 'planned' : 'idle');
    }
    this.statuses.set('github', 'ready');
  }

  list(): Capability[] {
    return BASE.map((item) => ({
      id: item.id,
      name: t(item.nameKey),
      description: t(item.descKey),
      kind: item.kind,
      sizeLabel: t(item.sizeKey),
      icon: item.icon,
      planned: item.planned,
      autoload: item.supportsAutoload ? this.autoload.has(item.id) : undefined,
      status: this.getStatus(item.id),
      progress: this.progress.get(item.id) ?? 0,
      detail: this.detailFor(item.id),
    }));
  }

  getStatus(id: string): CapabilityStatus {
    return this.statuses.get(id) ?? 'idle';
  }

  isPythonReady(): boolean {
    return this.getStatus('python') === 'ready';
  }

  private readAutoload(): Set<string> {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(AUTOLOAD_KEY) ?? '[]');
      if (Array.isArray(stored)) {
        return new Set(BASE.filter((item) => item.supportsAutoload && stored.includes(item.id)).map((item) => item.id));
      }
    } catch { /* storage unavailable */ }
    return new Set();
  }

  setAutoload(id: string, enabled: boolean): void {
    if (!BASE.some((item) => item.id === id && item.supportsAutoload)) return;
    if (enabled) this.autoload.add(id);
    else this.autoload.delete(id);
    try { localStorage.setItem(AUTOLOAD_KEY, JSON.stringify([...this.autoload])); } catch { /* storage unavailable */ }
  }

  enableAutoloaded(): void {
    for (const id of this.autoload) {
      if (id === 'python') void this.enablePython(false);
      else if (id === PROJECT_TYPES_CAPABILITY) void this.enableProjectTypes();
      else if (isSyntaxCapability(id)) void this.enableSyntax(syntaxLanguageFromCapability(id));
      else if (isAnalysisCapability(id)) void this.enableAnalysis(analysisLanguageFromCapability(id));
    }
  }

  private detailFor(id: string): string | undefined {
    const status = this.statuses.get(id);
    if (id === 'python') {
      if (status === 'ready') return t('cap.detail.pythonVersion', { version: this.pythonVersion });
      if (status === 'downloading') return t('cap.detail.pythonConnecting');
      if (status === 'starting') return t('cap.detail.pythonStarting');
      if (status === 'error') return t('cap.detail.pythonError', { message: this.pythonError });
      return t('cap.detail.pythonNotLoaded');
    }
    if (id === 'agent-local') {
      if (status === 'starting') return t('cap.detail.agentChecking');
      if (status === 'ready') return t('cap.detail.agentReady');
      if (status === 'error') return t('cap.detail.agentError', { message: this.agentError });
      return t('cap.detail.agentNotRunning');
    }
    if (id === 'github') return t('cap.detail.github');
    if (id === PROJECT_TYPES_CAPABILITY && status === 'error') {
      return t('cap.detail.typescriptProjectError', { message: this.projectTypesError });
    }
    const checkerError = this.fileCheckErrors.get(id);
    if (status === 'error' && checkerError !== undefined) {
      return t('cap.detail.syntaxError', { message: checkerError });
    }
    return undefined;
  }

  private set(id: string, status: CapabilityStatus, progress?: number): void {
    this.statuses.set(id, status);
    if (progress !== undefined) this.progress.set(id, progress);
    this.callbacks.onChange(id);
  }

  async enablePython(openConsole = true): Promise<boolean> {
    let runner = this.python;
    try {
      if (!runner) {
        this.pythonError = '';
        this.set('python', 'starting', 0.2);
        this.callbacks.onOutput(t('cap.console.download'), 'sys');
        runner = new PythonRunner((text, kind) => this.callbacks.onOutput(text, kind));
        this.python = runner;
      }
      const version = await runner.ready;
      if (this.python !== runner) return false;
      if (!this.isPythonReady()) {
        this.pythonVersion = version;
        this.set('python', 'ready', 1);
        this.callbacks.onOutput(t('cap.console.readyMessage'), 'sys');
      }
      if (openConsole) this.callbacks.onPythonReady();
      return true;
    } catch (error) {
      if (runner && this.python !== runner) return false;
      this.python = null;
      this.pythonError = error instanceof Error ? error.message : String(error);
      runner?.dispose(new Error(this.pythonError));
      this.set('python', 'error', 0);
      this.callbacks.onOutput(t('cap.console.loadError', { message: this.pythonError }), 'err');
      return false;
    }
  }

  resetPython(stopped = false): void {
    this.python?.dispose(new Error(t('cap.console.notEnabled')));
    this.python = null;
    this.pythonError = '';
    this.set('python', 'idle', 0);
    this.callbacks.onOutput(t(stopped ? 'cap.console.stopped' : 'cap.console.reset'), 'sys');
  }

  async runPython(code: string, path?: string): Promise<void> {
    if (!this.python || !this.isPythonReady()) throw new Error(t('cap.console.notEnabled'));
    await this.python.run(code, path);
  }

  async enableSyntax(language: FileSyntaxLanguage): Promise<void> {
    const id = syntaxCapabilityId(language);
    const status = this.getStatus(id);
    if (status === 'ready' || status === 'starting') return;
    if (language === 'javascript' || language === 'typescript') {
      this.set(id, 'ready');
      return;
    }
    await this.enableFileChecker(syntaxCapabilityId(language));
  }

  enableAnalysis(language: WorkerLanguage): Promise<void> {
    return this.enableFileChecker(analysisCapabilityId(language));
  }

  disableSyntax(language: FileSyntaxLanguage): void {
    if (language === 'php' || language === 'python') this.disableFileChecker(syntaxCapabilityId(language));
    else this.set(syntaxCapabilityId(language), 'idle', 0);
  }

  disableAnalysis(language: WorkerLanguage): void {
    this.disableFileChecker(analysisCapabilityId(language));
  }

  getAnalysisError(language: WorkerLanguage): string {
    return this.fileCheckErrors.get(analysisCapabilityId(language)) ?? '';
  }

  private async enableFileChecker(id: FileCheckCapabilityId): Promise<void> {
    const status = this.getStatus(id);
    if (status === 'ready' || status === 'starting') return;
    const token = Symbol();
    this.fileCheckLoads.set(id, token);
    this.fileCheckErrors.delete(id);
    this.set(id, 'starting', 0.2);
    try {
      const { FileChecker, createSyntaxWorker } = await import('./services/syntax');
      const createWorker = id === 'ruff' ? (await import('./services/ruff')).createRuffWorker
        : id === 'mago' ? (await import('./services/mago')).createMagoWorker
        : () => createSyntaxWorker(id === 'php-syntax' ? 'php' : 'python');
      if (this.fileCheckLoads.get(id) !== token) return;
      const checker = new FileChecker(createWorker());
      this.fileCheckers.set(id, checker);
      await checker.ready();
      if (this.fileCheckLoads.get(id) === token) this.set(id, 'ready', 1);
    } catch (error) {
      if (this.fileCheckLoads.get(id) === token) this.failFileChecker(id, error);
    } finally {
      if (this.fileCheckLoads.get(id) === token) this.fileCheckLoads.delete(id);
    }
  }

  private disableFileChecker(id: FileCheckCapabilityId): void {
    this.stopFileChecker(id);
    this.set(id, 'idle', 0);
  }

  private stopFileChecker(id: FileCheckCapabilityId): void {
    this.fileCheckLoads.delete(id);
    this.fileCheckers.get(id)?.dispose();
    this.fileCheckers.delete(id);
  }

  private failFileChecker(id: FileCheckCapabilityId, error: unknown): void {
    this.stopFileChecker(id);
    this.fileCheckErrors.set(id, error instanceof Error ? error.message : String(error));
    this.set(id, 'error', 0);
  }

  checkSyntax(language: WorkerLanguage, source: string): Promise<SyntaxIssue[]> {
    return this.checkFile(syntaxCapabilityId(language), source);
  }

  checkAnalysis(language: WorkerLanguage, source: string, path: string): Promise<SyntaxIssue[]> {
    return this.checkFile(analysisCapabilityId(language), source, path);
  }

  private async checkFile(id: FileCheckCapabilityId, source: string, path?: string): Promise<SyntaxIssue[]> {
    const checker = this.fileCheckers.get(id);
    if (!checker) return [];
    try {
      return await checker.check(source, path);
    } catch (error) {
      if (this.fileCheckers.get(id) === checker) this.failFileChecker(id, error);
      throw error;
    }
  }

  async enableProjectTypes(): Promise<void> {
    const status = this.getStatus(PROJECT_TYPES_CAPABILITY);
    if (status === 'ready' || status === 'starting') return;
    const load = Symbol();
    this.projectTypesLoad = load;
    this.projectTypesError = '';
    this.set(PROJECT_TYPES_CAPABILITY, 'starting', 0.2);
    try {
      await this.loadProjectTypeChecker();
      if (this.projectTypesLoad === load) this.set(PROJECT_TYPES_CAPABILITY, 'ready', 1);
    } catch (error) {
      if (this.projectTypesLoad === load) this.failProjectTypes(error);
    } finally {
      if (this.projectTypesLoad === load) this.projectTypesLoad = undefined;
    }
  }

  disableProjectTypes(): void {
    this.projectTypesLoad = undefined;
    this.stopProjectTypeChecker();
    this.set(PROJECT_TYPES_CAPABILITY, 'idle', 0);
  }

  getProjectTypesError(): string {
    return this.projectTypesError;
  }

  async checkProjectTypes(files: [string, string][]): Promise<ProjectTypeDiagnostic[]> {
    const checker = this.projectTypes;
    if (!checker) throw new Error(t('problems.disabled'));
    try {
      return await checker.check(files);
    } catch (error) {
      if (this.projectTypes === checker && checker.failed) this.failProjectTypes(error);
      throw error;
    }
  }

  async findProjectDefinitions(files: ProjectTypeFiles, path: string, offset: number, signal: AbortSignal): Promise<ProjectCodeLocation[]> {
    const checker = await this.loadProjectTypeChecker();
    signal.throwIfAborted();
    try {
      return await checker.findDefinitions(files, path, offset);
    } catch (error) {
      if (this.projectTypes === checker && checker.failed) {
        if (this.getStatus(PROJECT_TYPES_CAPABILITY) === 'ready') this.failProjectTypes(error);
        else this.stopProjectTypeChecker();
      }
      throw error;
    }
  }

  private loadProjectTypeChecker(): Promise<ProjectTypeChecker> {
    if (this.projectTypesStartup && !this.projectTypes?.failed) return this.projectTypesStartup;
    const startup = import('./services/project-typescript').then(async ({ ProjectTypeChecker }) => {
      if (this.projectTypesStartup !== startup) throw new Error(t('problems.disabled'));
      const checker = new ProjectTypeChecker();
      this.projectTypes = checker;
      await checker.ready();
      return checker;
    }).catch((error: unknown) => {
      if (this.projectTypesStartup === startup) this.stopProjectTypeChecker();
      throw error;
    });
    this.projectTypesStartup = startup;
    return startup;
  }

  private stopProjectTypeChecker(): void {
    this.projectTypesStartup = undefined;
    this.projectTypes?.dispose();
    this.projectTypes = null;
  }

  private failProjectTypes(error: unknown): void {
    this.stopProjectTypeChecker();
    this.projectTypesError = error instanceof Error ? error.message : String(error);
    this.set(PROJECT_TYPES_CAPABILITY, 'error', 0);
  }

  setAgentState(status: 'idle' | 'starting' | 'ready' | 'error', error = ''): void {
    this.agentError = error;
    this.set('agent-local', status, status === 'ready' ? 1 : status === 'starting' ? 0.4 : 0);
  }

  commandForAgent(): string {
    return `node agent/index.mjs --workspace "<project path>" --origin "${location.origin}"`;
  }
}
