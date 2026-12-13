#!/usr/bin/env bash
# Läuft nur beim allerersten Start mit leerem Datenverzeichnis.
# Legt je eine Datenbank mit eigenem Benutzer für Keycloak und für das CRM an.
# Die Sortierung (ICU, de-AT) erben beide Datenbanken von template1, siehe POSTGRES_INITDB_ARGS.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username postgres \
  -v keycloak_password="$KEYCLOAK_DB_PASSWORD" \
  -v crm_password="$CRM_DB_PASSWORD" <<'SQL'
CREATE ROLE keycloak LOGIN PASSWORD :'keycloak_password';
CREATE DATABASE keycloak OWNER keycloak;

CREATE ROLE crm LOGIN PASSWORD :'crm_password';
CREATE DATABASE crm OWNER crm;

REVOKE ALL ON DATABASE keycloak FROM PUBLIC;
REVOKE ALL ON DATABASE crm FROM PUBLIC;
SQL
