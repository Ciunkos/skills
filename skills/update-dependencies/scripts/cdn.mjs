/* cdn.mjs: libraries a repository loads from a public CDN by URL. They are in no manifest or
   lockfile, so npm audit and Dependabot never see them, however old the pinned version is. The
   plan lists each one with the advisories its version has. Read-only: git grep over code files. */
import { execFileSync } from 'node:child_process';
import { isExcluded } from './discover.mjs';
import { join } from 'node:path';

const HOSTS = 'cdn\\.jsdelivr\\.net/npm/|unpkg\\.com/|esm\\.sh/|cdn\\.skypack\\.dev/|cdnjs\\.cloudflare\\.com/ajax/libs/';
const CODE = ['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'html', 'htm', 'vue', 'svelte', 'astro', 'ejs', 'php', 'py'].map((e) => `*.${e}`);
const NPM_URL = /(?:cdn\.jsdelivr\.net\/npm|unpkg\.com|esm\.sh|cdn\.skypack\.dev)\/((?:@[\w.-]+\/)?[\w.-]+)@([\w.^~+-]*)/g;
const CDNJS_URL = /cdnjs\.cloudflare\.com\/ajax\/libs\/([\w.-]+)\/([\w.+-]*)/g;

/* [{ name, version, files: ["path:line"] }] sorted by name. `version` is null when the code builds
   it at run time. `keep(path)` filters files, for example to leave tests out. */
export const cdnLibraries = (dir, keep = () => true, exclude = []) => {
  let text = '';
  try {
    text = execFileSync('git', ['-C', dir, 'grep', '--untracked', '-nIE', HOSTS, '--', ...CODE, ':!*.min.js', ':!**/vendor/**', ':!vendor/**'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });
  } catch { return []; /* exit 1: no match */ }
  const found = new Map();
  for (const row of text.split('\n')) {
    const m = /^(.+?):(\d+):(.*)$/.exec(row);
    if (!m || !keep(m[1]) || isExcluded(join(dir, m[1]), exclude)) continue;
    for (const [, name, version] of [...m[3].matchAll(NPM_URL), ...m[3].matchAll(CDNJS_URL)]) {
      const key = `${name}@${version}`;
      if (!found.has(key)) found.set(key, { name, version: version || null, files: [] });
      found.get(key).files.push(`${m[1]}:${m[2]}`);
    }
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, l]) => l);
};
