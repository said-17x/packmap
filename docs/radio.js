// The page's side of the Bluetooth radio in the Android app. In a browser there is no radio, and this stays silent.
// The app only carries locked parcels from phone to phone. Locking, checking and merging all happen here.
import { toText, toBytes } from './secret.js';

const app = globalThis.packmapApp;
export const inApp = !!app;

/** A short fingerprint of everything a phone knows. Phones compare these in the air, and only connect when they differ. */
export function digest(items) {
  let a = 0x811c9dc5;
  for (const c of items.map((i) => `${i.id}:${i.v}`).sort().join()) a = Math.imul(a ^ c.charCodeAt(0), 0x01000193);
  return (a >>> 0).toString(16).padStart(8, '0');
}

export class Radio {
  /** on = { items(list), state({ near, problem }), place(lat, lon, accuracy) } */
  constructor(id, everything, on, bridge = app) {
    Object.assign(this, { id, everything, on, bridge, secret: null, near: 0, problem: '' });
    globalThis.packmapRadio = {
      got: async (text) => { const value = await this.secret?.open(toBytes(text)); if (value?.items) this.on.items(value.items); },
      state: (near, problem) => { this.near = near; this.problem = problem; this.on.state(); },
      place: (lat, lon, accuracy) => this.on.place(lat, lon, accuracy),
    };
    setInterval(() => this.callOut(), 10 * 60000);
  }
  async team(secret) {
    this.secret = secret;
    if (!secret) { this.near = 0; return this.bridge.off(); }
    await this.tell();
    await this.callOut();
  }
  async callOut() {
    const { secret } = this;
    if (!secret) return;
    const [signs, tag] = await Promise.all([secret.callSigns(), secret.phoneTag(this.id)]);
    if (secret === this.secret) this.bridge.team(signs.join(), tag);
  }

  /** Hands the app a fresh parcel to give to phones nearby. */
  async tell(urgent = false) {
    this.urgent ||= urgent;
    if (!this.secret || this.busy) { this.again = !!this.secret; return; }
    this.busy = true;
    await new Promise((next) => setTimeout(next, 150)); // several changes often come together
    const now = this.urgent, items = this.everything(), secret = this.secret;
    this.again = this.urgent = false;
    if (secret) this.bridge.parcel(toText(await secret.seal({ items })), digest(items), now);
    this.busy = false;
    if (this.again) this.tell();
  }
}
