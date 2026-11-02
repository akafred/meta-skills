const fs = require('node:fs');
const path = require('node:path');

const [mode, target, scope, ...args] = process.argv.slice(2);
if (!['list', 'install', 'uninstall'].includes(mode) || !target ||
    !['local', 'project'].includes(scope)) {
  throw new Error('Usage: copilot-plugin-settings.cjs list|install|uninstall TARGET local|project [PLUGIN SOURCE ...]');
}

const dir = path.join(target, '.github', 'copilot');
const settingsFile = (fileScope) => path.join(dir,
  fileScope === 'local' ? 'settings.local.json' : 'settings.json');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function readSettings(file) {
  if (!fs.existsSync(file)) return {};
  // Keep string tokens intact while removing JSONC comments and trailing commas.
  const json = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    .replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
      (token) => token.startsWith('/') ? ' ' : token)
    .replace(/"(?:\\.|[^"\\])*"|,\s*(?=[}\]])/g,
      (token) => token.startsWith(',') ? '' : token);
  const settings = JSON.parse(json);
  if (!isObject(settings)) throw new Error(`${file}: settings must be an object`);
  for (const key of ['enabledPlugins', 'extraKnownMarketplaces']) {
    if (key in settings && !isObject(settings[key])) {
      throw new Error(`${file}: ${key} must be an object`);
    }
  }
  if (Object.values(settings.enabledPlugins || {}).some((value) => typeof value !== 'boolean')) {
    throw new Error(`${file}: enabledPlugins values must be booleans`);
  }
  return settings;
}

if (mode === 'list') {
  console.log(`Copilot plugin declarations in ${target}:`);
  let any = false;
  for (const fileScope of ['project', 'local']) {
    for (const [id, enabled] of Object.entries(readSettings(settingsFile(fileScope)).enabledPlugins || {})) {
      any = true;
      console.log(`  ${id} (${fileScope}${enabled ? '' : ', disabled'})`);
    }
  }
  if (!any) console.log('  (none)');
  console.log('Global installs are separate: make list-installed-plugins AGENT=copilot SCOPE=user');
} else {
  if (!args.length || (mode === 'install' && args.length % 2 !== 0)) {
    throw new Error('Expected plugin IDs and, for install, their marketplace sources');
  }
  const file = settingsFile(scope);
  for (const entry of [path.join(target, '.github'), dir, file]) {
    if (fs.lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`${entry} is a symlink; refusing to write plugin settings through it`);
    }
  }
  const settings = readSettings(file);
  settings.enabledPlugins ||= {};
  if (mode === 'install') settings.extraKnownMarketplaces ||= {};
  const step = mode === 'install' ? 2 : 1;
  const validName = /^[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?$/;
  for (let i = 0; i < args.length; i += step) {
    const id = args[i];
    const [name, market, ...extra] = id.split('@');
    if (!name || !market || extra.length || !validName.test(name) || !validName.test(market)) {
      throw new Error(`Invalid Copilot plugin ID: ${id}`);
    }
    settings.enabledPlugins[id] = mode === 'install';
    if (mode !== 'install') continue;
    const source = args[i + 1];
    if (!source) throw new Error(`Missing marketplace source for ${id}`);
    if (Object.hasOwn(settings.extraKnownMarketplaces, market)) {
      console.log(`Marketplace already configured: ${market} (to change its source, edit ${file})`);
    } else {
      const descriptor = path.isAbsolute(source) ? { source: 'directory', path: source } :
        /^[^/:\s]+\/[^/:\s]+$/.test(source) ? { source: 'github', repo: source } :
          { source: 'git', url: source };
      settings.extraKnownMarketplaces[market] = { source: descriptor };
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  const temp = fs.mkdtempSync(path.join(dir, '.meta-skills-'));
  try {
    const next = path.join(temp, 'settings.json');
    const permissions = fs.statSync(file, { throwIfNoEntry: false })?.mode ?? 0o600;
    fs.writeFileSync(next, JSON.stringify(settings, null, 2) + '\n', { mode: permissions });
    fs.chmodSync(next, permissions & 0o777);
    fs.renameSync(next, file);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  console.log(`${mode === 'install' ? 'Enabled' : 'Disabled'} ${args.filter((_, i) => i % step === 0).join(', ')} in ${file}`);
  if (mode === 'install') {
    console.log('Start/restart Copilot in this trusted repo to auto-install and load the plugins; they are not enabled globally.');
    if (scope === 'local') console.log('Keep .github/copilot/settings.local.json out of version control.');
  } else {
    console.log('Disabled only in this repo; marketplace settings and shared plugin caches are kept.');
  }
}
