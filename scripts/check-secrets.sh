#!/usr/bin/env bash
set -euo pipefail

patterns=(
  '-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'
  'AKIA[0-9A-Z]{16}'
  'gh[pousr]_[A-Za-z0-9_]{36,}'
  'sk-[A-Za-z0-9]{32,}'
)

for pattern in "${patterns[@]}"; do
  if rg --hidden --glob '!.git/**' --glob '!pnpm-lock.yaml' --glob '!scripts/check-secrets.sh' \
    --regexp "$pattern" .; then
    echo "Potential secret matched pattern: $pattern" >&2
    exit 1
  fi
done

echo "Secret scan passed (high-confidence credential patterns only)."
