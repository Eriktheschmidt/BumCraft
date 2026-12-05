// Peer-to-Peer WebRTC 2-Player Multiplayer & Telegram Invite Link Manager (uses PeerJS)
// Seamless 1-Player Solo vs AI by default -> Automatically switches to 2-Player PvP when a friend clicks the Telegram link!

export class MultiplayerManager {
  constructor({ onStatus, onPeerConnected, onPeerDisconnected, onMessage }) {
    this.onStatus = onStatus;
    this.onPeerConnected = onPeerConnected;
    this.onPeerDisconnected = onPeerDisconnected;
    this.onMessage = onMessage;
    this.peer = null;
    this.conn = null;
    this.roomId = null;
    this.role = 'SOLO'; // 'SOLO' | 'HOST' | 'GUEST'
    this.connected = false;
  }

  async ensurePeerJS() {
    if (window.Peer) return window.Peer;
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
      s.onload = resolve;
      s.onerror = () => reject(new Error('Could not load PeerJS CDN'));
      document.head.appendChild(s);
    });
    return window.Peer;
  }

  getInviteUrl(mapId) {
    const url = new URL(window.location.href);
    url.searchParams.set('room', this.roomId);
    url.searchParams.set('map', mapId);
    return url.toString();
  }

  disconnect() {
    this.connected = false;
    this.role = 'SOLO';
    this.roomId = null;
    try {
      if (this.conn) this.conn.close();
    } catch {}
    try {
      if (this.peer) this.peer.destroy();
    } catch {}
    this.conn = null;
    this.peer = null;
  }

  async hostRoom(mapId) {
    try {
      this.onStatus('Opening room...');
      const Peer = await this.ensurePeerJS();
      if (this.peer) this.peer.destroy();

      this.roomId = `bumcraft-${Math.random().toString(36).slice(2, 8)}`;
      this.role = 'HOST';
      this.connected = false;
      this.peer = new Peer(this.roomId);

      return await new Promise((resolve) => {
        this.peer.on('open', () => {
          this.onStatus('Room ready');
          resolve(true);
        });

        this.peer.on('connection', (conn) => {
          if (this.conn && this.connected) {
            conn.close();
            return;
          }
          this.conn = conn;
          conn.on('open', () => {
            this.connected = true;
            this.onStatus('Player 2 connected');
            if (this.onPeerConnected) this.onPeerConnected('HOST');
          });
          conn.on('data', (msg) => this.onMessage && this.onMessage(msg));
          conn.on('close', () => {
            this.connected = false;
            this.onStatus('Player 2 disconnected');
            if (this.onPeerDisconnected) this.onPeerDisconnected();
          });
        });

        this.peer.on('error', (err) => {
          this.onStatus(`Connection error: ${err.message || err.type}`);
          resolve(false);
        });
      });
    } catch (e) {
      this.onStatus(`Offline (${e.message})`);
      return false;
    }
  }

  async joinRoom(roomId, attempt = 1) {
    try {
      const cleanId = (roomId || '').trim();
      if (!cleanId) return false;
      this.onStatus(attempt > 1 ? `Connecting (${attempt}/3)...` : 'Joining room...');
      const Peer = await this.ensurePeerJS();
      if (this.peer) {
        try { this.peer.destroy(); } catch {}
      }
      this.roomId = cleanId;
      this.role = 'GUEST';
      this.connected = false;
      this.peer = new Peer();

      return await new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
          if (settled) return;
          settled = true;
          resolve(ok);
        };

        this.peer.on('open', () => {
          this.conn = this.peer.connect(cleanId, { reliable: true });
          const timer = setTimeout(async () => {
            if (!this.connected && !settled) {
              if (attempt < 3) {
                finish(await this.joinRoom(cleanId, attempt + 1));
              } else {
                this.onStatus('Room not found');
                finish(false);
              }
            }
          }, 3500);

          this.conn.on('open', () => {
            clearTimeout(timer);
            this.connected = true;
            this.onStatus('Connected');
            if (this.onPeerConnected) this.onPeerConnected('GUEST');
            finish(true);
          });
          this.conn.on('data', (msg) => this.onMessage && this.onMessage(msg));
          this.conn.on('close', () => {
            clearTimeout(timer);
            this.connected = false;
            this.onStatus('Disconnected');
            if (this.onPeerDisconnected) this.onPeerDisconnected();
          });
        });

        this.peer.on('error', async (err) => {
          if (!settled) {
            if (attempt < 3) {
              await new Promise((r) => setTimeout(r, 900));
              finish(await this.joinRoom(cleanId, attempt + 1));
            } else {
              this.onStatus(`Could not join (${err.type || 'offline'})`);
              finish(false);
            }
          }
        });
      });
    } catch (e) {
      this.onStatus(`Could not join: ${e.message}`);
      return false;
    }
  }

  send(payload) {
    if (this.conn && this.connected) {
      try {
        this.conn.send(payload);
      } catch {}
    }
  }
}
