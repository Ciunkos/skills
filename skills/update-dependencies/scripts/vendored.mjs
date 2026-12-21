/* vendored.mjs: third-party code a repository keeps in its own tree (a `vendor/` directory of
   tracked files). An npm upgrade does not reach it: built output stays at the old version until
   its build script runs again, and hand-copied files have no version the plan can see. The plan
   lists both, and assert fails when built output was left untouched after an upgrade. */

const builderScript = (f) => /(^|\/)scripts\/[^/]*vendor[^/]*\.(mjs|cjs|js|ts|sh)$/.test(f);

/* [{ dir, files, builders }], one per vendor directory, sorted by path. `builders` are the
   package scripts and script files that look like they produce vendored output; empty means
   nothing in the repository builds it. */
export const findVendored = (files, pkg = {}) => {
  const dirs = new Map();
  for (const f of files) {
    const parts = f.split('/'), at = parts.indexOf('vendor');
    if (at < 0 || at === parts.length - 1 || parts.includes('node_modules')) continue;
    const dir = parts.slice(0, at + 1).join('/');
    dirs.set(dir, (dirs.get(dir) || 0) + 1);
  }
  const builders = [
    /* A script named for vendoring, or one that runs a file named for it; a build that merely
       mentions a vendor path is not a builder. */
    ...Object.entries(pkg.scripts || {}).filter(([k, v]) => /vendor/i.test(k) || /[\w./-]*vendor[\w-]*\.(mjs|cjs|js|ts|sh)\b/i.test(v)).map(([k]) => `npm run ${k}`),
    ...files.filter(builderScript)
  ];
  return [...dirs].sort(([a], [b]) => (a < b ? -1 : 1)).map(([dir, count]) => ({ dir, files: count, builders }));
};
