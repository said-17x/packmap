// What the team knows: people and markers. Every phone holds a full copy, and copies are merged item by item.
// The newest version of an item wins, so it does not matter who tells whom, in which order, or how late.
export const MARKERS = { meet: 'Meet here', water: 'Water', danger: 'Danger', vehicle: 'Vehicle', camp: 'Camp', note: 'Note' };
const LIMIT = 400;

const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max) : '');
const number = (v, low, high) => typeof v === 'number' && Number.isFinite(v) && v >= low && v <= high;

/** Checks an item that came from another phone. Returns a clean copy, or null. */
export function clean(item, now = Date.now()) {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^[\w-]{6,40}$/.test(item.id)) return null;
  if (!number(item.v, 1, now + 7 * 86400000)) return null; // a clock may be wrong, but not by more than a week
  const base = { id: item.id, v: Math.floor(item.v) };
  if (item.gone === true) return { ...base, gone: true };
  if (!number(item.lat, -90, 90) || !number(item.lon, -180, 180)) return null;
  const at = { ...base, lat: item.lat, lon: item.lon, name: text(item.name, 40) };
  if (item.kind === 'person') return { ...at, kind: 'person', name: at.name || 'No name', acc: number(item.acc, 0, 1e5) ? Math.round(item.acc) : 0, ...(item.help === true && { help: true }) };
  if (item.kind === 'marker' && Object.hasOwn(MARKERS, item.type)) return { ...at, kind: 'marker', type: item.type, by: text(item.by, 40) };
  return null;
}

export class Team {
  constructor(items = []) {
    this.items = new Map();
    this.merge(items);
  }
  /** Takes in items from another phone. Returns the ones that were news. */
  merge(items) {
    if (!Array.isArray(items)) return [];
    const news = [];
    for (const raw of items.slice(0, LIMIT)) {
      const item = clean(raw), old = item && this.items.get(item.id);
      if (!item || (old && old.v >= item.v) || (!old && this.items.size >= LIMIT)) continue;
      this.items.set(item.id, item);
      news.push(item);
    }
    return news;
  }
  /** Changes something on this phone. Always counts as newer than what was there. */
  set(item) {
    const v = Math.max(Date.now(), (this.items.get(item.id)?.v ?? 0) + 1);
    return this.merge([{ ...item, v }]);
  }
  all = () => [...this.items.values()];
  people = () => this.all().filter((i) => i.kind === 'person' && !i.gone);
  markers = () => this.all().filter((i) => i.kind === 'marker' && !i.gone);
}

export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36).padStart(2, '0')).join('');

/* ---------- as a QR code ---------- */

export async function squeeze(bytes, Kind, limit = Infinity) {
  const stream = new Blob([bytes]).stream().pipeThrough(new Kind('deflate-raw')), parts = [];
  let size = 0;
  for (const reader = stream.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { reader.cancel(); throw new RangeError('Too big'); }
    parts.push(value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
export async function toCode(prefix, value) {
  const bytes = await squeeze(new TextEncoder().encode(JSON.stringify(value)), CompressionStream);
  return prefix + btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export async function fromCode(code) {
  const [, prefix, body] = /^(PM1[OAS]:)([\w-]+)$/.exec(code.trim()) ?? [];
  if (!prefix) return null;
  try {
    const bytes = await squeeze(Uint8Array.from(atob(body.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0)), DecompressionStream, 2e6);
    return { prefix, value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return null;
  }
}
/** The most useful items that fit in one QR code: people first, then the newest markers. */
export async function shareCode(team, most = 1200) {
  const items = [...team.people().sort((a, b) => b.v - a.v), ...team.all().filter((i) => i.kind !== 'person').sort((a, b) => b.v - a.v)]
    .map((i) => (i.gone ? i : { ...i, lat: Number(i.lat.toFixed(5)), lon: Number(i.lon.toFixed(5)) }));
  for (let n = items.length; n > 0; n = Math.floor(n * 0.8)) {
    const code = await toCode('PM1S:', items.slice(0, n));
    if (code.length <= most) return { code, sent: n, of: items.length };
  }
  return null;
}
