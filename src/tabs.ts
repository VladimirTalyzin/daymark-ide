import type { Tab } from './types';

export interface TabsOptions {
  onChange: () => void;
  onEvict?: (tab: Tab) => void;
}

const MIN_WIDTH = 148;
const PINNED_WIDTH = 176;
const MAX_TABS = 14;

export class TabManager {
  tabs: Tab[] = [];
  activePath: string | null = null;
  capacity = 8;
  private clock = 0;
  private width = 1200;

  constructor(private readonly options: TabsOptions) {}

  get active(): Tab | null {
    return this.tabs.find((tab) => tab.path === this.activePath) ?? null;
  }

  open(path: string, name: string, options: { preview?: boolean; pinned?: boolean; silent?: boolean } = {}): Tab {
    const existing = this.tabs.find((tab) => tab.path === path);
    if (existing) {
      if (!options.preview) existing.preview = false;
      if (options.pinned) existing.pinned = true;
      this.setActive(existing, options.silent);
      return existing;
    }

    const preview = options.preview === true && options.pinned !== true;
    let insertAt = this.tabs.length;
    if (preview) {
      const currentPreview = this.tabs.find((tab) => tab.preview && !tab.pinned && !tab.dirty);
      if (currentPreview) {
        insertAt = this.tabs.indexOf(currentPreview);
        this.tabs = this.tabs.filter((tab) => tab !== currentPreview);
        if (this.activePath === currentPreview.path) this.activePath = null;
      }
    }

    const tab: Tab = {
      path,
      name,
      pinned: options.pinned === true,
      preview,
      dirty: false,
      lastActive: ++this.clock,
      scrollTop: 0,
    };
    this.tabs.splice(Math.min(insertAt, this.tabs.length), 0, tab);
    this.activePath = path;
    this.enforceCapacity();
    if (!options.silent) this.options.onChange();
    return tab;
  }

  activate(path: string, silent = false): void {
    const tab = this.tabs.find((item) => item.path === path);
    if (!tab) return;
    this.setActive(tab, silent);
  }

  private setActive(tab: Tab, silent = false): void {
    if (this.activePath === tab.path) {
      tab.lastActive = ++this.clock;
      return;
    }
    this.activePath = tab.path;
    tab.lastActive = ++this.clock;
    if (!silent) this.options.onChange();
  }

  close(path: string, force = false): boolean {
    const index = this.tabs.findIndex((tab) => tab.path === path);
    if (index < 0) return false;
    const tab = this.tabs[index];
    if (tab.dirty && !force) return false;
    this.tabs.splice(index, 1);
    if (this.activePath === path) {
      const next = this.tabs[Math.min(index, this.tabs.length - 1)] ?? null;
      this.activePath = next?.path ?? null;
      if (next) next.lastActive = ++this.clock;
    }
    this.options.onChange();
    return true;
  }

  rename(from: string, to: string, keepEditorState: boolean): void {
    const index = this.tabs.findIndex((tab) => tab.path === from);
    if (index < 0) return;
    const tab = this.tabs[index];
    this.tabs[index] = {
      ...tab,
      path: to,
      name: to.slice(to.lastIndexOf('/') + 1),
      state: keepEditorState ? tab.state : undefined,
    };
    if (this.activePath === from) this.activePath = to;
    this.options.onChange();
  }

  closeOthers(path: string): void {
    const keep = this.tabs.find((tab) => tab.path === path);
    if (!keep) return;
    this.tabs = [keep];
    this.activePath = keep.path;
    this.options.onChange();
  }

  closeAll(): void {
    this.tabs = [];
    this.activePath = null;
    this.options.onChange();
  }

  togglePin(path: string): void {
    const tab = this.tabs.find((item) => item.path === path);
    if (!tab) return;
    tab.pinned = !tab.pinned;
    if (tab.pinned) tab.preview = false;
    this.enforceCapacity();
    this.options.onChange();
  }

  setDirty(path: string, dirty: boolean): void {
    const tab = this.tabs.find((item) => item.path === path);
    if (!tab || tab.dirty === dirty) return;
    tab.dirty = dirty;
    this.options.onChange();
  }

  saveState(path: string, state: Tab['state'], scrollTop: number): void {
    const tab = this.tabs.find((item) => item.path === path);
    if (!tab) return;
    tab.state = state;
    tab.scrollTop = scrollTop;
  }

  setWidth(width: number): void {
    if (Math.abs(this.width - width) < 8) return;
    this.width = width;
    const pinned = this.tabs.filter((tab) => tab.pinned).length;
    const available = Math.max(120, width - pinned * PINNED_WIDTH - 10);
    const capacity = Math.max(1, Math.min(MAX_TABS, pinned + Math.floor(available / MIN_WIDTH)));
    if (capacity === this.capacity) return;
    this.capacity = capacity;
    this.enforceCapacity();
    this.options.onChange();
  }

  private enforceCapacity(): void {
    if (this.tabs.length <= this.capacity) return;
    while (this.tabs.length > this.capacity) {
      const candidates = this.tabs
        .filter((tab) => !tab.pinned && !tab.dirty && tab.path !== this.activePath)
        .sort((a, b) => a.lastActive - b.lastActive);
      const victim = candidates[0];
      if (!victim) break;
      this.tabs = this.tabs.filter((tab) => tab !== victim);
      this.options.onEvict?.(victim);
    }
  }

  reset(): void {
    this.tabs = [];
    this.activePath = null;
    this.options.onChange();
  }

  restore(items: { path: string; pinned?: boolean }[], activePath?: string | null): void {
    this.tabs = [];
    this.activePath = null;
    let index = 0;
    for (const item of items) {
      if (this.tabs.some((tab) => tab.path === item.path)) continue;
      this.tabs.push({
        path: item.path,
        name: item.path.split('/').pop() || item.path,
        pinned: item.pinned === true,
        preview: false,
        dirty: false,
        lastActive: ++index,
        scrollTop: 0,
      });
    }
    this.clock = index;
    this.activePath = this.tabs.some((tab) => tab.path === activePath)
      ? activePath ?? null
      : this.tabs[0]?.path ?? null;
    this.enforceCapacity();
    this.options.onChange();
  }

  serialize(): { path: string; pinned: boolean }[] {
    return this.tabs.map((tab) => ({ path: tab.path, pinned: tab.pinned }));
  }
}
