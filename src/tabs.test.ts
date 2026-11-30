import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { TabManager } from './tabs';

function make(): TabManager {
  return new TabManager({ onChange: () => {} });
}

describe('TabManager', () => {
  it('keeps the newest tabs when capacity is exceeded', () => {
    const m = make();
    m.capacity = 3;
    for (const name of ['a', 'b', 'c', 'd']) m.open(name, name, { silent: true });
    expect(m.tabs.map((tab) => tab.path)).toEqual(['b', 'c', 'd']);
  });

  it('never auto-closes pinned tabs', () => {
    const m = make();
    m.capacity = 3;
    m.open('a', 'a', { pinned: true, silent: true });
    for (const name of ['b', 'c', 'd']) m.open(name, name, { silent: true });
    expect(m.tabs.map((tab) => tab.path)).toEqual(['a', 'c', 'd']);
    expect(m.tabs[0].pinned).toBe(true);
  });

  it('replaces a clean preview tab', () => {
    const m = make();
    m.open('a', 'a', { preview: true, silent: true });
    m.open('b', 'b', { preview: true, silent: true });
    expect(m.tabs.map((tab) => tab.path)).toEqual(['b']);
    expect(m.tabs[0].preview).toBe(true);
  });

  it('promotes a preview tab when opened permanently', () => {
    const m = make();
    m.open('a', 'a', { preview: true, silent: true });
    m.open('a', 'a', { preview: false, silent: true });
    expect(m.tabs[0].preview).toBe(false);
  });

  it('restores pinned tabs and active path', () => {
    const m = make();
    m.restore([{ path: 'src/a.ts', pinned: true }, { path: 'src/b.ts' }], 'src/b.ts');
    expect(m.tabs.map((tab) => tab.path)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(m.tabs[0].pinned).toBe(true);
    expect(m.activePath).toBe('src/b.ts');
  });

  it('activates a neighbour after closing the active tab', () => {
    const m = make();
    for (const name of ['a', 'b', 'c']) m.open(name, name, { silent: true });
    m.activate('b', true);
    expect(m.close('b')).toBe(true);
    expect(m.activePath).toBe('c');
  });

  it('keeps the editor state and pin when an active tab is renamed', () => {
    const m = make();
    m.open('src/a.ts', 'a.ts', { pinned: true });
    const state = EditorState.create({ doc: 'const value = 1;' });
    m.saveState('src/a.ts', state, 52);

    m.rename('src/a.ts', 'src/b.ts', true);

    expect(m.active).toMatchObject({ path: 'src/b.ts', name: 'b.ts', pinned: true, scrollTop: 52 });
    expect(m.active?.state).toBe(state);
    expect(m.serialize()).toEqual([{ path: 'src/b.ts', pinned: true }]);
  });

  it('does not close a dirty tab without force', () => {
    const m = make();
    m.open('a', 'a', { silent: true });
    m.setDirty('a', true);
    expect(m.close('a')).toBe(false);
    expect(m.tabs).toHaveLength(1);
    expect(m.close('a', true)).toBe(true);
  });
});
