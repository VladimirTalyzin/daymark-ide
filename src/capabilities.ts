import type { Capability, CapabilityStatus } from './types';
import { t, type MessageKey } from './i18n';
import type { FileSyntaxLanguage } from './capability-context';
import { PythonRunner } from './services/python';
import type { SyntaxChecker, SyntaxIssue, SyntaxLanguage as WorkerLanguage } from './services/syntax';
import type { ProjectTypeChecker, ProjectTypeDiagnostic } from './services/project-typescript';

const AUTOLOAD_KEY = 'daymark.capabilities.autoload';
export const PROJECT_TYPES_CAPABILITY = 'typescript-project';
type SyntaxCapabilityId = `${FileSyntaxLanguage}-syntax`;

const SYNTAX_LANGUAGES: Record<SyntaxCapabilityId, FileSyntaxLanguage> = {
  'php-syntax': 'php',
  'python-syntax': 'python',
  'javascript-syntax': 'javascript',
  'typescript-syntax': 'typescript',
};

export function syntaxCapabilityId(language: FileSyntaxLanguage): SyntaxCapabilityId {
  return `${language}-syntax`;
}

export function isSyntaxCapability(id: string): id is SyntaxCapabilityId {
  return Object.hasOwn(SYNTAX_LANGUAGES, id);
}

export function syntaxLanguageFromCapability(id: SyntaxCapabilityId): FileSyntaxLanguage {
  return SYNTAX_LANGUAGES[id];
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
  private readonly syntaxWorkers = new Map<WorkerLanguage, SyntaxChecker>();
  private readonly syntaxLoads = new Map<WorkerLanguage, symbol>();
  private readonly syntaxErrors = new Map<SyntaxCapabilityId, string>();
  private projectTypes: ProjectTypeChecker | null = null;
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
      else if (id === 'agent-local') void this.checkAgent();
      else if (id === PROJECT_TYPES_CAPABILITY) void this.enableProjectTypes();
      else if (isSyntaxCapability(id)) void this.enableSyntax(syntaxLanguageFromCapability(id));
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
    if (isSyntaxCapability(id) && status === 'error') {
      return t('cap.detail.syntaxError', { message: this.syntaxErrors.get(id) ?? '' });
    }
    return undefined;
  }

  private set(id: string, status: CapabilityStatus, progress?: number): void {
    this.statuses.set(id, status);
    if (progress !== undefined) this.progress.set(id, progress);
    this.callbacks.onChange(id);
  }

  async enablePython(openConsole = true): Promise<void> {
    if (this.isPythonReady()) {
      if (openConsole) this.callbacks.onPythonReady();
      return;
    }
    if (this.getStatus('python') === 'starting') return;
    this.pythonError = '';
    this.set('python', 'starting', 0.2);
    this.callbacks.onOutput(t('cap.console.download'), 'sys');

    let runner: PythonRunner | undefined;
    try {
      runner = new PythonRunner((text, kind) => this.callbacks.onOutput(text, kind));
      this.python = runner;
      const version = await runner.ready;
      if (this.python !== runner) return;
      this.pythonVersion = version;
      this.set('python', 'ready', 1);
      this.callbacks.onOutput(t('cap.console.readyMessage'), 'sys');
      if (openConsole) this.callbacks.onPythonReady();
    } catch (error) {
      if (runner && this.python !== runner) return;
      this.python = null;
      this.pythonError = error instanceof Error ? error.message : String(error);
      runner?.dispose(new Error(this.pythonError));
      this.set('python', 'error', 0);
      this.callbacks.onOutput(t('cap.console.loadError', { message: this.pythonError }), 'err');
    }
  }

  resetPython(): void {
    this.python?.dispose(new Error(t('cap.console.notEnabled')));
    this.python = null;
    this.pythonError = '';
    this.set('python', 'idle', 0);
    this.callbacks.onOutput(t('cap.console.reset'), 'sys');
  }

  async runPython(code: string): Promise<void> {
    if (!this.python || !this.isPythonReady()) throw new Error(t('cap.console.notEnabled'));
    await this.python.run(code);
  }

  async enableSyntax(language: FileSyntaxLanguage): Promise<void> {
    const id = syntaxCapabilityId(language);
    const status = this.getStatus(id);
    if (status === 'ready' || status === 'starting') return;
    if (language === 'javascript' || language === 'typescript') {
      this.set(id, 'ready');
      return;
    }

    const token = Symbol();
    this.syntaxLoads.set(language, token);
    this.syntaxErrors.delete(id);
    this.set(id, 'starting', 0.2);
    try {
      const { SyntaxChecker } = await import('./services/syntax');
      if (this.syntaxLoads.get(language) !== token) return;
      const checker = new SyntaxChecker(language);
      this.syntaxWorkers.set(language, checker);
      await checker.ready();
      if (this.syntaxLoads.get(language) === token) this.set(id, 'ready', 1);
    } catch (error) {
      if (this.syntaxLoads.get(language) === token) this.failSyntax(language, error);
    } finally {
      if (this.syntaxLoads.get(language) === token) this.syntaxLoads.delete(language);
    }
  }

  disableSyntax(language: FileSyntaxLanguage): void {
    if (language === 'php' || language === 'python') this.stopSyntaxWorker(language);
    this.set(syntaxCapabilityId(language), 'idle', 0);
  }

  private stopSyntaxWorker(language: WorkerLanguage): void {
    this.syntaxLoads.delete(language);
    this.syntaxWorkers.get(language)?.dispose();
    this.syntaxWorkers.delete(language);
  }

  private failSyntax(language: WorkerLanguage, error: unknown): void {
    this.stopSyntaxWorker(language);
    const id = syntaxCapabilityId(language);
    this.syntaxErrors.set(id, error instanceof Error ? error.message : String(error));
    this.set(id, 'error', 0);
  }

  async checkSyntax(language: WorkerLanguage, source: string): Promise<SyntaxIssue[]> {
    const checker = this.syntaxWorkers.get(language);
    if (!checker) return [];
    try {
      return await checker.check(source);
    } catch (error) {
      if (this.syntaxWorkers.get(language) === checker) this.failSyntax(language, error);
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
      const { ProjectTypeChecker } = await import('./services/project-typescript');
      if (this.projectTypesLoad !== load) return;
      const checker = new ProjectTypeChecker();
      this.projectTypes = checker;
      await checker.ready();
      if (this.projectTypesLoad === load) this.set(PROJECT_TYPES_CAPABILITY, 'ready', 1);
    } catch (error) {
      if (this.projectTypesLoad === load) this.failProjectTypes(error);
    } finally {
      if (this.projectTypesLoad === load) this.projectTypesLoad = undefined;
    }
  }

  disableProjectTypes(): void {
    this.projectTypesLoad = undefined;
    this.projectTypes?.dispose();
    this.projectTypes = null;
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

  private failProjectTypes(error: unknown): void {
    this.projectTypes?.dispose();
    this.projectTypes = null;
    this.projectTypesError = error instanceof Error ? error.message : String(error);
    this.set(PROJECT_TYPES_CAPABILITY, 'error', 0);
  }

  async checkAgent(url = 'http://127.0.0.1:7331/health'): Promise<boolean> {
    if (this.getStatus('agent-local') === 'starting') return false;
    this.agentError = '';
    this.set('agent-local', 'starting', 0.4);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1800);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.set('agent-local', 'ready', 1);
      this.callbacks.onOutput(t('cap.console.agentReady'), 'sys');
      return true;
    } catch (error) {
      this.agentError = error instanceof Error ? error.message : String(error);
      this.set('agent-local', 'error', 0);
      return false;
    } finally {
      window.clearTimeout(timer);
    }
  }

  commandForAgent(): string {
    return 'uvx daymark-agent --workspace . --port 7331 --token dev';
  }
}
