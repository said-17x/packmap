// Reaches phones on other networks whenever there is a bit of internet, through free public relays (the Nostr network).
// A relay sees a locked parcel, its size, when it came and from which internet address. It cannot see who or where the team is.
import { schnorr, utils } from './vendor/secp256k1.js';
import { toText, toBytes } from './secret.js';

const RELAYS = ['wss://nos.lol', 'wss://relay.primal.net', 'wss://nostr.mom'], KIND = 30078; // a kind that relays keep only the newest of
const KEEP = 3 * 86400, SLOW = 15000, SOON = 1200, BIGGEST = 90000;
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export async function parcel(content, room, secretKey, now = Date.now()) {
  const pubkey = hex(schnorr.getPublicKey(secretKey)), created_at = Math.floor(now / 1000), tags = [['d', room], ['t', room], ['expiration', String(created_at + KEEP)]];
  const id = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([0, pubkey, created_at, KIND, tags, content]))));
  return { id: hex(id), pubkey, created_at, kind: KIND, tags, content, sig: hex(await schnorr.signAsync(id, secretKey)) };
}

export class Relay {
  /** on = { items(list), state(howManyAreOpen) }, everything() gives what this phone knows. */
  constructor(secret, everything, on, relays = RELAYS) {
    Object.assign(this, { secret, everything, on });
    this.me = utils.randomSecretKey(); // a new, nameless sender each time
    this.sockets = new Map();
    this.seen = new Set();
    this.last = 0;
    this.stopped = false;
    for (const url of relays) this.connect(url, 2000);
    this.retry = () => { for (const url of relays) if (!this.sockets.has(url)) this.connect(url, 2000); };
    addEventListener('online', this.retry);
  }
  get open() { return [...this.sockets.values()].filter((s) => s.readyState === 1).length; }

  connect(url, wait) {
    if (this.stopped || this.sockets.has(url)) return;
    let socket;
    try { socket = new WebSocket(url); } catch { return; }
    this.sockets.set(url, socket);
    socket.onopen = () => {
      wait = 2000;
      socket.send(JSON.stringify(['REQ', 'team', { kinds: [KIND], '#t': [this.secret.room], limit: 60 }]));
      this.on.state(this.open);
      this.tell(true);
    };
    socket.onmessage = async ({ data }) => {
      let m;
      try { m = JSON.parse(data); } catch { return; }
      if (m[0] !== 'EVENT' || typeof m[2]?.content !== 'string' || m[2].content.length > 300000 || this.seen.has(m[2].id)) return;
      if (this.seen.size > 2000) this.seen.clear();
      this.seen.add(m[2].id);
      let bytes;
      try { bytes = toBytes(m[2].content); } catch { return; }
      const value = await this.secret.open(bytes); // proves that it came from someone with the team's key
      if (value?.items && !this.stopped) this.on.items(value.items);
    };
    socket.onclose = () => {
      this.sockets.delete(url);
      this.on.state(this.open);
      if (!this.stopped) setTimeout(() => this.connect(url, Math.min(wait * 2, 60000)), wait);
    };
  }

  /** Sends what this phone knows, soon if it matters now, otherwise at most every 15 seconds. */
  tell(soon) {
    const due = Math.max(Date.now() + SOON, this.last + (soon ? 4000 : SLOW));
    if (this.stopped || (this.timer && this.due <= due)) return;
    clearTimeout(this.timer);
    this.due = due;
    this.timer = setTimeout(async () => {
      this.timer = null;
      if (!this.open) return;
      this.last = Date.now();
      let items = this.everything(), content;
      do { content = toText(await this.secret.seal({ items })); items = items.slice(0, Math.floor(items.length / 2)); } while (content.length > BIGGEST && items.length);
      const event = await parcel(content, this.secret.room, this.me);
      this.seen.add(event.id);
      for (const s of this.sockets.values()) if (s.readyState === 1) s.send(JSON.stringify(['EVENT', event]));
    }, due - Date.now());
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    removeEventListener('online', this.retry);
    for (const s of this.sockets.values()) s.close();
  }
}
