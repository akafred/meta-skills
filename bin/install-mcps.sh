#!/usr/bin/env bash
set -euo pipefail

# Installs MCP server definitions discovered across every sub-repo in .meta
# into Claude Code (default) or GitHub Copilot CLI. See bin/mcp-catalog.cjs for
# what counts as a definition.
#
# Usage:
#   ./install-mcps.sh [--agent AGENT] [--target DIR] [--scope SCOPE] \
#                     [--list | --uninstall] [MCP...]
#
#   --agent AGENT          claude (default) or copilot.
#   --target DIR, -t DIR   Repo to install into / list / uninstall from. Omit it
#                          and you are prompted (not for user scope, which is global).
#   --scope SCOPE, -s ...  local (default; Claude only, this repo, not committed:
#                          stored in ~/.claude.json), project (<target>/.mcp.json,
#                          committed, read by both agents), or user (global:
#                          Claude ~/.claude.json, Copilot ~/.copilot/mcp-config.json).
#   --list, -l             Show installed servers (every scope unless --scope given).
#   --uninstall, -u        Remove the selected definitions' servers from the scope.
#   MCP...                 Definition name, name@repo, or relpath; or 'all'.
#                          Omit for an interactive picker.
#
# Entries are copied, not linked: re-run install after a definition changes.
# ${VAR} placeholders are written verbatim; values come from your environment.

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
catalog="$repo_root/bin/mcp-catalog.cjs"
config="$repo_root/bin/mcp-config.cjs"
copilot_file="${COPILOT_HOME:-$HOME/.copilot}/mcp-config.json"

mode="install"
agent="claude"
scope="local"
scope_explicit=0
project_dir=""
target_explicit=0
selection_args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --agent)
      [[ $# -ge 2 ]] || { echo "$1 requires an argument (claude|copilot)" >&2; exit 1; }
      agent="$2"; shift 2 ;;
    -t|--target)
      [[ $# -ge 2 ]] || { echo "$1 requires a directory argument" >&2; exit 1; }
      project_dir="$2"; target_explicit=1; shift 2 ;;
    -s|--scope)
      [[ $# -ge 2 ]] || { echo "$1 requires an argument (local|project|user)" >&2; exit 1; }
      scope="$2"; scope_explicit=1; shift 2 ;;
    -u|--uninstall) mode="uninstall"; shift ;;
    -l|--list) mode="list"; shift ;;
    -h|--help)
      awk 'NR<=2{next} /^#/{sub(/^# ?/,"");print;found=1;next} found{exit}' "$0"
      exit 0 ;;
    *) selection_args+=("$1"); shift ;;
  esac
done

case "$agent" in claude|copilot) ;; *)
  echo "Invalid --agent '$agent' (use claude or copilot)" >&2; exit 1 ;;
esac
case "$scope" in local|project|user) ;; *)
  echo "Invalid --scope '$scope' (use local, project, or user)" >&2; exit 1 ;;
esac
if [[ "$agent" == "copilot" && "$scope" == "local" ]]; then
  if [[ "$mode" == "list" && "$scope_explicit" -eq 0 ]]; then
    :  # listing without a scope shows every Copilot scope
  else
    echo "Copilot has no repo-local MCP scope: use SCOPE=project (<target>/.mcp.json, committed) or SCOPE=user (global)." >&2
    exit 1
  fi
fi

# User scope is global; the target only matters for local and project scope.
if [[ "$target_explicit" -eq 0 ]]; then
  if [[ "$scope" == "user" ]]; then
    project_dir="$repo_root"
  else
    project_dir="$("$repo_root/bin/select-target.sh" "$repo_root")"
  fi
fi
if [[ ! -d "$project_dir" ]]; then
  echo "Target directory does not exist: $project_dir" >&2
  exit 1
fi
# Physical path: Claude keys local scope by the resolved directory.
project_dir="$(cd "$project_dir" && pwd -P)"

if [[ "$mode" == "list" ]]; then
  show() { [[ "$scope_explicit" -eq 0 || "$scope" == "$1" ]]; }
  if [[ "$agent" == "claude" ]]; then
    show local && node "$config" list-claude local "$project_dir" "Claude local ($project_dir)"
    show project && node "$config" list "$project_dir/.mcp.json" "Project ($project_dir/.mcp.json, Claude and Copilot)"
    show user && node "$config" list-claude user "$project_dir" "Claude user (global)"
  else
    show project && node "$config" list "$project_dir/.mcp.json" "Project ($project_dir/.mcp.json, Claude and Copilot)"
    show user && node "$config" list "$copilot_file" "Copilot user ($copilot_file)"
  fi
  exit 0
fi

uses_claude_cli=0
[[ "$agent" == "claude" && "$scope" != "project" ]] && uses_claude_cli=1
if [[ "$uses_claude_cli" -eq 1 ]] && ! command -v claude >/dev/null 2>&1; then
  echo "✗ claude CLI required for Claude $scope-scope MCP $mode" >&2
  exit 1
fi

# Catalog rows: id, name, repo, relpath, private, servers (comma list), description.
ids=(); names=(); relpaths=(); servers=(); labels=()
while IFS=$'\x1f' read -r id name _repo relpath priv srv desc; do
  [[ -n "$id" ]] || continue
  ids+=("$id"); names+=("$name"); relpaths+=("$relpath"); servers+=("$srv")
  label="$id"; [[ -n "$priv" ]] && label="$label [private]"
  [[ -n "$desc" ]] && label="$label — $desc"
  labels+=("$label")
done < <(node "$catalog" rows)

if [[ ${#ids[@]} -eq 0 ]]; then
  echo "No MCP definitions found across sub-repos (looked for mcp.json / .mcp.json)." >&2
  exit 1
fi

chosen_idx=()
add_selection() {
  local item="$1" i hits=()
  for i in "${!ids[@]}"; do
    if [[ "${ids[$i]}" == "$item" || "${names[$i]}" == "$item" || "${relpaths[$i]}" == "$item" ]]; then
      hits+=("$i")
    fi
  done
  if [[ ${#hits[@]} -eq 0 ]]; then
    echo "No MCP definition named '$item' (try 'make list-mcps' or 'make search-mcps QUERY=$item')." >&2
    exit 1
  fi
  if [[ ${#hits[@]} -gt 1 ]]; then
    echo "'$item' matches several definitions — use name@repo or the relpath:" >&2
    for i in "${hits[@]}"; do echo "  - ${ids[$i]}  (${relpaths[$i]})" >&2; done
    exit 1
  fi
  chosen_idx+=("${hits[0]}")
}

if [[ ${#selection_args[@]} -gt 0 ]]; then
  if [[ "${selection_args[0]}" == "all" ]]; then
    for i in "${!ids[@]}"; do chosen_idx+=("$i"); done
  else
    for arg in "${selection_args[@]}"; do add_selection "$arg"; done
  fi
else
  echo "Action:  $mode for $agent, scope $scope, target $project_dir"
  echo
  echo "Available MCP definitions:"
  for i in "${!labels[@]}"; do printf "  %3d) %s\n" "$((i + 1))" "${labels[$i]}"; done
  echo
  echo "Enter numbers separated by spaces, definition names, or 'all':"
  read -r selection || selection=""
  if [[ "$selection" == "all" ]]; then
    for i in "${!ids[@]}"; do chosen_idx+=("$i"); done
  else
    for item in $selection; do
      if [[ "$item" =~ ^[0-9]+$ ]]; then
        index=$((item - 1))
        if (( index < 0 || index >= ${#ids[@]} )); then echo "Selection out of range: $item" >&2; exit 1; fi
        chosen_idx+=("$index")
      else
        add_selection "$item"
      fi
    done
  fi
fi

if [[ ${#chosen_idx[@]} -eq 0 ]]; then
  echo "No MCP definitions selected."
  exit 0
fi

# File written directly for project scope (both agents) and Copilot user scope.
if [[ "$scope" == "project" ]]; then
  file="$project_dir/.mcp.json"; file_mode=644
else
  file="$copilot_file"; file_mode=600
fi

# Remove a server via the claude CLI. Returns 0 when removed, 3 when it was not
# there, and propagates any other failure.
claude_remove() {
  local name="$1" out rc=0
  out="$(cd "$project_dir" && claude mcp remove "$name" -s "$scope" 2>&1)" || rc=$?
  if [[ "$rc" -eq 0 ]]; then return 0; fi
  if [[ "$out" == *"No MCP server named"* ]]; then return 3; fi
  echo "$out" >&2
  return "$rc"
}

if [[ "$mode" == "uninstall" ]]; then
  server_names=()
  for index in "${chosen_idx[@]}"; do
    IFS=',' read -r -a parts <<< "${servers[$index]}"
    server_names+=("${parts[@]}")
  done
  if [[ "$uses_claude_cli" -eq 1 ]]; then
    failed=0
    for name in "${server_names[@]}"; do
      rc=0; claude_remove "$name" || rc=$?
      case "$rc" in
        0) echo "Removed $name (Claude $scope scope)" ;;
        3) echo "Not installed: $name (Claude $scope scope)" ;;
        *) echo "Uninstall failed: $name (Claude $scope scope)" >&2; failed=1 ;;
      esac
    done
    exit "$failed"
  fi
  node "$config" uninstall "$file" "${server_names[@]}"
  exit 0
fi

refs=()
for index in "${chosen_idx[@]}"; do refs+=("${relpaths[$index]}"); done
# Captured first so a resolve failure aborts (set -e) instead of yielding nothing.
resolved="$(node "$catalog" resolve "$scope" "${refs[@]}")"
pairs=()
while IFS=$'\x1f' read -r name json; do
  [[ -n "$name" ]] || continue
  pairs+=("$name" "$json")
done <<< "$resolved"
if [[ ${#pairs[@]} -eq 0 ]]; then
  echo "Selected definitions contain no servers." >&2
  exit 1
fi

if [[ "$uses_claude_cli" -eq 1 ]]; then
  failed=0
  i=0
  while [[ $i -lt ${#pairs[@]} ]]; do
    name="${pairs[$i]}"; json="${pairs[$((i + 1))]}"; i=$((i + 2))
    rc=0; claude_remove "$name" || rc=$?
    if [[ "$rc" -ne 0 && "$rc" -ne 3 ]]; then
      echo "✗ could not replace existing $name (Claude $scope scope)" >&2; failed=1; continue
    fi
    # JSON as an argument: claude refuses stdin input inside a Claude Code session.
    if (cd "$project_dir" && claude mcp add-json "$name" "$json" -s "$scope"); then
      :
    else
      if [[ "$rc" -eq 0 ]]; then
        echo "✗ adding $name failed after its previous entry was removed; it is now absent from Claude $scope scope" >&2
      else
        echo "✗ adding $name failed (Claude $scope scope)" >&2
      fi
      failed=1
    fi
  done
  exit "$failed"
fi

node "$config" install "$file" "$file_mode" "${pairs[@]}"
if [[ "$scope" == "project" ]]; then
  echo "ℹ Claude Code lists .mcp.json servers as pending until approved in a session; Copilot CLI loads them only in a trusted folder."
else
  echo "ℹ Restart Copilot CLI to load the new servers."
fi
