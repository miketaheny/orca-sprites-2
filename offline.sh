#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
npx -y -p typescript@5.9.3 tsc -p .github/tsconfig.ci.json --noEmit
npx -y -p typescript@5.9.3 tsc --target es2022 --module commonjs --strict --outDir "$out" src/node.d.ts src/worker.ts .github/ci-types/orca.d.ts
node test.cjs "$out"
node tests/process.cjs "$out"
