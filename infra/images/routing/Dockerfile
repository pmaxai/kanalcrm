# Routendienst (OSRM) mit OpenStreetMap-Daten für Österreich (ODbL, © OpenStreetMap-Mitwirkende)
# für die Kilometer zum Objekt (ADR 0021). Die CI lädt den Kartenstand beim Bauen von Geofabrik und
# rechnet das Straßennetz für Autos vor; zur Laufzeit geht keine Verbindung nach außen.
# Neuer Kartenstand: EXTRACT ändern (JJMMTT). Geofabrik hält den Stand vom Monatsersten einige
# Monate und den vom 1. Jänner jahrelang vor.

# Neueste Version mit veröffentlichtem Image; für die Monatsversionen 26.x fand die CI keines.
ARG OSRM_IMAGE=ghcr.io/project-osrm/osrm-backend:v6.0.0

FROM debian:trixie-slim AS download
ARG EXTRACT=261201
# Nur für den Stack-Test: Ausschnitt „West,Süd,Ost,Nord“, damit das Vorrechnen Sekunden dauert.
ARG BBOX=
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl osmium-tool \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /tmp/osm
# Die CI legt die Karte aus ihrem Cache nach map/, weil Geofabrik langsam liefert und die CI zeitweise
# abweist; sie hat die Prüfsumme schon beim Speichern im Cache geprüft. Sonst ist map/ leer.
COPY map/ cache/
# Gibt es den Stand nicht mehr, nimmt das Image den aktuellen; die Prüfsumme gilt für beide.
# Geofabrik lehnt Verbindungen zeitweise ab: deshalb auch dann wiederholen (--retry-connrefused).
RUN base="https://download.geofabrik.de/europe" \
 && name="austria-$EXTRACT.osm.pbf" \
 && if [ -f "cache/$name" ]; then \
      echo "Karte $name aus dem Cache der CI, Prüfsumme dort geprüft" && mv "cache/$name" austria.osm.pbf; \
    else \
      if ! curl -fsSL --retry 5 --retry-connrefused --retry-delay 15 -o austria.osm.pbf "$base/$name"; then \
        name="austria-latest.osm.pbf" \
        && echo "Stand $EXTRACT fehlt bei Geofabrik, nehme $name" \
        && curl -fsSL --retry 5 --retry-connrefused --retry-delay 15 -o austria.osm.pbf "$base/$name"; \
      fi \
      && curl -fsSL --retry 5 --retry-connrefused --retry-delay 15 "$base/$name.md5" \
         | sed 's/ .*/  austria.osm.pbf/' > austria.osm.pbf.md5 \
      && md5sum -c austria.osm.pbf.md5; \
    fi \
 && rm -rf cache \
 && mkdir /map \
 && if [ -n "$BBOX" ]; then \
      osmium extract --bbox "$BBOX" --strategy complete_ways -o /map/austria.osm.pbf austria.osm.pbf; \
    else \
      mv austria.osm.pbf /map/austria.osm.pbf; \
    fi \
 && osmium fileinfo /map/austria.osm.pbf | head -n 20

FROM ${OSRM_IMAGE} AS prepare
COPY --from=download /map/austria.osm.pbf /map/austria.osm.pbf
RUN osrm-extract -p /opt/car.lua /map/austria.osm.pbf \
 && osrm-partition /map/austria.osrm \
 && osrm-customize /map/austria.osrm \
 && rm /map/austria.osm.pbf \
 && chmod -R a+rX /map \
 && ls -l /map

FROM ${OSRM_IMAGE}
LABEL org.opencontainers.image.source="https://github.com/pmaxai/kanalcrm" \
      org.opencontainers.image.description="Routendienst für das KanalMax CRM (OSRM, © OpenStreetMap-Mitwirkende, ODbL)"
COPY --from=prepare /map /map
USER 65534
EXPOSE 5000
# --mmap: Die Karte bleibt in den Dateien, statt sie ganz in den Arbeitsspeicher zu laden.
CMD ["osrm-routed", "--algorithm", "mld", "--mmap", "on", "/map/austria.osrm"]
