import { forEachDiagnostic, setDiagnosticsEffect } from '@codemirror/lint';
import type { Extension } from '@codemirror/state';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import { h } from '../dom';
import { icon } from '../icons';
import { t } from '../i18n';

interface EditorError {
  position: number;
  message: string;
}

const MARKER_HEIGHT = 8;

class ErrorOverview {
  private readonly count = h('span');
  private readonly button: HTMLButtonElement;
  private readonly track = h('div', {
    class: 'editor-error-track', role: 'group', 'aria-label': t('editor.problemMarkers'),
  });
  private readonly dom: HTMLElement;
  private errors: EditorError[] = [];

  constructor(
    private readonly view: EditorView,
    openProblems: () => void,
    private readonly goToPosition: (position: number) => void,
  ) {
    this.button = h('button', {
      class: 'editor-error-count', type: 'button', 'aria-controls': 'panel-bottom', onclick: openProblems,
    }, icon('warning', 13), this.count);
    this.dom = h('div', { class: 'editor-error-overview', hidden: true }, this.button, this.track);
    view.dom.append(this.dom);
    this.updateErrors();
  }

  update(update: ViewUpdate): void {
    if (update.docChanged || update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(setDiagnosticsEffect)))) {
      this.updateErrors();
    } else if (update.geometryChanged) {
      this.measure();
    }
  }

  destroy(): void {
    this.dom.remove();
  }

  private updateErrors(): void {
    this.errors = [];
    forEachDiagnostic(this.view.state, (diagnostic, position) => {
      if (diagnostic.severity === 'error') this.errors.push({ position, message: diagnostic.message });
    });
    this.errors.sort((a, b) => a.position - b.position);
    this.dom.hidden = !this.errors.length;
    if (this.dom.hidden) {
      this.track.replaceChildren();
      return;
    }
    this.count.textContent = String(this.errors.length);
    const label = t('editor.problemsCount', { count: this.errors.length });
    this.button.title = label;
    this.button.setAttribute('aria-label', label);
    this.measure();
  }

  private measure(): void {
    if (!this.errors.length) return;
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
        const markers: { error: EditorError; top: number }[] = [];
        let previousTop = -MARKER_HEIGHT;
        for (const error of this.errors) {
          const block = view.lineBlockAt(error.position);
          const center = view.documentPadding.top + block.top + block.height / 2;
          const offset = Math.min(1, Math.max(0, center / documentHeight));
          const markerTop = Math.round(offset * trackHeight);
          if (markerTop - previousTop < MARKER_HEIGHT) continue;
          markers.push({ error, top: markerTop });
          previousTop = markerTop;
        }
        return { top, right, height, markers };
      },
      write: ({ top, right, height, markers }, view) => {
        if (this.dom.hidden || !this.dom.isConnected) return;
        this.dom.style.top = `${top}px`;
        this.dom.style.right = `${right}px`;
        this.dom.style.height = `${height}px`;
        this.track.replaceChildren(...markers.map(({ error, top: markerTop }) => {
          const line = view.state.doc.lineAt(error.position);
          const label = t('editor.problemLocation', { line: line.number, col: error.position - line.from + 1, message: error.message });
          return h('button', {
            class: 'editor-error-marker', type: 'button', tabindex: -1, title: label, 'aria-label': label,
            style: `top:${markerTop}px`, onclick: () => this.goToPosition(error.position),
          });
        }));
      },
    });
  }
}

export function errorOverview(openProblems: () => void, goToPosition: (position: number) => void): Extension {
  return ViewPlugin.define((view) => new ErrorOverview(view, openProblems, goToPosition));
}
