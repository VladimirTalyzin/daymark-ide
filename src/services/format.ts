import { extname } from '../dom';
import { t } from '../i18n';

let prettierModules: Promise<{
  prettier: typeof import('prettier/standalone');
  plugins: unknown[];
}> | null = null;

async function loadPrettier() {
  if (!prettierModules) {
    prettierModules = (async () => {
      const [prettier, babel, estree, html, postcss, markdown, typescript, yaml] = await Promise.all([
        import('prettier/standalone'),
        import('prettier/plugins/babel'),
        import('prettier/plugins/estree'),
        import('prettier/plugins/html'),
        import('prettier/plugins/postcss'),
        import('prettier/plugins/markdown'),
        import('prettier/plugins/typescript'),
        import('prettier/plugins/yaml'),
      ]);
      return {
        prettier,
        plugins: [babel, estree, html, postcss, markdown, typescript, yaml],
      };
    })();
  }
  return prettierModules;
}

function parserFor(path: string): string | null {
  switch (extname(path)) {
    case 'ts':
    case 'tsx':
      return 'typescript';
    case 'js':
    case 'jsx':
      return 'babel';
    case 'json':
      return 'json';
    case 'css':
      return 'css';
    case 'scss':
      return 'scss';
    case 'html':
    case 'htm':
      return 'html';
    case 'md':
    case 'markdown':
      return 'markdown';
    case 'yaml':
    case 'yml':
      return 'yaml';
    default:
      return null;
  }
}

export function canFormat(path: string): boolean {
  return parserFor(path) !== null;
}

export async function formatSource(path: string, source: string): Promise<string> {
  const parser = parserFor(path);
  if (!parser) {
    throw new Error(t('error.prettierUnsupported', { ext: extname(path) || '?' }));
  }
  const { prettier, plugins } = await loadPrettier();
  return prettier.format(source, {
    parser,
    plugins: plugins as never[],
    printWidth: 100,
    tabWidth: 2,
    useTabs: false,
    semi: true,
    singleQuote: true,
    trailingComma: 'all',
    bracketSpacing: true,
    arrowParens: 'always',
    endOfLine: 'lf',
  });
}
