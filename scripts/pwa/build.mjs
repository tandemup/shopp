// Genera el identificador de compilación y el manifiesto público de versión.
// Uso: npm run build (también desde Netlify).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const root = process.cwd();
const builtAt = new Date().toISOString();
const commit = String(process.env.COMMIT_REF || process.env.GITHUB_SHA || '').trim();
const deployId = String(process.env.DEPLOY_ID || '').trim();
// UUID por compilación: funciona también al republicar un mismo commit.
const buildId = `${builtAt.replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;

const env = { ...process.env, EXPO_PUBLIC_SHOPP_BUILD_ID: buildId };
const isWindows = process.platform === 'win32';
const expoBin = isWindows ? 'npx.cmd' : 'npx';
const build = spawnSync(expoBin, ['expo', 'export', '--platform', 'web'], {
  cwd: root,
  env,
  stdio: 'inherit',
});
if (build.error) {
  console.error('[Shopp] No se pudo ejecutar Expo:', build.error);
  process.exit(1);
}
if (build.status !== 0) process.exit(build.status || 1);

const dist = resolve(root, 'dist');
mkdirSync(dist, { recursive: true });
const indexPath = resolve(dist, 'index.html');
let html = readFileSync(indexPath, 'utf8');
for (const [name, content] of [
  ['apple-mobile-web-app-capable', 'yes'],
  ['apple-mobile-web-app-status-bar-style', 'default'],
]) {
  const tag = `<meta name="${name}" content="${content}">`;
  const existing = new RegExp(`<meta\\b[^>]*\\bname=["']${name}["'][^>]*>`, 'i');
  html = existing.test(html) ? html.replace(existing, tag) : html.replace(/<\/head>/i, `${tag}\n</head>`);
}
writeFileSync(indexPath, html);

const version = {
  schema: 1,
  buildId,
  builtAt,
  commit: commit || null,
  deployId: deployId || null,
};
writeFileSync(resolve(dist, 'version.json'), JSON.stringify(version, null, 2) + '\n');
console.log('[Shopp] Version web publicada:', version.buildId);

// Cache only compiled static app resources. Never cache chat or API responses.
const { readdirSync } = await import('node:fs');
const precache = [];
function visit(dir, prefix) {
  for (const entry of readdirSync(dir, {withFileTypes:true})) {
    const name = prefix + '/' + encodeURIComponent(entry.name);
    if (entry.isDirectory()) visit(resolve(dir, entry.name), name);
    else if (/\.(js|css|woff2?|ttf|otf|wasm)$/i.test(name) ||
      (name.startsWith('/assets/') && /\.(svg|png|webp|jpg)$/i.test(name))) precache.push(name);
  }
}
visit(dist, '');
const worker = readFileSync(resolve(root, 'public/sw.js'), 'utf8')
  .replace('__BUILD_ID__', buildId)
  .replace('/*PRECACHE*/[]', JSON.stringify(precache.filter(path => path !== '/sw.js')));
writeFileSync(resolve(dist, 'sw.js'), worker);
