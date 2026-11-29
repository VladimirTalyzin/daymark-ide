import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { unifiedMergeView } from '@codemirror/merge';
import { diffExtensions } from '../editor';

export class DiffView {
  private view: EditorView | null = null;

  constructor(private readonly host: HTMLElement) {}

  async show(path: string, original: string, modified: string): Promise<void> {
    const extensions = await diffExtensions(path);
    const state = EditorState.create({
      doc: modified,
      extensions: [
        ...extensions,
        unifiedMergeView({
          original,
          highlightChanges: true,
          gutter: true,
          mergeControls: false,
          syntaxHighlightDeletions: true,
          collapseUnchanged: { margin: 3, minSize: 4 },
        }),
      ],
    });
    if (!this.view) {
      this.view = new EditorView({ parent: this.host, state });
    } else {
      this.view.setState(state);
    }
    requestAnimationFrame(() => { this.host.scrollTop = 0; });
  }

  focus(): void {
    this.view?.focus();
  }

  destroy(): void {
    this.view?.destroy();
    this.view = null;
  }
}
