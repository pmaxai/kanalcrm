import type { components } from '@kanalcrm/contracts';

type AddressLocation = components['schemas']['AddressLocation'];

const degrees = new Intl.NumberFormat('de-AT', {
  minimumFractionDigits: 5,
  maximumFractionDigits: 5,
});

/** Lage aus dem Adressregister des BEV, mit der Quellenangabe, die das BEV verlangt. */
export function LocationText({ location }: { location: AddressLocation }) {
  if (location.status === 'pending') {
    return <>Wird gesucht, sobald das Adressregister geladen ist.</>;
  }
  const text =
    location.status === 'found' &&
    location.latitude !== undefined &&
    location.longitude !== undefined
      ? `${degrees.format(location.latitude)}° N, ${degrees.format(location.longitude)}° O`
      : 'Im Adressregister nicht gefunden. Bitte Straße, Hausnummer und Postleitzahl prüfen.';
  return (
    <>
      {text}
      <br />
      <small>{location.source}</small>
    </>
  );
}
