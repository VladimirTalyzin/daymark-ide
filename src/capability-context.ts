import { basename, extname } from './dom';
import type { Capability, ProjectSource } from './types';

export type FileSyntaxLanguage = 'php' | 'python' | 'javascript' | 'typescript';
type ContextLanguage = FileSyntaxLanguage | 'jupyter';
type ProjectContext = Pick<ProjectSource, 'kind' | 'files'>;

const PHP_EXTENSIONS = new Set(['php', 'phtml', 'php3', 'php4', 'php5', 'php7', 'php8']);
const PYTHON_EXTENSIONS = new Set(['py', 'pyi', 'pyw']);
const JAVASCRIPT_EXTENSIONS = new Set(['js', 'jsx', 'mjs', 'cjs']);
const TYPESCRIPT_EXTENSIONS = new Set(['ts', 'tsx', 'mts', 'cts']);
const PHP_MANIFESTS = new Set(['composer.json', 'composer.lock']);
const PYTHON_MANIFESTS = new Set([
  'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'pipfile',
  'pipfile.lock', 'poetry.lock', 'uv.lock', 'pdm.lock', 'tox.ini',
]);
const TYPESCRIPT_CONFIG = /^tsconfig(?:\.[^.]+)*\.json$/;
const GENERATED_OR_DEPENDENCY_PATH = /(?:^|\/)(?:\.git|node_modules|vendor|\.venv|venv|__pycache__|\.tox|\.nox|\.ipynb_checkpoints|dist|build|coverage|\.next|\.nuxt)\//i;

const LANGUAGE_CAPABILITIES: Record<ContextLanguage, readonly string[]> = {
  php: ['php-syntax', 'mago', 'php'],
  python: ['python-syntax', 'ruff', 'python', 'jupyter'],
  javascript: ['javascript-syntax', 'typescript-project'],
  typescript: ['typescript-syntax', 'typescript-project'],
  jupyter: ['jupyter', 'python', 'python-syntax'],
};
const WORKSPACE_CAPABILITIES: Record<ProjectSource['kind'], readonly string[]> = {
  github: ['github', 'agent-local', 'agent-remote'],
  local: ['agent-local', 'agent-remote', 'github'],
  demo: [],
};

const projectLanguages = new WeakMap<readonly string[], ContextLanguage[]>();

function syntaxLanguageForExtension(extension: string): FileSyntaxLanguage | null {
  if (PHP_EXTENSIONS.has(extension)) return 'php';
  if (PYTHON_EXTENSIONS.has(extension)) return 'python';
  if (JAVASCRIPT_EXTENSIONS.has(extension)) return 'javascript';
  if (TYPESCRIPT_EXTENSIONS.has(extension)) return 'typescript';
  return null;
}

export function syntaxLanguageFor(path: string | null): FileSyntaxLanguage | null {
  return path ? syntaxLanguageForExtension(extname(path)) : null;
}

function languageFor(path: string): ContextLanguage | null {
  const extension = extname(path);
  return extension === 'ipynb' ? 'jupyter' : syntaxLanguageForExtension(extension);
}

function manifestLanguage(name: string): FileSyntaxLanguage | null {
  if (PHP_MANIFESTS.has(name)) return 'php';
  if (PYTHON_MANIFESTS.has(name)) return 'python';
  if (TYPESCRIPT_CONFIG.test(name)) return 'typescript';
  if (name === 'jsconfig.json') return 'javascript';
  return null;
}

function projectLanguageOrder(files: readonly string[]): ContextLanguage[] {
  const cached = projectLanguages.get(files);
  if (cached) return cached;

  const evidence = {
    python: { rootManifest: false, score: 0 },
    php: { rootManifest: false, score: 0 },
    typescript: { rootManifest: false, score: 0 },
    javascript: { rootManifest: false, score: 0 },
    jupyter: { rootManifest: false, score: 0 },
  };
  for (const path of files) {
    if (GENERATED_OR_DEPENDENCY_PATH.test(path)) continue;
    const name = basename(path).toLowerCase();
    const manifest = manifestLanguage(name);
    if (manifest) {
      evidence[manifest].score += 4;
      if (!path.includes('/')) evidence[manifest].rootManifest = true;
    } else {
      const language = name === 'package.json' ? 'javascript' : languageFor(name);
      if (language) evidence[language].score++;
    }
  }

  const languages = (Object.keys(evidence) as ContextLanguage[])
    .filter((language) => evidence[language].score > 0)
    .sort((a, b) => Number(evidence[b].rootManifest) - Number(evidence[a].rootManifest)
      || evidence[b].score - evidence[a].score);
  projectLanguages.set(files, languages);
  return languages;
}

export function sortCapabilities<T extends Pick<Capability, 'id'>>(
  capabilities: readonly T[],
  activePath: string | null,
  project: ProjectContext | null,
): T[] {
  const activeLanguage = activePath ? languageFor(activePath) ?? manifestLanguage(basename(activePath).toLowerCase()) : null;
  const languages = new Set<ContextLanguage>();
  if (activeLanguage) languages.add(activeLanguage);
  if (project) projectLanguageOrder(project.files).forEach((language) => languages.add(language));

  const priorities = [...languages].flatMap((language) => LANGUAGE_CAPABILITIES[language]);
  if (project) priorities.push(...WORKSPACE_CAPABILITIES[project.kind]);
  const ranks = new Map([...new Set(priorities)].map((id, index) => [id, index]));
  return [...capabilities].sort((a, b) => (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size));
}
