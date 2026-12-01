import { isolateHistory } from '@codemirror/commands';
import { forEachDiagnostic, setDiagnosticsEffect, type Diagnostic } from '@codemirror/lint';
import { Prec, StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import { closeHoverTooltips, EditorView, keymap, showTooltip, type Tooltip, type TooltipView } from '@codemirror/view';
import { h } from '../dom';
import { t } from '../i18n';
import type { DiagnosticFix, SyntaxIssue } from '../services/syntax';

type DiagnosticTarget = Pick<SyntaxIssue, 'message' | 'rule'>;
type EditorDiagnostic = Diagnostic & { issue: SyntaxIssue; document: Text };

const setDetails = StateEffect.define<Tooltip | null>();
const details = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, transaction) {
    const effect = transaction.effects.find((entry) => entry.is(setDetails));
    if (effect) return effect.value;
    if (transaction.docChanged || transaction.selection || transaction.effects.some((effect) => effect.is(setDiagnosticsEffect))) {
      return null;
    }
    return value;
  },
  provide: (field) => showTooltip.from(field),
});

function closeDetails(view: EditorView, focus: boolean): boolean {
  if (!view.state.field(details, false)) return false;
  view.dispatch({ effects: setDetails.of(null) });
  if (focus) view.focus();
  return true;
}

function applyFix(view: EditorView, marker: EditorDiagnostic, fix: DiagnosticFix): void {
  const { state } = view;
  if (state.readOnly || state.doc !== marker.document) return;
  let current = false;
  forEachDiagnostic(state, (diagnostic) => { if (diagnostic === marker) current = true; });
  if (!current) return;

  const edits = [...fix.edits].sort((a, b) => a.from - b.from || a.to - b.to);
  let previousEnd = 0;
  for (const { from, to } of edits) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < previousEnd || from > to || to > state.doc.length) return;
    previousEnd = to;
  }
  const changes = state.changes(edits);
  if (changes.empty || changes.apply(state.doc).eq(state.doc)) return;
  view.dispatch({ changes, annotations: isolateHistory.of('full'), userEvent: 'input.fix' });
  view.focus();
}

function documentation(url: string | undefined): HTMLAnchorElement | null {
  if (!url) return null;
  try {
    const link = new URL(url);
    if (link.protocol === 'https:') {
      return h('a', { href: link.href, target: '_blank', rel: 'noopener noreferrer', text: t('problems.documentation') });
    }
  } catch {
    // An analyzer may supply a malformed documentation URL.
  }
  return null;
}

function renderDetails(view: EditorView, markers: readonly EditorDiagnostic[]): TooltipView {
  const title = t('problems.details');
  const dom = h('div', {
    class: 'editor-diagnostic-details', role: 'dialog', 'aria-label': title, tabindex: '-1',
    onkeydown: (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeDetails(view, true);
      }
    },
  }, h('div', { class: 'editor-diagnostic-header' },
    h('span', { text: title }),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('problems.closeDetails'), onclick: () => closeDetails(view, true) }, '×'),
  ));

  for (const marker of markers) {
    const { issue } = marker;
    const caption = [issue.source, issue.rule].filter(Boolean).join(' · ');
    const fixes = issue.fixes?.filter((fix) => fix.edits.length) ?? [];
    dom.append(h('section', { class: 'editor-diagnostic-entry' },
      caption && h('div', { class: 'editor-diagnostic-source', text: caption }),
      h('p', { class: 'editor-diagnostic-message', text: issue.message }),
      ...(issue.details ?? []).map((detail) => h('p', { class: 'editor-diagnostic-note', text: detail })),
      documentation(issue.documentationUrl),
      fixes.length && !view.state.readOnly
        ? h('div', { class: 'editor-diagnostic-fixes', 'aria-label': t('problems.quickFixes'), role: 'group' },
          h('div', { class: 'editor-diagnostic-source', text: t('problems.quickFixes') }),
          ...fixes.map((fix) => h('button', {
            type: 'button', class: 'btn btn-primary small', text: fix.title,
            onclick: () => applyFix(view, marker, fix),
          })),
        )
        : h('p', { class: 'editor-diagnostic-note', text: t(fixes.length ? 'problems.fixReadOnly' : 'problems.noFix') }),
    ));
  }

  function dismissOutside(event: PointerEvent): void {
    if (event.target instanceof Node && !dom.contains(event.target)) closeDetails(view, false);
  }
  return {
    dom,
    mount() {
      view.dom.ownerDocument.addEventListener('pointerdown', dismissOutside);
      // CodeMirror measures and positions the tooltip before showing it.
      requestAnimationFrame(() => { if (dom.isConnected) dom.focus({ preventScroll: true }); });
    },
    destroy() {
      view.dom.ownerDocument.removeEventListener('pointerdown', dismissOutside);
    },
  };
}

function showDetails(view: EditorView, pos: number, markers: EditorDiagnostic[]): boolean {
  if (!markers.length) return false;
  view.dispatch({
    effects: [closeHoverTooltips, setDetails.of({
      pos, above: true, create: (editor) => renderDetails(editor, markers),
    })],
  });
  return true;
}

export function showDiagnosticAt(view: EditorView, pos: number, target?: DiagnosticTarget): boolean {
  const markers: EditorDiagnostic[] = [];
  forEachDiagnostic(view.state, (diagnostic, from, to) => {
    if (!('issue' in diagnostic)) return;
    const marker = diagnostic as EditorDiagnostic;
    if (target
      ? from === pos && marker.issue.message === target.message && marker.issue.rule === target.rule
      : from <= pos && pos <= to) {
      markers.push(marker);
    }
  });
  return showDetails(view, pos, markers);
}

export function editorDiagnostic(issue: SyntaxIssue, document: Text, from: number, to: number): Diagnostic {
  const marker: EditorDiagnostic = {
    from, to, issue, document,
    severity: issue.severity ?? 'error',
    message: issue.rule ? `${issue.rule} ${issue.message}` : issue.message,
    source: issue.source,
    actions: [{ name: t('problems.details'), apply: (view, position) => showDetails(view, position, [marker]) }],
  };
  return marker;
}

export const diagnosticDetails: Extension = [
  details,
  EditorView.editorAttributes.compute([details], (state) => ({ class: state.field(details) ? 'has-diagnostic-details' : '' })),
  EditorView.domEventHandlers({
    click(event, view) {
      if (event.button !== 0 || event.detail !== 1 || !view.state.selection.main.empty
        || !(event.target instanceof Element) || !event.target.closest('.cm-lintRange, .cm-lintPoint')) return false;
      const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
      return position !== null && showDiagnosticAt(view, position);
    },
  }),
  Prec.high(keymap.of([
    { key: 'Mod-.', run: (view) => showDiagnosticAt(view, view.state.selection.main.head) },
    { key: 'Escape', run: (view) => closeDetails(view, true) },
  ])),
];
