export interface LatLng {
  lat: number;
  lng: number;
}

// Nostaldern Studio base coordinates (Chau Thanh, An Giang)
export const STUDIO_COORDS: LatLng = {
  lat: 10.4641092419237,
  lng: 105.32646071529051,
};

export type DistanceTier = 'none' | 'mid' | 'far';

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

/**
 * Extracts `{ lat, lng }` from raw coordinate strings (e.g. `10.464109, 105.326460`)
 * or full Google Maps URLs (`@lat,lng`, `?q=lat,lng`, `?query=lat,lng`, `!3dlat!4dlng`, `ll=lat,lng`).
 */
export function parseCoordsFromInput(rawInput: string | undefined | null): LatLng | null {
  const input = (rawInput || '').trim();
  if (!input) return null;

  // 1. Google Maps data-param format: !3d10.4641!4d105.3264 (most accurate pin location)
  const bangMatch = input.match(/!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/);
  if (bangMatch) {
    const lat = Number(bangMatch[1]);
    const lng = Number(bangMatch[2]);
    if (isValidLatLng(lat, lng)) return { lat, lng };
  }

  // 2. Google Maps viewport/query format: @10.4641,105.3264 or ?q=10.4641,105.3264
  const urlCoordMatch = input.match(
    /(?:@|[?&](?:q|query|ll|destination)=)(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)/i,
  );
  if (urlCoordMatch) {
    const lat = Number(urlCoordMatch[1]);
    const lng = Number(urlCoordMatch[2]);
    if (isValidLatLng(lat, lng)) return { lat, lng };
  }

  // 3. Plain coordinates anywhere in text: `10.4641092419237, 105.32646071529051`
  const plainMatch = input.match(
    /(?:^|[^\d.-])(-?\d{1,2}\.\d{3,})\s*[,;\s]\s*(-?\d{1,3}\.\d{3,})(?:[^\d.-]|$)/,
  );
  if (plainMatch) {
    const lat = Number(plainMatch[1]);
    const lng = Number(plainMatch[2]);
    if (isValidLatLng(lat, lng)) return { lat, lng };
  }

  return null;
}

export function isShortGoogleMapsUrl(rawInput: string | undefined | null): boolean {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === 'https:' &&
      (host === 'maps.app.goo.gl' || host === 'goo.gl')
    );
  } catch {
    return false;
  }
}

/**
 * Estimates road travel distance in km using Haversine * 1.25 road-winding factor.
 */
export function estimateRoadDistanceKm(
  target: LatLng,
  origin: LatLng = STUDIO_COORDS,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius in km
  const dLat = toRad(target.lat - origin.lat);
  const dLng = toRad(target.lng - origin.lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(origin.lat)) *
      Math.cos(toRad(target.lat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const straightKm = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const roadKm = straightKm * 1.25;
  return Math.round(roadKm * 10) / 10;
}

export function classifyDistanceTier(distanceKm: number): DistanceTier {
  if (!Number.isFinite(distanceKm) || distanceKm < 7) return 'none';
  if (distanceKm <= 12) return 'mid';
  return 'far';
}

export function formatCoordsLabel(coords: LatLng): string {
  return `${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}`;
}

export function buildGoogleMapsPickerUrl(center: LatLng = STUDIO_COORDS): string {
  return `https://www.google.com/maps/@${center.lat},${center.lng},15z`;
}

export function buildGoogleMapsDirectionsUrl(
  destination: LatLng,
  origin: LatLng = STUDIO_COORDS,
): string {
  const params = new URLSearchParams({
    api: '1',
    origin: `${origin.lat},${origin.lng}`,
    destination: `${destination.lat},${destination.lng}`,
    travelmode: 'two-wheeler',
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}
