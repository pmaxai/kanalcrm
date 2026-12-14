#!/usr/bin/env bash
# Browser-Test der Weboberfläche gegen den laufenden Server-Stack (Issue #11):
# Anmeldung über Keycloak, Startseite mit dem Benutzer laut API, Abmelden, dazu alle Abläufe in
# apps/web/e2e. Danach: Hat die Attrappe von Microsoft 365 die Rechnungen als PDF bekommen?
# Voraussetzung wie bei stack-test.sh, dazu `pnpm install` und Chromium für Playwright.
set -euo pipefail

cd "$(dirname "$0")/.."
set -a
# shellcheck disable=SC1091
. ./.env
set +a

base="https://$CRM_HOST"
root_cert="$(mktemp)"
trap 'rm -f "$root_cert"' EXIT
docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt "$root_cert" >/dev/null
crm_curl() { curl -fsS --resolve "$CRM_HOST:443:127.0.0.1" --cacert "$root_cert" "$@"; }

admin_token="$(crm_curl -X POST "$base/auth/realms/master/protocol/openid-connect/token" \
  --data-urlencode grant_type=password \
  --data-urlencode client_id=admin-cli \
  --data-urlencode "username=$KEYCLOAK_ADMIN_USER" \
  --data-urlencode "password=$KEYCLOAK_ADMIN_PASSWORD" | jq -r .access_token)"
admin() {
  crm_curl -H "Authorization: Bearer $admin_token" -H 'Content-Type: application/json' \
    "$base/auth/admin/realms/kanalcrm$1" "${@:2}"
}

# Testbenutzer nur in dieser Wegwerf-Instanz. Die Anmeldung läuft über den echten Client crm-web.
password="$(openssl rand -hex 16)"
admin /users -X POST --data "$(jq -n --arg pw "$password" '{
  username: "ci-buero", enabled: true, firstName: "CI", lastName: "Büro",
  email: "ci-buero@example.test", emailVerified: true,
  credentials: [{type: "password", value: $pw, temporary: false}]}')" >/dev/null
user_id="$(admin "/users?username=ci-buero&exact=true" | jq -r '.[0].id')"
# Ohne eingerichtete Zwei-Faktor-App wäre keine Anmeldung möglich; nur für diesen Testbenutzer abgeschaltet.
admin "/users/$user_id" -X PUT --data '{"requiredActions": []}' >/dev/null

E2E_BASE_URL="$base" \
  E2E_USERNAME=ci-buero \
  E2E_PASSWORD="$password" \
  E2E_DISPLAY_NAME="CI Büro" \
  pnpm --filter @kanalcrm/web test:e2e

# Was der Worker an die Attrappe von Microsoft 365 geschickt hat (Issue #43)
sent="$(docker compose exec -T graph-stub wget -qO- http://127.0.0.1:8080/sent)"
invoices="$(jq --arg from "$MAIL_SENDER" '[.[] | select(.from == $from and .saveToSentItems == true
  and (.subject | test("^Rechnung [0-9]{4}-[0-9]{4}$"))
  and (.attachments | length == 1 and .[0].contentType == "application/pdf" and .[0].start == "%PDF-"))] | length' <<<"$sent")"
if [[ "$invoices" -lt 1 ]]; then
  echo "FEHLER: Keine Rechnung mit PDF bei Microsoft 365 angekommen: $(jq -c '[.[] | {subject, attachments}]' <<<"$sent")" >&2
  exit 1
fi
echo "OK:     $invoices Rechnung(en) mit PDF aus dem Büro-Postfach bei Microsoft 365 angekommen"
