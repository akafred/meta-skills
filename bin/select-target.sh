#!/usr/bin/env bash
set -euo pipefail
#
# Prompt for the repo to act on, and print its absolute path on stdout.
#
# Shared by install-skills.sh and install-plugins.sh, which call this whenever
# --target was not given, so that the target is always something the user saw
# and accepted rather than a silent default.
#
# Usage:
#   ./select-target.sh [DEFAULT]
#
#   DEFAULT   Offered in the prompt and used when the answer is empty. Omit it
#             to require an explicit path (empty input then cancels).
#
# The prompt is written to stderr and the chosen path to stdout, so callers can
# capture it with command substitution. Input is read with readline, so Tab
# completes paths and the default can be edited in place. A leading ~ expands.
#
# Exits non-zero, with a message on stderr, if the user cancels or names a
# directory that does not exist.

default="${1:-}"

if [[ -n "$default" ]]; then
  prompt="Target repo path [$default]: "
else
  prompt="Target repo path (empty to cancel): "
fi

IFS= read -r -e -p "$prompt" target || { echo >&2; exit 1; }

target="${target:-$default}"
[[ -n "$target" ]] || { echo "No target selected." >&2; exit 1; }
target="${target/#\~/$HOME}"
[[ -d "$target" ]] || { echo "Target directory does not exist: $target" >&2; exit 1; }

cd "$target"
pwd
