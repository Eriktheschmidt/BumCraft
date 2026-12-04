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

  openTelegramShare(mapId, mapName) {
    const inviteUrl = this.getInviteUrl(mapId);
    const text = `1v1 me in BumCraft (${mapName})! Click to jump straight into our 2-player browser match:`;
    const tgUrl = `https://t.me/share/url?url=${encodeURIComponent(inviteUrl)}&text=${encodeURIComponent(text)}`;
    window.open(tgUrl, '_blank', 'noopener');
  }

  async hostRoom(mapId) {
    try {
      this.onStatus('Opening 2-Player WebRTC room...');
      const Peer = await this.ensurePeerJS();
      if (this.peer) this.peer.destroy();

      this.roomId = `bumcraft-${Math.random().toString(36).slice(2, 8)}`;
      this.role = 'HOST';
      this.peer = new Peer(this.roomId);

      return await new Promise((resolve) => {
        this.peer.on('open', () => {
          const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
          this.onStatus(
            isLocal
              ? `2P Room Ready (${this.roomId}) — Play Solo now, or deploy BumCraft online so Telegram friends can join remotely!`
              : `2P Room Ready (${this.roomId})! Share on Telegram — match switches to 2-Player PvP the moment your friend clicks!`
          );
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
            this.onStatus('Player 2 joined via Telegram link! Launching 2-Player PvP...');
            if (this.onPeerConnected) this.onPeerConnected('HOST');
          });
          conn.on('data', (msg) => this.onMessage && this.onMessage(msg));
          conn.on('close', () => {
            this.connected = false;
            this.onStatus('Player 2 disconnected.');
            if (this.onPeerDisconnected) this.onPeerDisconnected();
          });
        });

        this.peer.on('error', (err) => {
          this.onStatus(`P2P Notice: ${err.message || err.type}`);
          resolve(false);
        });
      });
    } catch (e) {
      this.onStatus(`Solo mode (${e.message})`);
      return false;
    }
  }

  async joinRoom(roomId) {
    try {
      this.onStatus(`Joining 2-Player BumCraft room ${roomId}...`);
      const Peer = await this.ensurePeerJS();
      if (this.peer) this.peer.destroy();
      this.roomId = roomId;
      this.role = 'GUEST';
      this.peer = new Peer();

      this.peer.on('open', () => {
        this.conn = this.peer.connect(roomId, { reliable: true });
        this.conn.on('open', () => {
          this.connected = true;
          this.onStatus(`Connected to Host (${roomId}) as Player 2! Starting 2-Player PvP...`);
          if (this.onPeerConnected) this.onPeerConnected('GUEST');
        });
        this.conn.on('data', (msg) => this.onMessage && this.onMessage(msg));
        this.conn.on('close', () => {
          this.connected = false;
          this.onStatus('Disconnected from Host.');
          if (this.onPeerDisconnected) this.onPeerDisconnected();
        });
      });

      this.peer.on('error', (err) => {
        this.onStatus(`Could not join room (${err.message || err.type}). Playing Solo vs AI.`);
      });
    } catch (e) {
      this.onStatus(`Could not join room: ${e.message}`);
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
