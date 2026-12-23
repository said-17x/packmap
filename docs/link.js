// A direct, encrypted connection between two phones on the same Wi-Fi, set up with two QR codes and no server.
import { toCode } from './state.js';

const CHUNK = 16000, BIGGEST = 12e6;

/** The few parts of a connection description that matter, so that it fits in a small QR code. */
export function shorten(sdp) {
  const get = (name) => new RegExp(`^a=${name}:(.+)$`, 'm').exec(sdp)?.[1].trim();
  const addresses = [...sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gim)].map((m) => [m[1], Number(m[2])]);
  return [get('ice-ufrag'), get('ice-pwd'), get('fingerprint').replace(/^sha-256 /i, '').replaceAll(':', ''), get('setup'), get('mid'), addresses.slice(0, 6)];
}
export function lengthen(short) {
  const [ufrag, pwd, print, setup, mid, addresses] = Array.isArray(short) ? short : [];
  const fine = [ufrag, pwd].every((s) => /^[\w+/-]{4,256}$/.test(s)) && /^[0-9a-f]{64}$/i.test(print) && ['actpass', 'active', 'passive'].includes(setup) && /^\w{1,16}$/.test(mid)
    && Array.isArray(addresses) && addresses.every((a) => Array.isArray(a) && /^[\w.:-]{2,64}$/.test(a[0]) && Number.isInteger(a[1]) && a[1] > 0 && a[1] < 65536);
  if (!fine) throw new TypeError('Not a connection code');
  return ['v=0', 'o=- 1 1 IN IP4 127.0.0.1', 's=-', 't=0 0', `a=group:BUNDLE ${mid}`, 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    ...addresses.map(([ip, port], i) => `a=candidate:${i + 1} 1 udp ${2122260223 - i * 256} ${ip} ${port} typ host`),
    `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${print.toUpperCase().match(/../g).join(':')}`, `a=setup:${setup}`, `a=mid:${mid}`, 'a=sctp-port:5000', 'a=max-message-size:262144', ''].join('\r\n');
}

const gathered = (pc) => new Promise((done) => {
  if (pc.iceGatheringState === 'complete') return done();
  pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && done());
  setTimeout(done, 3000);
});

/** One connection. on = { open, close, message } */
export class Link {
  constructor(on) {
    this.on = on;
    this.pc = new RTCPeerConnection({ iceServers: [] }); // nobody outside the room is asked for help
    this.ended = false;
    this.parts = null;
    this.pc.addEventListener('connectionstatechange', () => { if (this.pc.connectionState === 'failed') this.close(); });
  }
  use(channel) {
    this.channel = channel;
    channel.bufferedAmountLowThreshold = CHUNK * 8;
    channel.onopen = () => this.on.open(this);
    channel.onclose = () => this.close();
    channel.onmessage = ({ data }) => this.take(data);
  }
  async invite() {
    this.use(this.pc.createDataChannel('team'));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await gathered(this.pc);
    return toCode('PM1O:', shorten(this.pc.localDescription.sdp));
  }
  async answer(offer) {
    this.pc.ondatachannel = ({ channel }) => this.use(channel);
    await this.pc.setRemoteDescription({ type: 'offer', sdp: lengthen(offer) });
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await gathered(this.pc);
    return toCode('PM1A:', shorten(this.pc.localDescription.sdp));
  }
  accept = (answer) => this.pc.setRemoteDescription({ type: 'answer', sdp: lengthen(answer) });

  /** Sends anything that can be written as JSON. Long messages go in pieces. */
  async send(message) {
    const text = JSON.stringify(message);
    if (this.channel?.readyState !== 'open') return;
    if (text.length <= CHUNK) return this.channel.send(text);
    const id = Math.random().toString(36).slice(2);
    for (let at = 0; at < text.length; at += CHUNK) {
      if (this.channel.bufferedAmount > CHUNK * 32) await new Promise((done) => { this.channel.addEventListener('bufferedamountlow', done, { once: true }); this.channel.addEventListener('close', done, { once: true }); });
      if (this.channel.readyState !== 'open') return;
      this.channel.send(JSON.stringify({ part: id, at, of: text.length, text: text.slice(at, at + CHUNK) }));
    }
  }
  take(data) {
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (!message.part) return this.on.message(message, this);
    if (message.at === 0) this.parts = { id: message.part, text: '', of: message.of };
    const p = this.parts;
    if (!p || p.id !== message.part || p.text.length !== message.at || typeof message.text !== 'string' || !(p.of <= BIGGEST)) { this.parts = null; return; }
    p.text += message.text;
    if (p.text.length < p.of) return;
    this.parts = null;
    try { this.on.message(JSON.parse(p.text), this); } catch { /* damaged */ }
  }
  close() {
    if (this.ended) return;
    this.ended = true;
    this.pc.close();
    this.on.close(this);
  }
}
