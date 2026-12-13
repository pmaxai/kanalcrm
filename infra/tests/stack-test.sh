#!/usr/bin/env bash
# Prüft den laufenden Server-Stack gegen die Abnahmekriterien aus Issue #6.
# Voraussetzung: infra/.env existiert und `docker compose up -d --wait` ist durchgelaufen.
set -euo pipefail

cd "$(dirname "$0")/.."
set -a
# shellcheck disable=SC1091
. ./.env
set +a

host="$CRM_HOST"
base="https://$host"
root_cert="$(mktemp)"
trap 'rm -f "$root_cert"' EXIT

ok() { echo "OK:     $*"; }
fail() {
  echo "FEHLER: $*" >&2
  exit 1
}
expect_eq() {
  local actual="$1" expected="$2" what="$3"
  [[ "$actual" == "$expected" ]] || fail "$what: erwartet '$expected', bekommen '$actual'"
  ok "$what"
}

# --- Pflichtwerte ---------------------------------------------------------------
if CRM_HOST='' docker compose config -q 2>/dev/null; then
  fail "Stack startet ohne CRM_HOST"
fi
ok "Ohne Pflichtwert verweigert Compose den Start"

# --- Nur der Reverse Proxy veröffentlicht einen Port ---------------------------
published="$(docker compose config --format json |
  jq -r '.services | to_entries[] | select(.value.ports) | "\(.key):\(.value.ports | map(.target | tostring) | join(","))"')"
expect_eq "$published" "proxy:443" "Einziger veröffentlichter Port ist 443 am Reverse Proxy"

# --- HTTPS mit interner Zertifizierungsstelle ----------------------------------
for _ in $(seq 1 30); do
  docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt "$root_cert" >/dev/null 2>&1 && break
  sleep 1
done
[[ -s "$root_cert" ]] || fail "Stammzertifikat der internen Zertifizierungsstelle fehlt"
crm_curl() { curl -fsS --resolve "$host:443:127.0.0.1" --cacert "$root_cert" "$@"; }

crm_curl "$base/" | grep -q "KanalMax CRM" || fail "Startseite antwortet nicht über HTTPS"
ok "HTTPS-Zertifikat der internen Zertifizierungsstelle wird akzeptiert"

# --- Keycloak hinter /auth -----------------------------------------------------
discovery="$base/auth/realms/kanalcrm/.well-known/openid-configuration"
for _ in $(seq 1 30); do
  crm_curl -o /dev/null "$discovery" 2>/dev/null && break
  sleep 2
done
issuer="$(crm_curl "$discovery" | jq -r .issuer)"
expect_eq "$issuer" "$base/auth/realms/kanalcrm" "Realm kanalcrm ist unter /auth erreichbar"

token="$(crm_curl -X POST "$base/auth/realms/master/protocol/openid-connect/token" \
  --data-urlencode grant_type=password \
  --data-urlencode client_id=admin-cli \
  --data-urlencode "username=$KEYCLOAK_ADMIN_USER" \
  --data-urlencode "password=$KEYCLOAK_ADMIN_PASSWORD" | jq -r .access_token)"
[[ -n "$token" && "$token" != "null" ]] || fail "Admin-Login bei Keycloak"
admin() { crm_curl -H "Authorization: Bearer $token" "$base/auth/admin/realms/kanalcrm$1"; }

realm="$(admin "")"
expect_eq "$(jq -r .defaultLocale <<<"$realm")" "de" "Realm-Sprache Deutsch"
expect_eq "$(jq -r .bruteForceProtected <<<"$realm")" "true" "Schutz gegen Passwort-Raten"
expect_eq "$(jq -r .registrationAllowed <<<"$realm")" "false" "Keine Selbstregistrierung"
expect_eq "$(jq -r .sslRequired <<<"$realm")" "all" "HTTPS für alle Anfragen"

otp="$(admin "/authentication/required-actions/CONFIGURE_TOTP")"
expect_eq "$(jq -r '"\(.enabled) \(.defaultAction)"' <<<"$otp")" "true true" \
  "Zwei-Faktor-Einrichtung ist Pflicht für neue Benutzer"

client="$(admin "/clients?clientId=crm-web" | jq '.[0]')"
expect_eq "$(jq -r '.publicClient' <<<"$client")" "true" "crm-web ist ein öffentlicher Client"
expect_eq "$(jq -r '.directAccessGrantsEnabled' <<<"$client")" "false" "crm-web erlaubt keine Passwort-Übergabe"
expect_eq "$(jq -r '.attributes["pkce.code.challenge.method"]' <<<"$client")" "S256" "crm-web verlangt PKCE"
expect_eq "$(jq -r '.redirectUris | join(",")' <<<"$client")" "$base/*" \
  "Rücksprung-Adresse von crm-web kommt aus CRM_HOST"

# --- PostgreSQL ----------------------------------------------------------------
psql_admin() { docker compose exec -T postgres psql -U postgres -tA "$@"; }

owners="$(psql_admin -c "SELECT string_agg(datname || ':' || pg_get_userbyid(datdba), ' ' ORDER BY datname)
  FROM pg_database WHERE datname IN ('crm', 'keycloak')")"
expect_eq "$owners" "crm:crm keycloak:keycloak" "Eigene Datenbank und eigener Benutzer für CRM und Keycloak"

sorted="$(psql_admin -d crm -c "SELECT string_agg(x, '' ORDER BY x) FROM (VALUES ('B'), ('Ä'), ('A'), ('Z')) AS t(x)")"
expect_eq "$sorted" "AÄBZ" "Sortierung nach österreichischem Deutsch"

docker compose exec -T -e PGPASSWORD="$CRM_DB_PASSWORD" postgres \
  psql -h 127.0.0.1 -U crm -d crm -tAc 'SELECT 1' >/dev/null || fail "CRM-Benutzer kann sich nicht anmelden"
ok "CRM-Benutzer meldet sich mit Passwort an"

if docker compose exec -T -e PGPASSWORD="$CRM_DB_PASSWORD" postgres \
  psql -h 127.0.0.1 -U crm -d keycloak -tAc 'SELECT 1' >/dev/null 2>&1; then
  fail "CRM-Benutzer kommt an die Keycloak-Datenbank"
fi
ok "CRM-Benutzer hat keinen Zugriff auf die Keycloak-Datenbank"

echo "Alle Prüfungen bestanden."
