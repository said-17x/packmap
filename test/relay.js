// A pretend public relay, so that the tests send nothing to the real ones. Like them, it keeps the newest event of each sender.
export class FakeRelay {
  constructor() { this.kept = new Map(); this.sockets = new Set(); this.gone = new Set(); this.down = false; }
  join(ws, page) {
    if (this.down || this.gone.has(page)) return ws.close();
    const me = { ws, page, room: null };
    this.sockets.add(me);
    ws.onClose(() => this.sockets.delete(me));
    ws.onMessage((text) => {
      const [kind, a, b] = JSON.parse(text);
      if (kind === 'REQ') { me.room = b['#t'][0]; for (const e of this.kept.values()) this.pass(me, e); }
      if (kind !== 'EVENT') return;
      this.kept.set(a.pubkey, a);
      ws.send(JSON.stringify(['OK', a.id, true, '']));
      for (const s of this.sockets) this.pass(s, a);
    });
  }
  pass(to, event) { if (event.tags.some(([k, v]) => k === 't' && v === to.room)) to.ws.send(JSON.stringify(['EVENT', 'team', event])); }
  cut(page) { this.gone.add(page); for (const s of [...this.sockets]) if (s.page === page) { this.sockets.delete(s); s.ws.close(); } }
  mend(page) { this.gone.delete(page); }
}
