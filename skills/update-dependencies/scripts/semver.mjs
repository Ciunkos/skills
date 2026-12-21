/* Minimal semver for picking upgrade targets: parse, compare, classify, and choose the newest
   stable release that is old enough. No ranges beyond what the picker needs. */

export const parse = (v) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v).trim());
  return m ? { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || '' } : null;
};

export const compare = (a, b) => {
  const x = typeof a === 'string' ? parse(a) : a, y = typeof b === 'string' ? parse(b) : b;
  if (!x || !y) throw new Error(`Not a version: ${!x ? a : b}`);
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch || (x.pre === y.pre ? 0 : !x.pre ? 1 : !y.pre ? -1 : x.pre < y.pre ? -1 : 1);
};

export const kind = (from, to) => {
  const x = parse(from), y = parse(to);
  if (!x || !y) return 'unknown';
  if (x.major !== y.major) return 'major';
  /* 0.x minors break by convention (0.170 → 0.186 in three.js). */
  if (x.minor !== y.minor) return x.major === 0 ? 'major' : 'minor';
  return x.patch !== y.patch ? (x.major === 0 && x.minor === 0 ? 'major' : 'patch') : 'none';
};

/* The range prefix a manifest uses, so an upgrade keeps the user's style. */
export const prefixOf = (spec) => (/^\^/.test(spec) ? '^' : /^~/.test(spec) ? '~' : /^\d/.test(spec) ? '' : null);

/**
 * Newest stable version published at least `minAgeDays` before `now`, never below `current`.
 * `times` is the registry's version → ISO publish date map. `allowMajor: false` keeps the major.
 * `available` (the versions the registry still serves) drops unpublished versions, which stay in
 * `times` forever: an old 1.58.1 of a package now on 0.187 must never be picked. `ceiling` (the
 * `latest` dist-tag) caps the pick: nothing above what the maintainers call latest.
 * Returns { version, publishedAt, kind } or null when nothing newer is eligible.
 */
export const pickTarget = ({ times, current, minAgeDays = 7, now = Date.now(), allowMajor = true, exclude = [], available = null, ceiling = null }) => {
  const cur = parse(current);
  if (!cur) return null;
  const cutoff = now - minAgeDays * 86_400_000;
  const top = ceiling ? parse(ceiling) : null, cap = top && !top.pre ? top : null;
  const served = available ? new Set(available) : null;
  let best = null;
  for (const [v, at] of Object.entries(times || {})) {
    const p = parse(v);
    if (!p || p.pre || exclude.includes(v)) continue;
    if (served && !served.has(v)) continue;
    if (cap && compare(p, cap) > 0) continue;
    if (Date.parse(at) > cutoff) continue;
    if (compare(p, cur) <= 0) continue;
    if (!allowMajor && kind(current, v) === 'major') continue;
    if (!best || compare(p, best.v) > 0) best = { v: p, version: v, publishedAt: at };
  }
  return best && { version: best.version, publishedAt: best.publishedAt, kind: kind(current, best.version) };
};

/* True when `version` satisfies a simple hold: an exact version, `<x.y.z`, `<=`, `^x`, `~x.y`, or `x.y.z - a.b.c`. */
/* "18" → "18.0.0", "1.2" → "1.2.0": holds are written by hand and often short. */
const full = (s) => { const p = String(s).trim().replace(/^v/, '').split('.'); while (p.length < 3) p.push('0'); return p.join('.'); };

export const allowedByHold = (version, hold) => {
  if (!hold) return true;
  const v = parse(version);
  if (!v) return false;
  return String(hold).split('||').some((part) => {
    const h = part.trim();
    let m;
    if ((m = /^<=\s*(.+)$/.exec(h))) return compare(v, full(m[1])) <= 0;
    if ((m = /^<\s*(.+)$/.exec(h))) return compare(v, full(m[1])) < 0;
    if ((m = /^>=\s*(.+)$/.exec(h))) return compare(v, full(m[1])) >= 0;
    if ((m = /^\^\s*(.+)$/.exec(h))) { const b = parse(full(m[1])); return !!b && v.major === b.major && (b.major > 0 || v.minor === b.minor) && compare(v, b) >= 0; }
    if ((m = /^~\s*(.+)$/.exec(h))) { const b = parse(full(m[1])); return !!b && v.major === b.major && v.minor === b.minor && compare(v, b) >= 0; }
    if ((m = /^(\S+)\s+-\s+(\S+)$/.exec(h))) return compare(v, full(m[1])) >= 0 && compare(v, full(m[2])) <= 0;
    if ((m = /^(\d+)(?:\.x)?$/.exec(h))) return v.major === +m[1];
    if ((m = /^(\d+)\.(\d+)(?:\.x)?$/.exec(h))) return v.major === +m[1] && v.minor === +m[2];
    return parse(h) ? compare(v, h) === 0 : false;
  });
};

/* True when `version` is inside a comparator range as advisories write them:
   `>=2.0.0 <8.1.0`, `<=3.4.18`, `<8.0.2 || >=9.0.0 <9.0.2`, `*`, or an exact version. */
export const satisfies = (version, range) => {
  const v = parse(version);
  if (!v) return false;
  const holds = (c) => {
    const m = /^(>=|<=|>|<|=)?\s*(.+)$/.exec(c);
    if (!m || !parse(full(m[2]))) return false;
    const d = compare(v, full(m[2]));
    return m[1] === '>=' ? d >= 0 : m[1] === '<=' ? d <= 0 : m[1] === '>' ? d > 0 : m[1] === '<' ? d < 0 : d === 0;
  };
  return String(range).split('||').some((part) => {
    const text = part.trim().replace(/(>=|<=|>|<|=)\s+/g, '$1');
    return text === '*' || text === '' ? true : text.split(/\s+/).every(holds);
  });
};
