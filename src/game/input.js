import * as THREE from 'three';
import { BUILDING_TYPES, HERO_SPELLS, UNIT_TYPES } from '../data/roster.js?v=16';
import { createBuildingMesh } from '../engine/meshes.js?v=20';
import { sound } from '../engine/audio.js?v=21';

// Full Classic Warcraft III Mouse & Keyboard Controller
export class InputController {
  constructor(canvas, cameraCtrl, world, hud) {
    this.canvas = canvas;
    this.cameraCtrl = cameraCtrl;
    this.world = world;
    this.hud = hud;

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();

    this.selected = []; // up to 12 units OR 1 building
    this.subgroupIndex = 0;
    this.controlGroups = {}; // 1..9 -> array of entities
    this.lastGroupTap = { key: null, time: 0 };
    this.lastHeroTap = 0;
    this.lastClickInfo = { entityId: null, time: 0 };
    this.idleWorkerCycle = 0;
    this.hqCycle = 0;

    // Classic WC3 command modes: null | 'attackMove' | 'move' | 'patrol' | 'gather' | 'repair' | 'build' | 'spell'
    this.commandMode = null;
    this.commandSubmenu = null; // null | 'build' | 'heroSkills'
    this.pendingBuildType = null;
    this.pendingSpellId = null;

    this.altPressed = false;
    this.shiftPressed = false;

    // Drag-box marquee state
    this.dragging = false;
    this.dragStart = { x: 0, y: 0 };
    this.dragCurrent = { x: 0, y: 0 };
    this.marqueeEl = document.getElementById('marquee-box');
    this.containerEl = document.getElementById('game-container');

    // 3D translucent Building Placement Ghost + Click-and-Drag Wall Line Ghosts
    this.ghostMesh = null;
    this.ghostPos = new THREE.Vector3();
    this.ghostRotation = 0;
    this.ghostValid = false;
    this.lastPointer = { x: window.innerWidth / 2, y: window.innerHeight / 2 };

    this.wallDragging = false;
    this.wallDragStart = null;
    this.wallDragSegments = [];
    this.wallDragGhosts = [];

    // Cross-platform Touch Gesture State (PC mouse/keyboard remains 100% primary & untouched)
    this.lastTouchTime = 0;
    this.touchBoxMode = false;
    this.lastArmyTap = 0;
    this.touchState = {
      active: false,
      wasMultiTouch: false,
      mode: 'idle', // 'idle' | 'pan' | 'marquee' | 'pinch' | 'buildGhost'
      startX: 0,
      startY: 0,
      lastX: 0,
      lastY: 0,
      startTime: 0,
      moved: false,
      holdReadyForBox: false,
      holdTimer: null,
      pinchDist: 0,
      pinchMidX: 0,
      pinchMidY: 0,
    };

    this.bindEvents();
  }

  setWorld(world) {
    this.clearGhost();
    this.world = world;
    this.selected = [];
    this.controlGroups = {};
    this.commandMode = null;
    this.commandSubmenu = null;
    this.subgroupIndex = 0;
  }

  bindEvents() {
    this.onMouseDown = this.handleMouseDown.bind(this);
    this.onMouseMove = this.handleMouseMove.bind(this);
    this.onMouseUp = this.handleMouseUp.bind(this);
    this.onContextMenu = (e) => e.preventDefault();
    this.onWheel = (e) => {
      if (e.target === this.canvas) {
        this.cameraCtrl.handleWheel(e.deltaY);
      }
    };
    this.onKeyDown = this.handleKeyDown.bind(this);
    this.onKeyUp = this.handleKeyUp.bind(this);
    this.onMouseLeave = () => {
      this.cameraCtrl.mouseInWindow = false;
    };

    this.canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('mouseleave', this.onMouseLeave);

    // Multi-touch listeners for Smartphones, Tablets & 2-in-1 Touchscreens
    this.onTouchStart = this.handleTouchStart.bind(this);
    this.onTouchMove = this.handleTouchMove.bind(this);
    this.onTouchEnd = this.handleTouchEnd.bind(this);
    this.canvas.addEventListener('touchstart', this.onTouchStart, { passive: false });
    this.canvas.addEventListener('touchmove', this.onTouchMove, { passive: false });
    this.canvas.addEventListener('touchend', this.onTouchEnd, { passive: false });
    this.canvas.addEventListener('touchcancel', this.onTouchEnd, { passive: false });
    this.bindTouchQuickBar();
  }

  bindTouchQuickBar() {
    const markTouch = () => document.body.classList.add('is-touch');
    window.addEventListener('touchstart', markTouch, { once: true, passive: true });

    const btnBox = document.getElementById('btn-touch-box');
    const btnArmy = document.getElementById('btn-touch-army');
    const btnHq = document.getElementById('btn-touch-hq');
    const btnRotate = document.getElementById('btn-touch-rotate');
    const btnChat = document.getElementById('btn-touch-chat');
    const btnCancel = document.getElementById('btn-touch-cancel');

    btnBox?.addEventListener('click', () => {
      this.touchBoxMode = !this.touchBoxMode;
      if (this.touchBoxMode) this.cancelMode();
      sound.click();
      this.hud.markDirty();
    });

    btnArmy?.addEventListener('click', () => {
      const mine = this.world.localFaction;
      const combat = this.world.units.filter(
        (u) => u.alive && u.faction === mine && !u.type.isWorker
      );
      const pool = combat.length > 0
        ? combat
        : this.world.units.filter((u) => u.alive && u.faction === mine);
      if (pool.length > 0) {
        this.setSelection(pool);
        const now = performance.now();
        if (now - this.lastArmyTap < 380) {
          this.cameraCtrl.focusOn(this.selected[0].x, this.selected[0].z);
        }
        this.lastArmyTap = now;
        sound.click();
      }
    });

    btnHq?.addEventListener('click', () => {
      const mine = this.world.localFaction;
      const hqs = this.world.buildings.filter((b) => b.alive && b.faction === mine && b.typeId === 'crew_hq');
      if (hqs.length > 0) {
        const hq = hqs[this.hqCycle % hqs.length];
        this.hqCycle++;
        this.setSelection([hq]);
        this.cameraCtrl.focusOn(hq.x, hq.z);
        sound.click();
      }
    });

    btnRotate?.addEventListener('click', () => {
      this.rotateGhost(-Math.PI / 4);
    });

    btnChat?.addEventListener('click', () => {
      const chatWrap = document.getElementById('chat-input-wrap');
      const chatInput = document.getElementById('chat-input');
      if (chatWrap && chatInput) {
        chatWrap.classList.toggle('hidden');
        if (!chatWrap.classList.contains('hidden')) chatInput.focus();
        sound.click();
      }
    });

    btnCancel?.addEventListener('click', () => {
      if (this.touchBoxMode) {
        this.touchBoxMode = false;
      } else if (this.commandMode) {
        this.cancelMode();
      } else if (this.commandSubmenu) {
        this.commandSubmenu = null;
      } else {
        this.setSelection([]);
      }
      sound.click();
      this.hud.markDirty();
    });
  }

  rotateGhost(delta = -Math.PI / 4) {
    if (this.commandMode !== 'build') return;
    this.ghostRotation = (this.ghostRotation + delta + Math.PI * 2) % (Math.PI * 2);
    if (this.ghostMesh) this.ghostMesh.rotation.y = this.ghostRotation;
    this.updateGhostAtPointer(this.lastPointer.x, this.lastPointer.y);
    sound.click();
    this.hud.markDirty();
  }

  // === SELECTION HELPERS ===
  cleanSelection() {
    this.selected = this.selected.filter((e) => e && e.alive);
    for (const k of Object.keys(this.controlGroups)) {
      this.controlGroups[k] = this.controlGroups[k].filter((e) => e && e.alive);
      if (this.controlGroups[k].length === 0) delete this.controlGroups[k];
    }
  }

  setSelection(entities) {
    for (const prev of this.selected) {
      if (prev.mesh?.userData.selectionRing) prev.mesh.userData.selectionRing.visible = false;
      prev.selected = false;
    }

    // Classic WC3 rule: if local player units are included, prioritize them (up to 12, Hero first!)
    const mine = this.world.localFaction;
    let next = entities.filter((e) => e && e.alive);
    const playerUnits = next.filter((e) => e.kind === 'unit' && e.faction === mine);
    if (playerUnits.length > 0) {
      playerUnits.sort((a, b) => (a.type.sortPriority || 9) - (b.type.sortPriority || 9));
      next = playerUnits.slice(0, 12);
    } else if (next.length > 1) {
      next = [next[0]];
    }

    this.selected = next;
    this.subgroupIndex = 0;
    this.commandSubmenu = null;
    this.cancelMode();

    for (const e of this.selected) {
      e.selected = true;
      e.selectPop = 1.0;
      if (e.mesh?.userData.selectionRing) e.mesh.userData.selectionRing.visible = true;
      this.world.spawnSelectionPop(e);
    }
    // Play crisp tactile selection pop + spoken character voice line on selection!
    const lead = this.selected[0];
    if (lead) {
      sound.selectPop(!!lead.type?.isHero);
      if (lead.kind === 'unit' && lead.faction === mine) {
        sound.playUnitVoice(lead, 'select', this.world.mapConfig.name);
      }
    }
    this.hud.markDirty();
  }

  getSubgroups() {
    const groups = [];
    const seen = new Map();
    for (const e of this.selected) {
      if (!seen.has(e.typeId)) {
        const arr = [];
        seen.set(e.typeId, arr);
        groups.push({ typeId: e.typeId, entities: arr });
      }
      seen.get(e.typeId).push(e);
    }
    return groups;
  }

  getActiveSubgroup() {
    const groups = this.getSubgroups();
    if (groups.length === 0) return [];
    const idx = this.subgroupIndex % groups.length;
    return groups[idx].entities;
  }

  getPrimarySelected() {
    const sub = this.getActiveSubgroup();
    return sub[0] || this.selected[0] || null;
  }

  // === COMMAND MODES & BUILDING GHOST ===
  setMode(mode, extra = null) {
    this.cancelMode();
    this.commandMode = mode;
    if (mode === 'build') {
      this.pendingBuildType = extra;
      this.touchBoxMode = false;
      if (!BUILDING_TYPES[extra]?.isWall) this.ghostRotation = 0;
      this.createGhost(extra);
      // Position initial ghost cleanly at screen center on touch devices so it is immediately visible
      if (this.cameraCtrl.touchActive) {
        const cx = window.innerWidth * 0.5;
        const cy = window.innerHeight * 0.42;
        this.lastPointer.x = cx;
        this.lastPointer.y = cy;
        this.updateGhostAtPointer(cx, cy);
      }
      if (BUILDING_TYPES[extra]?.isWall) {
        this.world.notify(
          this.cameraCtrl.touchActive
            ? 'Drag on the ground to build a Chain-Link Fence! (Tap ↻ Rotate or ✕ when done)'
            : 'Click & Drag to build a continuous Chain-Link Fence! (R to rotate single fence • Right-Click or Esc when done)',
          'info'
        );
      }
    } else if (mode === 'spell') {
      this.pendingSpellId = extra;
      this.containerEl.classList.add('cursor-spell');
    } else if (mode === 'attackMove' || mode === 'patrol' || mode === 'move') {
      this.containerEl.classList.add('cursor-attack');
    }
    this.hud.markDirty();
  }

  cancelMode() {
    this.commandMode = null;
    this.pendingBuildType = null;
    this.pendingSpellId = null;
    this.containerEl.classList.remove('cursor-attack', 'cursor-spell');
    this.clearGhost();
  }

  createGhost(typeId) {
    this.clearGhost();
    const bType = BUILDING_TYPES[typeId];
    if (!bType) return;
    const mesh = createBuildingMesh(bType);
    mesh.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = false;
        c.material = c.material.clone();
        c.material.transparent = true;
        c.material.opacity = 0.55;
      }
    });
    this.world.group.add(mesh);
    this.ghostMesh = mesh;
  }

  clearGhost() {
    if (this.ghostMesh) {
      this.world.group.remove(this.ghostMesh);
      this.ghostMesh = null;
    }
    this.clearWallDragGhosts();
    this.wallDragging = false;
    this.wallDragStart = null;
    this.wallDragSegments = [];
  }

  clearWallDragGhosts() {
    for (const g of this.wallDragGhosts) {
      this.world.group.remove(g);
    }
    this.wallDragGhosts = [];
  }

  makeGhostMesh(typeId) {
    const bType = BUILDING_TYPES[typeId];
    const mesh = createBuildingMesh(bType);
    mesh.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = false;
        c.material = c.material.clone();
        c.material.transparent = true;
        c.material.opacity = 0.55;
      }
    });
    return mesh;
  }

  findNearestFencePost(wx, wz, maxDist = 2.0) {
    const half = 1.09;
    let best = null;
    let bestD = maxDist;
    for (const b of this.world.buildings) {
      if (!b.alive || !b.type.isWall) continue;
      const hx = Math.cos(b.rotationY || 0) * half;
      const hz = -Math.sin(b.rotationY || 0) * half;
      const posts = [
        { x: b.x + hx, z: b.z + hz },
        { x: b.x - hx, z: b.z - hz },
      ];
      for (const p of posts) {
        const d = Math.hypot(wx - p.x, wz - p.z);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
    }
    return best;
  }

  updateWallDragPreview(clientX, clientY) {
    if (!this.wallDragging || !this.wallDragStart || !this.pendingBuildType) return;
    const pt = this.raycastGround(clientX, clientY);
    if (!pt) return;

    if (this.ghostMesh) this.ghostMesh.visible = false;
    this.clearWallDragGhosts();

    const wallStep = 2.18;
    const half = wallStep * 0.5;
    const sx = this.wallDragStart.x;
    const sz = this.wallDragStart.z;
    const fromPost = !!this.wallDragStart.isPost;
    const dx = pt.x - sx;
    const dz = pt.z - sz;
    const totalDist = Math.hypot(dx, dz);

    let rotY = this.ghostRotation;
    let count = 1;
    let ux = Math.cos(rotY);
    let uz = -Math.sin(rotY);

    if (totalDist >= 0.9) {
      // Snap drag direction cleanly to 15° or free angle; exact vector connects corners seamlessly!
      rotY = -Math.atan2(dz, dx);
      ux = dx / totalDist;
      uz = dz / totalDist;
      count = Math.min(24, Math.max(1, Math.floor((totalDist + (fromPost ? 0.3 : half)) / wallStep) + (fromPost ? 0 : 1)));
      if (fromPost) count = Math.min(24, Math.max(1, Math.round(totalDist / wallStep)));
    }

    const bType = BUILDING_TYPES[this.pendingBuildType];
    const res = this.world.resources[this.world.localFaction] || this.world.resources.PLAYER;
    let remGold = res.gold;
    let remLumber = res.lumber;

    const segments = [];
    for (let i = 0; i < count; i++) {
      // When starting from an existing corner post, offset by +half so the first fence post locks directly onto the corner!
      const offset = fromPost ? half + i * wallStep : i * wallStep;
      const x = sx + ux * offset;
      const z = sz + uz * offset;
      const y = this.world.terrain.getHeight(x, z);
      const spotOk = this.world.canPlaceBuilding(this.pendingBuildType, x, z);
      const affordOk = remGold >= bType.goldCost && remLumber >= bType.lumberCost;
      const valid = spotOk && affordOk;
      if (valid) {
        remGold -= bType.goldCost;
        remLumber -= bType.lumberCost;
      }
      segments.push({ x, y, z, rotY, valid });

      const g = this.makeGhostMesh(this.pendingBuildType);
      g.position.set(x, y, z);
      g.rotation.y = rotY;
      const tint = valid ? 0x3dff7a : 0xff3b3b;
      g.traverse((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(tint);
          c.material.emissiveIntensity = 0.58;
        }
      });
      this.world.group.add(g);
      this.wallDragGhosts.push(g);
    }

    this.wallDragSegments = segments;
  }

  finishWallDrag() {
    this.wallDragging = false;
    const validSegs = this.wallDragSegments.filter((s) => s.valid);
    this.clearWallDragGhosts();
    this.wallDragSegments = [];
    this.wallDragStart = null;
    if (this.ghostMesh) this.ghostMesh.visible = true;

    if (validSegs.length === 0) return;

    const mine = this.world.localFaction;
    const workers = this.selected.filter((e) => e.kind === 'unit' && e.faction === mine && e.type.isWorker);
    if (workers.length === 0) return;

    // Remember the dragged angle for easy follow-up corners, and queue every wall segment onto your Can Collectors!
    this.ghostRotation = validSegs[0].rotY;
    let placed = 0;
    validSegs.forEach((seg, idx) => {
      const w = workers[idx % workers.length];
      // If worker is already building a Fence line, auto-queue the next dragged side seamlessly even without Shift!
      const alreadyBuildingFence = w.order && w.order.type === 'build' && w.order.target?.type?.isWall;
      const shouldQueue = this.shiftPressed || idx >= workers.length || alreadyBuildingFence;
      if (this.world.isGuest && this.sendNetCmd) {
        this.sendNetCmd({
          type: 'cmd',
          action: 'build',
          workerId: w.id,
          bldgType: this.pendingBuildType,
          x: seg.x,
          z: seg.z,
          queue: shouldQueue,
          rotY: seg.rotY,
        });
        placed++;
      } else {
        const bldg = this.world.startConstruction(
          w,
          this.pendingBuildType,
          seg.x,
          seg.z,
          shouldQueue,
          seg.rotY
        );
        if (bldg) placed++;
      }
    });

    if (placed > 0) {
      sound.playUnitVoice(workers[0], 'build', this.world.mapConfig.name);
      if (placed > 1) {
        this.world.notify(`Queued ${placed} Chain-Link Fence sections! Can Collector will build them continuously.`, 'gold');
      }
      this.hud.markDirty();
    }
  }

  updateGhostAtPointer(clientX, clientY) {
    if (!this.ghostMesh || !this.pendingBuildType) return;
    const pt = this.raycastGround(clientX, clientY);
    if (!pt) return;

    const isWall = !!BUILDING_TYPES[this.pendingBuildType]?.isWall;
    let gx = Math.round(pt.x);
    let gz = Math.round(pt.z);

    if (isWall) {
      // Corner-post magnetic snapping: locks new Fence's end-post directly onto any nearby existing Fence post at ANY angle (straight, 45°, 90°)!
      const half = 1.09;
      const post = this.findNearestFencePost(pt.x, pt.z, 2.2);
      if (post) {
        const hx = Math.cos(this.ghostRotation) * half;
        const hz = -Math.sin(this.ghostRotation) * half;
        // Pick the side of the corner post closest to the user's cursor
        const c1 = { x: post.x + hx, z: post.z + hz };
        const c2 = { x: post.x - hx, z: post.z - hz };
        const d1 = Math.hypot(pt.x - c1.x, pt.z - c1.z);
        const d2 = Math.hypot(pt.x - c2.x, pt.z - c2.z);
        const chosen = d1 <= d2 ? c1 : c2;
        gx = chosen.x;
        gz = chosen.z;
      } else {
        gx = Math.round(pt.x * 2) / 2;
        gz = Math.round(pt.z * 2) / 2;
      }
    }

    const gy = this.world.terrain.getHeight(gx, gz);
    this.ghostPos.set(gx, gy, gz);
    this.ghostMesh.position.copy(this.ghostPos);
    this.ghostMesh.rotation.y = this.ghostRotation;
    this.ghostValid = this.world.canPlaceBuilding(this.pendingBuildType, gx, gz);

    const tint = this.ghostValid ? 0x3dff7a : 0xff3b3b;
    this.ghostMesh.traverse((c) => {
      if (c.isMesh && c.material.emissive) {
        c.material.emissive.setHex(tint);
        c.material.emissiveIntensity = 0.55;
      }
    });
  }

  // === RAYCASTING ===
  raycastGround(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.cameraCtrl.camera);
    const hits = this.raycaster.intersectObject(this.world.terrain.groundMesh, false);
    return hits.length > 0 ? hits[0].point : null;
  }

  pickTargetAt(clientX, clientY, touchPad = 0) {
    const groundPt = this.raycastGround(clientX, clientY);
    if (!groundPt) return { kind: 'none' };

    // Check dropped items first
    for (const drop of this.world.itemDrops) {
      if (!drop.alive || !drop.mesh.visible) continue;
      if (Math.hypot(drop.x - groundPt.x, drop.z - groundPt.z) < 1.6 + touchPad * 0.8) {
        return { kind: 'item', entity: drop, point: groundPt };
      }
    }

    // Check units (closest within generous picking radius)
    let bestUnit = null;
    let bestD = 2.0 + touchPad;
    for (const u of this.world.units) {
      if (!u.alive || !u.mesh.visible) continue;
      const d = Math.hypot(u.x - groundPt.x, u.z - groundPt.z);
      if (d < u.radius + 1.0 + touchPad && d < bestD) {
        bestD = d;
        bestUnit = u;
      }
    }
    if (bestUnit) return { kind: 'unit', entity: bestUnit, point: groundPt };

    // Check buildings
    for (const b of this.world.buildings) {
      if (!b.alive || !b.mesh.visible) continue;
      if (Math.hypot(b.x - groundPt.x, b.z - groundPt.z) < b.radius + 0.8 + touchPad * 0.5) {
        return { kind: 'building', entity: b, point: groundPt };
      }
    }

    // Check Gold Mines (Cash ATMs)
    for (const m of this.world.goldMines) {
      if (m.gold <= 0) continue;
      if (Math.hypot(m.x - groundPt.x, m.z - groundPt.z) < m.radius + 0.9 + touchPad * 0.6) {
        return { kind: 'mine', entity: m, point: groundPt };
      }
    }

    // Check Trees (Timber / Scrap)
    for (const t of this.world.terrain.trees) {
      if (!t.alive) continue;
      if (Math.hypot(t.x - groundPt.x, t.z - groundPt.z) < 1.65 + touchPad * 0.75) {
        return { kind: 'tree', entity: t, point: groundPt };
      }
    }

    return { kind: 'ground', point: groundPt };
  }

  // === TOUCH GESTURE HANDLERS (SMARTPHONES & TABLETS) ===
  clearTouchHoldTimer() {
    if (this.touchState.holdTimer) {
      clearTimeout(this.touchState.holdTimer);
      this.touchState.holdTimer = null;
    }
  }

  handleTouchStart(e) {
    if (!this.world || !this.world.terrain) return;
    e.preventDefault();
    document.getElementById('hud-tooltip')?.classList.add('hidden');
    this.lastTouchTime = performance.now();
    this.cameraCtrl.touchActive = true;
    this.cameraCtrl.mouseInWindow = false;
    this.clearTouchHoldTimer();

    if (e.touches.length >= 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      this.touchState.active = true;
      this.touchState.wasMultiTouch = true;
      this.touchState.mode = 'pinch';
      this.touchState.pinchDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      this.touchState.pinchMidX = (t0.clientX + t1.clientX) * 0.5;
      this.touchState.pinchMidY = (t0.clientY + t1.clientY) * 0.5;
      this.marqueeEl.style.display = 'none';
      if (this.wallDragging) {
        this.clearWallDragGhosts();
        this.wallDragging = false;
        this.wallDragStart = null;
        this.wallDragSegments = [];
      }
      return;
    }

    const t = e.touches[0];
    if (!t) return;
    this.lastPointer.x = t.clientX;
    this.lastPointer.y = t.clientY;

    this.touchState.active = true;
    this.touchState.wasMultiTouch = false;
    this.touchState.startX = t.clientX;
    this.touchState.startY = t.clientY;
    this.touchState.lastX = t.clientX;
    this.touchState.lastY = t.clientY;
    this.touchState.startTime = performance.now();
    this.touchState.moved = false;
    this.touchState.holdReadyForBox = false;

    // 1. Continuous Fence drag-building on touch!
    if (this.commandMode === 'build' && BUILDING_TYPES[this.pendingBuildType]?.isWall) {
      const pt = this.raycastGround(t.clientX, t.clientY);
      if (pt) {
        const post = this.findNearestFencePost(pt.x, pt.z, 2.5);
        this.updateGhostAtPointer(t.clientX, t.clientY);
        this.wallDragging = true;
        this.wallDragStart = post
          ? { x: post.x, z: post.z, isPost: true }
          : { x: this.ghostPos.x, z: this.ghostPos.z, isPost: false };
        this.updateWallDragPreview(t.clientX, t.clientY);
      }
      this.touchState.mode = 'wall';
      return;
    }

    // 2. Building placement preview drag on touch!
    if (this.commandMode === 'build' && this.pendingBuildType) {
      this.touchState.mode = 'buildGhost';
      this.updateGhostAtPointer(t.clientX, t.clientY);
      return;
    }

    // 3. Explicit Box-Select toggle active
    if (this.touchBoxMode) {
      this.touchState.mode = 'marquee';
      return;
    }

    // 4. Default 1-finger: quick drag pans camera; holding stationary ~250ms unlocks drag-box marquee!
    this.touchState.mode = 'idle';
    this.touchState.holdTimer = setTimeout(() => {
      if (this.touchState.active && !this.touchState.moved && !this.touchState.wasMultiTouch && !this.commandMode) {
        this.touchState.holdReadyForBox = true;
      }
    }, 250);
  }

  handleTouchMove(e) {
    if (!this.world || !this.world.terrain) return;
    e.preventDefault();
    this.lastTouchTime = performance.now();

    if (e.touches.length >= 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const midX = (t0.clientX + t1.clientX) * 0.5;
      const midY = (t0.clientY + t1.clientY) * 0.5;

      if (this.touchState.mode === 'pinch' && this.touchState.pinchDist > 8 && dist > 8) {
        this.cameraCtrl.pinchZoom(dist / this.touchState.pinchDist);
        this.cameraCtrl.panByScreenDelta(midX - this.touchState.pinchMidX, midY - this.touchState.pinchMidY);
      }
      this.touchState.mode = 'pinch';
      this.touchState.wasMultiTouch = true;
      this.touchState.pinchDist = dist;
      this.touchState.pinchMidX = midX;
      this.touchState.pinchMidY = midY;
      return;
    }

    const t = e.touches[0];
    if (!t || this.touchState.wasMultiTouch) return;
    this.lastPointer.x = t.clientX;
    this.lastPointer.y = t.clientY;

    if (this.wallDragging) {
      this.updateWallDragPreview(t.clientX, t.clientY);
      return;
    }

    if (this.touchState.mode === 'buildGhost' && this.commandMode === 'build') {
      this.updateGhostAtPointer(t.clientX, t.clientY);
      this.touchState.lastX = t.clientX;
      this.touchState.lastY = t.clientY;
      return;
    }

    const totalDist = Math.hypot(t.clientX - this.touchState.startX, t.clientY - this.touchState.startY);
    if (!this.touchState.moved && totalDist > 10) {
      this.touchState.moved = true;
      this.clearTouchHoldTimer();
      if (this.touchState.mode === 'idle') {
        this.touchState.mode = this.touchState.holdReadyForBox ? 'marquee' : 'pan';
      }
    }

    if (this.touchState.mode === 'marquee' && this.touchState.moved) {
      const left = Math.min(this.touchState.startX, t.clientX);
      const top = Math.min(this.touchState.startY, t.clientY);
      const width = Math.abs(t.clientX - this.touchState.startX);
      const height = Math.abs(t.clientY - this.touchState.startY);
      this.marqueeEl.style.display = 'block';
      this.marqueeEl.style.left = `${left}px`;
      this.marqueeEl.style.top = `${top}px`;
      this.marqueeEl.style.width = `${width}px`;
      this.marqueeEl.style.height = `${height}px`;
    } else if (this.touchState.mode === 'pan') {
      const dx = t.clientX - this.touchState.lastX;
      const dy = t.clientY - this.touchState.lastY;
      this.cameraCtrl.panByScreenDelta(dx, dy);
    }

    this.touchState.lastX = t.clientX;
    this.touchState.lastY = t.clientY;
  }

  handleTouchEnd(e) {
    if (!this.world || !this.world.terrain) return;
    e.preventDefault();
    this.lastTouchTime = performance.now();
    this.clearTouchHoldTimer();

    // Still 1+ fingers down (e.g., lifted 2nd finger after pinch) -> wait until all fingers lift
    if (e.touches.length > 0) {
      if (e.touches.length === 1) {
        this.touchState.lastX = e.touches[0].clientX;
        this.touchState.lastY = e.touches[0].clientY;
      }
      return;
    }

    this.marqueeEl.style.display = 'none';

    if (this.wallDragging) {
      this.finishWallDrag();
      this.touchState.active = false;
      this.touchState.mode = 'idle';
      return;
    }

    if (this.touchState.wasMultiTouch) {
      this.touchState.active = false;
      this.touchState.wasMultiTouch = false;
      this.touchState.mode = 'idle';
      return;
    }

    const endX = this.touchState.lastX;
    const endY = this.touchState.lastY;

    if (this.touchState.mode === 'buildGhost' && this.commandMode === 'build') {
      this.updateGhostAtPointer(endX, endY);
      if (this.ghostValid) {
        this.executeTargetedLeftClick(endX, endY);
      }
      this.touchState.active = false;
      this.touchState.mode = 'idle';
      return;
    }

    if (this.touchState.mode === 'marquee' && this.touchState.moved) {
      this.selectInMarquee(
        Math.min(this.touchState.startX, endX),
        Math.min(this.touchState.startY, endY),
        Math.max(this.touchState.startX, endX),
        Math.max(this.touchState.startY, endY)
      );
      this.touchBoxMode = false;
      this.hud.markDirty();
      this.touchState.active = false;
      this.touchState.mode = 'idle';
      return;
    }

    if (!this.touchState.moved) {
      const heldMs = performance.now() - this.touchState.startTime;
      if (this.commandMode) {
        this.executeTargetedLeftClick(endX, endY, 1.05);
      } else if (heldMs >= 360 && this.selected.length > 0) {
        // Stationary long-press acts as explicit Right-Click (repair friendly buildings, set rally, etc.)
        this.issueSmartRightClick(endX, endY, 1.05);
      } else {
        this.handleTouchTap(endX, endY);
      }
    }

    this.touchState.active = false;
    this.touchState.mode = 'idle';
  }

  handleTouchTap(clientX, clientY) {
    this.cleanSelection();
    const mine = this.world.localFaction;
    const pick = this.pickTargetAt(clientX, clientY, 1.05);
    if (pick.kind === 'none') return;

    const selectedUnits = this.selected.filter((e) => e.kind === 'unit' && e.faction === mine);
    const workers = selectedUnits.filter((u) => u.type.isWorker);
    const healers = selectedUnits.filter((u) => u.type.isHealer);

    // 1. Tapping a friendly unit -> heal if wounded & healer selected, else select (double-tap selects same type!)
    if (pick.kind === 'unit' && pick.entity.faction === mine) {
      if (healers.length > 0 && !healers.includes(pick.entity) && pick.entity.hp < pick.entity.maxHp) {
        this.issueSmartRightClick(clientX, clientY, 1.05);
        return;
      }
      this.selectSingleAt(clientX, clientY, 1.05);
      return;
    }

    // 2. Tapping a friendly building -> finish construction if workers selected & unfinished, else select building!
    if (pick.kind === 'building' && pick.entity.faction === mine) {
      if (workers.length > 0 && !pick.entity.constructed) {
        this.issueSmartRightClick(clientX, clientY, 1.05);
        return;
      }
      this.selectSingleAt(clientX, clientY, 1.05);
      return;
    }

    // 3. Friendly units selected -> Smart Command (Attack rival, Gather Cans/Papers, Pick up Item, or Move)!
    if (selectedUnits.length > 0) {
      this.issueSmartRightClick(clientX, clientY, 1.05);
      return;
    }

    // 4. Friendly production building selected -> tapping Dumpster, Newspapers, or Ground sets Rally Point!
    if (
      this.selected.length === 1 &&
      this.selected[0].kind === 'building' &&
      this.selected[0].faction === mine &&
      (this.selected[0].type.trains || []).length > 0 &&
      (pick.kind === 'mine' || pick.kind === 'tree' || pick.kind === 'ground')
    ) {
      this.issueSmartRightClick(clientX, clientY, 1.05);
      return;
    }

    // 5. Nothing friendly selected -> inspect tapped entity or clear selection
    this.selectSingleAt(clientX, clientY, 1.05);
  }

  // === MOUSE HANDLERS ===
  handleMouseDown(e) {
    if (performance.now() - this.lastTouchTime < 480) return;
    this.cameraCtrl.touchActive = false;
    // Middle-mouse drag camera pan
    if (e.button === 1) {
      this.cameraCtrl.middleDragging = true;
      this.cameraCtrl.lastMidX = e.clientX;
      this.cameraCtrl.lastMidY = e.clientY;
      e.preventDefault();
      return;
    }

    if (e.button === 2) {
      // Right-click cancels active target/build mode OR issues classic Smart Command!
      if (this.commandMode) {
        this.cancelMode();
        this.hud.markDirty();
        return;
      }
      this.issueSmartRightClick(e.clientX, e.clientY);
      return;
    }

    if (e.button === 0) {
      // Click-and-Drag Continuous Fence Building (anchors cleanly to existing corner posts at ANY angle!)
      if (this.commandMode === 'build' && BUILDING_TYPES[this.pendingBuildType]?.isWall) {
        const pt = this.raycastGround(e.clientX, e.clientY);
        if (!pt) return;
        const post = this.findNearestFencePost(pt.x, pt.z, 2.2);
        this.updateGhostAtPointer(e.clientX, e.clientY);
        this.wallDragging = true;
        this.wallDragStart = post
          ? { x: post.x, z: post.z, isPost: true }
          : { x: this.ghostPos.x, z: this.ghostPos.z, isPost: false };
        this.updateWallDragPreview(e.clientX, e.clientY);
        return;
      }
      // If in targeted command mode (Attack-Move, Build, Spell, etc.)
      if (this.commandMode) {
        this.executeTargetedLeftClick(e.clientX, e.clientY);
        return;
      }
      // Begin left-click / drag-box selection
      this.dragging = true;
      this.dragStart = { x: e.clientX, y: e.clientY };
      this.dragCurrent = { x: e.clientX, y: e.clientY };
    }
  }

  handleMouseMove(e) {
    if (performance.now() - this.lastTouchTime < 480) return;
    this.cameraCtrl.touchActive = false;
    this.lastPointer.x = e.clientX;
    this.lastPointer.y = e.clientY;
    this.cameraCtrl.mouseInWindow = true;
    this.cameraCtrl.mouseX = e.clientX / window.innerWidth;
    this.cameraCtrl.mouseY = e.clientY / window.innerHeight;
    this.cameraCtrl.mouseClientY = e.clientY;

    if (this.cameraCtrl.middleDragging) {
      const dx = e.clientX - this.cameraCtrl.lastMidX;
      const dz = e.clientY - this.cameraCtrl.lastMidY;
      this.cameraCtrl.lastMidX = e.clientX;
      this.cameraCtrl.lastMidY = e.clientY;
      this.cameraCtrl.panByScreenDelta(dx, dz);
      return;
    }

    if (this.wallDragging) {
      this.updateWallDragPreview(e.clientX, e.clientY);
      return;
    }

    if (this.commandMode === 'build') {
      this.updateGhostAtPointer(e.clientX, e.clientY);
    }

    if (this.dragging) {
      this.dragCurrent = { x: e.clientX, y: e.clientY };
      const dist = Math.hypot(this.dragCurrent.x - this.dragStart.x, this.dragCurrent.y - this.dragStart.y);
      if (dist > 6) {
        const left = Math.min(this.dragStart.x, this.dragCurrent.x);
        const top = Math.min(this.dragStart.y, this.dragCurrent.y);
        const width = Math.abs(this.dragCurrent.x - this.dragStart.x);
        const height = Math.abs(this.dragCurrent.y - this.dragStart.y);
        this.marqueeEl.style.display = 'block';
        this.marqueeEl.style.left = `${left}px`;
        this.marqueeEl.style.top = `${top}px`;
        this.marqueeEl.style.width = `${width}px`;
        this.marqueeEl.style.height = `${height}px`;
      }
    }
  }

  handleMouseUp(e) {
    if (performance.now() - this.lastTouchTime < 480) return;
    if (e.button === 1) {
      this.cameraCtrl.middleDragging = false;
      return;
    }
    if (e.button === 0 && this.wallDragging) {
      this.finishWallDrag();
      return;
    }
    if (e.button !== 0 || !this.dragging) return;
    this.dragging = false;
    this.marqueeEl.style.display = 'none';

    const dist = Math.hypot(e.clientX - this.dragStart.x, e.clientY - this.dragStart.y);
    if (dist > 8) {
      this.selectInMarquee(
        Math.min(this.dragStart.x, e.clientX),
        Math.min(this.dragStart.y, e.clientY),
        Math.max(this.dragStart.x, e.clientX),
        Math.max(this.dragStart.y, e.clientY)
      );
    } else {
      this.selectSingleAt(e.clientX, e.clientY);
    }
  }

  selectInMarquee(x1, y1, x2, y2) {
    const cam = this.cameraCtrl.camera;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const v = new THREE.Vector3();
    const hits = [];

    const mine = this.world.localFaction;
    for (const u of this.world.units) {
      if (!u.alive || u.faction !== mine) continue;
      v.set(u.x, u.y + 1.0, u.z).project(cam);
      if (v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      if (sx >= x1 && sx <= x2 && sy >= y1 && sy <= y2) {
        hits.push(u);
      }
    }

    if (hits.length > 0) {
      sound.click();
      if (this.shiftPressed) {
        const merged = [...this.selected, ...hits.filter((u) => !this.selected.includes(u))];
        this.setSelection(merged);
      } else {
        this.setSelection(hits);
      }
    }
  }

  selectSingleAt(clientX, clientY, touchPad = 0) {
    const pick = this.pickTargetAt(clientX, clientY, touchPad);
    if (pick.kind === 'unit' || pick.kind === 'building') {
      const ent = pick.entity;
      const now = performance.now();

      const mine = this.world.localFaction;
      // Double-click selects all visible units of same type!
      if (
        pick.kind === 'unit' &&
        ent.faction === mine &&
        this.lastClickInfo.entityId === ent.id &&
        now - this.lastClickInfo.time < 340
      ) {
        const same = this.getVisibleUnitsOfType(ent.typeId);
        this.setSelection(same);
        sound.click();
        return;
      }
      this.lastClickInfo = { entityId: ent.id, time: now };

      if (this.shiftPressed && ent.kind === 'unit' && ent.faction === mine) {
        if (this.selected.includes(ent)) {
          this.setSelection(this.selected.filter((x) => x !== ent));
        } else {
          this.setSelection([...this.selected, ent]);
        }
      } else {
        this.setSelection([ent]);
      }
      sound.click();
    } else if (!this.shiftPressed) {
      this.setSelection([]);
    }
  }

  getVisibleUnitsOfType(typeId) {
    const mine = this.world.localFaction;
    const cam = this.cameraCtrl.camera;
    const v = new THREE.Vector3();
    return this.world.units.filter((u) => {
      if (!u.alive || u.faction !== mine || u.typeId !== typeId) return false;
      v.set(u.x, u.y + 1, u.z).project(cam);
      return v.z <= 1 && v.x >= -1 && v.x <= 1 && v.y >= -1 && v.y <= 1;
    });
  }

  // === SMART RIGHT-CLICK & TARGETED LEFT-CLICK ===
  issueSmartRightClick(clientX, clientY, touchPad = 0) {
    this.cleanSelection();
    if (this.selected.length === 0) return;
    const pick = this.pickTargetAt(clientX, clientY, touchPad);
    if (pick.kind === 'none') return;
    const mine = this.world.localFaction;

    // Building smart rally point! Right-clicking a Dumpster or Newspaper Stack makes new Can Collectors auto-harvest!
    if (this.selected.length === 1 && this.selected[0].kind === 'building' && this.selected[0].faction === mine) {
      const b = this.selected[0];
      const rx = pick.entity ? pick.entity.x : pick.point.x;
      const rz = pick.entity ? pick.entity.z : pick.point.z;
      const rallyKind = pick.kind === 'mine' || pick.kind === 'tree' ? pick.kind : null;

      if (this.world.isGuest && this.sendNetCmd) {
        this.sendNetCmd({
          type: 'cmd',
          action: 'rally',
          bldgId: b.id,
          x: rx,
          z: rz,
          rallyKind,
          rallyTargetId: pick.entity?.id || null,
        });
      } else {
        b.rallyX = rx;
        b.rallyZ = rz;
        b.rallyTarget = rallyKind ? { kind: rallyKind, target: pick.entity } : null;
      }

      const color = rallyKind === 'mine' ? 0xffd854 : rallyKind === 'tree' ? 0x64eb77 : 0xffd854;
      this.world.spawnClickMarker(rx, rz, color);
      if (rallyKind === 'mine') {
        this.world.notify(`${b.type.name} rally set to Dumpster — new Can Collectors will auto-collect Cans!`, 'gold');
      } else if (rallyKind === 'tree') {
        this.world.notify(`${b.type.name} rally set to Newspapers — new Can Collectors will auto-collect Papers!`, 'gold');
      }
      sound.order();
      return;
    }

    const units = this.selected.filter((e) => e.kind === 'unit' && e.faction === mine);
    if (units.length === 0) return;

    if ((pick.kind === 'unit' || pick.kind === 'building') && pick.entity.faction !== mine) {
      if (this.world.isGuest && this.sendNetCmd) {
        this.sendNetCmd({ type: 'cmd', action: 'attack', unitIds: units.map((u) => u.id), targetId: pick.entity.id, append: this.shiftPressed });
      } else {
        for (const u of units) {
          this.world.orderUnit(u, { type: 'attack', target: pick.entity }, this.shiftPressed);
        }
      }
      this.world.spawnClickMarker(pick.entity.x, pick.entity.z, 0xff4545);
      this.cameraCtrl.addShake(0.18);
      sound.playUnitVoice(units[0], 'attack', this.world.mapConfig.name);
      return;
    }

    if (pick.kind === 'item') {
      const hero = units.find((u) => u.type.isHero);
      if (hero) {
        this.world.orderUnit(hero, { type: 'pickupItem', target: pick.entity }, this.shiftPressed);
        this.world.spawnClickMarker(pick.entity.x, pick.entity.z, 0xffd854);
        sound.order();
        return;
      }
    }

    if (pick.kind === 'mine') {
      const workers = units.filter((u) => u.type.isWorker);
      if (workers.length > 0) {
        if (this.world.isGuest && this.sendNetCmd) {
          this.sendNetCmd({ type: 'cmd', action: 'gatherGold', unitIds: workers.map((w) => w.id), targetId: pick.entity.id, x: pick.entity.x, z: pick.entity.z, append: this.shiftPressed });
        } else {
          workers.forEach((w) => this.world.orderUnit(w, { type: 'gatherGold', target: pick.entity }, this.shiftPressed));
        }
        this.world.spawnClickMarker(pick.entity.x, pick.entity.z, 0xffd854);
        sound.order();
        return;
      }
    }

    if (pick.kind === 'tree') {
      const workers = units.filter((u) => u.type.isWorker);
      if (workers.length > 0) {
        if (this.world.isGuest && this.sendNetCmd) {
          this.sendNetCmd({ type: 'cmd', action: 'gatherLumber', unitIds: workers.map((w) => w.id), targetId: pick.entity.id, x: pick.entity.x, z: pick.entity.z, append: this.shiftPressed });
        } else {
          workers.forEach((w) => this.world.orderUnit(w, { type: 'gatherLumber', target: pick.entity }, this.shiftPressed));
        }
        this.world.spawnClickMarker(pick.entity.x, pick.entity.z, 0x64eb77);
        sound.order();
        return;
      }
    }

    if (pick.kind === 'building' && pick.entity.faction === mine) {
      const workers = units.filter((u) => u.type.isWorker);
      if (workers.length > 0 && (!pick.entity.constructed || pick.entity.hp < pick.entity.maxHp)) {
        if (this.world.isGuest && this.sendNetCmd) {
          this.sendNetCmd({ type: 'cmd', action: 'repair', unitIds: workers.map((w) => w.id), targetId: pick.entity.id, append: this.shiftPressed });
        } else {
          workers.forEach((w) => this.world.orderUnit(w, { type: 'build', target: pick.entity }, this.shiftPressed));
        }
        this.world.spawnClickMarker(pick.entity.x, pick.entity.z, 0x64eb77);
        sound.order();
        return;
      }
    }

    // Healers right-clicking a friendly unit follow & pocket-heal them!
    if (pick.kind === 'unit' && pick.entity.faction === mine) {
      const healers = units.filter((u) => u.type.isHealer && u !== pick.entity);
      if (healers.length > 0) {
        healers.forEach((h) => this.world.orderUnit(h, { type: 'healFollow', target: pick.entity }, this.shiftPressed));
        this.world.spawnClickMarker(pick.entity.x, pick.entity.z, 0x4dff88);
        sound.playUnitVoice(healers[0], 'attack', this.world.mapConfig.name);
        return;
      }
    }

    // Formation move to ground point!
    if (this.world.isGuest && this.sendNetCmd) {
      this.sendNetCmd({ type: 'cmd', action: 'move', unitIds: units.map((u) => u.id), x: pick.point.x, z: pick.point.z, append: this.shiftPressed });
    } else {
      this.issueFormationOrder(units, 'move', pick.point.x, pick.point.z, this.shiftPressed);
    }
    this.world.spawnClickMarker(pick.point.x, pick.point.z, 0x3dff7a);
    this.cameraCtrl.addShake(0.08);
    sound.playUnitVoice(units[0], 'move', this.world.mapConfig.name);
  }

  issueFormationOrder(units, type, x, z, append = false) {
    const cols = Math.ceil(Math.sqrt(units.length));
    const spacing = 1.9;
    units.forEach((u, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const ox = (col - (cols - 1) / 2) * spacing;
      const oz = (row - (Math.ceil(units.length / cols) - 1) / 2) * spacing;
      const ord =
        type === 'patrol'
          ? { type: 'patrol', startX: u.x, startZ: u.z, x: x + ox, z: z + oz, returning: false }
          : { type, x: x + ox, z: z + oz };
      this.world.orderUnit(u, ord, append);
    });
  }

  executeTargetedLeftClick(clientX, clientY, touchPad = 0) {
    const pick = this.pickTargetAt(clientX, clientY, touchPad);
    if (pick.kind === 'none') return;
    const mine = this.world.localFaction;

    const units = this.selected.filter((e) => e.kind === 'unit' && e.faction === mine);

    if (this.commandMode === 'build' && this.pendingBuildType) {
      const worker = units.find((u) => u.type.isWorker);
      if (worker) {
        this.updateGhostAtPointer(clientX, clientY);
        let built = false;
        if (this.world.isGuest && this.sendNetCmd) {
          this.sendNetCmd({
            type: 'cmd',
            action: 'build',
            workerId: worker.id,
            bldgType: this.pendingBuildType,
            x: this.ghostPos.x,
            z: this.ghostPos.z,
            queue: this.shiftPressed,
            rotY: this.ghostRotation,
          });
          built = true;
        } else {
          built = !!this.world.startConstruction(
            worker,
            this.pendingBuildType,
            this.ghostPos.x,
            this.ghostPos.z,
            this.shiftPressed,
            this.ghostRotation
          );
        }
        if (built) {
          sound.playUnitVoice(worker, 'build', this.world.mapConfig.name);
          if (!this.shiftPressed) {
            this.cancelMode();
            this.commandSubmenu = null;
          }
        }
      }
      this.hud.markDirty();
      return;
    }

    if (this.commandMode === 'spell' && this.pendingSpellId) {
      const hero = this.getActiveSubgroup().find((u) => u.type.isHero) || units.find((u) => u.type.isHero);
      const sp = HERO_SPELLS[this.pendingSpellId];
      if (hero && sp) {
        if (sp.targetType === 'point') {
          const tx = pick.entity ? pick.entity.x : pick.point?.x;
          const tz = pick.entity ? pick.entity.z : pick.point?.z;
          if (typeof tx === 'number' && typeof tz === 'number') {
            this.world.spawnClickMarker(tx, tz, sp.vfxColor || 0xffae00);
            if (this.world.isGuest && this.sendNetCmd) {
              this.sendNetCmd({
                type: 'cmd',
                action: 'castSpell',
                heroId: hero.id,
                spellId: this.pendingSpellId,
                targetId: pick.entity?.id || null,
                x: tx,
                z: tz,
              });
            } else {
              this.world.castHeroSpell(hero, this.pendingSpellId, pick.entity || { x: tx, z: tz, isPoint: true, alive: true });
            }
          }
        } else if (pick.kind === 'unit' || pick.kind === 'building') {
          if (this.world.isGuest && this.sendNetCmd) {
            this.sendNetCmd({ type: 'cmd', action: 'castSpell', heroId: hero.id, spellId: this.pendingSpellId, targetId: pick.entity.id });
          } else {
            this.world.castHeroSpell(hero, this.pendingSpellId, pick.entity);
          }
        }
      }
      this.cancelMode();
      this.hud.markDirty();
      return;
    }

    if (this.commandMode === 'rally') {
      const b = this.selected.length === 1 && this.selected[0].kind === 'building' && this.selected[0].faction === mine ? this.selected[0] : null;
      if (b) {
        const rx = pick.entity ? pick.entity.x : pick.point.x;
        const rz = pick.entity ? pick.entity.z : pick.point.z;
        const rallyKind = pick.kind === 'mine' || pick.kind === 'tree' ? pick.kind : null;
        if (this.world.isGuest && this.sendNetCmd) {
          this.sendNetCmd({ type: 'cmd', action: 'rally', bldgId: b.id, x: rx, z: rz, rallyKind, rallyTargetId: pick.entity?.id || null });
        } else {
          b.rallyX = rx;
          b.rallyZ = rz;
          b.rallyTarget = rallyKind ? { kind: rallyKind, target: pick.entity } : null;
        }
        this.world.spawnClickMarker(rx, rz, rallyKind === 'tree' ? 0x64eb77 : 0xffd854);
        if (rallyKind === 'mine') this.world.notify(`${b.type.name} rally set to Dumpster — new Can Collectors will auto-collect Cans!`, 'gold');
        else if (rallyKind === 'tree') this.world.notify(`${b.type.name} rally set to Newspapers — new Can Collectors will auto-collect Papers!`, 'gold');
        sound.order();
      }
      this.cancelMode();
      this.hud.markDirty();
      return;
    }

    if (this.commandMode === 'attackMove') {
      if (this.world.isGuest && this.sendNetCmd) {
        if ((pick.kind === 'unit' || pick.kind === 'building') && pick.entity.faction !== mine) {
          this.sendNetCmd({ type: 'cmd', action: 'attack', unitIds: units.map((u) => u.id), targetId: pick.entity.id, append: this.shiftPressed });
        } else {
          this.sendNetCmd({ type: 'cmd', action: 'attackMove', unitIds: units.map((u) => u.id), x: pick.point.x, z: pick.point.z, append: this.shiftPressed });
        }
      } else if ((pick.kind === 'unit' || pick.kind === 'building') && pick.entity.faction !== mine) {
        units.forEach((u) => this.world.orderUnit(u, { type: 'attack', target: pick.entity }, this.shiftPressed));
      } else {
        this.issueFormationOrder(units, 'attackMove', pick.point.x, pick.point.z, this.shiftPressed);
      }
      this.world.spawnClickMarker(pick.point.x, pick.point.z, 0xff4545);
      sound.attackOrder();
      this.cancelMode();
    } else if (this.commandMode === 'move') {
      if (this.world.isGuest && this.sendNetCmd) {
        this.sendNetCmd({ type: 'cmd', action: 'move', unitIds: units.map((u) => u.id), x: pick.point.x, z: pick.point.z, append: this.shiftPressed });
      } else {
        this.issueFormationOrder(units, 'move', pick.point.x, pick.point.z, this.shiftPressed);
      }
      this.world.spawnClickMarker(pick.point.x, pick.point.z, 0x3dff7a);
      sound.order();
      this.cancelMode();
    } else if (this.commandMode === 'patrol') {
      if (this.world.isGuest && this.sendNetCmd) {
        this.sendNetCmd({ type: 'cmd', action: 'patrol', unitIds: units.map((u) => u.id), x: pick.point.x, z: pick.point.z, append: this.shiftPressed });
      } else {
        this.issueFormationOrder(units, 'patrol', pick.point.x, pick.point.z, this.shiftPressed);
      }
      this.world.spawnClickMarker(pick.point.x, pick.point.z, 0x38bdf8);
      sound.order();
      this.cancelMode();
    } else if (this.commandMode === 'gather') {
      const workers = units.filter((u) => u.type.isWorker);
      if (pick.kind === 'mine') {
        if (this.world.isGuest && this.sendNetCmd) {
          this.sendNetCmd({ type: 'cmd', action: 'gatherGold', unitIds: workers.map((w) => w.id), targetId: pick.entity.id, x: pick.entity.x, z: pick.entity.z, append: this.shiftPressed });
        } else {
          workers.forEach((w) => this.world.orderUnit(w, { type: 'gatherGold', target: pick.entity }, this.shiftPressed));
        }
      } else if (pick.kind === 'tree') {
        if (this.world.isGuest && this.sendNetCmd) {
          this.sendNetCmd({ type: 'cmd', action: 'gatherLumber', unitIds: workers.map((w) => w.id), targetId: pick.entity.id, x: pick.entity.x, z: pick.entity.z, append: this.shiftPressed });
        } else {
          workers.forEach((w) => this.world.orderUnit(w, { type: 'gatherLumber', target: pick.entity }, this.shiftPressed));
        }
      }
      sound.order();
      this.cancelMode();
    } else if (this.commandMode === 'repair') {
      const workers = units.filter((u) => u.type.isWorker);
      if (pick.kind === 'building' && pick.entity.faction === mine) {
        if (this.world.isGuest && this.sendNetCmd) {
          this.sendNetCmd({ type: 'cmd', action: 'repair', unitIds: workers.map((w) => w.id), targetId: pick.entity.id, append: this.shiftPressed });
        } else {
          workers.forEach((w) => this.world.orderUnit(w, { type: 'repair', target: pick.entity }, this.shiftPressed));
        }
        sound.order();
      }
      this.cancelMode();
    }

    this.hud.markDirty();
  }

  // === KEYBOARD (100% CLASSIC WARCRAFT III HOTKEYS!) ===
  handleKeyDown(e) {
    // Pause all RTS hotkeys while Lobby modal is open, or typing in any input!
    const lobbyModalEl = document.getElementById('lobby-modal');
    if (lobbyModalEl && !lobbyModalEl.classList.contains('hidden')) return;

    const chatInput = document.getElementById('chat-input');
    const chatWrap = document.getElementById('chat-input-wrap');
    if (document.activeElement === chatInput) {
      if (e.key === 'Escape') {
        e.preventDefault();
        chatInput.value = '';
        chatInput.blur();
        chatWrap?.classList.add('hidden');
      }
      return;
    }
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

    // Classic Warcraft III Enter-to-Chat!
    if (e.key === 'Enter') {
      e.preventDefault();
      if (chatWrap && chatInput) {
        chatWrap.classList.remove('hidden');
        chatInput.focus();
      }
      return;
    }

    if (e.key === 'Alt') {
      this.altPressed = true;
      e.preventDefault();
    }
    if (e.key === 'Shift') this.shiftPressed = true;

    if (e.key in this.cameraCtrl.keys) {
      this.cameraCtrl.keys[e.key] = true;
      return;
    }

    // Modal escape / Hotkeys modal (F10)
    if (e.key === 'F10') {
      e.preventDefault();
      document.getElementById('hotkeys-modal')?.classList.toggle('hidden');
      return;
    }
    if (e.key === 'Escape') {
      if (this.commandMode) {
        this.cancelMode();
      } else if (this.commandSubmenu) {
        this.commandSubmenu = null;
      } else {
        document.getElementById('hotkeys-modal')?.classList.add('hidden');
      }
      this.hud.markDirty();
      return;
    }

    // F1: Select Hero (double-tap centers camera!)
    if (e.key === 'F1') {
      e.preventDefault();
      const heroes = this.world.getPlayerHeroes();
      if (heroes.length > 0) {
        const h = heroes[0];
        this.setSelection([h]);
        const now = performance.now();
        if (now - this.lastHeroTap < 360) this.cameraCtrl.focusOn(h.x, h.z);
        this.lastHeroTap = now;
        sound.click();
      }
      return;
    }

    // F8: Cycle Idle Workers (Can Collectors)
    if (e.key === 'F8') {
      e.preventDefault();
      const mine = this.world.localFaction;
      const idles = this.world.units.filter((u) => u.alive && u.faction === mine && u.type.isWorker && !u.order);
      if (idles.length > 0) {
        const w = idles[this.idleWorkerCycle % idles.length];
        this.idleWorkerCycle++;
        this.setSelection([w]);
        this.cameraCtrl.focusOn(w.x, w.z);
        sound.click();
      }
      return;
    }

    // Tab: Cycle Active Subgroup
    if (e.key === 'Tab') {
      e.preventDefault();
      const groups = this.getSubgroups();
      if (groups.length > 1) {
        this.subgroupIndex = (this.subgroupIndex + (e.shiftKey ? -1 : 1) + groups.length) % groups.length;
        this.commandSubmenu = null;
        this.hud.markDirty();
      }
      return;
    }

    // Backspace: Cycle 7-Eleven HQs
    if (e.key === 'Backspace') {
      e.preventDefault();
      const mine = this.world.localFaction;
      const hqs = this.world.buildings.filter((b) => b.alive && b.faction === mine && b.typeId === 'crew_hq');
      if (hqs.length > 0) {
        const hq = hqs[this.hqCycle % hqs.length];
        this.hqCycle++;
        this.setSelection([hq]);
        this.cameraCtrl.focusOn(hq.x, hq.z);
      }
      return;
    }

    // Space: Jump to last alert location
    if (e.code === 'Space') {
      e.preventDefault();
      if (this.world.lastAlertPos) {
        this.cameraCtrl.focusOn(this.world.lastAlertPos.x, this.world.lastAlertPos.z);
      }
      return;
    }

    // Control Groups: Ctrl+1..9 assign, Shift+1..9 add, 1..9 select (double-tap centers!)
    if (/^Digit[1-9]$/.test(e.code)) {
      const num = e.code.replace('Digit', '');
      this.cleanSelection();
      if (e.ctrlKey) {
        e.preventDefault();
        const own = this.selected.filter((x) => x.faction === this.world.localFaction);
        if (own.length > 0) {
          this.controlGroups[num] = [...own];
          sound.click();
          this.hud.markDirty();
        }
      } else if (e.shiftKey) {
        const own = this.selected.filter((x) => x.faction === this.world.localFaction);
        if (own.length > 0) {
          const prev = this.controlGroups[num] || [];
          this.controlGroups[num] = [...prev, ...own.filter((x) => !prev.includes(x))].slice(0, 12);
          this.hud.markDirty();
        }
      } else {
        const grp = (this.controlGroups[num] || []).filter((x) => x.alive);
        if (grp.length > 0) {
          this.setSelection(grp);
          const now = performance.now();
          if (this.lastGroupTap.key === num && now - this.lastGroupTap.time < 360) {
            this.cameraCtrl.focusOn(grp[0].x, grp[0].z);
          }
          this.lastGroupTap = { key: num, time: now };
          sound.click();
        }
      }
      return;
    }

    // Classic Warcraft III Hero Inventory Numpad (7, 8, 4, 5, 1, 2)
    const numpadMap = {
      Numpad7: 0,
      Numpad8: 1,
      Numpad4: 2,
      Numpad5: 3,
      Numpad1: 4,
      Numpad2: 5,
    };
    if (e.code in numpadMap) {
      const hero = this.getActiveSubgroup().find((u) => u.type.isHero);
      if (hero) {
        this.world.useHeroItem(hero, numpadMap[e.code]);
        this.hud.markDirty();
      }
      return;
    }

    // Rotate Building / Street Wall ghost with R, Q, or E while placing!
    const key = e.key.toUpperCase();
    if (this.commandMode === 'build' && (key === 'R' || key === 'Q' || key === 'E')) {
      e.preventDefault();
      this.rotateGhost(key === 'Q' ? Math.PI / 4 : -Math.PI / 4);
      return;
    }

    // Command Card Hotkeys!
    if (key.length === 1 && key >= 'A' && key <= 'Z') {
      this.triggerCommandByHotkey(key);
    }
  }

  handleKeyUp(e) {
    if (e.key === 'Alt') this.altPressed = false;
    if (e.key === 'Shift') this.shiftPressed = false;
    if (e.key in this.cameraCtrl.keys) {
      this.cameraCtrl.keys[e.key] = false;
    }
  }

  // Trigger currently visible 3x4 Command Card button matching classic WC3 hotkey!
  triggerCommandByHotkey(key) {
    const slots = this.hud.getCommandSlots();
    const match = slots.find(
      (s) => s && !s.disabled && (s.hotkey === key || s.altKey === key)
    );
    if (match && match.action) {
      match.action();
      this.hud.markDirty();
    }
  }

  // Direct unit order helpers used by HUD Command Card
  cmdStop() {
    const mine = this.world.localFaction;
    const units = this.selected.filter((e) => e.kind === 'unit' && e.faction === mine);
    if (this.world.isGuest && this.sendNetCmd) {
      this.sendNetCmd({ type: 'cmd', action: 'stop', unitIds: units.map((u) => u.id) });
    } else {
      units.forEach((u) => {
        u.order = null;
        u.orderQueue = [];
      });
    }
    this.cancelMode();
    sound.click();
  }

  cmdHold() {
    const mine = this.world.localFaction;
    const units = this.selected.filter((e) => e.kind === 'unit' && e.faction === mine);
    if (this.world.isGuest && this.sendNetCmd) {
      this.sendNetCmd({ type: 'cmd', action: 'hold', unitIds: units.map((u) => u.id) });
    } else {
      units.forEach((u) => this.world.orderUnit(u, { type: 'hold' }));
    }
    this.cancelMode();
    sound.click();
  }
}
