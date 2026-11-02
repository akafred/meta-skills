const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const source = path.resolve(__dirname, '..');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-plugin-smoke-')));
const meta = path.join(root, 'meta');
const target = path.join(root, 'target');
const outside = path.join(root, 'outside');
const plugin = path.join(meta, 'fixture');
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('COPILOT_'))),
  COPILOT_HOME: path.join(root, 'home'), COPILOT_CACHE_HOME: path.join(root, 'cache'), COPILOT_AUTO_UPDATE: 'false' };
const run = (command, args, cwd = target) => {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout;
};
const json = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
};
try {
  for (const dir of [path.join(meta, 'bin'), target, outside]) fs.mkdirSync(dir, { recursive: true });
  for (const file of ['Makefile', 'bin/install-plugins.sh', 'bin/select-target.sh', 'bin/copilot-plugin-settings.cjs']) {
    fs.copyFileSync(path.join(source, file), path.join(meta, file));
  }
  for (const repo of [target, outside]) run('git', ['init', '--quiet'], repo);
  json(path.join(meta, '.meta'), { projects: { fixture: 'https://github.com/example/fixture.git' } });
  json(path.join(plugin, '.claude-plugin', 'plugin.json'), { name: 'fixture-plugin', version: '1.0.0' });
  json(path.join(plugin, '.claude-plugin', 'marketplace.json'), {
    name: 'fixture', owner: { name: 'Tests' }, plugins: [{ name: 'fixture-plugin', source: './' }],
  });
  fs.mkdirSync(path.join(plugin, 'skills', 'fixture-skill'), { recursive: true });
  fs.writeFileSync(path.join(plugin, 'skills', 'fixture-skill', 'SKILL.md'),
    '---\nname: fixture-skill\ndescription: Local smoke-test fixture\n---\nThis is a fixture.\n');
  console.log(run('make', ['install-plugins', 'AGENT=copilot', 'SOURCE=local',
    `TARGET=${target}`, 'PLUGINS=fixture-plugin'], meta).trim());
  const local = JSON.parse(run('copilot', ['config', '--local', '--list', '--json']));
  assert.equal(local.enabledPlugins['fixture-plugin@fixture'], true);
  assert.deepEqual(local.extraKnownMarketplaces.fixture, { source: { source: 'directory', path: plugin } });
  console.log('Native Copilot accepts the local declarative settings.');
  console.log('Repo marketplaces:', run('copilot', ['plugin', 'marketplace', 'list', '--json']).trim());
  console.log('Outside marketplaces:', run('copilot', ['plugin', 'marketplace', 'list', '--json'], outside).trim());
  console.log(run('make', ['install-plugins', 'AGENT=copilot', 'SCOPE=user',
    'SOURCE=local', `TARGET=${outside}`, 'PLUGINS=fixture-plugin'], meta).trim());
  assert.ok(JSON.parse(run('copilot', ['plugin', 'list', '--json'], outside))
    .some((entry) => entry.name === 'fixture-plugin' && entry.enabled));
  console.log(run('make', ['uninstall-plugins', 'AGENT=copilot',
    `TARGET=${target}`, 'PLUGINS=fixture-plugin'], meta).trim());
  console.log('Repo plugin status:', run('copilot', ['plugin', 'list', '--json']).trim());
  assert.ok(JSON.parse(run('copilot', ['plugin', 'list', '--json'], outside))
    .some((entry) => entry.name === 'fixture-plugin' && entry.enabled));
  console.log('Native global installation remains enabled outside the declaring repo.');
  console.log(run('make', ['uninstall-plugins', 'AGENT=copilot', 'SCOPE=user',
    `TARGET=${outside}`, 'PLUGINS=fixture-plugin'], meta).trim());
  const remaining = JSON.parse(run('copilot', ['plugin', 'list', '--json'], outside));
  console.log('After native uninstall:', JSON.stringify(remaining));
  assert.ok(!remaining.some((entry) => entry.name === 'fixture-plugin'));
  console.log('Native global uninstall succeeded without touching real user configuration.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
