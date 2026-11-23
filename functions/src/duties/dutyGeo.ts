/**
 * A duty carries its facility's map position and geohash, so nearby premium
 * doctors can be found without reading the private facility document.
 */

import type { DocumentData } from 'firebase-admin/firestore';
import { geohashForLocation } from 'geofire-common';

export interface GeoPosition { latitude: number; longitude: number }

/** Saved when a city is unknown (the app's fallback centre of India): not a real place. */
const PLACEHOLDER: GeoPosition = { latitude: 20.5937, longitude: 78.9629 };

export const geoOf = (value: unknown): GeoPosition | null => {
  const geo = value as Partial<GeoPosition> | null | undefined;
  if (typeof geo?.latitude !== 'number' || typeof geo?.longitude !== 'number') return null;
  if (geo.latitude === PLACEHOLDER.latitude && geo.longitude === PLACEHOLDER.longitude) return null;
  return { latitude: geo.latitude, longitude: geo.longitude };
};

/** The `geo` and `geohash` fields of a duty, from its facility. Both null when the facility has no map position. */
export const dutyGeoFields = (facility: DocumentData | undefined): { geo: GeoPosition | null; geohash: string | null } => {
  const geo = geoOf(facility?.geo);
  return { geo, geohash: geo ? geohashForLocation([geo.latitude, geo.longitude]) : null };
};
