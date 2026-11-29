import { copyFile, mkdir } from 'node:fs/promises';

const fromHere = (path) => new URL(path, import.meta.url);
await mkdir(fromHere('./dist/assets/'), { recursive: true });

const files = {
  './index.html': './dist/index.html',
  './style.css': './dist/style.css',
  './site.js': './dist/site.js',
  '../public/icons/favicon.svg': './dist/assets/favicon.svg',
  '../docs/screenshot.png': './dist/assets/editor-dark.png',
  '../docs/screenshot-light.png': './dist/assets/editor-light.png',
};
await Promise.all(Object.entries(files).map(([source, target]) => copyFile(fromHere(source), fromHere(target))));
