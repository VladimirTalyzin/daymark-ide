import type { AgentSearchMatch, AgentSearchResult } from './agent';
import type { ProjectSource } from '../types';

const MAX_FILES = 2000;
const MAX_FILE_CHARS = 2 * 1024 * 1024;
const MAX_SCAN_CHARS = 32 * 1024 * 1024;
const MAX_MATCHES = 250;
const SNIPPET_LENGTH = 180;
const SLICE_TIME_MS = 8;

export interface ProjectSearchResult extends AgentSearchResult {
  available: number;
  searched: number;
  skipped: number;
  limited: boolean;
}

export async function searchProject(
  project: ProjectSource,
  query: string,
  liveText: ReadonlyMap<string, string>,
  signal: AbortSignal,
): Promise<ProjectSearchResult> {
  signal.throwIfAborted();
  const result: ProjectSearchResult = {
    matches: [], truncated: false, available: 0, searched: 0, skipped: 0, limited: false,
  };
  if (!query.trim() || /[\r\n\0]/.test(query)) return result;

  // An undefined value is a pending disk read. GitHub only contributes text already present.
  const cachedOnly = project.kind === 'github';
  const files = new Map<string, string | undefined>(liveText);
  for (const path of project.files) {
    if (files.has(path)) continue;
    if (!cachedOnly) files.set(path, undefined);
    else {
      const available = project.readAvailableFile?.(path);
      if (available !== undefined) files.set(path, available);
    }
  }
  result.available = files.size;

  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const expression = new RegExp(escaped, /\p{Lu}/u.test(query) ? 'gu' : 'giu');
  let scannedChars = 0;
  let sliceStarted = performance.now();
  const yieldToBrowser = async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    signal.throwIfAborted();
    sliceStarted = performance.now();
  };

  for (const [path, available] of files) {
    signal.throwIfAborted();
    if (performance.now() - sliceStarted >= SLICE_TIME_MS) await yieldToBrowser();
    if (result.searched + result.skipped >= MAX_FILES) {
      result.limited = true;
      break;
    }
    const text = cachedOnly || available !== undefined
      ? available
      : await project.readFile(path, signal).catch(() => undefined);
    signal.throwIfAborted();
    if (text === undefined || text.length > MAX_FILE_CHARS || text.includes('\0')) {
      result.skipped++;
      continue;
    }
    if (scannedChars + text.length > MAX_SCAN_CHARS) {
      result.limited = true;
      break;
    }
    scannedChars += text.length;
    result.searched++;

    const separator = /\r\n?|\n/g;
    let lineBreak = separator.exec(text);
    let line = 1;
    let lineStart = 0;
    for (const match of text.matchAll(expression)) {
      if (result.matches.length === MAX_MATCHES) {
        result.truncated = true;
        return result;
      }
      while (lineBreak && lineBreak.index < match.index) {
        line++;
        lineStart = lineBreak.index + lineBreak[0].length;
        lineBreak = separator.exec(text);
        if (line % 512 === 0 && performance.now() - sliceStarted >= SLICE_TIME_MS) await yieldToBrowser();
      }
      result.matches.push(searchMatch(path, text, line, lineStart, lineBreak?.index ?? text.length, match.index));
    }
  }
  signal.throwIfAborted();
  return result;
}

function searchMatch(path: string, text: string, line: number, lineStart: number, lineEnd: number, at: number): AgentSearchMatch {
  const start = lineEnd - lineStart > SNIPPET_LENGTH ? Math.max(lineStart, at - 32) : lineStart;
  const end = Math.min(start + SNIPPET_LENGTH, lineEnd);
  const excerpt = `${start > lineStart ? '…' : ''}${text.slice(start, end)}${end < lineEnd ? '…' : ''}`;
  return { path, line, column: at - lineStart + 1, text: excerpt };
}
