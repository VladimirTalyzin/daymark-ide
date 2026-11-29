export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'daymark.theme';

function validMode(value: string | null): ThemeMode {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function readStoredMode(): ThemeMode {
  try { return validMode(localStorage.getItem(STORAGE_KEY)); } catch { return 'system'; }
}

export function systemTheme(): ResolvedTheme {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export class ThemeController {
  mode: ThemeMode;
  private readonly media = window.matchMedia?.('(prefers-color-scheme: dark)');

  constructor(private readonly onChange: () => void) {
    this.mode = readStoredMode();
    this.apply();
    this.media?.addEventListener('change', this.handleSystemChange);
  }

  get resolved(): ResolvedTheme {
    return this.mode === 'system' ? (this.media?.matches ? 'dark' : 'light') : this.mode;
  }

  setMode(mode: ThemeMode): void {
    this.mode = mode;
    try { localStorage.setItem(STORAGE_KEY, mode); } catch { /* storage can be disabled */ }
    this.apply();
    this.onChange();
  }

  dispose(): void {
    this.media?.removeEventListener('change', this.handleSystemChange);
  }

  private readonly handleSystemChange = (): void => {
    if (this.mode !== 'system') return;
    this.apply();
    this.onChange();
  };

  private apply(): void {
    const theme = this.resolved;
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.themeMode = this.mode;
    document.documentElement.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0f1115' : '#f4f6fa');
  }
}
