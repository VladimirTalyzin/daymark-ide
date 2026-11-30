import ts from 'typescript-browser';
import type { ProjectTypeDiagnostic, ProjectTypeFiles } from './project-typescript';

const WORKSPACE = '/workspace';
const LIBRARY = '/typescript';
const CONFIG = 'tsconfig.json';
const DEFAULT_EXTENSIONS = ['.ts', '.tsx', '.cts', '.mts'];
const WORKSPACE_IGNORED = ['**/node_modules', '**/.git'];

const compilerLibraries = import.meta.glob<string>('/node_modules/typescript-browser/lib/lib*.d.ts', {
  eager: true,
  exhaustive: true,
  import: 'default',
  query: '?raw',
});
const libraryFiles = Object.entries(compilerLibraries).map(([path, source]) =>
  [`${LIBRARY}/${path.slice(path.lastIndexOf('/') + 1)}`, source] as const,
);

interface DirectoryEntries {
  files: string[];
  directories: string[];
}

// Use the same tsconfig wildcard matcher as tsc. This export is internal to the pinned compiler.
type MatchFiles = (
  path: string,
  extensions: readonly string[],
  excludes: readonly string[] | undefined,
  includes: readonly string[],
  caseSensitive: boolean,
  currentDirectory: string,
  depth: number | undefined,
  getEntries: (path: string) => DirectoryEntries,
  realpath: (path: string) => string,
) => string[];
const matchFiles = (ts as typeof ts & { matchFiles: MatchFiles }).matchFiles;

function normalizePath(path: string): string {
  const segments = [];
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (part === '..') segments.pop();
    else if (part && part !== '.') segments.push(part);
  }
  return `/${segments.join('/')}`;
}

class ProjectFiles {
  private readonly contents = new Map<string, string>(libraryFiles);
  private readonly directories = new Map<string, DirectoryEntries>();

  constructor(files: ProjectTypeFiles) {
    for (const [path, source] of files) {
      const virtualPath = normalizePath(`${WORKSPACE}/${path}`);
      if (virtualPath.startsWith(`${WORKSPACE}/`)) this.contents.set(virtualPath, source);
    }
    for (const path of this.contents.keys()) {
      const boundary = path.lastIndexOf('/');
      const directory = this.addDirectory(path.slice(0, boundary) || '/');
      directory.files.push(path.slice(boundary + 1));
    }
  }

  private addDirectory(path: string): DirectoryEntries {
    let entry = this.directories.get(path);
    if (!entry) {
      entry = { files: [], directories: [] };
      this.directories.set(path, entry);
      if (path !== '/') {
        const boundary = path.lastIndexOf('/');
        const parent = this.addDirectory(path.slice(0, boundary) || '/');
        parent.directories.push(path.slice(boundary + 1));
      }
    }
    return entry;
  }

  private absolute(path: string): string {
    return normalizePath(path.startsWith('/') ? path : `${WORKSPACE}/${path}`);
  }

  fileExists = (path: string): boolean => this.contents.has(this.absolute(path));
  readFile = (path: string): string | undefined => this.contents.get(this.absolute(path));
  directoryExists = (path: string): boolean => this.directories.has(this.absolute(path));
  getDirectories = (path: string): string[] => this.directories.get(this.absolute(path))?.directories ?? [];
  readDirectory: NonNullable<ts.CompilerHost['readDirectory']> = (path, extensions, excludes, includes, depth) =>
    matchFiles(this.absolute(path), extensions, excludes, includes, true, WORKSPACE, depth,
      (directory) => this.directories.get(directory) ?? { files: [], directories: [] }, normalizePath);

  configFiles(): string[] {
    const root = `${WORKSPACE}/${CONFIG}`;
    if (this.fileExists(root)) return [root];
    return this.readDirectory(WORKSPACE, ['.json'], WORKSPACE_IGNORED, [`**/${CONFIG}`]);
  }
}

function projectPath(fileName: string | undefined): string | undefined {
  return fileName?.startsWith(`${WORKSPACE}/`) ? fileName.slice(WORKSPACE.length + 1) : undefined;
}

function toProjectDiagnostic(
  diagnostic: ts.Diagnostic,
  syntax: boolean,
  configPath?: string,
): ProjectTypeDiagnostic {
  const { file, start, length } = diagnostic;
  const issue: ProjectTypeDiagnostic = {
    path: projectPath(file?.fileName ?? configPath),
    code: diagnostic.code,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
  };
  if (syntax) issue.syntax = true;
  if (file && issue.path && start !== undefined) {
    const from = file.getLineAndCharacterOfPosition(start);
    const to = file.getLineAndCharacterOfPosition(start + (length ?? 0));
    issue.line = from.line + 1;
    issue.column = from.character + 1;
    issue.endLine = to.line + 1;
    issue.endColumn = to.character + 1;
  }
  return issue;
}

export function checkTypeScriptProject(input: ProjectTypeFiles): ProjectTypeDiagnostic[] {
  const files = new ProjectFiles(input);
  const diagnostics = new Map<string, ProjectTypeDiagnostic>();
  const parsedConfigs = new Map<string, ts.ParsedCommandLine | undefined>();

  const addDiagnostic = (diagnostic: ts.Diagnostic, syntax = false, configPath?: string) => {
    const issue = toProjectDiagnostic(diagnostic, syntax, configPath);
    const key = JSON.stringify([issue.path, issue.line, issue.column, issue.code, issue.message]);
    if (!diagnostics.has(key) || syntax) diagnostics.set(key, issue);
  };

  function parseConfig(path: string): ts.ParsedCommandLine | undefined {
    const configPath = normalizePath(path);
    if (!parsedConfigs.has(configPath)) {
      const config = ts.getParsedCommandLineOfConfigFile(configPath, undefined, {
        useCaseSensitiveFileNames: true,
        getCurrentDirectory: () => WORKSPACE,
        fileExists: files.fileExists,
        readFile: files.readFile,
        readDirectory: files.readDirectory,
        directoryExists: files.directoryExists,
        getDirectories: files.getDirectories,
        onUnRecoverableConfigFileDiagnostic: (diagnostic) => addDiagnostic(diagnostic, false, configPath),
      });
      parsedConfigs.set(configPath, config);
    }
    return parsedConfigs.get(configPath);
  }

  const host: ts.CompilerHost & { useSourceOfProjectReferenceRedirect(): boolean } = {
    getSourceFile: (path, options) => {
      const text = files.readFile(path);
      return text === undefined ? undefined : ts.createSourceFile(path, text, options);
    },
    useCaseSensitiveFileNames: () => true,
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: () => WORKSPACE,
    getDefaultLibFileName: (options) => `${LIBRARY}/${ts.getDefaultLibFileName(options)}`,
    getDefaultLibLocation: () => LIBRARY,
    fileExists: files.fileExists,
    readFile: files.readFile,
    readDirectory: files.readDirectory,
    directoryExists: files.directoryExists,
    getDirectories: files.getDirectories,
    getNewLine: () => '\n',
    getParsedCommandLine: parseConfig,
    useSourceOfProjectReferenceRedirect: () => true,
    writeFile: () => {},
  };

  const inspect = (
    rootNames: readonly string[],
    options: ts.CompilerOptions,
    parsed?: ts.ParsedCommandLine,
    configPath?: string,
  ) => {
    const program = ts.createProgram({
      rootNames,
      options: { ...options, noEmit: true },
      host,
      projectReferences: parsed?.projectReferences,
      configFileParsingDiagnostics: parsed?.errors,
    });
    const syntax = new Set<ts.Diagnostic>(program.getSyntacticDiagnostics());
    for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
      addDiagnostic(diagnostic, syntax.has(diagnostic), configPath);
    }
  };

  const configs = files.configFiles();
  if (configs.length) {
    const visited = new Set<string>();
    const inspectConfig = (path: string) => {
      if (visited.has(path)) return;
      visited.add(path);
      const parsed = parseConfig(path);
      if (!parsed) return;
      for (const reference of parsed.projectReferences ?? []) inspectConfig(ts.resolveProjectReferencePath(reference));
      inspect(parsed.fileNames, parsed.options, parsed, path);
    };
    for (const config of configs) inspectConfig(config);
  } else {
    const roots = files.readDirectory(WORKSPACE, DEFAULT_EXTENSIONS, WORKSPACE_IGNORED, ['**/*']);
    if (roots.length) inspect(roots, {});
  }
  return [...diagnostics.values()];
}
