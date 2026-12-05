// Zero-Code 4-Player Shared Lobby & WebRTC Multiplayer Manager (uses PeerJS)
// Anyone opening the BumCraft URL automatically joins the same live lobby (up to 4 players) — no codes or permissions needed!

const SHARED_LOBBY_ID = 'bumcraft-open-lobby-erik-v1';

export class MultiplayerManager {
  constructor({ onStatus, onHostReady, onGuestJoined, onGuestLeft, onConnectedToHost, onDisconnected, onMessage }) {
    this.onStatus = onStatus;
    this.onHostReady = onHostReady;
    this.onGuestJoined = onGuestJoined;
    this.onGuestLeft = onGuestLeft;
    this.onConnectedToHost = onConnectedToHost;
    this.onDisconnected = onDisconnected;
    this.onMessage = onMessage;

    this.peer = null;
    this.conn = null; // Guest's single connection to Host
    this.conns = new Map(); // Host's map of peerId -> DataConnection (up to 3 guests = 4 total players)
    this.roomId = SHARED_LOBBY_ID;
    this.myPeerId = null;
    this.role = 'SOLO'; // 'SOLO' | 'HOST' | 'GUEST'
    this.connected = false;
  }

  async ensurePeerJS() {
    if (window.Peer) return window.Peer;
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
      s.onload = resolve;
      s.onerror = () => reject(new Error('Could not load PeerJS'));
      document.head.appendChild(s);
    });
    return window.Peer;
  }

  getShareUrl() {
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    url.searchParams.delete('map');
    return url.toString();
  }

  disconnect() {
    this.connected = false;
    this.role = 'SOLO';
    try {
      if (this.conn) this.conn.close();
    } catch {}
    for (const c of this.conns.values()) {
      try {
        c.close();
      } catch {}
    }
    this.conns.clear();
    try {
      if (this.peer) this.peer.destroy();
    } catch {}
    this.conn = null;
    this.peer = null;
    this.myPeerId = null;
  }

  // Zero-code auto-join: claim the shared BumCraft lobby as Host if empty, or auto-join as Guest if already open!
  async connectSharedLobby(customRoomId = null) {
    const targetId = (customRoomId || SHARED_LOBBY_ID).trim();
    this.roomId = targetId;
    try {
      this.onStatus?.('Connecting...');
      const Peer = await this.ensurePeerJS();
      this.disconnect();
      this.roomId = targetId;

      const hosted = await this._tryHost(Peer, targetId);
      if (hosted === 'HOSTED') return 'HOST';
      if (hosted === 'TAKEN') {
        const joined = await this._joinAsGuest(Peer, targetId);
        if (joined) return 'GUEST';
      }
      this.onStatus?.('Lobby ready');
      return 'SOLO';
    } catch {
      this.onStatus?.('Offline');
      return 'SOLO';
    }
  }

  _tryHost(Peer, targetId) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (res) => {
        if (settled) return;
        settled = true;
        resolve(res);
      };

      const peer = new Peer(targetId);
      this.peer = peer;

      const timer = setTimeout(() => {
        if (!settled) done('FAILED');
      }, 4500);

      peer.on('open', (id) => {
        clearTimeout(timer);
        this.myPeerId = id;
        this.role = 'HOST';
        this.connected = false;
        this.onStatus?.('Lobby open');
        this.onHostReady?.(id);
        done('HOSTED');
      });

      peer.on('connection', (conn) => {
        if (this.conns.size >= 3) {
          conn.on('open', () => {
            conn.send({ type: 'lobbyFull' });
            setTimeout(() => conn.close(), 150);
          });
          return;
        }
        conn.on('open', () => {
          this.conns.set(conn.peer, conn);
          this.connected = this.conns.size > 0;
          this.onGuestJoined?.(conn.peer);
        });
        conn.on('data', (msg) => this.onMessage?.(msg, conn.peer));
        conn.on('close', () => {
          this.conns.delete(conn.peer);
          this.connected = this.conns.size > 0;
          this.onGuestLeft?.(conn.peer);
        });
      });

      peer.on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          if (err.type === 'unavailable-id') {
            try { peer.destroy(); } catch {}
            this.peer = null;
            done('TAKEN');
          } else {
            done('FAILED');
          }
        }
      });
    });
  }

  async _joinAsGuest(Peer, targetId, attempt = 1) {
    this.onStatus?.(attempt > 1 ? `Joining (${attempt}/3)...` : 'Joining lobby...');
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      const peer = new Peer();
      this.peer = peer;
      this.role = 'GUEST';

      const timer = setTimeout(async () => {
        if (!settled) {
          try { peer.destroy(); } catch {}
          if (attempt < 3) {
            done(await this._joinAsGuest(Peer, targetId, attempt + 1));
          } else {
            done(false);
          }
        }
      }, 3800);

      peer.on('open', (id) => {
        this.myPeerId = id;
        const conn = peer.connect(targetId, { reliable: true });
        this.conn = conn;

        conn.on('open', () => {
          clearTimeout(timer);
          this.connected = true;
          this.onStatus?.('Connected');
          this.onConnectedToHost?.(id);
          done(true);
        });
        conn.on('data', (msg) => this.onMessage?.(msg, targetId));
        conn.on('close', () => {
          clearTimeout(timer);
          this.connected = false;
          this.onStatus?.('Disconnected');
          this.onDisconnected?.();
        });
      });

      peer.on('error', async () => {
        clearTimeout(timer);
        if (!settled) {
          try { peer.destroy(); } catch {}
          if (attempt < 3) {
            await new Promise((r) => setTimeout(r, 700));
            done(await this._joinAsGuest(Peer, targetId, attempt + 1));
          } else {
            done(false);
          }
        }
      });
    });
  }

  send(payload) {
    if (this.role === 'HOST') {
      for (const conn of this.conns.values()) {
        if (conn.open) {
          try {
            conn.send(payload);
          } catch {}
        }
      }
    } else if (this.conn && this.connected && this.conn.open) {
      try {
        this.conn.send(payload);
      } catch {}
    }
  }

  sendTo(peerId, payload) {
    const conn = this.conns.get(peerId);
    if (conn && conn.open) {
      try {
        conn.send(payload);
      } catch {}
    }
  }
}
