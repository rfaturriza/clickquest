#!/bin/sh
# Applies supabase/migrations to a throwaway local Postgres cluster and runs tests/supabase/checks.sql.
# No network, no Supabase account: roles and the storage.buckets table are stubbed like Supabase's.
# Usage: npm run check:db   (needs initdb, pg_ctl and psql on PATH)
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
for bin in initdb pg_ctl psql; do
  command -v "$bin" >/dev/null 2>&1 || { echo "check:db skipped: $bin not found on PATH" >&2; exit 2; }
done
TMP=$(mktemp -d /tmp/clickquest-pg.XXXXXX)
cleanup() { pg_ctl -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT INT TERM
initdb -D "$TMP/data" -U postgres --auth=trust >/dev/null
# Unix socket only. No TCP port is opened.
pg_ctl -D "$TMP/data" -o "-k $TMP -c listen_addresses='' -p 54329" -l "$TMP/log" -w start >/dev/null
PSQL="psql -X -q -v ON_ERROR_STOP=1 -h $TMP -p 54329 -U postgres -d postgres"
$PSQL <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
create schema storage;
create table storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
SQL
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "applying $(basename "$f")"
  $PSQL -f "$f"
done
status=0
$PSQL -f "$ROOT/tests/supabase/checks.sql" >"$TMP/out" 2>&1 || status=$?
sed 's/^psql:[^ ]* NOTICE:  /  /' "$TMP/out"
exit $status
