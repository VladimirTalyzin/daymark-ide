import { basicSetup } from 'codemirror';
import type { Extension } from '@codemirror/state';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, type ViewUpdate } from '@codemirror/view';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import type { ProjectSource, Tab } from './types';
import { extname } from './dom';
import { i18n, t } from './i18n';
import { phrasesFor } from './editor/phrases';

const mono = '"JetBrains Mono", "SFMono-Regular", "Cascadia Code", Menlo, Consolas, "Liberation Mono", monospace';

const daymarkTheme = EditorView.theme({
  '&': {
    color: 'var(--text)',
    backgroundColor: 'transparent',
    height: '100%',
    fontSize: '13px',
  },
  '.cm-scroller': {
    fontFamily: mono,
    lineHeight: '1.6',
    overflow: 'auto',
  },
  '.cm-content': {
    caretColor: 'var(--syn-cursor)',
    padding: '12px 0 48px',
  },
  '.cm-line': { padding: '0 16px' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--syn-gutter)',
    border: 'none',
    paddingLeft: '6px',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 6px', minWidth: '38px' },
  '.cm-activeLine': { backgroundColor: 'var(--syn-active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--syn-active-gutter)', color: 'var(--text-2)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--syn-selection) !important',
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--syn-cursor)', borderLeftWidth: '2px' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--syn-bracket)',
    outline: '1px solid var(--syn-bracket-outline)',
  },
  '.cm-nonmatchingBracket': { color: 'var(--danger)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--menu-bg)',
    border: '1px solid var(--border)',
    borderRadius: '7px',
    color: 'var(--text)',
    boxShadow: '0 12px 32px color-mix(in srgb, var(--shadow-color) 35%, transparent)',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--accent-soft)',
    color: 'var(--text-strong)',
  },
  '.cm-panels': { backgroundColor: 'var(--surface-2)', color: 'var(--text)' },
  '.cm-searchMatch': {
    backgroundColor: 'color-mix(in srgb, var(--amber) 22%, transparent)',
    outline: '1px solid color-mix(in srgb, var(--amber) 35%, transparent)',
  },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--amber) 35%, transparent)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text-3)' },
  '.cm-gutterElement': { fontSize: '11px' },
});

const daymarkHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--syn-keyword)' },
  { tag: [tags.name, tags.deleted, tags.character, tags.propertyName, tags.macroName], color: 'var(--syn-name)' },
  { tag: [tags.function(tags.variableName), tags.labelName], color: 'var(--syn-function)' },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: 'var(--syn-constant)' },
  { tag: [tags.definition(tags.name), tags.separator], color: 'var(--syn-name)' },
  { tag: [tags.typeName, tags.className, tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace], color: 'var(--syn-type)' },
  { tag: [tags.operator, tags.operatorKeyword, tags.url, tags.escape, tags.regexp, tags.link], color: 'var(--syn-operator)' },
  { tag: [tags.meta, tags.comment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--syn-link)', textDecoration: 'underline' },
  { tag: [tags.heading, tags.heading1, tags.heading2, tags.heading3], color: 'var(--syn-heading)', fontWeight: 'bold' },
  { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], color: 'var(--syn-atom)' },
  { tag: [tags.processingInstruction, tags.string, tags.inserted], color: 'var(--syn-string)' },
  { tag: tags.invalid, color: 'var(--syn-invalid)' },
]);

const phrasesCompartment = new Compartment();

const baseExtensions: Extension[] = [
  basicSetup,
  phrasesCompartment.of(EditorState.phrases.of(phrasesFor(i18n.locale))),
  daymarkTheme,
  syntaxHighlighting(daymarkHighlight),
  EditorState.tabSize.of(2),
  EditorView.contentAttributes.of({ spellcheck: 'false', autocapitalize: 'off', translate: 'no' }),
];

async function languageExtension(path: string): Promise<Extension | null> {
  const ext = extname(path);
  switch (ext) {
    case 'ts':
    case 'tsx': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript({ typescript: true, jsx: ext === 'tsx' });
    }
    case 'js':
    case 'jsx': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript({ jsx: ext === 'jsx' });
    }
    case 'html':
    case 'htm': {
      const { html } = await import('@codemirror/lang-html');
      return html();
    }
    case 'css':
    case 'scss': {
      const { css } = await import('@codemirror/lang-css');
      return css();
    }
    case 'json':
    case 'ipynb': {
      const { json } = await import('@codemirror/lang-json');
      return json();
    }
    case 'py': {
      const { python } = await import('@codemirror/lang-python');
      return python();
    }
    case 'php': {
      const { php } = await import('@codemirror/lang-php');
      return php();
    }
    case 'md':
    case 'markdown': {
      const { markdown } = await import('@codemirror/lang-markdown');
      return markdown();
    }
    case 'yaml':
    case 'yml': {
      const { yaml } = await import('@codemirror/lang-yaml');
      return yaml();
    }
    default:
      return null;
  }
}

export async function diffExtensions(path: string): Promise<Extension[]> {
  const language = await languageExtension(path);
  const extensions: Extension[] = [
    ...baseExtensions,
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    EditorView.lineWrapping,
  ];
  if (language) extensions.push(language);
  return extensions;
}

function indentFor(path: string): string {
  const ext = extname(path);
  return ['py', 'php', 'rb', 'sh'].includes(ext) ? '    ' : '  ';
}

export interface EditorCallbacks {
  onState(tab: Tab, state: EditorState, scrollTop: number): void;
  onDirty(tab: Tab): void;
  onCursor(line: number, col: number, selection: number): void;
}

export class EditorHost {
  readonly view: EditorView;
  private current: Tab | null = null;
  private loadToken = 0;

  constructor(private readonly host: HTMLElement, private readonly callbacks: EditorCallbacks) {
    this.view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: '', extensions: this.extensions() }),
    });
    this.view.contentDOM.setAttribute('aria-label', t('editor.aria'));
  }

  private extensions(): Extension[] {
    return [
      ...baseExtensions,
      EditorView.updateListener.of((update) => this.handleUpdate(update)),
    ];
  }

  private handleUpdate(update: ViewUpdate): void {
    const tab = this.current;
    if (!tab) return;
    if (update.docChanged) {
      this.callbacks.onDirty(tab);
    }
    this.callbacks.onState(tab, update.state, this.view.scrollDOM.scrollTop);
    this.reportCursor();
  }

  get activeTab(): Tab | null {
    return this.current;
  }

  snapshot(): void {
    if (!this.current) return;
    this.callbacks.onState(this.current, this.view.state, this.view.scrollDOM.scrollTop);
  }

  async show(tab: Tab, project: ProjectSource): Promise<void> {
    this.snapshot();
    this.current = tab;
    this.loadToken++;
    const token = this.loadToken;
    this.host.classList.add('is-loading');

    if (tab.state) {
      this.view.setState(tab.state);
      this.restoreScroll(tab);
      this.reportCursor();
      this.host.classList.remove('is-loading');
      this.view.focus();
      return;
    }

    try {
      const [content, language] = await Promise.all([project.readFile(tab.path), languageExtension(tab.path)]);
      if (token !== this.loadToken) return;
      const extensions: Extension[] = [
        ...this.extensions(),
        indentUnit.of(indentFor(tab.path)),
        EditorState.readOnly.of(Boolean(project.readOnly)),
        EditorView.editable.of(!project.readOnly),
      ];
      if (language) extensions.push(language);
      const state = EditorState.create({ doc: content, extensions });
      tab.state = state;
      this.view.setState(state);
      this.restoreScroll(tab);
      this.reportCursor();
      this.host.classList.remove('is-loading');
      this.view.focus();
    } catch (error) {
      if (token !== this.loadToken) return;
      const message = error instanceof Error ? error.message : String(error);
      const state = EditorState.create({
        doc: `${t('error.openFile')}\n\n${message}`,
        extensions: [...baseExtensions, EditorState.readOnly.of(true)],
      });
      this.view.setState(state);
      this.host.classList.remove('is-loading');
    }
  }

  private restoreScroll(tab: Tab): void {
    requestAnimationFrame(() => {
      this.view.scrollDOM.scrollTop = tab.scrollTop || 0;
    });
  }

  private reportCursor(): void {
    const head = this.view.state.selection.main.head;
    const line = this.view.state.doc.lineAt(head);
    this.callbacks.onCursor(line.number, head - line.from + 1, this.view.state.selection.ranges.length);
  }

  setValue(value: string, preserveCursor = true): void {
    const doc = this.view.state.doc;
    const selection = preserveCursor ? this.view.state.selection.main.head : 0;
    this.view.dispatch({
      changes: { from: 0, to: doc.length, insert: value },
      selection: { anchor: Math.min(selection, value.length) },
    });
  }

  getValue(): string {
    return this.view.state.doc.toString();
  }

  focus(): void {
    this.view.focus();
  }

  setAriaLabel(label: string): void {
    this.view.contentDOM.setAttribute('aria-label', label);
  }

  updatePhrases(tabs: Tab[]): void {
    const effect = phrasesCompartment.reconfigure(EditorState.phrases.of(phrasesFor(i18n.locale)));
    for (const tab of tabs) {
      if (tab.state) tab.state = tab.state.update({ effects: effect }).state;
    }
    if (this.current?.state) {
      const scrollTop = this.view.scrollDOM.scrollTop;
      this.view.setState(this.current.state);
      requestAnimationFrame(() => { this.view.scrollDOM.scrollTop = scrollTop; });
    }
  }

  goToLine(lineNumber: number): void {
    const total = this.view.state.doc.lines;
    const line = this.view.state.doc.line(Math.max(1, Math.min(total, lineNumber)));
    this.view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
    });
    this.view.focus();
  }

  destroy(): void {
    this.view.destroy();
  }
}
