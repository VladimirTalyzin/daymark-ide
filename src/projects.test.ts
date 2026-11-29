import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalProject } from './projects';

type Entry = ReturnType<typeof file> | Directory;

interface Directory {
  kind: 'directory';
  name: string;
  values(): AsyncIterableIterator<Entry>;
}

function file(name: string) {
  return { kind: 'file' as const, name, getFile: async () => new Blob([name]) };
}

function directory(name: string, entries: Entry[]): Directory {
  return {
    kind: 'directory',
    name,
    async *values() {
      yield* entries;
    },
  };
}

function selectFolder(root: Directory): void {
  vi.stubGlobal('window', { showDirectoryPicker: async () => root });
}

afterEach(() => vi.unstubAllGlobals());

describe('createLocalProject', () => {
  it('indexes later folders after finding more than 901 files', async () => {
    const files = Array.from({ length: 925 }, (_, index) => file(`file-${index}.txt`));
    selectFolder(directory('Test', [
      directory('archive', files),
      directory('src', [file('main.php')]),
    ]));

    const project = await createLocalProject();

    expect(project.files).toHaveLength(926);
    expect(project.tree.children?.map((node) => node.name)).toEqual(['archive', 'src']);
    await expect(project.readFile('src/main.php')).resolves.toBe('main.php');
  });

  it('indexes files more than 12 directories deep', async () => {
    const names = Array.from({ length: 13 }, (_, index) => `level-${index + 1}`);
    const entries = names.reduceRight<Entry[]>((children, name) => [directory(name, children)], [file('deep.txt')]);
    selectFolder(directory('Test', entries));

    const project = await createLocalProject();

    const path = [...names, 'deep.txt'].join('/');
    expect(project.files).toEqual([path]);
    await expect(project.readFile(path)).resolves.toBe('deep.txt');
  });
});
