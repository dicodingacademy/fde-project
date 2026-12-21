#!/bin/sh
# Terapkan migrasi lalu jalankan perintah container (default: node dist/main.js).
# Set MIGRATE_ON_START=false bila migrasi dijalankan terpisah (mis. job rilis, banyak replika).
set -e
if [ "${MIGRATE_ON_START:-true}" = "true" ]; then
  node dist/db/migrate.js
fi
exec "$@"
