/**
 * Builds the Code App as ONE self-contained, minified HTML file
 * (Webresource/index.html) that can be uploaded as a Dataverse web resource
 * (type: Webpage (HTML)).
 *
 * Run from the project root:
 *   npx vite build --config Webresource/kit/vite.webresource.config.ts
 *
 * The app's own source is not edited. The Power Apps SDK and any
 * cross-environment configuration are swapped for same-environment shims at
 * build time.
 */
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { buildInfoDefines } from './buildInfo';

const kitDir = path.dirname(fileURLToPath(import.meta.url));
// The kit lives in <project>/Webresource/kit/: walk up to the project root (the folder with power.config.json / package.json).
const root = (() => {
  for (let d = kitDir; d !== path.dirname(d); d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'power.config.json')) || (fs.existsSync(path.join(d, 'package.json')) && fs.existsSync(path.join(d, 'index.html')))) return d;
  }
  return path.resolve(kitDir, '..', '..');
})();
const norm = (p: string) => path.resolve(p).replace(/\\/g, '/').toLowerCase();

/**
 * Project files whose module must be replaced by a same-environment version.
 * Key: path relative to the project root. Value: path relative to this folder.
 * Example for an app generated with cross-environment table services:
 *   'src/generated/crossEnvironmentConfig.ts': 'shims/crossEnvironmentConfig.ts',
 * Leave empty when the app has no cross-environment configuration.
 */
const FILE_REDIRECTS: Record<string, string> = {
  'src/data/environments.ts': 'shims/environments.ts',
};

function redirectFiles(map: Record<string, string>): Plugin {
  const targets = new Map(Object.entries(map).map(([from, to]) => [norm(path.resolve(root, from)), path.resolve(kitDir, to)]));
  return {
    name: 'webresource:redirect-files',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || targets.size === 0) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved) return null;
      const hit = targets.get(norm(resolved.id.split('?')[0]));
      return hit ?? null;
    },
  };
}

/** A web resource is a single file: inline icons from /public referenced by index.html, drop other public links. */
function inlinePublicLinks(): Plugin {
  const publicDir = path.resolve(root, 'public');
  const mime: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
  return {
    name: 'webresource:inline-public-links',
    // 'pre' = run on the source index.html only, before Vite injects the bundle tags.
    transformIndexHtml: {
      order: 'pre',
      handler(html: string) {
      return html.replace(/<link([^>]*?)href="(?:\.?\/)([^"]+)"([^>]*)>/g, (tag, a, file, b) => {
        if (/^https?:/i.test(file) || file.startsWith('src/')) return tag;
        const abs = path.join(publicDir, file);
        const type = mime[path.extname(file).toLowerCase()];
        if (fs.existsSync(abs) && type) {
          return `<link${a}href="data:${type};base64,${fs.readFileSync(abs).toString('base64')}"${b}>`;
        }
        console.warn(`[webresource] Removed <link> to "${file}" — it would be a separate file that a single web resource cannot serve.`);
        return '';
      });
      },
    },
  };
}

export default defineConfig({
  root,
  base: './',
  publicDir: false,
  plugins: [redirectFiles(FILE_REDIRECTS), react(), inlinePublicLinks(), viteSingleFile({ removeViteModuleLoader: true })],
  resolve: {
    alias: [
      { find: /^@microsoft\/power-apps\/app$/, replacement: path.resolve(kitDir, 'shims/power-apps-app.ts') },
      { find: /^@microsoft\/power-apps\/data$/, replacement: path.resolve(kitDir, 'shims/power-apps-data.ts') },
    ],
  },
  define: { 'process.env.NODE_ENV': JSON.stringify('production'), ...buildInfoDefines(root, 'Web resource') },
  build: {
    // Everything lives in Webresource/: index.html (built), MIGRATION-REPORT.md and kit/.
    // emptyOutDir must stay false, or the build would delete the kit and the report.
    outDir: path.resolve(root, 'Webresource'),
    emptyOutDir: false,
    minify: 'esbuild',
    cssMinify: true,
    sourcemap: false,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 10000,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
