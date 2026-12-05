#!/usr/bin/env bash
set -euo pipefail
umask 077
project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
runtime_dir="$project_dir/.local/libsql"
exec "$runtime_dir/bin/sqld" \
  --db-path "$runtime_dir/data" \
  --http-listen-addr 127.0.0.1:8082 \
  --auth-jwt-key-file "$runtime_dir/public.pem" \
  --no-welcome
