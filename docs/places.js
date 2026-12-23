// Distances, directions and grid references.
const RAD = Math.PI / 180, R = 6371008.8;

export function distance(a, b) {
  const dLat = (b.lat - a.lat) * RAD, dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function direction(a, b) {
  const dLon = (b.lon - a.lon) * RAD, y = Math.sin(dLon) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}
export const compass = (degrees) => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(degrees / 45) % 8];
export const metres = (m) => (m < 995 ? `${Math.round(m / 5) * 5} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`);

function utm(lat, lon, zone) {
  const f = 1 / 298.257223563, n = f / (2 - f), a = (6378.137 / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
  const alpha = [n / 2 - (2 / 3) * n ** 2 + (5 / 16) * n ** 3, (13 / 48) * n ** 2 - (3 / 5) * n ** 3, (61 / 240) * n ** 3];
  const phi = lat * RAD, lam = (lon - (zone * 6 - 183)) * RAD, k = (2 * Math.sqrt(n)) / (1 + n);
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - k * Math.atanh(k * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(lam)), eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let e = eta, north = xi;
  alpha.forEach((v, i) => { const j = 2 * (i + 1); e += v * Math.cos(j * xi) * Math.sinh(j * eta); north += v * Math.sin(j * xi) * Math.cosh(j * eta); });
  return [500000 + 0.9996 * a * e * 1000, (lat < 0 ? 1e7 : 0) + 0.9996 * a * north * 1000];
}

/** Military grid reference (MGRS), to the nearest 10 m. Easy to read out over a radio, and the same on every map. */
export function grid(lat, lon) {
  if (lat < -80 || lat > 84) return null; // the poles use another system
  let zone = Math.min(60, Math.floor((lon + 180) / 6) + 1);
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zone = 32; // Norway and Svalbard are special
  if (lat >= 72 && lon >= 0 && lon < 42) zone = lon < 9 ? 31 : lon < 21 ? 33 : lon < 33 ? 35 : 37;
  const [e, n] = utm(lat, lon, zone), band = 'CDEFGHJKLMNPQRSTUVWX'[Math.min(19, Math.floor((lat + 80) / 8))];
  const column = ['ABCDEFGH', 'JKLMNPQR', 'STUVWXYZ'][(zone - 1) % 3][Math.floor(e / 1e5) - 1];
  const row = 'ABCDEFGHJKLMNPQRSTUV'[(Math.floor(n / 1e5) + (zone % 2 ? 0 : 5)) % 20];
  const digits = (v) => String(Math.floor((v % 1e5) / 10)).padStart(4, '0');
  return `${zone}${band} ${column}${row} ${digits(e)} ${digits(n)}`;
}
