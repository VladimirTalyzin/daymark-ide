import { setDiagnosticsEffect } from '@codemirror/lint';
import type { Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { h } from '../dom';
import { icon } from '../icons';
import { t } from '../i18n';
import { availableDiagnosticFixes, fixableDiagnostics, type EditorDiagnostic } from './diagnostic-details';

const MARKER_HEIGHT = 12;

interface MarkerGroup<T> {
  top: number;
  markers: T[];
}

/** Group markers in document order so overlapping buttons retain all their actions. */
export function layoutQuickFixMarkers<T>(items: readonly T[], topFor: (item: T) => number): MarkerGroup<T>[] {
  const groups: MarkerGroup<T>[] = [];
  for (const item of items) {
    const top = topFor(item);
    const current = groups.at(-1);
    if (current && top < current.top + MARKER_HEIGHT) current.markers.push(item);
    else groups.push({ top, markers: [item] });
  }
  return groups;
}

interface MarkerButton {
  button: HTMLButtonElement;
  markers: readonly EditorDiagnostic[];
}

type OpenQuickFixes = (view: EditorView, markers: readonly EditorDiagnostic[]) => void;

class QuickFixOverview {
  private readonly dom = h('div', {
    class: 'editor-quick-fix-overview', role: 'group', 'aria-label': t('editor.quickFixMarkers'), hidden: true,
  });
  private readonly buttons = new Map<number, MarkerButton>();
  private counts = new Map<EditorDiagnostic, number>();
  private diagnostics: readonly EditorDiagnostic[] = [];
  private renderedDiagnostics: readonly EditorDiagnostic[] = [];

  constructor(private readonly view: EditorView, private readonly open: OpenQuickFixes) {
    view.dom.append(this.dom);
    this.updateDiagnostics();
  }

  get visible(): boolean {
    return this.diagnostics.length > 0;
  }

  update(update: ViewUpdate): void {
    if (update.docChanged || update.startState.readOnly !== update.state.readOnly
      || update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(setDiagnosticsEffect)))) {
      this.updateDiagnostics();
    } else if (update.geometryChanged) {
      this.measure();
    }
  }

  destroy(): void {
    this.dom.remove();
  }

  private updateDiagnostics(): void {
    const { state } = this.view;
    this.diagnostics = [...fixableDiagnostics(state)].sort((a, b) => a.from - b.from);
    this.counts = new Map(this.diagnostics.map((marker) => [marker, availableDiagnosticFixes(state, marker).length]));
    this.dom.hidden = !this.visible;
    if (this.visible) {
      this.measure();
    } else {
      this.renderedDiagnostics = this.diagnostics;
      this.dom.replaceChildren();
      this.buttons.clear();
    }
  }

  private measure(): void {
    if (!this.visible) return;
    this.view.requestMeasure({
      key: this,
      read: (view) => {
        const diagnostics = this.diagnostics;
        const scroller = view.scrollDOM;
        const height = scroller.clientHeight;
        const top = scroller.getBoundingClientRect().top - view.dom.getBoundingClientRect().top;
        const documentHeight = Math.max(1, height, view.contentHeight);
        const trackHeight = Math.max(0, height - MARKER_HEIGHT);
        const groups = layoutQuickFixMarkers(diagnostics, ({ from }) => {
          const block = view.lineBlockAt(from);
          const center = view.documentPadding.top + block.top + block.height / 2;
          const offset = Math.min(1, Math.max(0, center / documentHeight));
          return Math.round(offset * trackHeight);
        });
        return { diagnostics, top, height, groups };
      },
      write: ({ diagnostics, top, height, groups }) => {
        if (diagnostics !== this.diagnostics || !this.dom.isConnected) return;
        this.dom.style.top = `${top}px`;
        this.dom.style.height = `${height}px`;
        this.renderGroups(groups);
        this.renderedDiagnostics = diagnostics;
      },
    });
  }

  private renderGroups(groups: MarkerGroup<EditorDiagnostic>[]): void {
    const positions = new Set(groups.map(({ markers }) => markers[0].from));
    const activeElement = this.dom.ownerDocument.activeElement;
    let replacedFocus: number | undefined;
    for (const [position, { button }] of this.buttons) {
      if (positions.has(position)) continue;
      if (activeElement === button) replacedFocus = position;
      button.remove();
      this.buttons.delete(position);
    }

    let next = this.dom.firstElementChild;
    const { doc } = this.view.state;
    for (const { top, markers } of groups) {
      const position = markers[0].from;
      let entry = this.buttons.get(position);
      if (!entry) {
        const button = h('button', {
          class: 'editor-quick-fix-marker', type: 'button',
          onclick: () => {
            const current = this.buttons.get(position);
            if (current && this.renderedDiagnostics === this.diagnostics) this.open(this.view, current.markers);
          },
        }, icon('zap', 11));
        entry = { button, markers };
        this.buttons.set(position, entry);
      }
      entry.markers = markers;

      let lastPosition = position;
      let count = 0;
      for (const marker of markers) {
        lastPosition = Math.max(lastPosition, marker.from, marker.to - 1);
        count += this.counts.get(marker) ?? 0;
      }
      const start = doc.lineAt(position).number;
      const end = doc.lineAt(lastPosition).number;
      const label = start === end ? t('editor.quickFixLocation', { count, line: start })
        : t('editor.quickFixRange', { count, start, end });
      const { button } = entry;
      button.dataset.count = String(count);
      button.style.top = `${top}px`;
      button.title = label;
      button.setAttribute('aria-label', label);
      if (button === next) next = next.nextElementSibling;
      else this.dom.insertBefore(button, next);
      if (replacedFocus !== undefined && markers.some((marker) => marker.from === replacedFocus)) {
        button.focus({ preventScroll: true });
      }
    }
  }
}

export function quickFixOverview(open: OpenQuickFixes): Extension {
  return ViewPlugin.define((view) => new QuickFixOverview(view, open), {
    provide: (plugin) => EditorView.editorAttributes.of((view) =>
      view.plugin(plugin)?.visible ? { class: 'has-quick-fix-overview' } : null),
  });
}
