#!/usr/bin/env bash
# Local PostgreSQL cluster for ORBITAL development and integration tests.
#
#   scripts/dev-db.sh start    initialise (first run) and start; prints the database URL
#   scripts/dev-db.sh stop     stop the cluster
#   scripts/dev-db.sh status   show whether it is running
#   scripts/dev-db.sh url      print the database URL
#
# The `orbital` role owns the `orbital` database and has CREATEDB so that the
# integration tests can create and drop throwaway databases. The default
# password is for local development only.
set -euo pipefail

DATA_DIR="${ORBITAL_DEV_DB_DIR:-/var/tmp/orbital-dev-db}"
PORT="${ORBITAL_DEV_DB_PORT:-55432}"
PASSWORD="${ORBITAL_DEV_DB_PASSWORD:-orbital-dev-only}"
BIN="$(pg_config --bindir)"
URL="postgres://orbital:${PASSWORD}@127.0.0.1:${PORT}/orbital"

as_pg() {
    if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi
}

psql_admin() {
    as_pg "$BIN/psql" -h "$DATA_DIR" -p "$PORT" -U postgres -qtA "$@"
}

case "${1:-start}" in
    start)
        if [ ! -f "$DATA_DIR/PG_VERSION" ]; then
            mkdir -p "$DATA_DIR"
            if [ "$(id -u)" = 0 ]; then chown postgres:postgres "$DATA_DIR"; fi
            chmod 700 "$DATA_DIR"
            as_pg "$BIN/initdb" -D "$DATA_DIR" -U postgres --auth-local=trust \
                --auth-host=scram-sha-256 --encoding=UTF8 >/dev/null
        fi
        if ! as_pg "$BIN/pg_ctl" -D "$DATA_DIR" status >/dev/null 2>&1; then
            as_pg "$BIN/pg_ctl" -D "$DATA_DIR" -l "$DATA_DIR/server.log" -w \
                -o "-p $PORT -k $DATA_DIR -c listen_addresses=127.0.0.1" start >/dev/null
        fi
        psql_admin -c "DO \$\$ BEGIN
            IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'orbital') THEN
                CREATE ROLE orbital LOGIN CREATEDB PASSWORD '${PASSWORD}';
            END IF; END \$\$;" >/dev/null
        if [ -z "$(psql_admin -c "SELECT 1 FROM pg_database WHERE datname = 'orbital'")" ]; then
            as_pg "$BIN/createdb" -h "$DATA_DIR" -p "$PORT" -U postgres -O orbital orbital
        fi
        echo "$URL"
        ;;
    stop)
        as_pg "$BIN/pg_ctl" -D "$DATA_DIR" -m fast stop
        ;;
    status)
        as_pg "$BIN/pg_ctl" -D "$DATA_DIR" status
        ;;
    url)
        echo "$URL"
        ;;
    *)
        echo "usage: $0 start|stop|status|url" >&2
        exit 2
        ;;
esac
