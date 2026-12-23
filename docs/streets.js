// Gets streets, water and useful places from OpenStreetMap while there is internet, and draws them later without it.
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']; // free, and sometimes busy
export const MOST_KM = 12;

// How each kind of line looks: [colour, width in metres, thinnest in pixels, smallest zoom]
const LOOK = {
  big: ['#e2a64a', 16, 2, 0], main: ['#efc987', 12, 1.6, 0], road: ['#ffffff', 8, 1.2, 13], path: ['#b9ab93', 2, 1, 14],
  rail: ['#8a8a92', 4, 1.2, 11], river: ['#8dbbd8', 10, 1.5, 0], coast: ['#6fa3c4', 3, 1.5, 0], water: ['#a9cfe6'], green: ['#d3e2c4'],
};
const KINDS = Object.keys(LOOK), PLACES = { hospital: 'Hospital', clinic: 'Clinic', pharmacy: 'Pharmacy', police: 'Police', fuel: 'Fuel', drinking_water: 'Drinking water', fire_station: 'Fire station' };

function kindOf(t) {
  if (t.highway) return /^(motorway|trunk|primary)/.test(t.highway) ? 'big' : /^(secondary|tertiary)/.test(t.highway) ? 'main' : /^(path|footway|track|steps|cycleway|bridleway|pedestrian)$/.test(t.highway) ? 'path' : 'road';
  if (t.railway) return 'rail';
  if (t.natural === 'coastline') return 'coast';
  if (t.natural === 'water' || t.waterway === 'riverbank') return 'water';
  if (t.waterway) return 'river';
  return 'green';
}

/** Joins the loose pieces of a lake or river outline into closed rings. */
export function rings(pieces) {
  const left = pieces.filter((p) => p.length > 1).map((p) => p.slice()), out = [], same = (a, b) => a[0] === b[0] && a[1] === b[1];
  while (left.length) {
    let ring = left.pop();
    for (let found = true; found && !same(ring[0], ring.at(-1));) {
      found = false;
      for (let i = 0; i < left.length; i++) {
        const end = ring.at(-1), p = left[i];
        if (same(p[0], end)) ring = ring.concat(p.slice(1));
        else if (same(p.at(-1), end)) ring = ring.concat(p.reverse().slice(1));
        else continue;
        left.splice(i, 1);
        found = true;
        break;
      }
    }
    out.push(ring);
  }
  return out;
}

/**
 * The sea, as closed shapes. OpenStreetMap only has the coastline, always drawn with land on its left and sea on its right.
 * So: cut the coastline at the edge of the box, and where it leaves, follow the edge clockwise to where it next comes in.
 */
export function sea(coast, { south, west, north, east }) {
  const left = coast.filter((p) => p.length > 1).map((p) => p.slice()), same = (a, b) => a[0] === b[0] && a[1] === b[1], whole = [];
  while (left.length) {
    let line = left.pop();
    for (let i; !same(line[0], line.at(-1)) && (i = left.findIndex((p) => same(p[0], line.at(-1)) || same(p.at(-1), line[0]))) >= 0;) {
      const [p] = left.splice(i, 1);
      line = same(p[0], line.at(-1)) ? line.concat(p.slice(1)) : p.concat(line.slice(1));
    }
    whole.push(line);
  }
  const inside = ([y, x]) => y > south && y < north && x > west && x < east, islands = [], cuts = [];
  /** The part of a step from a to b that is in the box, as two shares of the way, or null. */
  const clip = (a, b) => {
    let from = 0, to = 1;
    for (const [start, move, low, high] of [[a[0], b[0] - a[0], south, north], [a[1], b[1] - a[1], west, east]]) {
      if (!move) { if (start <= low || start >= high) return null; continue; }
      const one = (low - start) / move, two = (high - start) / move;
      from = Math.max(from, Math.min(one, two));
      to = Math.min(to, Math.max(one, two));
    }
    return from < to ? [from, to] : null;
  };
  for (let line of whole) {
    const closed = same(line[0], line.at(-1));
    if (closed && line.every(inside)) { islands.push(line); continue; }
    if (closed) { const start = line.findIndex((p) => !inside(p)); line = [...line.slice(start), ...line.slice(1, start + 1)]; } // start outside the box
    let now = null;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]], part = clip(a, b), at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (!part) { now = null; continue; }
      if (part[0] > 0 || (i === 1 && !inside(a))) now = [at(part[0])];
      if (!now) continue; // begins in the middle of the box, so the map data is incomplete here
      now.push(at(part[1]));
      if (part[1] < 1 || !inside(b)) { cuts.push(now); now = null; }
    }
  }
  const high = north - south, wide = east - west;
  const along = ([y, x]) => { // how far round the edge, clockwise from the north-west corner
    const gaps = [north - y, east - x, y - south, x - west].map(Math.abs), side = gaps.indexOf(Math.min(...gaps));
    return side + [(x - west) / wide, (north - y) / high, (east - x) / wide, (y - south) / high][side];
  };
  const corners = [[north, west], [north, east], [south, east], [south, west]], shapes = [], todo = new Set(cuts);
  while (todo.size) {
    const [first] = todo, shape = [];
    for (let cut = first; cut;) {
      todo.delete(cut);
      shape.push(...cut);
      const out = along(cut.at(-1)), ahead = (c) => (along(c[0]) - out + 4) % 4 || 4;
      const next = [first, ...todo].reduce((a, b) => (ahead(b) < ahead(a) ? b : a));
      for (let c = Math.floor(out) + 1; c < out + ahead(next); c++) shape.push(corners[c % 4]);
      cut = next === first ? null : next;
    }
    shape.push(shape[0]);
    shapes.push(shape);
  }
  if (!islands.length) return shapes;
  const turn = islands[0].reduce((sum, p, i, all) => (i ? sum + (p[1] - all[i - 1][1]) * (p[0] + all[i - 1][0]) : 0), 0);
  if (!shapes.length && turn < 0) shapes.push([...corners, corners[0]]); // only islands: everything around them is sea
  return [...shapes, ...islands];
}

export const query = ({ south, west, north, east }) => {
  const box = [south, west, north, east].map((v) => v.toFixed(5)).join(',');
  return `[out:json][timeout:120][maxsize:200000000];(way[highway](${box});way[railway=rail](${box});way[waterway~"^(river|stream|canal|riverbank)$"](${box});way[natural~"^(water|coastline|wood)$"](${box});way[landuse=forest](${box});way[leisure=park](${box});relation[natural=water](${box});node[place~"^(city|town|suburb|village|hamlet|neighbourhood|quarter)$"][name](${box});node[amenity~"^(${Object.keys(PLACES).join('|')})$"](${box}););out geom qt;`;
};

/** Turns the answer into something small: every point as whole steps of about 1 m from the point before it. */
export function pack(answer, box, name, now = Date.now()) {
  const lines = [], places = [], flat = (points) => { const out = []; let a = 0, b = 0; for (const [lat, lon] of points) { const y = Math.round(lat * 1e5), x = Math.round(lon * 1e5); out.push(y - a, x - b); a = y; b = x; } return out; };
  const points = (geometry) => geometry.filter(Boolean).map((p) => [p.lat, p.lon]);
  for (const e of answer.elements) {
    const t = e.tags ?? {}, label = String(t.name ?? '').slice(0, 60);
    if (e.type === 'node') places.push([Math.round(e.lat * 1e5), Math.round(e.lon * 1e5), label || PLACES[t.amenity] || '', t.place ? (/city|town/.test(t.place) ? 0 : 1) : 2]);
    else if (e.type === 'way' && e.geometry) lines.push([KINDS.indexOf(kindOf(t)), label, [flat(points(e.geometry))]]);
    else if (e.type === 'relation') {
      const pieces = (e.members ?? []).filter((m) => m.type === 'way' && m.geometry).map((m) => points(m.geometry));
      if (pieces.length) lines.push([KINDS.indexOf('water'), label, rings(pieces).map(flat)]);
    }
  }
  const coast = answer.elements.filter((e) => e.type === 'way' && e.tags?.natural === 'coastline' && e.geometry).map((e) => points(e.geometry)), wet = sea(coast, box);
  if (wet.length) lines.push([KINDS.indexOf('water'), '', wet.map(flat)]);
  return { id: `${name}-${now}`.replace(/[^\w-]+/g, '-').slice(0, 60), name, time: now, box: [box.south, box.west, box.north, box.east], lines, places };
}

/** Checks a map that came from another phone. */
export function goodMap(m) {
  return !!m && typeof m === 'object' && /^[\w-]{3,60}$/.test(m.id) && typeof m.name === 'string' && m.name.length <= 60 && Number.isFinite(m.time) && Array.isArray(m.box) && m.box.length === 4 && m.box.every(Number.isFinite)
    && Array.isArray(m.lines) && Array.isArray(m.places) && m.lines.length < 200000 && m.places.length < 20000
    && m.lines.every((l) => Array.isArray(l) && KINDS[l[0]] && typeof l[1] === 'string' && Array.isArray(l[2]) && l[2].every((r) => Array.isArray(r) && r.every(Number.isFinite)))
    && m.places.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && typeof p[2] === 'string');
}

export async function download(box, name, signal, wait = 4000) {
  let answer = null, answered = false;
  for (let turn = 0; turn < 4 && !answer; turn++) {
    if (turn === 2) await new Promise((next) => setTimeout(next, wait));
    try {
      const response = await fetch(SERVERS[turn % 2], { method: 'POST', body: new URLSearchParams({ data: query(box) }), signal });
      answered = true;
      if (response.ok) answer = await response.json(); // a busy server may say "OK" and send an error page
    } catch (error) {
      if (signal?.aborted || (turn === 3 && !answered)) throw error;
    }
  }
  if (!answer) throw new Error('The free map servers are busy. Try again in a few minutes.');
  if (!answer.elements?.length) throw new Error(answer.remark ? 'That area is too much for the free map server. Zoom in and try again.' : 'There is nothing on the map here.');
  return pack(answer, box, name);
}

/** Unpacks a map into positions from 0 to 1 across the whole world, ready to draw. */
function unpack(m) {
  const lines = m.lines.map(([kind, name, parts]) => {
    let left = 1, right = 0, top = 1, bottom = 0;
    const paths = parts.map((flat) => {
      const out = new Float64Array(flat.length);
      for (let i = 0, y = 0, x = 0; i + 1 < flat.length; i += 2) {
        y += flat[i]; x += flat[i + 1];
        const px = across(x / 1e5), py = down(y / 1e5);
        out[i] = px; out[i + 1] = py;
        left = Math.min(left, px); right = Math.max(right, px); top = Math.min(top, py); bottom = Math.max(bottom, py);
      }
      return out;
    });
    return { kind: KINDS[kind], name, paths, left, right, top, bottom };
  });
  const order = ['green', 'water', 'coast', 'river', 'path', 'rail', 'road', 'main', 'big'];
  return lines.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

const across = (lon) => lon / 360 + 0.5, down = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };

/** A Leaflet layer that draws a saved map. */
export function streetLayer(L, m) {
  const lines = unpack(m), area = [across(m.box[1]), down(m.box[2]), across(m.box[3]), down(m.box[0])], metre = 1 / (40075016.7 * Math.cos((((m.box[0] + m.box[2]) / 2) * Math.PI) / 180));
  const Layer = L.GridLayer.extend({
    createTile(at) {
      const size = this.getTileSize().x, dpr = Math.min(3, window.devicePixelRatio || 1), tile = document.createElement('canvas'), g = tile.getContext('2d');
      tile.width = tile.height = size * dpr;
      g.scale(dpr, dpr);
      const world = 2 ** at.z, k = world * size, ox = at.x * size, oy = at.y * size, edge = 24 / k;
      const left = at.x / world - edge, right = (at.x + 1) / world + edge, top = at.y / world - edge, bottom = (at.y + 1) / world + edge;
      g.fillStyle = '#f1ede3'; // covers the online map, so that the two do not show through each other
      g.fillRect(area[0] * k - ox, area[1] * k - oy, (area[2] - area[0]) * k, (area[3] - area[1]) * k);
      const here = lines.filter((l) => l.right > left && l.left < right && l.bottom > top && l.top < bottom && at.z >= (LOOK[l.kind][3] ?? 0));
      const trace = (l) => { g.beginPath(); for (const p of l.paths) for (let i = 0; i < p.length; i += 2) g[i ? 'lineTo' : 'moveTo'](p[i] * k - ox, p[i + 1] * k - oy); };
      g.lineCap = g.lineJoin = 'round';
      const width = (l) => Math.max(LOOK[l.kind][2], LOOK[l.kind][1] * metre * k);
      for (const l of here) if (at.z >= 14 && /^(road|main|big)$/.test(l.kind)) { trace(l); g.strokeStyle = '#b8b2a4'; g.lineWidth = width(l) + 1.6; g.stroke(); }
      for (const l of here) {
        trace(l);
        const [colour] = LOOK[l.kind];
        if (l.kind === 'water' || l.kind === 'green') { g.fillStyle = colour; g.fill('evenodd'); continue; }
        g.strokeStyle = colour;
        g.lineWidth = width(l);
        g.setLineDash(l.kind === 'path' ? [4, 4] : []);
        g.stroke();
        g.setLineDash([]);
      }
      if (at.z >= 16) names(g, here, k, ox, oy, size);
      return tile;
    },
  });
  return new Layer({ pane: 'streets', minZoom: 3, maxZoom: 19, attribution: '© OpenStreetMap contributors' });
}

/** Street names, only where the whole name fits on a straight piece inside this tile. */
function names(g, lines, k, ox, oy, size) {
  const done = new Set();
  g.font = '600 12px "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 3;
  g.strokeStyle = '#fffdf6';
  g.fillStyle = '#4a463c';
  for (const l of lines) {
    if (!l.name || done.has(l.name) || !/^(road|main|big|path)$/.test(l.kind)) continue;
    const need = g.measureText(l.name).width + 10;
    for (const p of l.paths) for (let i = 2; i < p.length; i += 2) {
      const x0 = p[i - 2] * k - ox, y0 = p[i - 1] * k - oy, dx = p[i] * k - ox - x0, dy = p[i + 1] * k - oy - y0, long = Math.hypot(dx, dy);
      if (long < need || done.has(l.name)) continue;
      const x = x0 + dx / 2, y = y0 + dy / 2, w = (Math.abs(dx) / long) * need / 2 + 8, h = (Math.abs(dy) / long) * need / 2 + 8;
      if (x < w || x > size - w || y < h || y > size - h) continue;
      let turn = Math.atan2(dy, dx);
      if (Math.abs(turn) > Math.PI / 2) turn += Math.PI;
      g.save();
      g.translate(x, y);
      g.rotate(turn);
      g.strokeText(l.name, 0, 0);
      g.fillText(l.name, 0, 0);
      g.restore();
      done.add(l.name);
    }
  }
}

/* ---------- kept on this device ---------- */

const store = (mode, run) => new Promise((yes, no) => {
  const open = indexedDB.open('packmap', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('maps', { keyPath: 'id' });
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const db = open.result, work = db.transaction('maps', mode), asked = run(work.objectStore('maps'));
    work.oncomplete = () => { db.close(); yes(asked.result); };
    work.onerror = work.onabort = () => { db.close(); no(work.error); };
  };
});
export const savedMaps = () => store('readonly', (s) => s.getAll());
export const saveMap = (m) => store('readwrite', (s) => s.put(m));
export const removeMap = (id) => store('readwrite', (s) => s.delete(id));
export const removeAllMaps = () => store('readwrite', (s) => s.clear());
