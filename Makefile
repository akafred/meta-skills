.PHONY: $(shell sed -n -e '/^$$/ { n ; /^[^ .\#][^ ]*:/ { s/:.*$$// ; p ; } ; }' $(MAKEFILE_LIST))

meta_project := $(notdir $(patsubst %/,%,$(dir $(abspath $(lastword $(MAKEFILE_LIST))))))

help: ## Show this help
	@grep -hE '^\S+:.*##' $(MAKEFILE_LIST) | sed -e 's/:.*##\s*/ : /' | \
	while IFS=' : ' read -r cmd desc; do printf "\033[36m%-20s\033[0m %s\n" "$$cmd" "$$desc"; done

bootstrap: ## Install prerequisites (meta) and clone all sub-repos
	@command -v node >/dev/null 2>&1 || { echo "✗ node/npm required — install from https://nodejs.org"; exit 1; }
	@command -v meta >/dev/null 2>&1 || { echo "→ installing meta CLI (npm install -g meta)..."; npm install -g meta; }
	@command -v cloc >/dev/null 2>&1 || echo "ℹ cloc not found — 'make stats' needs it (e.g. brew install cloc)"
	@echo "→ materializing sub-repos (meta git update)..."
	@meta git update
	@echo "✓ ready. Skills committed under .claude/skills now resolve; run 'make install-skills' to add more."

update: ## Update this repo first, then all sub-repos (clone new, pull rest), scan with Snyk, and summarize skill changes
	@git pull --rebase --autostash
	@bin/update.sh
	@make snyk

add: ## Add a sub-repo: FOLDER=<owner>-<repo> URL=https://github.com/<owner>/<repo>.git
	@test -n "$(FOLDER)" && test -n "$(URL)" || { echo "Usage: make add FOLDER=<owner>-<repo> URL=https://github.com/<owner>/<repo>.git"; exit 1; }
	@meta project import $(FOLDER) $(URL)
	@n=$$(find $(FOLDER) -name SKILL.md 2>/dev/null | wc -l | tr -d ' '); \
	  echo "✓ added '$(FOLDER)' — discovered $$n skill(s). Running security scan..."; \
	  [ "$$n" -gt 0 ] || echo "⚠ no SKILL.md found — check the repo's layout, then 'make list'."
	@if [ -f "$(FOLDER)/.claude-plugin/marketplace.json" ]; then echo "ℹ ships a plugin marketplace — see 'make list-plugins'"; \
	  elif [ -f "$(FOLDER)/.claude-plugin/plugin.json" ]; then echo "ℹ contains a plugin — see 'make list-plugins'"; fi
	@n=$$(node bin/mcp-catalog.cjs count "$(FOLDER)"); [ "$$n" -eq 0 ] || echo "ℹ contains $$n MCP definition(s) — see 'make list-mcps'"
	@make snyk

status: ## Git status across all repos
	@meta git status

pull: ## Pull all repos (parallel, rebase, autostash)
	@meta exec "git pull --rebase --autostash" --parallel

stats: ## Lines of code per skill repo (needs cloc)
	@meta exec "cloc . --vcs=git --quiet" --exclude "$(meta_project)"

snyk: ## Security scan for vulnerable packages in skills and plugins (public sub-repos only)
	@if ! command -v uvx >/dev/null 2>&1; then \
	  echo "WARNING: uvx not found, skipping the Snyk scan." >&2; \
	  echo "         Install uv from https://docs.astral.sh/uv/" >&2; \
	elif [ -z "$$SNYK_TOKEN" ]; then \
	  echo "WARNING: SNYK_TOKEN is not set, skipping the Snyk scan." >&2; \
	  echo "         Get a token at https://app.snyk.io/account and set SNYK_TOKEN." >&2; \
	else \
	  echo "→ running Snyk agent security scan..."; \
	  bin/snyk-scan.sh && echo "✓ Snyk scan complete"; \
	fi

list: ## List all skills across sub-repos (name, repo, description)
	@bin/skills.sh list

list-repos: ## List configured sub-repos (folder -> url, from .meta)
	@node -e 'const p=JSON.parse(require("fs").readFileSync(".meta","utf8")).projects; for (const [k,v] of Object.entries(p)) console.log(k+" -> "+v);'

search: ## Search skills (ranked, concise): make search QUERY=<text> [LIMIT=10] [SNIPPETS=2]
	@test -n "$(QUERY)" || { echo "Usage: make search QUERY=<text> [LIMIT=10] [SNIPPETS=2]"; exit 1; }
	@bin/skills.sh search "$(QUERY)"

show: ## Pretty-print a skill's SKILL.md: make show SKILL=<name-or-substring>
	@test -n "$(SKILL)" || { echo "Usage: make show SKILL=<name>"; exit 1; }
	@bin/skills.sh show "$(SKILL)"

peek: ## Print a skill's frontmatter: make peek SKILL=<name-or-substring>
	@test -n "$(SKILL)" || { echo "Usage: make peek SKILL=<name>"; exit 1; }
	@bin/skills.sh peek "$(SKILL)"

list-installed: ## List skills installed in a repo (TARGET=/path/to/repo; prompts when omitted)
	@bin/install-skills.sh --list $(if $(TARGET),--target $(TARGET))

install-skills: ## Install skills (SKILLS="name..."|all, else interactive; TARGET=/path/to/repo, prompts when omitted)
	@bin/install-skills.sh $(if $(TARGET),--target $(TARGET)) $(SKILLS)

uninstall-skills: ## Uninstall skills (SKILLS="name..."|all, else interactive; TARGET=/path/to/repo, prompts when omitted)
	@bin/install-skills.sh --uninstall $(if $(TARGET),--target $(TARGET)) $(SKILLS)

list-plugins: ## List plugins across sub-repos (with their marketplaces; shared Claude/Copilot catalog)
	@bin/plugins.sh list

install-plugins: ## Install plugins (AGENT=claude|copilot, default claude; PLUGINS="name..."|all, else interactive; TARGET=/path prompts when omitted; SCOPE=local|project|user, default local; SOURCE=origin|local)
	@bin/install-plugins.sh $(if $(AGENT),--agent "$(AGENT)") $(if $(TARGET),--target "$(TARGET)") $(if $(SCOPE),--scope "$(SCOPE)") $(if $(SOURCE),--source "$(SOURCE)") $(PLUGINS)

list-installed-plugins: ## List repo plugin declarations (AGENT=claude|copilot, default claude; TARGET=/path prompts when omitted; SCOPE=user lists global installs)
	@bin/install-plugins.sh --list $(if $(AGENT),--agent "$(AGENT)") $(if $(TARGET),--target "$(TARGET)") $(if $(SCOPE),--scope "$(SCOPE)")

uninstall-plugins: ## Uninstall/disable plugins (AGENT=claude|copilot, default claude; PLUGINS="name..."|all, else interactive; TARGET=/path prompts when omitted; SCOPE=local|project|user, default local)
	@bin/install-plugins.sh --uninstall $(if $(AGENT),--agent "$(AGENT)") $(if $(TARGET),--target "$(TARGET)") $(if $(SCOPE),--scope "$(SCOPE)") $(PLUGINS)

test-plugins: ## Run plugin installer regression tests (no network or real installs)
	@node --test tests/install-plugins.test.cjs

list-mcps: ## List MCP server definitions across sub-repos (any mcp.json / .mcp.json; private repos marked)
	@bin/mcp-catalog.cjs list

search-mcps: ## Search MCP definitions by name, description, URL/command, env var: make search-mcps QUERY=<text> [LIMIT=10]
	@test -n "$(QUERY)" || { echo "Usage: make search-mcps QUERY=<text> [LIMIT=10]"; exit 1; }
	@LIMIT="$(LIMIT)" bin/mcp-catalog.cjs search "$(QUERY)"

install-mcps: ## Install MCP servers (AGENT=claude|copilot, default claude; MCPS="name..."|all, else interactive; TARGET=/path prompts when omitted; SCOPE=local|project|user, default local; Copilot needs project|user)
	@bin/install-mcps.sh $(if $(AGENT),--agent "$(AGENT)") $(if $(TARGET),--target "$(TARGET)") $(if $(SCOPE),--scope "$(SCOPE)") $(MCPS)

list-installed-mcps: ## List installed MCP servers (AGENT=claude|copilot, default claude; TARGET=/path prompts when omitted; SCOPE= limits to one scope)
	@bin/install-mcps.sh --list $(if $(AGENT),--agent "$(AGENT)") $(if $(TARGET),--target "$(TARGET)") $(if $(SCOPE),--scope "$(SCOPE)")

uninstall-mcps: ## Uninstall MCP servers (AGENT=claude|copilot, default claude; MCPS="name..."|all, else interactive; TARGET=/path prompts when omitted; SCOPE=local|project|user, default local)
	@bin/install-mcps.sh --uninstall $(if $(AGENT),--agent "$(AGENT)") $(if $(TARGET),--target "$(TARGET)") $(if $(SCOPE),--scope "$(SCOPE)") $(MCPS)

test-mcps: ## Run MCP installer regression tests (no network or real installs)
	@node --test tests/install-mcps.test.cjs
