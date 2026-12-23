import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { schnorr } from '../docs/vendor/secp256k1.js';
import { openSecret, newKey, goodKey, keyFrom, inviteLink } from '../docs/secret.js';
import { parcel } from '../docs/relay.js';
import { digest } from '../docs/radio.js';
import { distance, direction, compass, metres, grid } from '../docs/places.js';
import { Team, clean, toCode, fromCode, shareCode, newId } from '../docs/state.js';
import { shorten, lengthen } from '../docs/link.js';
import { rings, pack, goodMap, query, download, sea } from '../docs/streets.js';

test('grid references match published ones', () => {
  assert.equal(grid(38.8977, -77.0365), '18S UJ 2339 0739'); // the White House
  assert.equal(grid(48.8582, 2.2945), '31U DQ 4825 1193'); // the Eiffel Tower
  assert.equal(grid(43.642567, -79.38714), '17T PJ 3008 3343'); // the CN Tower
  assert.equal(grid(88, 10), null);
});

test('distance and direction', () => {
  const a = { lat: -19.84, lon: 34.84 };
  assert.ok(Math.abs(distance(a, { lat: -19.83, lon: 34.84 }) - 1112) < 2);
  assert.equal(compass(direction(a, { lat: -19.84, lon: 34.9 })), 'east');
  assert.equal(compass(direction(a, { lat: -19.8, lon: 34.8 })), 'north-west');
  assert.deepEqual([metres(3), metres(994), metres(996), metres(12400)], ['5 m', '995 m', '1.0 km', '12 km']);
});

const person = (id, v, more) => ({ id, v, kind: 'person', name: 'Ana', lat: -19.8, lon: 34.8, acc: 5, ...more });

test('phones end up with the same map, whatever order the news arrives in', () => {
  const items = [person('ana-001', 5), person('ana-001', 9, { lat: -19.9 }), person('rui-001', 3, { name: 'Rui' }), { id: 'mark-01', v: 4, kind: 'marker', type: 'water', lat: 0, lon: 0 }, { id: 'mark-01', v: 6, gone: true }];
  const orders = [items, [...items].reverse(), [items[2], items[4], items[0], items[3], items[1]]].map((o) => { const t = new Team(); for (const i of o) t.merge([i]); return t.all().sort((a, b) => (a.id < b.id ? -1 : 1)); });
  assert.deepEqual(orders[0], orders[1]);
  assert.deepEqual(orders[0], orders[2]);
  const t = new Team(items);
  assert.equal(t.people().find((p) => p.name === 'Ana').lat, -19.9);
  assert.equal(t.markers().length, 0);
  assert.deepEqual(t.merge(items), []); // nothing is news twice, so messages do not go round for ever
  assert.equal(t.set({ ...person('ana-001', 0), lat: 1 }).length, 1);
});

test('refuses bad data from another phone', () => {
  const bad = [null, 5, 'x', {}, person('a', 5), person('ana-001', NaN), person('ana-001', Date.now() * 2), person('ana-001', 5, { lat: 91 }), person('ana-001', 5, { lat: '1' }), person('<b>-------', 5), { ...person('ana-001', 5), kind: 'target' }, { id: 'mark-01', v: 1, kind: 'marker', type: 'constructor', lat: 0, lon: 0 }];
  for (const b of bad) assert.equal(clean(b), null);
  const long = clean(person('ana-001', 5, { name: 'x\u202e\n'.repeat(100), extra: 'no', acc: 'x' }));
  assert.ok(long.name.length <= 40 && !/[\n\u202e]/.test(long.name) && !('extra' in long) && long.acc === 0);
  assert.equal(new Team(Array.from({ length: 1000 }, (_, i) => person(`person-${i}`, 5))).all().length, 400);
  assert.deepEqual(new Team().merge({ length: 5 }), []);
});

test('codes survive the trip, fit in a QR code, and refuse nonsense', async () => {
  const t = new Team(Array.from({ length: 60 }, (_, i) => person(newId(), 1.7e12 + i * 977, { name: `Pessoa ${i}`, lat: -19.8 - i / 977, lon: 34.8 + i / 1013 })));
  const { code, sent, of } = await shareCode(t);
  assert.ok(code.length <= 1200 && sent > 8 && of === 60, `${sent} of ${of}`);
  const back = await fromCode(code);
  assert.equal(back.prefix, 'PM1S:');
  assert.equal(new Team().merge(back.value).length, sent);
  for (const no of ['', 'https://example.com', 'PM1S:!!!', 'PM1S:abcd', 'PM1X:abcd']) assert.equal(await fromCode(no), null);
  assert.equal(await fromCode(await toCode('PM1S:', 'a'.repeat(3e6))), null); // a small code that unpacks into something huge
});

test('a connection description keeps what matters', () => {
  const sdp = ['v=0', 'o=- 4611 2 IN IP4 127.0.0.1', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'a=candidate:1 1 udp 2113937151 192.168.43.1 51234 typ host generation 0', 'a=candidate:2 1 tcp 1518280447 192.168.43.1 9 typ host tcptype active', 'a=candidate:3 1 udp 2113937151 fe80::1 51235 typ host', 'a=ice-ufrag:Ab+/', 'a=ice-pwd:0123456789abcdefghijklmn', `a=fingerprint:sha-256 ${Array(32).fill('AB').join(':')}`, 'a=setup:actpass', 'a=mid:0', ''].join('\r\n');
  const short = shorten(sdp), long = lengthen(short);
  assert.deepEqual(short[5], [['192.168.43.1', 51234], ['fe80::1', 51235]]);
  assert.deepEqual(shorten(long), short);
  for (const bad of [null, [], [...short.slice(0, 4), '0\r\na=x', []], [...short.slice(0, 5), [['1.1.1.1\r\nx', 5]]], [...short.slice(0, 5), [['1.1.1.1', 99999]]]]) assert.throws(() => lengthen(bad), TypeError);
});

test('packs a street map small and joins broken outlines', () => {
  const g = (...p) => p.map(([lat, lon]) => ({ lat, lon })), box = { south: -20, west: 34, north: -19.9, east: 34.1 };
  const m = pack({ elements: [
    { type: 'way', tags: { highway: 'primary', name: 'Avenida' }, geometry: g([-19.95, 34.05], [-19.95001, 34.06]) },
    { type: 'relation', tags: { natural: 'water' }, members: [{ type: 'way', geometry: g([0, 0], [0, 1]) }, { type: 'way', geometry: g([1, 1], [0, 1]) }, { type: 'way', geometry: g([1, 1], [0, 0]) }] },
    { type: 'node', lat: -19.96, lon: 34.02, tags: { amenity: 'pharmacy' } },
  ] }, box, 'Praia Nova', 1.7e12);
  assert.deepEqual(m.lines[0], [0, 'Avenida', [[-1995000, 3405000, -1, 1000]]]);
  assert.equal(m.lines[1][2].length, 1); // three pieces became one ring
  assert.deepEqual(m.places[0], [-1996000, 3402000, 'Pharmacy', 2]);
  assert.ok(goodMap(JSON.parse(JSON.stringify(m))));
  for (const bad of [null, {}, { ...m, box: [1] }, { ...m, lines: [[99, '', []]] }, { ...m, lines: [[0, '', [['x']]]] }, { ...m, id: '<x>' }]) assert.ok(!goodMap(bad));
  assert.deepEqual(rings([[[0, 0], [1, 1]]]), [[[0, 0], [1, 1]]]); // a piece that never closes is kept
  assert.match(query(box), /way\[highway\]\(-20\.00000,34\.00000,-19\.90000,34\.10000\)/);
});

test('tries another map server when one is busy', async (t) => {
  const box = { south: 0, west: 0, north: 1, east: 1 }, asked = [], good = { elements: [{ type: 'node', lat: 0, lon: 0, tags: { place: 'town', name: 'A' } }] };
  let replies = [() => new Response('', { status: 502 }), () => { throw new TypeError('offline'); }, () => Response.json(good)];
  t.mock.method(globalThis, 'fetch', async (url) => { asked.push(new URL(url).host); return replies.shift()(); });
  assert.equal((await download(box, 'x', undefined, 1)).places.length, 1);
  assert.deepEqual(asked, ['overpass-api.de', 'overpass.private.coffee', 'overpass-api.de']);
  replies = [() => new Response('<?xml'), () => Response.json(good)];
  assert.equal((await download(box, 'x', undefined, 1)).places.length, 1);
  replies = Array(4).fill(() => new Response('', { status: 429 }));
  await assert.rejects(download(box, 'x', undefined, 1), /busy/);
  replies = Array(4).fill(() => { throw new TypeError('offline'); });
  await assert.rejects(download(box, 'x', undefined, 1), TypeError);
});

test('finds which side of a coastline is sea', () => {
  const box = { south: 0, west: 0, north: 10, east: 10 };
  const wet = (coast, y, x) => sea(coast, box).reduce((sum, ring) => sum + ring.slice(1).filter((b, i) => { const a = ring[i]; return (a[0] > y) !== (b[0] > y) && x < ((b[1] - a[1]) * (y - a[0])) / (b[0] - a[0]) + a[1]; }).length, 0) % 2 === 1;
  const south = [[[4, -5], [4, 5]], [[4, 5], [4, 15]]]; // land on the left when going east, so sea to the south
  assert.deepEqual([wet(south, 2, 5), wet(south, 7, 5), wet(south, 1, 9.9)], [true, false, true]);
  const north = [[[4, 15], [4, -5]]];
  assert.deepEqual([wet(north, 2, 5), wet(north, 7, 5), wet(north, 9.9, 0.1)], [false, true, true]);
  const corner = [[[-1, 3], [3, 3], [3, -1]]]; // a headland in the south-west corner
  assert.deepEqual([wet(corner, 1, 1), wet(corner, 9, 9), wet(corner, 1, 9)], [false, true, true]);
  const strait = [[[3, 12], [3, -2]], [[7, -2], [7, 12]]]; // sea between two coasts
  assert.deepEqual([wet(strait, 1, 5), wet(strait, 5, 5), wet(strait, 9, 5)], [false, true, false]);
  const island = [[[4, 4], [4, 6], [6, 6], [6, 4], [4, 4]]];
  assert.deepEqual([wet(island, 5, 5), wet(island, 1, 1), wet(island, 9, 5)], [false, true, true]);
  assert.deepEqual([wet([...south, [[1, 4], [1, 6], [2, 6], [2, 4], [1, 4]]], 1.5, 5), wet([...south, [[1, 4], [1, 6], [2, 6], [2, 4], [1, 4]]], 3, 5)], [false, true]);
  assert.deepEqual(sea([], box), []);
});

test('only the team key opens a parcel', async () => {
  const key = newKey(), [a, b, stranger] = await Promise.all([openSecret(key), openSecret(key), openSecret(newKey())]);
  assert.ok(goodKey(key));
  const parcel = await a.seal({ items: [{ name: 'Ana' }] });
  assert.deepEqual(await b.open(parcel), { items: [{ name: 'Ana' }] });
  assert.equal(await stranger.open(parcel), null);
  parcel[parcel.length - 1] ^= 1;
  assert.equal(await b.open(parcel), null);
  assert.equal(await b.open(new Uint8Array(3)), null);
  assert.equal(a.room, b.room);
  assert.notEqual(a.room, stranger.room);
});
test('call signs change every hour, and clocks may be an hour apart', async () => {
  const key = newKey(), a = await openSecret(key), t = 1.8e12, now = await a.callSigns(t), later = await a.callSigns(t + 3600000);
  assert.notEqual(now[0], later[0]);
  assert.ok(now.includes(later[0]) && later.includes(now[0]));
  assert.match(now[0], /^[0-9a-f]{8}$/);
  assert.match(await a.phoneTag('one', t), /^[0-9a-f]{4}$/);
  assert.notEqual(await a.phoneTag('one', t), await a.phoneTag('two', t));
  assert.notEqual(await a.phoneTag('one', t), await a.phoneTag('one', t + 3600000));
});
test('a key is only taken from a real invitation', () => {
  const key = newKey();
  assert.equal(keyFrom(inviteLink(key, 'https://said-17x.github.io/packmap/')), key);
  for (const bad of ['https://said-17x.github.io/packmap/', 'https://x.org/#t=short', 'PM1S:abc', '']) assert.equal(keyFrom(bad), null);
});
test('what goes to a relay is properly signed', async () => {
  const { secretKey, publicKey } = schnorr.keygen(), e = await parcel('locked', 'room', secretKey, 1.8e12);
  assert.equal(e.pubkey, Buffer.from(publicKey).toString('hex'));
  const id = createHash('sha256').update(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content])).digest();
  assert.equal(e.id, id.toString('hex'));
  assert.ok(await schnorr.verifyAsync(Buffer.from(e.sig, 'hex'), id, publicKey));
});
test('phones that know the same have the same fingerprint, whatever the order', () => {
  const a = [{ id: 'aaaaaa', v: 1 }, { id: 'bbbbbb', v: 2 }];
  assert.equal(digest(a), digest([...a].reverse()));
  assert.notEqual(digest(a), digest([a[0], { id: 'bbbbbb', v: 3 }]));
  assert.match(digest([]), /^[0-9a-f]{8}$/);
});
