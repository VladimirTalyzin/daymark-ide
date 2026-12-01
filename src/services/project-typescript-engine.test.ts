import { describe, expect, it } from 'vitest';
import { checkTypeScriptProject, findTypeScriptDefinitions } from './project-typescript-engine';

describe('browser TypeScript compiler', { timeout: 20_000 }, () => {
  it('checks inferred projects with standard libraries and distinguishes syntax errors', () => {
    const diagnostics = checkTypeScriptProject([
      ['src/types.ts', 'const title: number = document.title;'],
      ['src/syntax.ts', 'const value = ;'],
      ['src/unconfigured.js', '"label".toUppercase();'],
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
      ['jsconfig.json', '{"compilerOptions":{"checkJs":true},"files":["ignored.js"]}'],
      ['main.ts', 'import { value } from "./value.ts";\nconst wrong: number = value;'],
      ['value.ts', 'export const value = "text";'],
      ['ignored.js', '"label".toUppercase();'],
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
      ['scripts/jsconfig.json', '{"compilerOptions":{"checkJs":true},"files":["run.js"]}'],
      ['scripts/run.js', '"label".toUppercase();'],
    ]);

    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'tool/run.ts', code: 7006 }),
      expect.objectContaining({ path: 'other/tsconfig.json', code: 6046 }),
      expect.objectContaining({ path: 'scripts/run.js', code: 2551 }),
    ]));
    expect(diagnostics).toHaveLength(3);
  });

  it('returns same-file code fixes and related diagnostic context', () => {
    const source = 'const label = "😀"; label.toUppercase();';
    const diagnostics = checkTypeScriptProject([
      ['src/main.ts', source],
      ['src/related.ts', 'const user: { name: string } = {};'],
    ]);
    const misspelling = diagnostics.find((issue) => issue.path === 'src/main.ts' && issue.code === 2551);
    const start = source.indexOf('toUppercase');
    expect(misspelling).toMatchObject({
      source: 'TypeScript',
      fixes: expect.arrayContaining([expect.objectContaining({ edits: [{ from: start, to: start + 'toUppercase'.length, insert: 'toUpperCase' }] })]),
    });
    expect(diagnostics.find((issue) => issue.code === 2741)?.details).toEqual([
      "src/related.ts:1:15 'name' is declared here.",
    ]);
  });

  it('offers fixes for checked JavaScript without editing another file', () => {
    const source = 'import { Item } from "./item.js";\nnew Item().missing();\n"label".toUppercase();';
    const diagnostics = checkTypeScriptProject([
      ['jsconfig.json', '{"compilerOptions":{"checkJs":true},"include":["src"]}'],
      ['src/main.js', source],
      ['src/item.js', 'export class Item {}'],
    ]);
    const missingMember = diagnostics.find((issue) => issue.path === 'src/main.js' && issue.code === 2339);
    expect(missingMember).toBeDefined();
    expect(missingMember?.fixes).toBeUndefined();
    expect(diagnostics.find((issue) => issue.path === 'src/main.js' && issue.code === 2551)?.fixes?.length).toBeGreaterThan(0);
  });
});

describe('browser TypeScript definitions', { timeout: 20_000 }, () => {
  it('resolves an aliased import against the latest project snapshot', () => {
    const source = 'import { answer as value } from "@src/answer";\nvalue.toFixed();';
    const files = [
      ['tsconfig.json', '{"compilerOptions":{"module":"ESNext","moduleResolution":"Bundler","paths":{"@src/*":["./src/*"]}}}'],
      ['src/main.ts', source],
      ['src/answer.ts', '\n\nexport const answer = 42;'],
    ] as const;

    expect(findTypeScriptDefinitions(files, 'src/main.ts', source.lastIndexOf('value') + 1)).toEqual([
      { path: 'src/answer.ts', line: 3, column: 14 },
    ]);
  });

  it('follows a solution config to the referenced project that owns the file', () => {
    const source = 'import { answer } from "@library";\nanswer.toFixed();';
    expect(findTypeScriptDefinitions([
      ['tsconfig.json', '{"files":[],"references":[{"path":"./packages/app/tsconfig.app.json"}]}'],
      ['packages/app/tsconfig.app.json', '{"compilerOptions":{"paths":{"@library":["../library/index.ts"]}},"include":["index.ts"],"references":[{"path":"../library"}]}'],
      ['packages/app/index.ts', source],
      ['packages/library/tsconfig.json', '{"compilerOptions":{"composite":true},"include":["index.ts"]}'],
      ['packages/library/index.ts', 'export const answer = 42;'],
    ], 'packages/app/index.ts', source.lastIndexOf('answer'))).toEqual([
      { path: 'packages/library/index.ts', line: 1, column: 14 },
    ]);
  });

  it('resolves a same-file symbol and omits unavailable or current locations', () => {
    const source = 'const label = 42;\nlabel.toFixed();\nMath.PI;';
    const files = [['main.ts', source]] as const;
    expect(findTypeScriptDefinitions(files, 'main.ts', source.lastIndexOf('label'))).toEqual([
      { path: 'main.ts', line: 1, column: 7 },
    ]);
    expect(findTypeScriptDefinitions(files, 'main.ts', source.indexOf('label') + 1)).toEqual([]);
    expect(findTypeScriptDefinitions(files, 'main.ts', source.indexOf('Math'))).toEqual([]);
  });
});
