import proj4 from 'proj4';

/**
 * Austrian national coordinates of the BEV address register (MGI / Austria GK West, Central and
 * East) to WGS84. Datum shift with the 7-parameter Helmert transformation that PROJ also uses for
 * these EPSG codes; good to about a metre, enough to route to the address.
 */
const CENTRAL_MERIDIANS: Record<number, string> = {
  31254: '10.33333333333333',
  31255: '13.33333333333333',
  31256: '16.33333333333333',
};

const converters = new Map(
  Object.entries(CENTRAL_MERIDIANS).map(([epsg, meridian]) => [
    Number(epsg),
    proj4(
      `+proj=tmerc +lat_0=0 +lon_0=${meridian} +k=1 +x_0=0 +y_0=-5000000 +ellps=bessel ` +
        '+towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs',
      'WGS84',
    ),
  ]),
);

/** WGS84 for an easting (RW) and northing (HW) of the register; undefined for unknown EPSG codes. */
export function mgiToWgs84(
  epsg: number,
  easting: number,
  northing: number,
): { latitude: number; longitude: number } | undefined {
  const converter = converters.get(epsg);
  if (!converter) return undefined;
  const [longitude, latitude] = converter.forward([easting, northing]);
  if (longitude === undefined || latitude === undefined) return undefined;
  return { latitude, longitude };
}
