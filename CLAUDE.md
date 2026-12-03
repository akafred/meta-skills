# meta-skills — agent orientation

This is a **meta-repo**, not a normal repo. It contains no skills of its own — it
*references* other skill repositories via [`meta`](https://github.com/mateodelnorte/meta).
The `meta-repo` skill (in `akafred-skills/skills/engineering/meta-repo/SKILL.md`)
is the authoritative guide to the pattern.

## Use `make` as the entry point

Every operation on this repo is a `make` target. Run `make help` first and use the
matching target — adding a repo, updating, listing/searching/showing available
skills, listing what's installed in a repo, installing or uninstalling them,
status, stats all map to one. The `## ` text on each target
is its full usage (parameters included), so don't open the `Makefile` to confirm a
command, don't reverse-engineer from `.meta`, and don't hand-roll `meta`/`git`
invocations; the target is the interface. A request like "add obra/superpowers" is
just `make add` with the conventions below.

Each target reports its own result — read that output and report it. Don't
re-verify with `ls` or a second command, and don't pre-check before a target that
would fail clearly on its own.

## What a plain `git clone` gives you (and the trap)

`git clone` fetches only `.meta`, `.gitignore`, `README.md`, `Makefile`,
`bin/`, `docs/`. The referenced sub-repos — `akafred-skills/`,
`mattpocock-skills/` — are **git-ignored and absent**. The repo is not broken;
the sub-repos are materialized separately.

To get everything:

```bash
make bootstrap                                          # installs meta if missing, then clones sub-repos
# equivalently, if meta is already installed:
meta git clone git@github.com:akafred/meta-skills.git   # meta-repo + all sub-repos
meta git update                                         # inside an existing clone: clone missing sub-repos
```

`make bootstrap` is the safe first step after a plain `git clone`. It needs
`node`/`npm`; `cloc` is optional (used by `make stats`).

## Using the skills

Explore what's available with `make list` (list all skills) and
`make search QUERY=<text>` (ranked name/description/body search; concise by default).

The aggregated skills only become active after they are symlinked into a repo's
`.claude/skills/`. Discover and install them with:

```bash
make install-skills                          # prompts for target, then interactive picker
make install-skills TARGET=~/code/app SKILLS=all
# or the script directly for finer control:
bin/install-skills.sh --target ~/code/app all
```

A skill you install is **active immediately**: install only finds skills that live
in an already-cloned sub-repo, so the new link resolves right away — don't tell the
user it will activate later. The "dangles until materialized" caveat applies only
to this meta-repo's own **committed** `.claude/skills/` links on a fresh checkout
(before `meta git update`), never to a fresh install. See `README.md` for the full
command set and `make help` for the menu.

## Using the plugins (Claude Code and Copilot CLI)

Some sub-repos also ship **plugins** (a top-level `.claude-plugin/`, possibly
with their own marketplace). `make list-plugins` shows the shared catalog.
`make install-plugins`, `make list-installed-plugins`, and `make uninstall-plugins`
accept `AGENT=claude|copilot` (default `claude`), `TARGET=`, and `SCOPE=`
local/project/user (default `local`); installs also accept `SOURCE=origin|local`.
Claude installs through its CLI. Copilot local/project operations configure
repo-only auto-install in `.github/copilot/settings.local.json` or `settings.json`:
start/restart Copilot in the trusted target repo to load them. Scoped uninstall
disables in that repo without deleting the shared cache. Copilot `SCOPE=user`
uses its global CLI; `TARGET` does not restrict it and is optional.

Plugin sources default to upstream (`SOURCE=origin`). Repos without a marketplace
use the synthesized `meta-skills` marketplace generated (gitignored) at this
repo's root. Listings show repo declarations, including disabled entries;
`SCOPE=user` lists global installs through the selected CLI. Claude-specific
hooks/agents are not automatically translated for Copilot. Plugins and skill
symlinks coexist; don't treat one as replacing the other. `make test-plugins`
runs the installer regression tests without network or real plugin installs.

## Using MCP servers (Claude Code and Copilot CLI)

Any sub-repo can carry MCP definitions: any `mcp.json` / `.mcp.json` holding
`{"mcpServers": {...}}` or a bare server map. No repo is special-cased; visibility
comes from the owning repo (private if listed in the `# Private sub-repos` block of
`.gitignore`). `make list-mcps` / `make search-mcps QUERY=` show the catalog.
`make install-mcps`, `make list-installed-mcps`, and `make uninstall-mcps` accept
`AGENT=claude|copilot`, `MCPS=`, `TARGET=`, `SCOPE=local|project|user` (default
`local`, which Copilot does not support). Project scope writes the target's
`.mcp.json`, which both agents read. Entries are copied, not linked: re-install
after a definition changes. `${VAR}` placeholders are written verbatim and
secrets are never handled. Private-repo definitions and checkout paths at project
scope produce warnings, not refusals. `make test-mcps` runs the regression tests.

## Conventions `make help` can't show

- **Adding a repo** (`make add`): name the folder `<owner>-<repo>` (e.g.
  `mattpocock/skills` → `mattpocock-skills`), and use an HTTPS URL for third-party
  repos — SSH (`git@github.com:<owner>/<repo>.git`) only for repos you own and
  push to, which is why `akafred-skills` uses SSH and the rest HTTPS. Commit the
  updated `.meta` + `.gitignore` afterward.

## What lives where

- `.meta` — the source of truth: folder → sub-repo git URL. Add repos with
  `make add` (see above), then commit `.meta` + `.gitignore`.
- Sub-repo contents belong to *those* repos; commits there have their own
  remotes and PRs. This meta-repo only tracks its coordination files.
- `docs/` — cross-repo documentation that no single sub-repo owns.
