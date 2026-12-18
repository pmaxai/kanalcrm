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
  jq -r '.services | to_entries[] | select(.value.ports) | "\(.key):\(.value.ports | map(.target | tostring) | join(","))"' |
  sort | paste -sd ' ')"
# Mit dem Funk (ADR 0027) kommen die Sprach-Ports des Medienservers dazu, an der privaten Adresse.
expect_eq "$published" "livekit:7881,7882 proxy:443" \
  "Veröffentlicht sind nur 443 am Reverse Proxy und die Sprach-Ports des Medienservers"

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
expect_eq "$(jq -r '[.protocolMappers[]? | select(.protocolMapper == "oidc-audience-mapper")
  | .config["included.custom.audience"]] | join(",")' <<<"$client")" "crm-api" \
  "Tokens von crm-web gelten für die API (Zielgruppe crm-api)"

# Client der Techniker-App (ADR 0017)
app_redirect="com.antalyse.kanalcrm:/oauth/callback"
app_client="$(admin "/clients?clientId=crm-app" | jq '.[0]')"
expect_eq "$(jq -r '"\(.publicClient) \(.directAccessGrantsEnabled) \(.implicitFlowEnabled)"' <<<"$app_client")" \
  "true false false" "crm-app ist öffentlich, ohne Passwort-Übergabe und ohne Implicit Flow"
expect_eq "$(jq -r '.attributes["pkce.code.challenge.method"]' <<<"$app_client")" "S256" "crm-app verlangt PKCE"
expect_eq "$(jq -r '.redirectUris | join(",")' <<<"$app_client")" "$app_redirect" \
  "crm-app springt nur in die App zurück"
expect_eq "$(admin "/clients/$(jq -r .id <<<"$app_client")/optional-client-scopes" |
  jq -r 'map(.name) | index("offline_access") != null')" "true" "crm-app darf eine dauerhafte Anmeldung anfordern"
expect_eq "$(jq -r '[.protocolMappers[]? | select(.protocolMapper == "oidc-audience-mapper")
  | .config["included.custom.audience"]] | join(",")' <<<"$app_client")" "crm-api" \
  "Tokens von crm-app gelten für die API (Zielgruppe crm-api)"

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

# --- API hinter /api -----------------------------------------------------------
body_file="$(mktemp)"
trap 'rm -f "$root_cert" "$body_file"' EXIT
# Wie crm_curl, aber ohne Abbruch bei Fehlerstatus: gibt den HTTP-Status aus, die Antwort liegt in $body_file.
status_of() { curl -sS -o "$body_file" -w '%{http_code}' --resolve "$host:443:127.0.0.1" --cacert "$root_cert" "$@"; }

expect_eq "$(crm_curl "$base/api/health" | jq -r .status)" "ok" "API meldet sich gesund, Datenbank erreichbar"

expect_eq "$(status_of "$base/api/me")" "401" "API verlangt ein Zugriffstoken"
expect_eq "$(jq -r .status "$body_file")" "401" "Fehler kommt als Problem-Beschreibung"

expect_eq "$(status_of -H "Authorization: Bearer $token" "$base/api/me")" "401" \
  "API lehnt Tokens aus einem anderen Realm ab"

# Für die Anmeldung mit einem echten Token legt der Test einen Client und einen Benutzer nur in dieser
# Wegwerf-Instanz an. Der Client erlaubt die Passwort-Übergabe, die crm-web bewusst nicht erlaubt.
admin_write() {
  crm_curl -X "$1" -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
    "$base/auth/admin/realms/kanalcrm$2" --data "$3" >/dev/null
}
admin_write POST /clients "$(jq -n '{
  clientId: "ci-test", publicClient: true, standardFlowEnabled: false, directAccessGrantsEnabled: true,
  protocolMappers: [{name: "crm-api-audience", protocol: "openid-connect", protocolMapper: "oidc-audience-mapper",
    config: {"included.custom.audience": "crm-api", "access.token.claim": "true"}}]}')"

test_password="$(openssl rand -hex 16)"
admin_write POST /users "$(jq -n --arg pw "$test_password" '{
  username: "ci-techniker", enabled: true, firstName: "CI", lastName: "Techniker",
  email: "ci-techniker@example.test", emailVerified: true,
  credentials: [{type: "password", value: $pw, temporary: false}]}')"
user_id="$(admin "/users?username=ci-techniker&exact=true" | jq -r '.[0].id')"
# Ohne eingerichtete Zwei-Faktor-App wäre keine Anmeldung möglich; nur für diesen Testbenutzer abgeschaltet.
admin_write PUT "/users/$user_id" '{"requiredActions": []}'

user_token="$(crm_curl -X POST "$base/auth/realms/kanalcrm/protocol/openid-connect/token" \
  --data-urlencode grant_type=password \
  --data-urlencode client_id=ci-test \
  --data-urlencode username=ci-techniker \
  --data-urlencode "password=$test_password" | jq -r .access_token)"
[[ -n "$user_token" && "$user_token" != "null" ]] || fail "Anmeldung des Testbenutzers bei Keycloak"

expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/me")" "200" \
  "API akzeptiert ein echtes Keycloak-Token"
expect_eq "$(jq -r '"\(.username) \(.subject)"' "$body_file")" "ci-techniker $user_id" \
  "API erkennt den angemeldeten Benutzer"
expect_eq "$(jq -c .roles "$body_file")" "[]" "Neuer Benutzer hat im CRM noch keine Rolle"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/users")" "403" \
  "Ohne Rolle Admin keine Benutzerliste"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/customers")" "403" \
  "Ohne passende Rolle keine Kundenliste"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/properties")" "403" \
  "Ohne passende Rolle keine Objektliste"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/legal-entities")" "403" \
  "Ohne passende Rolle keine Rechtsträger"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/price-lists")" "403" \
  "Ohne passende Rolle keine Preislisten"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/jobs")" "403" \
  "Ohne passende Rolle keine Aufträge"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/technicians")" "403" \
  "Ohne passende Rolle keine Technikerliste"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/teams")" "403" \
  "Ohne passende Rolle keine Teams"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" \
  "$base/api/visits?from=2026-12-14T00:00:00Z&to=2026-12-15T00:00:00Z")" "403" \
  "Ohne passende Rolle kein Dispositionsplan"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" \
  "$base/api/my-visits?from=2026-12-14T00:00:00Z&to=2026-12-15T00:00:00Z")" "403" \
  "Ohne Rolle Techniker keine eigenen Einsätze"
expect_eq "$(status_of -X POST -H "Authorization: Bearer $user_token" -H 'Content-Type: application/json' \
  -d '{"step":"en_route","at":"2026-12-14T07:00:00Z"}' \
  "$base/api/visits/00000000-0000-4000-8000-000000000000/progress")" "403" \
  "Ohne Rolle Techniker keine Statusmeldung"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" \
  "$base/api/visits/00000000-0000-4000-8000-000000000000/billing")" "403" \
  "Ohne passende Rolle keine Abrechnung"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/invoices")" "403" \
  "Ohne passende Rolle keine Rechnungen"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" \
  "$base/api/invoices/00000000-0000-4000-8000-000000000000/payments")" "403" \
  "Ohne passende Rolle keine Zahlungen"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/dunning/due")" "403" \
  "Ohne passende Rolle keine Mahnungen"
expect_eq "$(status_of -X PUT -H "Authorization: Bearer $user_token" -H 'Content-Type: application/json' \
  --data '{"reason":"Test","until":"2027-01-01"}' \
  "$base/api/invoices/00000000-0000-4000-8000-000000000000/dunning-hold")" "403" \
  "Ohne Rolle Buchhaltung keine Mahnsperre"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/dunning-settings")" "403" \
  "Ohne Rolle Admin keine Einstellungen des Mahnwesens"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/accounting-exports")" "403" \
  "Ohne passende Rolle kein Export an den Steuerberater"
expect_eq "$(status_of -X POST -H "Authorization: Bearer $user_token" -H 'Content-Type: application/json' \
  --data '{"month":"2026-12"}' "$base/api/accounting-exports")" "403" \
  "Ohne Rolle Buchhaltung kein neuer Export"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/export-settings")" "403" \
  "Ohne Rolle Admin keine Konten für den Export"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/small-business-limits")" "403" \
  "Ohne passende Rolle kein Jahresumsatz"
expect_eq "$(status_of -X PUT -H "Authorization: Bearer $user_token" -H 'Content-Type: application/json' \
  --data '{"amountCents":1}' \
  "$base/api/legal-entities/00000000-0000-4000-8000-000000000000/external-revenues/2026")" "403" \
  "Ohne Rolle Admin kein Umsatz außerhalb des CRM"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/collective-invoices/pending?month=2026-12")" "403" \
  "Ohne passende Rolle keine Sammelrechnungen"
expect_eq "$(status_of -X POST -H "Authorization: Bearer $user_token" -H 'Content-Type: application/json' \
  --data '{}' "$base/api/collective-invoices")" "403" \
  "Ohne Rolle Buchhaltung keine neue Sammelrechnung"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/insurers")" "403" \
  "Ohne passende Rolle keine Versicherer"
expect_eq "$(status_of -X PUT -H "Authorization: Bearer $user_token" -H 'Content-Type: application/json' \
  --data '{}' "$base/api/jobs/00000000-0000-4000-8000-000000000000/insurance-claim")" "403" \
  "Ohne passende Rolle kein Versicherungsfall"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/review-rules")" "403" \
  "Ohne passende Rolle keine Prüfregeln"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/report-catalog")" "403" \
  "Ohne passende Rolle keine Berichtsvorlagen"

expect_eq "$(psql_admin -d crm -c "SELECT count(*) FROM kysely_migration WHERE name = '0001_audit_log'")" "1" \
  "API hat beim Start die Datenbank migriert"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/mails")" "403" \
  "Ohne passende Rolle keine E-Mails"
expect_eq "$(status_of -H "Authorization: Bearer $user_token" "$base/api/mail-templates")" "403" \
  "Ohne Rolle Admin keine E-Mail-Vorlagen"

# --- Anmeldung der Techniker-App (Client crm-app) ------------------------------
# Anmeldung wie in der App: Authorization Code mit PKCE. Den Rücksprung in die App fängt der Test ab.
oidc="$base/auth/realms/kanalcrm/protocol/openid-connect"
cookie_jar="$(mktemp)"
trap 'rm -f "$root_cert" "$body_file" "$cookie_jar"' EXIT
verifier="$(openssl rand -hex 32)"
challenge="$(printf '%s' "$verifier" | openssl dgst -sha256 -binary | openssl base64 -A | tr '+/' '-_' | tr -d '=')"
state="$(openssl rand -hex 8)"
login_page="$(crm_curl -c "$cookie_jar" -b "$cookie_jar" -G "$oidc/auth" \
  --data-urlencode client_id=crm-app --data-urlencode response_type=code \
  --data-urlencode "redirect_uri=$app_redirect" --data-urlencode "scope=openid offline_access" \
  --data-urlencode "state=$state" --data-urlencode "code_challenge=$challenge" \
  --data-urlencode code_challenge_method=S256)"
form_action="$(grep -o 'action="[^"]*login-actions/authenticate[^"]*"' <<<"$login_page" | head -1 |
  sed -e 's/^action="//' -e 's/"$//' -e 's/&amp;/\&/g')"
[[ -n "$form_action" ]] || fail "Anmeldeseite für crm-app ohne Formular"
callback="$(crm_curl -c "$cookie_jar" -b "$cookie_jar" -o /dev/null -D - "$form_action" \
  --data-urlencode username=ci-techniker --data-urlencode "password=$test_password" |
  grep -i '^location:' | cut -d' ' -f2- | tr -d '\r')"
[[ "$callback" == "$app_redirect?"* && "$callback" == *"state=$state"* ]] ||
  fail "Anmeldung springt nicht mit state in die App zurück: '$callback'"
code="$(sed -n 's/.*[?&]code=\([^&]*\).*/\1/p' <<<"$callback")"
[[ -n "$code" ]] || fail "Rücksprung in die App ohne Code"
ok "Anmeldung im Anmeldefenster springt mit Code in die App zurück"

jwt_claims() {
  local part
  part="$(cut -d. -f2 <<<"$1" | tr '_-' '/+')"
  while ((${#part} % 4)); do part+="="; done
  base64 -d <<<"$part"
}
expect_eq "$(status_of -X POST "$oidc/token" --data-urlencode grant_type=authorization_code \
  --data-urlencode client_id=crm-app --data-urlencode "code=$code" \
  --data-urlencode "redirect_uri=$app_redirect" --data-urlencode "code_verifier=falsch-$verifier")" "400" \
  "Ohne den richtigen PKCE-Prüfwert gibt es keine Tokens"
# Ein abgewiesener Versuch macht den Code ungültig; für den echten Tausch braucht es eine neue Anmeldung.
login_page="$(crm_curl -c "$cookie_jar" -b "$cookie_jar" -G "$oidc/auth" \
  --data-urlencode client_id=crm-app --data-urlencode response_type=code \
  --data-urlencode "redirect_uri=$app_redirect" --data-urlencode "scope=openid offline_access" \
  --data-urlencode "state=$state" --data-urlencode "code_challenge=$challenge" \
  --data-urlencode code_challenge_method=S256 -o /dev/null -D - | grep -i '^location:' | cut -d' ' -f2- | tr -d '\r')"
code="$(sed -n 's/.*[?&]code=\([^&]*\).*/\1/p' <<<"$login_page")"
[[ -n "$code" ]] || fail "Zweite Anmeldung in derselben Sitzung ohne Code: '$login_page'"
app_tokens="$(crm_curl -X POST "$oidc/token" --data-urlencode grant_type=authorization_code \
  --data-urlencode client_id=crm-app --data-urlencode "code=$code" \
  --data-urlencode "redirect_uri=$app_redirect" --data-urlencode "code_verifier=$verifier")"
app_access="$(jq -r .access_token <<<"$app_tokens")"
app_refresh="$(jq -r .refresh_token <<<"$app_tokens")"
expect_eq "$(jwt_claims "$app_refresh" | jq -r .typ)" "Offline" "Die App bekommt eine dauerhafte Anmeldung (Offline-Token)"
expect_eq "$(jwt_claims "$app_access" | jq -r .azp)" "crm-app" "Zugriffstoken stammt von crm-app"
expect_eq "$(status_of -H "Authorization: Bearer $app_access" "$base/api/me")" "200" \
  "API akzeptiert das Zugriffstoken der App"
expect_eq "$(jq -r .username "$body_file")" "ci-techniker" "API erkennt den Benutzer der App"

renewed="$(crm_curl -X POST "$oidc/token" --data-urlencode grant_type=refresh_token \
  --data-urlencode client_id=crm-app --data-urlencode "refresh_token=$app_refresh" | jq -r .access_token)"
[[ -n "$renewed" && "$renewed" != "null" ]] || fail "Die App kann ihr Zugriffstoken nicht erneuern"
ok "Die App erneuert ihr Zugriffstoken mit dem Offline-Token"

expect_eq "$(status_of -X POST "$oidc/logout" --data-urlencode client_id=crm-app \
  --data-urlencode "refresh_token=$app_refresh")" "204" "Abmelden in der App beendet die Anmeldung im Login-Dienst"
expect_eq "$(status_of -X POST "$oidc/token" --data-urlencode grant_type=refresh_token \
  --data-urlencode client_id=crm-app --data-urlencode "refresh_token=$app_refresh")" "400" \
  "Nach dem Abmelden gilt das Offline-Token nicht mehr"

# --- Worker für den Mailversand ------------------------------------------------
expect_eq "$(docker compose ps --format '{{.Health}}' worker)" "healthy" "Worker läuft und meldet sich gesund"
if docker compose exec -T api printenv MAIL_CLIENT_SECRET >/dev/null 2>&1; then
  fail "API kennt den Clientschlüssel für Microsoft 365"
fi
ok "Zugangsdaten für Microsoft 365 hat nur der Worker"
expect_eq "$(docker compose exec -T worker printenv MAIL_SENDER)" "$MAIL_SENDER" \
  "Worker sendet aus dem Postfach laut .env"

# --- Dateispeicher für Fotos -------------------------------------------------------
if ! docker compose exec -T api sh -c 'probe=/data/media/.probe && touch "$probe" && rm "$probe"'; then
  fail "API kann im Volume media keine Fotos ablegen"
fi
ok "API legt Fotos im eigenen Volume media ab"
if ! docker compose exec -T worker test -r /data/media; then
  fail "Worker kann die Fotos für Schadensberichte nicht lesen"
fi
if docker compose exec -T worker sh -c 'touch /data/media/.probe' 2>/dev/null; then
  fail "Worker kann im Volume media schreiben"
fi
ok "Worker liest die Fotos nur, für die Schadensberichte"

# --- Routendienst (ADR 0021) ---------------------------------------------------
expect_eq "$(docker compose ps --format '{{.Health}}' routing)" "healthy" "Routendienst läuft und meldet sich gesund"
# Stephansplatz bis Moosbrunn, Koordinaten wie aus dem Adressregister; im Test nur ein Kartenausschnitt.
distance="$(docker compose exec -T api node -e "
  fetch(process.env.ROUTING_URL + '/route/v1/driving/16.373118,48.2084931;16.4597,48.0167?overview=false')
    .then((r) => r.json())
    .then((j) => console.log(Math.round(j.routes[0].distance / 1000)), () => console.log('keine'))")"
if ! [[ "$distance" =~ ^[0-9]+$ ]] || ((distance < 20 || distance > 40)); then
  fail "Strecke Stephansplatz bis Moosbrunn: erwartet 20 bis 40 km, bekommen '$distance'"
fi
ok "API erreicht den Routendienst: Stephansplatz bis Moosbrunn $distance km"

# --- Weboberfläche unter / -----------------------------------------------------
headers_file="$(mktemp)"
trap 'rm -f "$root_cert" "$body_file" "$cookie_jar" "$headers_file"' EXIT
header_of() { grep -i "^$1:" "$headers_file" | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }

index="$(crm_curl -D "$headers_file" "$base/")"
grep -q '<html lang="de-AT">' <<<"$index" || fail "Unter / antwortet nicht die Weboberfläche"
grep -q 'wird gerade aufgebaut' <<<"$index" && fail "Platzhalter ist noch da"
ok "Weboberfläche ersetzt den Platzhalter, Sprache de-AT"

csp="$(header_of content-security-policy)"
for directive in "default-src 'self'" "script-src 'self'" "connect-src 'self'" "frame-ancestors 'none'"; do
  [[ "$csp" == *"$directive"* ]] || fail "Content-Security-Policy ohne $directive: '$csp'"
done
ok "Content-Security-Policy erlaubt nur eigene Quellen"
expect_eq "$(header_of cache-control)" "no-cache" "index.html kommt nie aus dem Cache"

expect_eq "$(crm_curl "$base/kunden/4711?ansicht=liste")" "$index" "Unterseiten liefern die App aus"

asset="$(grep -o '/assets/[^"]*\.js' <<<"$index" | head -1)"
[[ -n "$asset" ]] || fail "index.html verweist auf kein Skript"
crm_curl -D "$headers_file" -o /dev/null "$base$asset"
expect_eq "$(header_of cache-control)" "public, max-age=31536000, immutable" \
  "Dateien mit Inhalts-Hash bleiben im Cache"
expect_eq "$(status_of "$base/assets/gibt-es-nicht.js")" "404" "Fehlende Dateien sind ein 404, nicht die App"

# --- Medienserver für den Funk hinter /funk ---------------------------------------
for _ in $(seq 1 30); do
  [[ "$(crm_curl "$base/funk/" 2>/dev/null)" == "OK" ]] && break
  sleep 1
done
expect_eq "$(crm_curl "$base/funk/")" "OK" "Medienserver für den Funk antwortet hinter /funk"

echo "Alle Prüfungen bestanden."
