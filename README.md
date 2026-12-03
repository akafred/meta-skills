# meta-skills

Agent skills live scattered across many separate repos — your own and third parties'. **meta-skills** is one place to clone, update, and search them all, then symlink the ones you want into any project — working across Claude Code, Copilot CLI, OpenCode, and Codex, with each source repo staying authoritative.

Because skills are symlinked in rather than copied, it's easy to try them out and develop them across several projects at once: edit a skill in one place and every project that links it picks up the change immediately. To share your skills with other people, though, install them the conventional way — the symlinks are for your own local use, not for distribution.

## Referenced skill repositories

| Folder | Source |
| --- | --- |
| `addyosmani-agent-skills` | `https://github.com/addyosmani/agent-skills.git` |
| `akafred-code-design-review` | `git@github.com:akafred/code-design-review.git` |
| `akafred-prezzie` | `git@github.com:akafred/prezzie.git` |
| `akafred-skills` | `git@github.com:akafred/skills.git` |
| `kjetiljd-skills` | `https://github.com/kjetiljd/skills.git` |
| `mattpocock-skills` | `https://github.com/mattpocock/skills.git` |
| `obra-superpowers` | `https://github.com/obra/superpowers.git` |

## Clone everything

Clone the meta-repo and all referenced skill repos in one step (requires `meta`):

```bash
meta git clone git@github.com:akafred/meta-skills.git
```

If you did a plain `git clone` (no `meta` yet), bootstrap from inside the repo — it installs `meta` if missing and materializes the sub-repos:

```bash
make bootstrap
```

## Update everything

`make update` brings everything current — it clones any sub-repos newly added to `.meta`, pulls the rest, and prints a summary of how the available skills changed (added `+`, removed `-`, changed `~`, by `SKILL.md` content):

```bash
make update
# ...
# Skill changes:
#   + new-skill        somerepo/skills/.../new-skill
#   ~ review           mattpocock-skills/skills/in-progress/review
```

`make pull` is the lighter variant: pull every repo (including this meta-repo) in parallel, no summary.

## Add another skill repo

```bash
make add FOLDER=<owner>-<repo> URL=https://github.com/<owner>/<repo>.git
# e.g. "add mattpocock/skills":
make add FOLDER=mattpocock-skills URL=https://github.com/mattpocock/skills.git
```

Conventions: the folder is named `<owner>-<repo>` (e.g. `mattpocock/skills` → `mattpocock-skills`); use an HTTPS URL for third-party repos and SSH (`git@github.com:<owner>/<repo>.git`) only for repos you own and push to — which is why `akafred-skills` uses SSH and the others HTTPS.

`make add` clones the repo into `<folder>` and records it in both `.meta` and `.gitignore`. Then commit the updated `.meta` and `.gitignore` in this meta-repo.

## Install skills

First explore what's available — `make list` lists every skill (name, repo, description), `make search QUERY=<text>` searches names, descriptions, and bodies across all sub-repos with ranked, concise results (`LIMIT=all` for the full set, `SNIPPETS=0` for no body lines), `make show SKILL=<name>` pretty-prints a skill's `SKILL.md` (rendered with `glow`/`bat`/`mdcat` if installed, else plain), and `make peek SKILL=<name>` prints just a skill's frontmatter (`name`/`description`).

`make install-skills` symlinks the skills you pick into a target repo, choosing skill folders for **cross-tool compatibility** (Claude Code, Copilot CLI, OpenCode, Codex). Pass `TARGET=<repo>` to say where; omit it and you are prompted for the path, offering this meta-repo as the default. `SKILLS=` names one or more skills (or `all`); omit it for an interactive picker.

```bash
make install-skills                                  # prompts for target, then interactive picker
make install-skills SKILLS=meta-repo                 # named skill(s), prompts for target
make install-skills TARGET=~/code/app SKILLS=all     # everything, into another repo
```

### Where skills get installed

Different agents discover skills from different per-repo folders. A one-line summary: by default you get `.agents/skills` (the vendor-neutral standard) with `.claude/skills` symlinked to it, which together cover all four tools. In detail: `make install-skills` only ever auto-creates those two folders, but also recognizes `.github/skills`, `.gemini/skills`, and `.opencode/skills` if a repo already uses them. The target is chosen by how many of those folders already physically exist:

- **2 or more exist** → real per-skill links are installed into **each** of them (the repo's existing conventions are respected; nothing new is created).
- **Exactly 1 exists** → it becomes canonical (real links live there), and the missing folder of `.claude/skills` / `.agents/skills` is created as a **folder-level symlink** to it.
- **None exist** → `.agents/skills` is created as canonical, with `.claude/skills` symlinked to it.

Sub-repos must be cloned first (`make bootstrap` / `make update`). Links are **relative**, so they survive across clones and machines. This meta-repo's own `.claude/skills/` is committed (with `.agents/skills` symlinked to it) — a fresh checkout already has the skills wired up for every agent; the links resolve once the sub-repos are materialized (`make update`), and dangle until then.

### Listing what's installed

`make list-installed` shows the skills currently installed in a repo and where each link points — back into this meta-repo (with `(dangling)` if the sub-repo isn't materialized yet), or `(external)`/`(local dir)` for links `make install-skills` didn't create. Folder-level mirrors (e.g. `.agents/skills → .claude/skills`) are noted, not double-listed. Pass `TARGET=<repo>` to inspect a specific repo, or omit it and answer the prompt.

### Uninstalling

`make uninstall-skills` removes the selected skills' links from the target repo. It only removes symlinks that point back into this meta-repo (your own files and foreign symlinks are left untouched), then cleans up: emptied skill dirs are removed and any now-dangling folder-level symlinks (e.g. `.agents/skills → .claude/skills`) are dropped.

```bash
make uninstall-skills SKILLS=meta-repo               # remove one skill, prompts for target
make uninstall-skills TARGET=~/code/app SKILLS=all   # remove everything, from another repo
```

## Install plugins (Claude Code and Copilot CLI)

Some sub-repos also ship **plugins** — bundles of skills, slash commands, agents, hooks, and integrations declared in a `.claude-plugin/` directory. Both Claude Code and Copilot CLI recognize this legacy plugin/marketplace layout. Choose the backend with `AGENT=claude|copilot` (default: `claude`). Plugins run alongside skill symlinks: the same repo's skills stay individually symlinkable via `make install-skills`, and installing a plugin is an independent, additional option.

```bash
make list-plugins                                    # what's available, and from which marketplace
make install-plugins                                 # prompts for target, then interactive picker
make install-plugins PLUGINS=superpowers TARGET=~/code/app
make list-installed-plugins TARGET=~/code/app        # what's enabled in a repo
make uninstall-plugins PLUGINS=all TARGET=~/code/app

make install-plugins AGENT=copilot PLUGINS=ponytail@ponytail TARGET=~/code/app
make list-installed-plugins AGENT=copilot TARGET=~/code/app
make uninstall-plugins AGENT=copilot PLUGINS=ponytail TARGET=~/code/app
make install-plugins AGENT=copilot SCOPE=user PLUGINS=ponytail  # global, no target needed
```

Claude install/uninstall requires the `claude` CLI. Copilot **local/project** operations write declarative settings without requiring the CLI; Copilot **user** operations use the `copilot` CLI. The catalog and repo-declaration listings work without either CLI; `SCOPE=user` listings require the selected CLI.

Plugin compatibility is component-specific: installing a Claude plugin in Copilot does not translate Claude-specific hooks or agent behavior. In particular, Ponytail ships Claude/Codex-style lifecycle hooks; do not assume its always-on activation works unchanged in Copilot.

### Where plugins install from (`SOURCE=`)

By default (`SOURCE=origin`) plugins install from their **upstream repo** — the URL recorded in `.meta` — so they track the original source like a normal plugin install would; the local clones remain your browsing/searching catalog. `SOURCE=local` instead registers the local clone as the marketplace, so installs come from what's on your disk (useful offline, or when developing a plugin). One caveat the tooling flags at install time: a marketplace entry that itself pins a GitHub source (addyosmani's does) is fetched from GitHub even in local mode.

Sub-repos that ship their own `.claude-plugin/marketplace.json` supply their marketplaces directly. For plugin-only repos (a `plugin.json` but no marketplace), a **synthesized marketplace** named `meta-skills` is generated at this repo's root (`.claude-plugin/marketplace.json`, gitignored, regenerated on each install) so they're installable the same way.

Claude and Copilot user-scope operations register marketplaces globally and never remove them automatically — `make uninstall-plugins` prints the selected CLI's `plugin marketplace remove` commands if you want them gone. Copilot local/project operations instead record marketplaces in that scope's `extraKnownMarketplaces`, leaving the global registry untouched. Existing registrations/configurations are not repointed automatically; the command tells you how to change their source.

### Where plugins get enabled (`SCOPE=`)

`SCOPE=local` is the default for both backends:

| Scope | Claude Code | Copilot CLI |
| --- | --- | --- |
| `local` | `<target>/.claude/settings.local.json` | `<target>/.github/copilot/settings.local.json` |
| `project` | `<target>/.claude/settings.json` | `<target>/.github/copilot/settings.json` |
| `user` | Global enablement via `claude plugin` | Global install/removal via `copilot plugin` |

Local settings are personal: keep them out of version control (add `.github/copilot/settings.local.json` to the target's `.gitignore` if needed). Project settings are committed and shared. User-scope installations are global; **`TARGET` does not limit their activation to that repo**.

Claude installs content through its CLI into `~/.claude/plugins/`. Copilot local/project installation writes `enabledPlugins` and `extraKnownMarketplaces` in the selected settings file; **start/restart Copilot in the trusted target repo** to auto-install and load those plugins. Plugins enabled only through repo settings remain disabled outside that repo. The settings writer preserves unrelated values and accepts JSONC, but rewrites the file as formatted JSON without comments.

`make list-installed-plugins` lists declarations in both project and local settings, including disabled entries, not live runtime state. Use `SCOPE=user` to list global installations through the selected CLI. Copilot local/project uninstall writes `false` to that scope's `enabledPlugins` to override inherited enablement; it keeps marketplace settings and shared caches, so other repos are unaffected. `SCOPE=user` uninstall removes the global installation.

## Install MCP servers (Claude Code and Copilot CLI)

Any sub-repo can carry **MCP server definitions**: every file named `mcp.json` or `.mcp.json` (outside `.git` and `node_modules`) whose content is either `{"mcpServers": {...}}` or a bare map of server entries. No repo is special: the catalog includes upstream files such as `cursor-plugins/third_party/*/mcp.json` alongside your own. A definition is named after its directory (or its sub-repo, for a file at the repo root) and installs all of its servers. MCP servers are a standalone kind; servers that plugins bundle are still the plugin installer's business.

```bash
make list-mcps                                        # catalog, grouped by repo
make search-mcps QUERY=github                         # by name, description, URL/command, env var
make install-mcps MCPS=github TARGET=~/code/app       # Claude, local scope (default)
make install-mcps MCPS="github readwiseio-readwise-skills" TARGET=~/code/app SCOPE=project  # shared .mcp.json, both agents
make install-mcps AGENT=copilot SCOPE=user MCPS=github  # global, no target needed
make list-installed-mcps TARGET=~/code/app            # every scope, without starting servers
make uninstall-mcps MCPS=github TARGET=~/code/app
```

Recommended layout for definitions you write (a convention, not a requirement):

```json
// <sub-repo>/mcps/mural/mcp.json
{
  "description": "Mural canvas",
  "auth": "oauth",
  "mcpServers": { "mural": { "type": "http", "url": "https://mcp-canvas.mural.co/mcp" } }
}
```

`description` and `auth` (`oauth`, `token`, `network`, `none`) are catalog metadata and are never copied into a client config. Required environment variables, transport, and runtime prerequisites are derived from the server entries. `${MCP_DEF_DIR}` in an entry is replaced at install time with the definition's absolute directory, for stdio servers that run code from the checkout (building that code is up to you).

| Scope | Claude Code | Copilot CLI |
| --- | --- | --- |
| `local` (default) | `claude mcp add-json -s local` (stored per directory in `~/.claude.json`) | not supported: use `project` or `user` |
| `project` | `<target>/.mcp.json`, committed | the same `<target>/.mcp.json` |
| `user` | `claude mcp add-json -s user` | `~/.copilot/mcp-config.json` (honours `COPILOT_HOME`) |

Rules the installer follows:

- **Secrets:** `${VAR}` placeholders are written verbatim; values come from your environment. Install reports variables that are unset in the current shell; the installer never reads or stores a value.
- **Copies, not links:** entries are copied. After a definition changes upstream, re-run `make install-mcps`; nothing tracks drift.
- **Project-scope warnings (non-blocking):** installing a definition from a repo in the `# Private sub-repos` block of `.gitignore` warns that a confidential definition is about to be committed. A substituted absolute path, or an `npx`/`uvx` package without a version pin, also warns.
- **Merging:** `.mcp.json` and the Copilot file accept JSONC and keep unrelated entries and keys, but are rewritten as formatted JSON. A symlinked config file is refused rather than replaced.
- **Approval:** Claude Code lists `.mcp.json` servers as pending until approved in a session; Copilot CLI loads them only from trusted folders.
- **Ignored keys:** keys that neither client reads (Cursor's `auth`, `placement`) are kept, and `make list-mcps` flags them.

## Common operations

`make help` lists everything; the central operations all have targets:

| Command | Does |
| --- | --- |
| `make bootstrap` | Install `meta` if missing, clone all sub-repos |
| `make update` | Update all sub-repos (clone new, pull rest) + summarize skill changes |
| `make add FOLDER=.. URL=..` | Add a sub-repo |
| `make status` | Git status across all repos |
| `make pull` | Pull all repos (parallel) |
| `make stats` | Lines of code per repo (needs `cloc`) |
| `make list` | List all skills across sub-repos (name, repo, description) |
| `make list-repos` | List configured sub-repos (folder → url) |
| `make search QUERY=..` | Ranked skill search with concise snippets (`LIMIT=`, `SNIPPETS=`) |
| `make show SKILL=..` | Pretty-print a skill's `SKILL.md` (name or substring) |
| `make peek SKILL=..` | Print a skill's frontmatter only (name or substring) |
| `make install-skills` | Symlink skills into a repo (see above) |
| `make list-installed` | List skills installed in a repo, and where each link points |
| `make uninstall-skills` | Remove skill links from a repo (see above) |
| `make list-plugins` | List the shared plugin catalog across sub-repos |
| `make install-plugins` | Install/configure plugins for `AGENT=claude|copilot` |
| `make list-installed-plugins` | List repo declarations, or global installs with `SCOPE=user` |
| `make uninstall-plugins` | Uninstall plugins, or disable repo-scoped Copilot plugins |
| `make test-plugins` | Run plugin installer regression tests without real installs |

The only operation not behind `make` is the very first clone — `meta git clone <url>` — since there is no checkout to run `make` from yet (or use plain `git clone` then `make bootstrap`). See `docs/` for cross-repo documentation.
