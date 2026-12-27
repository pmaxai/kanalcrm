# Optimiertes Keycloak-Image für das KanalMax CRM (ADR 0011).
# Build-Optionen werden hier festgelegt, damit der Start mit --optimized schnell geht.

FROM quay.io/keycloak/keycloak:26.8.4-2 AS builder

ENV KC_DB=postgres \
    KC_HEALTH_ENABLED=true \
    KC_HTTP_RELATIVE_PATH=/auth

RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:26.8.4-2

LABEL org.opencontainers.image.source="https://github.com/pmaxai/kanalcrm" \
      org.opencontainers.image.description="Keycloak für das KanalMax CRM"

COPY --from=builder /opt/keycloak/ /opt/keycloak/
COPY realm-kanalcrm.json /opt/keycloak/data/import/realm-kanalcrm.json

ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
