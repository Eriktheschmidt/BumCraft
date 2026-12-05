// Rock-Solid 4-Player Shared Lobby & WebRTC Multiplayer Manager (PeerJS + Multi-STUN/TURN + Heartbeat)
// Supports both zero-code shared lobby (bare URL) AND direct guaranteed room links (?room=...).

const SHARED_LOBBY_ID = 'bumcraft-lobby-erik-v2';

// Multi-provider STUN + public TURN relays so friends connect reliably across home routers, Wi-Fi & cellular NATs!
const PEER_CONFIG = {
  debug: 0,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
      {
        urls: 'turn:openrelay.metered.ca:80',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
      {
        urls: 'turn:openrelay.metered.ca:443',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
      {
        urls: 'turn:openrelay.metered.ca:443?transport=tcp',
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
    ],
  },
};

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
    this.lastSeen = new Map(); // peerId -> timestamp for dead-peer cleanup
    this.roomId = SHARED_LOBBY_ID;
    this.myPeerId = null;
    this.role = 'SOLO'; // 'SOLO' | 'HOST' | 'GUEST'
    this.connected = false;
    this.statusState = 'connecting'; // 'connecting' | 'online' | 'offline'
    this.heartbeatTimer = null;

    // Immediately release PeerJS ID when user closes or refreshes tab (prevents ghost room locks!)
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => this.disconnect());
      window.addEventListener('pagehide', () => this.disconnect());
    }
  }

  _setStatus(text, state = 'connecting') {
    this.statusState = state;
    this.onStatus?.(text, state);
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

  // Always points directly to the live Host Peer ID so friends clicking Copy Game Link NEVER miss your room!
  getShareUrl() {
    const url = new URL(window.location.href);
    url.searchParams.delete('map');
    if (this.roomId && this.roomId !== SHARED_LOBBY_ID) {
      url.searchParams.set('room', this.roomId);
    } else if (this.roomId) {
      url.searchParams.set('room', this.roomId);
    }
    return url.toString();
  }

  disconnect() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.connected = false;
    this.role = 'SOLO';
    this.lastSeen.clear();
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

  _startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      const now = Date.now();
      if (this.role === 'HOST') {
        for (const [pid, conn] of Array.from(this.conns.entries())) {
          if (!conn.open || (this.lastSeen.has(pid) && now - this.lastSeen.get(pid) > 12000)) {
            this.conns.delete(pid);
            this.lastSeen.delete(pid);
            this.connected = this.conns.size > 0;
            try { conn.close(); } catch {}
            this.onGuestLeft?.(pid);
          } else {
            try { conn.send({ type: '_ping' }); } catch {}
          }
        }
      } else if (this.role === 'GUEST' && this.conn && this.connected) {
        if (!this.conn.open) {
          this.connected = false;
          this._setStatus('Disconnected', 'offline');
          this.onDisconnected?.();
        } else {
          try { this.conn.send({ type: '_ping' }); } catch {}
        }
      }
    }, 3500);
  }

  // Zero-code auto-join on bare URL, or guaranteed direct join on ?room=...
  async connectSharedLobby(customRoomId = null) {
    const targetId = (customRoomId || SHARED_LOBBY_ID).trim();
    const isExplicitRoom = !!customRoomId;
    try {
      this._setStatus('Connecting...', 'connecting');
      const Peer = await this.ensurePeerJS();
      this.disconnect();
      this.roomId = targetId;

      if (isExplicitRoom) {
        // Explicit ?room=... link -> try joining Host first; if nobody is there yet, host it!
        const joined = await this._joinAsGuest(Peer, targetId, 1, 2);
        if (joined) return 'GUEST';
        const hosted = await this._tryHost(Peer, targetId);
        if (hosted === 'HOSTED') return 'HOST';
      } else {
        // Bare URL -> claim shared lobby if empty, otherwise join active Host!
        const hosted = await this._tryHost(Peer, targetId);
        if (hosted === 'HOSTED') return 'HOST';
        if (hosted === 'TAKEN') {
          const joined = await this._joinAsGuest(Peer, targetId, 1, 2);
          if (joined) return 'GUEST';
        }
      }

      // If the shared ID was stuck as a dead ghost from a crashed tab, auto-create a fresh live Host room!
      const fallbackId = `bumcraft-${Math.random().toString(36).slice(2, 8)}`;
      this.roomId = fallbackId;
      const fallbackHost = await this._tryHost(Peer, fallbackId);
      if (fallbackHost === 'HOSTED') return 'HOST';

      this._setStatus('Offline — Click to retry', 'offline');
      return 'SOLO';
    } catch {
      this._setStatus('Offline — Click to retry', 'offline');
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

      const peer = new Peer(targetId, PEER_CONFIG);
      this.peer = peer;

      const timer = setTimeout(() => {
        if (!settled) {
          try { peer.destroy(); } catch {}
          done('FAILED');
        }
      }, 6500);

      peer.on('open', (id) => {
        clearTimeout(timer);
        this.myPeerId = id;
        this.roomId = id;
        this.role = 'HOST';
        this.connected = false;
        this._setStatus('Online · Hosting', 'online');
        this._startHeartbeat();
        this.onHostReady?.(id);
        done('HOSTED');
      });

      peer.on('connection', (conn) => {
        const registerGuest = () => {
          if (this.conns.has(conn.peer)) return;
          if (this.conns.size >= 3) {
            try { conn.send({ type: 'lobbyFull' }); } catch {}
            setTimeout(() => { try { conn.close(); } catch {} }, 200);
            return;
          }
          this.conns.set(conn.peer, conn);
          this.lastSeen.set(conn.peer, Date.now());
          this.connected = this.conns.size > 0;
          this.onGuestJoined?.(conn.peer);
        };

        if (conn.open) registerGuest();
        conn.on('open', registerGuest);

        conn.on('data', (msg) => {
          this.lastSeen.set(conn.peer, Date.now());
          if (!this.conns.has(conn.peer)) registerGuest();
          if (msg?.type === '_ping') {
            try { conn.send({ type: '_pong' }); } catch {}
            return;
          }
          if (msg?.type === '_pong') return;
          this.onMessage?.(msg, conn.peer);
        });

        conn.on('close', () => {
          this.conns.delete(conn.peer);
          this.lastSeen.delete(conn.peer);
          this.connected = this.conns.size > 0;
          this.onGuestLeft?.(conn.peer);
        });
      });

      peer.on('disconnected', () => {
        if (this.peer === peer && !peer.destroyed) {
          try { peer.reconnect(); } catch {}
        }
      });

      peer.on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          if (err.type === 'unavailable-id') {
            try { peer.destroy(); } catch {}
            this.peer = null;
            done('TAKEN');
          } else {
            try { peer.destroy(); } catch {}
            this.peer = null;
            done('FAILED');
          }
        }
      });
    });
  }

  async _joinAsGuest(Peer, targetId, attempt = 1, maxAttempts = 2) {
    this._setStatus(attempt > 1 ? `Joining (${attempt}/${maxAttempts})...` : 'Joining lobby...', 'connecting');
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      const peer = new Peer(undefined, PEER_CONFIG);
      this.peer = peer;
      this.role = 'GUEST';

      const timer = setTimeout(async () => {
        if (!settled) {
          try { peer.destroy(); } catch {}
          if (attempt < maxAttempts) {
            done(await this._joinAsGuest(Peer, targetId, attempt + 1, maxAttempts));
          } else {
            done(false);
          }
        }
      }, 6500);

      peer.on('open', (id) => {
        this.myPeerId = id;
        const conn = peer.connect(targetId, { reliable: true });
        this.conn = conn;

        const onOpen = () => {
          if (settled) return;
          clearTimeout(timer);
          this.connected = true;
          this.roomId = targetId;
          this._setStatus('Online · Connected', 'online');
          this._startHeartbeat();
          this.onConnectedToHost?.(id);
          done(true);
        };

        if (conn.open) onOpen();
        conn.on('open', onOpen);

        conn.on('data', (msg) => {
          if (msg?.type === '_ping') {
            try { conn.send({ type: '_pong' }); } catch {}
            return;
          }
          if (msg?.type === '_pong') return;
          this.onMessage?.(msg, targetId);
        });

        conn.on('close', () => {
          clearTimeout(timer);
          this.connected = false;
          this._setStatus('Disconnected', 'offline');
          this.onDisconnected?.();
        });
      });

      peer.on('error', async (err) => {
        clearTimeout(timer);
        if (!settled) {
          try { peer.destroy(); } catch {}
          if (err.type !== 'peer-unavailable' && attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 800));
            done(await this._joinAsGuest(Peer, targetId, attempt + 1, maxAttempts));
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
