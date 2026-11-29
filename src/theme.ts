export interface Theme {
  id: string;
  accent: string;
  background: string;
  surface: string;
  text: string;
}

const themes: Record<string, Theme> = {
  'daymark-dark': {
    id: 'daymark-dark',
    accent: '#5eead4',
    background: '#0f1115',
    surface: '#151922',
    text: '#d5dbe6',
  },
  'daymark-light': {
    id: 'daymark-light',
    accent: '#0f766e',
    background: '#f6f8fb',
    surface: '#ffffff',
    text: '#18202c',
  },
};

export function createTheme(id: string): Theme {
  return themes[id] ?? themes['daymark-dark'];
}
