import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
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
function getOptimalPixelRatio(ultra = true) {
  if (!ultra) return 1;
  const isCompactTouch =
    window.matchMedia?.('(pointer: coarse)').matches && Math.min(window.innerWidth, window.innerHeight) < 620;
  return Math.min(window.devicePixelRatio || 1, isCompactTouch ? 1.65 : 2);
}

renderer.setPixelRatio(getOptimalPixelRatio(true));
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

const isMobileGpu =
  window.matchMedia?.('(pointer: coarse)').matches && Math.min(window.innerWidth, window.innerHeight) < 768;
const shadowMapRes = isMobileGpu ? 2048 : 3072;
const sunLight = new THREE.DirectionalLight(0xfff1cf, 1.76);
sunLight.position.set(55, 88, 45);
sunLight.castShadow = true;
sunLight.shadow.mapSize.width = shadowMapRes;
sunLight.shadow.mapSize.height = shadowMapRes;
sunLight.shadow.camera.near = 8;
sunLight.shadow.camera.far = 190;
// Tight camera-tracking frustum for razor-sharp shadows on every unit, palm & fence!
const SHADOW_EXTENT = 48;
sunLight.shadow.camera.left = -SHADOW_EXTENT;
sunLight.shadow.camera.right = SHADOW_EXTENT;
sunLight.shadow.camera.top = SHADOW_EXTENT;
sunLight.shadow.camera.bottom = -SHADOW_EXTENT;
sunLight.shadow.bias = -0.00038;
sunLight.shadow.normalBias = 0.024;
scene.add(sunLight);
scene.add(sunLight.target);

const cameraCtrl = new RTSCamera(window.innerWidth / window.innerHeight);

// Selective UnrealBloom + Crisp Micro-Contrast & Color-Grade Post-Processing Pipeline!
let ultraGfx = true;
const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, cameraCtrl.camera);
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.2,
  0.36,
  0.94
);
const outputPass = new OutputPass();
const gradePass = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    texel: { value: new THREE.Vector2(1 / window.innerWidth, 1 / window.innerHeight) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 texel;
    varying vec2 vUv;
    void main() {
      vec4 center = texture2D(tDiffuse, vUv);
      vec3 blur = 0.25 * (
        texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb +
        texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb +
        texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb +
        texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb
      );
      // Subtle micro-sharpen for crisp silhouettes & signage
      vec3 col = clamp(center.rgb + (center.rgb - blur) * 0.28, 0.0, 1.0);
      // Gentle vibrance boost + soft cinematic vignette
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(luma), col, 1.08);
      vec2 d = vUv - 0.5;
      col *= 1.0 - dot(d, d) * 0.16;
      gl_FragColor = vec4(col, center.a);
    }
  `,
});
composer.addPass(renderPass);
composer.addPass(bloomPass);
composer.addPass(outputPass);
composer.addPass(gradePass);

const btnGfx = document.getElementById('btn-gfx');
if (btnGfx) {
  btnGfx.addEventListener('click', () => {
    ultraGfx = !ultraGfx;
    btnGfx.classList.toggle('active', ultraGfx);
    btnGfx.textContent = ultraGfx ? '✨ Ultra GFX' : '⚡ Fast GFX';
    renderer.setPixelRatio(getOptimalPixelRatio(ultraGfx));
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
const btnChatSend = document.getElementById('btn-chat-send');
const btnChatClose = document.getElementById('btn-chat-close');

function submitInGameChat() {
  if (!chatWrapEl || !chatInputEl) return;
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

function closeInGameChat() {
  if (!chatWrapEl || !chatInputEl) return;
  chatInputEl.value = '';
  chatInputEl.blur();
  chatWrapEl.classList.add('hidden');
}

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
      submitInGameChat();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeInGameChat();
    }
  });
  btnChatSend?.addEventListener('click', submitInGameChat);
  btnChatClose?.addEventListener('click', closeInGameChat);
}

let netSyncTimer = 0;

// Zero-Code 4-Player Shared Lobby (Auto-Join, Live Roster, Ready Sync, Map Crossfade, AI Rage & Press-Enter Chat!)
const mpStatusEl = document.getElementById('mp-status');
const lobbyModal = document.getElementById('lobby-modal');
const lobbyBgA = document.getElementById('lobby-bg-a');
const lobbyBgB = document.getElementById('lobby-bg-b');
const lobbyStatusLine = document.getElementById('lobby-status-line');
const lobbyOnlineControls = document.getElementById('lobby-online-controls');
const lobbyOnlineBody = document.getElementById('lobby-online-body');
const lobbyPlayerCountEl = document.getElementById('lobby-player-count');
const btnCopyInvite = document.getElementById('btn-copy-invite');
const btnLobbyMusic = document.getElementById('btn-lobby-music');
const btnLeaveLobby = document.getElementById('btn-leave-lobby');
const tabLobbyOnline = document.getElementById('tab-lobby-online');
const tabLobbyAi = document.getElementById('tab-lobby-ai');
const lobbyAiDiffWrap = document.getElementById('lobby-ai-diff-wrap');
const lobbyAiShowcase = document.getElementById('lobby-ai-showcase');
const lobbyAiImg = document.getElementById('lobby-ai-img');
const lobbyAiBadge = document.getElementById('lobby-ai-badge');
const lobbyAiTagline = document.getElementById('lobby-ai-tagline');
const lobbyDiffPills = Array.from(document.querySelectorAll('.lobby-diff-pill'));
const lobbyMapPills = Array.from(document.querySelectorAll('.lobby-map-pill'));
const lobbyPlayersRoster = document.getElementById('lobby-players-roster');
const lobbyChatLog = document.getElementById('lobby-chat-log');
const lobbyChatInput = document.getElementById('lobby-chat-input');
const btnLobbySend = document.getElementById('btn-lobby-send');
const btnLobbyReady = document.getElementById('btn-lobby-ready');
const btnLobbyStart = document.getElementById('btn-lobby-start');

const LOBBY_MAP_BG = {
  monrovia: './assets/lobby-skidrow.jpg',
  san_francisco: './assets/lobby-tenderloin.jpg',
  pasadena: './assets/lobby-elmonte.jpg?v=4',
};

const AI_DIFF_META = {
  easy: { img: './assets/ai-easy.jpg', badge: 'EASY', tagline: "Just vibin' on the curb" },
  normal: { img: './assets/ai-normal.jpg', badge: 'NORMAL', tagline: 'Mean-mugging & ready to brawl' },
  hard: { img: './assets/ai-hard.jpg', badge: 'HARD', tagline: 'Unhinged alley apocalypse' },
};

[...Object.values(LOBBY_MAP_BG), ...Object.values(AI_DIFF_META).map((m) => m.img)].forEach((src) => {
  const im = new Image();
  im.src = src;
});

let activeBgLayer = 'A';
let currentBgUrl = '';
function updateLobbyBackground(mapId) {
  const url = LOBBY_MAP_BG[mapId] || LOBBY_MAP_BG.monrovia;
  if (url === currentBgUrl || !lobbyBgA || !lobbyBgB) return;
  currentBgUrl = url;
  const incoming = activeBgLayer === 'A' ? lobbyBgB : lobbyBgA;
  const outgoing = activeBgLayer === 'A' ? lobbyBgA : lobbyBgB;
  incoming.style.backgroundImage = `url('${url}')`;
  incoming.classList.add('active');
  outgoing.classList.remove('active');
  activeBgLayer = activeBgLayer === 'A' ? 'B' : 'A';
}

// Player display names: trimmed, single-line, max 16 chars. Saved locally so you keep your name between visits.
const NAME_STORAGE_KEY = 'bumcraft-player-name';
function cleanPlayerName(raw) {
  return String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
}
function loadSavedName() {
  // Per-tab name first (so two tabs on one PC don't overwrite each other), then the last name you used.
  try { return cleanPlayerName(sessionStorage.getItem(NAME_STORAGE_KEY) ?? localStorage.getItem(NAME_STORAGE_KEY)); } catch { return ''; }
}
function saveName(name) {
  try {
    sessionStorage.setItem(NAME_STORAGE_KEY, name);
    localStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {}
}

const lobby = {
  active: false,
  mode: 'online', // 'online' | 'ai'
  aiDifficulty: 'normal',
  mapId: 'monrovia',
  myId: 'host',
  myName: loadSavedName(), // '' = no custom name yet (shows as "Player N")
  myReady: false,
  players: [
    { id: 'host', slot: 0, name: loadSavedName() || 'Player 1', ready: false, faction: 'PLAYER' },
  ],
};

function appendLobbyChat(senderName, text, isSys = false, slot = 0) {
  if (!lobbyChatLog || !text) return;
  const div = document.createElement('div');
  div.className = `lobby-chat-msg${isSys ? ' sys' : ''}`;
  if (isSys) {
    div.textContent = text;
  } else {
    const span = document.createElement('span');
    span.className = slot % 2 === 0 ? 'chat-sender-p1' : 'chat-sender-p2';
    span.textContent = `${senderName}: `;
    div.appendChild(span);
    div.appendChild(document.createTextNode(text));
  }
  lobbyChatLog.appendChild(div);
  lobbyChatLog.scrollTop = lobbyChatLog.scrollHeight;
}

function getNextOpenSlot() {
  const used = new Set(lobby.players.map((p) => p.slot));
  for (let s = 0; s < 4; s++) {
    if (!used.has(s)) return s;
  }
  return -1;
}

const AI_DIFF_ORDER = ['easy', 'normal', 'hard'];

function toggleMyReady() {
  let me = lobby.players.find((p) => p.id === lobby.myId);
  if (!me && (net.role === 'HOST' || net.role === 'SOLO')) {
    me = lobby.players.find((p) => p.slot === 0 && !p.isAi);
    if (me) lobby.myId = me.id;
  }
  lobby.myReady = !lobby.myReady;
  if (me) me.ready = lobby.myReady;
  if (net.role === 'HOST') {
    broadcastLobbyState();
  } else if (net.role === 'GUEST') {
    net.send({ type: 'playerUpdate', name: lobby.myName, ready: lobby.myReady });
  }
  sound.selectPop(true);
  renderLobbyUI();
}

function addAiToSlot(slot) {
  if (lobby.players.some((p) => p.slot === slot)) return;
  const faction = slot % 2 === 0 ? 'PLAYER' : 'ENEMY';
  lobby.players.push({
    id: `ai_slot_${slot}`,
    slot,
    name: 'AI Bot',
    ready: true,
    isAi: true,
    aiDiff: 'normal',
    faction,
  });
  sound.selectPop(true);
  renderLobbyUI();
  broadcastLobbyState();
}

function cycleAiSlotDiff(slot) {
  const aiPlayer = lobby.players.find((p) => p.slot === slot && p.isAi);
  if (!aiPlayer) return;
  const idx = AI_DIFF_ORDER.indexOf(aiPlayer.aiDiff || 'normal');
  aiPlayer.aiDiff = AI_DIFF_ORDER[(idx + 1) % AI_DIFF_ORDER.length];
  sound.click();
  renderLobbyUI();
  broadcastLobbyState();
}

function removeAiFromSlot(slot) {
  lobby.players = lobby.players.filter((p) => !(p.slot === slot && p.isAi));
  sound.click();
  renderLobbyUI();
  broadcastLobbyState();
}

function renderLobbyRoster() {
  if (!lobbyPlayersRoster) return;
  const focusedId = document.activeElement?.dataset?.playerId || null;
  const selStart = document.activeElement?.selectionStart;
  const canManageSlots = net.role === 'HOST' || net.role === 'SOLO';
  lobbyPlayersRoster.innerHTML = '';

  let renderedMyInput = false;
  for (let slot = 0; slot < 4; slot++) {
    const player = lobby.players.find((p) => p.slot === slot);
    const card = document.createElement('div');

    const dot = document.createElement('span');
    dot.className = `lobby-team-dot s${slot}`;
    card.appendChild(dot);

    const isMe = !renderedMyInput && player && !player.isAi && (player.id === lobby.myId || (canManageSlots && slot === 0));
    if (isMe) renderedMyInput = true;
    card.className = `lobby-player-card${player ? (player.isAi ? ' ai-slot' : '') : ' empty-slot'}${isMe ? ' is-me' : ''}`;
    if (player && isMe) {
      const inp = document.createElement('input');
      inp.className = 'lobby-name-input';
      inp.type = 'text';
      inp.maxLength = 16;
      inp.spellcheck = false;
      inp.autocomplete = 'off';
      inp.placeholder = `Player ${slot + 1}`;
      inp.title = 'Your name — click to edit';
      inp.value = lobby.myName;
      inp.dataset.playerId = player.id;
      let nameSyncTimer = null;
      inp.addEventListener('input', () => {
        lobby.myName = cleanPlayerName(inp.value);
        saveName(lobby.myName);
        player.name = lobby.myName || `Player ${slot + 1}`;
        if (nameSyncTimer) clearTimeout(nameSyncTimer);
        nameSyncTimer = setTimeout(() => {
          if (net.role === 'HOST') {
            broadcastLobbyState();
          } else {
            net.send({ type: 'playerUpdate', name: lobby.myName, ready: lobby.myReady });
          }
        }, 240);
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          inp.blur();
        }
      });
      inp.addEventListener('blur', () => {
        if (nameSyncTimer) clearTimeout(nameSyncTimer);
        if (net.role === 'HOST') {
          broadcastLobbyState();
        } else {
          net.send({ type: 'playerUpdate', name: lobby.myName, ready: lobby.myReady });
        }
      });
      card.appendChild(inp);
      const youTag = document.createElement('span');
      youTag.className = 'lobby-you-tag';
      youTag.textContent = 'YOU';
      card.appendChild(youTag);
      if (focusedId === player.id) {
        requestAnimationFrame(() => {
          inp.focus();
          if (typeof selStart === 'number') inp.setSelectionRange(selStart, selStart);
        });
      }

      const readyBtn = document.createElement('button');
      readyBtn.type = 'button';
      readyBtn.className = `lobby-ready-badge clickable ${player.ready ? 'ready' : 'waiting'}`;
      readyBtn.title = 'Click to toggle Ready';
      readyBtn.textContent = player.ready ? 'Ready ✓' : 'Not Ready';
      readyBtn.addEventListener('click', toggleMyReady);
      card.appendChild(readyBtn);
    } else if (player && player.isAi) {
      const nameSpan = document.createElement('span');
      nameSpan.className = 'lobby-slot-label';
      nameSpan.textContent = 'AI';
      card.appendChild(nameSpan);

      const diff = player.aiDiff || 'normal';
      const diffBtn = document.createElement('button');
      diffBtn.type = 'button';
      diffBtn.className = `lobby-ai-diff-chip diff-${diff}`;
      diffBtn.textContent = diff.charAt(0).toUpperCase() + diff.slice(1);
      diffBtn.title = canManageSlots ? 'Click to change AI difficulty' : 'AI Difficulty';
      diffBtn.disabled = !canManageSlots;
      if (canManageSlots) diffBtn.addEventListener('click', () => cycleAiSlotDiff(slot));
      card.appendChild(diffBtn);

      if (canManageSlots) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'lobby-slot-remove';
        rmBtn.title = 'Remove AI';
        rmBtn.textContent = '✕';
        rmBtn.addEventListener('click', () => removeAiFromSlot(slot));
        card.appendChild(rmBtn);
      }
    } else if (player) {
      const nameSpan = document.createElement('span');
      nameSpan.className = 'lobby-slot-label';
      nameSpan.textContent = player.name;
      card.appendChild(nameSpan);

      const badge = document.createElement('div');
      badge.className = `lobby-ready-badge ${player.ready ? 'ready' : 'waiting'}`;
      badge.textContent = player.ready ? 'Ready ✓' : 'Not Ready';
      card.appendChild(badge);
    } else {
      const nameSpan = document.createElement('span');
      nameSpan.className = 'lobby-slot-label muted';
      nameSpan.textContent = 'Open Slot';
      card.appendChild(nameSpan);

      if (canManageSlots) {
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'lobby-add-ai-btn';
        addBtn.textContent = '+ Add AI';
        addBtn.addEventListener('click', () => addAiToSlot(slot));
        card.appendChild(addBtn);
      } else {
        const badge = document.createElement('div');
        badge.className = 'lobby-ready-badge empty';
        badge.textContent = 'Open';
        card.appendChild(badge);
      }
    }
    lobbyPlayersRoster.appendChild(card);
  }
}

function renderLobbyUI() {
  const isAi = lobby.mode === 'ai';
  const isHost = isAi || net.role === 'HOST' || net.role === 'SOLO';

  updateLobbyBackground(lobby.mapId);

  tabLobbyOnline?.classList.toggle('active', !isAi);
  tabLobbyAi?.classList.toggle('active', isAi);
  lobbyOnlineControls?.classList.toggle('hidden', isAi);
  lobbyOnlineBody?.classList.toggle('hidden', isAi);
  lobbyAiDiffWrap?.classList.toggle('hidden', !isAi);

  if (lobbyPlayerCountEl) {
    lobbyPlayerCountEl.textContent = `${lobby.players.length} / 4 Players`;
  }

  lobbyMapPills.forEach((pill) => {
    pill.classList.toggle('selected', pill.dataset.map === lobby.mapId);
    pill.disabled = false;
  });

  lobbyDiffPills.forEach((pill) => {
    pill.classList.toggle('selected', pill.dataset.diff === lobby.aiDifficulty);
  });

  if (isAi) {
    const meta = AI_DIFF_META[lobby.aiDifficulty] || AI_DIFF_META.normal;
    if (lobbyAiShowcase) lobbyAiShowcase.className = `lobby-ai-showcase diff-${lobby.aiDifficulty}`;
    if (lobbyAiImg && !lobbyAiImg.src.endsWith(meta.img.slice(1))) lobbyAiImg.src = meta.img;
    if (lobbyAiBadge) lobbyAiBadge.textContent = meta.badge;
    if (lobbyAiTagline) lobbyAiTagline.textContent = meta.tagline;
    if (lobbyStatusLine) {
      lobbyStatusLine.textContent = 'Solo Skirmish';
      lobbyStatusLine.className = 'lobby-sub';
    }
  } else {
    if (lobbyStatusLine) {
      lobbyStatusLine.textContent = lobby.statusText || 'Connecting...';
      lobbyStatusLine.className = `lobby-sub status-${lobby.statusState || 'connecting'}`;
    }
    renderLobbyRoster();
  }

  const me = lobby.players.find((p) => p.id === lobby.myId);
  const myReady = me ? me.ready : lobby.myReady;
  if (btnLobbyReady) {
    btnLobbyReady.classList.toggle('hidden', isAi);
    btnLobbyReady.classList.toggle('is-ready', myReady);
    btnLobbyReady.textContent = myReady ? 'READY ✓' : 'READY UP';
  }
  if (btnLobbyStart) {
    btnLobbyStart.classList.toggle('hidden', !isHost);
    if (isAi) {
      btnLobbyStart.disabled = false;
      btnLobbyStart.textContent = 'LAUNCH MATCH';
    } else {
      const everyoneReady = lobby.players.length >= 2 && lobby.players.every((p) => p.ready);
      btnLobbyStart.disabled = !everyoneReady;
      btnLobbyStart.textContent = 'LAUNCH MATCH';
    }
  }
}

function broadcastLobbyState() {
  if (net.role === 'HOST') {
    net.send({
      type: 'lobbyState',
      mapId: lobby.mapId,
      players: lobby.players,
    });
  }
}

function openLobbyModal(mode = 'online') {
  lobby.active = true;
  lobby.mode = mode;
  lobby.mapId = hud ? hud.selectedMapId : lobby.mapId;
  lobby.myReady = false;
  document.getElementById('map-modal')?.classList.add('hidden');
  lobbyModal?.classList.remove('hidden');
  if (lobbyChatLog && lobbyChatLog.children.length === 0 && mode === 'online') {
    appendLobbyChat('', 'Send friends the BumCraft link — they join automatically.', true);
  }
  if (!sound.lobbyMusicMuted) sound.startLobbyMusic();
  renderLobbyUI();
}

function closeLobbyModal() {
  lobby.active = false;
  lobbyModal?.classList.add('hidden');
  sound.stopLobbyMusic();
  net.disconnect();
}

window.openBumCraftLobby = (fromQuit = false) => {
  if (fromQuit) {
    net.disconnect();
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('room');
    cleanUrl.searchParams.delete('map');
    window.history.replaceState({}, '', cleanUrl.toString());
  }
  btnLeaveLobby?.classList.toggle('hidden', fromQuit);
  openLobbyModal(lobby.mode || 'online');
  if (lobby.mode === 'online' && net.role === 'SOLO') {
    net.connectSharedLobby().then(() => renderLobbyUI());
  }
};

document.getElementById('btn-quit-lobby')?.addEventListener('click', () => {
  sound.click();
  window.openBumCraftLobby(true);
});

const net = new MultiplayerManager({
  onStatus: (status, state) => {
    if (mpStatusEl) mpStatusEl.textContent = status;
    lobby.statusText = status;
    lobby.statusState = state || 'connecting';
    if (lobbyStatusLine && lobby.mode === 'online') {
      lobbyStatusLine.textContent = status;
      lobbyStatusLine.className = `lobby-sub status-${state || 'connecting'}`;
    }
  },
  onHostReady: (peerId) => {
    const existingAi = lobby.players.filter((p) => p.isAi);
    lobby.myId = peerId;
    lobby.players = [
      { id: peerId, slot: 0, name: lobby.myName || 'Player 1', ready: lobby.myReady, faction: 'PLAYER' },
      ...existingAi,
    ];
    renderLobbyUI();
  },
  onGuestJoined: (peerId) => {
    // Reserve a slot right away; the join message is announced once the guest's 'hello' tells us their real name.
    if (lobby.players.some((p) => p.id === peerId)) return;
    sound.buildComplete();
    let slot = getNextOpenSlot();
    if (slot === -1) {
      // Make room for a real friend by replacing the last AI slot if needed
      const lastAi = [...lobby.players].reverse().find((p) => p.isAi);
      if (!lastAi) return;
      slot = lastAi.slot;
      lobby.players = lobby.players.filter((p) => p.id !== lastAi.id);
    }
    const faction = slot % 2 === 0 ? 'PLAYER' : 'ENEMY';
    const name = `Player ${slot + 1}`;
    lobby.players.push({ id: peerId, slot, name, ready: false, faction });
    // Fallback announcement if the guest never sends 'hello' (e.g. an older client)
    setTimeout(() => {
      const p = lobby.players.find((pl) => pl.id === peerId);
      if (p && !p.announced && lobby.active) {
        p.announced = true;
        appendLobbyChat('', `${p.name} joined the lobby.`, true);
      }
    }, 2500);
    renderLobbyUI();
    broadcastLobbyState();
  },
  onGuestLeft: (peerId) => {
    const leaving = lobby.players.find((p) => p.id === peerId);
    lobby.players = lobby.players.filter((p) => p.id !== peerId);
    if (leaving) {
      if (lobby.active) {
        appendLobbyChat('', `${leaving.name} left.`, true);
        renderLobbyUI();
        broadcastLobbyState();
      } else {
        hud?.pushAlert(`${leaving.name} disconnected.`, 'danger');
      }
    }
  },
  onConnectedToHost: (peerId) => {
    sound.buildComplete();
    lobby.myId = peerId;
    lobby.announcedJoin = false;
    // Immediately announce our presence so Host sends the authoritative full player roster & map!
    net.send({ type: 'hello', name: lobby.myName || '', ready: lobby.myReady });
    setTimeout(() => {
      if (lobby.active && net.role === 'GUEST' && net.connected) {
        net.send({ type: 'hello', name: lobby.myName || '', ready: lobby.myReady });
      }
    }, 800);
    renderLobbyUI();
  },
  onDisconnected: () => {
    if (lobby.active) {
      appendLobbyChat('', 'Host left — reconnecting...', true);
      net.connectSharedLobby().then(() => renderLobbyUI());
    } else {
      hud?.pushAlert('Disconnected from Host.', 'danger');
    }
  },
  onMessage: (msg, fromPeerId) => {
    if (!msg) return;
    if (msg.type === 'lobbyFull') {
      appendLobbyChat('', 'Lobby is full (4/4 players).', true);
    } else if (msg.type === 'lobbyState' && net.role === 'GUEST') {
      lobby.mapId = msg.mapId || lobby.mapId;
      if (Array.isArray(msg.players)) {
        const prevPlayers = lobby.players;
        lobby.players = msg.players.map((p) => ({ ...p, name: cleanPlayerName(p.name) || `Player ${p.slot + 1}` }));
        const me = lobby.players.find((p) => p.id === lobby.myId);
        if (me) {
          // You own your name: if the Host has a stale copy, keep ours on screen and re-send it.
          if (lobby.myName && me.name !== lobby.myName) {
            me.name = lobby.myName;
            net.send({ type: 'playerUpdate', name: lobby.myName, ready: lobby.myReady });
          }
          lobby.myReady = me.ready;
          if (!lobby.announcedJoin) {
            lobby.announcedJoin = true;
            appendLobbyChat('', `You joined the lobby as ${me.name}.`, true);
          } else {
            // Tell guests when other players come and go, by name
            const prevIds = new Set(prevPlayers.map((p) => p.id));
            const nextIds = new Set(lobby.players.map((p) => p.id));
            for (const p of lobby.players) {
              if (!p.isAi && p.id !== lobby.myId && !prevIds.has(p.id)) appendLobbyChat('', `${p.name} joined the lobby.`, true);
            }
            for (const p of prevPlayers) {
              if (!p.isAi && p.id !== lobby.myId && !nextIds.has(p.id)) appendLobbyChat('', `${p.name} left.`, true);
            }
          }
        }
      }
      renderLobbyUI();
    } else if (msg.type === 'hello' && net.role === 'HOST') {
      let p = lobby.players.find((pl) => pl.id === fromPeerId);
      if (!p) {
        let slot = getNextOpenSlot();
        if (slot === -1) {
          const lastAi = [...lobby.players].reverse().find((pl) => pl.isAi);
          if (lastAi) {
            slot = lastAi.slot;
            lobby.players = lobby.players.filter((pl) => pl.id !== lastAi.id);
          }
        }
        if (slot !== -1) {
          const faction = slot % 2 === 0 ? 'PLAYER' : 'ENEMY';
          p = { id: fromPeerId, slot, name: cleanPlayerName(msg.name) || `Player ${slot + 1}`, ready: !!msg.ready, faction };
          lobby.players.push(p);
        }
      } else {
        const nm = cleanPlayerName(msg.name);
        if (nm) p.name = nm;
        p.ready = !!msg.ready;
      }
      if (p && !p.announced) {
        p.announced = true;
        appendLobbyChat('', `${p.name} joined the lobby.`, true);
      }
      renderLobbyUI();
      broadcastLobbyState();
    } else if (msg.type === 'requestMap' && net.role === 'HOST' && msg.mapId) {
      lobby.mapId = msg.mapId;
      if (hud) hud.selectedMapId = lobby.mapId;
      sound.click();
      renderLobbyUI();
      broadcastLobbyState();
    } else if (msg.type === 'playerUpdate' && net.role === 'HOST') {
      const p = lobby.players.find((pl) => pl.id === fromPeerId);
      if (p) {
        p.name = cleanPlayerName(msg.name) || `Player ${p.slot + 1}`;
        p.ready = !!msg.ready;
        sound.click();
        renderLobbyUI();
        broadcastLobbyState();
      }
    } else if (msg.type === 'lobbyChat' && msg.text) {
      if (net.role === 'HOST') {
        // Host stamps the sender's current roster name so chat always matches the player list
        const sender = lobby.players.find((pl) => pl.id === fromPeerId);
        if (sender) msg = { ...msg, senderName: sender.name, slot: sender.slot };
      }
      appendLobbyChat(cleanPlayerName(msg.senderName) || 'Player', String(msg.text).slice(0, 160), false, msg.slot || 0);
      sound.click();
      // Host relays guest chat to all other guests!
      if (net.role === 'HOST') {
        for (const pid of net.conns.keys()) {
          if (pid !== fromPeerId) net.sendTo(pid, msg);
        }
      }
    } else if (msg.type === 'startMatch') {
      lobby.active = false;
      lobbyModal?.classList.add('hidden');
      document.getElementById('map-modal')?.classList.add('hidden');
      sound.stopLobbyMusic();
      startMatch(msg.mapId || 'monrovia', 'jason_schmidt', {
        localFaction: msg.faction || 'ENEMY',
        isMultiplayer: true,
        isGuest: true,
      });
    } else if (msg.type === 'snap' && world?.isGuest) {
      world.applySnapshot(msg);
      hud?.markDirty();
    } else if (msg.type === 'cmd' && world && !world.isGuest) {
      const sender = lobby.players.find((p) => p.id === fromPeerId);
      world.applyRemoteCommand(sender?.faction || 'ENEMY', msg);
    } else if (msg.type === 'chat' && msg.text) {
      appendChatMessage(msg.sender || 'ENEMY', msg.text);
      sound.click();
      if (net.role === 'HOST') {
        for (const pid of net.conns.keys()) {
          if (pid !== fromPeerId) net.sendTo(pid, msg);
        }
      }
    }
  },
});

// Periodic Host -> Guests lobby roster sync pulse so nobody EVER falls out of sync!
setInterval(() => {
  if (lobby.active && net.role === 'HOST' && net.conns.size > 0) {
    broadcastLobbyState();
  }
}, 2500);

// Click offline status line to reconnect immediately
lobbyStatusLine?.addEventListener('click', () => {
  if (net.statusState === 'offline') {
    sound.click();
    net.connectSharedLobby(new URLSearchParams(window.location.search).get('room') || null).then(() => renderLobbyUI());
  }
});

btnCopyInvite?.addEventListener('click', async () => {
  const url = net.getShareUrl();
  const labelEl = document.getElementById('copy-invite-label');
  try {
    await navigator.clipboard.writeText(url);
    const prev = labelEl ? labelEl.textContent : 'Invite Link';
    if (labelEl) labelEl.textContent = 'Copied!';
    setTimeout(() => {
      if (labelEl) labelEl.textContent = prev;
    }, 1800);
    appendLobbyChat('', 'Invite link copied — anyone opening it joins your lobby.', true);
  } catch {
    appendLobbyChat('', url, true);
  }
  sound.click();
});

btnLobbyMusic?.addEventListener('click', () => {
  const on = sound.toggleLobbyMusic();
  document.getElementById('icon-music-on')?.classList.toggle('hidden', !on);
  document.getElementById('icon-music-off')?.classList.toggle('hidden', on);
  btnLobbyMusic.style.opacity = on ? '1' : '0.6';
});

// Auto-kickstart the ridiculous 8-bit lobby song on the user's first click/key in the lobby!
function kickLobbyMusic() {
  if (lobby.active && !sound.muted && !sound.lobbyMusicMuted) {
    sound.startLobbyMusic();
  }
}
window.addEventListener('pointerdown', kickLobbyMusic);
window.addEventListener('touchend', kickLobbyMusic, { passive: true });
window.addEventListener('keydown', kickLobbyMusic);

btnLeaveLobby?.addEventListener('click', () => {
  closeLobbyModal();
});

tabLobbyOnline?.addEventListener('click', async () => {
  if (lobby.mode === 'online') return;
  lobby.mode = 'online';
  sound.click();
  if (net.role === 'SOLO') {
    await net.connectSharedLobby();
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
    lobby.mapId = pill.dataset.map;
    if (hud) hud.selectedMapId = lobby.mapId;
    sound.click();
    renderLobbyUI();
    if (net.role === 'HOST') {
      broadcastLobbyState();
    } else if (net.role === 'GUEST') {
      net.send({ type: 'requestMap', mapId: lobby.mapId });
    }
  });
});

btnLobbyReady?.addEventListener('click', toggleMyReady);

btnLobbyStart?.addEventListener('click', () => {
  if (lobby.mode === 'ai') {
    lobby.active = false;
    lobbyModal?.classList.add('hidden');
    document.getElementById('map-modal')?.classList.add('hidden');
    sound.stopLobbyMusic();
    net.disconnect();
    startMatch(lobby.mapId, 'jason_schmidt', { aiDifficulty: lobby.aiDifficulty });
    return;
  }
  const canHost = net.role === 'HOST' || net.role === 'SOLO';
  const everyoneReady = lobby.players.length >= 2 && lobby.players.every((p) => p.ready);
  if (!canHost || !everyoneReady) return;

  const aiSlots = lobby.players.filter((p) => p.isAi);
  const humanGuests = lobby.players.filter((p) => !p.isAi && p.id !== lobby.myId);
  const rank = { easy: 0, normal: 1, hard: 2 };
  const topAiDiff = aiSlots.reduce(
    (best, p) => ((rank[p.aiDiff] ?? 1) > (rank[best] ?? 1) ? p.aiDiff : best),
    aiSlots[0]?.aiDiff || 'normal'
  );

  lobby.active = false;
  lobbyModal?.classList.add('hidden');
  document.getElementById('map-modal')?.classList.add('hidden');
  sound.stopLobbyMusic();

  if (humanGuests.length === 0) {
    net.disconnect();
    startMatch(lobby.mapId, 'jason_schmidt', { aiDifficulty: topAiDiff });
    return;
  }

  const hasEnemyAi = aiSlots.some((p) => p.faction === 'ENEMY');
  startMatch(lobby.mapId, 'jason_schmidt', {
    localFaction: 'PLAYER',
    isMultiplayer: true,
    isGuest: false,
    hasEnemyAi,
    aiDifficulty: topAiDiff,
  });
  for (const p of humanGuests) {
    net.sendTo(p.id, { type: 'startMatch', mapId: lobby.mapId, faction: p.faction });
  }
});

function sendLobbyChatMessage() {
  if (!lobbyChatInput) return;
  const text = lobbyChatInput.value.trim();
  lobbyChatInput.value = '';
  if (!text) return;
  const me = lobby.players.find((p) => p.id === lobby.myId);
  const senderName = me?.name || lobby.myName;
  const slot = me?.slot || 0;
  appendLobbyChat(senderName, text, false, slot);
  sound.click();
  net.send({ type: 'lobbyChat', senderName, slot, text });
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
  // Crisp Three-Point Outdoor Lighting Rig (sharp key/fill/rim sculpting, zero screen pulsing!)
  const snapStep = (SHADOW_EXTENT * 2) / shadowMapRes;
  const sx = Math.round(camTarget.x / snapStep) * snapStep;
  const sz = Math.round(camTarget.z / snapStep) * snapStep;
  sunLight.target.position.set(sx, 0, sz);
  sunLight.position.set(sx + 48, 82, sz + 40);
  sunLight.target.updateMatrixWorld();

  sunLight.color.setHex(mapConfig.sunColor || 0xfff4df);
  sunLight.intensity = 1.78;
  ambientLight.intensity = 0.78;
  rimLight.intensity = 0.62;
  scene.environmentIntensity = 0.6;
  bloomPass.strength = 0.2;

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

  ai = !world.isMultiplayer || netOpts.hasEnemyAi ? new EnemyAI(world, netOpts.aiDifficulty || 'normal') : null;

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

function handleViewportResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(getOptimalPixelRatio(ultraGfx));
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.setSize(w, h);
  gradePass.uniforms.texel.value.set(1 / w, 1 / h);
  cameraCtrl.setAspect(w / h);
}

window.addEventListener('resize', handleViewportResize);
window.addEventListener('orientationchange', () => setTimeout(handleViewportResize, 120));

// Auto-join the zero-code shared BumCraft Lobby immediately on load!
const params = new URLSearchParams(window.location.search);
const initialMap = MAPS[params.get('map')] ? params.get('map') : 'monrovia';
startMatch(initialMap, 'jason_schmidt');

hud.selectedMapId = initialMap;
lobby.mapId = initialMap;
openLobbyModal('online');
net.connectSharedLobby(params.get('room') || null).then(() => renderLobbyUI());

// Main 60fps Game Loop
let lastTime = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (world && terrain) {
    if (!lobby.active) {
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
  }

  if (ultraGfx) {
    composer.render();
  } else {
    renderer.render(scene, cameraCtrl.camera);
  }
}
requestAnimationFrame(animate);
