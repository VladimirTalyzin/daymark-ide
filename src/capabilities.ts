import type { Capability, CapabilityStatus } from './types';
import { t, type MessageKey } from './i18n';

const PYODIDE_CDN = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';

export interface CapabilityCallbacks {
  onChange: () => void;
  onOutput: (text: string, kind: 'out' | 'err' | 'sys') => void;
  onReady: (id: string) => void;
}

interface CapabilityBase {
  id: string;
  nameKey: MessageKey;
  descKey: MessageKey;
  kind: 'browser' | 'agent' | 'integration';
  sizeKey: MessageKey;
  icon: string;
  planned?: boolean;
}

const BASE: CapabilityBase[] = [
  {
    id: 'python',
    nameKey: 'cap.name.python',
    descKey: 'cap.desc.python',
    kind: 'browser',
    sizeKey: 'cap.size.python',
    icon: 'python',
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
  private pyodide: any = null;
  private pythonTokens = 0;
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
      status: this.statuses.get(item.id) ?? 'idle',
      progress: this.progress.get(item.id) ?? 0,
      detail: this.detailFor(item.id),
    }));
  }

  get(id: string): Capability | undefined {
    return this.list().find((item) => item.id === id);
  }

  isPythonReady(): boolean {
    return this.statuses.get('python') === 'ready' && Boolean(this.pyodide);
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
    return undefined;
  }

  private set(id: string, status: CapabilityStatus, progress?: number): void {
    this.statuses.set(id, status);
    if (progress !== undefined) this.progress.set(id, progress);
    this.callbacks.onChange();
  }

  async enablePython(): Promise<void> {
    if (this.isPythonReady()) {
      this.callbacks.onReady('python');
      return;
    }
    if (this.statuses.get('python') === 'downloading' || this.statuses.get('python') === 'starting') return;
    const token = ++this.pythonTokens;
    this.pythonError = '';
    this.set('python', 'downloading', 0.06);
    this.callbacks.onOutput(t('cap.console.download'), 'sys');

    let timer: number | undefined;
    try {
      const module: any = await import(/* @vite-ignore */ `${PYODIDE_CDN}pyodide.mjs`);
      if (token !== this.pythonTokens) return;
      this.set('python', 'starting', 0.42);

      let tick = 0.42;
      timer = window.setInterval(() => {
        tick = Math.min(0.92, tick + 0.035);
        this.set('python', 'starting', tick);
      }, 420);

      const pyodide = await module.loadPyodide({ indexURL: PYODIDE_CDN });
      window.clearInterval(timer);
      timer = undefined;
      if (token !== this.pythonTokens) return;
      pyodide.setStdout?.({ batched: (text: string) => this.callbacks.onOutput(text, 'out') });
      pyodide.setStderr?.({ batched: (text: string) => this.callbacks.onOutput(text, 'err') });
      this.pyodide = pyodide;
      this.pythonVersion = String(pyodide.version ?? '3.x');
      this.set('python', 'ready', 1);
      this.callbacks.onOutput(t('cap.console.readyMessage'), 'sys');
      this.callbacks.onReady('python');
    } catch (error) {
      if (timer) window.clearInterval(timer);
      if (token !== this.pythonTokens) return;
      this.pythonError = error instanceof Error ? error.message : String(error);
      this.set('python', 'error', 0);
      this.callbacks.onOutput(t('cap.console.loadError', { message: this.pythonError }), 'err');
    }
  }

  resetPython(): void {
    this.pythonTokens++;
    this.pyodide = null;
    this.pythonError = '';
    this.set('python', 'idle', 0);
    this.callbacks.onOutput(t('cap.console.reset'), 'sys');
  }

  async runPython(code: string): Promise<void> {
    if (!this.pyodide) throw new Error(t('cap.console.notEnabled'));
    await this.pyodide.runPythonAsync(code);
  }

  async checkAgent(url = 'http://127.0.0.1:7331/health'): Promise<boolean> {
    this.agentError = '';
    this.set('agent-local', 'starting', 0.4);
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 1800);
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      window.clearTimeout(timer);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.set('agent-local', 'ready', 1);
      this.callbacks.onOutput(t('cap.console.agentReady'), 'sys');
      return true;
    } catch (error) {
      this.agentError = error instanceof Error ? error.message : String(error);
      this.set('agent-local', 'error', 0);
      return false;
    }
  }

  commandForAgent(): string {
    return 'uvx daymark-agent --workspace . --port 7331 --token dev';
  }
}
