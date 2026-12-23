import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import preact from '@preact/preset-vite';
import { generateIcons } from './generate-icons.mjs';
import { generateManifest } from './generate-manifests.mjs';
import { createZipArchive } from './package-dist.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

function parseTargets(argv) {
  const arg = argv.find((a) => a.startsWith('--target='));
  if (!arg) return ['chrome', 'firefox'];
  const val = arg.split('=')[1];
  if (val === 'chrome' || val === 'firefox') return [val];
  throw new Error(`Invalid --target value: ${val}. Expected chrome or firefox.`);
}

async function buildTarget(target) {
  const outDir = path.join(rootDir, 'dist', target);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`\n[StaticGEO] Building target: ${target}...`);

  // 1. Build UI pages (panel.html + devtools.html)
  await build({
    root: rootDir,
    base: './',
    plugins: [preact()],
    define: {
      __STATICGEO_TARGET__: JSON.stringify(target),
      __STATICGEO_VERSION__: JSON.stringify(pkg.version),
    },
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: false,
      target: 'es2022',
      rollupOptions: {
        input: {
          panel: path.resolve(rootDir, 'panel.html'),
          devtools: path.resolve(rootDir, 'devtools.html'),
        },
      },
    },
    logLevel: 'warn',
  });

  // 2. Build self-contained background script (works for both Chrome service_worker and Firefox background.scripts)
  await build({
    root: rootDir,
    configFile: false,
    define: {
      __STATICGEO_TARGET__: JSON.stringify(target),
      __STATICGEO_VERSION__: JSON.stringify(pkg.version),
    },
    build: {
      outDir,
      emptyOutDir: false,
      sourcemap: false,
      target: 'es2022',
      lib: {
        entry: path.resolve(rootDir, 'src/extension/background.ts'),
        name: 'StaticGEOBackground',
        formats: ['iife'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          extend: true,
        },
      },
    },
    logLevel: 'warn',
  });

  // 3. Build self-contained content script (DOM collector + highlighter + resizable bottom drawer)
  await build({
    root: rootDir,
    configFile: false,
    define: {
      __STATICGEO_TARGET__: JSON.stringify(target),
      __STATICGEO_VERSION__: JSON.stringify(pkg.version),
    },
    build: {
      outDir,
      emptyOutDir: false,
      sourcemap: false,
      target: 'es2022',
      lib: {
        entry: path.resolve(rootDir, 'src/extension/content.ts'),
        name: 'StaticGEOContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          extend: true,
        },
      },
    },
    logLevel: 'warn',
  });

  // 4. Generate PNG icons & browser-specific manifest + _locales
  generateIcons(outDir);
  generateManifest(target, pkg.version, outDir);

  // 5. Package into distributable .zip (Chrome) or .xpi (Firefox)
  const ext = target === 'firefox' ? 'xpi' : 'zip';
  const archivePath = path.join(rootDir, 'dist', `staticgeo-${target}.${ext}`);
  createZipArchive(outDir, archivePath);
  const sizeKb = (fs.statSync(archivePath).size / 1024).toFixed(1);
  console.log(`[StaticGEO] Packaged ${path.relative(rootDir, archivePath)} (${sizeKb} KB)`);
}

async function main() {
  const targets = parseTargets(process.argv.slice(2));
  for (const target of targets) {
    await buildTarget(target);
  }
}

main().catch((err) => {
  console.error('[StaticGEO] Build failed:', err);
  process.exit(1);
});
