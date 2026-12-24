export const CITY_CENTERS: Record<string, { lat: number; lng: number; label: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, label: 'MG Road, Bengaluru' },
  Mumbai: { lat: 19.076, lng: 72.8777, label: 'Bandra-Kurla, Mumbai' },
  Delhi: { lat: 28.6139, lng: 77.209, label: 'Connaught Place, Delhi' },
  Hyderabad: { lat: 17.385, lng: 78.4867, label: 'Banjara Hills, Hyderabad' },
  Pune: { lat: 18.5204, lng: 73.8567, label: 'Shivajinagar, Pune' },
  Chennai: { lat: 13.0827, lng: 80.2707, label: 'T Nagar, Chennai' },
};

const EARTH_RADIUS_KM = 6371;
const ROAD_MULTIPLIER = 1.3;
const DELIVERY_SPEED_KMH = 20;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function computeTravelMinutes(
  userLat: number,
  userLng: number,
  restaurantLat: number,
  restaurantLng: number,
): number {
  const straightKm = haversineKm(userLat, userLng, restaurantLat, restaurantLng);
  const roadKm = straightKm * ROAD_MULTIPLIER;
  return Math.max(1, Math.round((roadKm / DELIVERY_SPEED_KMH) * 60));
}

export function computeEtaMinutes(
  prepMinutes: number,
  userLat: number,
  userLng: number,
  restaurantLat: number,
  restaurantLng: number,
): number {
  return prepMinutes + computeTravelMinutes(userLat, userLng, restaurantLat, restaurantLng);
}
