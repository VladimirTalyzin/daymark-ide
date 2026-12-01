import ts from 'typescript-browser';
import type { ProjectCodeLocation, ProjectTypeDiagnostic, ProjectTypeFiles } from './project-typescript';
import type { DiagnosticFix } from './syntax';

const WORKSPACE = '/workspace';
const LIBRARY = '/typescript';
const TYPESCRIPT_CONFIG = 'tsconfig.json';
const CONFIG_NAMES = [TYPESCRIPT_CONFIG, 'jsconfig.json'];
const DEFAULT_EXTENSIONS = ['.ts', '.tsx', '.cts', '.mts'];
const WORKSPACE_IGNORED = ['**/node_modules', '**/.git'];
const fixableCodes = new Set(ts.getSupportedCodeFixes().map(Number));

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

  configInDirectory(directory: string): string | undefined {
    return CONFIG_NAMES.map((name) => `${directory}/${name}`).find(this.fileExists);
  }

  configFiles(): string[] {
    const root = `${WORKSPACE}/${TYPESCRIPT_CONFIG}`;
    if (this.fileExists(root)) return [root];
    const patterns = CONFIG_NAMES.map((name) => `**/${name}`);
    return this.readDirectory(WORKSPACE, ['.json'], WORKSPACE_IGNORED, patterns)
      .filter((path) => this.configInDirectory(path.slice(0, path.lastIndexOf('/'))) === path);
  }

  parseConfig(path: string, onError: (diagnostic: ts.Diagnostic) => void = () => {}): ts.ParsedCommandLine | undefined {
    return ts.getParsedCommandLineOfConfigFile(path, undefined, {
      useCaseSensitiveFileNames: true,
      getCurrentDirectory: () => WORKSPACE,
      fileExists: this.fileExists,
      readFile: this.readFile,
      readDirectory: this.readDirectory,
      directoryExists: this.directoryExists,
      getDirectories: this.getDirectories,
      onUnRecoverableConfigFileDiagnostic: onError,
    });
  }
}

function projectPath(fileName: string | undefined): string | undefined {
  return fileName?.startsWith(`${WORKSPACE}/`) ? fileName.slice(WORKSPACE.length + 1) : undefined;
}

function relatedMessage(diagnostic: ts.DiagnosticRelatedInformation): string {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
  const { file, start } = diagnostic;
  const path = projectPath(file?.fileName);
  if (!file || !path || start === undefined) return message;
  const { line, character } = file.getLineAndCharacterOfPosition(start);
  return `${path}:${line + 1}:${character + 1} ${message}`;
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
    source: 'TypeScript',
  };
  if (diagnostic.relatedInformation?.length) issue.details = diagnostic.relatedInformation.map(relatedMessage);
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

function createProjectLanguageService(
  files: ProjectFiles,
  rootNames: readonly string[],
  options: ts.CompilerOptions,
  parseConfig: (path: string) => ts.ParsedCommandLine | undefined,
  references?: readonly ts.ProjectReference[],
): ts.LanguageService {
  const host: ts.LanguageServiceHost & { useSourceOfProjectReferenceRedirect(): boolean } = {
    getCompilationSettings: () => options,
    getScriptFileNames: () => [...rootNames],
    getScriptVersion: () => '0',
    getProjectVersion: () => '0',
    getScriptSnapshot: (name) => {
      const text = files.readFile(name);
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => WORKSPACE,
    getDefaultLibFileName: () => `${LIBRARY}/${ts.getDefaultLibFileName(options)}`,
    useCaseSensitiveFileNames: () => true,
    fileExists: files.fileExists,
    readFile: files.readFile,
    readDirectory: files.readDirectory,
    directoryExists: files.directoryExists,
    getDirectories: files.getDirectories,
    getProjectReferences: () => references,
    getParsedCommandLine: parseConfig,
    useSourceOfProjectReferenceRedirect: () => true,
  };
  return ts.createLanguageService(host);
}

function diagnosticFixes(service: ts.LanguageService, diagnostic: ts.Diagnostic): DiagnosticFix[] {
  const { file, start, length, code } = diagnostic;
  if (!file || start === undefined || !fixableCodes.has(code)) return [];
  const fileName = file.fileName;
  try {
    const format = ts.getDefaultFormatCodeSettings(file.text.includes('\r\n') ? '\r\n' : '\n');
    return service.getCodeFixesAtPosition(fileName, start, start + (length ?? 0), [code], format, {}).flatMap((action) => {
      const [change] = action.changes;
      if (action.fixName === 'disableJsDiagnostics' || action.commands?.length || action.changes.length !== 1 || change.isNewFile
        || change.fileName !== fileName || !change.textChanges.length) return [];
      return [{
        title: action.description,
        edits: change.textChanges.map(({ span, newText }) => ({ from: span.start, to: span.start + span.length, insert: newText })),
      }];
    });
  } catch {
    // A code fix can require features unavailable in a browser project. Keep the diagnostic.
    return [];
  }
}

export function checkTypeScriptProject(input: ProjectTypeFiles): ProjectTypeDiagnostic[] {
  const files = new ProjectFiles(input);
  const diagnostics = new Map<string, ProjectTypeDiagnostic>();
  const parsedConfigs = new Map<string, ts.ParsedCommandLine | undefined>();

  const addDiagnostic = (diagnostic: ts.Diagnostic, syntax = false, configPath?: string, service?: ts.LanguageService) => {
    const issue = toProjectDiagnostic(diagnostic, syntax, configPath);
    const key = JSON.stringify([issue.path, issue.line, issue.column, issue.code, issue.message]);
    const previous = diagnostics.get(key);
    if (previous?.syntax || (previous?.fixes && !syntax)) return;
    if (service && issue.path && !issue.path.split('/').includes('node_modules')) {
      const fixes = diagnosticFixes(service, diagnostic);
      if (fixes.length) issue.fixes = fixes;
    }
    if (!previous || syntax || issue.fixes) diagnostics.set(key, issue);
  };

  function parseConfig(path: string): ts.ParsedCommandLine | undefined {
    const configPath = normalizePath(path);
    if (!parsedConfigs.has(configPath)) {
      parsedConfigs.set(configPath, files.parseConfig(configPath, (diagnostic) => addDiagnostic(diagnostic, false, configPath)));
    }
    return parsedConfigs.get(configPath);
  }

  const inspect = (
    rootNames: readonly string[],
    options: ts.CompilerOptions,
    parsed?: ts.ParsedCommandLine,
    configPath?: string,
  ) => {
    const service = createProjectLanguageService(files, rootNames, { ...options, noEmit: true }, parseConfig, parsed?.projectReferences);
    try {
      const program = service.getProgram();
      if (!program) return;
      const syntax = new Set<ts.Diagnostic>(program.getSyntacticDiagnostics());
      const preEmit = ts.getPreEmitDiagnostics(program);
      const configDiagnostics = new Set(parsed?.errors);
      const issues = configDiagnostics.size ? ts.sortAndDeduplicateDiagnostics([...configDiagnostics, ...preEmit]) : preEmit;
      for (const diagnostic of issues) {
        addDiagnostic(diagnostic, syntax.has(diagnostic), configPath, configDiagnostics.has(diagnostic) ? undefined : service);
      }
    } finally {
      service.dispose();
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

export function findTypeScriptDefinitions(input: ProjectTypeFiles, path: string, offset: number): ProjectCodeLocation[] {
  const files = new ProjectFiles(input);
  const fileName = normalizePath(`${WORKSPACE}/${path}`);
  const source = files.readFile(fileName);
  if (!projectPath(fileName) || source === undefined || offset < 0 || offset > source.length) return [];

  const parsedConfigs = new Map<string, ts.ParsedCommandLine | undefined>();
  const parseConfig = (configPath: string) => {
    if (!parsedConfigs.has(configPath)) parsedConfigs.set(configPath, files.parseConfig(configPath));
    return parsedConfigs.get(configPath);
  };
  const visited = new Set<string>();
  function containingConfig(configPath: string): ts.ParsedCommandLine | undefined {
    if (visited.has(configPath)) return;
    visited.add(configPath);
    const parsed = parseConfig(configPath);
    if (parsed?.fileNames.includes(fileName)) return parsed;
    for (const reference of parsed?.projectReferences ?? []) {
      const containing = containingConfig(ts.resolveProjectReferencePath(reference));
      if (containing) return containing;
    }
  }

  // Prefer the nearest owning config; a solution config may lead to a named config via references.
  let config: ts.ParsedCommandLine | undefined;
  for (let directory = fileName.slice(0, fileName.lastIndexOf('/')); directory.startsWith(WORKSPACE);
    directory = directory.slice(0, directory.lastIndexOf('/'))) {
    const configPath = files.configInDirectory(directory);
    if (configPath) config = containingConfig(configPath);
    if (config) break;
  }
  if (!config) {
    for (const configPath of files.configFiles()) {
      config = containingConfig(configPath);
      if (config) break;
    }
  }
  const options = { ...config?.options, noEmit: true };
  const projectRoots = config?.fileNames ?? files.readDirectory(WORKSPACE, DEFAULT_EXTENSIONS, WORKSPACE_IGNORED, ['**/*']);
  const rootNames = projectRoots.includes(fileName) ? projectRoots : [...projectRoots, fileName];
  const service = createProjectLanguageService(files, rootNames, options, parseConfig, config?.projectReferences);
  try {
    const definitions = service.getDefinitionAtPosition(fileName, offset) ?? [];
    const program = service.getProgram();
    const locations: ProjectCodeLocation[] = [];
    for (const definition of definitions) {
      const target = projectPath(definition.fileName);
      const targetFile = program?.getSourceFile(definition.fileName);
      if (!target || !targetFile) continue;
      const { start, length } = definition.textSpan;
      if (target === path && start <= offset && offset <= start + length) continue;
      const { line, character } = targetFile.getLineAndCharacterOfPosition(start);
      locations.push({ path: target, line: line + 1, column: character + 1 });
    }
    return locations;
  } finally {
    service.dispose();
  }
}
