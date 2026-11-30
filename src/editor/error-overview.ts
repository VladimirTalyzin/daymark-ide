import { forEachDiagnostic, setDiagnosticsEffect } from '@codemirror/lint';
import type { Extension } from '@codemirror/state';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import { h } from '../dom';
import { icon } from '../icons';
import { t } from '../i18n';

interface EditorDiagnostic {
  position: number;
  message: string;
  severity: 'error' | 'warning';
}

const MARKER_HEIGHT = 8;

export function layoutDiagnosticMarkers(
  diagnostics: readonly EditorDiagnostic[],
  topForPosition: (position: number) => number,
): { diagnostic: EditorDiagnostic; top: number }[] {
  const nextTop = { error: 0, warning: 0 };
  const markers: { diagnostic: EditorDiagnostic; top: number }[] = [];
  for (const diagnostic of diagnostics) {
    const top = topForPosition(diagnostic.position);
    if (top < nextTop[diagnostic.severity]) continue;
    markers.push({ diagnostic, top });
    nextTop[diagnostic.severity] = top + MARKER_HEIGHT;
  }
  return markers;
}

class ErrorOverview {
  private readonly button: HTMLButtonElement;
  private readonly track = h('div', {
    class: 'editor-error-track', role: 'group', 'aria-label': t('editor.problemMarkers'),
  });
  private readonly dom: HTMLElement;
  private diagnostics: EditorDiagnostic[] = [];

  constructor(
    private readonly view: EditorView,
    openProblems: () => void,
    private readonly goToPosition: (position: number) => void,
  ) {
    this.button = h('button', {
      class: 'editor-error-count', type: 'button', 'aria-controls': 'panel-bottom', onclick: openProblems,
    });
    this.dom = h('div', { class: 'editor-error-overview', hidden: true }, this.button, this.track);
    view.dom.append(this.dom);
    this.updateDiagnostics();
  }

  update(update: ViewUpdate): void {
    if (update.docChanged || update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(setDiagnosticsEffect)))) {
      this.updateDiagnostics();
    } else if (update.geometryChanged) {
      this.measure();
    }
  }

  destroy(): void {
    this.dom.remove();
  }

  private updateDiagnostics(): void {
    this.diagnostics = [];
    let errors = 0;
    let warnings = 0;
    forEachDiagnostic(this.view.state, ({ severity, message }, position) => {
      if (severity !== 'error' && severity !== 'warning') return;
      if (severity === 'error') errors++;
      else warnings++;
      this.diagnostics.push({ position, message, severity });
    });
    this.diagnostics.sort((a, b) => a.position - b.position);
    this.dom.hidden = !this.diagnostics.length;
    if (this.dom.hidden) {
      this.track.replaceChildren();
      return;
    }
    this.dom.classList.toggle('has-mixed-markers', errors > 0 && warnings > 0);
    this.button.dataset.severity = errors ? 'error' : 'warning';
    this.button.replaceChildren();
    if (errors) this.button.append(h('span', { class: 'editor-diagnostic-tally' }, icon('close', 13), String(errors)));
    if (warnings) this.button.append(h('span', { class: 'editor-diagnostic-tally is-warning' }, icon('warning', 13), String(warnings)));
    const label = t('editor.problemsCount', { errors, warnings });
    this.button.title = label;
    this.button.setAttribute('aria-label', label);
    this.measure();
  }

  private measure(): void {
    if (!this.diagnostics.length) return;
    this.view.requestMeasure({
      key: this,
      read: (view) => {
        const scroller = view.scrollDOM;
        const height = scroller.clientHeight;
        const top = scroller.getBoundingClientRect().top - view.dom.getBoundingClientRect().top;
        const scrollbar = scroller.offsetWidth - scroller.clientWidth;
        const right = scrollbar || (scroller.scrollHeight > height ? 8 : 2);
        const documentHeight = Math.max(1, height, view.contentHeight);
        const trackHeight = Math.max(0, height - MARKER_HEIGHT);
        const markers = layoutDiagnosticMarkers(this.diagnostics, (position) => {
          const block = view.lineBlockAt(position);
          const center = view.documentPadding.top + block.top + block.height / 2;
          const offset = Math.min(1, Math.max(0, center / documentHeight));
          return Math.round(offset * trackHeight);
        });
        return { top, right, height, markers };
      },
      write: ({ top, right, height, markers }, view) => {
        if (this.dom.hidden || !this.dom.isConnected) return;
        this.dom.style.top = `${top}px`;
        this.dom.style.right = `${right}px`;
        this.dom.style.height = `${height}px`;
        this.track.replaceChildren(...markers.map(({ diagnostic, top: markerTop }) => {
          const { position, message, severity } = diagnostic;
          const line = view.state.doc.lineAt(position);
          const label = t('editor.problemLocation', {
            line: line.number, col: position - line.from + 1, message,
            severity: t(severity === 'error' ? 'problems.severityError' : 'problems.severityWarning'),
          });
          return h('button', {
            class: 'editor-error-marker', type: 'button', tabindex: -1, title: label, 'aria-label': label,
            dataset: { severity }, style: `top:${markerTop}px`, onclick: () => this.goToPosition(position),
          });
        }));
      },
    });
  }
}

export function errorOverview(openProblems: () => void, goToPosition: (position: number) => void): Extension {
  return ViewPlugin.define((view) => new ErrorOverview(view, openProblems, goToPosition));
}
