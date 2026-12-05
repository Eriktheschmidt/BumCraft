import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MAPS } from './data/roster.js';
import { RTSCamera } from './engine/camera.js';
import { TerrainSystem } from './engine/terrain.js';
import { GameWorld } from './game/world.js';
import { EnemyAI } from './game/ai.js';
import { InputController } from './game/input.js';
import { HUDController } from './ui/hud.js';
import { MultiplayerManager } from './engine/net.js';
import { sound } from './engine/audio.js';

// BumCraft Main Entrypoint — Ultra PBR + Bloom Post-Processing + Dynamic Sky & Shadows

const canvas = document.getElementById('game-canvas');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();

// Procedural PMREM Environment Map -> gives metallic cans, shopping carts, weapons, water & chrome badass specular sheen!
const pmrem = new THREE.PMREMGenerator(renderer);
const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environment = envTex;
scene.environmentIntensity = 0.55;
pmrem.dispose();

// Atmospheric California Gradient Sky Dome (shifts smoothly through morning -> golden hour -> neon night!)
const skyUniforms = {
  topColor: { value: new THREE.Color(0x2d74c4) },
  horizonColor: { value: new THREE.Color(0xcce7ff) },
  bottomColor: { value: new THREE.Color(0x4b5d42) },
};
const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(290, 24, 16),
  new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 bottomColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 col = h >= 0.0
          ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.58))
          : mix(horizonColor, bottomColor, pow(clamp(-h, 0.0, 1.0), 0.65));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
scene.add(skyDome);

// Three-Point Stylized Warcraft III × California Lighting Rig
const ambientLight = new THREE.HemisphereLight(0xdff1ff, 0x455838, 0.85);
scene.add(ambientLight);

const rimLight = new THREE.DirectionalLight(0x7cc0ff, 0.52);
rimLight.position.set(-60, 44, -55);
scene.add(rimLight);

const sunLight = new THREE.DirectionalLight(0xfff1cf, 1.55);
sunLight.position.set(55, 88, 45);
sunLight.castShadow = true;
sunLight.shadow.mapSize.width = 2048;
sunLight.shadow.mapSize.height = 2048;
sunLight.shadow.camera.near = 8;
sunLight.shadow.camera.far = 190;
// Tight camera-tracking frustum for razor-sharp shadows on every unit, palm & fence!
const SHADOW_EXTENT = 48;
sunLight.shadow.camera.left = -SHADOW_EXTENT;
sunLight.shadow.camera.right = SHADOW_EXTENT;
sunLight.shadow.camera.top = SHADOW_EXTENT;
sunLight.shadow.camera.bottom = -SHADOW_EXTENT;
sunLight.shadow.bias = -0.00045;
sunLight.shadow.normalBias = 0.035;
scene.add(sunLight);
scene.add(sunLight.target);

const cameraCtrl = new RTSCamera(window.innerWidth / window.innerHeight);

// Selective UnrealBloom Post-Processing Pipeline (subtle, rock-steady glow ONLY on hot spells & fire — zero screen pulsing!)
let ultraGfx = true;
const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, cameraCtrl.camera);
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.16,
  0.32,
  1.05
);
const outputPass = new OutputPass();
composer.addPass(renderPass);
composer.addPass(bloomPass);
composer.addPass(outputPass);

const btnGfx = document.getElementById('btn-gfx');
if (btnGfx) {
  btnGfx.addEventListener('click', () => {
    ultraGfx = !ultraGfx;
    btnGfx.classList.toggle('active', ultraGfx);
    btnGfx.textContent = ultraGfx ? '✨ Ultra GFX' : '⚡ Fast GFX';
    renderer.setPixelRatio(ultraGfx ? Math.min(window.devicePixelRatio || 1, 2) : 1);
    sound.click();
  });
}

let terrain = null;
let world = null;
let ai = null;
let input = null;
let hud = null;

// Classic Warcraft III In-Game Chat (Enter to type, sent live over WebRTC in 2P matches!)
const chatLogEl = document.getElementById('chat-log');
const chatWrapEl = document.getElementById('chat-input-wrap');
const chatInputEl = document.getElementById('chat-input');
const btnChat = document.getElementById('btn-chat');

function appendChatMessage(senderRole, text) {
  if (!chatLogEl || !text) return;
  const line = document.createElement('div');
  line.className = 'chat-line';
  const cls = senderRole === 'ENEMY' ? 'chat-sender-p2' : 'chat-sender-p1';
  const label = senderRole === 'ENEMY' ? 'Player 2' : 'Player 1';
  const span = document.createElement('span');
  span.className = cls;
  span.textContent = `[${label}]: `;
  line.appendChild(span);
  line.appendChild(document.createTextNode(text));
  chatLogEl.appendChild(line);
  while (chatLogEl.children.length > 6) chatLogEl.firstChild.remove();
  setTimeout(() => line.remove(), 14000);
}

if (btnChat && chatWrapEl && chatInputEl) {
  btnChat.addEventListener('click', () => {
    chatWrapEl.classList.toggle('hidden');
    if (!chatWrapEl.classList.contains('hidden')) chatInputEl.focus();
  });
}
if (chatWrapEl && chatInputEl) {
  chatInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const text = chatInputEl.value.trim();
      chatInputEl.value = '';
      chatInputEl.blur();
      chatWrapEl.classList.add('hidden');
      if (text) {
        const myFaction = world ? world.localFaction : 'PLAYER';
        appendChatMessage(myFaction, text);
        sound.click();
        net.send({ type: 'chat', sender: myFaction, text });
      }
    }
  });
}

let netSyncTimer = 0;

// WebRTC PeerJS 2-Player Online Lobby (Host/Join, Ready Sync, Map Sync & Press-Enter Lobby Chat!)
const mpStatusEl = document.getElementById('mp-status');
const btnHostMp = document.getElementById('btn-host-mp');
const btnJoinMp = document.getElementById('btn-join-mp');
const joinRoomInput = document.getElementById('join-room-input');
const lobbyModal = document.getElementById('lobby-modal');
const lobbyStatusLine = document.getElementById('lobby-status-line');
const lobbyOnlineControls = document.getElementById('lobby-online-controls');
const lobbyRoomCodeEl = document.getElementById('lobby-room-code');
const btnCopyInvite = document.getElementById('btn-copy-invite');
const lobbyJoinInput = document.getElementById('lobby-join-input');
const btnLobbyJoin = document.getElementById('btn-lobby-join');
const btnLeaveLobby = document.getElementById('btn-leave-lobby');
const tabLobbyOnline = document.getElementById('tab-lobby-online');
const tabLobbyAi = document.getElementById('tab-lobby-ai');
const lobbyAiDiffWrap = document.getElementById('lobby-ai-diff-wrap');
const lobbyDiffPills = Array.from(document.querySelectorAll('.lobby-diff-pill'));
const lobbyMapPills = Array.from(document.querySelectorAll('.lobby-map-pill'));
const lobbyP1Name = document.getElementById('lobby-p1-name');
const lobbyP2Name = document.getElementById('lobby-p2-name');
const lobbyP2Meta = document.getElementById('lobby-p2-meta');
const lobbyP1ReadyEl = document.getElementById('lobby-p1-ready');
const lobbyP2ReadyEl = document.getElementById('lobby-p2-ready');
const lobbyChatSection = document.getElementById('lobby-chat-section');
const lobbyChatLog = document.getElementById('lobby-chat-log');
const lobbyChatInput = document.getElementById('lobby-chat-input');
const btnLobbySend = document.getElementById('btn-lobby-send');
const btnLobbyReady = document.getElementById('btn-lobby-ready');
const btnLobbyStart = document.getElementById('btn-lobby-start');

const AI_DIFF_LABELS = {
  easy: 'Easy · Chill',
  normal: 'Normal · Street Smart',
  hard: 'Hard · Rival Boss',
};

const lobby = {
  active: false,
  mode: 'online', // 'online' | 'ai'
  aiDifficulty: 'normal',
  mapId: 'monrovia',
  hostName: 'Player 1 (Host)',
  guestName: 'Player 2',
  guestConnected: false,
  hostReady: false,
  guestReady: false,
};

function appendLobbyChat(sender, text, isSys = false) {
  if (!lobbyChatLog || !text) return;
  const div = document.createElement('div');
  div.className = `lobby-chat-msg${isSys ? ' sys' : ''}`;
  if (isSys) {
    div.textContent = text;
  } else {
    const span = document.createElement('span');
    span.className = sender === 'HOST' ? 'chat-sender-p1' : 'chat-sender-p2';
    span.textContent = `${sender === 'HOST' ? lobby.hostName : lobby.guestName}: `;
    div.appendChild(span);
    div.appendChild(document.createTextNode(text));
  }
  lobbyChatLog.appendChild(div);
  lobbyChatLog.scrollTop = lobbyChatLog.scrollHeight;
}

function renderLobbyUI() {
  const isAi = lobby.mode === 'ai';
  const isHost = isAi || net.role === 'HOST';

  tabLobbyOnline?.classList.toggle('active', !isAi);
  tabLobbyAi?.classList.toggle('active', isAi);
  lobbyOnlineControls?.classList.toggle('hidden', isAi);
  lobbyAiDiffWrap?.classList.toggle('hidden', !isAi);
  lobbyChatSection?.classList.toggle('hidden', isAi);

  if (lobbyRoomCodeEl) lobbyRoomCodeEl.textContent = net.roomId || '---';

  lobbyMapPills.forEach((pill) => {
    pill.classList.toggle('selected', pill.dataset.map === lobby.mapId);
    pill.disabled = !isHost;
  });

  lobbyDiffPills.forEach((pill) => {
    pill.classList.toggle('selected', pill.dataset.diff === lobby.aiDifficulty);
  });

  if (lobbyP1Name) {
    if (document.activeElement !== lobbyP1Name) lobbyP1Name.value = lobby.hostName;
    lobbyP1Name.disabled = !isHost;
  }
  if (lobbyP2Name) {
    if (document.activeElement !== lobbyP2Name) {
      lobbyP2Name.value = isAi
        ? `🤖 Syndicate AI (${AI_DIFF_LABELS[lobby.aiDifficulty] || 'Normal'})`
        : lobby.guestConnected
        ? lobby.guestName
        : 'Waiting for friend...';
    }
    lobbyP2Name.disabled = isAi || isHost || !lobby.guestConnected;
  }
  if (lobbyP2Meta) {
    lobbyP2Meta.textContent = isAi ? 'Eastside Syndicate Computer Opponent' : 'Northeast Red 7-Eleven';
  }

  if (lobbyP1ReadyEl) {
    const p1Ready = isAi || lobby.hostReady;
    lobbyP1ReadyEl.className = `lobby-ready-badge ${p1Ready ? 'ready' : 'waiting'}`;
    lobbyP1ReadyEl.textContent = p1Ready ? '✅ READY!' : '⏳ Not Ready';
  }
  if (lobbyP2ReadyEl) {
    if (isAi) {
      lobbyP2ReadyEl.className = 'lobby-ready-badge ready';
      lobbyP2ReadyEl.textContent = '🤖 AI READY!';
    } else if (!lobby.guestConnected) {
      lobbyP2ReadyEl.className = 'lobby-ready-badge empty';
      lobbyP2ReadyEl.textContent = 'Waiting to join...';
    } else {
      lobbyP2ReadyEl.className = `lobby-ready-badge ${lobby.guestReady ? 'ready' : 'waiting'}`;
      lobbyP2ReadyEl.textContent = lobby.guestReady ? '✅ READY!' : '⏳ Not Ready';
    }
  }

  const myReady = isHost ? lobby.hostReady : lobby.guestReady;
  if (btnLobbyReady) {
    btnLobbyReady.classList.toggle('hidden', isAi);
    btnLobbyReady.classList.toggle('is-ready', myReady);
    btnLobbyReady.textContent = myReady ? '✅ READY (Click to Unready)' : '✅ CLICK READY';
  }
  if (btnLobbyStart) {
    btnLobbyStart.classList.toggle('hidden', !isHost);
    if (isAi) {
      btnLobbyStart.disabled = false;
      btnLobbyStart.textContent = `⚔️ PLAY VS AI (${lobby.aiDifficulty.toUpperCase()})`;
    } else {
      const canStart = isHost && lobby.guestConnected && lobby.hostReady && lobby.guestReady;
      btnLobbyStart.disabled = !canStart;
      btnLobbyStart.textContent = canStart
        ? '⚔️ START GAME!'
        : !lobby.guestConnected
        ? 'Waiting for Player 2...'
        : 'Waiting for Both Ready...';
    }
  }
  if (isAi && lobbyStatusLine) {
    lobbyStatusLine.textContent = `Solo Skirmish vs Eastside Syndicate AI (${AI_DIFF_LABELS[lobby.aiDifficulty]}) — ready whenever you are!`;
  }
}

function broadcastLobbyState() {
  if (net.role === 'HOST' && net.connected) {
    net.send({
      type: 'lobbyState',
      mapId: lobby.mapId,
      hostName: lobby.hostName,
      guestName: lobby.guestName,
      hostReady: lobby.hostReady,
      guestReady: lobby.guestReady,
      guestConnected: lobby.guestConnected,
    });
  }
}

function openLobbyModal(role, mode = 'online') {
  lobby.active = true;
  lobby.mode = mode;
  lobby.mapId = hud ? hud.selectedMapId : lobby.mapId;
  lobby.hostReady = false;
  lobby.guestReady = false;
  lobby.guestConnected = role === 'GUEST';
  document.getElementById('map-modal')?.classList.add('hidden');
  lobbyModal?.classList.remove('hidden');
  if (lobbyChatLog) lobbyChatLog.innerHTML = '';
  if (mode === 'online') {
    appendLobbyChat(
      '',
      role === 'HOST'
        ? 'Lobby created! Copy the Invite link for your friend, or switch to the Play vs AI tab anytime. Press Enter to chat!'
        : 'Connecting to Host lobby...',
      true
    );
  }
  renderLobbyUI();
}

function closeLobbyModal() {
  lobby.active = false;
  lobby.guestConnected = false;
  lobby.hostReady = false;
  lobby.guestReady = false;
  lobbyModal?.classList.add('hidden');
  net.disconnect();
}

const net = new MultiplayerManager({
  onStatus: (status) => {
    if (mpStatusEl) mpStatusEl.textContent = status;
    if (lobbyStatusLine) lobbyStatusLine.textContent = status;
  },
  onPeerConnected: (role) => {
    sound.buildComplete();
    if (role === 'HOST') {
      lobby.guestConnected = true;
      lobby.guestReady = false;
      appendLobbyChat('', 'Player 2 joined the lobby! Both players click READY to start.', true);
      renderLobbyUI();
      broadcastLobbyState();
    } else if (role === 'GUEST') {
      lobby.guestConnected = true;
      appendLobbyChat('', 'Connected to Host! Click READY when you are set.', true);
      net.send({ type: 'guestUpdate', name: lobby.guestName, ready: lobby.guestReady });
      renderLobbyUI();
    }
  },
  onPeerDisconnected: () => {
    if (lobby.active) {
      lobby.guestConnected = false;
      lobby.guestReady = false;
      appendLobbyChat('', 'Other player disconnected.', true);
      renderLobbyUI();
    } else {
      hud?.pushAlert('Other player disconnected.', 'danger');
    }
  },
  onMessage: (msg) => {
    if (!msg) return;
    if (msg.type === 'lobbyState' && net.role === 'GUEST') {
      lobby.mapId = msg.mapId || lobby.mapId;
      lobby.hostName = msg.hostName || lobby.hostName;
      lobby.guestName = msg.guestName || lobby.guestName;
      lobby.hostReady = !!msg.hostReady;
      lobby.guestReady = !!msg.guestReady;
      lobby.guestConnected = true;
      renderLobbyUI();
    } else if (msg.type === 'guestUpdate' && net.role === 'HOST') {
      if (msg.name) lobby.guestName = msg.name;
      lobby.guestReady = !!msg.ready;
      sound.click();
      renderLobbyUI();
      broadcastLobbyState();
    } else if (msg.type === 'lobbyChat' && msg.text) {
      appendLobbyChat(msg.sender || 'GUEST', msg.text);
      sound.click();
    } else if (msg.type === 'start2p') {
      lobby.active = false;
      lobbyModal?.classList.add('hidden');
      document.getElementById('map-modal')?.classList.add('hidden');
      startMatch(msg.mapId || 'monrovia', 'jason_schmidt', {
        localFaction: 'ENEMY',
        isMultiplayer: true,
        isGuest: true,
      });
      hud?.pushAlert('Match Started! You control the Northeast Crimson 7-Eleven!', 'gold');
    } else if (msg.type === 'snap' && world?.isGuest) {
      world.applySnapshot(msg);
      hud?.markDirty();
    } else if (msg.type === 'cmd' && world && !world.isGuest) {
      world.applyRemoteCommand('ENEMY', msg);
    } else if (msg.type === 'chat' && msg.text) {
      appendChatMessage(msg.sender || 'ENEMY', msg.text);
      sound.click();
    }
  },
});

btnHostMp?.addEventListener('click', async () => {
  openLobbyModal('HOST');
  const ok = await net.hostRoom(lobby.mapId);
  if (ok) renderLobbyUI();
});

btnJoinMp?.addEventListener('click', async () => {
  const code = joinRoomInput?.value.trim();
  if (!code) {
    if (mpStatusEl) mpStatusEl.textContent = 'Enter your friend\'s room code first!';
    sound.error();
    return;
  }
  openLobbyModal('GUEST');
  await net.joinRoom(code);
  renderLobbyUI();
});

btnCopyInvite?.addEventListener('click', async () => {
  const url = net.getInviteUrl(lobby.mapId);
  try {
    await navigator.clipboard.writeText(url);
    if (lobbyStatusLine) lobbyStatusLine.textContent = 'Invite link copied! Text it to your friend to join this lobby.';
    appendLobbyChat('', `Copied invite link: ${url}`, true);
  } catch {
    appendLobbyChat('', `Invite link: ${url}`, true);
  }
  sound.click();
});

btnLeaveLobby?.addEventListener('click', () => {
  closeLobbyModal();
});

btnLobbyJoin?.addEventListener('click', async () => {
  const code = lobbyJoinInput?.value.trim();
  if (!code) {
    if (lobbyStatusLine) lobbyStatusLine.textContent = 'Paste your friend\'s room code first!';
    sound.error();
    return;
  }
  net.disconnect();
  lobby.mode = 'online';
  lobby.hostReady = false;
  lobby.guestReady = false;
  lobby.guestConnected = true;
  appendLobbyChat('', `Joining room "${code}"...`, true);
  await net.joinRoom(code);
  renderLobbyUI();
});

tabLobbyOnline?.addEventListener('click', async () => {
  if (lobby.mode === 'online') return;
  lobby.mode = 'online';
  sound.click();
  if (!net.roomId && net.role === 'SOLO') {
    await net.hostRoom(lobby.mapId);
    appendLobbyChat('', 'Online room open! Copy the Invite link to send to your friend. Press Enter to chat!', true);
  }
  renderLobbyUI();
});

tabLobbyAi?.addEventListener('click', () => {
  if (lobby.mode === 'ai') return;
  lobby.mode = 'ai';
  sound.click();
  renderLobbyUI();
});

lobbyDiffPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    lobby.aiDifficulty = pill.dataset.diff || 'normal';
    sound.selectPop(true);
    renderLobbyUI();
  });
});

lobbyMapPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    if (lobby.mode !== 'ai' && net.role !== 'HOST') return;
    lobby.mapId = pill.dataset.map;
    if (hud) hud.selectedMapId = lobby.mapId;
    sound.click();
    renderLobbyUI();
    broadcastLobbyState();
  });
});

lobbyP1Name?.addEventListener('input', () => {
  lobby.hostName = lobbyP1Name.value.trim() || 'Player 1';
  broadcastLobbyState();
});

lobbyP2Name?.addEventListener('input', () => {
  lobby.guestName = lobbyP2Name.value.trim() || 'Player 2';
  net.send({ type: 'guestUpdate', name: lobby.guestName, ready: lobby.guestReady });
});

btnLobbyReady?.addEventListener('click', () => {
  if (net.role === 'HOST') {
    lobby.hostReady = !lobby.hostReady;
    broadcastLobbyState();
  } else {
    lobby.guestReady = !lobby.guestReady;
    net.send({ type: 'guestUpdate', name: lobby.guestName, ready: lobby.guestReady });
  }
  sound.selectPop(true);
  renderLobbyUI();
});

btnLobbyStart?.addEventListener('click', () => {
  if (lobby.mode === 'ai') {
    lobby.active = false;
    lobbyModal?.classList.add('hidden');
    document.getElementById('map-modal')?.classList.add('hidden');
    net.disconnect();
    startMatch(lobby.mapId, 'jason_schmidt', { aiDifficulty: lobby.aiDifficulty });
    return;
  }
  if (net.role !== 'HOST' || !lobby.guestConnected || !lobby.hostReady || !lobby.guestReady) return;
  lobby.active = false;
  lobbyModal?.classList.add('hidden');
  document.getElementById('map-modal')?.classList.add('hidden');
  startMatch(lobby.mapId, 'jason_schmidt', {
    localFaction: 'PLAYER',
    isMultiplayer: true,
    isGuest: false,
  });
  net.send({ type: 'start2p', mapId: lobby.mapId });
});

function sendLobbyChatMessage() {
  if (!lobbyChatInput) return;
  const text = lobbyChatInput.value.trim();
  lobbyChatInput.value = '';
  if (!text) return;
  const sender = net.role === 'HOST' ? 'HOST' : 'GUEST';
  appendLobbyChat(sender, text);
  sound.click();
  net.send({ type: 'lobbyChat', sender, text });
}

btnLobbySend?.addEventListener('click', sendLobbyChatMessage);
lobbyChatInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    sendLobbyChatMessage();
  } else if (e.key === 'Escape') {
    lobbyChatInput.blur();
  }
});

// Press Enter anywhere inside the Lobby to immediately start chatting!
window.addEventListener('keydown', (e) => {
  if (!lobby.active || lobby.mode === 'ai' || !lobbyChatInput) return;
  if (e.key === 'Enter' && document.activeElement !== lobbyChatInput && document.activeElement?.tagName !== 'INPUT') {
    e.preventDefault();
    e.stopImmediatePropagation();
    lobbyChatInput.focus();
  }
}, true);

const _daySkyTop = new THREE.Color(0x2870c8);
const _daySkyHoriz = new THREE.Color(0xcde8ff);
const _sunsetSkyTop = new THREE.Color(0x3a2e6d);
const _sunsetSkyHoriz = new THREE.Color(0xff8e4b);
const _nightSkyTop = new THREE.Color(0x070d1e);
const _nightSkyHoriz = new THREE.Color(0x182742);
const _daySunCol = new THREE.Color(0xfff1cf);
const _sunsetSunCol = new THREE.Color(0xff944d);
const _nightSunCol = new THREE.Color(0x6e9bff);

function updateAtmosphere(dayTime, mapConfig, camTarget) {
  // Rock-steady, crystal-clear tournament-grade outdoor lighting (ZERO pulsating or dark washout!)
  const snapStep = (SHADOW_EXTENT * 2) / 2048;
  const sx = Math.round(camTarget.x / snapStep) * snapStep;
  const sz = Math.round(camTarget.z / snapStep) * snapStep;
  sunLight.target.position.set(sx, 0, sz);
  sunLight.position.set(sx + 46, 78, sz + 38);
  sunLight.target.updateMatrixWorld();

  sunLight.color.setHex(mapConfig.sunColor || 0xfff4df);
  sunLight.intensity = 1.55;
  ambientLight.intensity = 0.92;
  rimLight.intensity = 0.48;
  scene.environmentIntensity = 0.48;
  bloomPass.strength = 0.16;

  skyUniforms.topColor.value.setHex(mapConfig.skyColor || 0x5c728a);
  skyUniforms.horizonColor.value.setHex(mapConfig.fogColor || 0x8ea0b2);
  if (scene.fog) {
    scene.fog.color.setHex(mapConfig.fogColor || 0x8ea0b2);
  }
  skyDome.position.set(camTarget.x, 0, camTarget.z);
}

function startMatch(mapId = 'monrovia', heroId = 'jason_schmidt', netOpts = {}) {
  const mapConfig = MAPS[mapId] || MAPS.monrovia;

  if (terrain) terrain.dispose();
  if (world) world.dispose();

  scene.background = new THREE.Color(mapConfig.skyColor);
  scene.fog = new THREE.FogExp2(mapConfig.fogColor, mapConfig.fogDensity * 0.35);
  sunLight.color.setHex(mapConfig.sunColor);

  terrain = new TerrainSystem(scene, mapConfig);
  world = new GameWorld(
    scene,
    terrain,
    mapConfig,
    heroId,
    {
      onAlert: (text, type) => hud && hud.pushAlert(text, type),
      onGameOver: (res) => hud && hud.showGameOver(res),
      onShake: (amt) => cameraCtrl.addShake(amt),
    },
    netOpts
  );

  ai = world.isMultiplayer ? null : new EnemyAI(world, netOpts.aiDifficulty || 'normal');

  if (!hud) {
    hud = new HUDController(world, cameraCtrl, null, (mId, hId) => startMatch(mId, hId));
    input = new InputController(canvas, cameraCtrl, world, hud);
    input.sendNetCmd = (payload) => net.send(payload);
    hud.input = input;
  } else {
    input.setWorld(world);
    input.sendNetCmd = (payload) => net.send(payload);
    hud.setWorld(world);
  }

  const startPos = world.localFaction === 'ENEMY' ? mapConfig.enemyStart : mapConfig.playerStart;
  cameraCtrl.focusOn(
    startPos.x + (world.localFaction === 'ENEMY' ? -2 : 2),
    startPos.z + (world.localFaction === 'ENEMY' ? -2 : 2),
    true
  );
  const idleWorker = world.units.find(
    (u) => u.alive && u.faction === world.localFaction && u.type.isWorker && !u.order
  );
  if (idleWorker) input.setSelection([idleWorker]);

  sound.horn();
  hud.pushAlert(
    world.isMultiplayer
      ? `2-Player PvP on ${mapConfig.name}! You control the ${world.localFaction === 'ENEMY' ? 'Northeast Crimson' : 'Southwest Blue'} 7-Eleven!`
      : `Welcome to ${mapConfig.name}! Press B to build KFC / Taco Bell Farms (F), Homeless Shelter (B), Roommate House (A), Pawn Shop (L), Flaming Trash Can (T), or click-drag Fence (W)!`,
    'gold'
  );
  hud.markDirty();
}

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.setSize(w, h);
  cameraCtrl.setAspect(w / h);
});

// Check URL params for Telegram Invite Room (?room=...&map=...)
const params = new URLSearchParams(window.location.search);
const initialMap = MAPS[params.get('map')] ? params.get('map') : 'monrovia';
startMatch(initialMap, 'jason_schmidt');

if (params.get('room')) {
  hud.selectedMapId = initialMap;
  lobby.mapId = initialMap;
  openLobbyModal('GUEST', 'online');
  net.joinRoom(params.get('room'));
} else {
  hud.selectedMapId = initialMap;
  lobby.mapId = initialMap;
  openLobbyModal('HOST', 'online');
  net.hostRoom(lobby.mapId).then(() => renderLobbyUI());
}

// Main 60fps Game Loop
let lastTime = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (world && terrain) {
    cameraCtrl.update(dt, (x, z) => terrain.getHeight(x, z));
    if (world.isGuest) {
      world.updateVFX(dt);
      world.physics?.update(dt, world.buildings);
      world.fogTimer += dt;
      if (world.fogTimer >= 0.16) {
        world.fogTimer = 0;
        world.updateFog();
      }
    } else {
      world.update(dt, sunLight, ambientLight);
      if (ai) ai.update(dt);
      if (world.isMultiplayer && net.connected) {
        netSyncTimer += dt;
        if (netSyncTimer >= 0.066) {
          netSyncTimer = 0;
          net.send(world.serializeSnapshot());
        }
      }
    }
    updateAtmosphere(world.dayTime, world.mapConfig, cameraCtrl.target);
    terrain.update(dt, world.dayTime);
    world.updateScreenOverlays(cameraCtrl.camera, input.altPressed);
    hud.update(now);
  }

  if (ultraGfx) {
    composer.render();
  } else {
    renderer.render(scene, cameraCtrl.camera);
  }
}
requestAnimationFrame(animate);
