import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const PUBLIC_SHELL_FILES = [
  'manifest.webmanifest',
  'icons/favicon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

function serviceWorker(): Plugin {
  return {
    name: 'daymark-service-worker',
    apply: 'build',
    generateBundle: {
      order: 'post',
      async handler(_output, bundle) {
        const { build, publicDir } = this.environment.config;
        const files = new Set(['index.html', ...PUBLIC_SHELL_FILES]);
        function addStaticChunk(fileName: string): void {
          const chunk = bundle[fileName];
          if (files.has(fileName) || chunk?.type !== 'chunk') return;
          files.add(fileName);
          for (const css of chunk.viteMetadata?.importedCss ?? []) files.add(css);
          for (const dependency of chunk.imports) addStaticChunk(dependency);
        }
        for (const output of Object.values(bundle)) {
          if (output.type === 'chunk' && output.isEntry) addStaticChunk(output.fileName);
          // With CSS splitting disabled, Vite links the extracted stylesheet directly from index.html.
          if (!build.cssCodeSplit && output.type === 'asset' && output.fileName.endsWith('.css')) files.add(output.fileName);
        }

        const template = await readFile(join(publicDir, 'sw.js'), 'utf8');
        const release = createHash('sha256').update(template);
        for (const name of Object.keys(bundle).sort()) {
          const output = bundle[name];
          release.update(`\0${name}\0`).update(output.type === 'chunk' ? output.code : output.source);
        }
        const publicFiles = await Promise.all(PUBLIC_SHELL_FILES.map((name) => readFile(join(publicDir, name))));
        for (const file of publicFiles) release.update(file);

        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: template
            .replace("/* DAYMARK_BUILD */ 'unbuilt'", JSON.stringify(release.digest('hex').slice(0, 20)))
            .replace("/* DAYMARK_PRECACHE */ ['index.html']", JSON.stringify([...files].sort())),
        });
      },
    },
  };
}

export default defineConfig({
  plugins: [serviceWorker()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: {
    target: 'es2022',
    cssCodeSplit: false,
    reportCompressedSize: true,
    // Prettier's language plugins are lazy, on-demand chunks. The core editor stays ~160 KB gzip.
    chunkSizeWarningLimit: 1000,
  },
});
