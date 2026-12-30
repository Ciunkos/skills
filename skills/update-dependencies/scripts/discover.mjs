/* Discovery: walk the configured roots for git repositories (and their submodules), list each
   repository's files with git (so .gitignore is respected and node_modules never scanned), and
   run every detector. Read-only. */
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join, basename, relative, resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { detectors } from './detectors/index.mjs';

const expand = (p) => resolve(String(p).replace(/^~(?=\/|$)/, homedir()));
const SKIP = new Set(['node_modules', 'Library', '.Trash', '.cache', '.npm', '.git', 'Applications', 'Movies', 'Music', 'Pictures', '.wrangler', 'dist', 'build', 'DerivedData', 'Pods']);

/* Glob with ~, **, * and ? → RegExp over absolute paths. */
export const globToRegExp = (glob) => {
  const g = expand(glob.startsWith('**') ? '/' + glob : glob).replace(/^\/\*\*/, '**');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') { re += '.*'; i++; if (g[i + 1] === '/') i++; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
};

/* Exclusion is a ban: a matching path is never walked, listed, planned, or touched.
   A pattern without glob characters ("~/backup", "/Volumes/Old") bans that directory and
   everything below it, on a path boundary. Globs (~, **, *, ?) match absolute paths. */
export const isExcluded = (path, patterns = []) => {
  const p = expand(path);
  return patterns.some((pattern) => {
    if (!/[*?]/.test(pattern)) { const dir = expand(pattern).replace(/\/+$/, ''); return p === dir || p.startsWith(dir + '/'); }
    const re = globToRegExp(pattern);
    return re.test(p) || re.test(p + '/');
  });
};

const git = (dir, args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });

export const hasCommits = (dir) => { try { git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']); return true; } catch { return false; } };

export const findRepos = (roots, { exclude = [], maxDepth = 4 } = {}) => {
  const found = new Set();
  const walk = (dir, depth) => {
    if (isExcluded(dir, exclude)) return;
    /* A .git without a single commit (an accidental `git init` in a home folder) is not a project:
       treating it as one would hide every repository below it. Walk past it instead. */
    if (existsSync(join(dir, '.git')) && hasCommits(dir)) {
      found.add(dir);
      try { for (const sub of git(dir, ['submodule', 'foreach', '--quiet', '--recursive', 'pwd']).split('\n').filter(Boolean)) if (!isExcluded(sub, exclude)) found.add(sub); } catch { /* no submodules or git error */ }
      return;
    }
    if (depth >= maxDepth) return;
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink() || SKIP.has(e.name) || (e.name.startsWith('.') && e.name !== '.config')) continue;
      walk(join(dir, e.name), depth + 1);
    }
  };
  for (const r of roots) if (!isExcluded(r, exclude)) walk(expand(r), 0);
  return [...found].sort();
};

/* `exclude` also bans folders inside a repository: a nested project there is not read or planned. */
export const repoFiles = (dir, exclude = []) => {
  try { return git(dir, ['ls-files', '-co', '--exclude-standard']).split('\n').filter((f) => f && !(exclude.length && isExcluded(join(dir, f), exclude))).sort(); }
  catch { return []; }
};

/* Unique, readable name: the folder name, or parent/folder when two repos share a name. */
export const nameRepos = (paths) => {
  const counts = paths.reduce((m, p) => m.set(basename(p), (m.get(basename(p)) || 0) + 1), new Map());
  return Object.fromEntries(paths.map((p) => [counts.get(basename(p)) > 1 ? relative(homedir(), p) : basename(p), p]));
};

export const discover = ({ roots = ['~'], exclude = [], maxDepth } = {}) => {
  const repos = {};
  for (const [name, path] of Object.entries(nameRepos(findRepos(roots, { exclude, maxDepth })))) {
    const files = repoFiles(path, exclude);
    const findings = detectors.flatMap((d) => d.detect(path, files));
    const ecosystems = [...new Set(findings.map((f) => f.ecosystem))];
    if (ecosystems.length) repos[name] = { path, ecosystems, findings };
  }
  return repos;
};

export const isDirty = (dir) => {
  try { return git(dir, ['status', '--porcelain']).split('\n').filter(Boolean); } catch { return ['not a git repository']; }
};

/* Dirty paths (git status --porcelain lines) that are not among `own`, the files earlier runs
   recorded changing here. A run's own uncommitted work must not make the next plan skip the
   repository; anything else still means someone is working there. */
export const foreignChanges = (dirty, own = []) => {
  const path = (line) => line.slice(3).split(' -> ').pop().replace(/^"|"$/g, '').replace(/\/$/, '');
  const mine = (p) => own.some((o) => p === o || p.startsWith(o + '/') || o.startsWith(p + '/'));
  return dirty.map(path).filter((p) => !mine(p));
};

export const stat = (p) => { try { return statSync(p); } catch { return null; } };
