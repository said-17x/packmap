// The team's shared key. Whoever has it can read and add to the team's map, and nobody else can.
// It travels in the part of the invitation link after the #, which browsers never send to a server.
import { squeeze } from './state.js';

const utf8 = new TextEncoder(), hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export const toText = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
export const toBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const newKey = () => toText(crypto.getRandomValues(new Uint8Array(24))).replaceAll('+', '-').replaceAll('/', '_');
export const goodKey = (key) => typeof key === 'string' && /^[\w-]{32}$/.test(key);
export const inviteLink = (key, page) => `${page}#t=${key}`;
export function keyFrom(text) {
  const [, key] = /#t=([\w-]{32})$/.exec(text.trim()) ?? [];
  return key ?? null;
}

/** Everything that is made from the key: a lock for messages, a meeting place for relays, and radio call signs. */
export async function openSecret(key) {
  const raw = toBytes(key.replaceAll('-', '+').replaceAll('_', '/')), base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey', 'deriveBits']);
  const how = (use) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: utf8.encode(`packmap 1 ${use}`) });
  const lock = await crypto.subtle.deriveKey(how('lock'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const caller = await crypto.subtle.deriveKey(how('call sign'), base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
  const sign = async (words, bytes) => hex(new Uint8Array(await crypto.subtle.sign('HMAC', caller, utf8.encode(String(words)))).slice(0, bytes));
  return {
    key,
    room: hex(new Uint8Array(await crypto.subtle.deriveBits(how('room'), base, 128))),
    async seal(value) {
      const iv = crypto.getRandomValues(new Uint8Array(12)), plain = await squeeze(utf8.encode(JSON.stringify(value)), CompressionStream);
      const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, lock, plain)), out = new Uint8Array(12 + locked.length);
      out.set(iv);
      out.set(locked, 12);
      return out;
    },
    /** Returns null for anything that was not locked with this key. */
    async open(bytes) {
      try {
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, lock, bytes.slice(12));
        return JSON.parse(new TextDecoder().decode(await squeeze(new Uint8Array(plain), DecompressionStream, 12e6)));
      } catch {
        return null;
      }
    },
    /** What a phone calls out by radio. It changes every hour, so that strangers cannot follow a team around by it. */
    async callSigns(now = Date.now()) {
      const hour = Math.floor(now / 3600000);
      return Promise.all([sign(hour, 4), sign(hour - 1, 4), sign(hour + 1, 4)]); // clocks may differ a little
    },
    /** Tells one phone of the team from another. Changes every hour too. */
    phoneTag: (id, now = Date.now()) => sign(`${Math.floor(now / 3600000)} ${id}`, 2),
  };
}
