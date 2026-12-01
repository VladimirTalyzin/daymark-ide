import { isolateHistory } from '@codemirror/commands';
import { forEachDiagnostic, setDiagnosticsEffect, type Diagnostic } from '@codemirror/lint';
import { Prec, StateEffect, StateField, type ChangeSet, type EditorState, type Extension, type Text } from '@codemirror/state';
import { closeHoverTooltips, EditorView, keymap, showTooltip, type Tooltip, type TooltipView } from '@codemirror/view';
import { h } from '../dom';
import { t } from '../i18n';
import type { DiagnosticFix, SyntaxIssue } from '../services/syntax';

type DiagnosticTarget = Pick<SyntaxIssue, 'message' | 'rule'>;
export type EditorDiagnostic = Diagnostic & { issue: SyntaxIssue; document: Text };
interface QuickFixOption { marker: EditorDiagnostic; fix: DiagnosticFix }

const setDetails = StateEffect.define<Tooltip | null>();
const details = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, transaction) {
    const effect = transaction.effects.find((entry) => entry.is(setDetails));
    if (effect) return effect.value;
    if (transaction.docChanged || transaction.selection || transaction.startState.readOnly !== transaction.state.readOnly
      || transaction.effects.some((effect) => effect.is(setDiagnosticsEffect))) {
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

function fixChanges(state: EditorState, fix: DiagnosticFix): ChangeSet | null {
  const edits = [...fix.edits].sort((a, b) => a.from - b.from || a.to - b.to);
  let previousEnd = 0;
  for (const { from, to } of edits) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < previousEnd || from > to || to > state.doc.length) return null;
    previousEnd = to;
  }
  const changes = state.changes(edits);
  let changesText = false;
  changes.iterChanges((from, to, _newFrom, _newTo, insert) => {
    if (!changesText && state.doc.sliceString(from, to) !== insert.toString()) changesText = true;
  });
  return changesText ? changes : null;
}

export function availableDiagnosticFixes(state: EditorState, marker: EditorDiagnostic): DiagnosticFix[] {
  if (state.readOnly || state.doc !== marker.document) return [];
  return marker.issue.fixes?.filter((fix) => fixChanges(state, fix) !== null) ?? [];
}

export function fixableDiagnostics(state: EditorState): EditorDiagnostic[] {
  if (state.readOnly) return [];
  const markers: EditorDiagnostic[] = [];
  forEachDiagnostic(state, (diagnostic) => {
    if (!('issue' in diagnostic)) return;
    const marker = diagnostic as EditorDiagnostic;
    if (availableDiagnosticFixes(state, marker).length) markers.push(marker);
  });
  return markers;
}

function isCurrentFixMarker(state: EditorState, marker: EditorDiagnostic): boolean {
  if (state.readOnly || state.doc !== marker.document) return false;
  let current = false;
  forEachDiagnostic(state, (diagnostic) => { if (diagnostic === marker) current = true; });
  return current;
}

function applyFix(view: EditorView, marker: EditorDiagnostic, fix: DiagnosticFix): void {
  const { state } = view;
  if (!isCurrentFixMarker(state, marker)) return;
  const changes = fixChanges(state, fix);
  if (!changes) return;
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

function diagnosticTooltip(view: EditorView, title: string, closeLabel: string): TooltipView {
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
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': closeLabel, onclick: () => closeDetails(view, true) }, '×'),
  ));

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

function renderDetails(view: EditorView, markers: readonly EditorDiagnostic[]): TooltipView {
  const tooltip = diagnosticTooltip(view, t('problems.details'), t('problems.closeDetails'));
  for (const marker of markers) {
    const { issue } = marker;
    const caption = [issue.source, issue.rule].filter(Boolean).join(' · ');
    const fixes = availableDiagnosticFixes(view.state, marker);
    tooltip.dom.append(h('section', { class: 'editor-diagnostic-entry' },
      caption && h('div', { class: 'editor-diagnostic-source', text: caption }),
      h('p', { class: 'editor-diagnostic-message', text: issue.message }),
      ...(issue.details ?? []).map((detail) => h('p', { class: 'editor-diagnostic-note', text: detail })),
      documentation(issue.documentationUrl),
      fixes.length
        ? h('div', { class: 'editor-diagnostic-fixes', 'aria-label': t('problems.quickFixes'), role: 'group' },
          h('div', { class: 'editor-diagnostic-source', text: t('problems.quickFixes') }),
          ...fixes.map((fix) => h('button', {
            type: 'button', class: 'btn btn-primary small', text: fix.title,
            onclick: () => applyFix(view, marker, fix),
          })),
        )
        : h('p', { class: 'editor-diagnostic-note', text: t(view.state.readOnly && issue.fixes?.length ? 'problems.fixReadOnly' : 'problems.noFix') }),
    ));
  }
  return tooltip;
}

function quickFixLabel(state: EditorState, { marker }: QuickFixOption): string {
  const line = state.doc.lineAt(marker.from);
  return [marker.issue.source, marker.issue.rule, t('editor.quickFixPosition', { line: line.number, col: marker.from - line.from + 1 })]
    .filter(Boolean).join(' · ');
}

function showQuickFixChooser(view: EditorView, options: readonly QuickFixOption[]): void {
  const [{ marker }] = options;
  if (!isCurrentFixMarker(view.state, marker)) return;
  showQuickFixTooltip(view, marker.from, (editor) => {
    const tooltip = diagnosticTooltip(editor, t('problems.quickFixes'), t('common.close'));
    tooltip.dom.append(h('div', { class: 'editor-quick-fix-choices' }, ...options.map((option) => h('button', {
      type: 'button', class: 'editor-quick-fix-choice', onclick: () => confirmQuickFix(editor, option, options),
    }, h('span', { text: option.fix.title }), h('small', { text: quickFixLabel(editor.state, option) })))));
    return tooltip;
  });
}

function fixPreview(doc: Text, changes: ChangeSet): HTMLElement {
  const updated = changes.apply(doc);
  const ranges: { from: number; to: number }[] = [];
  changes.iterChangedRanges((from, to) => {
    const start = doc.lineAt(from).from;
    const end = doc.lineAt(to).to;
    const previous = ranges.at(-1);
    if (previous && start <= previous.to + 1) previous.to = end;
    else ranges.push({ from: start, to: end });
  });
  return h('div', { class: 'editor-fix-preview' }, ...ranges.map(({ from, to }) =>
    h('div', { class: 'editor-fix-preview-chunk' },
      h('div', { class: 'editor-fix-before' },
        h('div', { class: 'editor-diagnostic-source', text: t('problems.fixBefore') }),
        h('pre', { text: doc.sliceString(from, to) })),
      h('div', { class: 'editor-fix-after' },
        h('div', { class: 'editor-diagnostic-source', text: t('problems.fixAfter') }),
        h('pre', { text: updated.sliceString(changes.mapPos(from, -1), changes.mapPos(to, 1)) })),
    ),
  ));
}

function confirmQuickFix(view: EditorView, option: QuickFixOption, alternatives?: readonly QuickFixOption[]): void {
  const { marker, fix } = option;
  if (!isCurrentFixMarker(view.state, marker)) return;
  const changes = fixChanges(view.state, fix);
  if (!changes) return;
  showQuickFixTooltip(view, marker.from, (editor) => {
    const tooltip = diagnosticTooltip(editor, t('problems.confirmFix'), t('common.close'));
    tooltip.dom.append(
      h('div', { class: 'editor-diagnostic-source', text: quickFixLabel(editor.state, option) }),
      h('p', { class: 'editor-diagnostic-message', text: fix.title }),
      fixPreview(marker.document, changes),
      h('div', { class: 'editor-fix-confirm-actions' },
        alternatives && h('button', {
          type: 'button', class: 'btn btn-ghost small', text: t('problems.otherFixes'),
          onclick: () => showQuickFixChooser(editor, alternatives),
        }),
        h('button', {
          type: 'button', class: 'btn btn-ghost small', text: t('problems.cancelFix'), onclick: () => closeDetails(editor, true),
        }),
        h('button', {
          type: 'button', class: 'btn btn-primary small', text: t('problems.applyFix'), onclick: () => applyFix(editor, marker, fix),
        }),
      ),
    );
    return tooltip;
  });
}

function showQuickFixTooltip(view: EditorView, pos: number, create: Tooltip['create']): void {
  view.dispatch({
    selection: { anchor: pos },
    effects: [closeHoverTooltips, EditorView.scrollIntoView(pos, { y: 'center' }),
      setDetails.of({ pos, above: true, create })],
  });
}

export function showQuickFixes(view: EditorView, markers: readonly EditorDiagnostic[]): void {
  const options = markers.flatMap((marker) => availableDiagnosticFixes(view.state, marker).map((fix) => ({ marker, fix })));
  if (options.length === 1) confirmQuickFix(view, options[0]);
  else if (options.length > 1) showQuickFixChooser(view, options);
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
