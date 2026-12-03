#!/usr/bin/env bash
# Print the sub-repo folders listed under "# Private sub-repos" in .gitignore,
# one per line. The block runs from that header to the first blank line.
#
# Shared by snyk-scan.sh (private repos are not uploaded for scanning) and
# mcp-catalog.cjs (definitions from private repos are marked private and warned
# about when installed at project scope). A repo outside the block is public.
set -euo pipefail
awk '/^# Private sub-repos/ { p = 1; next } /^$/ { p = 0 } p && /^\// { gsub("/", ""); print }' \
  "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.gitignore"
