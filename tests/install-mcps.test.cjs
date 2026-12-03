const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const source = path.resolve(__dirname, '..');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'meta-skills-mcps-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const meta = path.join(root, 'meta repo');
  const target = path.join(root, 'target repo');
  const commandsDir = path.join(root, 'commands');
  const claudeConfig = path.join(root, 'claude-config');
  const copilotHome = path.join(root, 'copilot-home');
  const log = path.join(root, 'commands.jsonl');
  for (const dir of [path.join(meta, 'bin'), target, commandsDir, claudeConfig]) fs.mkdirSync(dir, { recursive: true });
  for (const file of ['Makefile', 'bin/install-mcps.sh', 'bin/mcp-catalog.cjs', 'bin/mcp-config.cjs',
    'bin/private-repos.sh', 'bin/select-target.sh']) {
    fs.copyFileSync(path.join(source, file), path.join(meta, file));
    fs.chmodSync(path.join(meta, file), 0o755);
  }
  const write = (file, contents) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
    return file;
  };
  const json = (file, value) => write(file, JSON.stringify(value));
  json(path.join(meta, '.meta'), { projects: {
    pub: 'https://github.com/example/pub.git',
    priv: 'https://github.com/example/priv.git',
    bare: 'https://github.com/example/bare.git',
  } });
  write(path.join(meta, '.gitignore'), '# Private sub-repos\n/priv/\n\n# Public sub-repos\n/pub/\n/bare/\n');
  json(path.join(meta, 'pub', 'mcps', 'mural', 'mcp.json'), {
    description: 'Mural canvas', auth: 'oauth',
    mcpServers: { mural: { type: 'http', url: 'https://mcp-canvas.mural.co/mcp' } },
  });
  json(path.join(meta, 'pub', 'mcps', 'ctx', 'mcp.json'), { mcpServers: { ctx: {
    command: 'npx', args: ['-y', '@upstash/context7-mcp', '--opt', '${CTX_OPT:-x}'],
    env: { TOKEN: '${CTX_TOKEN}' },
  } } });
  json(path.join(meta, 'pub', 'tools', 'local-server', 'mcp.json'), { mcpServers: { 'local-server': {
    command: 'node', args: ['${MCP_DEF_DIR}/server.js'],
  } } });
  json(path.join(meta, 'pub', 'schemas', 'mcp.json'), { $schema: 'x', type: 'object' });
  json(path.join(meta, 'pub', 'node_modules', 'dep', 'mcp.json'), { mcpServers: { dep: { url: 'https://dep' } } });
  json(path.join(meta, 'priv', 'mcps', 'internal', 'mcp.json'), { mcpServers: { internal: {
    type: 'http', url: 'https://internal.example/mcp', headers: { Authorization: 'Bearer ${INTERNAL_TOKEN}' },
  } } });
  json(path.join(meta, 'priv', 'mcps', 'mural', 'mcp.json'), { mcpServers: { 'mural-internal': {
    type: 'http', url: 'https://mural.internal.example/mcp',
  } } });
  json(path.join(meta, 'bare', '.mcp.json'), { 'bare-srv': { type: 'http', url: 'https://bare.example/mcp' } });

  // claude stub: `mcp remove` succeeds only for names in CLI_PRESENT, otherwise
  // reports the CLI's not-found message; CLI_FAIL=<subcommand> fails with status 2.
  const stub = `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const args = process.argv.slice(2), agent = path.basename(process.argv[1]);
fs.appendFileSync(process.env.CLI_LOG, JSON.stringify({ agent, args, cwd: process.cwd() }) + '\\n');
if (process.env.CLI_FAIL && process.env.CLI_FAIL === args[1]) { console.error('mock failure: ' + args[1]); process.exit(2); }
if (args[0] === 'mcp' && args[1] === 'remove') {
  if ((process.env.CLI_PRESENT || '').split(',').includes(args[2])) { console.log('Removed ' + args[2]); process.exit(0); }
  console.error('No MCP server named "' + args[2] + '" in ' + args[4] + ' scope');
  process.exit(1);
}
`;
  for (const agent of ['claude', 'copilot']) fs.chmodSync(write(path.join(commandsDir, agent), stub), 0o755);
  const env = { ...process.env, PATH: `${commandsDir}${path.delimiter}${process.env.PATH}`,
    CLI_LOG: log, CLI_FAIL: '', CLI_PRESENT: '', CLAUDE_CONFIG_DIR: claudeConfig, COPILOT_HOME: copilotHome,
    COLUMNS: '200' };
  delete env.CTX_TOKEN;
  delete env.INTERNAL_TOKEN;
  return {
    meta, target, write, json, claudeConfig, copilotHome,
    mcpJson: path.join(target, '.mcp.json'),
    copilotFile: path.join(copilotHome, 'mcp-config.json'),
    run: (command, vars = [], extraEnv = {}) => {
      const result = spawnSync('make', [command, `TARGET=${target}`, ...vars], {
        cwd: meta, encoding: 'utf8', input: '', timeout: 20000, env: { ...env, ...extraEnv },
      });
      assert.ifError(result.error);
      return result;
    },
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []),
    read: (file) => JSON.parse(fs.readFileSync(file, 'utf8')),
  };
}

function success(result) {
  assert.equal(result.status, 0, result.stderr + result.stdout);
}

function failure(result) {
  assert.notEqual(result.status, 0, result.stderr + result.stdout);
}

test('catalog finds wrapped, nested and bare definitions, marks private repos, skips the rest', (t) => {
  const f = fixture(t);
  const r = f.run('list-mcps');
  success(r);
  for (const name of ['mural', 'ctx', 'local-server', 'internal', 'bare']) assert.match(r.stdout, new RegExp(name));
  assert.match(r.stdout, /Mural canvas/);
  assert.match(r.stdout, /auth: oauth/);
  assert.match(r.stdout, /env: CTX_OPT\? CTX_TOKEN/);
  assert.match(r.stdout, /env: INTERNAL_TOKEN · private/);
  assert.match(r.stdout, /unpinned: @upstash\/context7-mcp/);
  assert.match(r.stdout, /6 MCP definition\(s\) across 3 repo\(s\)/);
  assert.match(r.stderr, /skipped pub\/schemas\/mcp\.json/);
  assert.doesNotMatch(r.stdout + r.stderr, /dep/);
});

test('search ranks by name and matches env vars', (t) => {
  const f = fixture(t);
  const r = f.run('search-mcps', ['QUERY=internal token']);
  success(r);
  assert.match(r.stdout, /internal@priv/);
  assert.doesNotMatch(r.stdout, /ctx@pub/);
});

test('an ambiguous name lists the name@repo choices', (t) => {
  const f = fixture(t);
  const r = f.run('install-mcps', ['MCPS=mural']);
  failure(r);
  assert.match(r.stderr, /mural@pub/);
  assert.match(r.stderr, /mural@priv/);
  assert.deepEqual(f.calls(), []);
});

test('Claude local scope (default) replaces via the CLI with the JSON as an argument', (t) => {
  const f = fixture(t);
  success(f.run('install-mcps', ['MCPS=mural@pub']));
  assert.deepEqual(f.calls().map(({ agent, args }) => [agent, args]), [
    ['claude', ['mcp', 'remove', 'mural', '-s', 'local']],
    ['claude', ['mcp', 'add-json', 'mural', '{"type":"http","url":"https://mcp-canvas.mural.co/mcp"}', '-s', 'local']],
  ]);
  assert.equal(f.calls().at(-1).cwd, f.target);
  assert.equal(fs.existsSync(f.mcpJson), false);
});

test('Claude user scope needs no target prompt and passes -s user', (t) => {
  const f = fixture(t);
  const r = spawnSync('make', ['install-mcps', 'SCOPE=user', 'MCPS=bare'], {
    cwd: f.meta, encoding: 'utf8', input: '', timeout: 20000,
    env: { ...process.env, PATH: `${path.join(path.dirname(f.meta), 'commands')}${path.delimiter}${process.env.PATH}`,
      CLI_LOG: path.join(path.dirname(f.meta), 'commands.jsonl'), CLAUDE_CONFIG_DIR: f.claudeConfig },
  });
  success(r);
  assert.deepEqual(f.calls().at(-1).args, ['mcp', 'add-json', 'bare-srv', '{"type":"http","url":"https://bare.example/mcp"}', '-s', 'user']);
});

test('a remove failure other than not-found stops that server', (t) => {
  const f = fixture(t);
  const r = f.run('install-mcps', ['MCPS=mural@pub'], { CLI_FAIL: 'remove' });
  failure(r);
  assert.match(r.stderr, /could not replace existing mural/);
  assert.equal(f.calls().filter(({ args }) => args[1] === 'add-json').length, 0);
});

test('an add failure after removing the old entry says the server is now absent', (t) => {
  const f = fixture(t);
  const r = f.run('install-mcps', ['MCPS=mural@pub'], { CLI_PRESENT: 'mural', CLI_FAIL: 'add-json' });
  failure(r);
  assert.match(r.stderr, /now absent from Claude local scope/);
});

test('project scope merges into .mcp.json for both agents, preserving JSONC content and mode', (t) => {
  const f = fixture(t);
  f.write(f.mcpJson, `// team servers
{
  "custom": true,
  "mcpServers": { "other": { "url": "https://other.example/a//b", }, "ctx": { "url": "https://old" } },
}`);
  fs.chmodSync(f.mcpJson, 0o640);
  const r = f.run('install-mcps', ['SCOPE=project', 'MCPS=ctx mural@pub']);
  success(r);
  const doc = f.read(f.mcpJson);
  assert.equal(doc.custom, true);
  assert.deepEqual(doc.mcpServers.other, { url: 'https://other.example/a//b' });
  assert.deepEqual(doc.mcpServers.ctx.env, { TOKEN: '${CTX_TOKEN}' });
  assert.equal(doc.mcpServers.mural.url, 'https://mcp-canvas.mural.co/mcp');
  assert.equal(doc.description, undefined);
  assert.equal(fs.statSync(f.mcpJson).mode & 0o777, 0o640);
  assert.match(r.stderr, /'@upstash\/context7-mcp' has no version pin/);
  assert.match(r.stderr, /not set in this shell: CTX_TOKEN$/m);
  assert.match(r.stdout, /pending until approved/);
  assert.deepEqual(f.calls(), []);

  success(f.run('install-mcps', ['AGENT=copilot', 'SCOPE=project', 'MCPS=bare']));
  assert.ok(f.read(f.mcpJson).mcpServers['bare-srv']);
  assert.deepEqual(f.calls(), []);
});

test('project scope warns about private definitions and checkout paths but still writes them', (t) => {
  const f = fixture(t);
  const r = f.run('install-mcps', ['SCOPE=project', 'MCPS=internal local-server']);
  success(r);
  assert.match(r.stderr, /confidential definition from private sub-repo 'priv'/);
  assert.match(r.stderr, /absolute path into this checkout/);
  const doc = f.read(f.mcpJson);
  assert.equal(doc.mcpServers.internal.headers.Authorization, 'Bearer ${INTERNAL_TOKEN}');
  assert.deepEqual(doc.mcpServers['local-server'].args,
    [path.join(f.meta, 'pub', 'tools', 'local-server') + '/server.js']);
});

test('local scope does not warn about private definitions', (t) => {
  const f = fixture(t);
  const r = f.run('install-mcps', ['MCPS=internal']);
  success(r);
  assert.doesNotMatch(r.stderr, /confidential/);
});

test('Copilot user scope writes its global file with private permissions', (t) => {
  const f = fixture(t);
  const r = f.run('install-mcps', ['AGENT=copilot', 'SCOPE=user', 'MCPS=mural@pub']);
  success(r);
  assert.equal(f.read(f.copilotFile).mcpServers.mural.type, 'http');
  assert.equal(fs.statSync(f.copilotFile).mode & 0o777, 0o600);
  assert.deepEqual(f.calls(), []);
});

test('Copilot local scope is rejected with the alternatives', (t) => {
  const f = fixture(t);
  const r = f.run('install-mcps', ['AGENT=copilot', 'MCPS=bare']);
  failure(r);
  assert.match(r.stderr, /SCOPE=project/);
  assert.match(r.stderr, /SCOPE=user/);
});

test('uninstall removes only the selected servers from a file scope', (t) => {
  const f = fixture(t);
  f.json(f.mcpJson, { mcpServers: { mural: { url: 'https://m' }, keep: { url: 'https://k' } } });
  const r = f.run('uninstall-mcps', ['SCOPE=project', 'MCPS=mural@pub ctx']);
  success(r);
  assert.deepEqual(Object.keys(f.read(f.mcpJson).mcpServers), ['keep']);
  assert.match(r.stdout, /Not present in .*: ctx/);

  success(f.run('uninstall-mcps', ['SCOPE=project', 'MCPS=bare']));
  assert.ok(fs.existsSync(f.mcpJson), 'file with other servers is kept');
  f.json(f.mcpJson, { mcpServers: { 'bare-srv': { url: 'https://b' } } });
  success(f.run('uninstall-mcps', ['SCOPE=project', 'MCPS=bare']));
  assert.equal(fs.existsSync(f.mcpJson), false, 'emptied file is deleted');
});

test('Claude uninstall reports servers that were not installed', (t) => {
  const f = fixture(t);
  const r = f.run('uninstall-mcps', ['MCPS=mural@pub bare'], { CLI_PRESENT: 'mural' });
  success(r);
  assert.match(r.stdout, /Removed mural/);
  assert.match(r.stdout, /Not installed: bare-srv/);
});

test('a symlinked .mcp.json is not replaced', (t) => {
  const f = fixture(t);
  const real = f.json(path.join(path.dirname(f.target), 'elsewhere.json'), {});
  fs.symlinkSync(real, f.mcpJson);
  const r = f.run('install-mcps', ['SCOPE=project', 'MCPS=bare']);
  failure(r);
  assert.match(r.stderr, /symlink/);
  assert.deepEqual(f.read(real), {});
});

test('list-installed reads every scope without starting servers', (t) => {
  const f = fixture(t);
  f.json(path.join(f.claudeConfig, '.claude.json'), {
    mcpServers: { 'user-srv': { command: 'npx', args: ['x@1'] } },
    projects: { [f.target]: { mcpServers: { 'local-srv': { type: 'http', url: 'https://l' } } } },
  });
  f.json(f.mcpJson, { mcpServers: { 'project-srv': { url: 'https://p' } } });
  const r = f.run('list-installed-mcps');
  success(r);
  assert.match(r.stdout, /local-srv.*https:\/\/l/);
  assert.match(r.stdout, /project-srv/);
  assert.match(r.stdout, /user-srv.*npx x@1/);
  assert.deepEqual(f.calls(), []);

  f.json(f.copilotFile, { mcpServers: { 'copilot-srv': { url: 'https://c' } } });
  const c = f.run('list-installed-mcps', ['AGENT=copilot']);
  success(c);
  assert.match(c.stdout, /copilot-srv/);
  assert.match(c.stdout, /project-srv/);
});
