#!/usr/bin/env node
// Read and write MCP server entries in the config files this repo manages
// directly. Claude local/user scope goes through the claude CLI instead (see
// install-mcps.sh); this script only reads those for listing.
//
// Usage:
//   mcp-config.cjs install FILE MODE NAME JSON [NAME JSON ...]
//   mcp-config.cjs uninstall FILE NAME...
//   mcp-config.cjs list FILE LABEL
//   mcp-config.cjs list-claude local|user TARGET LABEL
//
// FILE is <target>/.mcp.json (project scope, both agents) or Copilot's
// ${COPILOT_HOME:-~/.copilot}/mcp-config.json (user scope). MODE is the octal
// permission for a newly created file (an existing file keeps its own). Entries
// go under "mcpServers"; same-named entries are replaced and everything else in
// the file is preserved. JSONC input is accepted; output is formatted JSON.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function read(file) {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    .replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, (t) => (t.startsWith('/') ? ' ' : t))
    .replace(/"(?:\\.|[^"\\])*"|,\s*(?=[}\]])/g, (t) => (t.startsWith(',') ? '' : t));
  const doc = text.trim() ? JSON.parse(text) : {};
  if (!isObject(doc)) throw new Error(`${file}: must contain a JSON object`);
  if ('mcpServers' in doc && !isObject(doc.mcpServers)) throw new Error(`${file}: mcpServers must be an object`);
  return doc;
}

function write(file, doc, defaultMode) {
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`${file} is a symlink; refusing to replace it (edit the file it points to, or make it a regular file)`);
  }
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const temp = fs.mkdtempSync(path.join(dir, '.meta-skills-'));
  try {
    const next = path.join(temp, path.basename(file));
    const mode = (fs.statSync(file, { throwIfNoEntry: false })?.mode ?? defaultMode) & 0o777;
    fs.writeFileSync(next, JSON.stringify(doc, null, 2) + '\n', { mode });
    fs.chmodSync(next, mode);
    fs.renameSync(next, file);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function describe(server) {
  if (typeof server.url === 'string') return `${server.type || 'http'} ${server.url}`;
  return `stdio ${[server.command, ...(server.args || [])].join(' ')}`;
}

function printServers(label, servers) {
  const names = Object.keys(servers || {});
  console.log(`${label}:`);
  if (!names.length) { console.log('  (none)'); return; }
  for (const n of names) console.log(`  \x1b[36m${n}\x1b[0m \x1b[2m${describe(servers[n])}\x1b[0m`);
}

const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
  case 'install': {
    const [file, modeArg, ...pairs] = args;
    if (!file || !/^[0-7]{3,4}$/.test(modeArg || '') || !pairs.length || pairs.length % 2) {
      throw new Error('Usage: mcp-config.cjs install FILE MODE NAME JSON [NAME JSON ...]');
    }
    const doc = read(file);
    doc.mcpServers ||= {};
    const names = [];
    for (let i = 0; i < pairs.length; i += 2) {
      const server = JSON.parse(pairs[i + 1]);
      if (!isObject(server)) throw new Error(`Server entry for ${pairs[i]} must be an object`);
      doc.mcpServers[pairs[i]] = server;
      names.push(pairs[i]);
    }
    write(file, doc, parseInt(modeArg, 8));
    console.log(`Wrote ${names.join(', ')} to ${file}`);
    break;
  }
  case 'uninstall': {
    const [file, ...names] = args;
    if (!file || !names.length) throw new Error('Usage: mcp-config.cjs uninstall FILE NAME...');
    if (!fs.existsSync(file)) { console.log(`Nothing to uninstall: ${file} does not exist`); break; }
    const doc = read(file);
    const removed = names.filter((n) => doc.mcpServers && Object.hasOwn(doc.mcpServers, n));
    const absent = names.filter((n) => !removed.includes(n));
    if (removed.length) {
      for (const n of removed) delete doc.mcpServers[n];
      const keys = Object.keys(doc);
      if (!Object.keys(doc.mcpServers).length && keys.length === 1 && keys[0] === 'mcpServers'
          && !fs.lstatSync(file).isSymbolicLink()) {
        fs.unlinkSync(file);
        console.log(`Removed ${removed.join(', ')}; ${file} had nothing else and was deleted`);
      } else {
        write(file, doc, 0o644);
        console.log(`Removed ${removed.join(', ')} from ${file}`);
      }
    }
    if (absent.length) console.log(`Not present in ${file}: ${absent.join(', ')}`);
    break;
  }
  case 'list': {
    const [file, label] = args;
    printServers(label || file, read(file).mcpServers);
    break;
  }
  case 'list-claude': {
    const [scope, target, label] = args;
    const file = path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
    const doc = read(file);
    const servers = scope === 'user' ? doc.mcpServers : doc.projects?.[target]?.mcpServers;
    printServers(label, servers);
    break;
  }
  default:
    throw new Error('Usage: mcp-config.cjs install|uninstall|list|list-claude ...');
}
