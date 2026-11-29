/** Original 24px line-icon set for Daymark. Inline SVG keeps the shell tiny. */
const paths: Record<string, string> = {
  'chevron-right': '<path d="M9 5l7 7-7 7"/>',
  'chevron-down': '<path d="M5 9l7 7 7-7"/>',
  'chevron-up': '<path d="M5 15l7-7 7 7"/>',
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  'folder-open': '<path d="M3.5 8.5v8a2 2 0 0 0 2 2h11.2a2 2 0 0 0 1.9-1.4l1.9-5.6H8.8a2 2 0 0 0-1.9 1.4l-1.4 4.1"/><path d="M3.5 8.5v-1a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v2"/>',
  file: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4"/>',
  'file-code': '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4"/><path d="M10 12l-2 2 2 2M14 12l2 2-2 2"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.5 15.5L21 21"/>',
  'git-branch': '<circle cx="7" cy="5" r="2"/><circle cx="7" cy="19" r="2"/><circle cx="17" cy="7" r="2"/><path d="M7 7v10M17 9c0 3.5-3 4.5-6 5"/>',
  'git-commit': '<circle cx="12" cy="12" r="3"/><path d="M3 12h6M15 12h6"/>',
  terminal: '<path d="M4 6.5h16v11H4z"/><path d="M7 10l2.5 2L7 14M12.5 14h4"/>',
  bug: '<path d="M8.5 8.5h7v6a3.5 3.5 0 0 1-7 0z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5M4.5 11H8M16 11h3.5M5 16.5l3-1.5M19 16.5l-3-1.5M5 6.5l3 1.5M19 6.5l-3 1.5"/>',
  play: '<path d="M8 5.5l11 6.5-11 6.5z"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>',
  power: '<path d="M12 3v8"/><path d="M7.2 6.7a7.5 7.5 0 1 0 9.6 0"/>',
  python: '<path d="M12 3.2c-4.2 0-4 1.9-4 1.9v2.6h4.1v.8H6.2S3.5 8.2 3.5 12s2.3 3.7 2.3 3.7h1.4v-2.3s-.1-2.3 2.3-2.3h4.1s2.2 0 2.2-2.1V5.1s.3-1.9-3.8-1.9z"/><path d="M12 20.8c4.2 0 4-1.9 4-1.9v-2.6h-4.1v-.8h5.9s2.7.3 2.7-3.5-2.3-3.7-2.3-3.7h-1.4v2.3s.1 2.3-2.3 2.3H10s-2.2 0-2.2 2.1v3.9s-.3 1.9 3.8 1.9z"/><path d="M9.5 5.9h.1M14.5 18.1h.1"/>',
  php: '<path d="M4 8.5h16v7H4z"/><path d="M7 11.5v2.8M7 13h1.2a1.2 1.2 0 0 0 0-2.4H7M11 11.5v2.8M11 9.8v4.5M13.2 14.3V9.8h1.3a1.3 1.3 0 0 1 0 2.6h-1.3"/>',
  github: '<path d="M9 19.5c-4 1.2-4-2.1-5.5-2.6M14.5 21v-3.1a2.7 2.7 0 0 0-.8-2.1c2.7-.3 5.4-1.3 5.4-5.9a4.6 4.6 0 0 0-1.3-3.2 4.3 4.3 0 0 0-.1-3.2s-1-.3-3.4 1.2a11.6 11.6 0 0 0-6.1 0C5.8 3.2 4.8 3.5 4.8 3.5a4.3 4.3 0 0 0-.1 3.2A4.6 4.6 0 0 0 3.4 9.9c0 4.6 2.7 5.6 5.4 5.9a2.7 2.7 0 0 0-.8 2.1V21"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  pin: '<path d="M9 3.5h6M12 3.5v6l3 3.5H9l3-3.5M12 13v7"/>',
  'pin-filled': '<path d="M9 3.5h6M12 3.5v6l3 3.5H9l3-3.5M12 13v7" fill="currentColor" fill-opacity=".22"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  more: '<circle cx="5.5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18.5" cy="12" r="1"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.8-4L4 9.5M4 5v4.5h4.5M4 13a8 8 0 0 0 14.8 4l1.2-2.5M20 19v-4.5h-4.5"/>',
  download: '<path d="M12 4v11M7.5 11l4.5 4 4.5-4M5 20h14"/>',
  cloud: '<path d="M7.5 18.5h9.8a3.7 3.7 0 0 0 .5-7.4A5.5 5.5 0 0 0 7 9.8a4.4 4.4 0 0 0 .5 8.7z"/>',
  server: '<rect x="3.5" y="4.5" width="17" height="6" rx="1.5"/><rect x="3.5" y="13.5" width="17" height="6" rx="1.5"/><path d="M7 7.5h.1M7 16.5h.1"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.7 2.7-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21h-3.8v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1L4.6 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3.2v-3.8h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9L4.5 7.2 7.2 4.5l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5V3.2h3.8v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1 2.7 2.7-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.2v3.8h-.2a1.7 1.7 0 0 0-1.4 1z"/>',
  command: '<path d="M9 7.5A2.5 2.5 0 1 0 6.5 10H9zM15 7.5A2.5 2.5 0 1 1 17.5 10H15zM9 16.5A2.5 2.5 0 1 1 6.5 14H9zM15 16.5a2.5 2.5 0 1 0 2.5-2.5H15z"/><path d="M9 10v4M15 10v4M9 10h6M9 14h6"/>',
  sparkles: '<path d="M12 3l1.2 3.8L17 8l-3.8 1.2L12 13l-1.2-3.8L7 8l3.8-1.2zM18 13l.8 2.2L21 16l-2.2.8L18 19l-.8-2.2L15 16l2.2-.8zM6 14l.7 2.3L9 17l-2.3.7L6 20l-.7-2.3L3 17l2.3-.7z"/>',
  warning: '<path d="M12 4.5L21 20H3z"/><path d="M12 9.5v4.5M12 17h.1"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 6.5"/>',
  copy: '<rect x="8" y="8" width="11" height="12" rx="1.5"/><path d="M16 8V5.5a1.5 1.5 0 0 0-1.5-1.5H6.5A1.5 1.5 0 0 0 5 5.5v9A1.5 1.5 0 0 0 6.5 16H8"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.7 1.7"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.7-1.7"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  'wifi-off': '<path d="M3 3l18 18M8.5 15.5a5 5 0 0 1 5.5-1M5 12a10 10 0 0 1 3-1.6M16.5 10.5A10 10 0 0 1 19 12M2.5 8.5A15 15 0 0 1 8 5.7M14 5.2a15 15 0 0 1 7.5 3.3M12 19h.1"/>',
  code: '<path d="M8.5 8l-4 4 4 4M15.5 8l4 4-4 4"/>',
  outline: '<path d="M5 6h14M5 12h9M5 18h11"/><circle cx="18" cy="12" r="1"/><circle cx="18" cy="18" r="1"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.1"/>',
  'arrow-up': '<path d="M12 19V5M6 11l6-6 6 6"/>',
  'arrow-down': '<path d="M12 5v14M6 13l6 6 6-6"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 13h9.4l.8-13M10 11v5M14 11v5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5H5V6h5"/>',
  'folder-plus': '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M12 11v4M10 13h4"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v2a6 6 0 0 1-12 0zM12 16v5"/>',
  zap: '<path d="M13 2L4.5 13H11l-1 9 8.5-11H12z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
  moon: '<path d="M20.5 15.2A8.7 8.7 0 0 1 8.8 3.5a8.7 8.7 0 1 0 11.7 11.7z"/>',
};

export type IconName = keyof typeof paths;

export function icon(name: string, size = 16, className = ''): string {
  const body = paths[name] ?? paths.file;
  return `<svg class="icon ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export function brandMark(size = 22): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <rect width="32" height="32" rx="8" fill="url(#dm-brand-grad)"/>
    <path d="M9 8.5h6.2c4.7 0 7.8 3.1 7.8 7.5s-3.1 7.5-7.8 7.5H9z" stroke="#071014" stroke-width="2.6" stroke-linejoin="round"/>
    <polygon points="25,4 28.5,7.5 25,11 21.5,7.5" fill="#f2cc60" stroke="#071014" stroke-width="1.15" stroke-linejoin="round"/>
    <defs><linearGradient id="dm-brand-grad" x1="0" y1="0" x2="32" y2="32"><stop stop-color="#5eead4"/><stop offset="1" stop-color="#38bdf8"/></linearGradient></defs>
  </svg>`;
}
