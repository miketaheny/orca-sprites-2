#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
python3 -B test.py
for command in types validate inspect check test; do
  "${ORCA_CLI_COMMAND:-orca}" plugin "$command" . --json
done
npx -y -p typescript@5.9.3 tsc --noEmit
