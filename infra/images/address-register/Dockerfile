# Adressregister des BEV („Adresse Relationale Tabellen – Stichtagsdaten“, CC BY 4.0) für die
# Koordinaten der Objekte (ADR 0020). Die CI lädt die Daten beim Bauen vom BEV; zur Laufzeit geht
# keine Verbindung nach außen. Neuer Stichtag (1. April und 1. Oktober, etwa zwei Wochen später
# veröffentlicht): RELEASE ändern.

FROM alpine:3.22 AS download
ARG RELEASE=20261001
RUN apk add --no-cache curl unzip
WORKDIR /tmp/bev
# Der aktuelle Stichtag liegt ohne Datum im Namen im Hauptverzeichnis; sobald ein neuer erscheint,
# wandert er mit Datum ins Archiv. Deshalb zuerst das Archiv, sonst die aktuelle Datei.
RUN base="https://data.bev.gv.at/download/Adressregister" \
 && { curl -fsSL --retry 3 -o bev.zip \
        "$base/Archiv_Adressregister/Adresse_Relationale_Tabellen_Stichtagsdaten_${RELEASE}.zip" \
      || curl -fsSL --retry 3 -o bev.zip "$base/Adresse_Relationale_Tabellen_Stichtagsdaten.zip"; } \
 && unzip -l bev.zip \
 && unzip -j -o bev.zip '*ADRESSE.csv' '*STRASSE.csv' \
 && mkdir -p "/release/$RELEASE" \
 && gzip -9 -n -c ADRESSE.csv > "/release/$RELEASE/ADRESSE.csv.gz" \
 && gzip -9 -n -c STRASSE.csv > "/release/$RELEASE/STRASSE.csv.gz" \
 && head -n 1 ADRESSE.csv && wc -l ADRESSE.csv STRASSE.csv

FROM alpine:3.22
LABEL org.opencontainers.image.source="https://github.com/pmaxai/kanalcrm" \
      org.opencontainers.image.description="Adressregister des BEV für das KanalMax CRM (© Österreichisches Adressregister, CC BY 4.0)"
COPY --from=download /release /release
COPY publish.sh /usr/local/bin/publish.sh
CMD ["/usr/local/bin/publish.sh"]
