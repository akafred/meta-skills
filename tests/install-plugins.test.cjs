const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const source = path.resolve(__dirname, '..');
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'meta-skills-plugins-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const meta = path.join(root, 'meta repo');
  const target = path.join(root, 'target repo');
  const commandsDir = path.join(root, 'commands');
  const log = path.join(root, 'commands.jsonl');
  for (const dir of [path.join(meta, 'bin'), target, commandsDir]) fs.mkdirSync(dir, { recursive: true });
  for (const file of ['Makefile', 'bin/install-plugins.sh', 'bin/select-target.sh', 'bin/copilot-plugin-settings.cjs']) {
    fs.copyFileSync(path.join(source, file), path.join(meta, file));
  }
  const write = (file, contents) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
    return file;
  };
  const json = (file, value) => write(file, JSON.stringify(value));
  json(path.join(meta, '.meta'), { projects: {
    'fixture-market': 'git@github.com:example/catalog.git',
    standalone: 'https://github.com/example/standalone.git',
  } });
  json(path.join(meta, 'fixture-market', '.claude-plugin', 'marketplace.json'), {
    name: 'fixture', owner: { name: 'Tests' },
    plugins: [{ name: 'first', source: './first' }, { name: 'second', source: './second' }],
  });
  json(path.join(meta, 'standalone', '.claude-plugin', 'plugin.json'), { name: 'solo' });
  const stub = `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const args = process.argv.slice(2), agent = path.basename(process.argv[1]);
fs.appendFileSync(process.env.CLI_LOG, JSON.stringify({ agent, args, cwd: process.cwd() }) + '\\n');
const operation = args[1] === 'marketplace' ? 'marketplace-' + args[2] : args[1];
if (process.env.CLI_FAIL === operation || process.env.CLI_FAIL === operation + ':' + args[2]) {
  console.error('mock failure: ' + operation);
  process.exit(2);
}
if (operation === 'marketplace-list') console.log(process.env.CLI_MARKETPLACES || '[]');
if (operation === 'list') console.log('first@fixture (enabled, user)');
`;
  for (const agent of ['claude', 'copilot']) {
    const file = write(path.join(commandsDir, agent), stub);
    fs.chmodSync(file, 0o755);
  }
  return {
    meta, target, write, json,
    file: (scope) => path.join(target, '.github', 'copilot',
      scope === 'project' ? 'settings.json' : 'settings.local.json'),
    run: (command, vars = [], env = {}) => {
      const result = spawnSync('make', [command, `TARGET=${target}`, ...vars], {
        cwd: meta, encoding: 'utf8', input: '', timeout: 20000,
        env: { ...process.env, PATH: `${commandsDir}${path.delimiter}${process.env.PATH}`,
          CLI_LOG: log, CLI_FAIL: '', CLI_MARKETPLACES: '[]', ...env },
      });
      assert.ifError(result.error);
      return result;
    },
    calls: () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [],
    read: (file) => JSON.parse(fs.readFileSync(file, 'utf8')),
  };
}

function success(result) {
  assert.equal(result.status, 0, result.stderr + result.stdout);
}

test('Claude is still the default, registers once, and keeps scoped CLI flags', (t) => {
  const f = fixture(t);
  success(f.run('install-plugins', ['PLUGINS=first second']));
  assert.deepEqual(f.calls().map(({ agent, args }) => [agent, args]), [
    ['claude', ['plugin', 'marketplace', 'list', '--json']],
    ['claude', ['plugin', 'marketplace', 'add', 'example/catalog']],
    ['claude', ['plugin', 'install', 'first@fixture', '--scope', 'local']],
    ['claude', ['plugin', 'install', 'second@fixture', '--scope', 'local']],
  ]);
  assert.equal(f.calls().at(-1).cwd, f.target);
  assert.equal(fs.existsSync(f.file('local')), false);
});

test('Copilot defaults to repo-local declarations, preserving JSONC settings and permissions', (t) => {
  const f = fixture(t);
  const file = f.write(f.file('local'), `// Existing settings
{
  "model": "auto",
  "notes": { "url": "https://example.test/a//b", "literal": ",} /*keep*/ \\"quote\\"" },
  "enabledPlugins": { "other@other": true, "first@fixture": false, },
  "extraKnownMarketplaces": { "other": { "source": { "source": "github", "repo": "other/catalog" } } },
}`);
  fs.chmodSync(file, 0o640);
  success(f.run('install-plugins', ['AGENT=copilot', 'PLUGINS=first']));
  const settings = f.read(file);
  assert.equal(settings.model, 'auto');
  assert.deepEqual(settings.notes, { url: 'https://example.test/a//b', literal: ',} /*keep*/ "quote"' });
  assert.deepEqual(settings.enabledPlugins, { 'other@other': true, 'first@fixture': true });
  assert.deepEqual(settings.extraKnownMarketplaces.fixture,
    { source: { source: 'github', repo: 'example/catalog' } });
  assert.equal(settings.extraKnownMarketplaces.other.source.repo, 'other/catalog');
  assert.equal(fs.statSync(file).mode & 0o777, 0o640);
  assert.deepEqual(f.calls(), []);
  assert.equal(fs.existsSync(path.join(f.target, '.claude')), false);
});

test('Copilot project scope uses local marketplace sources and never repoints existing entries', (t) => {
  const f = fixture(t);
  success(f.run('install-plugins', ['AGENT=copilot', 'SCOPE=project', 'SOURCE=local', 'PLUGINS=first second']));
  const descriptor = { source: { source: 'directory', path: path.join(f.meta, 'fixture-market') } };
  assert.deepEqual(f.read(f.file('project')).extraKnownMarketplaces.fixture, descriptor);
  assert.equal(fs.existsSync(f.file('local')), false);
  const repeated = f.run('install-plugins', ['AGENT=copilot', 'SCOPE=project', 'PLUGINS=first']);
  success(repeated);
  assert.match(repeated.stdout, /Marketplace already configured/);
  assert.deepEqual(f.read(f.file('project')).extraKnownMarketplaces.fixture, descriptor);
  assert.deepEqual(f.calls(), []);
});

test('Copilot records non-GitHub origins as git marketplace sources', (t) => {
  const f = fixture(t);
  f.json(path.join(f.meta, '.meta'), { projects: { 'fixture-market': 'https://git.example.test/team/catalog.git' } });
  success(f.run('install-plugins', ['AGENT=copilot', 'PLUGINS=first']));
  assert.deepEqual(f.read(f.file('local')).extraKnownMarketplaces.fixture,
    { source: { source: 'git', url: 'https://git.example.test/team/catalog.git' } });
});

test('Copilot warns when local marketplace entries pin remote plugin content', (t) => {
  const f = fixture(t);
  f.json(path.join(f.meta, 'fixture-market', '.claude-plugin', 'marketplace.json'), {
    name: 'fixture', plugins: [{ name: 'first', source: { source: 'github', repo: 'example/plugin' } }],
  });
  const result = f.run('install-plugins', ['AGENT=copilot', 'SOURCE=local', 'PLUGINS=first']);
  success(result);
  assert.match(result.stdout, /plugin content comes from GitHub, not the local clone/);
});

test('Copilot global installs use its native CLI, with no scope flag or target prompt', (t) => {
  const f = fixture(t);
  const result = f.run('install-plugins', ['AGENT=copilot', 'SCOPE=user', 'TARGET=', 'PLUGINS=first second']);
  success(result);
  assert.match(result.stdout, /user scope is global/);
  assert.deepEqual(f.calls().map(({ agent, args }) => [agent, args]), [
    ['copilot', ['plugin', 'marketplace', 'list', '--json']],
    ['copilot', ['plugin', 'marketplace', 'add', 'example/catalog']],
    ['copilot', ['plugin', 'install', 'first@fixture']],
    ['copilot', ['plugin', 'install', 'second@fixture']],
  ]);
  assert.equal(fs.existsSync(f.file('local')), false);
});

test('both backends preserve registered marketplace sources', (t) => {
  const f = fixture(t);
  for (const agent of ['claude', 'copilot']) {
    success(f.run('install-plugins', [`AGENT=${agent}`, 'SCOPE=user', 'PLUGINS=first'],
      { CLI_MARKETPLACES: '[{"name":"fixture"}]' }));
  }
  assert.equal(f.calls().some(({ args }) => args[1] === 'marketplace' && args[2] === 'add'), false);
});

test('Copilot listing shows both repo scopes, while user listing uses the CLI', (t) => {
  const f = fixture(t);
  f.json(f.file('project'), { enabledPlugins: { 'first@fixture': true } });
  f.json(f.file('local'), { enabledPlugins: { 'first@fixture': false, 'second@fixture': true } });
  const repo = f.run('list-installed-plugins', ['AGENT=copilot']);
  success(repo);
  assert.match(repo.stdout, /first@fixture \(project\)/);
  assert.match(repo.stdout, /first@fixture \(local, disabled\)/);
  assert.match(repo.stdout, /second@fixture \(local\)/);
  assert.deepEqual(f.calls(), []);
  success(f.run('list-installed-plugins', ['AGENT=copilot', 'SCOPE=user']));
  assert.deepEqual(f.calls().map(({ args }) => args), [['plugin', 'list']]);
});

test('Copilot scoped uninstall masks inherited activation without deleting shared plugins', (t) => {
  const f = fixture(t);
  f.json(f.file('project'), { enabledPlugins: { 'first@fixture': true } });
  f.json(f.file('local'), { model: 'auto', enabledPlugins: { 'second@fixture': true } });
  success(f.run('uninstall-plugins', ['AGENT=copilot', 'PLUGINS=first']));
  assert.deepEqual(f.read(f.file('local')),
    { model: 'auto', enabledPlugins: { 'second@fixture': true, 'first@fixture': false } });
  assert.equal(f.read(f.file('project')).enabledPlugins['first@fixture'], true);
  assert.deepEqual(f.calls(), []);
});

for (const mode of ['origin', 'local']) {
  test(`Copilot supports synthesized marketplaces from ${mode}`, (t) => {
    const f = fixture(t);
    success(f.run('install-plugins', ['AGENT=copilot', `SOURCE=${mode}`, 'PLUGINS=solo']));
    const catalog = f.read(path.join(f.meta, '.claude-plugin', 'marketplace.json'));
    assert.deepEqual(catalog.plugins[0].source, mode === 'local' ? './standalone' :
      { source: 'github', repo: 'example/standalone' });
    const settings = f.read(f.file('local'));
    assert.equal(settings.enabledPlugins['solo@meta-skills'], true);
    assert.deepEqual(settings.extraKnownMarketplaces['meta-skills'],
      { source: { source: 'directory', path: f.meta } });
  });
}

test('invalid options and settings fail without overwriting target configuration', (t) => {
  const f = fixture(t);
  for (const vars of [['AGENT=other'], ['AGENT=copilot', 'SCOPE=other'], ['AGENT=copilot', 'SOURCE=other']]) {
    const result = f.run('install-plugins', [...vars, 'PLUGINS=first']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Invalid --/);
  }
  for (const contents of ['{invalid', '{"enabledPlugins":[]}', '{"enabledPlugins":{"first@fixture":"true"}}']) {
    f.write(f.file('local'), contents);
    assert.notEqual(f.run('install-plugins', ['AGENT=copilot', 'PLUGINS=first']).status, 0);
    assert.equal(fs.readFileSync(f.file('local'), 'utf8'), contents);
  }
  assert.deepEqual(f.calls(), []);
});

test('Copilot refuses writes through settings symlinks', (t) => {
  const f = fixture(t);
  const external = f.json(path.join(f.meta, 'outside.json'), { model: 'auto' });
  fs.mkdirSync(path.dirname(f.file('local')), { recursive: true });
  fs.symlinkSync(external, f.file('local'));
  const result = f.run('install-plugins', ['AGENT=copilot', 'PLUGINS=first']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /symlink/);
  assert.deepEqual(f.read(external), { model: 'auto' });
});

test('marketplace query and JSON failures stop before installing', (t) => {
  const f = fixture(t);
  for (const env of [{ CLI_FAIL: 'marketplace-list' }, { CLI_MARKETPLACES: 'invalid' }]) {
    const result = f.run('install-plugins', ['AGENT=copilot', 'SCOPE=user', 'PLUGINS=first'], env);
    assert.notEqual(result.status, 0);
  }
  assert.equal(f.calls().some(({ args }) => args[1] === 'install'), false);
});

test('native install and uninstall failures propagate for both backends', (t) => {
  const f = fixture(t);
  for (const agent of ['claude', 'copilot']) {
    const vars = [`AGENT=${agent}`, 'SCOPE=user', 'PLUGINS=first second'];
    assert.notEqual(f.run('install-plugins', vars, { CLI_FAIL: 'install:first@fixture' }).status, 0);
    const removed = f.run('uninstall-plugins', vars, { CLI_FAIL: 'uninstall:first@fixture' });
    assert.notEqual(removed.status, 0);
    assert.match(removed.stderr, /Uninstall failed: first@fixture/);
    assert.ok(f.calls().some(({ agent: cli, args }) =>
      cli === agent && args[1] === 'uninstall' && args[2] === 'second@fixture'));
  }
});
