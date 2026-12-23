import { Team, MARKERS, newId, shareCode, fromCode } from './state.js';
import { Link } from './link.js';
import { openSecret, newKey, goodKey, keyFrom, inviteLink } from './secret.js';
import { Relay } from './relay.js';
import { Radio, inApp } from './radio.js';
import { distance, direction, compass, metres, grid } from './places.js';
import { download, streetLayer, savedMaps, saveMap, removeMap, removeAllMaps, goodMap, MOST_KM } from './streets.js';

const $ = (id) => document.getElementById(id);
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage is full or off */ } };
const el = (tag, props = {}, ...inside) => { const e = Object.assign(document.createElement(tag), props); e.append(...inside); return e; };
document.querySelectorAll('dialog .close').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });

let toastTimer;
function toast(text, help = false) {
  $('toast').textContent = text;
  $('toast').className = help ? 'help' : '';
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, help ? 12000 : 4000);
}

/* ---------- the team ---------- */

const me = read('packmap-me') ?? { id: newId(), name: '' };
const team = new Team(read('packmap-team') ?? []);
const links = new Set();
const mine = () => team.items.get(me.id);

/** What this phone tells others, most important first, in case not all of it fits. */
const everything = () => { const rank = (i) => (i.gone ? 2 : i.kind === 'person' ? 0 : 1); return team.all().sort((a, b) => rank(a) - rank(b) || b.v - a.v); };

/** Shows news, keeps it, and passes it on to every other phone. */
function news(items, from) {
  if (!items.length) return;
  write('packmap-team', team.all());
  const urgent = items.some((i) => i.kind !== 'person' || i.help || calling.has(i.id));
  for (const i of items) {
    if (i.kind !== 'person') continue;
    if (i.id === me.id) { if (i.help) calling.add(i.id); else calling.delete(i.id); continue; }
    if (i.help && !calling.has(i.id)) { calling.add(i.id); toast(`${i.name} needs help.`, true); alarm(); }
    if (!i.help) calling.delete(i.id);
  }
  draw();
  for (const link of links) if (link !== from) link.send({ items });
  if (from !== 'relay') relay?.tell(urgent);
  radio?.tell(urgent);
}
const calling = new Set(team.people().filter((p) => p.help).map((p) => p.id));
const change = (item) => news(team.set(item));

/* ---------- the shared key, and reaching the team without a shared Wi-Fi ---------- */

let secret = null, relay = null;
const HOME = 'https://said-17x.github.io/packmap/';
const radio = inApp ? new Radio(me.id, everything, { items: (list) => news(team.merge(list), 'radio'), state: () => draw(), place: (lat, lon, acc) => found(lat, lon, acc) }) : null;

function useInternet() {
  const on = secret && read('packmap-net') !== false;
  if (!on) { relay?.stop(); relay = null; }
  else relay ??= new Relay(secret, everything, { items: (list) => news(team.merge(list), 'relay'), state: () => draw() });
  draw();
}
async function setKey(key) {
  relay?.stop();
  relay = null;
  secret = key ? await openSecret(key) : null;
  if (key) write('packmap-key', key); else localStorage.removeItem('packmap-key');
  useInternet();
  await radio?.team(secret);
}
/** The old team's people must not end up on the new team's map. */
function clearOthers() {
  const self = mine();
  team.items.clear();
  calling.clear();
  if (self) team.merge([{ ...self, help: false }]);
  write('packmap-team', team.all());
}
async function joinTeam(key) {
  if (key === secret?.key) return 'You are already in this team.';
  if (secret) {
    if (!confirm('Leave your team and join this one? The people and markers of your old team are removed from this phone.')) return 'You stayed in your team.';
    for (const link of [...links]) link.close();
    clearOthers();
  }
  await setKey(key);
  stayAwake();
  return 'You joined the team.';
}
/** An invitation opened as a link, for example by the phone's own camera. */
function openInvitation() {
  const key = keyFrom(location.href);
  if (!key) return false;
  history.replaceState(null, '', location.pathname); // so that it is not shared or bookmarked by accident
  joinTeam(key).then(toast, () => toast('This browser is too old for team links.'));
  return true;
}

let audio;
addEventListener('pointerdown', () => { audio ??= new AudioContext(); audio.resume(); }, { once: true });
function alarm() {
  navigator.vibrate?.([400, 150, 400, 150, 400]);
  if (!audio) return;
  for (let i = 0; i < 6; i++) {
    const tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime + i * 0.25;
    tone.frequency.value = i % 2 ? 700 : 950;
    volume.gain.setValueAtTime(0.3, at);
    volume.gain.linearRampToValueAtTime(0, at + 0.22);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.23);
  }
}

/* ---------- the map ---------- */

const last = read('packmap-view') ?? { lat: -18.7, lon: 35.5, zoom: 5 };
const map = L.map('map', { zoomControl: false, maxZoom: 19 }).setView([last.lat, last.lon], last.zoom);
map.attributionControl.setPrefix(false);
if (matchMedia('(min-width: 700px)').matches) L.control.zoom({ position: 'topright' }).addTo(map);
L.control.scale({ imperial: false }).addTo(map);
map.on('moveend', () => { const c = map.getCenter(); write('packmap-view', { lat: c.lat, lon: c.lng, zoom: map.getZoom() }); });
const online = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
map.createPane('streets').style.zIndex = 250;
map.createPane('towns').style.zIndex = 450;

const ICONS = {
  meet: 'M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.800 7 12 7 12zM12 11.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z', water: 'M12 3s6 6.500 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z', danger: 'M12 4v10M12 19v.5',
  vehicle: 'M4 16v-4l2-5h12l2 5v4zM4 12h16M7 16v3M17 16v3', camp: 'M12 4L3 20h18zM12 12l-4 8M12 12l4 8', note: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7',
};
const picture = (type) => { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS(svg.namespaceURI, 'path'); svg.setAttribute('viewBox', '0 0 24 24'); path.setAttribute('d', ICONS[type]); svg.append(path); return svg; };
const ago = (v) => { const s = Math.max(0, (Date.now() - v) / 1000); return s < 45 ? 'now' : s < 3570 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };
const icon = (html) => L.divIcon({ className: '', iconSize: [0, 0], html });
const pins = new Map();
const circle = L.circle([0, 0], { radius: 0, color: '#1658c7', weight: 1, fillOpacity: 0.08, interactive: false });

function draw() {
  const items = [...team.people(), ...team.markers()], keep = new Set(items.map((i) => i.id));
  for (const [id, pin] of pins) if (!keep.has(id)) { pin.remove(); pins.delete(id); }
  for (const i of items) {
    const old = Date.now() - i.v > 5 * 60000, words = i.kind === 'person' ? `${i.id === me.id ? 'You' : i.name}${old && i.id !== me.id ? `, ${ago(i.v)}` : ''}` : i.name || MARKERS[i.type];
    const face = i.kind === 'person'
      ? el('div', { className: `who${i.id === me.id ? ' mine' : old ? ' old' : ''}${i.help ? ' help' : ''}` }, el('i', { textContent: i.name.split(/\s+/).map((w) => [...w][0]).slice(0, 2).join('').toUpperCase() }), el('span', { textContent: words }))
      : el('div', { className: `spot ${i.type}` }, el('i', {}, picture(i.type)), el('span', { textContent: words }));
    const key = face.outerHTML;
    let pin = pins.get(i.id);
    if (!pin) {
      pin = L.marker([i.lat, i.lon], { icon: icon(face), title: words, zIndexOffset: i.kind === 'person' ? 1000 : 0 }).addTo(map).on('click', () => openItem(i.id));
      pins.set(i.id, pin);
    } else if (pin.key !== key) pin.setIcon(icon(face));
    pin.key = key;
    pin.setLatLng([i.lat, i.lon]);
  }
  const self = mine();
  if (self?.acc > 15) circle.setLatLng([self.lat, self.lon]).setRadius(Math.min(self.acc, 3000)).addTo(map); else circle.remove();
  const near = links.size + (radio?.near ?? 0), ways = [near && `${near} phone${near > 1 ? 's' : ''} connected`, relay?.open && 'online'].filter(Boolean).join(', ');
  $('linked').textContent = ways ? ways[0].toUpperCase() + ways.slice(1) : secret ? 'No connection' : team.people().some((p) => p.id !== me.id) ? 'Not connected' : 'Only you';
  $('linked').className = ways ? 'on' : '';
  if ($('teamBox').open) listPeople();
}
setInterval(draw, 20000);

/* ---------- where I am ---------- */

let watch = null, follow = false, sent = 0, later;
function place(lat, lon, acc) {
  clearTimeout(later);
  const old = mine(), moved = !old || distance(old, { lat, lon }) > Math.max(4, Math.min(acc, 20) / 2);
  if (!moved && Date.now() - sent < 20000) return;
  // Not too often, but never lose the last place: a phone that stops moving may not report again.
  if (Date.now() - sent < 2000) { later = setTimeout(place, 2050 - (Date.now() - sent), lat, lon, acc); return; }
  sent = Date.now();
  change({ ...old, id: me.id, kind: 'person', name: me.name, lat, lon, acc: Math.round(acc) });
}
function found(lat, lon, acc) {
  place(lat, lon, acc);
  if (follow) { map.setView([lat, lon], Math.max(map.getZoom(), 15)); follow = false; }
}
function find() {
  if (!radio && !navigator.geolocation) return toast('This browser cannot find your position.');
  follow = true;
  if (mine() && watch !== null) map.setView([mine().lat, mine().lon], Math.max(map.getZoom(), 15));
  if (watch !== null) return;
  toast('Finding you.');
  if (radio) { watch = 'app'; write('packmap-find', true); return radio.bridge.locate(); } // the app keeps finding you with the screen off
  watch = navigator.geolocation.watchPosition(({ coords }) => {
    found(coords.latitude, coords.longitude, coords.accuracy);
  }, (error) => {
    if (error.code === 1) { navigator.geolocation.clearWatch(watch); watch = null; }
    toast(error.code === 1 ? 'The browser is not allowed to see your position. You can place yourself by hand from Marker.' : 'No position yet. GPS works best outside.');
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  stayAwake();
}
$('me').onclick = find;

let awake = null;
async function stayAwake() { try { awake = await navigator.wakeLock?.request('screen'); } catch { /* low battery */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (watch !== null || links.size)) stayAwake(); });

/* ---------- markers ---------- */

const TYPES = { ...MARKERS, self: 'I am here' };
Object.entries(TYPES).forEach(([type, name], i) => $('types').append(el('label', {}, el('input', { type: 'radio', name: 'type', value: type, checked: i === 0 }), name)));
let pending = null;
$('mark').onclick = () => { $('markName').value = ''; $('markBox').returnValue = ''; $('markBox').showModal(); };
$('markBox').querySelector('form').onsubmit = () => {
  pending = { type: document.querySelector('[name=type]:checked').value, name: $('markName').value.trim() };
  $('placing').hidden = $('cross').hidden = false;
  const box = $('map').getBoundingClientRect();
  Object.assign($('cross').style, { left: `${box.left + box.width / 2}px`, top: `${box.top + box.height / 2}px` });
};
const donePlacing = () => { $('placing').hidden = $('cross').hidden = true; pending = null; };
$('placeNo').onclick = donePlacing;
$('placeYes').onclick = () => {
  const { lat, lng } = map.getCenter().wrap();
  if (pending.type === 'self') { sent = 0; place(lat, lng, 0); }
  else change({ id: newId(), kind: 'marker', type: pending.type, name: pending.name, by: me.name, lat, lon: lng });
  donePlacing();
};

let open = null;
function openItem(id) {
  const i = team.items.get(id), self = mine();
  if (!i || i.gone) return;
  open = id;
  $('itemTitle').textContent = i.kind === 'person' ? (id === me.id ? 'You' : i.name) : i.name || MARKERS[i.type];
  $('itemWhere').textContent = i.help ? 'Needs help.' : self && id !== me.id ? `${metres(distance(self, i))} ${compass(direction(self, i))} of you` : '';
  const facts = [['Grid', grid(i.lat, i.lon)], ['Position', `${i.lat.toFixed(5)}, ${i.lon.toFixed(5)}`], ['Updated', ago(i.v)], ['Placed by', i.by], ['Accuracy', i.acc ? metres(i.acc) : null]];
  $('itemFacts').replaceChildren(...facts.filter(([, v]) => v).flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
  $('itemRemove').hidden = id === me.id;
  $('itemRemove').textContent = i.kind === 'person' ? 'Remove from the map' : 'Remove for everyone';
  $('itemBox').showModal();
}
$('itemRemove').onclick = () => { change({ id: open, gone: true }); $('itemBox').close(); };

/* ---------- the team window ---------- */

function listPeople() {
  const self = mine();
  $('people').replaceChildren(...team.people().filter((p) => p.id !== me.id).sort((a, b) => !!b.help - !!a.help || b.v - a.v).map((p) => {
    const b = el('button', { type: 'button', className: p.help ? 'help' : '' }, el('span', {}, p.name, el('small', { textContent: `${p.help ? 'Needs help, ' : ''}${ago(p.v)}` })), el('small', { textContent: self ? `${metres(distance(self, p))} ${compass(direction(self, p))}` : '' }));
    b.onclick = () => { $('teamBox').close(); map.setView([p.lat, p.lon], Math.max(map.getZoom(), 15)); };
    return el('li', {}, b);
  }));
  $('radio').hidden = !radio || !secret;
  if (radio) $('radio').textContent = radio.problem || (radio.near ? `Bluetooth: ${radio.near} phone${radio.near > 1 ? 's' : ''} in range.` : 'Bluetooth: no team phone in range right now.');
  $('radioFix').hidden = !radio?.problem || !secret;
  $('netRow').hidden = $('leave').hidden = !secret;
  $('net').checked = !!relay;
  $('netText').textContent = relay?.open ? 'Connected. Everything is locked so that only your team can read it.' : relay ? 'No internet right now. It connects by itself when there is.' : 'Off.';
  $('help').setAttribute('aria-pressed', !!self?.help);
  $('help').textContent = self?.help ? 'Stop asking for help' : 'Tell the team I need help';
}
$('team').onclick = $('linked').onclick = () => { listPeople(); $('teamBox').showModal(); };
$('help').onclick = () => {
  const self = mine();
  if (!self) return toast('The team needs your position first. Press Find me.');
  const { help, ...rest } = self;
  change(help ? rest : { ...rest, help: true });
  listPeople();
};
$('net').onchange = () => { write('packmap-net', $('net').checked); useInternet(); listPeople(); };
$('radioFix').onclick = () => radio.bridge.fix();
$('leave').onclick = async () => {
  if (!confirm('Leave this team? Its people and markers are removed from this phone. They keep your last known place.')) return;
  await setKey(null);
  for (const link of [...links]) link.close();
  clearOthers();
  $('teamBox').close();
  draw();
  toast('You left the team.');
};
$('add').onclick = async () => {
  try { if (!secret) await setKey(newKey()); } catch { return toast('This browser is too old for team links.'); }
  $('teamBox').close();
  showCode('Let them scan this', `Any phone camera can read it. Anyone who has this code can see the team, so show it only to people you trust.`, inviteLink(secret.key, inApp ? HOME : location.origin + location.pathname), false);
  stayAwake();
};

if (inApp) $('how').textContent = 'They scan your code once. After that you find each other by Bluetooth when you are near, and over the internet when there is some.';

/* ---------- connecting ---------- */

const known = new Map(); // saved maps, by id
function linkUp() {
  return new Link({
    open(link) {
      links.add(link);
      link.send({ items: team.all(), maps: [...known.keys()] });
      for (const box of [$('codeBox'), $('scanBox')]) box.close();
      toast('Connected.');
      stayAwake();
      draw();
    },
    close(link) {
      if (inviting === link) inviting = null;
      if (!links.delete(link)) return;
      toast('A phone lost its connection. Connect again when it is back in range.');
      draw();
    },
    async message(m, link) {
      if (m.items) news(team.merge(m.items), link);
      if (Array.isArray(m.maps)) for (const id of m.maps.slice(0, 20)) if (typeof id === 'string' && !known.has(id) && !asked.has(id)) { asked.add(id); link.send({ want: id }); }
      if (typeof m.want === 'string' && known.has(m.want)) link.send({ map: known.get(m.want) });
      if (m.map && goodMap(m.map) && asked.delete(m.map.id) && known.size < 20) {
        await keepMap(m.map);
        toast(`Got the map of ${m.map.name}.`);
        for (const other of links) if (other !== link) other.send({ maps: [m.map.id] });
      }
    },
  });
}
const asked = new Set();
let inviting = null, shownCode = '';

function showCode(title, words, code, next) {
  shownCode = code;
  const qr = qrcode(0, 'L'), canvas = $('qr'), g = canvas.getContext('2d');
  qr.addData(code, 'Byte');
  qr.make();
  const n = qr.getModuleCount(), scale = Math.max(3, Math.floor(1000 / (n + 8)));
  canvas.width = canvas.height = (n + 8) * scale;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
  $('codeTitle').textContent = title;
  $('codeText').textContent = words;
  $('scanBack').hidden = !next;
  if (!$('codeBox').open) $('codeBox').showModal();
}
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(shownCode); toast('Copied.'); } catch { toast('This browser did not allow copying.'); }
};

/** Phones hide their Wi-Fi address from a page unless it is using the camera, and the address is needed to connect. */
async function withCamera(run) {
  let stream = null;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch { /* often works without */ }
  try { return await run(); } finally { stream?.getTracks().forEach((t) => t.stop()); }
}

$('invite').onclick = async () => {
  $('invite').disabled = true;
  try {
    inviting?.close();
    const link = (inviting = linkUp()), code = await withCamera(() => link.invite());
    $('teamBox').close();
    showCode('1. Let them scan this', 'On the other phone: Team, then Scan a code. It will show a code back.', code, true);
  } catch {
    toast('This browser could not make a connection.');
  } finally {
    $('invite').disabled = false;
  }
};
$('share').onclick = async () => {
  const made = await shareCode(team);
  if (!made) return toast('There is nothing on your map yet.');
  $('teamBox').close();
  showCode('My copy of the map', made.sent < made.of ? `Holds the ${made.sent} most important of ${made.of} things on your map.` : 'Everyone who scans this gets your people and markers.', made.code, false);
};

/** Handles any packmap code, scanned or pasted. Returns what went wrong, if anything. */
async function useCode(text) {
  const key = keyFrom(text);
  if (key) {
    try { toast(await joinTeam(key)); } catch { return 'This browser is too old for team links.'; }
    $('scanBox').close();
    return '';
  }
  const code = await fromCode(text);
  if (!code) return 'That is not a packmap code.';
  try {
    if (code.prefix === 'PM1S:') {
      const got = team.merge(code.value);
      news(got);
      $('scanBox').close();
      toast(got.length ? `Got ${got.length} update${got.length > 1 ? 's' : ''}.` : 'You already had all of this.');
    } else if (code.prefix === 'PM1O:') {
      $('scanText').textContent = 'Preparing your code.';
      const link = linkUp(), answer = await withCamera(() => link.answer(code.value));
      $('scanBox').close();
      showCode('2. Let them scan this back', 'On their phone: Scan their code. Keep this open until it says connected.', answer, false);
    } else {
      if (!inviting) return 'That is an answer to an old invitation. Press Invite again.';
      $('scanText').textContent = 'Connecting.';
      await inviting.accept(code.value);
      const link = inviting;
      inviting = null;
      setTimeout(() => { if (!links.has(link)) { link.close(); $('scanBox').close(); $('codeBox').close(); toast('Could not connect. Check that both phones are on the same Wi-Fi, then invite again.'); } }, 20000);
    }
  } catch {
    return 'That code did not work. Start again with a new invitation.';
  }
  return '';
}

let looking = 0;
async function scan() {
  const turn = ++looking;
  $('typed').value = '';
  $('scanText').textContent = 'Point the camera at the other phone.';
  $('scanBox').showModal();
  let stream;
  $('scanBox').onclose = () => { looking++; stream?.getTracks().forEach((t) => t.stop()); $('video').srcObject = null; };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } } });
  } catch {
    if (turn === looking) $('scanText').textContent = 'The camera is not available. Paste the code as text instead.';
    return;
  }
  if (turn !== looking) return stream.getTracks().forEach((t) => t.stop());
  const video = $('video'), canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
  video.srcObject = stream;
  await video.play().catch(() => {});
  while (turn === looking) {
    if (video.videoWidth) {
      const scale = Math.min(1, 900 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = video.videoWidth * scale;
      canvas.height = video.videoHeight * scale;
      g.drawImage(video, 0, 0, canvas.width, canvas.height);
      const found = jsQR(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      if (found?.data) {
        const problem = await useCode(found.data);
        if (!problem) return;
        if (turn === looking) $('scanText').textContent = problem;
      }
    }
    await new Promise((next) => setTimeout(next, 120));
  }
}
$('join').onclick = () => { $('teamBox').close(); scan(); };
$('scanBack').onclick = () => { $('codeBox').close(); scan(); };
$('useTyped').onclick = async () => { const problem = await useCode($('typed').value); if (problem) $('scanText').textContent = problem; };

/* ---------- saved maps ---------- */

const layers = new Map();
function showMap(m) {
  known.set(m.id, m);
  const towns = L.layerGroup(), layer = L.layerGroup([streetLayer(L, m)]);
  const label = () => {
    towns.clearLayers();
    const z = map.getZoom(), view = map.getBounds();
    let n = 0;
    const taken = [];
    for (const [y, x, name, kind] of [...m.places].sort((a, b) => a[3] - b[3])) {
      if (!name || (kind === 1 && z < 12) || (kind === 2 && z < 15) || !view.contains([y / 1e5, x / 1e5]) || n > 80) continue;
      const { x: px, y: py } = map.latLngToContainerPoint([y / 1e5, x / 1e5]), half = name.length * (kind === 0 ? 5 : 4);
      if (taken.some((t) => Math.abs(t[0] - px) < t[2] + half && Math.abs(t[1] - py) < 20)) continue; // would cover another name
      taken.push([px, py, half]);
      n++;
      towns.addLayer(L.marker([y / 1e5, x / 1e5], { pane: 'towns', interactive: false, keyboard: false, icon: icon(el('div', { className: `town${kind === 0 ? ' big' : kind === 2 ? ' useful' : ''}`, textContent: name })) }));
    }
  };
  map.on('moveend', label);
  layer.addLayer(towns).addTo(map);
  label();
  layers.set(m.id, { layer, label });
}
function hideMap(id) {
  const shown = layers.get(id);
  shown?.layer.remove();
  if (shown) map.off('moveend', shown.label);
  layers.delete(id);
  known.delete(id);
}
async function keepMap(m) {
  await saveMap(m);
  showMap(m);
  listMaps();
  navigator.storage?.persist?.();
}
function listMaps() {
  $('mapList').replaceChildren(...[...known.values()].map((m) => {
    const go = el('button', { type: 'button', textContent: 'Go' }), remove = el('button', { type: 'button', textContent: 'Remove', className: 'help' });
    go.onclick = () => { $('mapsBox').close(); map.fitBounds([[m.box[0], m.box[1]], [m.box[2], m.box[3]]]); };
    remove.onclick = async () => { await removeMap(m.id); hideMap(m.id); listMaps(); };
    return el('li', {}, el('span', {}, m.name, el('small', { textContent: `Saved ${new Date(m.time).toLocaleDateString()}` })), go, remove);
  }));
}
$('maps').onclick = () => { $('saveText').textContent = ''; listMaps(); $('mapsBox').showModal(); };
$('save').onclick = async () => {
  const b = map.getBounds(), box = { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
  const wide = distance({ lat: box.north, lon: box.west }, { lat: box.north, lon: box.east }) / 1000, high = distance({ lat: box.south, lon: box.west }, { lat: box.north, lon: box.west }) / 1000;
  const say = (text, bad) => { $('saveText').textContent = text; $('saveText').className = bad ? 'problem' : ''; };
  if (Math.max(wide, high) > MOST_KM) return say(`The map shows ${Math.round(Math.max(wide, high))} km. Close this and zoom in to ${MOST_KM} km or less.`, true);
  $('save').disabled = true;
  const start = Date.now(), tick = () => say(`Getting the streets. This can take a minute or two. ${Math.round((Date.now() - start) / 1000)} s`), timer = setInterval(tick, 1000);
  tick();
  try {
    const m = await download(box, 'New area', AbortSignal.timeout(170000));
    const c = map.getCenter(), near = m.places.filter((p) => p[2] && p[3] < 2).sort((p, q) => distance({ lat: p[0] / 1e5, lon: p[1] / 1e5 }, { lat: c.lat, lon: c.lng }) - distance({ lat: q[0] / 1e5, lon: q[1] / 1e5 }, { lat: c.lat, lon: c.lng }))[0];
    m.name = near?.[2] ?? `Area ${known.size + 1}`;
    await keepMap(m);
    for (const link of links) link.send({ maps: [m.id] });
    say(`Saved ${m.name}. It now works without internet.`);
  } catch (error) {
    say(error.name === 'TimeoutError' ? 'The free map server took too long. Try a smaller area.' : error instanceof TypeError ? 'This needs internet. Check the connection and try again.' : error.message, true);
  } finally {
    clearInterval(timer);
    $('save').disabled = false;
  }
};
$('forget').onclick = async () => {
  if (!confirm('Erase your name, the team, markers and saved maps from this phone? This cannot be undone.')) return;
  for (const link of [...links]) link.close();
  await removeAllMaps().catch(() => {});
  relay?.stop();
  radio?.bridge.off();
  for (const key of ['packmap-me', 'packmap-team', 'packmap-view', 'packmap-key', 'packmap-net', 'packmap-find']) localStorage.removeItem(key);
  location.reload();
};

/* ---------- start ---------- */

setInterval(() => { const self = mine(); for (const link of links) link.send(self && watch !== null ? { items: [self] } : { hello: 1 }); }, 15000); // keeps the connection open
draw();
addEventListener('hashchange', openInvitation);
if (goodKey(read('packmap-key'))) setKey(read('packmap-key')).catch(() => {}).then(openInvitation); else openInvitation();
savedMaps().then((all) => all.filter(goodMap).forEach(showMap)).catch(() => {});
if (radio && me.name && read('packmap-find')) find(); // it was sharing before it was closed
if (!me.name) {
  $('hello').showModal();
  $('hello').oncancel = (e) => e.preventDefault();
  $('hello').querySelector('form').onsubmit = (e) => {
    me.name = $('name').value.trim();
    if (!me.name) return e.preventDefault();
    write('packmap-me', me);
  };
}
if (!inApp && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
