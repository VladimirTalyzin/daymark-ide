import { i18n, t } from './i18n';

export type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = String(value);
    else if (key === 'html') el.innerHTML = String(value);
    else if (key === 'text') el.textContent = String(value);
    else if (key === 'dataset') Object.assign(el.dataset, value as Record<string, string>);
    else if (key === 'style') el.setAttribute('style', String(value));
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key === 'value' && el instanceof HTMLInputElement) el.value = String(value);
    else el.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' && /^\s*<svg[\s>]/.test(child)) {
      const holder = document.createElement('span');
      holder.innerHTML = child;
      el.append(...holder.childNodes);
      continue;
    }
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function clear(el: HTMLElement): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));
}

export function basename(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

export function extname(path: string): string {
  const name = basename(path);
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i + 1).toLowerCase();
}

export function languageLabel(path: string): string {
  const ext = extname(path);
  const map: Record<string, string> = {
    ts: 'TypeScript', tsx: 'TypeScript JSX', js: 'JavaScript', jsx: 'JavaScript JSX',
    html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'SCSS', json: 'JSON',
    py: 'Python', php: 'PHP', md: 'Markdown', yml: 'YAML', yaml: 'YAML',
    ipynb: 'Jupyter', sh: 'Shell', txt: 'Plain text', sql: 'SQL', xml: 'XML',
  };
  return map[ext] || (ext ? ext.toUpperCase() : t('language.plainText'));
}

export function iconBadge(path: string): { label: string; color: string } {
  const ext = extname(path);
  const map: Record<string, { label: string; color: string }> = {
    ts: { label: 'TS', color: '#3178c6' },
    tsx: { label: 'TS', color: '#3178c6' },
    js: { label: 'JS', color: '#e8c547' },
    jsx: { label: 'JS', color: '#e8c547' },
    html: { label: '<>', color: '#e06c4f' },
    htm: { label: '<>', color: '#e06c4f' },
    css: { label: '#', color: '#4f9cf0' },
    scss: { label: '#', color: '#d36fa7' },
    json: { label: '{}', color: '#d9b45b' },
    py: { label: 'Py', color: '#5aa9d6' },
    php: { label: 'PHP', color: '#8b7cf6' },
    md: { label: 'M', color: '#8b94a7' },
    yml: { label: 'Y', color: '#c792ea' },
    yaml: { label: 'Y', color: '#c792ea' },
    ipynb: { label: 'Jp', color: '#e8a04c' },
    sh: { label: '>_', color: '#7ee787' },
    sql: { label: 'SQL', color: '#5eead4' },
    xml: { label: '<>', color: '#e06c4f' },
  };
  return map[ext] || { label: ext.slice(0, 2).toUpperCase() || '•', color: '#7c879a' };
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return `${value < 10 && i > 0 ? value.toFixed(1) : Math.round(value)} ${units[i]}`;
}

export function debounce<T extends (...args: never[]) => void>(fn: T, wait: number): T {
  let timer: number | undefined;
  return ((...args: Parameters<T>) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), wait);
  }) as T;
}

export function timeAgo(timestamp?: number): string {
  if (!timestamp) return '';
  const diff = Date.now() - timestamp;
  const minutes = Math.max(0, Math.floor(diff / 60_000));
  const rtf = new Intl.RelativeTimeFormat(i18n.locale, { numeric: 'auto' });
  if (minutes < 1) return t('time.justNow');
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return rtf.format(-hours, 'hour');
  const days = Math.floor(hours / 24);
  if (days < 30) return rtf.format(-days, 'day');
  return new Date(timestamp).toLocaleDateString(i18n.locale, { year: 'numeric', month: 'short', day: 'numeric' });
}
