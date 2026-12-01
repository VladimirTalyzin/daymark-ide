import type { EditorState } from '@codemirror/state';

export type ProjectKind = 'demo' | 'local' | 'github';
export type PanelId =
  | 'files' | 'search' | 'git'
  | 'capabilities' | 'outline' | 'info'
  | 'console' | 'terminal' | 'problems' | 'run';

export type CapabilityStatus = 'idle' | 'downloading' | 'starting' | 'ready' | 'error' | 'planned' | 'unsupported';

export interface FileNode {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  children?: FileNode[];
  size?: number;
}

export interface ProjectMeta {
  id: string;
  name: string;
  kind: ProjectKind;
  branch?: string;
  description?: string;
  color?: string;
  owner?: string;
  repo?: string;
  lastOpened?: number;
}

interface ProjectFileHandle {
  name: string;
  kind: 'file';
  getFile(): Promise<File>;
}

export interface ProjectDirectoryHandle {
  name: string;
  kind: 'directory';
  values(): AsyncIterableIterator<ProjectDirectoryHandle | ProjectFileHandle>;
  getDirectoryHandle(name: string): Promise<ProjectDirectoryHandle>;
}

export type LocalFileSnapshot = { revision: string; text: string } | { revision: null; text: null };

export type LocalFileSave = { saved: true; revision: string } | { saved: false; disk: LocalFileSnapshot };

export interface ProjectSource extends ProjectMeta {
  tree: FileNode;
  files: string[];
  readFile(path: string, signal?: AbortSignal): Promise<string>;
  /** Returns cached or working-copy text without reading it over the network. */
  readAvailableFile?(path: string): string | undefined;
  writeFile?(path: string, content: string): Promise<void>;
  readLocalFile?(path: string): Promise<LocalFileSnapshot>;
  saveLocalFile?(path: string, content: string, expectedRevision: string | null | undefined): Promise<LocalFileSave>;
  createFile?(path: string, content: string): Promise<void>;
  renameFile?(from: string, to: string): Promise<void>;
  refresh?(): Promise<void>;
  refreshWorkingCopy?(): void;
  fileExists?(path: string): Promise<boolean>;
  revealFile?(path: string): Promise<boolean>;
  /** The selected folder, also used to read optional dependencies outside the index. */
  readonly localDirectory?: ProjectDirectoryHandle;
  /** Paths changed in a local working-copy overlay (GitHub projects). */
  modifiedPaths?(): Set<string>;
  removedPaths?(): ReadonlySet<string>;
  /** The previous, repository-wide identifier on the branch that inherits its history. */
  legacyStorageId?: string;
  readOnly?: boolean;
}

export interface Tab {
  path: string;
  name: string;
  pinned: boolean;
  preview: boolean;
  dirty: boolean;
  lastActive: number;
  state?: EditorState;
  scrollTop: number;
  localRevision?: string;
}

export interface Capability {
  id: string;
  name: string;
  description: string;
  kind: 'browser' | 'checker' | 'light' | 'agent' | 'integration';
  sizeLabel: string;
  icon: string;
  status: CapabilityStatus;
  progress: number;
  detail?: string;
  action?: string;
  planned?: boolean;
  autoload?: boolean;
}

export interface OutlineItem {
  label: string;
  kind: string;
  line: number;
  level: number;
}

export interface AppState {
  project: ProjectSource | null;
  loadingProject: boolean;
  leftPanel: PanelId | null;
  rightPanel: PanelId | null;
  bottomPanel: PanelId | null;
  projectMenuOpen: boolean;
  paletteOpen: boolean;
  online: boolean;
  installAvailable: boolean;
  updateAvailable: boolean;
  status: string;
  statusKind: 'info' | 'success' | 'error';
  searchQuery: string;
  treeExpanded: Set<string>;
  activePath: string | null;
  consoleLines: { text: string; kind: 'out' | 'err' | 'in' | 'sys' }[];
  pythonReady: boolean;
  cursor: { line: number; col: number };
  selection: number;
  language: string;
  indent: string;
}

export interface ToastMessage {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'error';
  action?: { label: string; run: () => void };
}
