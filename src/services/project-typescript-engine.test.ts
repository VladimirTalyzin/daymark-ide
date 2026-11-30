import { describe, expect, it } from 'vitest';
import { checkTypeScriptProject } from './project-typescript-engine';

describe('browser TypeScript compiler', { timeout: 20_000 }, () => {
  it('checks inferred projects with standard libraries and distinguishes syntax errors', () => {
    const diagnostics = checkTypeScriptProject([
      ['src/types.ts', 'const title: number = document.title;'],
      ['src/syntax.ts', 'const value = ;'],
      ['node_modules/unrelated/index.ts', 'const ignored: number = "bad";'],
    ]);

    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'src/types.ts', line: 1, column: 7, code: 2322 }),
      expect.objectContaining({ path: 'src/syntax.ts', line: 1, column: 15, code: 1109, syntax: true }),
    ]));
    expect(diagnostics).toHaveLength(2);
  });

  it('uses TypeScript config inheritance, globs, path aliases and local package declarations', () => {
    const diagnostics = checkTypeScriptProject([
      ['tsconfig.json', JSON.stringify({
        extends: 'shared-config/base.json',
        include: ['src/**/*.ts'],
        exclude: ['src/ignored'],
      })],
      ['node_modules/shared-config/package.json', '{"name":"shared-config"}'],
      ['node_modules/shared-config/base.json', JSON.stringify({
        compilerOptions: {
          strict: true,
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          paths: { '@src/*': ['${configDir}/src/*'] },
        },
      })],
      ['node_modules/dependency/package.json', '{"name":"dependency","types":"index.d.ts"}'],
      ['node_modules/dependency/index.d.ts', 'export const answer: number;'],
      ['src/main.ts', 'import { answer } from "dependency";\nimport { label } from "@src/label";\nconst wrong: string = answer;\nlabel(wrong);'],
      ['src/label.ts', 'export const label = (text: string): string => text;'],
      ['src/ignored/bad.ts', 'const ignored: number = "bad";'],
      ['outside.ts', 'const ignored: number = "bad";'],
    ]);

    expect(diagnostics).toEqual([
      expect.objectContaining({ path: 'src/main.ts', line: 3, column: 7, code: 2322 }),
    ]);
  });

  it('checks nested referenced projects and resolves imports from their source', () => {
    const diagnostics = checkTypeScriptProject([
      ['tsconfig.json', '{"files":[],"references":[{"path":"./packages/app"}]}'],
      ['packages/app/tsconfig.json', '{"include":["index.ts"],"references":[{"path":"../library/tsconfig.build.json"}]}'],
      ['packages/app/index.ts', 'import { answer } from "../library/index";\nconst wrong: string = answer;'],
      ['packages/library/tsconfig.build.json', '{"compilerOptions":{"composite":true},"include":["index.ts"]}'],
      ['packages/library/index.ts', 'export const answer: number = "bad";'],
    ]);

    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'packages/app/index.ts', line: 2, column: 7, code: 2322 }),
      expect.objectContaining({ path: 'packages/library/index.ts', line: 1, column: 14, code: 2322 }),
    ]));
    expect(diagnostics).toHaveLength(2);
  });

  it('checks with noEmit even when the config enables output or TypeScript extension imports', () => {
    const diagnostics = checkTypeScriptProject([
      ['tsconfig.json', '{"compilerOptions":{"allowImportingTsExtensions":true,"noEmit":false},"files":["main.ts"]}'],
      ['main.ts', 'import { value } from "./value.ts";\nconst wrong: number = value;'],
      ['value.ts', 'export const value = "text";'],
    ]);

    expect(diagnostics).toEqual([
      expect.objectContaining({ path: 'main.ts', line: 2, column: 7, code: 2322 }),
    ]);
  });

  it('uses nested conventional configurations and retains config diagnostics', () => {
    const diagnostics = checkTypeScriptProject([
      ['tool/tsconfig.json', '{"files":["run.ts"],"compilerOptions":{"strict":true}}'],
      ['tool/run.ts', 'export function run(value) { return value; }'],
      ['tool/excluded.ts', 'const ignored: number = "bad";'],
      ['other/tsconfig.json', '{"compilerOptions":{"target":"onmars"},"include":["index.ts"]}'],
      ['other/index.ts', 'export const value = true;'],
    ]);

    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'tool/run.ts', code: 7006 }),
      expect.objectContaining({ path: 'other/tsconfig.json', code: 6046 }),
    ]));
    expect(diagnostics).toHaveLength(2);
  });
});
