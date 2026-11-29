import { describe, expect, it } from 'vitest';
import { en } from './en';
import { ru } from './ru';
import { zhCN } from './zh-CN';
import { interpolate } from './translate';

describe('catalogs', () => {
  it('contain exactly the same keys', () => {
    const expected = Object.keys(en).sort();
    expect(Object.keys(ru).sort()).toEqual(expected);
    expect(Object.keys(zhCN).sort()).toEqual(expected);
  });

  it('translate core status messages', () => {
    expect(en['status.ready']).toBe('Ready');
    expect(ru['status.ready']).toBe('Готово');
    expect(zhCN['status.ready']).toBe('就绪');
  });
});

describe('interpolation', () => {
  it('replaces named parameters', () => {
    expect(interpolate('Saved: {file}', { file: 'main.ts' })).toBe('Saved: main.ts');
    expect(interpolate('Saved: {file}')).toBe('Saved: {file}');
  });
});
