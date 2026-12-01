import { h, clear, escapeHtml, basename, dirname, extname, languageLabel, iconBadge, timeAgo, debounce } from './dom';
import { icon, brandMark } from './icons';
import { ProjectManager, buildTree, projectInitial, recentSubtitle, type RecentProject } from './projects';
import { TabManager } from './tabs';
import { EditorHost } from './editor';
import {
  analysisCapabilityId, analysisLanguageFromCapability, CapabilityManager, isAnalysisCapability,
  isSyntaxCapability, PROJECT_TYPES_CAPABILITY, syntaxCapabilityId, syntaxLanguageFromCapability,
} from './capabilities';
import { sortCapabilities, syntaxLanguageFor, type FileSyntaxLanguage } from './capability-context';
import { isTypeScriptInput } from './services/project-typescript-paths';
import type { ProjectCodeLocation, ProjectTypeDiagnostic } from './services/project-typescript';
import type { SyntaxIssue, SyntaxLanguage } from './services/syntax';
import { PwaController } from './services/pwa';
import { WorkspaceDrafts, type WorkspaceDraft } from './services/workspace-drafts';
import type { AgentDiagnostic, AgentSearchResult, AgentTool, AgentWorkspace, LocalAgentClient } from './services/agent';
import { searchProject, type ProjectSearchResult } from './services/project-search';
import { ThemeController, type ThemeMode } from './theme';
import { i18n, t, LOCALE_LABELS, LOCALE_SHORT, type LanguageMode, type Locale, type MessageKey } from './i18n';
import { canFormat, formatSource } from './services/format';
import { GitController, GITIGNORE_TEMPLATES, type GitFile, type GitFileStatus, type PendingCommit } from './git/controller';
import { DiffView } from './git/diff';
import { GitHubClient, GitHubError, type GitHubCommit, type GitHubUser } from './git/github';
import { clearToken, loadCachedUser, loadToken, saveCachedUser, saveToken } from './git/storage';
import { parseRepoInput, repoUrl, sanitizeRepoName, shortSha } from './git/utils';
import type {
  AppState, Capability, FileNode, LocalFileSnapshot, OutlineItem, PanelId, ProjectMeta, ProjectSource, Tab,
} from './types';

type ToastKind = 'info' | 'success' | 'error';
type SearchMode = 'names' | 'contents' | 'agent';
const MAX_CONTENT_QUERY_LENGTH = 256;

interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
  action?: { label: string; run: () => void };
}

interface PaletteItem {
  id: string;
  label: string;
  hint?: string;
  icon: string;
  group: 'commands' | 'files';
  run: () => void | Promise<void>;
}

interface MenuAction {
  label: string;
  icon: string;
  hint?: string;
  danger?: boolean;
  run: () => void | Promise<void>;
}

interface ProjectTypeResult {
  byPath: Map<string, ProjectTypeDiagnostic[]>;
  fixSources: Map<string, string>;
  skipped: string[];
}

type ProblemTarget = Pick<SyntaxIssue, 'message' | 'rule'>;

interface AgentConnection {
  client: LocalAgentClient;
  workspace: AgentWorkspace;
  token: string;
}

const AGENT_RECONNECT = 'daymark.agent.reconnect';
const AGENT_TOOLS: { id: AgentTool; title: MessageKey; note: MessageKey; icon: string }[] = [
  { id: 'tests', title: 'agent.runTests', note: 'agent.testsNote', icon: 'play' },
  { id: 'ruff', title: 'agent.runRuff', note: 'agent.checkNote', icon: 'python' },
  { id: 'phpstan', title: 'agent.runPhpstan', note: 'agent.checkNote', icon: 'code' },
];

interface Els {
  titlebar: HTMLElement;
  projectTrigger: HTMLButtonElement;
  projectAvatar: HTMLElement;
  projectName: HTMLElement;
  projectMeta: HTMLElement;
  commandTrigger: HTMLButtonElement;
  installButton: HTMLButtonElement;
  themeButton: HTMLButtonElement;
  themeIcon: HTMLElement;
  themeLabel: HTMLElement;
  languageButton: HTMLButtonElement;
  languageIcon: HTMLElement;
  languageLabel: HTMLElement;
  capPill: HTMLButtonElement;
  workbench: HTMLElement;
  leftRail: HTMLElement;
  rightRail: HTMLElement;
  bottomRail: HTMLElement;
  leftPanel: HTMLElement;
  rightPanel: HTMLElement;
  bottomPanel: HTMLElement;
  leftTitle: HTMLElement;
  leftBody: HTMLElement;
  leftActions: HTMLElement;
  rightTitle: HTMLElement;
  rightBody: HTMLElement;
  rightActions: HTMLElement;
  bottomTitle: HTMLElement;
  bottomBody: HTMLElement;
  bottomActions: HTMLElement;
  tabsStrip: HTMLElement;
  tabsBar: HTMLElement;
  breadcrumbs: HTMLElement;
  editorWrap: HTMLElement;
  editorHost: HTMLElement;
  welcome: HTMLElement;
  diffPanel: HTMLElement;
  statusbar: HTMLElement;
  statusLeft: HTMLElement;
  statusCenter: HTMLElement;
  statusRight: HTMLElement;
  toastHost: HTMLElement;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl';
const nextErrorKeys = isMac ? '⌃⌘↓ / F2' : 'F2';
const previousErrorKeys = isMac ? '⌃⌘↑ / ⇧F2' : 'Shift+F2';
const definitionKeys = `${mod}+Shift+. / F12`;
const navigationBackKeys = `${mod}+Shift+,`;

function errorShortcutDirection(event: KeyboardEvent): 1 | -1 | undefined {
  if (event.key === 'F2' && !event.altKey && !event.ctrlKey && !event.metaKey) return event.shiftKey ? -1 : 1;
  if (isMac && event.ctrlKey && event.metaKey && !event.altKey && !event.shiftKey) {
    if (event.key === 'ArrowDown') return 1;
    if (event.key === 'ArrowUp') return -1;
  }
}

function analysisLanguageFor(path: string | null): SyntaxLanguage | null {
  const language = syntaxLanguageFor(path);
  return language === 'php' || language === 'python' ? language : null;
}

export class App {
  readonly state: AppState;
  readonly projects: ProjectManager;
  readonly tabs: TabManager;
  readonly editor: EditorHost;
  readonly capabilities: CapabilityManager;
  private readonly pwa: PwaController;
  readonly theme: ThemeController;
  private readonly els: Els;
  private themeMenuOpen = false;
  private languageMenuOpen = false;
  private readonly overlay: HTMLElement;
  private toasts: ToastItem[] = [];
  private toastId = 0;
  private popover: HTMLElement | null = null;
  private palette: HTMLElement | null = null;
  private paletteItems: PaletteItem[] = [];
  private paletteIndex = 0;
  private outlineItems: OutlineItem[] = [];
  private outlineTimer: number | undefined;
  private syntaxTimer: number | undefined;
  private syntaxRevision = 0;
  private syntaxResult: { tab: Tab; issues: SyntaxIssue[] } | null = null;
  private analysisTimer: number | undefined;
  private analysisRevision = 0;
  private analysisResult: { tab: Tab; issues: SyntaxIssue[] } | null = null;
  private readonly analysisJobs = new Map<SyntaxLanguage, Promise<SyntaxIssue[]>>();
  private editorLoad: Promise<void> | null = null;
  private projectTypeInput: typeof import('./services/project-typescript-input') | undefined;
  private projectTypeTimer: number | undefined;
  private projectTypeController: AbortController | undefined;
  private projectTypeJob: Promise<ProjectTypeResult> | null = null;
  private projectTypeResult: ProjectTypeResult | null = null;
  private projectTypeError = '';
  private definitionLookup: AbortController | undefined;
  private definitionHistory: { project: ProjectSource; locations: ProjectCodeLocation[] } | undefined;
  private saveTimers = new Map<string, number>();
  private readonly drafts = new WorkspaceDrafts();
  private readonly saveJobs = new Map<Tab, Promise<void>>();
  private readonly localConflicts = new WeakMap<Tab, LocalFileSnapshot>();
  private localConflictDialog: HTMLDialogElement | null = null;
  private readonly previewDemo = new URLSearchParams(location.search).has('demo');
  private localAgent: AgentConnection | null = null;
  private agentConnect: AbortController | null = null;
  private agentRun: AbortController | null = null;
  private agentOutput: { text: string; kind: 'out' | 'err' | 'sys' }[] = [];
  private agentDiagnostics = new Map<AgentTool, AgentDiagnostic[]>();
  private searchRun: AbortController | null = null;
  private searchMode: SearchMode = 'names';
  private searchText = '';
  private statusTimer: number | undefined;
  private tabObserver: ResizeObserver | null = null;
  private persistedTabs = '';
  private unavailableProject: RecentProject | null = null;
  private githubToken = loadToken();
  private githubUser: GitHubUser | null = loadCachedUser();
  private git: GitController | null = null;
  private gitLoading = false;
  private gitError = '';
  private gitMessage = '';
  private gitView: 'changes' | 'history' = 'changes';
  private gitBusy = '';
  private gitCollapsed = new Set<string>();
  private gitDialog: HTMLElement | null = null;
  private gitHistoryLoading = false;
  private diffView: DiffView | null = null;
  private diffOpen = false;
  private diffPath: string | null = null;
  private diffBase: 'head' | 'remote' | string = 'head';
  private diffLoading = false;
  private diffError = '';
  private diffCommits: GitHubCommit[] = [];
  private diffToken = 0;

  constructor(private readonly root: HTMLElement) {
    this.state = {
      project: null,
      loadingProject: false,
      leftPanel: 'files',
      rightPanel: null,
      bottomPanel: null,
      projectMenuOpen: false,
      paletteOpen: false,
      online: navigator.onLine,
      installAvailable: false,
      updateAvailable: false,
      status: t('status.ready'),
      statusKind: 'info',
      searchQuery: '',
      treeExpanded: new Set(['']),
      activePath: null,
      consoleLines: [
        { text: t('cap.console.banner'), kind: 'sys' },
      ],
      pythonReady: false,
      cursor: { line: 1, col: 1 },
      selection: 1,
      language: 'Plain text',
      indent: '2',
    };

    this.root.innerHTML = '';
    this.theme = new ThemeController(() => this.onThemeChanged());
    this.els = this.buildShell();
    this.updateThemeUi();
    this.updateLanguageUi();
    i18n.subscribe(() => this.onLocaleChanged());
    this.overlay = document.getElementById('overlay-root') ?? document.body;
    this.els.toastHost = h('div', { class: 'toast-host' });
    this.overlay.append(this.els.toastHost);

    this.projects = new ProjectManager((project) => this.onProjectOpened(project), () => this.preserveWork());
    this.projects.setToken(this.githubToken ?? '');
    if (this.githubToken) void this.refreshGitHubUser();
    this.tabs = new TabManager({
      onChange: () => this.onTabsChanged(),
      onEvict: (tab) => this.setStatus(t('tabs.autoClosed', { file: tab.name }), 'info'),
    });
    this.editor = new EditorHost(this.els.editorHost, {
      onState: (tab, state, scrollTop) => {
        if (this.tabs.tabs.includes(tab)) this.tabs.saveState(tab.path, state, scrollTop);
      },
      onDirty: (tab) => this.onEditorDirty(tab),
      onCursor: (line, col, selection) => this.onCursor(line, col, selection),
      onOpenProblems: () => {
        this.openPanel('problems');
        this.els.bottomBody.querySelector<HTMLButtonElement>('.problem-row')?.focus();
      },
    });
    this.capabilities = new CapabilityManager({
      onChange: (id) => this.onCapabilityChanged(id),
      onOutput: (text, kind) => this.onPythonOutput(text, kind),
      onPythonReady: () => this.onPythonReady(),
    });
    this.pwa = new PwaController({
      onInstallAvailable: () => {
        this.state.installAvailable = true;
        this.renderTitlebar();
      },
      onUpdateAvailable: () => {
        this.state.updateAvailable = true;
        this.showToast(t('toast.updateAvailable'), 'info', { label: t('common.update'), run: () => void this.applyAvailableUpdate() });
      },
      onOnlineChange: (online) => {
        this.state.online = online;
        this.renderStatus();
        this.showToast(online ? t('toast.connectionRestored') : t('toast.offline'), online ? 'success' : 'info');
      },
      onInstalled: () => {
        this.state.installAvailable = false;
        this.renderTitlebar();
        this.showToast(t('toast.installed'), 'success');
      },
    });
  }

  async boot(): Promise<void> {
    this.pwa.init();
    this.bindGlobalEvents();
    this.bindTabResize();
    this.renderAll();
    requestAnimationFrame(() => requestAnimationFrame(() => this.capabilities.enableAutoloaded()));
    if (this.previewDemo) {
      await this.projects.openDemoPreview();
      const url = new URL(location.href);
      url.searchParams.delete('demo');
      history.replaceState(history.state, '', url);
      this.showDemoGuide();
      return;
    }
    const unavailable = await this.projects.restoreLast();
    requestAnimationFrame(() => requestAnimationFrame(() => void this.restoreAgent()));
    if (unavailable && !this.state.project) {
      this.unavailableProject = unavailable;
      this.renderWelcome();
    }
  }

  /* ── Shell ─────────────────────────────────────────────────────── */

  private buildShell(): Els {
    const projectAvatar = h('span', { class: 'project-avatar', html: icon('folder', 17) });
    const projectName = h('span', { class: 'project-name' });
    const projectMeta = h('span', { class: 'project-meta' });
    const projectTrigger = h('button', {
      class: 'project-trigger', id: 'project-trigger', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
      title: t('titlebar.switchProject'),
      onclick: () => this.toggleProjectMenu(),
    },
      projectAvatar,
      h('span', { class: 'project-copy' }, projectName, projectMeta),
      h('span', { class: 'project-chevron', html: icon('chevron-down', 14) }),
    );

    const commandTrigger = h('button', {
      class: 'command-trigger', id: 'command-trigger', title: t('titlebar.commandPalette'),
      onclick: () => this.openPalette(),
    },
      h('span', { class: 'command-icon', html: icon('search', 15) }),
      h('span', { class: 'command-text', text: t('titlebar.searchPlaceholder') }),
      h('kbd', { class: 'kbd', text: `${mod} K` }),
    );

    const installButton = h('button', {
      class: 'install-button', title: t('titlebar.installTitle'),
      onclick: () => void this.installPwa(),
    }, h('span', { html: icon('download', 15) }), h('span', { text: t('titlebar.install') }));
    installButton.hidden = true;

    const themeIcon = h('span', { class: 'theme-toggle-icon' });
    const themeLabel = h('span', { class: 'theme-toggle-label' });
    const themeButton = h('button', {
      class: 'theme-toggle', id: 'theme-toggle', title: t('titlebar.theme'), 'aria-haspopup': 'menu',
      'aria-label': t('titlebar.themeAria'),
      onclick: () => this.toggleThemeMenu(),
    }, themeIcon, themeLabel);

    const languageIcon = h('span', { class: 'theme-toggle-icon' });
    const languageLabel = h('span', { class: 'theme-toggle-label' });
    const languageButton = h('button', {
      class: 'theme-toggle language-toggle', id: 'language-toggle', title: t('titlebar.language'), 'aria-haspopup': 'menu',
      'aria-label': t('titlebar.languageAria'),
      onclick: () => this.toggleLanguageMenu(),
    }, languageIcon, languageLabel);

    const capPill = h('button', {
      class: 'cap-pill', title: t('titlebar.capabilities'),
      onclick: () => this.openPanel('capabilities'),
    }, h('span', { class: 'cap-pill-dot' }), h('span', { text: t('status.cap.core') }));

    const titlebar = h('header', { class: 'titlebar', id: 'titlebar' },
      h('div', { class: 'titlebar-left' },
        h('button', { class: 'brand', title: 'Daymark IDE', onclick: () => this.toggleProjectMenu() },
          h('span', { class: 'brand-mark', html: brandMark(24) }),
          h('span', { class: 'brand-word', text: 'daymark' }),
          h('span', { class: 'brand-tag', text: 'IDE' }),
        ),
        h('span', { class: 'titlebar-sep' }),
        projectTrigger,
      ),
      h('div', { class: 'titlebar-center' }, commandTrigger),
      h('div', { class: 'titlebar-right' },
        installButton,
        languageButton,
        themeButton,
        h('span', { class: 'titlebar-sep soft' }),
        capPill,
      ),
    );

    const leftRail = h('nav', { class: 'rail rail-left', 'aria-label': t('rail.left') });
    leftRail.append(
      this.railButton('files', 'folder', t('rail.files'), 'Alt+1'),
      this.railButton('search', 'search', t('rail.search'), 'Alt+2'),
      this.railButton('git', 'git-branch', t('rail.git'), 'Alt+3'),
      h('div', { class: 'rail-spacer' }),
      h('button', {
        class: 'rail-btn', title: t('rail.github'), 'aria-label': 'GitHub', dataset: { action: 'github' },
        onclick: () => this.openProjectMenu('github'),
      }, h('span', { class: 'rail-icon', html: icon('github', 18) })),
    );

    const rightRail = h('nav', { class: 'rail rail-right', 'aria-label': t('rail.right') });
    rightRail.append(
      this.railButton('capabilities', 'zap', t('rail.capabilities'), 'Alt+4'),
      this.railButton('outline', 'outline', t('rail.outline'), 'Alt+0'),
      h('div', { class: 'rail-spacer' }),
      this.railButton('info', 'info', t('rail.info'), 'Alt+9'),
    );

    const bottomRail = h('nav', { class: 'rail rail-bottom', 'aria-label': t('rail.bottom') });
    bottomRail.append(
      this.bottomButton('console', 'code', t('rail.console'), 'Alt+5'),
      this.bottomButton('terminal', 'terminal', t('rail.terminal'), 'Alt+6'),
      this.bottomButton('problems', 'warning', t('rail.problems'), 'Alt+7'),
      this.bottomButton('run', 'play', t('rail.run'), 'Alt+8'),
      h('div', { class: 'rail-spacer' }),
      h('span', { class: 'bottom-rail-hint', text: t('rail.pinned') }),
    );

    const leftTitle = h('span', { class: 'panel-title', text: t('rail.files') });
    const leftActions = h('div', { class: 'panel-actions' });
    const leftBody = h('div', { class: 'panel-body' });
    const leftPanel = h('aside', { class: 'panel panel-left', id: 'panel-left' },
      h('div', { class: 'panel-head' }, leftTitle, leftActions), leftBody);

    const rightTitle = h('span', { class: 'panel-title', text: t('rail.capabilities') });
    const rightActions = h('div', { class: 'panel-actions' });
    const rightBody = h('div', { class: 'panel-body' });
    const rightPanel = h('aside', { class: 'panel panel-right', id: 'panel-right' },
      h('div', { class: 'panel-head' }, rightTitle, rightActions), rightBody);

    const bottomTitle = h('span', { class: 'panel-title', text: t('rail.console') });
    const bottomActions = h('div', { class: 'panel-actions' });
    const bottomBody = h('div', { class: 'panel-body' });
    const bottomPanel = h('section', { class: 'panel panel-bottom', id: 'panel-bottom' },
      h('div', { class: 'panel-head' }, bottomTitle, bottomActions), bottomBody);

    const tabsStrip = h('div', { class: 'tabs-strip', id: 'tabs-strip', role: 'tablist' });
    const tabsBar = h('div', { class: 'tabs-bar', id: 'tabs-bar' },
      tabsStrip,
      h('div', { class: 'tabs-fill' }),
      h('button', { class: 'tabs-more', title: t('tabs.actions'), onclick: (event: MouseEvent) => this.showTabsMenu(event) }, icon('more', 16)),
    );

    const breadcrumbs = h('div', { class: 'breadcrumbs', id: 'breadcrumbs' });
    const editorHost = h('div', { class: 'editor-host', id: 'editor-host' });
    const welcome = h('div', { class: 'welcome', id: 'welcome' });
    const diffPanel = h('section', { class: 'diff-panel', id: 'diff-panel', hidden: true });
    const editorWrap = h('div', { class: 'editor-wrap', id: 'editor-wrap' }, editorHost, welcome, diffPanel);

    const center = h('main', { class: 'center', id: 'center' }, tabsBar, breadcrumbs, editorWrap);

    const workbench = h('div', { class: 'workbench left-open', id: 'workbench' },
      leftRail, leftPanel, center, rightPanel, rightRail, bottomPanel, bottomRail,
    );

    const statusLeft = h('div', { class: 'status-left' });
    const statusCenter = h('div', { class: 'status-center' });
    const statusRight = h('div', { class: 'status-right' });
    const statusbar = h('footer', { class: 'statusbar', id: 'statusbar' }, statusLeft, statusCenter, statusRight);

    this.root.append(titlebar, workbench, statusbar);

    return {
      titlebar, projectTrigger, projectAvatar, projectName, projectMeta, commandTrigger, installButton, themeButton, themeIcon, themeLabel, languageButton, languageIcon, languageLabel, capPill,
      workbench, leftRail, rightRail, bottomRail, leftPanel, rightPanel, bottomPanel,
      leftTitle, leftBody, leftActions, rightTitle, rightBody, rightActions,
      bottomTitle, bottomBody, bottomActions, tabsStrip, tabsBar, breadcrumbs, editorWrap, editorHost,
      welcome, diffPanel, statusbar, statusLeft, statusCenter, statusRight, toastHost: h('div'),
    };
  }

  private railButton(panel: PanelId, iconName: string, label: string, shortcut: string): HTMLButtonElement {
    const button = h('button', {
      class: 'rail-btn', dataset: { panel }, title: `${label} (${shortcut})`, 'aria-label': label,
      onclick: () => this.togglePanel(panel),
    }, h('span', { class: 'rail-icon', html: icon(iconName, 18) }));
    return button;
  }

  private bottomButton(panel: PanelId, iconName: string, label: string, shortcut: string): HTMLButtonElement {
    const button = h('button', {
      class: 'bottom-btn', dataset: { panel }, title: `${label} (${shortcut})`, 'aria-label': label,
      onclick: () => this.togglePanel(panel),
    }, h('span', { class: 'bottom-icon', html: icon(iconName, 15) }), h('span', { class: 'bottom-label', text: label }));
    return button;
  }

  /* ── Rendering ─────────────────────────────────────────────────── */

  private renderAll(): void {
    this.renderTitlebar();
    this.renderRails();
    this.renderLayout();
    this.updateGitBadge();
    this.renderTabs();
    this.renderBreadcrumbs();
    this.renderTree();
    this.renderWelcome();
    this.renderStatus();
    if (this.state.rightPanel) this.renderPanel(this.state.rightPanel);
    if (this.state.leftPanel) this.renderPanel(this.state.leftPanel);
    if (this.state.bottomPanel) this.renderPanel(this.state.bottomPanel);
  }

  private renderTitlebar(): void {
    const project = this.state.project;
    if (project) {
      this.els.projectName.textContent = project.name;
      const kind = project.kind === 'github' ? t('common.github') : project.kind === 'local' ? t('common.local') : t('common.demo');
      this.els.projectMeta.textContent = `${kind}${project.branch ? ` · ${project.branch}` : ''}`;
      this.els.projectAvatar.textContent = projectInitial(project.name);
      this.els.projectAvatar.style.setProperty('--avatar', project.color || '#5eead4');
    } else {
      this.els.projectName.textContent = t('projects.title');
    }
    this.els.projectTrigger.setAttribute('aria-expanded', String(this.state.projectMenuOpen));
    this.els.installButton.hidden = !this.state.installAvailable;
    this.updateThemeUi();
    this.updateLanguageUi();
    this.updateStaticLocaleText();
    this.renderCapPill();
  }

  private updateStaticLocaleText(): void {
    this.els.projectTrigger.title = t('titlebar.switchProject');
    this.els.commandTrigger.title = t('titlebar.commandPalette');
    const commandText = this.els.commandTrigger.querySelector<HTMLElement>('.command-text');
    if (commandText) commandText.textContent = t('titlebar.searchPlaceholder');
    this.els.installButton.title = t('titlebar.installTitle');
    const installText = this.els.installButton.querySelector<HTMLElement>('span:last-child');
    if (installText) installText.textContent = t('titlebar.install');
    this.els.capPill.title = t('titlebar.capabilities');
    this.els.leftRail.setAttribute('aria-label', t('rail.left'));
    this.els.rightRail.setAttribute('aria-label', t('rail.right'));
    this.els.bottomRail.setAttribute('aria-label', t('rail.bottom'));
    const nav: Partial<Record<PanelId, { key: MessageKey; shortcut: string }>> = {
      files: { key: 'rail.files', shortcut: 'Alt+1' },
      search: { key: 'rail.search', shortcut: 'Alt+2' },
      git: { key: 'rail.git', shortcut: 'Alt+3' },
      capabilities: { key: 'rail.capabilities', shortcut: 'Alt+4' },
      outline: { key: 'rail.outline', shortcut: 'Alt+0' },
      info: { key: 'rail.info', shortcut: 'Alt+9' },
      console: { key: 'rail.console', shortcut: 'Alt+5' },
      terminal: { key: 'rail.terminal', shortcut: 'Alt+6' },
      problems: { key: 'rail.problems', shortcut: 'Alt+7' },
      run: { key: 'rail.run', shortcut: 'Alt+8' },
    };
    for (const button of this.els.workbench.querySelectorAll<HTMLButtonElement>('.rail-btn[data-panel], .bottom-btn[data-panel]')) {
      const panel = button.dataset.panel as PanelId;
      const entry = nav[panel];
      if (!entry) continue;
      const label = t(entry.key);
      button.title = `${label} (${entry.shortcut})`;
      button.setAttribute('aria-label', label);
      const bottomLabel = button.querySelector<HTMLElement>('.bottom-label');
      if (bottomLabel) bottomLabel.textContent = label;
    }
    const github = this.els.leftRail.querySelector<HTMLButtonElement>('[data-action="github"]');
    if (github) { github.title = t('rail.github'); github.setAttribute('aria-label', t('rail.github')); }
    this.els.tabsBar.querySelector<HTMLElement>('.tabs-more')?.setAttribute('title', t('tabs.actions'));
    const hint = this.els.bottomRail.querySelector<HTMLElement>('.bottom-rail-hint');
    if (hint) hint.textContent = t('rail.pinned');
  }

  private themeLabel(mode: ThemeMode, resolved: 'light' | 'dark'): string {
    const theme = t(resolved === 'dark' ? 'theme.resolved.dark' : 'theme.resolved.light');
    return mode === 'system'
      ? t('theme.systemLabel', { theme })
      : t(mode === 'dark' ? 'theme.darkShort' : 'theme.lightShort');
  }

  private updateThemeUi(): void {
    const mode = this.theme.mode;
    const resolved = this.theme.resolved;
    const iconName = mode === 'system' ? 'monitor' : resolved === 'dark' ? 'moon' : 'sun';
    this.els.themeIcon.innerHTML = icon(iconName, 14);
    this.els.themeLabel.textContent = mode === 'system'
      ? t('theme.auto')
      : t(mode === 'dark' ? 'theme.darkShort' : 'theme.lightShort');
    const label = this.themeLabel(mode, resolved);
    const title = t('theme.status', { label });
    this.els.themeButton.title = title;
    this.els.themeButton.setAttribute('aria-label', title);
  }

  private updateLanguageUi(): void {
    const mode = i18n.mode;
    const locale = i18n.locale;
    this.els.languageIcon.innerHTML = icon('globe', 14);
    this.els.languageLabel.textContent = LOCALE_SHORT[locale];
    const title = mode === 'system'
      ? t('language.systemLabel', { language: LOCALE_LABELS[locale] })
      : t('language.status', { label: LOCALE_LABELS[locale] });
    this.els.languageButton.title = title;
    this.els.languageButton.setAttribute('aria-label', title);
  }

  private onThemeChanged(): void {
    this.updateThemeUi();
    if (this.themeMenuOpen) this.closePopover();
  }

  private setTheme(mode: ThemeMode): void {
    this.theme.setMode(mode);
    this.closePopover();
    this.setStatus(t('status.themeSet', { label: this.themeLabel(mode, this.theme.resolved) }), 'info');
  }

  private onLocaleChanged(): void {
    this.closePopover();
    this.state.status = t('status.ready');
    this.state.statusKind = 'info';
    if (!this.state.pythonReady) {
      this.state.consoleLines = [{ text: t('cap.console.banner'), kind: 'sys' }];
    }
    this.editor.setAriaLabel(t('editor.aria'));
    this.editor.updatePhrases(this.tabs.tabs);
    this.renderAll();
    this.updateThemeUi();
    this.updateLanguageUi();
    this.renderCapPill();
    if (this.diffOpen) void this.renderDiffPanel();
    const language = syntaxLanguageFor(this.state.activePath);
    if (language === 'javascript' || language === 'typescript') this.scheduleSyntaxCheck();
  }

  private setLanguage(mode: LanguageMode): void {
    i18n.setMode(mode);
    this.closePopover();
    const locale = i18n.locale;
    this.setStatus(t('status.languageSet', { label: LOCALE_LABELS[locale] }), 'info');
  }

  private toggleLanguageMenu(): void {
    if (this.languageMenuOpen) { this.closePopover(); return; }
    this.openLanguageMenu();
  }

  private openLanguageMenu(): void {
    this.closePopover();
    this.languageMenuOpen = true;
    const mode = i18n.mode;
    const options: { id: LanguageMode; icon: string; title: string; note: string }[] = [
      { id: 'system', icon: 'monitor', title: t('language.system'), note: t('language.systemCurrent', { language: LOCALE_LABELS[i18n.resolvedFromSystem] }) },
      { id: 'en', icon: 'globe', title: LOCALE_LABELS.en, note: t('language.englishNote') },
      { id: 'ru', icon: 'globe', title: LOCALE_LABELS.ru, note: t('language.russianNote') },
      { id: 'zh-CN', icon: 'globe', title: LOCALE_LABELS['zh-CN'], note: t('language.chineseNote') },
    ];
    const layer = h('div', { class: 'overlay-layer', onclick: (event: MouseEvent) => {
      if (event.target === layer) this.closePopover();
    } });
    const menu = h('div', { class: 'theme-menu language-menu', role: 'menu', 'aria-label': t('titlebar.languageAria') },
      h('div', { class: 'theme-menu-head' },
        h('div', { class: 'theme-menu-heading' },
          h('span', { class: 'pm-eyebrow', text: t('language.eyebrow') }),
          h('strong', { text: t('language.title') }),
        ),
        h('button', { class: 'icon-btn', title: t('common.close'), onclick: () => this.closePopover() }, icon('close', 15)),
      ),
      h('div', { class: 'theme-options' }, ...options.map((option) => h('button', {
        class: `theme-option${mode === option.id ? ' active' : ''}`,
        role: 'menuitemradio',
        'aria-checked': String(mode === option.id),
        onclick: () => this.setLanguage(option.id),
      },
        h('span', { class: 'theme-option-icon', html: icon(option.icon, 17) }),
        h('span', { class: 'theme-option-copy' }, h('strong', { text: option.title }), h('small', { text: option.note })),
        mode === option.id ? h('span', { class: 'theme-check', html: icon('check', 15) }) : null,
      ))),
      h('div', { class: 'theme-menu-foot', text: t('language.footer') }),
    );
    layer.append(menu);
    this.overlay.append(layer);
    this.popover = layer;
  }

  private toggleThemeMenu(): void {
    if (this.themeMenuOpen) { this.closePopover(); return; }
    this.openThemeMenu();
  }

  private openThemeMenu(): void {
    this.closePopover();
    this.themeMenuOpen = true;
    const mode = this.theme.mode;
    const resolved = this.theme.resolved;
    const themeName = t(resolved === 'dark' ? 'theme.resolved.dark' : 'theme.resolved.light');
    const layer = h('div', { class: 'overlay-layer', onclick: (event: MouseEvent) => {
      if (event.target === layer) this.closePopover();
    } });
    const options: { id: ThemeMode; icon: string; title: string; note: string }[] = [
      { id: 'system', icon: 'monitor', title: t('theme.system'), note: t('theme.systemCurrent', { theme: themeName }) },
      { id: 'light', icon: 'sun', title: t('theme.light'), note: t('theme.lightNote') },
      { id: 'dark', icon: 'moon', title: t('theme.dark'), note: t('theme.darkNote') },
    ];
    const menu = h('div', { class: 'theme-menu', role: 'menu', 'aria-label': t('titlebar.themeAria') },
      h('div', { class: 'theme-menu-head' },
        h('div', { class: 'theme-menu-heading' },
          h('span', { class: 'pm-eyebrow', text: t('theme.eyebrow') }),
          h('strong', { text: t('theme.title') }),
        ),
        h('button', { class: 'icon-btn', title: t('common.close'), onclick: () => this.closePopover() }, icon('close', 15)),
      ),
      h('div', { class: 'theme-options' }, ...options.map((option) => h('button', {
        class: `theme-option${mode === option.id ? ' active' : ''}`,
        role: 'menuitemradio',
        'aria-checked': String(mode === option.id),
        onclick: () => this.setTheme(option.id),
      },
        h('span', { class: 'theme-option-icon', html: icon(option.icon, 17) }),
        h('span', { class: 'theme-option-copy' }, h('strong', { text: option.title }), h('small', { text: option.note })),
        mode === option.id ? h('span', { class: 'theme-check', html: icon('check', 15) }) : null,
      ))),
      h('div', { class: 'theme-menu-foot', text: t('theme.footer') }),
    );
    layer.append(menu);
    this.overlay.append(layer);
    this.popover = layer;
  }

  private renderCapPill(): void {
    const python = this.capabilities.getStatus('python');
    const agent = this.capabilities.getStatus('agent-local');
    let label = t('status.cap.core');
    let cls = 'core';
    if (python === 'ready') { label = t('status.cap.python'); cls = 'python'; }
    else if (agent === 'ready') { label = t('status.cap.agent'); cls = 'agent'; }
    else if (python === 'starting') { label = t('status.cap.busy'); cls = 'busy'; }
    this.els.capPill.className = `cap-pill ${cls}`;
    this.els.capPill.innerHTML = `<span class="cap-pill-dot"></span><span>${label}</span>`;
  }

  private renderRails(): void {
    const active = new Set<PanelId | null>([this.state.leftPanel, this.state.rightPanel, this.state.bottomPanel]);
    this.els.leftRail.querySelectorAll<HTMLButtonElement>('.rail-btn').forEach((button) => {
      button.classList.toggle('active', active.has(button.dataset.panel as PanelId));
    });
    this.els.rightRail.querySelectorAll<HTMLButtonElement>('.rail-btn').forEach((button) => {
      button.classList.toggle('active', active.has(button.dataset.panel as PanelId));
    });
    this.els.bottomRail.querySelectorAll<HTMLButtonElement>('.bottom-btn').forEach((button) => {
      button.classList.toggle('active', active.has(button.dataset.panel as PanelId));
    });
  }

  private renderLayout(): void {
    if (this.state.leftPanel !== 'search') this.stopProjectSearch();
    this.els.workbench.classList.toggle('left-closed', !this.state.leftPanel);
    this.els.workbench.classList.toggle('right-closed', !this.state.rightPanel);
    this.els.workbench.classList.toggle('bottom-closed', !this.state.bottomPanel);
    this.els.workbench.classList.toggle('git-open', this.state.leftPanel === 'git');
  }

  private togglePanel(panel: PanelId): void {
    if (this.leftPanels.has(panel)) {
      this.state.leftPanel = this.state.leftPanel === panel ? null : panel;
    } else if (this.rightPanels.has(panel)) {
      this.state.rightPanel = this.state.rightPanel === panel ? null : panel;
    } else {
      this.state.bottomPanel = this.state.bottomPanel === panel ? null : panel;
    }
    this.renderRails();
    this.renderLayout();
    const open = this.state.leftPanel === panel || this.state.rightPanel === panel || this.state.bottomPanel === panel;
    if (open) this.renderPanel(panel);
    if (panel === 'files') this.renderTree();
    if (panel === 'outline') this.renderOutline();
    if (panel === 'console' && open) setTimeout(() => this.focusConsoleInput(), 30);
  }

  private openPanel(panel: PanelId): void {
    if (this.leftPanels.has(panel)) this.state.leftPanel = panel;
    else if (this.rightPanels.has(panel)) this.state.rightPanel = panel;
    else this.state.bottomPanel = panel;
    this.renderRails();
    this.renderLayout();
    this.renderPanel(panel);
    if (panel === 'console') setTimeout(() => this.focusConsoleInput(), 30);
  }

  private readonly leftPanels = new Set<PanelId>(['files', 'search', 'git']);
  private readonly rightPanels = new Set<PanelId>(['capabilities', 'outline', 'info']);

  private renderPanel(panel: PanelId): void {
    if (this.leftPanels.has(panel)) {
      this.els.leftTitle.textContent = this.panelTitle(panel);
      clear(this.els.leftActions);
      this.els.leftBody.className = 'panel-body';
      this.renderLeftBody(panel, this.els.leftBody, this.els.leftActions);
    } else if (this.rightPanels.has(panel)) {
      this.els.rightTitle.textContent = this.panelTitle(panel);
      clear(this.els.rightActions);
      this.els.rightBody.className = 'panel-body';
      this.renderRightBody(panel, this.els.rightBody, this.els.rightActions);
    } else {
      this.els.bottomTitle.textContent = this.panelTitle(panel);
      clear(this.els.bottomActions);
      this.els.bottomBody.className = 'panel-body';
      this.renderBottomBody(panel, this.els.bottomBody, this.els.bottomActions);
    }
  }

  private panelTitle(panel: PanelId): string {
    const keys: Record<PanelId, MessageKey> = {
      files: 'rail.files', search: 'rail.search', git: 'rail.git',
      capabilities: 'rail.capabilities', outline: 'rail.outline', info: 'panel.info',
      console: 'rail.console', terminal: 'rail.terminal', problems: 'rail.problems', run: 'rail.run',
    };
    return t(keys[panel]);
  }

  /* ── Project menu ──────────────────────────────────────────────── */

  private toggleProjectMenu(): void {
    if (this.state.projectMenuOpen) this.closePopover();
    else this.openProjectMenu();
  }

  private openProjectMenu(mode: 'projects' | 'github' = 'projects'): void {
    this.closePopover();
    this.state.projectMenuOpen = true;
    this.els.projectTrigger.setAttribute('aria-expanded', 'true');
    const layer = h('div', { class: 'overlay-layer', onclick: (event: MouseEvent) => {
      if (event.target === layer) this.closePopover();
    } });
    const menu = h('div', { class: 'project-menu', role: 'menu', 'aria-label': t('projects.title') });
    layer.append(menu);
    this.overlay.append(layer);
    this.popover = layer;
    if (mode === 'github') this.renderGitHubForm(menu);
    else this.renderProjectMenu(menu);
  }

  private renderProjectMenu(menu: HTMLElement): void {
    clear(menu);
    menu.append(
      h('div', { class: 'pm-header' },
        h('div', { class: 'pm-heading' },
          h('span', { class: 'pm-eyebrow', text: t('projects.eyebrow') }),
          h('strong', { text: t('projects.title') }),
        ),
        h('button', { class: 'icon-btn', title: t('common.close'), onclick: () => this.closePopover() }, icon('close', 15)),
      ),
    );

    const search = h('input', { class: 'pm-search-input', placeholder: t('projects.search'), 'aria-label': t('projects.searchAria') });
    menu.append(h('label', { class: 'pm-search' }, h('span', { html: icon('search', 15) }), search));

    const list = h('div', { class: 'pm-list' });
    menu.append(list);
    const projects = this.projects.allProjects();
    const draw = (query: string) => {
      clear(list);
      const q = query.trim().toLowerCase();
      const filtered = projects.filter((item) => !q || item.name.toLowerCase().includes(q));
      if (!filtered.length) {
        list.append(h('div', { class: 'pm-empty', text: t('projects.empty') }));
        return;
      }
      filtered.forEach((item) => {
        const active = this.state.project?.id === item.id;
        const color = item.kind === 'github' ? '#8b7cf6' : item.kind === 'local' ? '#f2cc60' : '#5eead4';
        const row = h('button', {
          class: `pm-item${active ? ' active' : ''}`, role: 'menuitem',
          onclick: () => void this.openProjectFromMenu(item),
        },
          h('span', { class: 'pm-avatar', style: `--avatar:${color}`, text: projectInitial(item.name) }),
          h('span', { class: 'pm-item-copy' },
            h('span', { class: 'pm-item-name', text: item.name }),
            h('span', { class: 'pm-item-meta', text: recentSubtitle(item) }),
          ),
          h('span', { class: 'pm-item-tail' },
            item.lastOpened ? h('span', { class: 'pm-time', text: timeAgo(item.lastOpened) }) : null,
            active ? h('span', { class: 'pm-check', html: icon('check', 14) }) : null,
          ),
        );
        list.append(row);
      });
    };
    draw('');
    search.addEventListener('input', () => draw(search.value));
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); this.closePopover(); return; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const items = [...list.querySelectorAll<HTMLButtonElement>('.pm-item')];
        if (!items.length) return;
        const current = items.findIndex((item) => item.classList.contains('focused'));
        const next = event.key === 'ArrowDown'
          ? (current + 1) % items.length
          : (current - 1 + items.length) % items.length;
        items.forEach((item) => item.classList.remove('focused'));
        items[next].classList.add('focused');
        items[next].scrollIntoView({ block: 'nearest' });
      }
      if (event.key === 'Enter') {
        const focused = list.querySelector<HTMLButtonElement>('.pm-item.focused') ?? list.querySelector<HTMLButtonElement>('.pm-item');
        focused?.click();
      }
    });

    menu.append(
      h('div', { class: 'pm-separator' }),
      h('div', { class: 'pm-actions' },
        this.menuAction('github', t('projects.actionGithub'), t('projects.actionGithubNote'), () => this.renderGitHubForm(menu)),
        this.menuAction('folder-plus', t('projects.actionFolder'), t('projects.actionFolderNote'), () => void this.openLocalProject()),
        this.menuAction('play', t('projects.actionDemo'), t('projects.actionDemoNote'), () => void this.openDemoProject()),
      ),
      h('div', { class: 'pm-footer' },
        h('span', { class: 'pm-footer-hint', text: t('projects.footer') }),
        h('kbd', { class: 'kbd tiny', text: `${mod} K` }),
      ),
    );
    setTimeout(() => search.focus(), 30);
  }

  private menuAction(iconName: string, label: string, hint: string, run: () => void): HTMLElement {
    return h('button', { class: 'pm-action', onclick: run },
      h('span', { class: 'pm-action-icon', html: icon(iconName, 16) }),
      h('span', { class: 'pm-action-copy' }, h('span', { text: label }), h('small', { text: hint })),
      h('span', { class: 'pm-action-arrow', html: icon('chevron-right', 13) }),
    );
  }

  private renderGitHubForm(menu: HTMLElement): void {
    clear(menu);
    menu.append(
      h('div', { class: 'pm-header' },
        h('div', { class: 'pm-heading' },
          h('span', { class: 'pm-eyebrow', text: t('github.eyebrow') }),
          h('strong', { text: t('github.title') }),
        ),
        h('button', { class: 'icon-btn', title: t('common.back'), onclick: () => this.renderProjectMenu(menu) }, icon('close', 15)),
      ),
    );
    const repoInput = h('input', { class: 'field-input', placeholder: t('github.repoPlaceholder'), autocomplete: 'off' });
    const tokenInput = h('input', { class: 'field-input', type: 'password', placeholder: t('github.tokenPlaceholder'), autocomplete: 'off' });
    const error = h('div', { class: 'form-error', hidden: true });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('github', 15), h('span', { text: t('github.submit') }));
    const form = h('form', { class: 'pm-form' },
      h('label', { class: 'field' }, h('span', { text: t('github.repo') }), repoInput),
      h('label', { class: 'field' }, h('span', { text: t('github.token') }), tokenInput),
      h('p', { class: 'field-hint', text: t('github.hint') }),
      error,
      h('div', { class: 'pm-form-actions' }, submit),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = repoInput.value.trim();
      if (!value) { error.hidden = false; error.textContent = t('github.errorRepo'); repoInput.focus(); return; }
      submit.disabled = true;
      submit.classList.add('loading');
      submit.innerHTML = `${icon('refresh', 15)}<span>${t('github.loading')}</span>`;
      error.hidden = true;
      const token = tokenInput.value.trim();
      void this.projects.openGitHub(value, token || undefined)
        .then(() => {
          if (token) {
            this.githubToken = token;
            saveToken(token);
            this.projects.setToken(token);
            void this.refreshGitHubUser();
          }
          this.closePopover();
        })
        .catch((reason: unknown) => {
          error.hidden = false;
          error.textContent = reason instanceof Error ? reason.message : String(reason);
          submit.disabled = false;
          submit.classList.remove('loading');
          submit.innerHTML = `${icon('github', 15)}<span>${t('github.submit')}</span>`;
        });
    });
    menu.append(form);
    setTimeout(() => repoInput.focus(), 30);
  }

  private async openProjectFromMenu(item: ProjectMeta): Promise<void> {
    this.closePopover();
    try {
      await this.projects.openRecent(item);
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : String(error), 'error');
    }
  }

  private async openLocalProject(): Promise<void> {
    this.closePopover();
    try { await this.projects.openLocal(); }
    catch (error) { this.showToast(error instanceof Error ? error.message : String(error), 'error'); }
  }

  private async openDemoProject(): Promise<void> {
    this.closePopover();
    try { await this.projects.openDemo(); }
    catch (error) { this.showToast(error instanceof Error ? error.message : String(error), 'error'); }
  }

  private closePopover(): void {
    if (this.popover) { this.popover.remove(); this.popover = null; }
    if (this.palette) { this.palette.remove(); this.palette = null; this.state.paletteOpen = false; }
    this.themeMenuOpen = false;
    this.languageMenuOpen = false;
    this.state.projectMenuOpen = false;
    this.els.projectTrigger.setAttribute('aria-expanded', 'false');
  }

  /* ── Project lifecycle ─────────────────────────────────────────── */

  private onProjectOpened(project: ProjectSource): void {
    this.closePopover();
    this.localConflictDialog?.close();
    this.unavailableProject = null;
    this.state.project = project;
    this.stopProjectSearch();
    this.searchMode = 'names';
    this.searchText = '';
    this.clearAgent();
    this.scheduleProjectTypeCheck(0, true);
    this.git = null;
    this.gitLoading = false;
    this.gitError = '';
    this.gitMessage = '';
    this.gitBusy = '';
    this.closeGitDialog();
    this.gitView = 'changes';
    this.gitCollapsed = new Set();
    this.gitHistoryLoading = false;
    this.updateGitBadge();
    this.diffCommits = [];
    this.diffBase = 'head';
    this.closeDiff();
    this.state.activePath = null;
    this.state.treeExpanded = new Set(['']);
    this.state.searchQuery = '';
    this.state.consoleLines = this.state.pythonReady
      ? this.state.consoleLines
      : [{ text: t('cap.console.banner'), kind: 'sys' }];
    this.saveTimers.forEach((timer) => window.clearTimeout(timer));
    this.saveTimers.clear();
    this.persistedTabs = '';
    this.renderTitlebar();
    if (this.state.leftPanel === 'git') this.renderGitPanel();
    if (this.state.leftPanel === 'search') this.renderSearchPanel(this.els.leftBody);

    const saved = this.loadTabs(project.id, project.legacyStorageId);
    // A removed local file may still have a draft. Resolve it when its tab loads.
    const valid = project.kind === 'local' ? saved.tabs : saved.tabs.filter((item) => project.files.includes(item.path));
    if (valid.length) {
      this.tabs.restore(valid, saved.active);
      return;
    }

    this.tabs.reset();
    this.openInitialFiles(project);
    if (!this.tabs.active) this.refreshFileTools();
  }

  private openInitialFiles(project: ProjectSource): void {
    const pick = (paths: string[]) => paths.find((path) => project.files.includes(path));
    const readme = pick(['README.md', 'readme.md', 'README', 'docs/README.md']);
    const main = pick(['src/main.ts', 'src/main.js', 'src/index.ts', 'index.html', 'main.py', 'app.py', 'index.php'])
      ?? project.files.find((path) => /\.(ts|js|tsx|jsx|py|php|html|css)$/.test(path));

    if (readme) this.tabs.open(readme, basename(readme), { pinned: project.kind === 'demo', silent: true });
    if (main) this.tabs.open(main, basename(main), { preview: project.kind !== 'demo', silent: true });
    if (readme || main) {
      this.onTabsChanged();
      this.expandTo(this.tabs.activePath ?? readme ?? main ?? '');
      this.renderTree();
    } else {
      this.showToast(t('toast.noTextFiles'), 'info');
    }
  }

  private showDemoGuide(): void {
    const guide = h('div', { class: 'toast info' },
      h('span', { class: 'toast-icon', html: icon('info', 15) }),
      h('span', { class: 'toast-text', text: t('demo.try') }),
      h('button', { class: 'toast-action', text: t('demo.openPython'), onclick: () => {
        guide.remove();
        if (this.state.project?.kind !== 'demo') return;
        const path = 'scripts/hello.py';
        if (!this.state.project.files.includes(path)) return;
        this.expandTo(path);
        void this.openFile(path, false);
        this.openPanel('run');
      } }),
      h('button', { class: 'toast-close', 'aria-label': t('common.close'), onclick: () => guide.remove() }, icon('close', 13)),
    );
    this.els.toastHost.append(guide);
  }

  private loadTabs(projectId: string, legacyId?: string): { tabs: { path: string; pinned: boolean }[]; active: string | null } {
    try {
      const raw = localStorage.getItem(`daymark.tabs.${projectId}`)
        ?? (legacyId ? localStorage.getItem(`daymark.tabs.${legacyId}`) : null);
      if (!raw) return { tabs: [], active: null };
      const data = JSON.parse(raw) as { tabs?: { path?: string; pinned?: boolean }[]; active?: string | null };
      return {
        tabs: (data.tabs ?? []).filter((item): item is { path: string; pinned: boolean } => Boolean(item?.path)).map((item) => ({ path: item.path, pinned: Boolean(item.pinned) })),
        active: data.active ?? null,
      };
    } catch {
      return { tabs: [], active: null };
    }
  }

  private saveTabsNow(): void {
    const project = this.state.project;
    if (!project) return;
    const data = JSON.stringify({ tabs: this.tabs.serialize(), active: this.tabs.activePath });
    if (data === this.persistedTabs) return;
    this.persistedTabs = data;
    try { localStorage.setItem(`daymark.tabs.${project.id}`, data); } catch { /* quota */ }
  }

  private expandTo(path: string): void {
    if (!path) return;
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      this.state.treeExpanded.add(parts.slice(0, i).join('/'));
    }
  }

  /* ── Tabs ──────────────────────────────────────────────────────── */

  private onTabsChanged(): void {
    if (this.diffOpen) this.closeDiff();
    const active = this.tabs.active;
    const contextChanged = this.state.activePath !== (active?.path ?? null);
    this.state.activePath = active?.path ?? null;
    if (active) {
      this.state.language = languageLabel(active.path);
      const language = syntaxLanguageFor(active.path);
      this.state.indent = language === 'python' || language === 'php' ? '4' : '2';
      this.expandTo(active.path);
      this.els.editorWrap.classList.add('has-tab');
    } else {
      this.state.language = 'Plain text';
      this.els.editorWrap.classList.remove('has-tab');
    }
    this.renderTabs();
    this.renderBreadcrumbs();
    this.renderTree();
    this.renderWelcome();
    this.renderStatus();
    this.renderRails();
    this.saveTabsNow();
    if (this.state.rightPanel === 'outline') this.scheduleOutline();
    this.syncEditor();
    if (contextChanged) this.refreshFileTools();
  }

  private renderTabs(): void {
    const strip = this.els.tabsStrip;
    clear(strip);
    if (!this.tabs.tabs.length) {
      strip.append(h('span', { class: 'tabs-empty', text: t('tabs.empty') }));
      return;
    }
    for (const tab of this.tabs.tabs) {
      const badge = iconBadge(tab.path);
      const conflicted = this.localConflicts.has(tab);
      const element = h('div', {
        class: `tab${tab.path === this.tabs.activePath ? ' active' : ''}${tab.pinned ? ' pinned' : ''}${tab.preview ? ' preview' : ''}${tab.dirty ? ' dirty' : ''}`,
        role: 'tab',
        tabindex: tab.path === this.tabs.activePath ? 0 : -1,
        title: tab.path,
        dataset: { path: tab.path },
        onclick: (event: MouseEvent) => {
          if ((event.target as HTMLElement).closest('.tab-pin, .tab-close, .tab-conflict')) return;
          this.tabs.activate(tab.path);
        },
        ondblclick: (event: MouseEvent) => {
          if ((event.target as HTMLElement).closest('.tab-pin, .tab-close, .tab-conflict')) return;
          if (tab.preview) {
            this.tabs.open(tab.path, tab.name, { preview: false, pinned: false });
          } else {
            this.tabs.togglePin(tab.path);
          }
        },
        onauxclick: (event: MouseEvent) => {
          if (event.button === 1) { event.preventDefault(); void this.closeTab(tab.path); }
        },
        oncontextmenu: (event: MouseEvent) => this.showTabContext(event, tab.path),
      },
        h('span', { class: 'tab-badge', style: `--badge:${badge.color}`, text: badge.label }),
        h('span', { class: 'tab-name', text: tab.name }),
        conflicted ? h('button', {
          class: 'tab-conflict', type: 'button', title: t('tabs.compareDisk'), 'aria-label': t('tabs.compareDisk'),
          onclick: () => { const project = this.state.project; if (project) void this.reviewLocalConflict(project, tab); },
        }, h('span', { html: icon('info', 12) })) : tab.dirty ? h('span', { class: 'tab-dirty', title: t('tabs.unsaved') }) : null,
        h('button', {
          class: 'tab-pin', title: tab.pinned ? t('tabs.unpin') : t('tabs.pin'),
          'aria-label': tab.pinned ? t('tabs.unpin') : t('tabs.pin'),
          onclick: (event: MouseEvent) => { event.stopPropagation(); this.tabs.togglePin(tab.path); },
        }, h('span', { html: icon(tab.pinned ? 'pin-filled' : 'pin', 13) })),
        h('button', {
          class: 'tab-close', title: t('tabs.close'), 'aria-label': t('tabs.close'),
          onclick: (event: MouseEvent) => { event.stopPropagation(); void this.closeTab(tab.path); },
        }, h('span', { html: icon('close', 13) })),
      );
      strip.append(element);
    }
    requestAnimationFrame(() => {
      const active = strip.querySelector<HTMLElement>('.tab.active');
      active?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      this.tabs.setWidth(strip.clientWidth);
    });
  }

  private syncEditor(): void {
    const tab = this.tabs.active;
    const project = this.state.project;
    if (!tab || !project) {
      const editorTab = this.editor.activeTab;
      if (editorTab) this.editor.setSyntaxDiagnostics(editorTab, []);
      this.els.editorWrap.classList.remove('has-tab');
      return;
    }
    this.els.editorWrap.classList.add('has-tab');
    if (this.editor.activeTab === tab) return;
    let recovered = false;
    let localDisk: LocalFileSnapshot | undefined;
    const read = async () => {
      const path = tab.path;
      const draftPromise = this.drafts.read(project.id, tab.path).catch(() => undefined);
      const readStored = async () => {
        if (!project.readLocalFile) return project.readFile(path);
        localDisk = await project.readLocalFile(path);
        if (localDisk.text === null) throw new Error(t('error.fileNotFound', { path }));
        return localDisk.text;
      };
      const [draft, stored] = await Promise.all([draftPromise, readStored().then(
        (text) => ({ ok: true as const, text }),
        (error: unknown) => ({ ok: false as const, error }),
      )]);
      if (draft !== undefined && (!stored.ok || draft.text !== stored.text)) {
        recovered = true;
        tab.localRevision = draft.localRevision;
        return draft.text;
      }
      tab.localRevision = localDisk?.revision ?? undefined;
      if (draft !== undefined) void this.drafts.clear(project.id, tab.path).catch(() => undefined);
      if (stored.ok) return stored.text;
      throw stored.error;
    };
    this.editorLoad = this.editor.show(tab, project, read).then(() => {
      if (this.state.project !== project || this.tabs.active !== tab) return;
      if (localDisk?.text === null && !recovered) { this.tabs.close(tab.path, true); return; }
      if (recovered && this.editor.isShowing(tab)) {
        this.tabs.setDirty(tab.path, true);
        if (localDisk && localDisk.revision !== tab.localRevision) this.markLocalConflict(project, tab, localDisk);
        else this.showToast(t('tabs.draftRecovered', { file: tab.name }), 'info');
      }
      this.scheduleOutline();
      this.scheduleSyntaxCheck();
      this.scheduleAnalysis();
      this.applyEditorDiagnostics();
    });
  }

  private async openFile(path: string, preview = true): Promise<void> {
    const project = this.state.project;
    if (!project) return;
    if (!project.files.includes(path)) return;
    this.tabs.open(path, basename(path), { preview, pinned: false });
    if (this.state.leftPanel === 'files') this.renderTree();
  }

  private async closeTab(path: string): Promise<void> {
    const project = this.state.project;
    const tab = this.tabs.tabs.find((item) => item.path === path);
    if (!tab) return;
    if (tab.dirty) {
      await this.saveTab(tab, true);
      if (tab.dirty && !window.confirm(t('tabs.confirmClose', { file: tab.name }))) return;
      if (project && tab.dirty && !await this.discardDrafts(project, [tab])) return;
    }
    if (this.state.project !== project) return;
    this.tabs.close(path, true);
    if (!this.tabs.tabs.length) this.editor.focus();
  }

  private async closeOtherTabs(path: string): Promise<void> {
    const project = this.state.project;
    const keep = this.tabs.tabs.find((tab) => tab.path === path);
    if (!keep) return;
    let dirty = this.tabs.tabs.filter((tab) => tab.path !== path && tab.dirty);
    for (const tab of dirty) await this.saveTab(tab, true);
    dirty = dirty.filter((tab) => tab.dirty);
    if (dirty.length && !window.confirm(t('tabs.confirmCloseOthers', { files: dirty.map((tab) => tab.name).join(', ') }))) return;
    if (project && !await this.discardDrafts(project, dirty)) return;
    if (this.state.project !== project) return;
    this.tabs.closeOthers(path);
  }

  private async closeAllTabs(): Promise<void> {
    const project = this.state.project;
    let dirty = this.tabs.tabs.filter((tab) => tab.dirty);
    for (const tab of dirty) await this.saveTab(tab, true);
    dirty = dirty.filter((tab) => tab.dirty);
    if (dirty.length && !window.confirm(t('tabs.confirmCloseAll', { files: dirty.map((tab) => tab.name).join(', ') }))) return;
    if (project && !await this.discardDrafts(project, dirty)) return;
    if (this.state.project !== project) return;
    this.tabs.closeAll();
  }

  private async discardDrafts(project: ProjectSource, tabs: Tab[]): Promise<boolean> {
    try {
      await Promise.all(tabs.map((tab) => this.drafts.clear(project.id, tab.path)));
      return true;
    } catch {
      this.showToast(t('tabs.draftStorageError'), 'error');
      return false;
    }
  }

  private tabText(tab: Tab): string | undefined {
    return this.editor.isShowing(tab) ? this.editor.getValue() : tab.state?.doc.toString();
  }

  private tabDraft(tab: Tab): WorkspaceDraft | undefined {
    const text = this.tabText(tab);
    return text === undefined ? undefined : { text, localRevision: tab.localRevision };
  }

  private markLocalConflict(project: ProjectSource, tab: Tab, disk: LocalFileSnapshot): void {
    const previous = this.localConflicts.get(tab);
    this.localConflicts.set(tab, disk);
    if (previous?.revision === disk.revision) return;
    this.renderTabs();
    this.showToast(t(disk.text === null ? 'tabs.diskRemoved' : 'tabs.diskChanged', { file: tab.name }), 'info', {
      label: t('tabs.compareDisk'), run: () => void this.reviewLocalConflict(project, tab),
    });
  }

  private async preserveLocalDraft(project: ProjectSource, tab: Tab): Promise<void> {
    const draft = tab.dirty ? this.tabDraft(tab) : undefined;
    if (!draft) return;
    try {
      await this.drafts.record(project.id, new Map([[tab.path, draft]]));
    } catch {
      this.showToast(t('tabs.draftStorageError'), 'error');
    }
  }

  private async refreshOpenLocalFiles(): Promise<void> {
    const project = this.state.project;
    if (!project?.readLocalFile) return;
    const read = project.readLocalFile;
    let updated = false;
    await Promise.all(this.tabs.tabs.map(async (tab) => {
      if (!tab.state || this.saveJobs.has(tab)) return;
      const { path, localRevision } = tab;
      const disk = await read(path).catch(() => undefined);
      if (!disk || this.state.project !== project || !this.tabs.tabs.includes(tab) || tab.path !== path
        || this.saveJobs.has(tab) || tab.localRevision !== localRevision) return;
      if (disk.revision === localRevision) {
        if (this.localConflicts.delete(tab)) this.renderTabs();
      } else if (tab.dirty || disk.text === null) {
        this.markLocalConflict(project, tab, disk);
        await this.preserveLocalDraft(project, tab);
      } else {
        this.acceptLocalSnapshot(tab, disk);
        updated = true;
      }
    }));
    if (updated && this.state.project === project) this.refreshLocalFileTools();
  }

  private acceptLocalSnapshot(tab: Tab, disk: LocalFileSnapshot): void {
    this.localConflicts.delete(tab);
    if (disk.text === null) {
      this.tabs.close(tab.path, true);
      return;
    }
    tab.localRevision = disk.revision;
    this.editor.replaceFromDisk(tab, disk.text);
    this.tabs.setDirty(tab.path, false);
    this.renderTabs();
  }

  private refreshLocalFileTools(): void {
    this.scheduleOutline();
    this.scheduleSyntaxCheck(0);
    this.scheduleAnalysis(0);
    this.scheduleProjectTypeCheck(0, true);
    this.applyEditorDiagnostics();
  }

  private async reviewLocalConflict(project: ProjectSource, tab: Tab): Promise<void> {
    if (!project.readLocalFile || this.state.project !== project || !this.tabs.tabs.includes(tab)) return;
    try {
      const path = tab.path;
      const disk = await project.readLocalFile(path);
      if (this.state.project !== project || !this.tabs.tabs.includes(tab) || tab.path !== path) return;
      this.markLocalConflict(project, tab, disk);
      await this.preserveLocalDraft(project, tab);
      this.showLocalConflict(project, tab, disk);
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : String(error), 'error');
    }
  }

  private showLocalConflict(project: ProjectSource, tab: Tab, disk: LocalFileSnapshot): void {
    const value = this.tabText(tab);
    if (value === undefined || !project.readLocalFile || this.state.project !== project || !this.tabs.tabs.includes(tab)) return;
    const path = tab.path;
    const title = t('tabs.diskConflictTitle', { file: tab.name });
    const dialog = h('dialog', { class: 'git-modal local-conflict', 'aria-label': title });
    const diffHost = h('div', { class: 'diff-body' });
    const diff = new DiffView(diffHost);
    const diskButton = h('button', { class: 'btn btn-ghost', type: 'button', text: t(disk.text === null ? 'tabs.keepRemoved' : 'tabs.useDisk') });
    const editorButton = h('button', { class: 'btn btn-primary', type: 'button', text: t(disk.text === null ? 'tabs.restoreFile' : 'tabs.useEditor') });
    diskButton.disabled = editorButton.disabled = true;
    const error = h('div', { class: 'form-error', role: 'alert', hidden: true });
    const read = project.readLocalFile;
    const inScope = () => dialog.open && this.state.project === project && this.tabs.tabs.includes(tab) && tab.path === path;
    const resolve = async (keepEditor: boolean) => {
      if (!inScope() || diskButton.disabled) return;
      diskButton.disabled = editorButton.disabled = true;
      error.hidden = true;
      try {
        if (keepEditor) {
          await this.saveTab(tab, false, disk.revision);
        } else {
          await this.saveJobs.get(tab);
          const latest = await read(path);
          if (!inScope()) return;
          if (disk.revision !== latest.revision) { this.showLocalConflict(project, tab, latest); return; }
          await this.drafts.clear(project.id, path);
          if (!inScope()) return;
          this.acceptLocalSnapshot(tab, latest);
          this.refreshLocalFileTools();
          if (latest.text === null) void this.refreshProject();
        }
        if (dialog.open) dialog.close();
      } catch (reason) {
        error.textContent = reason instanceof Error ? reason.message : String(reason);
        error.hidden = false;
        diskButton.disabled = editorButton.disabled = false;
      }
    };
    diskButton.onclick = () => void resolve(false);
    editorButton.onclick = () => void resolve(true);
    dialog.append(
      h('div', { class: 'git-modal-head' }, h('strong', { text: title }),
        this.iconButton('close', t('common.close'), () => dialog.close())),
      h('p', { class: 'git-modal-note', text: t(disk.text === null ? 'tabs.diskRemovedNote' : 'tabs.diskConflictNote') }),
      diffHost,
      error,
      h('div', { class: 'git-modal-actions' }, diskButton, editorButton),
    );
    dialog.addEventListener('close', () => {
      diff.destroy();
      dialog.remove();
      if (this.localConflictDialog === dialog) this.localConflictDialog = null;
    });
    this.localConflictDialog?.close();
    this.localConflictDialog = dialog;
    this.overlay.append(dialog);
    dialog.showModal();
    void diff.show(path, disk.text ?? '', value).then(() => {
      if (dialog.open) diskButton.disabled = editorButton.disabled = false;
      else diff.destroy();
    }).catch(() => {
      if (!dialog.open) return;
      error.textContent = t('tabs.diskDiffError');
      error.hidden = false;
      diskButton.disabled = editorButton.disabled = true;
    });
  }

  private saveTab(tab: Tab, silent: boolean, reviewedRevision?: string | null): Promise<void> {
    const project = this.state.project;
    if (!project?.writeFile || project.readOnly) return Promise.resolve();
    const previous = this.saveJobs.get(tab) ?? Promise.resolve();
    const task = previous.then(() => this.writeTab(project, tab, silent, reviewedRevision));
    this.saveJobs.set(tab, task);
    return task.finally(() => {
      if (this.saveJobs.get(tab) === task) this.saveJobs.delete(tab);
    });
  }

  private async writeTab(project: ProjectSource, tab: Tab, silent: boolean, reviewedRevision?: string | null): Promise<void> {
    if (this.state.project !== project || !this.tabs.tabs.includes(tab)) return;
    const path = tab.path;
    const value = this.tabText(tab);
    if (value === undefined) return;
    try {
      if (project.saveLocalFile) {
        const expected = reviewedRevision === undefined ? tab.localRevision : reviewedRevision;
        const result = await project.saveLocalFile(path, value, expected);
        if (this.state.project !== project || tab.path !== path || !this.tabs.tabs.includes(tab)) return;
        if (!result.saved) {
          this.markLocalConflict(project, tab, result.disk);
          await this.preserveLocalDraft(project, tab);
          if (!silent) this.showLocalConflict(project, tab, result.disk);
          return;
        }
        tab.localRevision = result.revision;
        if (this.localConflicts.delete(tab)) { this.renderTabs(); this.renderTree(); }
      } else {
        await project.writeFile?.(path, value);
      }
      if (this.state.project !== project || tab.path !== path || !this.tabs.tabs.includes(tab)) return;
      const saved = this.tabText(tab) === value;
      if (saved) {
        this.tabs.setDirty(path, false);
        await this.drafts.clear(project.id, path).catch(() => undefined);
      }
      void this.refreshGitStatus();
      if (!silent && saved) {
        this.setStatus(t('status.saved', { file: tab.name }), 'success');
        this.showToast(t('status.saved', { file: tab.name }), 'success');
      }
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : String(error), 'error');
      if (tab.dirty && this.state.project === project) {
        const draft = this.tabDraft(tab) ?? { text: value, localRevision: tab.localRevision };
        await this.drafts.record(project.id, new Map([[path, draft]])).catch(() => undefined);
      }
    }
  }

  private async preserveWork(): Promise<void> {
    const project = this.state.project;
    if (!project) return;
    await this.flushDirty();
    // Edits can arrive while file system writes or the draft transaction are pending.
    for (;;) {
      const dirty = this.tabs.tabs.filter((tab) => tab.dirty);
      if (!dirty.length) break;
      const snapshot = new Map<string, WorkspaceDraft>();
      for (const tab of dirty) {
        const draft = this.tabDraft(tab);
        if (!draft) throw new Error(t('tabs.draftStorageError'));
        snapshot.set(tab.path, draft);
      }
      try {
        await this.drafts.record(project.id, snapshot);
      } catch {
        throw new Error(t('tabs.draftStorageError'));
      }
      if (this.tabs.tabs.every((tab) => !tab.dirty || (snapshot.get(tab.path)?.text === this.tabText(tab)
        && snapshot.get(tab.path)?.localRevision === tab.localRevision))) {
        this.showToast(t('tabs.draftPreserved', { count: snapshot.size }), 'info');
        break;
      }
    }
    this.saveTabsNow();
  }

  private async applyAvailableUpdate(): Promise<void> {
    try {
      await this.preserveWork();
      this.pwa.applyUpdate();
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : String(error), 'error');
    }
  }

  private async saveActive(): Promise<void> {
    const tab = this.tabs.active;
    if (!tab) return;
    if (!this.state.project?.writeFile || this.state.project.readOnly) {
      this.showToast(t('common.readOnly'), 'info');
      return;
    }
    await this.saveTab(tab, false);
  }

  private scheduleSave(tab: Tab): void {
    const project = this.state.project;
    if (!project?.writeFile || project.readOnly) return;
    const existing = this.saveTimers.get(tab.path);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      this.saveTimers.delete(tab.path);
      if (this.state.project?.id !== project.id) return;
      const current = this.tabs.tabs.find((item) => item.path === tab.path);
      if (current?.dirty) void this.saveTab(current, true);
    }, 900);
    this.saveTimers.set(tab.path, timer);
  }

  private onEditorDirty(tab: Tab): void {
    this.tabs.setDirty(tab.path, true);
    this.scheduleSave(tab);
    const language = syntaxLanguageFor(tab.path);
    if (tab === this.tabs.active && language && this.capabilities.getStatus(syntaxCapabilityId(language)) === 'ready') {
      this.scheduleSyntaxCheck(350);
    }
    if (tab === this.tabs.active && (language === 'php' || language === 'python')
      && this.capabilities.getStatus(analysisCapabilityId(language)) === 'ready') {
      this.scheduleAnalysis(350);
    }
    if (this.capabilities.getStatus(PROJECT_TYPES_CAPABILITY) === 'ready' && isTypeScriptInput(tab.path)) {
      this.scheduleProjectTypeCheck(700);
    }
  }

  private onCursor(line: number, col: number, selection: number): void {
    this.state.cursor = { line, col };
    this.state.selection = selection;
    this.renderStatus();
  }

  private togglePinActive(): void {
    const tab = this.tabs.active;
    if (!tab) return;
    this.tabs.togglePin(tab.path);
    this.setStatus(tab.pinned ? t('tabs.pinned', { file: tab.name }) : t('tabs.unpinned', { file: tab.name }), 'info');
  }

  private cycleTab(direction: 1 | -1): void {
    if (this.tabs.tabs.length < 2) return;
    const index = this.tabs.tabs.findIndex((tab) => tab.path === this.tabs.activePath);
    const next = (index + direction + this.tabs.tabs.length) % this.tabs.tabs.length;
    this.tabs.activate(this.tabs.tabs[next].path);
  }

  private showTabsMenu(event: MouseEvent): void {
    event.preventDefault();
    const active = this.tabs.active;
    this.showContextMenu(event.clientX, event.clientY, [
      ...(active ? [
        { label: active.pinned ? t('tabs.unpin') : t('tabs.pin'), icon: 'pin', run: () => this.tabs.togglePin(active.path) },
        { label: t('tabs.close'), icon: 'close', hint: `${mod} W`, run: () => void this.closeTab(active.path) },
      ] : []),
      { label: t('tabs.closeOthers'), icon: 'file', run: () => active ? void this.closeOtherTabs(active.path) : undefined },
      { label: t('tabs.closeAll'), icon: 'trash', run: () => void this.closeAllTabs() },
    ]);
  }

  private showTabContext(event: MouseEvent, path: string): void {
    event.preventDefault();
    const tab = this.tabs.tabs.find((item) => item.path === path);
    if (!tab) return;
    this.showContextMenu(event.clientX, event.clientY, [
      { label: tab.pinned ? t('tabs.unpin') : t('tabs.pin'), icon: 'pin', run: () => this.tabs.togglePin(path) },
      { label: t('tabs.close'), icon: 'close', hint: `${mod} W`, run: () => void this.closeTab(path) },
      { label: t('tabs.closeOthers'), icon: 'file', run: () => void this.closeOtherTabs(path) },
      { label: t('tabs.copyPath'), icon: 'copy', run: () => void this.copyText(path) },
    ]);
  }

  private bindTabResize(): void {
    this.tabObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width > 0) this.tabs.setWidth(width);
    });
    this.tabObserver.observe(this.els.tabsStrip);
  }

  /* ── File tree ─────────────────────────────────────────────────── */

  private renderTree(): void {
    if (this.state.leftPanel !== 'files') return;
    this.renderFilesPanel(this.els.leftBody, this.els.leftActions);
  }

  private renderFilesPanel(body: HTMLElement, actions: HTMLElement): void {
    clear(actions);
    const project = this.state.project;
    if (project?.createFile && !project.readOnly) {
      actions.append(this.iconButton('plus', t('tree.newFile'), () => this.openFilePathDialog(project)));
    }
    actions.append(
      this.iconButton('chevron-up', t('tree.collapseAll'), () => {
        this.state.treeExpanded = new Set(['']);
        this.renderTree();
      }),
      this.iconButton('refresh', t('tree.refresh'), () => void this.refreshProject()),
    );
    clear(body);
    body.classList.add('panel-body-files');
    if (!project) {
      body.append(this.emptyState('folder', t('tree.noProjectTitle'), t('tree.noProjectText')));
      return;
    }
    const filter = h('input', { class: 'tree-filter', placeholder: t('tree.filter'), value: this.state.searchQuery });
    const treeHost = h('div', { class: 'tree', role: 'tree', 'aria-label': t('tree.aria') });
    const head = h('div', { class: 'tree-head' },
      h('span', { class: 'tree-root-name', text: project.name }),
      h('span', { class: 'tree-count', text: `${project.files.length}` }),
    );
    body.append(head, h('label', { class: 'tree-filter-wrap' }, h('span', { html: icon('search', 13) }), filter), treeHost);
    filter.addEventListener('input', () => {
      this.state.searchQuery = filter.value;
      this.drawTree(treeHost, project.tree, filter.value);
    });
    this.drawTree(treeHost, project.tree, filter.value);
    const active = treeHost.querySelector<HTMLElement>('.tree-row.active');
    active?.scrollIntoView({ block: 'nearest' });
  }

  private drawTree(host: HTMLElement, root: FileNode, query: string): void {
    clear(host);
    const q = query.trim().toLowerCase();
    const matches = (node: FileNode): boolean => {
      if (!q) return true;
      if (node.path.toLowerCase().includes(q)) return true;
      return node.children?.some(matches) ?? false;
    };
    const rows = document.createDocumentFragment();
    const walk = (node: FileNode, depth: number) => {
      for (const child of node.children ?? []) {
        if (!matches(child)) continue;
        const expanded = this.state.treeExpanded.has(child.path) || Boolean(q);
        const active = child.path === this.state.activePath;
        if (child.kind === 'dir') {
          rows.append(h('div', {
            class: `tree-row dir${active ? ' active' : ''}`,
            style: `--depth:${depth}`,
            dataset: { path: child.path, kind: 'dir' },
            role: 'treeitem',
            'aria-expanded': String(expanded),
            onclick: () => {
              if (this.state.treeExpanded.has(child.path)) this.state.treeExpanded.delete(child.path);
              else this.state.treeExpanded.add(child.path);
              this.renderTree();
            },
            oncontextmenu: (event: MouseEvent) => this.showTreeContext(event, child.path, true),
          },
            h('span', { class: 'tree-chevron', html: icon(expanded ? 'chevron-down' : 'chevron-right', 13) }),
            h('span', { class: 'tree-folder', html: icon(expanded ? 'folder-open' : 'folder', 16) }),
            h('span', { class: 'tree-name', text: child.name }),
          ));
          if (expanded) walk(child, depth + 1);
        } else {
          const badge = iconBadge(child.path);
          rows.append(h('div', {
            class: `tree-row file${active ? ' active' : ''}`,
            style: `--depth:${depth}`,
            dataset: { path: child.path, kind: 'file' },
            role: 'treeitem',
            title: child.path,
            onclick: () => void this.openFile(child.path, true),
            ondblclick: () => void this.openFile(child.path, false),
            oncontextmenu: (event: MouseEvent) => this.showTreeContext(event, child.path),
          },
            h('span', { class: 'tree-chevron spacer' }),
            h('span', { class: 'tree-badge', style: `--badge:${badge.color}`, text: badge.label }),
            h('span', { class: 'tree-name', text: child.name }),
          ));
        }
      }
    };
    walk(root, 0);
    if (!rows.hasChildNodes()) {
      host.append(h('div', { class: 'tree-empty', text: q ? t('common.noMatches') : t('tree.empty') }));
      return;
    }
    host.append(rows);
  }

  private showTreeContext(event: MouseEvent, path: string, folder = false): void {
    event.preventDefault();
    const project = this.state.project;
    if (!project) return;
    const actions: MenuAction[] = folder ? [] : [
      { label: t('tree.open'), icon: 'file', run: () => void this.openFile(path, false) },
      { label: t('tree.openPreview'), icon: 'file-code', run: () => void this.openFile(path, true) },
    ];
    if (folder && project.createFile && !project.readOnly) {
      actions.push({ label: t('tree.newFile'), icon: 'plus', run: () => this.openFilePathDialog(project, `${path}/`) });
    }
    if (!folder && project.renameFile && !project.readOnly) {
      actions.push({ label: t('tree.renameFile'), icon: 'file-code', run: () => this.openFilePathDialog(project, path, path) });
    }
    actions.push({ label: t('tree.copyPath'), icon: 'copy', run: () => void this.copyText(path) });
    this.showContextMenu(event.clientX, event.clientY, actions);
  }

  private openFilePathDialog(project: ProjectSource, initialPath = '', previousPath?: string): void {
    const title = t(previousPath ? 'tree.renameFile' : 'tree.newFile');
    this.openGitModal(title, (body) => {
      const input = h('input', { class: 'field-input', value: initialPath, autocomplete: 'off', required: true });
      const error = h('div', { class: 'form-error', role: 'alert', hidden: true });
      const submit = h('button', { class: 'btn btn-primary', type: 'submit', text: title });
      const form = h('form', { class: 'git-form' },
        h('label', { class: 'field' }, h('span', { text: t('tree.filePath') }), input),
        error,
        h('div', { class: 'git-modal-actions' }, submit),
      );
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (submit.disabled || this.state.project !== project) return;
        const dialog = this.gitDialog;
        const path = input.value.trim();
        if (path === previousPath) { this.closeGitDialog(); return; }
        submit.disabled = true;
        error.hidden = true;
        try {
          if (this.tabs.tabs.some((tab) => tab.path === path) || project.files.includes(path)) {
            throw new Error(t('tree.fileExists', { path }));
          }
          if (previousPath) {
            const tab = this.tabs.tabs.find((item) => item.path === previousPath);
            if (tab?.dirty) await this.flushDirty();
            if (this.state.project !== project || this.gitDialog !== dialog) return;
            if (tab?.dirty) throw new Error(t('tree.renameDirty', { file: tab.name }));
            await project.renameFile?.(previousPath, path);
          } else {
            await project.createFile?.(path, '');
          }
          if (this.state.project !== project) return;
          if (this.gitDialog === dialog) this.closeGitDialog();
          this.state.searchQuery = '';
          this.expandTo(path);
          if (previousPath) this.tabs.rename(previousPath, path, extname(path) === extname(previousPath));
          else await this.openFile(path, false);
          this.renderTree();
          this.scheduleProjectTypeCheck(0, true);
          await this.refreshGitStatus();
        } catch (reason) {
          error.textContent = reason instanceof Error ? reason.message : String(reason);
          error.hidden = false;
          submit.disabled = false;
        }
      });
      body.append(form);
      queueMicrotask(() => {
        input.focus();
        if (previousPath) input.setSelectionRange(initialPath.lastIndexOf('/') + 1, initialPath.length);
      });
    });
  }

  private async refreshProject(): Promise<void> {
    const project = this.state.project;
    if (!project) return;
    if (project.kind === 'github' && project.owner && project.repo) {
      this.showToast(t('tree.refreshingGithub'), 'info');
      try {
        await this.projects.openRecent(project);
      } catch (error) {
        this.showToast(error instanceof Error ? error.message : String(error), 'error');
      }
      return;
    }
    try {
      await project.refresh?.();
      if (this.state.project !== project) return;
      await this.refreshOpenLocalFiles();
      if (this.state.project !== project) return;
      this.renderTree();
      this.scheduleProjectTypeCheck(0, true);
      this.showToast(t('tree.refreshed'), 'success');
      await this.refreshGitStatus();
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : String(error), 'error');
    }
  }

  private iconButton(iconName: string, title: string, run: () => void): HTMLButtonElement {
    return h('button', { class: 'icon-btn', title, 'aria-label': title, onclick: run }, h('span', { html: icon(iconName, 14) }));
  }

  /* ── Breadcrumbs, welcome, status ──────────────────────────────── */

  private renderBreadcrumbs(): void {
    const active = this.tabs.active;
    const project = this.state.project;
    clear(this.els.breadcrumbs);
    if (!active || !project) {
      this.els.breadcrumbs.classList.add('empty');
      return;
    }
    this.els.breadcrumbs.classList.remove('empty');
    const parts = active.path.split('/');
    parts.forEach((part, index) => {
      if (index > 0) this.els.breadcrumbs.append(h('span', { class: 'crumb-sep', html: icon('chevron-right', 11) }));
      const isLast = index === parts.length - 1;
      const badge = isLast ? iconBadge(active.path) : null;
      this.els.breadcrumbs.append(h('span', {
        class: `crumb${isLast ? ' current' : ''}`,
        title: parts.slice(0, index + 1).join('/'),
        onclick: () => {
          if (!isLast) {
            this.state.treeExpanded.add(parts.slice(0, index + 1).join('/'));
            this.openPanel('files');
            this.renderTree();
          }
        },
      },
        badge ? h('span', { class: 'crumb-badge', style: `--badge:${badge.color}`, text: badge.label }) : null,
        h('span', { text: part }),
      ));
    });
    if (project.readOnly) {
      this.els.breadcrumbs.append(h('span', { class: 'readonly-chip', html: `${icon('lock', 11)}<span>read-only</span>` }));
    }
  }

  private renderWelcome(): void {
    const hasTabs = Boolean(this.tabs.tabs.length);
    this.els.editorWrap.classList.toggle('has-tab', hasTabs);
    if (hasTabs) return;
    clear(this.els.welcome);
    const project = this.state.project;
    const unavailable = this.unavailableProject;
    const cards = [
      { icon: 'github', title: t('welcome.github'), note: t('welcome.githubNote'), run: () => this.openProjectMenu('github') },
      { icon: 'folder-open', title: t('welcome.folder'), note: t('welcome.folderNote'), run: () => void this.openLocalProject() },
      { icon: 'play', title: t('welcome.demo'), note: t('welcome.demoNote'), run: () => void this.openDemoProject() },
    ];
    this.els.welcome.append(
      h('div', { class: 'welcome-inner' },
        h('div', { class: 'welcome-mark', html: brandMark(58) }),
        h('div', { class: 'welcome-kicker', text: t('app.kicker') }),
        h('h1', { class: 'welcome-title', text: project ? t('welcome.readyTitle') : t('welcome.emptyTitle') }),
        h('p', { class: 'welcome-sub', text: project
          ? t('welcome.readyText', { project: project.name })
          : unavailable ? t('welcome.reopenText', { project: unavailable.name }) : t('welcome.emptyText') }),
        unavailable ? h('button', {
          class: 'btn btn-primary welcome-reopen',
          onclick: () => void this.openProjectFromMenu(unavailable),
        }, t('welcome.reopen')) : null,
        h('div', { class: 'welcome-cards' }, ...cards.map((card) => h('button', {
          class: 'welcome-card', onclick: card.run,
        }, h('span', { class: 'welcome-card-icon', html: icon(card.icon, 20) }), h('span', { class: 'welcome-card-copy' }, h('strong', { text: card.title }), h('small', { text: card.note })), h('span', { class: 'welcome-card-arrow', html: icon('chevron-right', 14) })))),
        h('div', { class: 'welcome-hints' },
          h('span', { html: `${icon('command', 13)} <b>${mod} K</b> ${t('welcome.hintPalette')}` }),
          h('span', { html: `${icon('search', 13)} <b>${mod} P</b> ${t('welcome.hintFiles')}` }),
          h('span', { html: `${icon('zap', 13)} <b>Alt 4</b> ${t('welcome.hintCapabilities')}` }),
          h('span', { html: `${icon('terminal', 13)} <b>Alt 5</b> ${t('welcome.hintConsole')}` }),
        ),
      ),
    );
  }

  private renderStatus(): void {
    const project = this.state.project;
    const dirty = this.tabs.tabs.filter((tab) => tab.dirty).length;
    clear(this.els.statusLeft);
    clear(this.els.statusCenter);
    clear(this.els.statusRight);

    if (project) {
      this.els.statusLeft.append(
        h('span', { class: 'status-item status-project', title: project.name, text: project.name }),
        h('span', { class: 'status-item', html: `${icon('git-branch', 12)}<span>${escapeHtml(project.branch || t('common.local'))}</span>` }),
        project.readOnly
          ? h('span', { class: 'status-item readonly', html: `${icon('lock', 11)}<span>${t('common.readOnly')}</span>` })
          : h('span', { class: 'status-item', html: `${icon(dirty ? 'file-code' : 'check', 11)}<span>${dirty ? t('status.unsaved', { count: dirty }) : t('status.savedAll')}</span>` }),
      );
    } else {
      this.els.statusLeft.append(h('span', { class: 'status-item', text: t('status.noProject') }));
    }

    this.els.statusCenter.append(
      h('span', { class: `status-dot ${this.state.statusKind}` }),
      h('span', { text: this.state.status }),
      h('span', { class: 'status-sep' }),
      h('button', {
        class: 'status-cap', title: t('titlebar.capabilities'),
        onclick: () => this.openPanel('capabilities'),
      }, h('span', { html: icon('zap', 11) }), h('span', { text: this.state.pythonReady ? t('cap.console.ready') : t('status.cap.core') })),
    );

    this.els.statusRight.append(
      h('span', { class: 'status-item', text: t('status.lnCol', { line: this.state.cursor.line, col: this.state.cursor.col }) }),
      h('span', { class: 'status-item', text: t('status.spaces', { count: this.state.indent }) }),
      h('span', { class: 'status-item', text: 'UTF-8' }),
      h('span', { class: 'status-item', text: this.state.language }),
      h('span', { class: `status-online ${this.state.online ? 'online' : 'offline'}`, title: this.state.online ? t('common.online') : t('common.offline'), html: this.state.online ? `<i></i><span>${t('common.online')}</span>` : `${icon('wifi-off', 11)}<span>${t('common.offline')}</span>` }),
    );
  }

  private setStatus(text: string, kind: 'info' | 'success' | 'error' = 'info'): void {
    this.state.status = text;
    this.state.statusKind = kind;
    this.renderStatus();
    if (this.statusTimer) window.clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => {
      this.state.status = t('status.ready');
      this.state.statusKind = 'info';
      this.renderStatus();
    }, 4200);
  }

  /* ── Outline ───────────────────────────────────────────────────── */

  private scheduleOutline(): void {
    if (this.outlineTimer) window.clearTimeout(this.outlineTimer);
    this.outlineTimer = window.setTimeout(() => {
      this.updateOutline();
      if (this.state.rightPanel === 'outline') this.renderOutline();
    }, 280);
  }

  private updateOutline(): void {
    this.outlineItems = [];
    const tab = this.tabs.active;
    if (!tab) return;
    const text = this.editor.isShowing(tab) ? this.editor.getValue() : tab.state?.doc.toString() ?? '';
    if (!text) return;
    const path = tab.path.toLowerCase();
    const items: OutlineItem[] = [];
    if (path.endsWith('.md')) {
      text.split('\n').forEach((line, index) => {
        const match = /^(#{1,6})\s+(.+)$/.exec(line);
        if (match) items.push({ label: match[2].trim(), kind: 'heading', line: index + 1, level: match[1].length });
      });
    } else if (/\.(ts|tsx|js|jsx)$/.test(path)) {
      const patterns: [RegExp, string, number][] = [
        [/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm, 'function', 1],
        [/^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/gm, 'class', 1],
        [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|function)/gm, 'function', 1],
        [/^\s{2,}([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*{/gm, 'method', 1],
      ];
      for (const [regex, kind, group] of patterns) {
        let match: RegExpExecArray | null;
        while ((match = regex.exec(text)) !== null) {
          const line = text.slice(0, match.index).split('\n').length;
          items.push({ label: match[group], kind, line, level: kind === 'method' ? 2 : 1 });
        }
      }
    } else if (path.endsWith('.py')) {
      text.split('\n').forEach((line, index) => {
        const match = /^(\s*)(?:async\s+)?(def|class)\s+(\w+)/.exec(line);
        if (match) items.push({ label: match[3], kind: match[2] === 'class' ? 'class' : 'function', line: index + 1, level: match[1].length ? 2 : 1 });
      });
    } else if (path.endsWith('.php')) {
      text.split('\n').forEach((line, index) => {
        const match = /function\s+(\w+)|class\s+(\w+)/.exec(line);
        if (match) items.push({ label: match[1] || match[2], kind: match[1] ? 'function' : 'class', line: index + 1, level: 1 });
      });
    } else if (path.endsWith('.ipynb')) {
      try {
        const data = JSON.parse(text) as { cells?: { cell_type?: string; source?: string[] }[] };
        let line = 1;
        (data.cells ?? []).forEach((cell, index) => {
          const source = Array.isArray(cell.source) ? cell.source.join('') : '';
          items.push({ label: `${cell.cell_type === 'code' ? t('outline.codeCell') : t('outline.markdownCell')} ${index + 1}: ${source.split('\n')[0].slice(0, 48)}`, kind: 'cell', line, level: 1 });
          line += source.split('\n').length + 4;
        });
      } catch { /* ignore */ }
    }
    this.outlineItems = items
      .filter((item) => item.label)
      .sort((a, b) => a.line - b.line)
      .slice(0, 200);
  }

  private renderOutline(): void {
    const body = this.els.rightBody;
    clear(this.els.rightActions);
    this.els.rightActions.append(this.iconButton('refresh', t('outline.refresh'), () => { this.updateOutline(); this.renderOutline(); }));
    clear(body);
    if (!this.tabs.active) {
      body.append(this.emptyState('outline', t('outline.noFileTitle'), t('outline.noFileText')));
      return;
    }
    if (!this.outlineItems.length) {
      body.append(this.emptyState('outline', t('outline.emptyTitle'), t('outline.emptyText')));
      return;
    }
    const list = h('div', { class: 'outline-list' });
    for (const item of this.outlineItems) {
      list.append(h('button', {
        class: 'outline-item', style: `--level:${item.level - 1}`,
        onclick: () => this.editor.goToLine(item.line),
      },
        h('span', { class: 'outline-icon', html: icon(item.kind === 'class' ? 'code' : item.kind === 'cell' ? 'file-code' : item.kind === 'heading' ? 'outline' : 'code', 13) }),
        h('span', { class: 'outline-label', text: item.label }),
        h('span', { class: 'outline-line', text: String(item.line) }),
      ));
    }
    body.append(h('div', { class: 'outline-head' }, h('span', { text: basename(this.tabs.active?.path ?? '') }), h('span', { class: 'outline-count', text: String(this.outlineItems.length) })), list);
  }

  /* ── Left panels ───────────────────────────────────────────────── */

  private renderLeftBody(panel: PanelId, body: HTMLElement, actions: HTMLElement): void {
    if (panel === 'files') { this.renderFilesPanel(body, actions); return; }
    if (panel === 'search') { this.renderSearchPanel(body); return; }
    this.renderGitPanel();
  }

  private renderSearchPanel(body: HTMLElement): void {
    this.stopProjectSearch();
    clear(body);
    const project = this.state.project;
    if (!project) {
      body.append(this.emptyState('search', t('search.noProjectTitle'), t('search.noProjectText')));
      return;
    }
    const modes: SearchMode[] = ['names', 'contents'];
    if (project.kind === 'local') modes.push('agent');
    body.append(h('div', { class: 'search-modes' }, ...modes.map((mode) => h('button', {
      type: 'button', class: 'btn btn-ghost small', 'aria-pressed': String(this.searchMode === mode),
      onclick: () => {
        if (this.searchMode === mode) return;
        this.searchMode = mode;
        if (mode !== 'names') this.searchText = this.searchText.slice(0, MAX_CONTENT_QUERY_LENGTH);
        this.renderSearchPanel(body);
      },
    }, t(`search.${mode}`)))));
    if (this.searchMode === 'agent' && !this.localAgent) {
      body.append(h('div', { class: 'panel-note', text: t('search.contentsNeedAgent') }),
        h('div', { class: 'search-modes' },
          h('button', { class: 'btn btn-primary small', onclick: () => this.openAgentDialog() }, t('agent.connect')),
        ));
      return;
    }

    if (this.searchMode === 'agent') body.append(h('div', { class: 'panel-note', text: t('search.agentScope') }));
    if (this.searchMode === 'contents' && project.kind === 'github') {
      body.append(h('div', { class: 'panel-note', text: t('search.githubScope') }));
    }

    const input = h('input', {
      class: 'tree-filter', value: this.searchText, autofocus: true,
      placeholder: t(this.searchMode === 'names' ? 'search.placeholder' : 'search.contentsPrompt'),
      maxlength: this.searchMode === 'names' ? undefined : MAX_CONTENT_QUERY_LENGTH,
    });
    const results = h('div', { class: 'search-results' });
    body.append(
      h('label', { class: 'tree-filter-wrap' }, h('span', { html: icon('search', 13) }), input),
      results,
    );
    const draw = (query: string) => {
      clear(results);
      if (this.searchMode !== 'names') {
        this.queueProjectSearch(project, query, results);
        return;
      }
      const q = query.trim().toLowerCase();
      if (!q) {
        results.append(h('div', { class: 'search-hint', text: t('search.hint', { count: project.files.length }) }));
        return;
      }
      const matches = project.files.filter((path) => path.toLowerCase().includes(q)).slice(0, 120);
      if (!matches.length) {
        results.append(h('div', { class: 'search-hint', text: t('search.noMatches') }));
        return;
      }
      for (const path of matches) {
        const badge = iconBadge(path);
        results.append(h('button', {
          class: 'search-result', title: path,
          onclick: () => void this.openFile(path, true),
          ondblclick: () => void this.openFile(path, false),
        },
          h('span', { class: 'tree-badge', style: `--badge:${badge.color}`, text: badge.label }),
          h('span', { class: 'search-result-copy' }, h('span', { class: 'search-result-name', text: basename(path) }), h('span', { class: 'search-result-path', text: dirname(path) || '/' })),
        ));
      }
    };
    input.addEventListener('input', () => {
      this.searchText = input.value;
      draw(this.searchText);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing && this.searchMode !== 'names') draw(this.searchText);
    });
    draw(this.searchText);
    setTimeout(() => input.focus(), 40);
  }

  private stopProjectSearch(): void {
    this.searchRun?.abort();
    this.searchRun = null;
  }

  private queueProjectSearch(project: ProjectSource, query: string, host: HTMLElement): void {
    this.stopProjectSearch();
    if (!query.trim()) return;
    const controller = new AbortController();
    this.searchRun = controller;
    const agent = this.searchMode === 'agent' ? this.localAgent?.client : undefined;
    host.append(h('div', { class: 'search-progress' },
      h('span', { class: 'search-hint', role: 'status', text: t('search.contentsPending') }),
      h('button', { type: 'button', class: 'btn btn-ghost small', text: t('search.contentsCancel'), onclick: () => {
        this.stopProjectSearch();
        clear(host);
        host.append(h('div', { class: 'search-hint', role: 'status', text: t('search.contentsCanceled') }));
      } }),
    ));
    const timer = window.setTimeout(() => void this.renderProjectSearch(project, agent, query, host, controller), 250);
    controller.signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
  }

  private async renderProjectSearch(
    project: ProjectSource,
    agent: LocalAgentClient | undefined,
    query: string,
    host: HTMLElement,
    controller: AbortController,
  ): Promise<void> {
    const { signal } = controller;
    try {
      let result: AgentSearchResult | ProjectSearchResult;
      if (agent) result = await agent.search(query, signal);
      else {
        signal.throwIfAborted();
        const liveText = new Map<string, string>();
        for (const tab of this.tabs.tabs) {
          const text = tab.dirty ? this.tabText(tab) : undefined;
          if (text !== undefined) liveText.set(tab.path, text);
        }
        result = await searchProject(project, query, liveText, signal);
      }
      if (signal.aborted || !host.isConnected) return;
      clear(host);
      if (!result.matches.length) {
        const noAvailableFiles = 'available' in result && project.kind === 'github' && !result.available;
        host.append(h('div', { class: 'search-hint', text: t(noAvailableFiles ? 'search.githubEmpty' : 'search.noMatches') }));
      }
      for (const match of result.matches) {
        host.append(h('button', {
          class: 'search-result search-text-result', title: `${match.path}:${match.line}:${match.column}`,
          onclick: () => void this.goToProjectProblem(match.path, match.line, match.column),
        }, h('span', { class: 'search-result-copy' },
          h('span', { class: 'search-result-name', text: `${match.path}:${match.line}` }),
          h('span', { class: 'search-result-path', text: match.text }),
        )));
      }
      if (result.truncated) host.append(h('div', { class: 'search-hint', text: t('search.contentsTruncated') }));
      if ('available' in result) {
        if (result.limited) host.append(h('div', { class: 'search-hint', text: t('search.contentsLimited', {
          scanned: result.searched + result.skipped, total: result.available,
        }) }));
        if (result.skipped) host.append(h('div', { class: 'search-hint', text: t('search.contentsSkipped', { count: result.skipped }) }));
      }
    } catch (error) {
      if (signal.aborted || !host.isConnected) return;
      clear(host);
      host.append(h('div', { class: 'search-hint', role: 'status', text: error instanceof Error ? error.message : String(error) }));
    } finally {
      if (this.searchRun === controller) this.searchRun = null;
    }
  }

  /* ── Git panel ────────────────────────────────────────────────── */

  private updateGitBadge(): void {
    const button = this.els.leftRail.querySelector<HTMLButtonElement>('[data-panel="git"]');
    if (!button) return;
    let badge = button.querySelector<HTMLElement>('.rail-badge');
    const count = this.git?.loaded
      ? this.git.dirtyCount + this.git.pending.length
      : 0;
    if (!count) {
      badge?.remove();
      return;
    }
    if (!badge) {
      badge = h('span', { class: 'rail-badge' });
      button.append(badge);
    }
    badge.textContent = count > 99 ? '99+' : String(count);
  }

  private async loadGit(): Promise<void> {
    const project = this.state.project;
    if (!project || this.gitLoading) return;
    if (this.git?.project.id === project.id && this.git.loaded) return;
    this.gitLoading = true;
    this.gitError = '';
    const controller = new GitController(project, this.githubToken, (message) => this.setStatus(message, 'info'));
    this.git = controller;
    if (this.state.leftPanel === 'git') this.renderGitPanel();
    try {
      await controller.load();
      this.gitError = '';
    } catch (error) {
      this.gitError = controller.errorMessage(error);
    } finally {
      this.gitLoading = false;
      this.updateGitBadge();
      if (this.state.leftPanel === 'git') this.renderGitPanel();
    }
  }

  private ensureGit(): void {
    const project = this.state.project;
    if (!project) return;
    if (!this.git || this.git.project.id !== project.id || !this.git.loaded) {
      if (!this.gitLoading) void this.loadGit();
    }
  }

  private async refreshGitStatus(): Promise<void> {
    if (!this.git || this.gitLoading || !this.git.loaded || !this.git.hasRemote) return;
    try {
      await this.git.refreshStatus();
      this.updateGitBadge();
      if (this.state.leftPanel === 'git') this.renderGitPanel();
    } catch { /* keep the last good status */ }
  }

  private renderGitPanel(): void {
    if (this.state.leftPanel !== 'git') return;
    this.updateGitBadge();
    const body = this.els.leftBody;
    clear(body);
    body.className = 'panel-body git-panel';
    const project = this.state.project;
    if (!project) {
      body.append(this.emptyState('git-branch', t('git.noProjectTitle'), t('git.noProjectText')));
      return;
    }
    if (!this.git || this.git.project.id !== project.id) {
      if (!this.gitLoading && !this.gitError) void this.loadGit();
    }
    if (this.gitLoading && !this.git?.loaded) {
      body.append(h('div', { class: 'git-loading' }, h('span', { class: 'spinner', html: icon('refresh', 16) }), h('span', { text: t('git.loading') })));
      return;
    }
    if (!this.git || !this.git.loaded) {
      body.append(
        h('div', { class: 'git-loading error' }, h('span', { text: this.gitError || t('git.loadError') })),
        h('button', { class: 'btn btn-ghost small', onclick: () => { this.git = null; this.gitError = ''; void this.loadGit(); } }, t('common.retry')),
      );
      return;
    }
    body.append(this.renderGitHeader());
    if (!this.git.remote) {
      body.append(
        h('div', { class: 'git-empty' },
          h('div', { class: 'git-empty-icon', html: icon('github', 26) }),
          h('strong', { text: t('git.remoteNone') }),
          h('p', { text: t('git.noRemoteText') }),
          h('div', { class: 'git-empty-actions' },
            h('button', { class: 'btn btn-primary small', onclick: () => this.openPublishDialog() }, icon('cloud', 13), t('git.publish')),
            h('button', { class: 'btn btn-ghost small', onclick: () => this.openRemoteDialog() }, t('git.connectAction')),
            h('button', { class: 'btn btn-ghost small', onclick: (event: MouseEvent) => this.showGitignoreMenu(event) }, icon('file', 13), t('git.createGitignore')),
          ),
        ),
      );
      return;
    }
    body.append(this.renderGitToolbar());
    const scroll = h('div', { class: 'git-scroll' });
    if (this.git.pushBlocked) {
      scroll.append(h('div', { class: 'form-error git-error' },
        h('div', { text: t('git.error.conflict') }),
        h('button', { class: 'btn btn-ghost small', disabled: Boolean(this.gitBusy), onclick: () => this.openGitComparison() }, t('git.fetchCompare')),
      ));
    }
    if (this.gitError && (!this.git.pushBlocked || this.gitError !== t('git.error.conflict'))) {
      scroll.append(h('div', { class: 'form-error git-error' }, this.gitError));
    }
    if (this.gitView === 'history') this.renderGitHistory(scroll);
    else this.renderGitChanges(scroll);
    body.append(scroll, this.renderGitComposer());
  }

  private renderGitHeader(): HTMLElement {
    const git = this.git!;
    const remote = git.remote;
    const label = remote ? `${remote.owner}/${remote.repo}` : t('git.remoteNone');
    const meta = remote
      ? `${git.branch}${git.ahead ? ` · ↑${git.ahead}` : ''}`
      : t('git.accountDisconnected');
    const repo = h('button', {
      class: 'gp-repo', title: remote ? t('git.remoteTitle') : t('git.publish'),
      onclick: () => remote ? this.openRemoteDialog() : this.openPublishDialog(),
    },
      h('span', { class: 'gp-repo-icon', html: icon('github', 15) }),
      h('span', { class: 'gp-repo-copy' },
        h('strong', { text: label }),
        h('small', { text: meta }),
      ),
      h('span', { class: 'gp-repo-chevron', html: icon('chevron-down', 13) }),
    );
    const user = this.githubUser;
    const account = h('button', {
      class: `gp-account${this.githubToken ? ' connected' : ''}`,
      title: user ? t('git.accountSignedIn', { login: user.login }) : t('git.accountTitle'),
      onclick: () => this.openAccountDialog(),
    },
      user?.avatar_url
        ? h('img', { class: 'gp-avatar', src: user.avatar_url, alt: user.login, referrerpolicy: 'no-referrer' })
        : h('span', { class: 'gp-avatar fallback', text: (user?.login || 'G').slice(0, 1).toUpperCase() }),
      h('span', { class: 'gp-account-dot' }),
    );
    return h('div', { class: 'gp-head' }, repo, account);
  }

  private renderGitToolbar(): HTMLElement {
    const git = this.git!;
    const unstaged = git.unstagedFiles.length;
    const stageAll = h('button', {
      class: 'gp-tool strong', title: t('git.stageAll'), disabled: !unstaged || Boolean(this.gitBusy),
      onclick: () => void this.stageAllGit(),
    }, h('span', { html: icon('plus', 13) }), h('span', { text: t('git.stageAll') }), h('span', { class: 'gp-count', text: String(unstaged) }));
    const ignore = h('button', { class: 'gp-tool icon-only', title: t('git.createGitignore'), onclick: (event: MouseEvent) => this.showGitignoreMenu(event) }, h('span', { html: icon('file', 14) }));
    const refresh = h('button', { class: 'gp-tool icon-only', title: t('git.refresh'), onclick: () => void this.refreshGit() }, h('span', { html: icon('refresh', 14) }));
    const branches = git.canSwitchBranches
      ? h('button', { class: 'gp-tool icon-only', title: t('git.branches'), 'aria-label': t('git.branches'), disabled: Boolean(this.gitBusy), onclick: () => this.openGitBranches() }, h('span', { html: icon('git-branch', 14) }))
      : null;
    const changes = h('button', { class: `gp-view${this.gitView === 'changes' ? ' active' : ''}`, text: t('git.changes'), onclick: () => { this.gitView = 'changes'; this.renderGitPanel(); } });
    const history = h('button', { class: `gp-view${this.gitView === 'history' ? ' active' : ''}`, text: t('git.history'), onclick: () => { this.gitView = 'history'; this.renderGitPanel(); void this.loadGitHistory(); } });
    const more = h('button', { class: 'gp-tool icon-only', title: t('tabs.actions'), onclick: (event: MouseEvent) => this.showGitMoreMenu(event) }, h('span', { html: icon('more', 14) }));
    return h('div', { class: 'gp-toolbar' },
      h('div', { class: 'gp-toolbar-main' }, stageAll, ignore, refresh, branches),
      h('div', { class: 'gp-toolbar-side' }, h('div', { class: 'gp-view-switch' }, changes, history), more),
    );
  }

  private renderGitChanges(host: HTMLElement): void {
    const git = this.git!;
    const staged = git.stagedFiles;
    const changed = git.unstagedFiles;
    const ignored = git.files.filter((file) => file.status === 'ignored');
    if (git.legacyStagedPaths.length) {
      host.append(h('div', { class: 'panel-note' }, t('git.legacyStage', { count: git.legacyStagedPaths.length }), ' ',
        h('button', { class: 'gp-link', text: t('git.clearLegacyStage'), onclick: () => { git.dismissLegacyStage(); this.renderGitPanel(); } }),
      ));
    }
    if (git.pending.length) {
      host.append(h('div', { class: 'gp-ahead' },
        h('span', { class: 'gp-ahead-icon', html: icon('cloud', 14) }),
        h('span', { text: `${git.pending.length} ${t('git.ahead')}` }),
        h('span', { class: 'gp-ahead-note', text: t('git.pendingPush') }),
      ));
    }
    if (staged.length) {
      host.append(this.renderGitSection(t('git.staged'), staged, 'staged'));
    }
    if (changed.length) {
      host.append(this.renderGitSection(t('git.unstaged'), changed, 'changes'));
    }
    if (ignored.length) {
      host.append(this.renderGitSection(t('git.ignored'), ignored, 'ignored'));
    }
    if (!staged.length && !changed.length && !ignored.length) {
      host.append(h('div', { class: 'git-clean-card' },
        h('span', { class: 'git-clean-icon', html: icon('check', 18) }),
        h('strong', { text: t('git.cleanTitle') }),
        h('span', { text: t('git.cleanText') }),
      ));
    }
  }

  private renderGitSection(title: string, files: GitFile[], kind: 'staged' | 'changes' | 'ignored'): HTMLElement {
    const section = h('section', { class: `gp-section gp-section-${kind}` });
    const head = h('div', { class: 'gp-section-head' },
      h('span', { class: 'gp-section-title', text: title }),
      h('span', { class: 'gp-count', text: String(files.length) }),
    );
    if (kind === 'staged') {
      head.append(h('button', { class: 'gp-link', text: t('git.unstageAll'), disabled: Boolean(this.gitBusy), onclick: () => void this.unstageAllGit() }));
    }
    section.append(head);
    const tree = buildTree(files.map((file) => file.path));
    const byPath = new Map(files.map((file) => [file.path, file]));
    const list = h('div', { class: 'gp-tree' });
    this.renderGitNodes(list, tree.children ?? [], byPath, kind);
    section.append(list);
    return section;
  }

  private renderGitNodes(host: HTMLElement, nodes: FileNode[], files: Map<string, GitFile>, kind: 'staged' | 'changes' | 'ignored', depth = 0): void {
    for (const node of nodes) {
      if (node.kind === 'dir') {
        const count = this.countGitFiles(node, files);
        if (!count) continue;
        const collapsed = this.gitCollapsed.has(node.path);
        const row = h('div', {
          class: 'gp-dir', style: `--depth:${depth}`,
          onclick: () => {
            if (this.gitCollapsed.has(node.path)) this.gitCollapsed.delete(node.path);
            else this.gitCollapsed.add(node.path);
            this.renderGitPanel();
          },
        },
          h('span', { class: `gp-chevron${collapsed ? ' collapsed' : ''}`, html: icon('chevron-down', 12) }),
          h('span', { class: 'gp-folder', html: icon(collapsed ? 'folder' : 'folder-open', 13) }),
          h('span', { class: 'gp-name', text: node.name }),
          h('span', { class: 'gp-count', text: String(count) }),
        );
        host.append(row);
        if (!collapsed) this.renderGitNodes(host, node.children ?? [], files, kind, depth + 1);
      } else {
        const file = files.get(node.path);
        if (!file) continue;
        host.append(this.renderGitFileRow(file, depth, kind));
      }
    }
  }

  private countGitFiles(node: FileNode, files: Map<string, GitFile>): number {
    if (node.kind === 'file') return files.has(node.path) ? 1 : 0;
    return (node.children ?? []).reduce((sum, child) => sum + this.countGitFiles(child, files), 0);
  }

  private renderGitFileRow(file: GitFile, depth: number, kind: 'staged' | 'changes' | 'ignored'): HTMLElement {
    const check = h('input', { type: 'checkbox', class: 'gp-check', checked: file.staged, disabled: kind === 'ignored' || Boolean(this.gitBusy) });
    check.setAttribute('aria-label', t(file.staged ? 'git.unstage' : 'git.stage'));
    check.addEventListener('change', () => {
      void this.setGitStaged(file.path, check.checked);
    });
    check.addEventListener('click', (event) => event.stopPropagation());
    const letter = this.gitStatusLetter(file.status);
    return h('div', {
      class: `gp-file status-${file.status}`,
      style: `--depth:${depth}`,
      title: file.path,
      onclick: () => void this.openDiff(file.path, this.gitDiffMode(file.path, kind)),
      oncontextmenu: (event: MouseEvent) => this.showGitFileMenu(event, file),
    },
      check,
      h('span', { class: `gp-status ${file.status}`, text: letter, title: this.gitStatusLabel(file.status) }),
      h('span', { class: 'gp-name', text: basename(file.path) }),
      dirname(file.path) ? h('span', { class: 'gp-path', text: dirname(file.path) }) : null,
    );
  }

  private renderGitHistory(host: HTMLElement): void {
    const git = this.git!;
    if (git.pending.length) {
      host.append(h('div', { class: 'gp-section-head' }, h('span', { class: 'gp-section-title', text: t('git.pendingPush') }), h('span', { class: 'gp-count', text: String(git.pending.length) })));
      for (const commit of git.pending) {
        host.append(h('button', { class: 'gp-commit pending', onclick: () => void this.openDiffForCommit(commit.sha) },
          h('span', { class: 'gp-commit-sha', text: shortSha(commit.sha) }),
          h('span', { class: 'gp-commit-copy' }, h('strong', { text: commit.message.split('\n')[0] }), h('small', { text: timeAgo(commit.createdAt) })),
          h('span', { class: 'gp-pending-badge', text: t('git.pendingPush') }),
        ));
      }
    }
    if (this.gitHistoryLoading) {
      host.append(h('div', { class: 'git-loading small' }, h('span', { class: 'spinner', html: icon('refresh', 14) }), h('span', { text: t('git.historyLoading') })));
      return;
    }
    if (!git.commits.length) {
      host.append(h('div', { class: 'git-clean-card' }, h('span', { class: 'git-clean-icon', html: icon('git-commit', 18) }), h('strong', { text: t('git.historyEmpty') })));
      return;
    }
    host.append(h('div', { class: 'gp-section-head' }, h('span', { class: 'gp-section-title', text: t('git.history') }), h('span', { class: 'gp-count', text: String(git.commits.length) })));
    for (const commit of git.commits) {
      host.append(h('button', { class: 'gp-commit', onclick: () => void this.openDiffForCommit(commit.sha) },
        h('span', { class: 'gp-commit-sha', text: shortSha(commit.sha) }),
        h('span', { class: 'gp-commit-copy' },
          h('strong', { text: commit.message.split('\n')[0] }),
          h('small', { text: `${commit.author?.name || 'GitHub'} · ${new Date(commit.author?.date || Date.now()).toLocaleDateString(i18n.locale, { month: 'short', day: 'numeric' })}` }),
        ),
        h('span', { class: 'gp-commit-arrow', html: icon('chevron-right', 12) }),
      ));
    }
  }

  private renderGitComposer(): HTMLElement {
    const git = this.git!;
    const composer = h('div', { class: 'gp-composer' });
    const textarea = h('textarea', { class: 'gp-message', placeholder: t('git.commitPlaceholder'), rows: '2' });
    textarea.value = this.gitMessage;
    textarea.addEventListener('input', () => {
      this.gitMessage = textarea.value;
      this.updateGitCommitButton(textarea);
    });
    textarea.addEventListener('keydown', (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        if (event.shiftKey) void this.pushGit();
        else void this.commitGit();
      }
    });
    const commit = h('button', { class: `btn gp-commit-btn${git.pending.length ? '' : ' btn-primary'}`, disabled: true, onclick: () => void this.commitGit() },
      h('span', { html: icon('git-commit', 14) }), h('span', { text: t('git.commit') }),
    );
    const push = h('button', { class: `btn gp-push-btn${git.pending.length ? ' btn-primary' : ''}`, disabled: true, onclick: () => void this.pushGit() },
      h('span', { html: icon('cloud', 14) }), h('span', { text: t('git.push') }),
    );
    const arrow = h('button', { class: 'gp-push-arrow', title: t('git.pendingPush'), disabled: true, onclick: (event: MouseEvent) => this.showPushMenu(event.currentTarget as HTMLElement) }, h('span', { html: icon('chevron-down', 12) }));
    const pushSplit = h('div', { class: 'gp-push-split' }, push, arrow);
    const counts = h('div', { class: 'gp-composer-counts' },
      h('span', { text: t('git.commitCount', { count: git.stagedCount }) }),
      git.pending.length ? h('span', { class: 'gp-ahead-count', text: `↑${git.pending.length}` }) : null,
    );
    const hint = h('div', { class: 'gp-hint', text: this.gitCommitHint() });
    composer.append(
      h('div', { class: 'gp-composer-head' }, h('span', { text: t('git.commitMessage') }), counts),
      textarea,
      h('div', { class: 'gp-composer-actions' }, commit, pushSplit),
      hint,
    );
    this.updateGitCommitButton(textarea);
    return composer;
  }

  private updateGitCommitButton(textarea?: HTMLTextAreaElement): void {
    const git = this.git;
    if (!git) return;
    const composer = textarea?.closest('.gp-composer') ?? this.els.leftBody.querySelector<HTMLElement>('.gp-composer');
    if (!composer) return;
    const message = textarea?.value ?? this.gitMessage;
    const busy = Boolean(this.gitBusy);
    const commit = composer.querySelector<HTMLButtonElement>('.gp-commit-btn');
    const push = composer.querySelector<HTMLButtonElement>('.gp-push-btn');
    const arrow = composer.querySelector<HTMLButtonElement>('.gp-push-arrow');
    if (commit) commit.disabled = busy || !git.remote || !this.githubToken || !git.stagedCount || !message.trim();
    if (push) push.disabled = busy || !git.canPush;
    if (arrow) arrow.disabled = busy || !git.pending.length;
    const hint = composer.querySelector<HTMLElement>('.gp-hint');
    if (hint) hint.textContent = this.gitCommitHint();
  }

  private gitCommitHint(): string {
    const git = this.git;
    if (!git) return '';
    if (this.gitBusy) return this.gitBusy;
    if (!this.githubToken) return t('git.connectToCommit');
    if (git.pending.length && !git.stagedCount) return `${git.pending.length} ${t('git.pendingPush')} · ${t('git.commitLocalNote')}`;
    if (!git.stagedCount) return t('git.stageToCommit');
    if (!this.gitMessage.trim()) return t('git.messageRequired');
    return t('git.commitLocalNote');
  }

  private gitStatusLetter(status: GitFileStatus): string {
    return { added: 'A', modified: 'M', deleted: 'D', ignored: 'I' }[status];
  }

  private gitStatusLabel(status: GitFileStatus): string {
    return {
      added: t('git.fileAdded'),
      modified: t('git.fileModified'),
      deleted: t('git.fileDeleted'),
      ignored: t('git.fileIgnored'),
    }[status];
  }

  private async stageAllGit(): Promise<void> {
    await this.changeGitStage('git.stageAll', async (git) => {
      if (!(await this.flushDirty()) || this.git !== git) return;
      await git.refreshStatus();
      if (this.git !== git) return;
      const count = await git.stageAll();
      if (count) this.setStatus(t('git.commitCount', { count }), 'info');
    });
  }

  private async setGitStaged(path: string, staged: boolean): Promise<void> {
    await this.changeGitStage(staged ? 'git.stage' : 'git.unstage', async (git) => {
      if (!staged) {
        await git.unstage(path);
        return;
      }
      const tab = this.tabs.tabs.find((item) => item.path === path && item.dirty);
      if (tab) await this.saveTab(tab, true);
      if (tab?.dirty || this.git !== git) return;
      await git.refreshStatus();
      if (this.git === git) await git.stage(path);
    });
  }

  private async unstageAllGit(): Promise<void> {
    await this.changeGitStage('git.unstageAll', (git) => git.unstageAll());
  }

  private async changeGitStage(
    label: 'git.stage' | 'git.stageAll' | 'git.unstage' | 'git.unstageAll',
    run: (git: GitController) => Promise<void>,
  ): Promise<void> {
    const git = this.git;
    if (!git || this.gitBusy) return;
    this.gitBusy = `${t(label)}…`;
    this.renderGitPanel();
    try {
      await run(git);
    } catch (error) {
      if (this.git === git) this.showToast(git.errorMessage(error), 'error');
    } finally {
      if (this.git === git) {
        this.gitBusy = '';
        this.updateGitBadge();
        this.renderGitPanel();
        if (this.diffOpen) void this.renderDiffPanel();
      }
    }
  }

  private gitDiffMode(path: string, section: 'staged' | 'changes' | 'ignored'): string {
    if (section === 'staged') return 'staged';
    return section === 'changes' && this.git?.hasStagedDiff(path) ? 'working-staged' : 'head';
  }

  private async refreshGit(): Promise<void> {
    const git = this.git;
    if (!git || this.gitBusy) return;
    try {
      await git.refresh();
      if (this.git === git) this.gitError = '';
    } catch (error) {
      if (this.git === git) this.gitError = git.errorMessage(error);
    }
    if (this.git === git) this.renderGitPanel();
  }

  private async loadGitHistory(): Promise<void> {
    if (!this.git || this.gitHistoryLoading) return;
    this.gitHistoryLoading = true;
    this.renderGitPanel();
    try {
      await this.git.loadCommits();
    } catch (error) {
      this.showToast(this.git.errorMessage(error), 'error');
    } finally {
      this.gitHistoryLoading = false;
      this.renderGitPanel();
    }
  }

  private async openDiffForCommit(sha: string): Promise<void> {
    const path = this.tabs.activePath ?? this.git?.files[0]?.path ?? this.git?.project.files[0];
    if (!path) { this.showToast(t('git.diffEmpty'), 'info'); return; }
    await this.openDiff(path, sha);
  }

  private async commitGit(): Promise<void> {
    const git = this.git;
    if (!git || this.gitBusy) return;
    this.gitBusy = `${t('git.commit')}…`;
    this.renderGitPanel();
    try {
      if (this.git !== git || !git.canCommit || !this.gitMessage.trim()) return;
      await git.commit(this.gitMessage);
      if (this.git !== git) return;
      this.gitMessage = '';
      this.setStatus(t('git.commitSuccess'), 'success');
      this.showToast(t('git.commitSuccess'), 'success', { label: t('git.push'), run: () => void this.pushGit() });
      this.gitError = '';
      this.gitView = 'changes';
      if (this.diffOpen) void this.renderDiffPanel();
    } catch (error) {
      if (this.git === git) {
        this.gitError = git.errorMessage(error);
        this.showToast(this.gitError, 'error');
      }
    } finally {
      if (this.git === git) {
        this.gitBusy = '';
        this.updateGitBadge();
        this.renderGitPanel();
      }
    }
  }

  private async pushGit(): Promise<void> {
    const git = this.git;
    if (!git?.remote || this.gitBusy) return;
    if (git.pushBlocked) { this.openGitComparison(); return; }
    const { owner, repo } = git.remote;
    this.gitBusy = `${t('git.push')}…`;
    this.renderGitPanel();
    try {
      const commit = await git.push();
      if (this.git !== git) return;
      const pullRequestUrl = git.pullRequestUrl();
      this.setStatus(t('git.pushSuccess', { branch: git.branch }), 'success');
      this.showToast(t('git.pushSuccess', { branch: git.branch }), 'success', {
        label: pullRequestUrl ? t('git.openPullRequest') : 'GitHub',
        run: () => window.open(pullRequestUrl ?? `${repoUrl(owner, repo)}/commit/${commit.sha}`, '_blank', 'noopener'),
      });
      this.gitError = '';
    } catch (error) {
      if (this.git === git) {
        this.gitError = git.errorMessage(error);
        this.showToast(this.gitError, 'error', git.pushBlocked ? { label: t('git.fetchCompare'), run: () => this.openGitComparison() } : undefined);
      }
    } finally {
      if (this.git === git) {
        this.gitBusy = '';
        this.updateGitBadge();
        this.renderGitPanel();
      }
    }
  }

  private showPushMenu(anchor: HTMLElement): void {
    const git = this.git;
    if (!git || !git.pending.length) return;
    this.closePopover();
    const layer = h('div', { class: 'overlay-layer push-layer', onclick: (event: MouseEvent) => { if (event.target === layer) this.closePopover(); } });
    const rect = anchor.getBoundingClientRect();
    const menu = h('div', { class: 'push-menu', style: `left:${Math.max(8, Math.min(rect.left - 230, window.innerWidth - 330))}px; bottom:${Math.max(8, window.innerHeight - rect.top + 8)}px` });
    menu.append(h('div', { class: 'push-menu-head' }, h('strong', { text: `${git.pending.length} ${t('git.pendingPush')}` }), h('span', { text: git.branch })));
    for (const commit of git.pending) {
      menu.append(h('div', { class: 'push-commit' },
        h('span', { class: 'push-sha', text: shortSha(commit.sha) }),
        h('span', { class: 'push-copy' }, h('strong', { text: commit.message.split('\n')[0] }), h('small', { text: t('git.fileCount', { count: commit.files.length }) })),
      ));
    }
    menu.append(h('button', {
      class: 'btn btn-primary push-menu-action',
      disabled: !git.canPush && !git.pushBlocked,
      onclick: () => { this.closePopover(); void this.pushGit(); },
    }, h('span', { html: icon('cloud', 13) }), h('span', { text: git.pushBlocked ? t('git.fetchCompare') : git.pending.length === 1 ? t('git.pushOne') : t('git.pushAll', { count: git.pending.length }) })));
    layer.append(menu);
    this.overlay.append(layer);
    this.popover = layer;
  }

  private showGitignoreMenu(event: MouseEvent): void {
    event.preventDefault();
    const git = this.git;
    if (!git) return;
    const actions: MenuAction[] = [];
    if (git.project.files.includes('.gitignore')) {
      actions.push({ label: t('git.openGitignore'), icon: 'file-code', run: () => void this.openFile('.gitignore', false) });
      actions.push({ label: t('git.applyIgnore'), icon: 'check', run: () => void this.applyGitignore() });
    } else {
      actions.push({ label: `${t('git.createGitignore')} · Node`, icon: 'file-code', run: () => void this.createGitignore('node') });
      actions.push({ label: `${t('git.createGitignore')} · Python`, icon: 'file-code', run: () => void this.createGitignore('python') });
      actions.push({ label: `${t('git.createGitignore')} · PHP`, icon: 'file-code', run: () => void this.createGitignore('php') });
      actions.push({ label: `${t('git.createGitignore')} · Generic`, icon: 'file', run: () => void this.createGitignore('generic') });
    }
    this.showContextMenu(event.clientX, event.clientY, actions);
  }

  private showGitMoreMenu(event: MouseEvent): void {
    event.preventDefault();
    const git = this.git;
    if (!git) return;
    const pullRequestUrl = git.pullRequestUrl();
    this.showContextMenu(event.clientX, event.clientY, [
      { label: t('git.unstageAll'), icon: 'close', run: () => void this.unstageAllGit() },
      { label: t('git.applyIgnore'), icon: 'check', run: () => void this.applyGitignore() },
      { label: t('git.refresh'), icon: 'refresh', run: () => void this.refreshGit() },
      ...(git.canSwitchBranches ? [{ label: t('git.branches'), icon: 'git-branch', run: () => this.openGitBranches() }] : []),
      ...(git.pending.length ? [{ label: t('git.fetchCompare'), icon: 'git-branch', run: () => this.openGitComparison() }] : []),
      ...(pullRequestUrl ? [{ label: t('git.openPullRequest'), icon: 'link', run: () => window.open(pullRequestUrl, '_blank', 'noopener') }] : []),
      { label: t('git.remoteOpen'), icon: 'link', run: () => { if (git.remote) window.open(repoUrl(git.remote.owner, git.remote.repo), '_blank', 'noopener'); } },
    ]);
  }

  private showGitFileMenu(event: MouseEvent, file: GitFile): void {
    event.preventDefault();
    event.stopPropagation();
    const git = this.git;
    if (!git) return;
    const mode = this.gitDiffMode(file.path, file.staged ? 'staged' : file.status === 'ignored' ? 'ignored' : 'changes');
    const actions: MenuAction[] = [
      { label: t('git.openDiff'), icon: 'file-code', run: () => void this.openDiff(file.path, mode) },
      { label: t('git.copyPath'), icon: 'copy', run: () => void this.copyText(file.path) },
    ];
    if (file.status !== 'ignored') {
      actions.unshift({ label: t(file.staged ? 'git.unstage' : 'git.stage'), icon: file.staged ? 'close' : 'plus', run: () => void this.setGitStaged(file.path, !file.staged) });
      actions.push({ label: t('git.ignoreFile'), icon: 'lock', run: () => void this.ignoreGitFile(file.path) });
    }
    this.showContextMenu(event.clientX, event.clientY, actions);
  }

  private async createGitignore(template: 'node' | 'python' | 'php' | 'generic'): Promise<void> {
    if (!this.git) return;
    try {
      const created = await this.git.createGitignore(template);
      if (!created) { this.showToast(t('git.gitignoreExists'), 'info'); return; }
      this.showToast(t('git.gitignoreCreated'), 'success');
      this.renderTree();
      this.renderGitPanel();
      void this.openFile('.gitignore', false);
    } catch (error) {
      this.showToast(this.git.errorMessage(error), 'error');
    }
  }

  private async applyGitignore(): Promise<void> {
    if (!this.git) return;
    try {
      const count = await this.git.applyIgnore();
      this.showToast(t('git.gitignoreApplied', { count }), count ? 'success' : 'info');
      this.renderGitPanel();
    } catch (error) {
      this.showToast(this.git.errorMessage(error), 'error');
    }
  }

  private async ignoreGitFile(path: string): Promise<void> {
    if (!this.git) return;
    try {
      await this.git.ignoreFile(path);
      this.showToast(t('git.gitignoreApplied', { count: 1 }), 'success');
      this.renderTree();
      this.renderGitPanel();
    } catch (error) {
      this.showToast(this.git.errorMessage(error), 'error');
    }
  }

  private async flushDirty(): Promise<boolean> {
    const dirty = this.tabs.tabs.filter((tab) => tab.dirty);
    for (const tab of dirty) await this.saveTab(tab, true);
    return this.tabs.tabs.every((tab) => !tab.dirty);
  }

  /* ── Diff view ────────────────────────────────────────────────── */

  private async openDiff(path: string, base = 'head'): Promise<void> {
    const request = ++this.diffToken;
    if (!this.git || !this.git.loaded) await this.loadGit();
    const git = this.git;
    if (!git?.loaded || request !== this.diffToken) return;
    if (!git.remote) {
      this.showToast(t('git.noRemoteText'), 'info');
      return;
    }
    if (base !== 'staged') await this.flushDirty();
    if (this.git !== git || request !== this.diffToken) return;
    await git.refreshStatus().catch(() => undefined);
    if (this.git !== git || request !== this.diffToken) return;
    this.diffPath = path;
    this.diffBase = base;
    this.diffOpen = true;
    this.diffError = '';
    this.els.diffPanel.hidden = false;
    this.els.editorWrap.classList.add('diff-open');
    this.refreshFileTools();
    await this.renderDiffPanel();
  }

  private closeDiff(): void {
    const wasOpen = this.diffOpen;
    this.diffOpen = false;
    this.diffPath = null;
    this.diffError = '';
    this.diffToken++;
    this.diffView?.destroy();
    this.diffView = null;
    if (this.els?.diffPanel) {
      this.els.diffPanel.hidden = true;
      this.els.editorWrap.classList.remove('diff-open');
      clear(this.els.diffPanel);
    }
    if (wasOpen) this.refreshFileTools();
  }

  private async renderDiffPanel(): Promise<void> {
    const git = this.git;
    const path = this.diffPath;
    if (!git || !path) return;
    const token = ++this.diffToken;
    const panel = this.els.diffPanel;
    panel.hidden = false;
    clear(panel);
    panel.append(h('div', { class: 'diff-loading' }, h('span', { class: 'spinner', html: icon('refresh', 15) }), h('span', { text: t('git.diffLoading') })));
    if (!this.diffCommits.length) {
      try {
        this.diffCommits = await git.loadCommits();
      } catch { /* commits are optional for HEAD/remote comparisons */ }
    }
    if (token !== this.diffToken) return;
    clear(panel);
    const hasSnapshot = git.hasStagedDiff(path);
    if (!hasSnapshot && (this.diffBase === 'staged' || this.diffBase === 'working-staged')) this.diffBase = 'head';
    const rows = this.diffBase === 'staged' ? git.stagedFiles
      : this.diffBase === 'working-staged' ? git.unstagedFiles : git.files;
    const file = rows.find((item) => item.path === path);
    const options = [h('option', { value: 'head', text: t('git.diffWorkingBase', { base: t('git.head') }) })];
    if (hasSnapshot) {
      options.push(
        h('option', { value: 'staged', text: t('git.diffStaged') }),
        h('option', { value: 'working-staged', text: t('git.diffWorkingStage') }),
      );
    }
    if (git.remote) options.push(h('option', { value: 'remote', text: t('git.diffWorkingBase', { base: t('git.remoteBase', { branch: git.branch }) }) }));
    for (const commit of git.pending) {
      const base = `↥ ${shortSha(commit.sha)} · ${commit.message.split('\n')[0]}`;
      options.push(h('option', { value: commit.sha, text: t('git.diffWorkingBase', { base }) }));
    }
    for (const commit of this.diffCommits) {
      const base = `${shortSha(commit.sha)} · ${commit.message.split('\n')[0]}`;
      options.push(h('option', { value: commit.sha, text: t('git.diffWorkingBase', { base }) }));
    }
    if (!options.some((option) => option.value === this.diffBase)) {
      options.push(h('option', { value: this.diffBase, text: t('git.diffWorkingBase', { base: shortSha(this.diffBase) }) }));
    }
    const select = h('select', { class: 'diff-base-select', 'aria-label': t('git.compare') }, ...options);
    select.value = this.diffBase;
    select.addEventListener('change', () => void this.openDiff(path, select.value));
    const head = h('div', { class: 'diff-head' },
      h('button', { class: 'icon-btn diff-close', title: t('git.close'), 'aria-label': t('git.close'), onclick: () => this.closeDiff() }, icon('close', 15)),
      h('span', { class: `diff-status ${file?.status || 'neutral'}`, text: file ? this.gitStatusLetter(file.status) : '±', title: file ? this.gitStatusLabel(file.status) : t('git.diffTitle') }),
      h('span', { class: 'diff-path', text: path, title: path }),
      h('label', { class: 'diff-compare' }, h('span', { text: t('git.compare') }), select),
    );
    const body = h('div', { class: 'diff-body' });
    panel.append(head, body);
    try {
      const diff = await git.getDiff(path, this.diffBase);
      if (token !== this.diffToken) return;
      this.diffView?.destroy();
      this.diffView = new DiffView(body);
      await this.diffView.show(path, diff.original, diff.modified);
      if (diff.original === diff.modified) {
        body.append(h('div', { class: 'diff-empty-note', text: t('git.diffNoChanges') }));
      }
    } catch (error) {
      body.append(h('div', { class: 'diff-error' }, h('strong', { text: t('git.loadError') }), h('span', { text: git.errorMessage(error) })));
    }
  }

  /* ── GitHub access and remote dialogs ─────────────────────────── */

  private async refreshGitHubUser(): Promise<void> {
    if (!this.githubToken) return;
    try {
      const user = await new GitHubClient(this.githubToken).getUser();
      this.githubUser = user;
      saveCachedUser(user);
      this.projects.setToken(this.githubToken);
      if (this.state.leftPanel === 'git') this.renderGitPanel();
    } catch { /* keep the cached profile; the token may be stale */ }
  }

  private openGitModal(titleText: string, renderBody: (body: HTMLElement) => void): void {
    this.closeGitDialog();
    const layer = h('div', { class: 'overlay-layer git-dialog-layer', onclick: (event: MouseEvent) => {
      if (event.target === layer) this.closeGitDialog();
    } });
    const modal = h('div', { class: 'git-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': titleText });
    const head = h('div', { class: 'git-modal-head' },
      h('strong', { text: titleText }),
      h('button', { class: 'icon-btn', title: t('git.close'), 'aria-label': t('git.close'), onclick: () => this.closeGitDialog() }, icon('close', 15)),
    );
    const body = h('div', { class: 'git-modal-body' });
    renderBody(body);
    modal.append(head, body);
    layer.append(modal);
    this.overlay.append(layer);
    this.gitDialog = layer;
  }

  private closeGitDialog(): void {
    if (this.gitDialog) {
      this.gitDialog.remove();
      this.gitDialog = null;
    }
  }

  private openGitBranches(): void {
    const git = this.git;
    if (!git?.canSwitchBranches || this.gitBusy) return;
    this.openGitModal(t('git.branches'), (body) => {
      const branch = h('select', { class: 'field-input', disabled: true });
      const option = (name: string) => h('option', { value: name, text: name });
      const selectAction = h('button', { class: 'btn btn-primary', type: 'submit', disabled: true }, t('git.branchSwitch'));
      const selection = h('form', { class: 'git-form' },
        h('label', { class: 'field' }, h('span', { text: t('git.remoteBranch') }), branch),
        h('div', { class: 'git-modal-actions' }, selectAction),
      );
      const status = h('p', { class: 'git-modal-note', role: 'status', text: t('git.loading') });
      const error = h('div', { class: 'form-error', role: 'alert', hidden: true });
      const showError = (reason: unknown) => {
        error.textContent = git.errorMessage(reason);
        error.hidden = false;
      };
      branch.addEventListener('change', () => { selectAction.disabled = !branch.value || branch.value === git.branch; });
      selection.addEventListener('submit', (event) => {
        event.preventDefault();
        if (selectAction.disabled || this.git !== git) return;
        selectAction.disabled = true;
        branch.disabled = true;
        error.hidden = true;
        void this.projects.openGitHubBranch(git.project, branch.value).catch(showError).finally(() => {
          if (this.git === git) {
            branch.disabled = false;
            selectAction.disabled = branch.value === git.branch;
          }
        });
      });
      branch.append(option(git.branch));
      body.append(h('p', { class: 'git-modal-note' }, t('git.branchCurrent'), ' ', h('strong', { text: git.branch })), selection, status);
      void git.listBranches().then((branches) => {
        if (this.git !== git || !body.isConnected) return;
        const selected = branch.value;
        const names = new Set([...branch.options].map((item) => item.value));
        for (const item of branches) names.add(item.name);
        branch.replaceChildren(...[...names].map(option));
        branch.value = selected;
        status.hidden = names.size > 1;
        status.textContent = t('git.branchNoOther');
        branch.disabled = names.size === 1;
      }).catch((reason: unknown) => { status.hidden = true; showError(reason); });
      if (git.token) {
        const name = h('input', { class: 'field-input', required: true, autocomplete: 'off' });
        const create = h('button', { class: 'btn btn-ghost', type: 'submit' }, t('git.branchCreate'));
        const form = h('form', { class: 'git-form' },
          h('label', { class: 'field' }, h('span', { text: t('git.branchName') }), name),
          h('div', { class: 'git-modal-actions' }, create),
        );
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          if (this.git !== git || create.disabled) return;
          create.disabled = true;
          error.hidden = true;
          void git.createBranch(name.value).then((created) => {
            if (this.git !== git || !body.isConnected) return;
            if (![...branch.options].some((item) => item.value === created)) branch.append(option(created));
            branch.disabled = false;
            branch.value = created;
            selectAction.disabled = false;
            status.hidden = true;
            name.value = '';
            this.showToast(t('git.branchCreated', { branch: created }), 'success');
          }).catch(showError).finally(() => { create.disabled = false; });
        });
        body.append(form);
      }
      body.append(error);
    });
  }

  private openGitComparison(): void {
    const git = this.git;
    if (!git?.remote || !git.pending.length || this.gitBusy) return;
    const url = repoUrl(git.remote.owner, git.remote.repo);
    this.openGitModal(t('git.branchCompare'), (body) => {
      const status = h('p', { class: 'git-modal-note', role: 'status', text: t('git.loading') });
      const error = h('div', { class: 'form-error', role: 'alert', hidden: true });
      body.append(status);
      void git.fetchAndComparePending().then((comparison) => {
        if (this.git !== git || !body.isConnected) return;
        if (comparison) {
          status.textContent = t('git.branchComparison', { ahead: comparison.ahead_by, behind: comparison.behind_by });
          status.after(h('p', { class: 'git-modal-note' }, h('a', {
            href: `${url}/compare/${comparison.remoteSha}...${comparison.pendingSha}`, target: '_blank', rel: 'noopener',
          }, t('git.branchCompareOpen'))));
        } else {
          status.textContent = t('git.error.notFound');
        }
        this.gitError = '';
        this.updateGitBadge();
        this.renderGitPanel();
        renderPublish();
      }).catch((reason: unknown) => {
        if (this.git !== git || !body.isConnected) return;
        status.textContent = git.errorMessage(reason);
        renderPublish();
      });
      const renderPublish = () => {
        if (!git.pending.length || !git.token) return;
        const name = h('input', { class: 'field-input', required: true, autocomplete: 'off' });
        const publish = h('button', { class: 'btn btn-primary', type: 'submit' }, t('git.pushNewBranch'));
        const form = h('form', { class: 'git-form' },
          h('p', { class: 'git-modal-note', text: t('git.pushNewBranchNote') }),
          h('label', { class: 'field' }, h('span', { text: t('git.branchName') }), name),
          error,
          h('div', { class: 'git-modal-actions' }, publish),
        );
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          if (this.git !== git || publish.disabled) return;
          publish.disabled = true;
          error.hidden = true;
          void git.publishPendingToBranch(name.value).then(({ branch }) => {
            if (this.git !== git) return;
            const branchUrl = `${url}/tree/${branch.split('/').map(encodeURIComponent).join('/')}`;
            const pullRequestUrl = git.pullRequestUrl(branch);
            if (body.isConnected) {
              form.replaceWith(h('p', { class: 'git-modal-note', role: 'status' },
                t('git.pushNewBranchSuccess', { branch }), ' ', h('a', { href: branchUrl, target: '_blank', rel: 'noopener' }, t('git.remoteOpen')),
                pullRequestUrl ? h('span', {}, ' · ', h('a', { href: pullRequestUrl, target: '_blank', rel: 'noopener' }, t('git.openPullRequest'))) : null,
              ));
            }
            this.showToast(t('git.pushNewBranchSuccess', { branch }), 'success', {
              label: t(pullRequestUrl ? 'git.openPullRequest' : 'git.remoteOpen'),
              run: () => window.open(pullRequestUrl ?? branchUrl, '_blank', 'noopener'),
            });
          }).catch((reason: unknown) => {
            publish.disabled = false;
            error.textContent = git.errorMessage(reason);
            error.hidden = false;
          });
        });
        body.append(form);
      };
    });
  }

  private gitAvatar(size: 'small' | 'large' = 'small'): HTMLElement {
    const user = this.githubUser;
    if (user?.avatar_url) return h('img', { class: `git-avatar ${size}`, src: user.avatar_url, alt: user.login, referrerpolicy: 'no-referrer' });
    return h('span', { class: `git-avatar fallback ${size}`, text: (user?.login || 'G').slice(0, 1).toUpperCase() });
  }

  private openAccountDialog(): void {
    this.openGitModal(t('git.accountTitle'), (body) => {
      if (this.githubUser) {
        body.append(
          h('div', { class: 'git-account-card' },
            this.gitAvatar('large'),
            h('div', { class: 'git-account-copy' },
              h('strong', { text: this.githubUser.login }),
              h('small', { text: t('git.accountConnected') }),
            ),
            h('span', { class: 'git-account-device', text: t('git.accountSavedDevice') }),
          ),
        );
      }
      body.append(h('p', { class: 'git-modal-note', text: t('git.accountTokenHint') }));
      if (this.githubToken) body.append(h('p', { class: 'git-modal-note muted', text: t('git.accountStoredWarning') }));
      const token = h('input', { class: 'field-input', type: 'password', autocomplete: 'off', placeholder: t('git.accountTokenPlaceholder') });
      const error = h('div', { class: 'form-error', hidden: true });
      const save = h('button', { class: 'btn btn-primary', disabled: true }, h('span', { html: icon('lock', 14) }), h('span', { text: t('git.accountSave') }));
      token.addEventListener('input', () => { save.disabled = !token.value.trim(); });
      save.addEventListener('click', () => void this.saveGitHubToken(token.value, error, save));
      body.append(
        h('div', { class: 'git-modal-section-title', text: t('git.accountToken') }),
        h('div', { class: 'git-token-row' }, token, save),
        error,
        h('div', { class: 'git-modal-actions' },
          h('button', { class: 'btn btn-ghost small', onclick: () => window.open('https://github.com/settings/tokens/new?scopes=repo&description=Daymark%20IDE', '_blank', 'noopener') }, h('span', { html: icon('github', 14) }), h('span', { text: t('git.accountCreateToken') })),
          this.githubToken ? h('button', { class: 'btn btn-ghost small danger', onclick: () => this.forgetGitHubToken() }, h('span', { text: t('git.accountForget') })) : null,
        ),
        h('p', { class: 'git-modal-note muted', text: t('git.accountOauth') }),
      );
    });
  }

  private async saveGitHubToken(value: string, error: HTMLElement, button: HTMLButtonElement): Promise<void> {
    const token = value.trim();
    if (!token) {
      error.hidden = false;
      error.textContent = t('git.accountTokenRequired');
      return;
    }
    button.disabled = true;
    error.hidden = true;
    try {
      const user = await new GitHubClient(token).getUser();
      this.githubToken = token;
      this.githubUser = user;
      saveToken(token);
      saveCachedUser(user);
      this.projects.setToken(token);
      this.git = null;
      this.gitLoading = false;
      this.closeGitDialog();
      this.showToast(t('git.accountSaved'), 'success');
      if (this.state.leftPanel === 'git') void this.loadGit();
    } catch (reason) {
      error.hidden = false;
      error.textContent = reason instanceof GitHubError && reason.kind === 'auth' ? t('git.accountInvalid') : String((reason as Error).message || reason);
      button.disabled = false;
    }
  }

  private forgetGitHubToken(): void {
    if (!window.confirm(t('git.accountForgetConfirm'))) return;
    clearToken();
    this.githubToken = undefined;
    this.githubUser = null;
    this.projects.setToken('');
    this.git = null;
    this.gitLoading = false;
    this.closeGitDialog();
    this.renderGitPanel();
    this.showToast(t('git.accountForget'), 'info');
  }

  private openRemoteDialog(): void {
    const project = this.state.project;
    if (!project) return;
    if (!this.git || this.git.project.id !== project.id) {
      this.git = new GitController(project, this.githubToken, (message) => this.setStatus(message, 'info'));
    }
    const git = this.git;
    const current = git.remote;
    this.openGitModal(t('git.remoteTitle'), (body) => {
      if (current) {
        body.append(h('div', { class: 'git-remote-current' },
          h('span', { class: 'gp-repo-icon', html: icon('github', 15) }),
          h('span', { class: 'git-remote-copy' }, h('strong', { text: `${current.owner}/${current.repo}` }), h('small', { text: `${current.branch} · ${t('git.remoteOpen')}` })),
          h('button', { class: 'icon-btn', title: t('git.remoteOpen'), onclick: () => window.open(repoUrl(current.owner, current.repo), '_blank', 'noopener') }, icon('link', 14)),
          h('button', { class: 'icon-btn', title: t('git.remoteCopy'), onclick: () => void this.copyText(repoUrl(current.owner, current.repo)) }, icon('copy', 14)),
        ));
      }
      const input = h('input', { class: 'field-input', placeholder: t('git.remotePlaceholder'), value: current ? `${current.owner}/${current.repo}` : '' });
      const branch = h('input', { class: 'field-input', placeholder: t('git.defaultBranch'), value: current?.branch || '' });
      const error = h('div', { class: 'form-error', hidden: true });
      const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, h('span', { text: t('git.remoteConnect') }));
      const form = h('form', { class: 'git-form' },
        h('label', { class: 'field' }, h('span', { text: t('git.remoteTitle') }), input),
        h('label', { class: 'field' }, h('span', { text: t('git.remoteBranch') }), branch),
        error,
        h('div', { class: 'git-modal-actions' },
          submit,
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { this.closeGitDialog(); this.openPublishDialog(); } }, h('span', { text: t('git.publish') })),
        ),
      );
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        submit.disabled = true;
        error.hidden = true;
        void git.connectRemote(input.value, branch.value.trim() || undefined)
          .then(() => {
            this.gitError = '';
            this.closeGitDialog();
            this.renderTree();
            this.renderGitPanel();
            this.setStatus(t('git.remoteConnect'), 'success');
          })
          .catch((reason: unknown) => {
            submit.disabled = false;
            error.hidden = false;
            error.textContent = git.errorMessage(reason);
          });
      });
      body.append(form);
    });
  }

  private openPublishDialog(): void {
    const project = this.state.project;
    if (!project) return;
    if (!this.git || this.git.project.id !== project.id) {
      this.git = new GitController(project, this.githubToken, (message) => this.setStatus(message, 'info'));
    }
    const git = this.git;
    this.openGitModal(t('git.publishTitle'), (body) => {
      if (!this.githubToken) {
        body.append(
          h('p', { class: 'git-modal-note', text: t('git.publishConnect') }),
          h('button', { class: 'btn btn-primary', onclick: () => { this.closeGitDialog(); this.openAccountDialog(); } }, h('span', { html: icon('github', 14) }), h('span', { text: t('git.accountTitle') })),
        );
        return;
      }
      const defaultName = sanitizeRepoName(project.name.replace(/^[^/]+\//, '') || 'daymark-project');
      const name = h('input', { class: 'field-input', value: defaultName, placeholder: 'daymark-ide' });
      const description = h('input', { class: 'field-input', placeholder: t('git.publishDescription') });
      const branch = h('input', { class: 'field-input', value: 'main' });
      const isPrivate = h('input', { type: 'checkbox', class: 'git-checkbox' });
      const error = h('div', { class: 'form-error', hidden: true });
      const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, h('span', { html: icon('cloud', 14) }), h('span', { text: t('git.publishSubmit') }));
      const form = h('form', { class: 'git-form' },
        h('label', { class: 'field' }, h('span', { text: t('git.publishName') }), name),
        h('label', { class: 'field' }, h('span', { text: t('git.publishDescription') }), description),
        h('label', { class: 'field' }, h('span', { text: t('git.publishBranch') }), branch),
        h('label', { class: 'git-check-row' }, isPrivate, h('span', { text: t('git.publishPrivate') })),
        h('p', { class: 'git-modal-note muted', text: t('git.publishHint') }),
        h('p', { class: 'git-modal-note muted', text: t('git.publishPrivateHint') }),
        error,
        h('div', { class: 'git-modal-actions' }, submit),
      );
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const repoName = sanitizeRepoName(name.value);
        if (!repoName) {
          error.hidden = false;
          error.textContent = t('git.publishNameRequired');
          return;
        }
        submit.disabled = true;
        submit.innerHTML = `<span class="spinner">${icon('refresh', 14)}</span><span>${t('git.publishCreating')}</span>`;
        error.hidden = true;
        void git.publishNew({ name: repoName, description: description.value.trim() || undefined, private: isPrivate.checked, branch: branch.value.trim() || 'main', message: t('git.initialCommit') })
          .then((remote) => {
            this.gitMessage = '';
            this.gitError = '';
            this.closeGitDialog();
            this.state.leftPanel = 'git';
            this.renderRails();
            this.renderLayout();
            this.renderGitPanel();
            this.setStatus(t('git.publishSuccess'), 'success');
            this.showToast(t('git.publishSuccess'), 'success', {
              label: t('git.remoteOpen'),
              run: () => window.open(repoUrl(remote.owner, remote.repo), '_blank', 'noopener'),
            });
          })
          .catch((reason: unknown) => {
            submit.disabled = false;
            submit.innerHTML = `<span>${icon('cloud', 14)}</span><span>${t('git.publishSubmit')}</span>`;
            error.hidden = false;
            error.textContent = git.errorMessage(reason);
          });
      });
      body.append(form);
    });
  }

  /* ── Right panels ──────────────────────────────────────────────── */

  private renderRightBody(panel: PanelId, body: HTMLElement, actions: HTMLElement): void {
    if (panel === 'outline') { this.updateOutline(); this.renderOutline(); return; }
    if (panel === 'info') { this.renderInfoPanel(body); return; }
    this.renderCapabilities(body, actions);
  }

  private renderCapabilities(body = this.els.rightBody, actions = this.els.rightActions): void {
    const scrollTop = body.scrollTop;
    const focused = document.activeElement instanceof HTMLElement && body.contains(document.activeElement)
      ? document.activeElement
      : null;
    const focusedCard = focused?.closest<HTMLElement>('.cap-card')?.dataset.cap;
    const focusedControl = focused?.dataset.capControl;
    clear(actions);
    actions.append(h('span', { class: 'core-chip', text: t('cap.coreChip') }));
    clear(body);
    body.classList.add('panel-body-caps');
    body.append(
      h('div', { class: 'caps-intro' },
        h('p', { text: t('cap.intro') }),
      ),
    );
    const list = h('div', { class: 'cap-list' });
    const capabilities = sortCapabilities(this.capabilities.list(), this.diffPath ?? this.state.activePath, this.state.project);
    for (const cap of capabilities) list.append(this.capabilityCard(cap));
    body.append(list);
    body.scrollTop = scrollTop;
    if (focusedCard && focusedControl) {
      list.querySelector<HTMLElement>(`[data-cap="${focusedCard}"] [data-cap-control="${focusedControl}"]`)?.focus({ preventScroll: true });
    }
  }

  private capabilityCard(cap: Capability): HTMLElement {
    const card = h('div', { class: `cap-card status-${cap.status}`, dataset: { cap: cap.id } });
    const progress = h('div', { class: 'cap-progress' }, h('div', { class: 'cap-progress-bar', style: `width:${Math.round((cap.progress || 0) * 100)}%` }));
    const status = h('span', { class: `cap-status ${cap.status}`, text: this.capStatusLabel(cap.status) });
    const actions = h('div', { class: 'cap-actions' });
    const kinds: Record<Capability['kind'], MessageKey> = {
      browser: 'cap.kind.wasm', checker: 'cap.kind.checker', light: 'cap.kind.light',
      agent: 'cap.kind.agent', integration: 'cap.kind.integration',
    };
    const title = h('div', { class: 'cap-title-row' },
      h('span', { class: 'cap-icon', html: icon(cap.icon, 16) }),
      h('span', { class: 'cap-name', text: cap.name }),
      h('span', { class: 'cap-kind', text: t(kinds[cap.kind]) }),
    );
    let command: HTMLElement | null = null;
    const meta = h('div', { class: 'cap-meta' },
      status,
      h('span', { class: 'cap-size', text: cap.sizeLabel }),
      cap.detail ? h('span', { class: 'cap-detail', text: cap.detail, title: cap.detail }) : null,
    );

    if (cap.id === PROJECT_TYPES_CAPABILITY) {
      const active = cap.status === 'ready' || cap.status === 'starting';
      actions.append(h('button', {
        class: `btn ${active ? 'btn-ghost' : 'btn-primary'} small`, dataset: { capControl: 'toggle' },
        onclick: () => active ? this.capabilities.disableProjectTypes() : void this.capabilities.enableProjectTypes(),
      }, icon(active ? 'close' : 'download', 13),
      active ? t('common.disable') : t(cap.status === 'error' ? 'cap.button.retry' : 'cap.button.enable')));
      if (cap.status === 'ready') {
        actions.append(h('button', {
          class: 'btn btn-ghost small', dataset: { capControl: 'problems' }, onclick: () => this.openPanel('problems'),
        }, t('rail.problems')));
      }
    } else if (isSyntaxCapability(cap.id) || isAnalysisCapability(cap.id)) {
      const id = cap.id;
      const active = cap.status === 'ready' || cap.status === 'starting';
      const toggle = () => {
        if (isAnalysisCapability(id)) {
          const language = analysisLanguageFromCapability(id);
          if (active) this.capabilities.disableAnalysis(language);
          else void this.capabilities.enableAnalysis(language);
        } else {
          const language = syntaxLanguageFromCapability(id);
          if (active) this.capabilities.disableSyntax(language);
          else void this.capabilities.enableSyntax(language);
        }
      };
      actions.append(h('button', {
        class: `btn ${active ? 'btn-ghost' : 'btn-primary'} small`,
        dataset: { capControl: 'toggle' },
        onclick: toggle,
      }, icon(active ? 'close' : cap.kind === 'light' ? 'check' : 'download', 13),
      active ? t('common.disable') : t(cap.status === 'error' ? 'cap.button.retry' : 'cap.button.enable')));
      if (cap.status === 'ready') {
        actions.append(h('button', {
          class: 'btn btn-ghost small', dataset: { capControl: 'problems' }, onclick: () => this.openPanel('problems'),
        }, t('rail.problems')));
      }
    } else if (cap.id === 'python') {
      if (cap.status === 'ready') {
        actions.append(
          h('button', { class: 'btn btn-primary small', dataset: { capControl: 'console' }, onclick: () => this.openPanel('console') }, icon('code', 13), t('cap.button.console')),
          h('button', { class: 'btn btn-ghost small', dataset: { capControl: 'toggle' }, onclick: () => this.capabilities.resetPython() }, t('common.disable')),
        );
      } else if (cap.status === 'downloading' || cap.status === 'starting') {
        actions.append(h('button', {
          class: 'btn btn-ghost small', dataset: { capControl: 'toggle' }, onclick: () => this.capabilities.resetPython(),
        }, icon('close', 13), t('common.disable')));
      } else {
        actions.append(h('button', {
          class: 'btn btn-primary small',
          dataset: { capControl: 'toggle' }, onclick: () => void this.capabilities.enablePython(),
        }, icon('download', 13), cap.status === 'error' ? t('cap.button.retry') : t('cap.button.enable')));
      }
    } else if (cap.id === 'agent-local') {
      actions.append(
        h('button', {
          class: 'btn btn-primary small',
          disabled: cap.status === 'starting', dataset: { capControl: 'check' },
          onclick: () => this.localAgent ? this.clearAgent(true) : this.openAgentDialog(),
        }, icon('plug', 13), t(this.localAgent ? 'agent.disconnect' : 'agent.connect')),
        h('button', { class: 'btn btn-ghost small', onclick: () => void this.copyText(this.capabilities.commandForAgent()) }, icon('copy', 13), t('cap.button.command')),
      );
      if (this.localAgent) {
        command = h('p', { class: 'cap-desc', text: this.localAgent.workspace.path });
        actions.append(h('button', {
          class: 'btn btn-ghost small', onclick: () => this.openPanel('run'),
        }, icon('play', 13), t('rail.run')));
      }
    } else if (cap.id === 'github') {
      actions.append(h('button', { class: 'btn btn-primary small', onclick: () => this.openProjectMenu('github') }, icon('github', 13), t('cap.button.open')));
    } else {
      actions.append(h('button', { class: 'btn btn-ghost small', disabled: true }, cap.planned ? t('cap.button.soon') : t('cap.button.unavailable')));
    }

    card.append(title, h('p', { class: 'cap-desc', text: cap.description }), progress, meta, actions);
    if (cap.autoload !== undefined) {
      const label = t(cap.id === 'agent-local' ? 'agent.autoload' : 'cap.autoload');
      const checkbox = h('input', {
        type: 'checkbox', dataset: { capControl: 'autoload' }, 'aria-label': `${cap.name} · ${label}`,
      });
      checkbox.checked = cap.autoload;
      checkbox.addEventListener('change', () => {
        this.capabilities.setAutoload(cap.id, checkbox.checked);
        if (cap.id === 'agent-local') this.saveAgentReconnect(checkbox.checked);
      });
      card.append(h('label', { class: 'cap-autoload' }, checkbox, h('span', { text: label })));
    }
    if (command) card.append(command);
    return card;
  }

  private capStatusLabel(status: string): string {
    const keys: Record<string, MessageKey> = {
      idle: 'cap.status.idle', downloading: 'cap.status.downloading', starting: 'cap.status.starting',
      ready: 'cap.status.ready', error: 'cap.status.error', planned: 'cap.status.planned',
      unsupported: 'cap.status.unsupported',
    };
    const key = keys[status];
    return key ? t(key) : status;
  }

  private renderInfoPanel(body: HTMLElement): void {
    clear(body);
    body.classList.add('panel-body-info');
    const shortcuts: [string, string][] = [
      [`${mod} K`, t('info.shortcut.palette')],
      [`${mod} S`, t('info.shortcut.save')],
      [`${mod} W`, t('info.shortcut.close')],
      [`${mod} ⇧ P`, t('info.shortcut.pin')],
      [`${mod} ⇧ F`, t('info.shortcut.format')],
      [nextErrorKeys, t('problems.next')],
      [previousErrorKeys, t('problems.previous')],
      ['Alt 1…4', t('info.shortcut.left')],
      ['Alt 5…8', t('info.shortcut.bottom')],
    ];
    body.append(
      h('div', { class: 'info-hero' },
        h('span', { class: 'info-mark', html: brandMark(40) }),
        h('div', {}, h('strong', { text: 'Daymark IDE' }), h('small', { text: t('info.version') })),
      ),
      h('p', { class: 'info-text', text: t('info.text') }),
      h('div', { class: 'info-section-title', text: t('info.shortcuts') }),
      h('div', { class: 'shortcut-list' }, ...shortcuts.map(([keys, label]) => h('div', { class: 'shortcut-row' }, h('kbd', { text: keys }), h('span', { text: label })))),
      h('div', { class: 'info-section-title', text: t('info.philosophy') }),
      h('p', { class: 'info-text small', text: t('info.philosophyText') }),
    );
  }

  /* ── Bottom panels ─────────────────────────────────────────────── */

  private renderBottomBody(panel: PanelId, body: HTMLElement, actions: HTMLElement): void {
    if (panel === 'console') { this.renderConsole(body, actions); return; }
    if (panel === 'terminal') { this.renderTerminal(body, actions); return; }
    if (panel === 'problems') { this.renderProblems(body, actions); return; }
    this.renderRun(body);
  }

  private renderConsole(body = this.els.bottomBody, actions = this.els.bottomActions): void {
    const previousInput = body.querySelector<HTMLInputElement>('.console-input');
    const restoreFocus = document.activeElement === previousInput;
    const running = this.pythonRun !== null;
    const inputEnabled = this.state.pythonReady && !running;
    clear(body);
    clear(actions);
    actions.append(
      h('span', {
        class: `console-status ${this.state.pythonReady ? 'ready' : 'idle'}`,
        text: t(running ? 'cap.console.running' : this.state.pythonReady ? 'cap.console.ready' : 'cap.console.off'),
      }),
      this.iconButton('trash', t('cap.console.clear'), () => this.clearConsole()),
    );
    if (running) actions.append(this.iconButton('stop', t('cap.console.stop'), () => this.stopPython()));
    body.classList.add('console-body');
    const output = h('div', { class: 'console-output', role: 'log' });
    for (const line of this.state.consoleLines) {
      output.append(h('div', { class: `console-line ${line.kind}`, text: line.text }));
    }
    const input = h('input', {
      class: 'console-input', placeholder: this.state.pythonReady ? t('cap.console.placeholder') : t('cap.console.placeholderDisabled'),
      disabled: !inputEnabled, value: previousInput?.value,
      'aria-label': t('cap.console.inputAria'),
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void this.runConsoleInput(input); }
      if (event.key === 'ArrowUp') { event.preventDefault(); input.value = this.consoleHistory.at(-1) ?? input.value; }
    });
    const run = h('button', {
      class: 'console-run', title: t('cap.console.run'), disabled: !inputEnabled,
      onclick: () => void this.runConsoleInput(input),
    }, h('span', { html: icon('play', 14) }));
    const prompt = h('div', { class: 'console-prompt' }, h('span', { class: 'console-chevron', text: '>>>' }), input, run);
    body.append(output, prompt);
    requestAnimationFrame(() => { output.scrollTop = output.scrollHeight; });
    if (restoreFocus && inputEnabled) input.focus({ preventScroll: true });
  }

  private consoleHistory: string[] = [];
  private pythonRun: symbol | null = null;

  private async runConsoleInput(input: HTMLInputElement): Promise<void> {
    const code = input.value.trim();
    if (!code || !this.state.pythonReady || this.pythonRun) return;
    this.consoleHistory.push(code);
    if (this.consoleHistory.length > 40) this.consoleHistory.shift();
    input.value = '';
    this.onPythonOutput(`>>> ${code}`, 'in');
    await this.runPythonCode(code);
    if (this.state.bottomPanel === 'console') this.focusConsoleInput();
  }

  private async runPythonCode(code: string, path?: string): Promise<void> {
    if (this.pythonRun) return;
    const run = Symbol();
    this.pythonRun = run;
    if (this.state.bottomPanel === 'console') this.renderConsole();
    try {
      if (!await this.capabilities.enablePython(false) || this.pythonRun !== run) return;
      await this.capabilities.runPython(code, path);
    } catch (error) {
      if (this.pythonRun === run) this.onPythonOutput(error instanceof Error ? error.message : String(error), 'err');
    } finally {
      if (this.pythonRun === run) {
        this.pythonRun = null;
        if (this.state.bottomPanel === 'console') this.renderConsole();
        if (this.state.bottomPanel === 'run') this.renderRun(this.els.bottomBody);
      }
    }
  }

  private stopPython(): void {
    this.pythonRun = null;
    this.capabilities.resetPython(true);
  }

  private clearConsole(): void {
    this.state.consoleLines = [{ text: t('cap.console.cleared'), kind: 'sys' }];
    this.renderConsole();
  }

  private focusConsoleInput(): void {
    this.els.bottomBody.querySelector<HTMLInputElement>('.console-input')?.focus();
  }

  private onPythonOutput(text: string, kind: 'out' | 'err' | 'sys' | 'in'): void {
    const limit = 260;
    const lines = text.replace(/\n$/, '').split('\n').slice(-limit);
    for (const line of lines) this.state.consoleLines.push({ text: line, kind });
    if (this.state.consoleLines.length > limit) this.state.consoleLines.splice(0, this.state.consoleLines.length - limit);
    if (this.state.bottomPanel !== 'console') return;
    const output = this.els.bottomBody.querySelector('.console-output');
    if (!output) return;
    output.append(...lines.map((line) => h('div', { class: `console-line ${kind}`, text: line })));
    while (output.childElementCount > limit) output.firstElementChild?.remove();
    output.scrollTop = output.scrollHeight;
  }

  private onCapabilityChanged(id: string): void {
    if (this.state.rightPanel === 'capabilities') this.renderCapabilities();
    this.renderCapPill();
    if (id === 'python') {
      this.state.pythonReady = this.capabilities.isPythonReady();
      if (this.capabilities.getStatus('python') === 'idle') this.pythonRun = null;
      this.renderStatus();
      if (this.state.bottomPanel === 'console') this.renderConsole();
      if (this.state.bottomPanel === 'run') this.renderRun(this.els.bottomBody);
    }
    if (id === PROJECT_TYPES_CAPABILITY) {
      this.scheduleProjectTypeCheck(0, true);
      this.applyEditorDiagnostics();
      return;
    }
    const tab = this.tabs.active;
    const language = syntaxLanguageFor(tab?.path ?? null);
    if (isAnalysisCapability(id)) {
      if (language === analysisLanguageFromCapability(id)) {
        this.scheduleAnalysis();
        this.applyEditorDiagnostics();
      }
      return;
    }
    if (!tab || !language || id !== syntaxCapabilityId(language)) return;
    this.scheduleSyntaxCheck();
    this.applyEditorDiagnostics();
  }

  private onPythonReady(): void {
    this.openPanel('console');
    this.setStatus(t('cap.console.ready'), 'success');
    this.showToast(t('toast.pythonReady'), 'success');
  }

  private openAgentDialog(): void {
    const project = this.state.project;
    if (project?.kind !== 'local') {
      this.showToast(t('agent.selectFolder'), 'info');
      return;
    }
    this.openGitModal(t('agent.connect'), (body) => {
      const input = h('input', { class: 'field-input', type: 'password', autocomplete: 'off', required: true });
      const error = h('p', { class: 'problem-error', hidden: true, role: 'alert' });
      const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, t('agent.connect'));
      const form = h('form', { class: 'git-form' },
        h('p', { class: 'problem-note', text: t('agent.setup') }),
        h('pre', { class: 'terminal-command' }, h('code', { text: this.capabilities.commandForAgent() })),
        h('button', { type: 'button', class: 'btn btn-ghost small', onclick: () => void this.copyText(this.capabilities.commandForAgent()) }, t('terminal.copy')),
        h('label', { class: 'field' }, h('span', { text: t('agent.token') }), input),
        error,
        submit,
      );
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!input.value.trim()) return;
        submit.disabled = true;
        error.hidden = true;
        try {
          if (await this.attachAgent(project, input.value.trim(), (workspace) =>
            form.isConnected && window.confirm(t('agent.confirm', { path: workspace.path })))) {
            this.closeGitDialog();
          }
        } catch (reason) {
          error.textContent = reason instanceof Error ? reason.message : String(reason);
          error.hidden = false;
        } finally {
          submit.disabled = false;
        }
      });
      body.append(form);
      requestAnimationFrame(() => input.focus());
    });
  }

  private async attachAgent(
    project: ProjectSource, token: string, approve: (workspace: AgentWorkspace) => boolean,
  ): Promise<boolean> {
    if (this.state.project !== project || this.agentConnect) return false;
    const controller = new AbortController();
    this.agentConnect = controller;
    this.capabilities.setAgentState('starting');
    try {
      const { LocalAgentClient } = await import('./services/agent');
      const client = new LocalAgentClient(token);
      const workspace = await client.describe(AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]));
      if (controller.signal.aborted || this.state.project !== project) return false;
      if (workspace.name !== project.name) {
        throw new Error(t('agent.folderMismatch', { folder: workspace.name, project: project.name }));
      }
      if (!approve(workspace)) {
        this.capabilities.setAgentState('idle');
        return false;
      }
      this.localAgent = { client, workspace, token };
      this.saveAgentReconnect(Boolean(this.capabilities.list().find((item) => item.id === 'agent-local')?.autoload));
      this.capabilities.setAgentState('ready');
      this.renderAgentPanels();
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      this.capabilities.setAgentState('error', error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      if (this.agentConnect === controller) this.agentConnect = null;
    }
  }

  private saveAgentReconnect(enabled: boolean): void {
    try {
      const agent = this.localAgent;
      if (enabled && agent && this.state.project) {
        sessionStorage.setItem(AGENT_RECONNECT, JSON.stringify({
          project: this.state.project.id, path: agent.workspace.path, token: agent.token,
        }));
      } else if (!enabled) sessionStorage.removeItem(AGENT_RECONNECT);
    } catch { /* no automatic reconnection when browser storage is unavailable */ }
  }

  private async restoreAgent(): Promise<void> {
    const project = this.state.project;
    if (project?.kind !== 'local' || !this.capabilities.list().find((item) => item.id === 'agent-local')?.autoload) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(AGENT_RECONNECT) ?? 'null') as
        { project: string; path: string; token: string } | null;
      if (saved?.project === project.id && saved.token) {
        await this.attachAgent(project, saved.token, (workspace) => workspace.path === saved.path);
      }
    } catch { /* the capability card reports connection errors */ }
  }

  private clearAgent(forget = false): void {
    this.agentConnect?.abort();
    this.agentRun?.abort();
    if (this.searchMode === 'agent') this.stopProjectSearch();
    this.agentConnect = this.agentRun = null;
    this.localAgent = null;
    this.agentOutput = [];
    this.agentDiagnostics.clear();
    if (forget) this.saveAgentReconnect(false);
    if (this.capabilities.getStatus('agent-local') !== 'idle') this.capabilities.setAgentState('idle');
    if (forget) this.renderAgentPanels();
  }

  private renderAgentPanels(): void {
    if (this.state.leftPanel === 'search' && this.searchMode === 'agent') this.renderSearchPanel(this.els.leftBody);
    const panel = this.state.bottomPanel;
    if (panel === 'run' || panel === 'terminal' || panel === 'problems') this.renderPanel(panel);
  }

  private async runAgentTool(tool: AgentTool): Promise<void> {
    const agent = this.localAgent;
    if (this.agentRun || !agent?.workspace.tools[tool]) return;
    const controller = new AbortController();
    this.agentRun = controller;
    this.agentOutput = [];
    this.agentDiagnostics.delete(tool);
    this.openPanel('terminal');
    const title = AGENT_TOOLS.find((item) => item.id === tool)!.title;
    try {
      if (!await this.flushDirty()) throw new Error(t('agent.runSave'));
      controller.signal.throwIfAborted();
      this.appendAgentOutput(t('agent.runStarted', { tool: t(title) }), 'sys');
      const result = await agent.client.run(tool, ({ text, kind }) => {
        if (this.agentRun === controller) this.appendAgentOutput(text, kind);
      }, controller.signal);
      if (this.agentRun !== controller) return;
      this.agentDiagnostics.set(tool, result.diagnostics);
      this.appendAgentOutput(result.exitCode === null ? t('agent.runInterrupted')
        : t('agent.runExit', { code: result.exitCode }), result.exitCode === 0 ? 'sys' : 'err');
    } catch (error) {
      if (this.agentRun === controller) {
        if (controller.signal.aborted) this.appendAgentOutput(t('agent.runCancelled'), 'sys');
        else this.appendAgentOutput(error instanceof Error ? error.message : String(error), 'err');
      }
    } finally {
      if (this.agentRun === controller) {
        this.agentRun = null;
        this.applyEditorDiagnostics();
        const panel = this.state.bottomPanel;
        if (panel === 'run' || panel === 'terminal' || panel === 'problems') this.renderPanel(panel);
      }
    }
  }

  private appendAgentOutput(text: string, kind: 'out' | 'err' | 'sys'): void {
    const limit = 300;
    const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
      .slice(-limit).map((line) => ({ text: line, kind }));
    this.agentOutput = [...this.agentOutput, ...lines].slice(-limit);
    if (this.state.bottomPanel !== 'terminal') return;
    const output = this.els.bottomBody.querySelector('.console-output');
    if (!output) return;
    output.append(...lines.map((line) => h('div', { class: `console-line ${kind}`, text: line.text })));
    while (output.childElementCount > limit) output.firstElementChild?.remove();
    output.scrollTop = output.scrollHeight;
  }

  private renderTerminal(body: HTMLElement, actions: HTMLElement): void {
    clear(body);
    clear(actions);
    if (!this.localAgent) {
      body.append(this.emptyState('terminal', t('agent.output'), t('agent.outputEmpty')));
      actions.append(h('button', { class: 'btn btn-primary small', onclick: () => this.openAgentDialog() }, t('agent.connect')));
      return;
    }
    if (this.agentRun) {
      actions.append(h('button', { class: 'btn btn-ghost small', onclick: () => this.agentRun?.abort() }, t('agent.runStop')));
    }
    if ([...this.agentDiagnostics.values()].some((issues) => issues.length)) {
      actions.append(h('button', { class: 'btn btn-ghost small', onclick: () => this.openPanel('problems') }, t('rail.problems')));
    }
    actions.append(h('button', { class: 'btn btn-ghost small', onclick: () => this.openPanel('run') }, t('rail.run')));
    const output = h('div', { class: 'console-output agent-output', role: 'log', 'aria-label': t('agent.output') },
      ...this.agentOutput.map((line) => h('div', { class: `console-line ${line.kind}`, text: line.text })));
    if (!this.agentOutput.length && !this.agentRun) {
      output.append(h('div', { class: 'console-line sys', text: t('agent.outputEmpty') }));
    }
    body.append(output);
    requestAnimationFrame(() => { output.scrollTop = output.scrollHeight; });
  }

  private refreshFileTools(): void {
    if (this.state.rightPanel === 'capabilities') this.renderCapabilities();
    if (this.state.bottomPanel === 'run') this.renderRun(this.els.bottomBody);
    this.scheduleSyntaxCheck();
    this.scheduleAnalysis();
    this.applyEditorDiagnostics();
  }

  private scheduleSyntaxCheck(delay = 0): void {
    window.clearTimeout(this.syntaxTimer);
    const revision = ++this.syntaxRevision;
    const hadResult = this.syntaxResult !== null;
    this.syntaxResult = null;
    if (this.state.bottomPanel === 'problems' && (hadResult || delay === 0)) {
      this.renderProblems(this.els.bottomBody, this.els.bottomActions);
    }
    const tab = this.tabs.active;
    const language = syntaxLanguageFor(tab?.path ?? null);
    if (!tab || !language || this.diffOpen || !this.editor.isShowing(tab) || this.capabilities.getStatus(syntaxCapabilityId(language)) !== 'ready') return;
    this.syntaxTimer = window.setTimeout(() => void this.checkSyntax(tab, language, revision), delay);
  }

  private async checkSyntax(tab: Tab, language: FileSyntaxLanguage, revision: number): Promise<void> {
    try {
      const issues = language === 'php' || language === 'python'
        ? await this.capabilities.checkSyntax(language, this.editor.getValue())
        : this.editor.getJavaScriptSyntaxDiagnostics(tab, t('problems.syntaxError'));
      if (revision !== this.syntaxRevision || this.tabs.active !== tab) return;
      if (issues === null) {
        this.syntaxTimer = window.setTimeout(() => void this.checkSyntax(tab, language, revision), 120);
        return;
      }
      this.syntaxResult = { tab, issues };
      this.applyEditorDiagnostics();
      if (this.state.bottomPanel === 'problems') this.renderProblems(this.els.bottomBody, this.els.bottomActions);
    } catch {
      // A stopped or failed worker updates its capability status and invalidates this revision.
    }
  }

  private scheduleAnalysis(delay = 0): void {
    window.clearTimeout(this.analysisTimer);
    const revision = ++this.analysisRevision;
    const hadResult = this.analysisResult !== null;
    this.analysisResult = null;
    const tab = this.tabs.active;
    const language = analysisLanguageFor(tab?.path ?? null);
    if (!hadResult && !language) return;
    if (this.state.bottomPanel === 'problems' && (hadResult || delay === 0)) {
      this.renderProblems(this.els.bottomBody, this.els.bottomActions);
    }
    if (!tab || !language || this.diffOpen || !this.editor.isShowing(tab)
      || this.capabilities.getStatus(analysisCapabilityId(language)) !== 'ready') return;
    this.analysisTimer = window.setTimeout(() => void this.checkAnalysis(tab, language, revision), delay);
  }

  private async checkAnalysis(tab: Tab, language: SyntaxLanguage, revision: number): Promise<void> {
    await this.analysisJobs.get(language)?.catch(() => undefined);
    if (revision !== this.analysisRevision || this.tabs.active !== tab || !this.editor.isShowing(tab)) return;
    const { doc } = this.editor.view.state;
    const job = this.capabilities.checkAnalysis(language, doc.toString(), tab.path);
    this.analysisJobs.set(language, job);
    try {
      const issues = await job;
      if (revision !== this.analysisRevision || this.tabs.active !== tab || !this.editor.isShowing(tab)
        || this.editor.view.state.doc !== doc) return;
      this.analysisResult = { tab, issues };
      this.applyEditorDiagnostics();
      if (this.state.bottomPanel === 'problems') this.renderProblems(this.els.bottomBody, this.els.bottomActions);
    } catch {
      // The capability reports worker failures and invalidates the current revision.
    } finally {
      if (this.analysisJobs.get(language) === job) this.analysisJobs.delete(language);
    }
  }

  private scheduleProjectTypeCheck(delay = 0, refreshDependencies = false): void {
    const wasPending = Boolean(this.projectTypeController);
    window.clearTimeout(this.projectTypeTimer);
    this.projectTypeController?.abort();
    this.projectTypeController = undefined;
    this.projectTypeResult = null;
    this.projectTypeError = '';
    const project = this.state.project;
    const status = this.capabilities.getStatus(PROJECT_TYPES_CAPABILITY);
    if (project && (refreshDependencies || status === 'idle')) this.projectTypeInput?.clearTypeScriptInputCache(project);
    if (project && status === 'ready') {
      const controller = new AbortController();
      this.projectTypeController = controller;
      this.projectTypeTimer = window.setTimeout(() => void this.runProjectTypeCheck(project, controller, refreshDependencies), delay);
    }
    if (this.state.bottomPanel === 'problems' && (delay === 0 || !wasPending)) {
      this.renderProblems(this.els.bottomBody, this.els.bottomActions);
    }
  }

  private async runProjectTypeCheck(project: ProjectSource, controller: AbortController, refreshDependencies: boolean): Promise<void> {
    // The compiler worker handles one project snapshot at a time.
    await this.projectTypeJob?.catch(() => undefined);
    const { signal } = controller;
    if (signal.aborted) return;

    const job = this.collectProjectTypeResult(project, signal, refreshDependencies);
    this.projectTypeJob = job;
    try {
      const result = await job;
      if (!signal.aborted) this.projectTypeResult = result;
    } catch (error) {
      if (!signal.aborted) this.projectTypeError = error instanceof Error ? error.message : String(error);
    } finally {
      if (this.projectTypeJob === job) this.projectTypeJob = null;
      if (!signal.aborted) {
        this.projectTypeController = undefined;
        this.applyEditorDiagnostics();
        if (this.state.bottomPanel === 'problems') this.renderProblems(this.els.bottomBody, this.els.bottomActions);
      }
    }
  }

  private async collectProjectTypeInputs(project: ProjectSource, signal: AbortSignal, refreshDependencies = false) {
    this.projectTypeInput ??= await import('./services/project-typescript-input');
    signal.throwIfAborted();
    const overlays = new Map<string, string>();
    for (const tab of this.tabs.tabs) {
      if (tab.state && isTypeScriptInput(tab.path)) overlays.set(tab.path, tab.state.doc.toString());
    }
    return this.projectTypeInput.collectTypeScriptInputs(project, overlays, signal, refreshDependencies);
  }

  private async collectProjectTypeResult(project: ProjectSource, signal: AbortSignal, refreshDependencies: boolean): Promise<ProjectTypeResult> {
    const { files, skipped } = await this.collectProjectTypeInputs(project, signal, refreshDependencies);
    signal.throwIfAborted();
    // CodeMirror represents every line break as one UTF-16 code unit, including in files opened later.
    const inputs = new Map(files.map(([path, source]) => [path, source.replace(/\r\n?/g, '\n')]));
    const diagnostics = await this.capabilities.checkProjectTypes([...inputs]);
    signal.throwIfAborted();
    const byPath = new Map<string, ProjectTypeDiagnostic[]>();
    const fixSources = new Map<string, string>();
    for (const diagnostic of diagnostics) {
      const path = diagnostic.path ?? '';
      const entries = byPath.get(path);
      if (entries) entries.push(diagnostic);
      else byPath.set(path, [diagnostic]);
      const source = diagnostic.fixes?.length ? inputs.get(path) : undefined;
      if (source !== undefined) fixSources.set(path, source);
    }
    return { byPath, fixSources, skipped };
  }

  private currentSyntaxIssues(tab: Tab): SyntaxIssue[] {
    const compilerIssues = this.projectTypeResult?.byPath.get(tab.path);
    if (this.syntaxResult?.tab !== tab || compilerIssues?.some((issue) => issue.syntax)) return [];
    return this.syntaxResult.issues;
  }

  private applyEditorDiagnostics(): void {
    const tab = this.tabs.active;
    if (!tab || this.diffOpen || !this.editor.isShowing(tab)) return;
    const issues = [...this.currentSyntaxIssues(tab)];
    if (this.analysisResult?.tab === tab) issues.push(...this.analysisResult.issues);
    const compiler = this.projectTypeResult;
    const fixSource = compiler?.fixSources.get(tab.path);
    const currentFixes = fixSource !== undefined && fixSource === this.editor.getValue();
    for (const issue of compiler?.byPath.get(tab.path) ?? []) {
      if (issue.line !== undefined && issue.column !== undefined) {
        issues.push({
          ...issue, line: issue.line, column: issue.column, rule: `TS${issue.code}`,
          fixes: currentFixes ? issue.fixes : undefined,
        });
      }
    }
    for (const group of this.agentDiagnostics.values()) {
      issues.push(...group.filter((issue) => issue.path === tab.path));
    }
    this.editor.setSyntaxDiagnostics(tab, issues);
  }

  private renderProblems(body: HTMLElement, actions: HTMLElement): void {
    clear(body);
    clear(actions);
    const tab = this.tabs.active;
    const project = this.state.project;
    const agentIssues = this.renderAgentProblems(body);
    const hasAnalysis = tab && !this.diffOpen && this.renderBrowserAnalysisProblems(tab, body);
    const typeStatus = this.capabilities.getStatus(PROJECT_TYPES_CAPABILITY);
    if (project && typeStatus !== 'idle') {
      const syntaxIssues = tab && !this.diffOpen ? this.currentSyntaxIssues(tab) : [];
      if (tab && syntaxIssues.length) {
        body.append(this.renderProblemList(tab.name, syntaxIssues, (line, column, issue) => this.editor.goToProblem(line, column, issue)));
      }
      this.renderProjectTypeProblems(project, body, actions);
      return;
    }
    const language = syntaxLanguageFor(tab?.path ?? null);
    if (!tab || !language || this.diffOpen) {
      if (!agentIssues) body.append(this.emptyState('file-code', t('problems.noFileTitle'), t('problems.noFileText')));
      return;
    }
    const status = this.capabilities.getStatus(syntaxCapabilityId(language));
    if (status !== 'ready') {
      if (agentIssues || hasAnalysis) return;
      const key = status === 'error' ? 'problems.failed' : status === 'starting' ? 'problems.loading' : 'problems.disabled';
      body.append(this.emptyState('zap', t(key), t('problems.capabilitiesText')));
      actions.append(h('button', {
        class: 'btn btn-ghost small', onclick: () => this.openPanel('capabilities'),
      }, t('rail.capabilities')));
      return;
    }
    if (this.syntaxResult?.tab !== tab) {
      const key = this.editor.isShowing(tab) ? 'problems.checking'
        : this.editor.isLoading(tab) ? 'problems.waitingForFile' : 'problems.fileUnavailable';
      body.append(h('div', { class: 'problem-status', role: 'status', text: t(key) }));
      return;
    }
    const { issues } = this.syntaxResult;
    if (!issues.length) {
      if (!agentIssues && !hasAnalysis) body.append(this.emptyState('check', t('problems.emptyTitle'), t('problems.emptyText', { file: tab.name })));
      return;
    }
    body.append(this.renderProblemList(tab.name, issues, (line, column, issue) => this.editor.goToProblem(line, column, issue)));
  }

  private renderBrowserAnalysisProblems(tab: Tab, body: HTMLElement): boolean {
    const language = analysisLanguageFor(tab.path);
    if (!language) return false;
    const status = this.capabilities.getStatus(analysisCapabilityId(language));
    if (status === 'idle') return false;
    const name = t(language === 'php' ? 'cap.name.mago' : 'cap.name.ruff');
    const section = h('section', { class: 'project-problems', 'aria-label': name },
      h('div', { class: 'problem-section-title', text: name }));
    body.append(section);
    const issues = this.analysisResult?.tab === tab ? this.analysisResult.issues : null;
    if (issues?.length) {
      section.append(this.renderProblemList(tab.name, issues, (line, column, issue) => this.editor.goToProblem(line, column, issue)));
      return true;
    }
    const text = status === 'error'
      ? t('cap.detail.syntaxError', { message: this.capabilities.getAnalysisError(language) })
      : status === 'starting' ? t('problems.analysisLoading')
      : issues ? t('problems.analysisClean')
      : this.editor.isShowing(tab) ? t('problems.analysisChecking')
      : this.editor.isLoading(tab) ? t('problems.waitingForFile') : t('problems.fileUnavailable');
    section.append(h('div', { class: status === 'error' ? 'problem-status problem-error' : 'problem-status', role: 'status', text }));
    return true;
  }

  private renderAgentProblems(body: HTMLElement): boolean {
    const files = new Map<string, AgentDiagnostic[]>();
    for (const diagnostics of this.agentDiagnostics.values()) {
      for (const issue of diagnostics) {
        const issues = files.get(issue.path);
        if (issues) issues.push(issue);
        else files.set(issue.path, [issue]);
      }
    }
    if (!files.size) return false;
    const section = h('section', { class: 'project-problems', 'aria-label': t('agent.problems') },
      h('div', { class: 'problem-section-title', text: t('agent.problems') }));
    for (const [path, issues] of files) {
      section.append(this.renderProblemList(path, issues, (line, column, issue) => void this.goToProjectProblem(path, line, column, issue)));
    }
    body.append(section);
    return true;
  }

  private renderProjectTypeProblems(project: ProjectSource, body: HTMLElement, actions: HTMLElement): void {
    const status = this.capabilities.getStatus(PROJECT_TYPES_CAPABILITY);
    const section = h('section', { class: 'project-problems', 'aria-label': t('problems.projectLabel') },
      h('div', { class: 'problem-section-title', text: t('problems.projectLabel') }));
    body.append(section);
    if (status === 'ready') {
      actions.append(h('button', {
        class: 'btn btn-ghost small', disabled: Boolean(this.projectTypeController),
        onclick: () => { this.scheduleProjectTypeCheck(0, true); this.applyEditorDiagnostics(); },
      }, icon('refresh', 13), t('problems.recheck')));
    } else if (status === 'error') {
      actions.append(h('button', {
        class: 'btn btn-ghost small', onclick: () => void this.capabilities.enableProjectTypes(),
      }, t('cap.button.retry')));
    }

    if (project.kind === 'github') {
      section.append(h('p', { class: 'problem-note', text: t('problems.projectRemoteSources') }));
    }
    const error = status === 'error' ? this.capabilities.getProjectTypesError() : this.projectTypeError;
    if (error) {
      section.append(h('div', { class: 'problem-status problem-error', role: 'status', text: t('problems.projectError', { message: error }) }));
      return;
    }
    const result = this.projectTypeResult;
    if (!result) {
      section.append(h('div', { class: 'problem-status', role: 'status', text: t('problems.projectChecking') }));
      return;
    }
    if (result.skipped.length) {
      section.append(h('details', { class: 'problem-group problem-skipped' },
        h('summary', { text: t('problems.projectWarnings', { count: result.skipped.length }) }),
        h('p', { class: 'problem-note', text: t('problems.projectSources') }),
        h('pre', { text: result.skipped.join('\n') }),
      ));
    }
    if (!result.byPath.size) {
      if (!result.skipped.length) section.append(h('div', { class: 'problem-status', role: 'status', text: t('problems.projectClean') }));
      return;
    }
    const activePath = this.tabs.activePath;
    const paths = new Set(project.files);
    const groups = [...result.byPath].sort(([a], [b]) => Number(b === activePath) - Number(a === activePath) || a.localeCompare(b));
    groups.forEach(([path, issues], index) => {
      const label = path || t('problems.projectLabel');
      const group = h('details', { class: 'problem-group', open: index === 0 },
        h('summary', {}, h('span', { text: label }), h('small', { text: String(issues.length) })));
      const navigate = paths.has(path)
        ? (line: number, column: number, issue: ProblemTarget) => void this.goToProjectProblem(path, line, column, issue)
        : undefined;
      const populate = () => group.append(this.renderProblemList(path ? basename(path) : label, issues, navigate));
      if (group.open) populate();
      else group.addEventListener('toggle', populate, { once: true });
      section.append(group);
    });
  }

  private renderProblemList(
    label: string, issues: readonly (SyntaxIssue | ProjectTypeDiagnostic)[],
    navigate?: (line: number, column: number, issue: ProblemTarget) => void,
  ): HTMLElement {
    const list = h('ul', { class: 'problem-list', 'aria-label': label });
    for (const issue of issues) {
      const location = issue.line === undefined ? label : `${label}:${issue.line}:${issue.column ?? 1}`;
      const rule = 'code' in issue ? `TS${issue.code}` : issue.rule;
      const message = rule ? `${rule} ${issue.message}` : issue.message;
      const warning = 'severity' in issue && issue.severity === 'warning';
      const className = warning ? 'problem-row is-warning' : 'problem-row';
      const severity = t(warning ? 'problems.severityWarning' : 'problems.severityError');
      const accessibleLabel = `${severity}. ${location}. ${message}`;
      const row = navigate
        ? h('button', {
          type: 'button', class: className, 'aria-label': accessibleLabel,
          onclick: () => navigate(issue.line ?? 1, issue.column ?? 1, { message: issue.message, rule }),
        })
        : h('div', { class: className });
      row.append(
        h('span', { class: 'problem-icon', html: icon('warning', 14), title: severity, 'aria-hidden': 'true' }),
        h('span', { class: 'problem-location', text: location }),
        h('span', { class: 'problem-message', text: message }),
      );
      list.append(h('li', {}, row));
    }
    return list;
  }

  private async goToProjectProblem(path: string, line: number, column: number, issue?: ProblemTarget): Promise<void> {
    const project = this.state.project;
    if (project) await this.goToProjectLocation(project, { path, line, column }, undefined, issue);
  }

  private async goToProjectLocation(
    project: ProjectSource, { path, line, column }: ProjectCodeLocation, canOpen = () => true, issue?: ProblemTarget,
  ): Promise<boolean> {
    try {
      if (!project.files.includes(path) && !this.tabs.tabs.some((tab) => tab.path === path)
        && !await project.revealFile?.(path)) {
        if (this.state.project === project && canOpen()) this.showToast(t('error.fileNotFound', { path }), 'info');
        return false;
      }
    } catch (error) {
      if (this.state.project === project && canOpen()) this.showToast(error instanceof Error ? error.message : String(error), 'error');
      return false;
    }
    if (this.state.project !== project || !canOpen()) return false;
    if (this.diffOpen) this.closeDiff();
    this.expandTo(path);
    if (project.files.includes(path)) await this.openFile(path, false);
    else this.tabs.activate(path);
    await this.editorLoad;
    const tab = this.tabs.active;
    if (this.state.project !== project || this.diffOpen || tab?.path !== path || !this.editor.isShowing(tab)) return false;
    if (issue) this.editor.goToProblem(line, column, issue);
    else this.editor.goToLine(line, column);
    return true;
  }

  private canGoToDefinition(tab: Tab | null): tab is Tab {
    return Boolean(tab && !this.diffOpen && syntaxLanguageFor(tab.path) === 'typescript' && this.editor.isShowing(tab));
  }

  private async goToDefinition(): Promise<void> {
    const project = this.state.project;
    const tab = this.tabs.active;
    if (!project || !this.canGoToDefinition(tab)) return;

    this.definitionLookup?.abort();
    const lookup = new AbortController();
    this.definitionLookup = lookup;
    const { signal } = lookup;
    const { doc, selection } = this.editor.view.state;
    const offset = selection.main.head;
    const line = doc.lineAt(offset);
    const origin = { path: tab.path, line: line.number, column: offset - line.from + 1 };
    const canOpen = () => !signal.aborted && this.state.project === project && this.tabs.active === tab
      && this.canGoToDefinition(tab) && this.editor.view.state.doc === doc && this.editor.view.state.selection.main.head === offset;

    try {
      const { files } = await this.collectProjectTypeInputs(project, signal);
      if (!canOpen()) return;
      const definitions = await this.capabilities.findProjectDefinitions(files, origin.path, offset, signal);
      if (!canOpen()) return;
      if (!definitions.length) {
        this.showToast(t('navigation.noDefinition'), 'info');
        return;
      }
      if (await this.goToProjectLocation(project, definitions[0], canOpen)) {
        if (this.definitionHistory?.project !== project) this.definitionHistory = { project, locations: [] };
        this.definitionHistory.locations.push(origin);
      }
    } catch (error) {
      if (canOpen()) this.showToast(t('navigation.definitionError', { message: error instanceof Error ? error.message : String(error) }), 'error');
    } finally {
      if (this.definitionLookup === lookup) this.definitionLookup = undefined;
    }
  }

  private async goBackFromDefinition(): Promise<void> {
    const history = this.definitionHistory;
    if (!history || history.project !== this.state.project) return;
    this.definitionLookup?.abort();
    const location = history.locations.pop();
    if (location) await this.goToProjectLocation(history.project, location);
  }

  private goToError(direction: 1 | -1): boolean {
    const tab = this.tabs.active;
    return Boolean(tab && !this.diffOpen && this.editor.goToError(tab, direction));
  }

  private renderRun(body: HTMLElement): void {
    clear(body);
    const active = this.tabs.active;
    const pythonFile = active && extname(active.path) === 'py' ? active : null;
    const cards = [
      {
        icon: 'play', title: t('run.currentTitle'), disabled: !pythonFile || Boolean(this.pythonRun),
        note: pythonFile ? t('run.currentPythonNote', { file: pythonFile.name }) : t('run.selectPython'),
        run: () => void this.runCurrentFile(),
      },
      { icon: 'python', title: t('run.pythonTitle'), note: t('run.pythonNote'), run: () => void this.capabilities.enablePython() },
      ...(this.localAgent
        ? AGENT_TOOLS.filter(({ id }) => this.localAgent!.workspace.tools[id]).map(({ id, icon: toolIcon, title, note }) => ({
          icon: toolIcon, title: t(title), note: t(note), disabled: Boolean(this.agentRun),
          run: () => void this.runAgentTool(id),
        }))
        : [{ icon: 'server', title: t('agent.connect'), note: t('run.agentNote'), run: () => this.openAgentDialog() }]),
    ];
    body.append(
      h('div', { class: 'run-grid' }, ...cards.map((card) => h('button', { class: 'run-card', onclick: card.run, disabled: card.disabled },
        h('span', { class: 'run-icon', html: icon(card.icon, 18) }),
        h('span', { class: 'run-copy' }, h('strong', { text: card.title }), h('small', { text: card.note })),
        h('span', { class: 'run-arrow', html: icon('chevron-right', 13) }),
      ))),
    );
  }

  private async runCurrentFile(): Promise<void> {
    const tab = this.tabs.active;
    if (!tab || extname(tab.path) !== 'py' || this.pythonRun) return;
    if (this.editor.isLoading(tab)) await this.editorLoad;
    if (this.tabs.active !== tab || !this.editor.isShowing(tab) || this.pythonRun) return;
    const code = this.editor.getValue();
    this.openPanel('console');
    this.onPythonOutput(t('run.startingFile', { file: tab.path }), 'sys');
    await this.runPythonCode(code, tab.path);
  }

  private emptyState(iconName: string, title: string, text: string): HTMLElement {
    return h('div', { class: 'empty-state' },
      h('div', { class: 'empty-icon', html: icon(iconName, 22) }),
      h('strong', { text: title }),
      h('p', { text }),
    );
  }

  /* ── Command palette ───────────────────────────────────────────── */

  private openPalette(): void {
    this.closePopover();
    this.state.paletteOpen = true;
    const layer = h('div', { class: 'overlay-layer palette-layer', onclick: (event: MouseEvent) => {
      if (event.target === layer) this.closePopover();
    } });
    const dialog = h('div', { class: 'palette', role: 'dialog', 'aria-label': t('palette.aria') });
    const input = h('input', { class: 'palette-input', placeholder: t('palette.placeholder'), 'aria-label': t('palette.placeholder') });
    const list = h('div', { class: 'palette-list' });
    dialog.append(
      h('div', { class: 'palette-search' }, h('span', { class: 'palette-search-icon', html: icon('search', 17) }), input, h('kbd', { class: 'kbd', text: 'Esc' })),
      list,
      h('div', { class: 'palette-footer' }, h('span', { text: t('palette.select') }), h('span', { text: t('palette.open') }), h('span', { text: t('palette.close') })),
    );
    layer.append(dialog);
    this.overlay.append(layer);
    this.palette = layer;
    this.buildPaletteItems();

    const draw = () => {
      const query = input.value.trim().toLowerCase();
      clear(list);
      const filtered = this.paletteItems.filter((item) => !query || item.label.toLowerCase().includes(query) || item.hint?.toLowerCase().includes(query));
      this.paletteIndex = Math.max(0, Math.min(this.paletteIndex, Math.max(0, filtered.length - 1)));
      let group = '';
      filtered.slice(0, 40).forEach((item, index) => {
        if (item.group !== group) {
          group = item.group;
          list.append(h('div', { class: 'palette-group-title', text: t(group === 'files' ? 'palette.group.files' : 'palette.group.commands') }));
        }
        list.append(h('button', {
          class: `palette-item${index === this.paletteIndex ? ' selected' : ''}`,
          dataset: { index: String(index) },
          onclick: () => { this.paletteIndex = index; this.runPaletteItem(); },
          onmouseenter: () => {
            this.paletteIndex = index;
            list.querySelectorAll('.palette-item').forEach((itemEl) => itemEl.classList.remove('selected'));
            list.querySelectorAll<HTMLElement>('.palette-item')[index]?.classList.add('selected');
          },
        },
          h('span', { class: 'palette-item-icon', html: icon(item.icon, 15) }),
          h('span', { class: 'palette-item-copy' }, h('span', { text: item.label }), item.hint ? h('small', { text: item.hint }) : null),
          h('span', { class: 'palette-item-group', text: t(item.group === 'files' ? 'palette.tag.file' : 'palette.tag.command') }),
        ));
      });
      if (!filtered.length) list.append(h('div', { class: 'palette-empty', text: t('palette.empty') }));
      const selected = list.querySelector<HTMLElement>('.palette-item.selected');
      selected?.scrollIntoView({ block: 'nearest' });
    };

    input.addEventListener('input', () => { this.paletteIndex = 0; draw(); });
    input.addEventListener('keydown', (event) => {
      const items = this.paletteItems.filter((item) => {
        const q = input.value.trim().toLowerCase();
        return !q || item.label.toLowerCase().includes(q) || item.hint?.toLowerCase().includes(q);
      }).slice(0, 40);
      if (event.key === 'ArrowDown') { event.preventDefault(); this.paletteIndex = Math.min(items.length - 1, this.paletteIndex + 1); draw(); }
      if (event.key === 'ArrowUp') { event.preventDefault(); this.paletteIndex = Math.max(0, this.paletteIndex - 1); draw(); }
      if (event.key === 'Enter') { event.preventDefault(); this.runPaletteItem(); }
      if (event.key === 'Escape') { event.preventDefault(); this.closePopover(); }
    });
    draw();
    setTimeout(() => input.focus(), 20);
  }

  private buildPaletteItems(): void {
    const project = this.state.project;
    const active = this.tabs.active;
    const commands: PaletteItem[] = [
      { id: 'project', label: t('command.openProject'), icon: 'folder', group: 'commands', run: () => this.openProjectMenu() },
      { id: 'github', label: t('command.openGithub'), icon: 'github', group: 'commands', run: () => this.openProjectMenu('github') },
      { id: 'folder', label: t('command.openFolder'), icon: 'folder-open', group: 'commands', run: () => void this.openLocalProject() },
      { id: 'demo', label: t('command.openDemo'), icon: 'play', group: 'commands', run: () => void this.openDemoProject() },
      { id: 'save', label: t('command.save'), hint: `${mod} S`, icon: 'download', group: 'commands', run: () => void this.saveActive() },
      { id: 'format', label: t('command.format'), hint: `${mod} ⇧ F`, icon: 'sparkles', group: 'commands', run: () => void this.formatActive() },
      { id: 'close', label: t('command.closeTab'), hint: `${mod} W`, icon: 'close', group: 'commands', run: () => active ? void this.closeTab(active.path) : undefined },
      { id: 'pin', label: active?.pinned ? t('command.unpinTab') : t('command.pinTab'), hint: `${mod} ⇧ P`, icon: 'pin', group: 'commands', run: () => this.togglePinActive() },
      { id: 'caps', label: t('command.showCapabilities'), hint: 'Alt 4', icon: 'zap', group: 'commands', run: () => this.openPanel('capabilities') },
      { id: 'console', label: t('command.showConsole'), hint: 'Alt 5', icon: 'code', group: 'commands', run: () => this.openPanel('console') },
      { id: 'terminal', label: t('command.showTerminal'), hint: 'Alt 6', icon: 'terminal', group: 'commands', run: () => this.openPanel('terminal') },
      { id: 'files', label: t('command.showFiles'), hint: 'Alt 1', icon: 'folder', group: 'commands', run: () => this.openPanel('files') },
      { id: 'next-error', label: t('problems.next'), hint: nextErrorKeys, icon: 'arrow-down', group: 'commands', run: () => { this.goToError(1); } },
      { id: 'previous-error', label: t('problems.previous'), hint: previousErrorKeys, icon: 'arrow-up', group: 'commands', run: () => { this.goToError(-1); } },
      { id: 'theme-system', label: t('command.themeSystem'), hint: this.themeLabel('system', this.theme.resolved), icon: 'monitor', group: 'commands', run: () => this.setTheme('system') },
      { id: 'theme-light', label: t('command.themeLight'), icon: 'sun', group: 'commands', run: () => this.setTheme('light') },
      { id: 'theme-dark', label: t('command.themeDark'), icon: 'moon', group: 'commands', run: () => this.setTheme('dark') },
      { id: 'language-system', label: t('command.languageSystem'), hint: LOCALE_LABELS[i18n.resolvedFromSystem], icon: 'monitor', group: 'commands', run: () => this.setLanguage('system') },
      { id: 'language-en', label: t('command.languageEnglish'), icon: 'globe', group: 'commands', run: () => this.setLanguage('en') },
      { id: 'language-ru', label: t('command.languageRussian'), icon: 'globe', group: 'commands', run: () => this.setLanguage('ru') },
      { id: 'language-zh', label: t('command.languageChinese'), icon: 'globe', group: 'commands', run: () => this.setLanguage('zh-CN') },
    ];
    if (this.canGoToDefinition(active)) {
      commands.push({ id: 'definition', label: t('navigation.definition'), hint: definitionKeys, icon: 'link', group: 'commands', run: () => this.goToDefinition() });
    }
    const history = this.definitionHistory;
    if (history && history.project === project && history.locations.length) {
      commands.push({ id: 'navigation-back', label: t('navigation.back'), hint: navigationBackKeys, icon: 'clock', group: 'commands', run: () => this.goBackFromDefinition() });
    }
    if (this.state.installAvailable) {
      commands.push({ id: 'install', label: t('command.install'), icon: 'download', group: 'commands', run: () => void this.installPwa() });
    }
    if (this.state.updateAvailable) {
      commands.push({ id: 'update', label: t('command.update'), icon: 'refresh', group: 'commands', run: () => this.applyAvailableUpdate() });
    }
    const files: PaletteItem[] = (project?.files ?? []).map((path) => ({
      id: `file:${path}`,
      label: basename(path),
      hint: dirname(path) || '/',
      icon: 'file',
      group: 'files',
      run: () => void this.openFile(path, false),
    }));
    this.paletteItems = [...commands, ...files];
  }

  private runPaletteItem(): void {
    const input = this.palette?.querySelector<HTMLInputElement>('.palette-input');
    const q = input?.value.trim().toLowerCase() ?? '';
    const items = this.paletteItems.filter((item) => !q || item.label.toLowerCase().includes(q) || item.hint?.toLowerCase().includes(q)).slice(0, 40);
    const item = items[this.paletteIndex];
    if (!item) return;
    this.closePopover();
    try { void item.run(); } catch (error) { this.showToast(error instanceof Error ? error.message : String(error), 'error'); }
  }

  /* ── Context menu, toasts, actions ─────────────────────────────── */

  private showContextMenu(x: number, y: number, actions: MenuAction[]): void {
    this.closePopover();
    const layer = h('div', { class: 'overlay-layer context-layer', onclick: (event: MouseEvent) => {
      if (event.target === layer) this.closePopover();
    } });
    const menu = h('div', { class: 'context-menu', role: 'menu' });
    menu.style.left = `${Math.min(x, window.innerWidth - 250)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - actions.length * 34 - 20)}px`;
    for (const action of actions) {
      menu.append(h('button', {
        class: `context-item${action.danger ? ' danger' : ''}`,
        onclick: () => { this.closePopover(); void action.run(); },
      },
        h('span', { class: 'context-icon', html: icon(action.icon, 14) }),
        h('span', { class: 'context-label', text: action.label }),
        action.hint ? h('span', { class: 'context-hint', text: action.hint }) : null,
      ));
    }
    layer.append(menu);
    this.overlay.append(layer);
    this.popover = layer;
  }

  private async copyText(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      this.showToast(t('common.copied'), 'success');
    } catch {
      this.showToast(t('common.copyFailed'), 'error');
    }
  }

  private showToast(text: string, kind: ToastKind = 'info', action?: { label: string; run: () => void }): void {
    const item: ToastItem = { id: ++this.toastId, text, kind, action };
    this.toasts.push(item);
    const element = h('div', { class: `toast ${kind}`, dataset: { id: String(item.id) } },
      h('span', { class: 'toast-icon', html: icon(kind === 'success' ? 'check' : kind === 'error' ? 'warning' : 'info', 15) }),
      h('span', { class: 'toast-text', text }),
      action ? h('button', { class: 'toast-action', text: action.label, onclick: () => { action.run(); element.remove(); } }) : null,
      h('button', { class: 'toast-close', 'aria-label': t('common.close'), onclick: () => element.remove() }, icon('close', 13)),
    );
    this.els.toastHost.append(element);
    window.setTimeout(() => {
      element.classList.add('leaving');
      window.setTimeout(() => element.remove(), 180);
      this.toasts = this.toasts.filter((toast) => toast.id !== item.id);
    }, 4600);
  }

  private async installPwa(): Promise<void> {
    if (!this.state.installAvailable) {
      this.showToast(t('toast.installNotAvailable'), 'info');
      return;
    }
    const accepted = await this.pwa.promptInstall();
    this.state.installAvailable = this.pwa.canInstall;
    this.renderTitlebar();
    this.showToast(accepted ? t('toast.installAccepted') : t('toast.installDismissed'), accepted ? 'success' : 'info');
  }

  private async formatActive(): Promise<void> {
    const tab = this.tabs.active;
    if (!tab) return;
    if (this.state.project?.readOnly) { this.showToast(t('common.readOnly'), 'info'); return; }
    if (!canFormat(tab.path)) { this.showToast(t('error.prettierUnsupported', { ext: extname(tab.path) || '?' }), 'info'); return; }
    try {
      const source = this.editor.getValue();
      const formatted = await formatSource(tab.path, source);
      if (formatted !== source) this.editor.setValue(formatted, true);
      this.setStatus(t('status.formatted', { file: tab.name }), 'success');
      this.showToast(t('status.formatted', { file: tab.name }), 'success');
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : String(error), 'error');
    }
  }

  /* ── Global events ─────────────────────────────────────────────── */

  private bindGlobalEvents(): void {
    document.addEventListener('keydown', (event) => this.onGlobalKeydown(event), true);
    window.addEventListener('focus', () => void this.refreshOpenLocalFiles());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden' || !this.state.project) return;
      const drafts = new Map<string, WorkspaceDraft>();
      for (const tab of this.tabs.tabs) {
        const draft = tab.dirty ? this.tabDraft(tab) : undefined;
        if (draft) drafts.set(tab.path, draft);
      }
      void this.drafts.record(this.state.project.id, drafts).catch(() => undefined);
    });
    window.addEventListener('beforeunload', (event) => {
      if (this.tabs.tabs.some((tab) => tab.dirty)) {
        event.preventDefault();
        event.returnValue = '';
      }
    });
    window.addEventListener('dragover', (event) => event.preventDefault());
    window.addEventListener('drop', (event) => event.preventDefault());
  }

  private onGlobalKeydown(event: KeyboardEvent): void {
    if (event.isComposing || this.localConflictDialog?.open) return;
    const key = event.key.toLowerCase();
    const cmd = isMac ? event.metaKey : event.ctrlKey;

    if (event.key === 'Escape') {
      if (this.gitDialog) {
        event.preventDefault();
        this.closeGitDialog();
        return;
      }
      if (this.diffOpen) {
        event.preventDefault();
        this.closeDiff();
        return;
      }
      if (this.popover || this.palette) {
        event.preventDefault();
        this.closePopover();
      }
      return;
    }

    const errorDirection = errorShortcutDirection(event);
    if (errorDirection) {
      if (event.defaultPrevented || this.popover || this.palette || this.gitDialog) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')
        && !this.editor.view.contentDOM.contains(target)) return;
      if (this.goToError(errorDirection)) event.preventDefault();
      return;
    }

    if (!event.defaultPrevented && !this.popover && !this.palette && !this.gitDialog && this.editor.view.hasFocus) {
      const definition = event.key === 'F12' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      if ((definition || (cmd && event.shiftKey && !event.altKey && event.code === 'Period')) && this.canGoToDefinition(this.tabs.active)) {
        event.preventDefault();
        if (!event.repeat) void this.goToDefinition();
        return;
      }
      const history = this.definitionHistory;
      if (cmd && event.shiftKey && !event.altKey && event.code === 'Comma'
        && history && history.project === this.state.project && history.locations.length) {
        event.preventDefault();
        if (!event.repeat) void this.goBackFromDefinition();
        return;
      }
    }

    if (cmd && !event.shiftKey && key === 'k') { event.preventDefault(); this.openPalette(); return; }
    if (cmd && !event.shiftKey && key === 's') { event.preventDefault(); void this.saveActive(); return; }
    if (cmd && !event.shiftKey && key === 'w') {
      const active = this.tabs.active;
      if (active) { event.preventDefault(); void this.closeTab(active.path); }
      return;
    }
    if (cmd && event.shiftKey && key === 'p') { event.preventDefault(); this.togglePinActive(); return; }
    if (cmd && event.shiftKey && key === 'f') { event.preventDefault(); void this.formatActive(); return; }
    if (cmd && event.key === 'Tab') { event.preventDefault(); this.cycleTab(event.shiftKey ? -1 : 1); return; }

    if (event.altKey && !cmd && !event.ctrlKey && !event.shiftKey) {
      const map: Record<string, PanelId> = {
        '0': 'outline', '1': 'files', '2': 'search', '3': 'git', '4': 'capabilities',
        '5': 'console', '6': 'terminal', '7': 'problems', '8': 'run', '9': 'info',
      };
      const panel = map[event.key];
      if (panel) { event.preventDefault(); this.togglePanel(panel); }
    }
  }

}
