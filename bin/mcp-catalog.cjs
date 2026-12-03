#!/usr/bin/env node
// MCP server catalog across every sub-repo listed in .meta.
//
// A definition is any file named mcp.json or .mcp.json inside a cloned sub-repo
// (.git and node_modules pruned). Two shapes are accepted:
//   wrapped: { "description"?, "auth"?, "mcpServers": { "<server>": {...}, ... } }
//   bare:    { "<server>": { "url" | "command": ... }, ... }
// Anything else is reported as unrecognized and skipped. The definition's name is
// its parent directory, or the sub-repo folder for a file at the repo root. One
// definition installs all of its servers. Only the server entries ever reach a
// client config; sibling keys (description, auth) stay in the catalog.
//
// A definition is private when its sub-repo is listed under "# Private sub-repos"
// in .gitignore (see bin/private-repos.sh).
//
// Usage:
//   mcp-catalog.cjs list                    human-readable catalog, grouped by repo
//   mcp-catalog.cjs search QUERY            ranked matches (name, description, url/command)
//   mcp-catalog.cjs rows                    one \x1f-separated row per definition (for scripts)
//   mcp-catalog.cjs resolve SCOPE REF...    server entries ready to write, as name\x1fjson
//                                           lines on stdout; notes and warnings on stderr
//   mcp-catalog.cjs count FOLDER            number of definitions in one sub-repo
//
// REF is a row's relpath (folder/path/to/mcp.json). ${MCP_DEF_DIR} in a server
// entry is replaced with the absolute path of the definition's directory, so a
// stdio server can run code from its checkout.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const SEP = '\u001f';
const DEF_DIR_TOKEN = '${MCP_DEF_DIR}';
// Keys Claude Code / Copilot CLI understand. Others (e.g. Cursor's "auth",
// "placement") are accepted by both CLIs but ignored, so they are flagged.
const KNOWN_KEYS = new Set(['type', 'url', 'headers', 'headersHelper', 'oauth', 'command', 'args',
  'env', 'cwd', 'tools', 'timeout']);
const RUNNERS = new Set(['npx', 'uvx', 'bunx', 'pnpx']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const oneLine = (s) => String(s ?? '').replace(/[\t\n\r\u001f]+/g, ' ').trim();

function readJsonc(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    .replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, (t) => (t.startsWith('/') ? ' ' : t))
    .replace(/"(?:\\.|[^"\\])*"|,\s*(?=[}\]])/g, (t) => (t.startsWith(',') ? '' : t));
  return JSON.parse(text);
}

function projects() {
  const meta = JSON.parse(fs.readFileSync(path.join(root, '.meta'), 'utf8')).projects || {};
  return Object.keys(meta);
}

function privateRepos() {
  try {
    return new Set(execFileSync(path.join(root, 'bin', 'private-repos.sh'), { encoding: 'utf8' })
      .split('\n').filter(Boolean));
  } catch {
    return new Set();
  }
}

function findDefinitionFiles(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      findDefinitionFiles(path.join(dir, e.name), out);
    } else if (e.isFile() && (e.name === 'mcp.json' || e.name === '.mcp.json')) {
      out.push(path.join(dir, e.name));
    }
  }
  return out;
}

const isServer = (v) => isObject(v) && (typeof v.url === 'string' || typeof v.command === 'string');

// Returns { servers, description, auth } or a string explaining why it is not a definition.
function parseDefinition(file) {
  let doc;
  try { doc = readJsonc(file); } catch (e) { return `invalid JSON (${e.message})`; }
  if (!isObject(doc)) return 'not a JSON object';
  let servers;
  let description = '';
  let auth = '';
  if ('mcpServers' in doc) {
    if (!isObject(doc.mcpServers)) return 'mcpServers is not an object';
    servers = doc.mcpServers;
    if (typeof doc.description === 'string') description = doc.description;
    if (typeof doc.auth === 'string') auth = doc.auth;
  } else {
    servers = doc;
  }
  const names = Object.keys(servers);
  if (!names.length) return 'no servers';
  const bad = names.filter((n) => !isServer(servers[n]));
  if (bad.length) return `entries without url or command: ${bad.join(', ')}`;
  return { servers, description, auth };
}

// Every string inside the keys a client actually reads.
function* strings(value) {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const v of value) yield* strings(v);
  else if (isObject(value)) for (const v of Object.values(value)) yield* strings(v);
}

function envVars(server) {
  const vars = new Map(); // name -> optional?
  for (const [key, value] of Object.entries(server)) {
    if (!KNOWN_KEYS.has(key)) continue;
    for (const s of strings(value)) {
      for (const m of s.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)(:-[^}]*)?\}/g)) {
        if (m[1] === 'MCP_DEF_DIR') continue;
        const optional = Boolean(m[2]);
        vars.set(m[1], (vars.get(m[1]) ?? true) && optional);
      }
    }
  }
  return vars;
}

function transportOf(server) {
  if (typeof server.command === 'string') return 'stdio';
  return typeof server.type === 'string' ? server.type : 'http';
}

// The package argument of npx/uvx-style runners, when it carries no version pin.
function unpinnedPackage(server) {
  if (typeof server.command !== 'string') return null;
  const cmd = path.basename(server.command);
  if (!RUNNERS.has(cmd)) return null;
  const pkg = (server.args || []).find((a) => typeof a === 'string' && !a.startsWith('-'));
  if (!pkg) return null;
  const versionPart = pkg.startsWith('@') ? pkg.slice(1).split('@')[1] : pkg.split('@')[1];
  if (cmd === 'uvx' && /==/.test(pkg)) return null;
  if (!versionPart || versionPart === 'latest') return pkg;
  return null;
}

function catalog() {
  const priv = privateRepos();
  const defs = [];
  const unrecognized = [];
  const missing = [];
  for (const repo of projects()) {
    const repoDir = path.join(root, repo);
    if (!fs.existsSync(repoDir)) { missing.push(repo); continue; }
    for (const file of findDefinitionFiles(repoDir).sort()) {
      const relpath = path.relative(root, file);
      const parsed = parseDefinition(file);
      if (typeof parsed === 'string') { unrecognized.push({ relpath, reason: parsed }); continue; }
      const dir = path.dirname(file);
      const name = dir === repoDir ? repo : path.basename(dir);
      const vars = new Map();
      const transports = new Set();
      const ignored = new Set();
      const requires = new Set();
      const unpinned = [];
      for (const server of Object.values(parsed.servers)) {
        for (const [v, opt] of envVars(server)) vars.set(v, (vars.get(v) ?? true) && opt);
        transports.add(transportOf(server));
        for (const k of Object.keys(server)) if (!KNOWN_KEYS.has(k)) ignored.add(k);
        if (typeof server.command === 'string' && !server.command.includes(DEF_DIR_TOKEN)) {
          requires.add(path.basename(server.command));
        }
        const pkg = unpinnedPackage(server);
        if (pkg) unpinned.push(pkg);
      }
      defs.push({
        id: `${name}@${repo}`, name, repo, relpath, file, dir,
        private: priv.has(repo),
        servers: parsed.servers,
        description: parsed.description,
        auth: parsed.auth,
        transports: [...transports],
        env: [...vars].map(([v, opt]) => (opt ? `${v}?` : v)),
        ignored: [...ignored],
        requires: [...requires],
        unpinned,
      });
    }
  }
  return { defs, unrecognized, missing };
}

function columns() {
  if (/^\d+$/.test(process.env.COLUMNS || '')) return Number(process.env.COLUMNS);
  if (process.stdout.columns) return process.stdout.columns;
  try {
    const c = Number(execFileSync('sh', ['-c', 'stty size </dev/tty'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .trim().split(/\s+/)[1]);
    if (c > 0) return c;
  } catch { /* no tty */ }
  return 80;
}

const truncate = (s, w) => (w <= 1 ? '' : s.length > w ? s.slice(0, w - 1) + '…' : s);

function summary(def) {
  const servers = Object.entries(def.servers).map(([n, s]) => `${n}: ${s.url || [s.command, ...(s.args || [])].join(' ')}`);
  const facts = [def.transports.join('+')];
  if (def.auth) facts.push(`auth: ${def.auth}`);
  if (def.env.length) facts.push(`env: ${def.env.join(' ')}`);
  if (def.ignored.length) facts.push(`ignored keys: ${def.ignored.join(' ')}`);
  if (def.unpinned.length) facts.push(`unpinned: ${def.unpinned.join(' ')}`);
  if (def.private) facts.push('private');
  return { servers, facts };
}

function printDefs(defs, cols) {
  const namecol = 30;
  let lastRepo = null;
  for (const def of defs) {
    if (def.repo !== lastRepo) {
      process.stdout.write(`\n\x1b[1m${def.repo}\x1b[0m\n`);
      lastRepo = def.repo;
    }
    const { servers, facts } = summary(def);
    const field = Math.max(def.name.length, namecol);
    const desc = oneLine(def.description);
    process.stdout.write(`  \x1b[36m${def.name}\x1b[0m${' '.repeat(field - def.name.length)} `
      + truncate(desc || servers[0], cols - 3 - field) + '\n');
    process.stdout.write(`    \x1b[2m${truncate(facts.join(' · '), cols - 4)}\x1b[0m\n`);
    if (desc || servers.length > 1) {
      for (const s of servers) process.stdout.write(`    \x1b[2m${truncate(s, cols - 4)}\x1b[0m\n`);
    }
  }
}

function warnMissing(missing) {
  for (const repo of missing) console.error(`Warning: sub-repo not cloned, skipping: ${repo} (make update)`);
}

function score(def, terms) {
  const name = def.name.toLowerCase();
  const desc = def.description.toLowerCase();
  const where = Object.values(def.servers).map((s) => `${s.url || ''} ${s.command || ''} ${(s.args || []).join(' ')}`)
    .join(' ').concat(' ', def.env.join(' ')).toLowerCase();
  let total = 0;
  for (const t of terms) {
    let s = 0;
    if (name === t) s = 10;
    else if (name.includes(t)) s = 6;
    else if (desc.includes(t)) s = 3;
    else if (where.includes(t) || def.repo.toLowerCase().includes(t)) s = 2;
    if (!s) return 0;
    total += s;
  }
  return total;
}

function resolve(scope, refs) {
  const { defs } = catalog();
  const byPath = new Map(defs.map((d) => [d.relpath, d]));
  const seen = new Map();
  for (const ref of refs) {
    const def = byPath.get(ref);
    if (!def) throw new Error(`Unknown MCP definition: ${ref}`);
    const notes = [];
    if (scope === 'project' && def.private) {
      notes.push(`WARNING: confidential definition from private sub-repo '${def.repo}' will be committed with the target's .mcp.json`);
    }
    for (const [name, server] of Object.entries(def.servers)) {
      let json = JSON.stringify(server);
      if (json.includes(DEF_DIR_TOKEN)) {
        json = json.split(DEF_DIR_TOKEN).join(JSON.stringify(def.dir).slice(1, -1));
        if (scope === 'project') {
          notes.push(`WARNING: '${name}' contains an absolute path into this checkout (${def.dir}); it will not work on other machines`);
        }
      }
      if (seen.has(name)) notes.push(`WARNING: server '${name}' also defined by ${seen.get(name)}; ${def.id} wins`);
      seen.set(name, def.id);
      process.stdout.write(`${name}${SEP}${json}\n`);
    }
    for (const pkg of def.unpinned) notes.push(`WARNING: '${pkg}' has no version pin; every start may run a different release`);
    const unset = def.env.filter((v) => !v.endsWith('?') && !(v in process.env));
    if (unset.length) notes.push(`needs environment variable(s) not set in this shell: ${unset.join(' ')}`);
    const absent = def.requires.filter((c) => {
      try { execFileSync('sh', ['-c', 'command -v "$1"', 'sh', c], { stdio: 'ignore' }); return false; } catch { return true; }
    });
    if (absent.length) notes.push(`command(s) not found on PATH: ${absent.join(' ')}`);
    if (def.ignored.length) notes.push(`keys ignored by Claude Code and Copilot CLI: ${def.ignored.join(' ')}`);
    for (const n of notes) console.error(`  ${def.id}: ${n}`);
  }
}

const [cmd = 'list', ...rest] = process.argv.slice(2);
switch (cmd) {
  case 'list': {
    const { defs, unrecognized, missing } = catalog();
    warnMissing(missing);
    if (!defs.length) { console.error('No MCP definitions found across sub-repos (looked for mcp.json / .mcp.json).'); process.exit(1); }
    printDefs(defs, columns());
    for (const u of unrecognized) console.error(`\x1b[2mskipped ${u.relpath}: ${u.reason}\x1b[0m`);
    const repos = new Set(defs.map((d) => d.repo)).size;
    console.log(`\n${defs.length} MCP definition(s) across ${repos} repo(s) — install with 'make install-mcps'`);
    break;
  }
  case 'search': {
    const query = rest.join(' ').trim().toLowerCase();
    if (!query) { console.error('Usage: mcp-catalog.cjs search QUERY'); process.exit(1); }
    const terms = query.split(/\s+/);
    const { defs, missing } = catalog();
    warnMissing(missing);
    const limit = Number(process.env.LIMIT) || 10;
    const hits = defs.map((d) => [score(d, terms), d]).filter(([s]) => s > 0)
      .sort((a, b) => b[0] - a[0] || a[1].id.localeCompare(b[1].id)).slice(0, limit).map(([, d]) => d);
    if (!hits.length) { console.log(`No MCP definitions match '${query}'.`); break; }
    for (const def of hits) {
      const { servers, facts } = summary(def);
      console.log(`\x1b[36m${def.id}\x1b[0m  ${oneLine(def.description) || servers[0]}`);
      console.log(`  \x1b[2m${facts.join(' · ')}\x1b[0m`);
    }
    break;
  }
  case 'rows': {
    const { defs, missing } = catalog();
    warnMissing(missing);
    for (const d of defs) {
      console.log([d.id, d.name, d.repo, d.relpath, d.private ? 'private' : '', Object.keys(d.servers).join(','),
        oneLine(d.description)].join(SEP));
    }
    break;
  }
  case 'resolve': {
    const [scope, ...refs] = rest;
    if (!['local', 'project', 'user'].includes(scope) || !refs.length) {
      console.error('Usage: mcp-catalog.cjs resolve local|project|user REF...');
      process.exit(1);
    }
    resolve(scope, refs);
    break;
  }
  case 'count': {
    const folder = rest[0];
    const dir = path.join(root, folder || '');
    if (!folder || !fs.existsSync(dir)) { console.log(0); break; }
    console.log(findDefinitionFiles(dir).filter((f) => typeof parseDefinition(f) !== 'string').length);
    break;
  }
  default:
    console.error(`Unknown command: ${cmd} (use list, search, rows, resolve, or count)`);
    process.exit(1);
}
