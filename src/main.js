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

// WebRTC PeerJS 1P Solo <-> 2P Head-to-Head Multiplayer & Telegram Invite wiring
const mpStatusEl = document.getElementById('mp-status');
const btnHostMp = document.getElementById('btn-host-mp');
const btnCopyInvite = document.getElementById('btn-copy-invite');

const net = new MultiplayerManager({
  onStatus: (status) => {
    if (mpStatusEl) mpStatusEl.textContent = status;
  },
  onPeerConnected: (role) => {
    if (role === 'HOST') {
      const mapId = hud ? hud.selectedMapId : 'monrovia';
      document.getElementById('map-modal')?.classList.add('hidden');
      startMatch(mapId, hud?.selectedHeroId || 'jason_schmidt', {
        localFaction: 'PLAYER',
        isMultiplayer: true,
        isGuest: false,
      });
      net.send({ type: 'start2p', mapId });
      hud?.pushAlert('Player 2 joined from Telegram! 2-Player PvP Match started!', 'gold');
    }
  },
  onPeerDisconnected: () => {
    hud?.pushAlert('Player 2 disconnected.', 'danger');
  },
  onMessage: (msg) => {
    if (!msg) return;
    if (msg.type === 'start2p') {
      document.getElementById('map-modal')?.classList.add('hidden');
      startMatch(msg.mapId || 'monrovia', 'jason_schmidt', {
        localFaction: 'ENEMY',
        isMultiplayer: true,
        isGuest: true,
      });
      hud?.pushAlert('Connected as Player 2! Build your NE 7-Eleven turf and crush Player 1!', 'gold');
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

btnHostMp.addEventListener('click', async () => {
  const ok = await net.hostRoom(hud.selectedMapId);
  if (ok) {
    btnCopyInvite.classList.remove('hidden');
  }
});

btnCopyInvite.addEventListener('click', async () => {
  const url = net.getInviteUrl(hud.selectedMapId);
  try {
    await navigator.clipboard.writeText(url);
    mpStatusEl.textContent = `Copied 2-Player invite link! Send it to your friend: ${url}`;
  } catch {
    mpStatusEl.textContent = `Invite link: ${url}`;
  }
});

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

  ai = world.isMultiplayer ? null : new EnemyAI(world);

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
  net.joinRoom(params.get('room'));
}

hud.openSetupModal(true);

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
