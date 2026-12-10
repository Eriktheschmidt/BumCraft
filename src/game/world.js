import * as THREE from 'three';
import {
  BUILDING_TYPES,
  FACTIONS,
  HERO_IDS,
  HERO_SPELLS,
  ITEMS,
  MAP_SIZE,
  UNIT_TYPES,
  UPGRADES,
  XP_THRESHOLDS,
} from '../data/roster.js?v=16';
import {
  convertFenceMeshToGate,
  createBuildingMesh,
  createGoldMineMesh,
  createItemDropMesh,
  createProjectileMesh,
  createUnitMesh,
} from '../engine/meshes.js?v=20';
import { sound } from '../engine/audio.js?v=21';
import { PhysicsEngine } from '../engine/physics.js?v=16';

let nextEntityId = 1;

export class GameWorld {
  constructor(scene, terrain, mapConfig, startingHeroId = 'jason_schmidt', callbacks = {}, netOpts = {}) {
    this.scene = scene;
    this.terrain = terrain;
    this.mapConfig = mapConfig;
    this.startingHeroId = startingHeroId;
    this.callbacks = callbacks;
    this.localFaction = netOpts.localFaction || 'PLAYER'; // 'PLAYER' (Host/Solo) or 'ENEMY' (Player 2 Guest)
    this.isMultiplayer = !!netOpts.isMultiplayer;
    this.isGuest = !!netOpts.isGuest;

    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.physics = new PhysicsEngine(scene, terrain);
    this.navSize = 160;
    const navCells = this.navSize * this.navSize;
    this.navGrid = new Uint8Array(navCells);
    this.navGateCell = new Int16Array(navCells).fill(-1);
    this.navGates = [];
    this._aG = new Float32Array(navCells);
    this._aF = new Float32Array(navCells);
    this._aParent = new Int32Array(navCells);
    this._aStamp = new Uint32Array(navCells);
    this._aHeap = new Int32Array(navCells);
    this._aRunId = 0;
    this.navVersion = 0;

    this.units = [];
    this.buildings = [];
    this.goldMines = [];
    this.projectiles = [];
    this.itemDrops = [];
    this.vfx = [];
    this.activeSpecials = [];
    this.collapsingBuildings = [];
    this.rubbleCraters = [];
    this.floatingTexts = [];

    this.resources = {
      PLAYER: { gold: 500, lumber: 180, upgradeLevel: 0, upgrades: {}, heroSummonedOnce: false, chosenHeroId: null },
      ENEMY: { gold: 500, lumber: 180, upgradeLevel: 0, upgrades: {}, heroSummonedOnce: false, chosenHeroId: null },
    };

    this.stats = {
      unitsTrained: 0,
      enemiesDefeated: 0,
      buildingsBuilt: 0,
      cashEarned: 0,
      timeElapsed: 0,
    };

    this.dayTime = 0.28; // 0..1 cycle (0.25 = bright morning)
    this.dayCount = 1;
    this.fogTimer = 0;
    this.lastAlertPos = null;
    this.lastAttackAlertTime = 0;
    this.gameOver = null; // 'VICTORY' | 'DEFEAT' | null

    // Randomly assign each team a distinct Convenience Store HQ brand (7-Eleven, Lawson, or FamilyMart)
    const brands = ['seven_eleven', 'lawson', 'family_mart'];
    for (let i = brands.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [brands[i], brands[j]] = [brands[j], brands[i]];
    }
    this.teamBrand = { PLAYER: brands[0], ENEMY: brands[1] };

    this.setupMapEntities();
  }

  dispose() {
    this.scene.remove(this.group);
    this.physics?.dispose();
    this.floatingTexts.forEach((ft) => ft.el?.remove());
    this.units.forEach((u) => u.hpEl?.remove());
    this.buildings.forEach((b) => b.hpEl?.remove());
  }

  notify(text, type = 'info', pos = null) {
    if (pos) this.lastAlertPos = { x: pos.x, z: pos.z };
    if (this.callbacks.onAlert) this.callbacks.onAlert(text, type, pos);
  }

  getUpgradeLevel(faction, upgradeId) {
    const res = this.resources[faction];
    if (!res) return 0;
    if (res.upgrades && typeof res.upgrades[upgradeId] === 'number') return res.upgrades[upgradeId];
    if (upgradeId === 'street_gear') return res.upgradeLevel || 0;
    return 0;
  }

  getFood(faction) {
    let used = 0;
    let cap = 0;
    for (const u of this.units) {
      if (u.alive && u.faction === faction) used += u.type.foodCost || 0;
    }
    for (const b of this.buildings) {
      if (b.alive && b.faction === faction) {
        if (b.constructed) cap += b.type.foodProvided || 0;
        for (const q of b.queue) {
          if (q.kind === 'unit') used += UNIT_TYPES[q.id]?.foodCost || 0;
        }
      }
    }
    return { used, cap: Math.min(100, cap) };
  }

  getUpkeep(faction) {
    const { used } = this.getFood(faction);
    if (used <= 50) return { label: 'No Upkeep', rate: 1.0, cls: 'upkeep-none' };
    if (used <= 80) return { label: 'Low Upkeep (70%)', rate: 0.7, cls: 'upkeep-low' };
    return { label: 'High Upkeep (40%)', rate: 0.4, cls: 'upkeep-high' };
  }

  getPlayerHeroes() {
    return this.units.filter((u) => u.alive && u.faction === this.localFaction && u.type.isHero);
  }

  findNearestUnfinishedBuilding(faction, x, z, maxRange = 45) {
    let best = null;
    let bestD = maxRange;
    for (const b of this.buildings) {
      if (!b.alive || b.constructed || b.faction !== faction) continue;
      const d = Math.hypot(b.x - x, b.z - z);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  setupMapEntities() {
    this._initializingMap = true;
    // 1. Gold Mines (Street Cash ATMs)
    for (const m of this.mapConfig.goldMines) {
      const mesh = createGoldMineMesh();
      const y = this.terrain.getHeight(m.x, m.z);
      mesh.position.set(m.x, y, m.z);
      this.group.add(mesh);
      this.goldMines.push({
        id: `mine_${nextEntityId++}`,
        x: m.x,
        z: m.z,
        y,
        gold: m.gold,
        maxGold: m.gold,
        radius: 2.8,
        mesh,
      });
    }

    // 2. Player Starting Base — Authentic Warcraft III Opening!
    // Start with Crew HQ + 5 Can Collectors gathering Cash & Scrap so YOU build Crash Pads, KFC/Taco Bell, Public Library, Legend Clubhouse & Street Walls!
    const ps = this.mapConfig.playerStart;
    this.spawnBuilding('crew_hq', ps.x, ps.z, true);

    const nearestMine = this.findNearestGoldMine(ps.x, ps.z);
    const p1Hq = this.buildings.find((b) => b.alive && b.faction === 'PLAYER' && b.typeId === 'crew_hq');
    if (p1Hq && nearestMine) p1Hq.rallyTarget = { kind: 'mine', target: nearestMine };
    for (let i = 0; i < 5; i++) {
      const w = this.spawnUnit('hustler', ps.x - 4.5 + i * 2.1, ps.z + 5.5);
      if (i < 3 && nearestMine) {
        this.orderUnit(w, { type: 'gatherGold', target: nearestMine });
      } else if (i === 3) {
        const tree = this.findNearestTree(w.x, w.z);
        if (tree) this.orderUnit(w, { type: 'gatherLumber', target: tree });
      }
      // 5th Can Collector starts ready right outside Crew HQ so you can immediately press B to build!
    }

    // All Maps (Skid Row, Tenderloin & El Monte): Start each base with a mirrored Chain-Link Fence compound
    // enclosing the entire camp (7-Eleven HQ, Overflowing Dumpster, Newspaper clump & build yard) with 2 Auto-Opening Gates!
    const buildFenceCompound = (faction, { minX, minZ, cols, rows, gateNorth, gateSouth, gateEast, gateWest }) => {
      const step = 2.18;
      const maxX = minX + cols * step;
      const maxZ = minZ + rows * step;

      const placeFence = (fx, fz, rotY, asGate = false, gateSpan = 2) => {
        if (this.terrain.getHeight(fx, fz) <= this.mapConfig.waterLevel + 0.25) return;
        const wall = this.spawnBuilding('street_wall', fx, fz, true, rotY, faction);
        if (wall && asGate) {
          wall.isGate = true;
          wall.gateSpan = gateSpan;
          wall.gateLocked = false;
          wall.gateOpen = false;
          wall.gateAnim = 0;
          wall.maxHp = Math.round(wall.maxHp * 1.5);
          wall.hp = wall.maxHp;
          convertFenceMeshToGate(wall.mesh, wall.type.size, gateSpan);
        }
      };

      // North & South fence lines (wide Double-Swinging Auto-Opening Gate centered across bays 7-8 on the inner-facing wall)
      for (let i = 0; i < cols; i++) {
        const fx = minX + (i + 0.5) * step;
        if (gateNorth && i === 7) {
          placeFence(minX + 8 * step, minZ, 0, true, 2);
        } else if (!(gateNorth && i === 8)) {
          placeFence(fx, minZ, 0, false);
        }
        if (gateSouth && i === 7) {
          placeFence(minX + 8 * step, maxZ, 0, true, 2);
        } else if (!(gateSouth && i === 8)) {
          placeFence(fx, maxZ, 0, false);
        }
      }
      // West & East fence lines (wide Double-Swinging Auto-Opening Gate centered across bays 8-9 on the inner-facing wall)
      for (let j = 0; j < rows; j++) {
        const fz = minZ + (j + 0.5) * step;
        if (gateWest && j === 8) {
          placeFence(minX, minZ + 9 * step, Math.PI / 2, true, 2);
        } else if (!(gateWest && j === 9)) {
          placeFence(minX, fz, Math.PI / 2, false);
        }
        if (gateEast && j === 8) {
          placeFence(maxX, minZ + 9 * step, Math.PI / 2, true, 2);
        } else if (!(gateEast && j === 9)) {
          placeFence(maxX, fz, Math.PI / 2, false);
        }
      }
    };

    // Player 1 (Southwest) compound: gates on North & East walls facing the center of the map
    buildFenceCompound('PLAYER', {
      minX: -72.5,
      minZ: 33.2,
      cols: 16,
      rows: 18,
      gateNorth: true,
      gateSouth: false,
      gateEast: true,
      gateWest: false,
    });

    // 3. Player 2 (2P Online Head-to-Head) OR Eastside Syndicate AI Base (1P Solo)
    const es = this.mapConfig.enemyStart;
    const enemyMine = this.findNearestGoldMine(es.x, es.z);
    if (this.isMultiplayer) {
      // Fair 1v1 Mirror! Player 2 starts with their own Crimson 7-Eleven + 5 Can Collectors!
      const p2Hq = this.spawnBuilding('crew_hq', es.x, es.z, true, 0, 'ENEMY');
      if (p2Hq && enemyMine) p2Hq.rallyTarget = { kind: 'mine', target: enemyMine };
      for (let i = 0; i < 5; i++) {
        const p2w = this.spawnUnit('hustler', es.x + 4.5 - i * 2.1, es.z - 5.5, 'ENEMY');
        if (i < 3 && enemyMine) {
          this.orderUnit(p2w, { type: 'gatherGold', target: enemyMine });
        } else if (i === 3) {
          const tree = this.findNearestTree(p2w.x, p2w.z);
          if (tree) this.orderUnit(p2w, { type: 'gatherLumber', target: tree });
        }
      }
    } else {
      this.spawnBuilding('rival_hq', es.x, es.z, true);
      this.spawnBuilding('rival_bar', es.x - 10, es.z + 3, true);
      this.spawnBuilding('rival_tower', es.x - 9, es.z + 11, true);

      for (let i = 0; i < 4; i++) {
        const ew = this.spawnUnit('rival_hustler', es.x + 3 - i * 1.9, es.z - 5);
        if (i < 3 && enemyMine) this.orderUnit(ew, { type: 'gatherGold', target: enemyMine });
        else {
          const tree = this.findNearestTree(ew.x, ew.z);
          if (tree) this.orderUnit(ew, { type: 'gatherLumber', target: tree });
        }
      }
      this.spawnUnit('rival_boss', es.x - 6, es.z - 4);
      this.spawnUnit('rival_moleman', es.x - 8, es.z - 2);
      this.spawnUnit('rival_moleman', es.x - 10, es.z - 4);
      this.spawnUnit('rival_drifter', es.x - 7, es.z - 7);
    }

    // Player 2 / AI (Northeast) mirrored compound: gates on South & West walls facing the center of the map
    buildFenceCompound('ENEMY', {
      minX: 72.5 - 16 * 2.18,
      minZ: -33.2 - 18 * 2.18,
      cols: 16,
      rows: 18,
      gateNorth: false,
      gateSouth: true,
      gateEast: false,
      gateWest: true,
    });

    // 4. Cleanly Parked Smashable Abandoned Scrap Cars along mid-map street curbs (zero confusing dog camps or scattered trash!)
    const destructibleSpots = [
      ['scrap_car', -24, 24, 0.78],
      ['scrap_car', 24, -24, -2.35],
      ['scrap_car', -14, -14, 0],
      ['scrap_car', 14, 14, Math.PI],
    ];
    for (const [bId, bx, bz, rot] of destructibleSpots) {
      if (this.terrain.getHeight(bx, bz) > this.mapConfig.waterLevel + 0.3) {
        this.spawnBuilding(bId, bx, bz, true, rot, 'NEUTRAL');
      }
    }

    // 5. Populate Neighborhood Landmark Buildings with Easy-to-Kill XP-Farming Street NPCs (Beggars & Junkies!)
    for (const obs of this.terrain.obstacles || []) {
      // Face sidewalk spot cleanly toward the map center (outside building footprint, never blocking bases)
      const mag = Math.hypot(obs.x, obs.z) || 1;
      const toCenterX = -obs.x / mag;
      const toCenterZ = -obs.z / mag;
      const perpX = -toCenterZ;
      const perpZ = toCenterX;
      const distOut = obs.radius + 2.15;

      const spots = [
        { type: 'alley_beggar', x: obs.x + toCenterX * distOut + perpX * 1.35, z: obs.z + toCenterZ * distOut + perpZ * 1.35 },
        { type: 'alley_junkie', x: obs.x + toCenterX * distOut - perpX * 1.35, z: obs.z + toCenterZ * distOut - perpZ * 1.35 },
      ];
      for (const sp of spots) {
        if (this.terrain.getHeight(sp.x, sp.z) <= this.mapConfig.waterLevel + 0.35) continue;
        // Never spawn too close to player or enemy starting base yards
        if (Math.hypot(sp.x - ps.x, sp.z - ps.z) < 20) continue;
        if (Math.hypot(sp.x - es.x, sp.z - es.z) < 20) continue;
        const npc = this.spawnUnit(sp.type, sp.x, sp.z, 'NEUTRAL');
        if (npc) {
          npc.homeX = sp.x;
          npc.homeZ = sp.z;
        }
      }
    }

    // 6. Map-Specific Neutral Creep Camps & Guarded Upgrade Stashes (makes Skid Row, Tenderloin & El Monte each play differently!)
    for (const camp of this.mapConfig.creepCamps || []) {
      for (const uSpec of camp.units || []) {
        const ux = camp.x + (uSpec.dx || 0);
        const uz = camp.z + (uSpec.dz || 0);
        if (this.terrain.getHeight(ux, uz) <= this.mapConfig.waterLevel + 0.35) continue;
        const npc = this.spawnUnit(uSpec.type, ux, uz, 'NEUTRAL');
        if (npc) {
          npc.homeX = ux;
          npc.homeZ = uz;
        }
      }
      for (const lSpec of camp.loot || []) {
        const item = ITEMS[lSpec.itemId];
        if (!item) continue;
        const lx = camp.x + (lSpec.dx || 0);
        const lz = camp.z + (lSpec.dz || 0);
        if (this.terrain.getHeight(lx, lz) <= this.mapConfig.waterLevel + 0.35) continue;
        this.spawnItemDrop(item, lx, lz);
      }
    }

    this._initializingMap = false;
    this.rebuildNavGrid();
    this.updateFog();
  }

  spawnUnit(typeId, x, z, factionOverride = null, forceId = null) {
    const type = UNIT_TYPES[typeId];
    if (!type) return null;
    const effFaction = factionOverride || type.faction;
    const teamBrand = this.teamBrand?.[effFaction] || null;
    const mesh = createUnitMesh(type, effFaction, this.localFaction, teamBrand);
    const y = this.terrain.getHeight(x, z);
    mesh.position.set(x, y, z);
    this.group.add(mesh);

    const atkLvl = this.getUpgradeLevel(effFaction, 'street_gear');
    const cardLvl = this.getUpgradeLevel(effFaction, 'cardboard_armor');
    const furyLvl = this.getUpgradeLevel(effFaction, 'bottle_fury');
    const bonusHp = cardLvl * 50;
    const bonusArmor = cardLvl * 2;
    const bonusDmg = atkLvl * 4 + (typeId === 'warthog' ? furyLvl * 6 : 0);
    const unit = {
      id: forceId || `unit_${nextEntityId++}`,
      kind: 'unit',
      typeId,
      type,
      faction: effFaction,
      x,
      z,
      y,
      rotation: 0,
      hp: type.maxHp + bonusHp,
      maxHp: type.maxHp + bonusHp,
      mana: type.maxMana || 0,
      maxMana: type.maxMana || 0,
      armor: type.armor + bonusArmor,
      damage: type.damage + bonusDmg,
      radius: type.radius,
      alive: true,
      selected: false,
      mesh,
      order: null,
      orderQueue: [],
      attackTimer: 0,
      animTime: Math.random() * 10,
      swingTimer: 0,
      stunTimer: 0,
      hasteTimer: 0,
      frenzyTimer: 0,
      frenzyBonusDmg: 0,
      autoHealTimer: 0,
      // Worker state
      carryType: null,
      carryAmount: 0,
      gatherTimer: 0,
      // Hero state: Manual Super Ability starts pre-unlocked at Lv.1, plus 1 Skill Point ready for your first Character Passive!
      level: 1,
      xp: 0,
      skillPoints: type.isHero ? 1 : 0,
      spellLevels: type.isHero
        ? Object.fromEntries(
            (type.spells || []).map((sid) => [
              sid,
              HERO_SPELLS[sid]?.targetType !== 'passive' && HERO_SPELLS[sid]?.ultimate ? 1 : 0,
            ])
          )
        : {},
      spellCooldowns: type.isHero
        ? Object.fromEntries((type.spells || []).map((sid) => [sid, 0]))
        : {},
      passiveHealTimer: 0,
      passiveBonusSpeed: 0,
      passiveSelfRegen: 0,
      inventory: type.isHero ? [null, null, null, null, null, null] : [],
      // World HP overlay element
      hpEl: null,
    };

    this.units.push(unit);
    return unit;
  }

  spawnBuilding(typeId, x, z, constructed = false, rotationY = 0, factionOverride = null, forceId = null) {
    const type = BUILDING_TYPES[typeId];
    if (!type) return null;
    const effFaction = factionOverride || type.faction;
    const hqBrand = this.teamBrand?.[effFaction] || 'seven_eleven';
    const mesh = createBuildingMesh(type, effFaction, this.localFaction, hqBrand);
    const y = this.terrain.getHeight(x, z);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotationY;

    // Sort building's direct 3D parts bottom-to-top for cinematic piece-by-piece construction assembly!
    const buildParts = [];
    if (!constructed && mesh.userData.body) {
      mesh.userData.body.scale.setScalar(0.82);
      const children = [...mesh.userData.body.children];
      children.sort((a, c) => (a.position.y || 0) - (c.position.y || 0));
      children.forEach((child, idx) => {
        buildParts.push({
          obj: child,
          origY: child.position.y,
          origScale: child.scale.clone(),
          threshold: idx / Math.max(1, children.length),
          revealed: false,
          popAge: 0,
        });
        child.visible = false;
      });
      if (mesh.userData.scaffold) {
        mesh.userData.scaffold.visible = true;
        mesh.userData.scaffold.scale.set(1, 0.2, 1);
      }
    }
    this.group.add(mesh);

    const tarpLvl = this.getUpgradeLevel(effFaction, 'blue_tarps');
    const bMaxHp = type.maxHp + tarpLvl * 250;
    const brandLabels = { seven_eleven: '7-Eleven', lawson: 'Lawson', family_mart: 'FamilyMart' };
    const b = {
      id: forceId || `bldg_${nextEntityId++}`,
      kind: 'building',
      typeId,
      type,
      customName: typeId === 'crew_hq' || typeId === 'rival_hq' ? brandLabels[hqBrand] || type.name : null,
      faction: effFaction,
      x,
      z,
      y,
      rotationY,
      radius: type.isWall ? 1.05 : type.size * 0.72,
      hp: constructed ? bMaxHp : Math.max(40, bMaxHp * 0.12),
      maxHp: bMaxHp,
      armor: type.armor + tarpLvl * 3,
      constructed,
      buildProgress: constructed ? 1 : 0.04,
      buildParts,
      completeBounce: 0,
      alive: true,
      selected: false,
      mesh,
      queue: [],
      rallyX: x + (effFaction === 'PLAYER' ? 4.5 : -4.5),
      rallyZ: z + (effFaction === 'PLAYER' ? 4.5 : -4.5),
      rallyTarget: null,
      attackTimer: 0,
      hpEl: null,
    };

    this.buildings.push(b);
    if (!this._initializingMap) this.rebuildNavGrid();
    return b;
  }

  canPlaceBuilding(typeId, x, z) {
    const bType = BUILDING_TYPES[typeId];
    if (!bType) return false;
    const limit = MAP_SIZE * 0.46;
    if (Math.abs(x) > limit || Math.abs(z) > limit) return false;
    const y = this.terrain.getHeight(x, z);
    if (y < this.mapConfig.waterLevel + 0.35) return false;
    if (!this.terrain.isExplored(x, z)) return false;

    const r = bType.isWall ? 1.05 : bType.size * 0.72;
    for (const b of this.buildings) {
      if (!b.alive) continue;
      // Allow Fences to click together seamlessly straight AND at 45° / 90° corners!
      const minDist =
        bType.isWall && b.type.isWall
          ? 1.12
          : bType.isWall || b.type.isWall
          ? r + b.radius + 0.15
          : r + b.radius + 0.45;
      if (Math.hypot(x - b.x, z - b.z) < minDist) {
        return false;
      }
    }
    for (const m of this.goldMines) {
      if (Math.hypot(x - m.x, z - m.z) < r + m.radius + 1.0) return false;
    }
    for (const t of this.terrain.trees) {
      if (!t.alive) continue;
      if (Math.hypot(x - t.x, z - t.z) < r + (bType.isWall ? 0.55 : 0.9)) return false;
    }
    for (const obs of this.terrain.obstacles || []) {
      if (Math.hypot(x - obs.x, z - obs.z) < r + obs.radius + 0.45) return false;
    }
    return true;
  }

  startConstruction(worker, typeId, x, z, queue = false, rotationY = 0) {
    const bType = BUILDING_TYPES[typeId];
    if (!bType) return false;
    const res = this.resources[worker.faction];
    if (res.gold < bType.goldCost) {
      if (worker.faction === 'PLAYER') {
        this.notify('Not enough Cans!', 'danger');
        sound.error();
      }
      return false;
    }
    if (res.lumber < bType.lumberCost) {
      if (worker.faction === 'PLAYER') {
        this.notify('Not enough Newspapers!', 'danger');
        sound.error();
      }
      return false;
    }
    if (!this.canPlaceBuilding(typeId, x, z)) {
      if (worker.faction === 'PLAYER') {
        this.notify('Cannot build on that spot.', 'danger');
        sound.error();
      }
      return false;
    }

    res.gold -= bType.goldCost;
    res.lumber -= bType.lumberCost;
    const bldg = this.spawnBuilding(typeId, x, z, false, rotationY, worker.faction);
    this.orderUnit(worker, { type: 'build', target: bldg }, queue);
    return bldg;
  }

  queueTraining(building, unitTypeId) {
    if (!building.constructed || !building.alive) return false;
    if (building.queue.length >= 5) return false;
    const uType = UNIT_TYPES[unitTypeId];
    if (!uType) return false;
    const res = this.resources[building.faction];

    // Enforce 1-Hero-per-player rule: pick ANY friend at the Hero House, then revive that same Hero if fallen!
    if (uType.isHero) {
      const existingHeroes = this.units.filter((u) => u.alive && u.faction === building.faction && u.type.isHero);
      const queuedHeroes = this.buildings
        .filter((b) => b.alive && b.faction === building.faction)
        .flatMap((b) => b.queue)
        .filter((q) => q.kind === 'unit' && UNIT_TYPES[q.id]?.isHero);
      if (existingHeroes.length + queuedHeroes.length >= 1) {
        if (building.faction === 'PLAYER') {
          this.notify('You can only field 1 Hero at a time! Level them up in combat.', 'danger');
          sound.error();
        }
        return false;
      }
      if (building.faction === 'PLAYER' && res.chosenHeroId && unitTypeId !== res.chosenHeroId) {
        this.notify(`You already picked ${UNIT_TYPES[res.chosenHeroId].name} as your Hero this match!`, 'danger');
        sound.error();
        return false;
      }
    }

    // Classic WC3 rule: First Hero summon at Legend Clubhouse is FREE ($0 Cash, 0 Scrap — just 5 Supply!)
    const isFreeFirstHero = uType.isHero && !res.heroSummonedOnce;
    const goldCost = isFreeFirstHero ? 0 : uType.goldCost;
    const lumberCost = isFreeFirstHero ? 0 : uType.lumberCost;

    const food = this.getFood(building.faction);
    if (food.used + (uType.foodCost || 0) > food.cap) {
      if (building.faction === 'PLAYER') {
        this.notify('Need more Supply! Build a KFC / Taco Bell (B → F).', 'danger');
        sound.error();
      }
      return false;
    }
    if (res.gold < goldCost) {
      if (building.faction === 'PLAYER') {
        this.notify('Not enough Cash!', 'danger');
        sound.error();
      }
      return false;
    }
    if (res.lumber < lumberCost) {
      if (building.faction === 'PLAYER') {
        this.notify('Not enough Newspapers!', 'danger');
        sound.error();
      }
      return false;
    }

    res.gold -= goldCost;
    res.lumber -= lumberCost;
    if (isFreeFirstHero) {
      res.heroSummonedOnce = true;
      res.chosenHeroId = unitTypeId;
    }
    building.queue.push({
      kind: 'unit',
      id: unitTypeId,
      remaining: isFreeFirstHero ? 12 : uType.buildTime,
      total: isFreeFirstHero ? 12 : uType.buildTime,
      goldPaid: goldCost,
      lumberPaid: lumberCost,
    });
    if (building.faction === 'PLAYER') sound.click();
    return true;
  }

  convertFenceToGate(building) {
    if (!building || !building.alive || !building.constructed || !building.type?.isWall || building.isGate) {
      return false;
    }
    const cost = 25;
    const res = this.resources[building.faction];
    if (!res || res.gold < cost) {
      if (building.faction === 'PLAYER') {
        this.notify('Need 25 Cans to build a Gate!', 'danger');
        sound.error();
      }
      return false;
    }
    res.gold -= cost;

    // Automatically merge with an adjacent collinear Fence segment so every built Gate is a wide Double-Swinging Driveway Gate!
    const rotY = building.rotationY || 0;
    const tx = Math.cos(rotY);
    const tz = -Math.sin(rotY);
    let adj = null;
    let bestAlong = Infinity;
    for (const other of this.buildings) {
      if (
        other === building ||
        !other.alive ||
        !other.constructed ||
        other.faction !== building.faction ||
        !other.type?.isWall ||
        other.isGate
      ) {
        continue;
      }
      const dx = other.x - building.x;
      const dz = other.z - building.z;
      const along = Math.abs(dx * tx + dz * tz);
      const perp = Math.abs(-dx * tz + dz * tx);
      if (along >= 1.15 && along <= 2.95 && perp <= 0.8 && along < bestAlong) {
        bestAlong = along;
        adj = other;
      }
    }

    let gateSpan = 1.45;
    if (adj) {
      gateSpan = 2;
      building.x = (building.x + adj.x) * 0.5;
      building.z = (building.z + adj.z) * 0.5;
      building.y = this.terrain.getHeight(building.x, building.z);
      building.mesh.position.set(building.x, building.y, building.z);
      building.maxHp = Math.round(building.maxHp * 1.5);
      building.hp = Math.min(building.maxHp, building.hp + adj.hp * 0.6);
      adj.alive = false;
      adj.selected = false;
      this.group.remove(adj.mesh);
      if (adj.hpEl) {
        adj.hpEl.remove();
        adj.hpEl = null;
      }
    }

    building.isGate = true;
    building.gateSpan = gateSpan;
    building.gateLocked = false;
    building.gateOpen = false;
    building.gateAnim = 0;
    building.selectPop = 1.0;
    convertFenceMeshToGate(building.mesh, building.type.size, gateSpan);
    this.rebuildNavGrid();
    sound.wallClank();
    this.physics.emitSparks(building.x, building.y + 1.5, building.z, 18, {
      color: 0xfacc15,
      colorEnd: 0xff8c00,
      speed: 6.0,
      life: 0.55,
    });
    if (building.faction === 'PLAYER') {
      this.spawnFloatingText(building.x, building.y + 3.0, building.z, '🚪 GATE BUILT!', '#fde047');
      this.notify('🚪 Gate Built', 'build', building);
    }
    return true;
  }

  toggleGateLock(building) {
    if (!building || !building.alive || !building.isGate) return false;
    building.gateLocked = !building.gateLocked;
    if (building.gateLocked) building.gateOpen = false;
    building.selectPop = 1.0;
    this.rebuildNavGrid();
    sound.wallClank();
    if (building.faction === 'PLAYER') {
      this.spawnFloatingText(
        building.x,
        building.y + 3.0,
        building.z,
        building.gateLocked ? '🔒 LOCKED' : '🔓 AUTO-OPEN',
        building.gateLocked ? '#f87171' : '#52ff88'
      );
    }
    return true;
  }

  queueUpgrade(building, upgradeId) {
    if (!building.constructed || !building.alive) return false;
    const upg = UPGRADES[upgradeId];
    if (!upg) return false;
    const res = this.resources[building.faction];
    const curLvl = this.getUpgradeLevel(building.faction, upgradeId);
    if (curLvl >= upg.maxLevel) {
      if (building.faction === this.localFaction) this.notify(`${upg.name} is already maxed!`, 'info');
      return false;
    }
    if (building.queue.some((q) => q.kind === 'upgrade' && q.id === upgradeId)) return false;
    if (res.gold < upg.goldCost || res.lumber < upg.lumberCost) {
      if (building.faction === this.localFaction) {
        this.notify('Not enough Cans or Newspapers for upgrade!', 'danger');
        sound.error();
      }
      return false;
    }
    res.gold -= upg.goldCost;
    res.lumber -= upg.lumberCost;
    building.queue.push({
      kind: 'upgrade',
      id: upgradeId,
      remaining: upg.researchTime,
      total: upg.researchTime,
    });
    if (building.faction === this.localFaction) sound.click();
    return true;
  }

  cancelQueueItem(building, index) {
    const item = building.queue[index];
    if (!item) return;
    const res = this.resources[building.faction];
    if (item.kind === 'unit') {
      const t = UNIT_TYPES[item.id];
      res.gold += t.goldCost;
      res.lumber += t.lumberCost;
    } else if (item.kind === 'upgrade') {
      const u = UPGRADES[item.id];
      res.gold += u.goldCost;
      res.lumber += u.lumberCost;
    }
    building.queue.splice(index, 1);
    sound.click();
  }

  orderUnit(unit, order, append = false) {
    if (!unit.alive) return;
    if (append && unit.order) {
      unit.orderQueue.push(order);
    } else {
      unit.order = order;
      unit.orderQueue = [];
    }
  }

  // === HERO SPELLS & ITEMS ===
  learnHeroSpell(hero, spellId) {
    if (!hero.alive || !hero.type.isHero || hero.skillPoints <= 0) return false;
    const sp = HERO_SPELLS[spellId];
    if (!sp) return false;
    const cur = hero.spellLevels[spellId] || 0;
    if (cur >= sp.maxLevel) return false;
    const req = sp.reqHeroLevel[cur];
    if (hero.level < req) {
      this.notify(`Requires Hero Level ${req}!`, 'danger');
      sound.error();
      return false;
    }
    hero.spellLevels[spellId] = cur + 1;
    hero.skillPoints--;
    this.recalcHeroItemBonuses(hero);
    sound.levelUp();
    this.spawnFloatingText(hero.x, hero.y + 3.2, hero.z, `Learned ${sp.name} Lv.${cur + 1}!`, '#ffd854');
    return true;
  }

  triggerC4Blast(x, z, radius, unitDmg, bldgMult, stunDur, hero, bannerText = null, vfxColor = 0xf97316) {
    const y = this.terrain.getHeight(x, z);
    sound.c4Explosion();
    if (this.callbacks.onShake) this.callbacks.onShake(1.1);
    this.spawnRingVFX(x, z, radius * 1.05, vfxColor, 0.78);
    this.spawnRingVFX(x, z, radius * 0.68, 0xfef08a, 0.5);
    this.spawnRingVFX(x, z, radius * 0.4, 0xffffff, 0.34);
    this.physics.spawnFlashLight(x, y + 3.2, z, vfxColor, 38, 34, 0.75);
    this.physics.emitSparks(x, y + 1.2, z, 72, {
      color: 0xfff3b0,
      colorEnd: 0xff2a00,
      speed: 19,
      upBias: 8.5,
      bounce: 0.58,
      life: 1.05,
      scale: 1.45,
    });
    this.physics.emitSmoke(x, y + 1.4, z, 32, {
      color: 0x524b44,
      colorEnd: 0x171615,
      speed: 9.5,
      upBias: 5.5,
      life: 1.45,
      scale: 1.9,
    });
    this.physics.applyRadialImpulse(x, y + 0.8, z, radius + 3.0, 26, this.units, hero?.faction);
    if (bannerText) {
      this.spawnFloatingText(x, y + 3.8, z, bannerText, '#fde047');
    }

    for (const u of this.units) {
      if (!u.alive || (hero && u.faction === hero.faction)) continue;
      const d = Math.hypot(u.x - x, u.z - z);
      if (d <= radius) {
        const falloff = 1 - (d / radius) * 0.25;
        this.damageEntity(u, unitDmg * falloff, hero);
        if (u.alive) {
          u.stunTimer = Math.max(u.stunTimer, stunDur);
          const ang = Math.atan2(u.z - z, u.x - x);
          u.kbVx = (u.kbVx || 0) + Math.cos(ang) * 14;
          u.kbVz = (u.kbVz || 0) + Math.sin(ang) * 14;
          u.kbVy = Math.max(u.kbVy || 0, 8.5);
        }
      }
    }
    for (const b of this.buildings) {
      if (!b.alive || (hero && b.faction === hero.faction)) continue;
      const d = Math.hypot(b.x - x, b.z - z) - b.radius;
      if (d <= radius) {
        this.damageEntity(b, unitDmg * bldgMult, hero);
      }
    }
  }

  buildAirplaneSpecialMesh() {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3, metalness: 0.75 });
    const stripe = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.4, metalness: 0.3 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.65 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15, metalness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 });

    // Fuselage aligned along +Z (nose at +Z)
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.32, 4.8, 10), metal);
    fuselage.rotation.x = Math.PI / 2;
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.46, 1.15, 10), redMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.z = 2.95;
    const cockpit = new THREE.Mesh(new THREE.SphereGeometry(0.42, 9, 8), glass);
    cockpit.scale.set(0.88, 0.72, 1.55);
    cockpit.position.set(0, 0.34, 1.05);
    const wings = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.12, 1.18), stripe);
    wings.position.set(0, 0.04, 0.35);
    const tailWing = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.1, 0.68), metal);
    tailWing.position.set(0, 0.12, -2.15);
    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.15, 0.85), redMat);
    tailFin.position.set(0, 0.62, -2.1);

    const prop = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 0.06), dark);
    prop.position.z = 3.56;
    g.userData.prop = prop;
    g.add(fuselage, nose, cockpit, wings, tailWing, tailFin, prop);
    g.scale.setScalar(1.22);
    return g;
  }

  buildToiletSpecialMesh() {
    const g = new THREE.Group();
    const porcelain = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.16, metalness: 0.12 });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.7,
      roughness: 0.12,
      transparent: true,
      opacity: 0.88,
    });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.2, metalness: 0.9 });

    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 0.62, 10), porcelain);
    pedestal.position.y = 0.31;
    const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.68, 12, 10), porcelain);
    bowl.scale.set(0.95, 0.68, 1.18);
    bowl.position.set(0, 0.78, 0.18);
    const bowlWater = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.45, 0.16, 12), waterMat);
    bowlWater.position.set(0, 1.05, 0.18);
    const tank = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.05, 0.46), porcelain);
    tank.position.set(0, 1.48, -0.44);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.09, 12), porcelain);
    lid.rotation.x = Math.PI * 0.46;
    lid.position.set(0, 1.54, -0.15);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.1), chrome);
    handle.position.set(-0.56, 1.82, -0.32);
    const geyser = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.42, 4.2, 12), waterMat);
    geyser.position.set(0, 3.0, 0.18);
    g.userData.geyser = geyser;

    g.add(pedestal, bowl, bowlWater, tank, lid, handle, geyser);
    g.scale.setScalar(1.35);
    return g;
  }

  buildBurritoSpecialMesh() {
    const g = new THREE.Group();
    const foil = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.88 });
    const tortilla = new THREE.MeshStandardMaterial({ color: 0xf5deb3, roughness: 0.82 });
    const c4Red = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.55 });
    const tape = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 });
    const led = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xff0000, emissiveIntensity: 2.4 });

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 1.65, 12), foil);
    body.rotation.z = Math.PI / 2;
    const endL = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), foil);
    endL.position.x = -0.82;
    const endR = new THREE.Mesh(new THREE.SphereGeometry(0.44, 10, 8), tortilla);
    endR.position.x = 0.82;
    const strap1 = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.055, 6, 14), tape);
    strap1.rotation.y = Math.PI / 2;
    strap1.position.x = -0.32;
    const strap2 = strap1.clone();
    strap2.position.x = 0.32;
    const c4Brick = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.24, 0.38), c4Red);
    c4Brick.position.set(0, 0.5, 0);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), led);
    beacon.position.set(0, 0.66, 0);
    g.userData.beacon = beacon;

    g.add(body, endL, endR, strap1, strap2, c4Brick, beacon);
    g.scale.setScalar(1.25);
    return g;
  }

  castHeroSpell(hero, spellId, target = null) {
    if (!hero.alive || !hero.type.isHero) return false;
    const sp = HERO_SPELLS[spellId];
    const lvl = hero.spellLevels[spellId] || 0;
    if (!sp || lvl <= 0 || sp.targetType === 'passive') return false;
    if ((hero.spellCooldowns[spellId] || 0) > 0) {
      if (hero.faction === 'PLAYER') {
        this.notify(`${sp.name} is recharging!`, 'danger');
        sound.error();
      }
      return false;
    }
    const cost = sp.manaCost[lvl - 1];
    if (hero.mana < cost) {
      if (hero.faction === 'PLAYER') {
        this.notify('Not enough Energy!', 'danger');
        sound.error();
      }
      return false;
    }

    const eff = sp.effectType;

    // 1. DAN BIGGLE — MAINFRAME ELECTRO-HACK (Instant 15m High-Voltage Chain Lightning Overload!)
    if (eff === 'hackShock') {
      hero.mana -= cost;
      hero.spellCooldowns[spellId] = sp.cooldown[lvl - 1];
      hero.castAnimTimer = 0.65;
      sound.cyberZap();
      if (this.callbacks.onShake) this.callbacks.onShake(0.75);
      this.spawnRingVFX(hero.x, hero.z, sp.radius, 0x22d3ee, 0.72);
      this.spawnRingVFX(hero.x, hero.z, sp.radius * 0.65, 0x4ade80, 0.52);
      this.physics.spawnFlashLight(hero.x, hero.y + 3.0, hero.z, 0x22d3ee, 30, 26, 0.65);
      this.spawnFloatingText(hero.x, hero.y + 3.6, hero.z, sp.bannerText, '#22d3ee');

      const dmg = sp.damage[lvl - 1];
      const stunDur = sp.stun[lvl - 1];
      const boltGroup = new THREE.Group();
      const boltMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.95 });

      const shockTarget = (ent, isBldg = false) => {
        // Build jagged 3-segment 3D lightning arc from Dan's laptop to target!
        const sx = hero.x;
        const sy = hero.y + 1.45;
        const sz = hero.z;
        const ex = ent.x;
        const ey = ent.y + (isBldg ? 1.8 : 1.15);
        const ez = ent.z;
        const pts = [
          new THREE.Vector3(sx, sy, sz),
          new THREE.Vector3(
            THREE.MathUtils.lerp(sx, ex, 0.34) + (Math.random() - 0.5) * 1.4,
            THREE.MathUtils.lerp(sy, ey, 0.34) + 0.9 + Math.random() * 0.8,
            THREE.MathUtils.lerp(sz, ez, 0.34) + (Math.random() - 0.5) * 1.4
          ),
          new THREE.Vector3(
            THREE.MathUtils.lerp(sx, ex, 0.68) + (Math.random() - 0.5) * 1.4,
            THREE.MathUtils.lerp(sy, ey, 0.68) + 0.6 + Math.random() * 0.8,
            THREE.MathUtils.lerp(sz, ez, 0.68) + (Math.random() - 0.5) * 1.4
          ),
          new THREE.Vector3(ex, ey, ez),
        ];
        for (let s = 0; s < 3; s++) {
          const a = pts[s];
          const b = pts[s + 1];
          const segLen = a.distanceTo(b);
          const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, segLen, 5), boltMat);
          cyl.position.copy(a).add(b).multiplyScalar(0.5);
          cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
          boltGroup.add(cyl);
        }

        this.spawnPillarVFX(ent.x, ent.z, 0x22d3ee, 0.55);
        this.physics.emitSparks(ent.x, ey, ent.z, 26, {
          color: 0xa5f3fc,
          colorEnd: 0x0284c7,
          speed: 11,
          upBias: 4.5,
          bounce: 0.5,
          life: 0.75,
          scale: 1.1,
        });
        this.damageEntity(ent, isBldg ? dmg * 0.85 : dmg, hero);
        if (!isBldg && ent.alive) {
          ent.stunTimer = Math.max(ent.stunTimer, stunDur);
          this.spawnFloatingText(ent.x, ent.y + 2.5, ent.z, '⚡ HACKED!', '#67e8f9');
        }
      };

      for (const u of this.units) {
        if (!u.alive || u.faction === hero.faction) continue;
        if (Math.hypot(u.x - hero.x, u.z - hero.z) <= sp.radius) shockTarget(u, false);
      }
      for (const b of this.buildings) {
        if (!b.alive || b.faction === hero.faction || b.type?.isWall) continue;
        if (Math.hypot(b.x - hero.x, b.z - hero.z) - b.radius <= sp.radius) shockTarget(b, true);
      }
      this.group.add(boltGroup);
      this.activeSpecials.push({ kind: 'hackBolts', mesh: boltGroup, mat: boltMat, age: 0, duration: 0.58 });
      return true;
    }

    if (sp.targetType === 'instant' || sp.effectType === 'aoeNova') {
      // Bespoke Hero Ultimate Shockwave!
      const vfxCol = sp.vfxColor ?? 0xffae00;
      hero.mana -= cost;
      hero.spellCooldowns[spellId] = sp.cooldown[lvl - 1];
      hero.castAnimTimer = 0.62;
      sound.ultimateNova();
      if (this.callbacks.onShake) this.callbacks.onShake(0.65);
      this.spawnRingVFX(hero.x, hero.z, sp.radius, vfxCol, 0.72);
      this.spawnRingVFX(hero.x, hero.z, sp.radius * 0.65, 0xffffff, 0.46);
      this.physics.spawnFlashLight(hero.x, hero.y + 3.0, hero.z, vfxCol, 22, 24, 0.6);
      this.physics.emitSparks(hero.x, hero.y + 1.4, hero.z, 52, {
        color: vfxCol,
        colorEnd: 0xff3b00,
        speed: 16,
        bounce: 0.55,
        life: 0.95,
        scale: 1.25,
      });
      this.physics.emitSmoke(hero.x, hero.y + 1.1, hero.z, 20, {
        color: vfxCol,
        colorEnd: 0x262626,
        speed: 8.5,
        life: 1.05,
        scale: 1.45,
      });
      this.physics.applyRadialImpulse(hero.x, hero.y + 0.8, hero.z, sp.radius + 2.5, 22, this.units, hero.faction);
      this.spawnFloatingText(hero.x, hero.y + 3.5, hero.z, sp.bannerText || `${sp.icon} ${sp.name.toUpperCase()}!`, '#ffbe0b');
      for (const u of this.units) {
        if (!u.alive) continue;
        if (Math.hypot(u.x - hero.x, u.z - hero.z) <= sp.radius) {
          if (u.faction === hero.faction) {
            const heal = Math.min(u.maxHp - u.hp, sp.heal[0]);
            u.hp += heal;
            if (heal > 1) this.spawnFloatingText(u.x, u.y + 2.5, u.z, `+${Math.round(heal)}`, '#52ff88');
          } else {
            this.damageEntity(u, sp.damage[0], hero);
          }
        }
      }
      return true;
    }

    if (!target || (!target.isPoint && !target.alive)) return false;
    const tx = target.x;
    const tz = target.z;
    const dist = Math.hypot(tx - hero.x, tz - hero.z);
    if (dist > sp.range) {
      // Walk into spell range first
      this.orderUnit(hero, { type: 'castSpell', spellId, target: target.isPoint ? { x: tx, z: tz, isPoint: true, alive: true } : target });
      return true;
    }

    hero.mana -= cost;
    hero.spellCooldowns[spellId] = sp.cooldown[lvl - 1];
    hero.rotation = Math.atan2(tx - hero.x, tz - hero.z);
    hero.castAnimTimer = 0.58;

    // 2. JASON SCHMIDT — MAYDAY AIRPLANE CRASH STRIKE!
    if (eff === 'airplaneCrash') {
      sound.planeDive();
      const ty = this.terrain.getHeight(tx, tz);
      const approachAng = Math.atan2(tz - hero.z, tx - hero.x);
      const sx = tx - Math.cos(approachAng) * 20;
      const sz = tz - Math.sin(approachAng) * 20;
      const sy = ty + 25;
      const planeMesh = this.buildAirplaneSpecialMesh();
      planeMesh.position.set(sx, sy, sz);
      planeMesh.lookAt(tx, ty + 0.6, tz);
      this.group.add(planeMesh);
      this.spawnRingVFX(tx, tz, sp.radius * 0.55, 0xef4444, 0.82);
      this.spawnFloatingText(hero.x, hero.y + 3.4, hero.z, '📻 MAYDAY AIRSTRIKE INBOUND!', '#fb923c');

      this.activeSpecials.push({
        kind: 'airplaneCrash',
        mesh: planeMesh,
        sx,
        sy,
        sz,
        tx,
        ty,
        tz,
        age: 0,
        duration: 0.82,
        radius: sp.radius,
        damage: sp.damage[lvl - 1],
        stun: sp.stun[lvl - 1],
        bannerText: sp.bannerText,
        hero,
      });
      return true;
    }

    // 3. ANDREW HOLCOMB — OVERFLOWING TOILET TSUNAMI (Washes Everybody Away!)
    if (eff === 'toiletFlood') {
      sound.toiletFlood();
      const ty = this.terrain.getHeight(tx, tz);
      const toiletMesh = this.buildToiletSpecialMesh();
      toiletMesh.position.set(tx, ty, tz);
      this.group.add(toiletMesh);
      if (this.callbacks.onShake) this.callbacks.onShake(0.65);
      this.spawnFloatingText(tx, ty + 3.8, tz, sp.bannerText, '#38bdf8');

      // Immediate eruption splash + sustained tidal push over 1.45s!
      const dmg = sp.damage[lvl - 1];
      const stunDur = sp.stun[lvl - 1];
      for (const u of this.units) {
        if (!u.alive || u.faction === hero.faction) continue;
        const d = Math.hypot(u.x - tx, u.z - tz);
        if (d <= sp.radius) {
          this.damageEntity(u, dmg, hero);
          if (u.alive) u.stunTimer = Math.max(u.stunTimer, stunDur);
        }
      }
      for (const b of this.buildings) {
        if (!b.alive || b.faction === hero.faction) continue;
        if (Math.hypot(b.x - tx, b.z - tz) - b.radius <= sp.radius) {
          this.damageEntity(b, dmg * 0.9, hero);
        }
      }

      this.activeSpecials.push({
        kind: 'toiletFlood',
        mesh: toiletMesh,
        tx,
        ty,
        tz,
        age: 0,
        duration: 1.5,
        waveTick: 0,
        radius: sp.radius,
        hero,
      });
      return true;
    }

    // 4. MATT KELLY — C4 EXPLODING SUPREME BURRITO!
    if (eff === 'burritoBomb') {
      sound.spellCast();
      const ty = this.terrain.getHeight(tx, tz);
      const burritoMesh = this.buildBurritoSpecialMesh();
      const sx = hero.x;
      const sy = hero.y + 1.8;
      const sz = hero.z;
      burritoMesh.position.set(sx, sy, sz);
      this.group.add(burritoMesh);
      this.spawnFloatingText(hero.x, hero.y + 3.3, hero.z, '🌯 FIRE IN THE HOLE!', '#fbbf24');

      this.activeSpecials.push({
        kind: 'burritoBomb',
        mesh: burritoMesh,
        sx,
        sy,
        sz,
        tx,
        ty,
        tz,
        age: 0,
        flightDur: 0.52,
        duration: 1.18,
        beeps: 0,
        radius: sp.radius,
        damage: sp.damage[lvl - 1],
        stun: sp.stun[lvl - 1],
        bannerText: sp.bannerText,
        hero,
      });
      return true;
    }

    // 5. TYLER PITTERLE — SKY-HIGH MEGA KICKFLIP SHOCKWAVE SLAM!
    if (eff === 'kickflipShockwave') {
      sound.spellCast();
      const ty = this.terrain.getHeight(tx, tz);
      this.spawnFloatingText(hero.x, hero.y + 3.4, hero.z, '🛹 SKY KICKFLIP!', '#fb923c');
      this.activeSpecials.push({
        kind: 'kickflipShockwave',
        sx: hero.x,
        sz: hero.z,
        tx,
        ty,
        tz,
        age: 0,
        duration: 0.58,
        radius: sp.radius,
        damage: sp.damage[lvl - 1],
        stun: sp.stun[lvl - 1],
        bannerText: sp.bannerText,
        hero,
      });
      return true;
    }

    sound.spellCast();
    const fallbackEff = eff || (spellId === 'rally_mend' ? 'heal' : 'stunBolt');
    if (fallbackEff === 'heal') {
      const col = sp.vfxColor ?? 0x52ffb8;
      this.spawnPillarVFX(target.x, target.z, col, 0.68);
      this.physics.spawnFlashLight(target.x, target.y + 2.2, target.z, col, 15, 14, 0.5);
      this.physics.emitSparks(target.x, target.y + 0.7, target.z, 26, {
        color: col,
        colorEnd: 0xffffff,
        speed: 4.2,
        upBias: 5.0,
        gravity: 2.0,
        bounce: 0,
        swirl: 6.0,
        life: 0.85,
        scale: 1.0,
      });
      const val = sp.value[lvl - 1];
      if (target.faction === hero.faction) {
        const heal = Math.min(target.maxHp - target.hp, val);
        target.hp += heal;
        this.spawnFloatingText(target.x, target.y + 2.7, target.z, `${sp.icon} +${Math.round(heal)} HP`, '#5cff8d');
      } else {
        this.damageEntity(target, val * 0.55, hero);
      }
    } else if (eff === 'stunBolt') {
      const dmg = sp.damage[lvl - 1];
      const stun = sp.stun[lvl - 1];
      this.spawnProjectile(hero, target, 'starbolt', dmg, stun);
    }
    return true;
  }

  useHeroItem(hero, slotIndex) {
    if (!hero.alive || !hero.type.isHero) return false;
    const item = hero.inventory[slotIndex];
    if (!item || !item.consumable) return false;

    if (item.heal) {
      const amount = Math.min(hero.maxHp - hero.hp, item.heal);
      hero.hp += amount;
      this.spawnPillarVFX(hero.x, hero.z, 0x4dff88, 0.55);
      this.spawnFloatingText(hero.x, hero.y + 2.8, hero.z, `+${Math.round(amount)} HP`, '#5cff8d');
      sound.spellCast();
    }
    if (item.mana) {
      const amount = Math.min(hero.maxMana - hero.mana, item.mana);
      hero.mana += amount;
      this.spawnPillarVFX(hero.x, hero.z, 0x4db8ff, 0.55);
      this.spawnFloatingText(hero.x, hero.y + 2.8, hero.z, `+${Math.round(amount)} Energy`, '#54b8ff');
      sound.spellCast();
    }
    if (item.hasteDuration) {
      this.spawnRingVFX(hero.x, hero.z, 11, 0x54e1ff, 0.6);
      for (const u of this.units) {
        if (u.alive && u.faction === hero.faction && Math.hypot(u.x - hero.x, u.z - hero.z) <= 11) {
          u.hasteTimer = item.hasteDuration;
        }
      }
      this.spawnFloatingText(hero.x, hero.y + 3.0, hero.z, '👟 TURBO HASTE!', '#60f0ff');
      sound.spellCast();
    }
    if (item.frenzyDuration) {
      hero.frenzyTimer = Math.max(hero.frenzyTimer || 0, item.frenzyDuration);
      hero.frenzyBonusDmg = Math.max(hero.frenzyBonusDmg || 0, item.frenzyDamage || 15);
      hero.hasteTimer = Math.max(hero.hasteTimer || 0, item.frenzyDuration);
      if (item.selfDamage && hero.hp > item.selfDamage + 15) {
        hero.hp -= item.selfDamage;
      }
      this.spawnPillarVFX(hero.x, hero.z, item.vfxColor || 0xe879f9, 0.7);
      this.spawnRingVFX(hero.x, hero.z, 5.5, item.vfxColor || 0xe879f9, 0.55);
      this.spawnFloatingText(hero.x, hero.y + 3.2, hero.z, item.banner || '💊 FRENZY!', '#f0abfc');
      sound.spellCast();
    }
    if (item.aoeDamage) {
      const r = item.aoeRadius || 8;
      this.spawnRingVFX(hero.x, hero.z, r, item.vfxColor || 0x84cc16, 0.65);
      for (const u of this.units) {
        if (u.alive && u.faction !== hero.faction && Math.hypot(u.x - hero.x, u.z - hero.z) <= r) {
          this.damageEntity(u, item.aoeDamage, hero);
          if (item.aoeStun && u.alive) {
            u.stunTimer = Math.max(u.stunTimer || 0, item.aoeStun);
          }
        }
      }
      this.spawnFloatingText(hero.x, hero.y + 3.3, hero.z, item.banner || `${item.icon} BOOM!`, '#bef264');
      sound.explosion();
    }
    if (item.aoeHeal) {
      const r = item.aoeRadius || 10;
      this.spawnRingVFX(hero.x, hero.z, r, item.vfxColor || 0x5eead4, 0.65);
      for (const u of this.units) {
        if (u.alive && u.faction === hero.faction && Math.hypot(u.x - hero.x, u.z - hero.z) <= r) {
          u.hp = Math.min(u.maxHp, u.hp + item.aoeHeal);
          if (item.aoeMana && u.maxMana > 0) {
            u.mana = Math.min(u.maxMana, u.mana + item.aoeMana);
          }
        }
      }
      this.spawnFloatingText(hero.x, hero.y + 3.2, hero.z, item.banner || `${item.icon} +${item.aoeHeal} HP!`, '#5eead4');
      sound.spellCast();
    }
    if (item.bonusGold || item.bonusLumber) {
      const res = this.resources[hero.faction];
      if (res) {
        if (item.bonusGold) res.gold += item.bonusGold;
        if (item.bonusLumber) res.lumber += item.bonusLumber;
      }
      this.spawnPillarVFX(hero.x, hero.z, item.vfxColor || 0xfacc15, 0.65);
      this.spawnFloatingText(hero.x, hero.y + 3.2, hero.z, item.banner || `🎟️ +${item.bonusGold || 0} CANS!`, '#fde047');
      sound.gold();
    }
    if (item.isDud) {
      this.spawnRingVFX(hero.x, hero.z, 3.5, item.vfxColor || 0xef4444, 0.5);
      this.spawnFloatingText(hero.x, hero.y + 3.2, hero.z, item.banner || '🎫 NOT A WINNER! $0!', '#f87171');
      sound.alert();
    }

    hero.inventory[slotIndex] = null;
    return true;
  }

  recalcHeroItemBonuses(hero) {
    let bonusHp = 0;
    let bonusArmor = 0;
    let bonusDmg = 0;
    let bonusSpeed = 0;
    let selfRegen = 0;
    for (const item of hero.inventory) {
      if (!item) continue;
      if (item.bonusHp) bonusHp += item.bonusHp;
      if (item.bonusArmor) bonusArmor += item.bonusArmor;
      if (item.bonusDamage) bonusDmg += item.bonusDamage;
      if (item.bonusSpeed) bonusSpeed += item.bonusSpeed;
      if (item.selfRegen) selfRegen += item.selfRegen;
    }
    // Apply Character Passive Skill stat bonuses!
    for (const sid of hero.type.spells || []) {
      const slvl = hero.spellLevels?.[sid] || 0;
      if (slvl <= 0) continue;
      const sp = HERO_SPELLS[sid];
      if (!sp || sp.targetType !== 'passive') continue;
      const idx = Math.min(slvl - 1, (sp.maxLevel || 3) - 1);
      if (sp.bonusHp) bonusHp += sp.bonusHp[idx] || 0;
      if (sp.bonusDamage) bonusDmg += sp.bonusDamage[idx] || 0;
      if (sp.armorBonus && sp.effectType === 'passiveAura') bonusArmor += sp.armorBonus[idx] || 0;
      if (sp.bonusSpeed) bonusSpeed += sp.bonusSpeed[idx] || 0;
      if (sp.selfRegen) selfRegen += sp.selfRegen[idx] || 0;
    }
    hero.passiveBonusSpeed = bonusSpeed;
    hero.passiveSelfRegen = selfRegen;

    const atkLvl = this.getUpgradeLevel(hero.faction, 'street_gear');
    const cardLvl = this.getUpgradeLevel(hero.faction, 'cardboard_armor');
    const lvlBonus = hero.level - 1;
    const oldMax = hero.maxHp;
    hero.maxHp = hero.type.maxHp + lvlBonus * 70 + bonusHp + cardLvl * 50;
    if (hero.maxHp > oldMax) hero.hp += hero.maxHp - oldMax;
    hero.hp = Math.min(hero.hp, hero.maxHp);
    hero.maxMana = hero.type.maxMana + lvlBonus * 30;
    hero.armor = hero.type.armor + Math.floor(lvlBonus * 0.7) + bonusArmor + cardLvl * 2;
    hero.damage = hero.type.damage + lvlBonus * 5 + bonusDmg + atkLvl * 4;
  }

  grantHeroXP(x, z, faction, xpAmount) {
    const nearbyHeroes = this.units.filter(
      (u) => u.alive && u.faction === faction && u.type.isHero && Math.hypot(u.x - x, u.z - z) <= 28
    );
    if (nearbyHeroes.length === 0) return;
    const share = Math.round(xpAmount / nearbyHeroes.length);
    for (const hero of nearbyHeroes) {
      if (hero.level >= 10) continue;
      hero.xp += share;
      if (faction === 'PLAYER') {
        this.spawnFloatingText(hero.x, hero.y + 3.0, hero.z, `+${share} XP`, '#c88cff');
      }
      while (hero.level < 10 && hero.xp >= XP_THRESHOLDS[hero.level]) {
        hero.level++;
        hero.skillPoints++;
        this.recalcHeroItemBonuses(hero);
        hero.hp = hero.maxHp;
        hero.mana = hero.maxMana;
        this.spawnPillarVFX(hero.x, hero.z, 0xffd84d, 1.1);
        this.spawnRingVFX(hero.x, hero.z, 4.5, 0xffd84d, 0.8);
        this.physics.spawnFlashLight(hero.x, hero.y + 3.2, hero.z, 0xffd84d, 22, 18, 0.8);
        this.physics.emitSparks(hero.x, hero.y + 0.6, hero.z, 48, {
          color: 0xfff3a3,
          colorEnd: 0xffae00,
          speed: 5.5,
          upBias: 7.5,
          gravity: 1.5,
          bounce: 0,
          swirl: 8.0,
          life: 1.15,
          scale: 1.25,
        });
        if (faction === 'PLAYER') {
          sound.levelUp();
          sound.playUnitVoice(hero, 'levelup', this.mapConfig.name);
          this.spawnFloatingText(hero.x, hero.y + 3.8, hero.z, `⭐ LEVEL ${hero.level}!`, '#ffd854');
          this.notify(`${hero.type.name} reached Level ${hero.level}! Press O to learn a skill.`, 'gold', hero);
        }
      }
    }
  }

  // === COMBAT, PROJECTILES & VFX ===
  spawnProjectile(source, target, type, damage, stunDuration = 0) {
    const mesh = createProjectileMesh(type);
    const sy = source.y + (source.kind === 'building' ? 4.8 : 1.5);
    mesh.position.set(source.x, sy, source.z);
    this.group.add(mesh);
    if (type === 'trash' && source.faction === 'PLAYER') sound.trashThrow();

    this.projectiles.push({
      mesh,
      source,
      target,
      type,
      damage,
      stunDuration,
      x: source.x,
      y: sy,
      z: source.z,
      speed: type === 'trash' ? 18 : 26,
      arc: type === 'trash' ? 2.6 : 0.7,
      progress: 0,
      startX: source.x,
      startY: sy,
      startZ: source.z,
      alive: true,
    });
  }

  damageEntity(target, rawDamage, attacker) {
    if (!target.alive) return;
    if (attacker && attacker.frenzyTimer > 0 && attacker.frenzyBonusDmg) {
      rawDamage += attacker.frenzyBonusDmg;
    }
    // Check nearby Hero Passive Aura bonus armor (works across all 5 Roommate Heroes' bespoke passive auras!)
    let bonusArmor = 0;
    if (target.kind === 'unit') {
      for (const u of this.units) {
        if (u.alive && u.faction === target.faction && u.type.isHero) {
          for (const spId of u.type.spells || []) {
            const sp = HERO_SPELLS[spId];
            if (sp?.effectType === 'passiveAura') {
              const alvl = u.spellLevels[spId] || 0;
              if (alvl > 0 && Math.hypot(u.x - target.x, u.z - target.z) <= sp.radius) {
                bonusArmor = Math.max(bonusArmor, sp.armorBonus[alvl - 1]);
              }
            }
          }
        }
      }
    }
    const totalArmor = (target.armor || 0) + bonusArmor;
    const reduction = (totalArmor * 0.06) / (1 + totalArmor * 0.06);
    const dmg = Math.max(2, Math.round(rawDamage * (1 - reduction)));
    target.hp -= dmg;

    // Intense combat hit sparks, physics knockback, hit-recoil & floating damage numbers!
    if (target.mesh?.visible) {
      const hitColor = attacker?.type?.isHero ? 0xffd84d : attacker?.faction === 'PLAYER' ? 0xff922b : 0xff3b3b;
      this.physics.emitSparks(target.x, target.y + 1.25, target.z, attacker?.type?.isHero ? 18 : 10, {
        color: hitColor,
        colorEnd: 0xff3b00,
        speed: attacker?.type?.isHero ? 10.5 : 7.2,
        bounce: 0.62,
        life: 0.62,
        scale: attacker?.type?.isHero ? 1.15 : 0.85,
      });
      if (target.kind === 'unit' && attacker && (attacker.type?.isHero || attacker.typeId === 'cart_charger' || rawDamage >= 35)) {
        const dx = target.x - attacker.x;
        const dz = target.z - attacker.z;
        const d = Math.max(0.1, Math.hypot(dx, dz));
        const kb = attacker.typeId === 'cart_charger' ? 9.5 : attacker.type?.isHero ? 6.5 : 4.5;
        target.kbVx = (target.kbVx || 0) + (dx / d) * kb * (target.type?.isHero ? 0.45 : 1.0);
        target.kbVz = (target.kbVz || 0) + (dz / d) * kb * (target.type?.isHero ? 0.45 : 1.0);
        target.kbVy = Math.max(target.kbVy || 0, 2.2);
      }
      // Units flinch briskly on hit — NEVER buildings (keeps buildings firmly planted on the ground!)
      if (target.kind === 'unit' && target.mesh.userData.body) {
        target.mesh.userData.body.position.y += 0.1;
        target.flinchTimer = 0.18;
      }
      if (attacker?.faction === 'PLAYER' || target.faction === 'PLAYER') {
        this.spawnFloatingText(
          target.x + (Math.random() - 0.5) * 0.8,
          target.y + 2.2,
          target.z,
          `-${dmg}`,
          attacker?.faction === 'PLAYER' ? '#ffda55' : '#ff6666'
        );
      }
    }

    if (target.faction === 'PLAYER') {
      const now = performance.now();
      if (now - this.lastAttackAlertTime > 7000) {
        this.lastAttackAlertTime = now;
        sound.alert();
        this.notify(
          target.kind === 'building'
            ? `Your ${target.type.name} is under attack! (Space to jump)`
            : `Your forces are under attack! (Space to jump)`,
          'danger',
          target
        );
      }
    }

    // Neutral creep aggro retaliation
    if (target.kind === 'unit' && target.faction === 'NEUTRAL' && attacker?.alive) {
      if (!target.order || target.order.type !== 'attack') {
        target.order = { type: 'attack', target: attacker };
      }
    }

    if (target.hp <= 0) {
      this.killEntity(target, attacker);
    }
  }

  killEntity(entity, killer) {
    if (!entity.alive) return;
    entity.alive = false;
    entity.selected = false;
    if (entity.hpEl) {
      entity.hpEl.remove();
      entity.hpEl = null;
    }

    const wasVisible = entity.mesh?.visible;
    if (entity.kind === 'unit' && wasVisible) {
      // Launch unit as a tumbling 3D physics ragdoll away from the killing blow!
      const impX = killer ? (entity.x - killer.x) * 3.5 : 0;
      const impZ = killer ? (entity.z - killer.z) * 3.5 : 0;
      this.physics.spawnRagdoll(entity.mesh, entity.x, entity.y, entity.z, impX, impZ);
      this.physics.emitSparks(entity.x, entity.y + 1.1, entity.z, 24, {
        color: 0xffc845,
        colorEnd: 0xff3b00,
        speed: 9.5,
        bounce: 0.62,
        life: 0.8,
      });
      this.physics.emitSmoke(entity.x, entity.y + 0.9, entity.z, 10, {
        color: 0x6b6b6b,
        colorEnd: 0x222222,
        speed: 4.2,
        life: 0.95,
      });
    } else {
      if (entity.kind === 'building') {
        this.rebuildNavGrid();
        if (entity.mesh?.userData?.selectionRing) entity.mesh.userData.selectionRing.visible = false;
        if (entity.mesh?.userData?.scaffold) entity.mesh.userData.scaffold.visible = false;
        sound.buildingCollapse();
        if (this.callbacks.onShake) this.callbacks.onShake(0.65);
        // Clean, snappy grounded building destruction -> explode right on the pad (ZERO lifting off the ground!)
        this.collapsingBuildings.push({
          mesh: entity.mesh,
          x: entity.x,
          y: entity.y,
          z: entity.z,
          radius: entity.radius,
          age: 0,
          duration: 0.34,
          nextBlast: 0.04,
          shattered: false,
        });
      } else {
        this.group.remove(entity.mesh);
      }
    }

    this.spawnRingVFX(entity.x, entity.z, entity.radius * 2.6, 0xff5533, 0.55);
    if (this.callbacks.onShake) this.callbacks.onShake(entity.kind === 'building' ? 0.65 : 0.24);
    if (entity.kind === 'unit' && wasVisible) {
      sound.deathYell();
      sound.playUnitVoice(entity, 'death', this.mapConfig.name);
    }

    if (killer && killer.faction !== entity.faction) {
      if (killer.faction === 'PLAYER') this.stats.enemiesDefeated++;
      if (entity.type.xpBounty) {
        this.grantHeroXP(entity.x, entity.z, killer.faction, entity.type.xpBounty);
      }
      if (entity.type.goldBounty && this.resources[killer.faction]) {
        this.resources[killer.faction].gold += entity.type.goldBounty;
        if (killer.faction === 'PLAYER') {
          this.stats.cashEarned += entity.type.goldBounty;
          this.spawnFloatingText(entity.x, entity.y + 2.4, entity.z, `+$${entity.type.goldBounty}`, '#ffd44d');
          sound.gold();
        }
      }
      if (entity.type.dropsItem) {
        const pool =
          entity.type.lootPool && entity.type.lootPool.length > 0
            ? entity.type.lootPool.map((id) => ITEMS[id]).filter(Boolean)
            : Object.values(ITEMS);
        const item = pool[Math.floor(Math.random() * pool.length)];
        if (item) this.spawnItemDrop(item, entity.x, entity.z);
      }
    }

    if (entity.faction === 'PLAYER' && entity.type.isHero) {
      this.notify(`${entity.type.name} has fallen! Revive them at the Legend Clubhouse (A).`, 'danger', entity);
      sound.alert();
    }

    this.checkWinLoss();
  }

  spawnItemDrop(item, x, z) {
    const mesh = createItemDropMesh();
    const y = this.terrain.getHeight(x, z);
    mesh.position.set(x, y, z);
    this.group.add(mesh);
    this.itemDrops.push({
      id: `item_${nextEntityId++}`,
      item,
      x,
      z,
      y,
      mesh,
      alive: true,
    });
    if (!this._initializingMap) {
      this.spawnFloatingText(x, y + 2.2, z, `${item.icon} ${item.name} dropped!`, '#ffd854');
    }
  }

  spawnSelectionPop(entity) {
    if (!entity || !entity.alive) return;
    const col =
      entity.faction === 'ENEMY'
        ? 0xff5252
        : entity.type?.isHero
        ? 0xffd84d
        : 0x38f28c;
    this.spawnRingVFX(entity.x, entity.z, Math.max(1.25, (entity.radius || 0.8) * 1.85), col, 0.28);
  }

  spawnClickMarker(x, z, colorHex = 0x3dff7a) {
    const isAttack = colorHex === 0xff4545;
    // Crisp, clean concentric RTS ground indicator rings (zero messy clutter!)
    this.spawnRingVFX(x, z, isAttack ? 2.15 : 1.75, colorHex, 0.44);
    this.spawnRingVFX(x, z, isAttack ? 1.25 : 1.05, 0xffffff, 0.26);
    // Sleek plunging diamond-chevron order pin
    const arrowGeo = new THREE.ConeGeometry(isAttack ? 0.54 : 0.44, isAttack ? 1.35 : 1.12, 4);
    arrowGeo.rotateX(Math.PI);
    const arrowMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.96,
      depthTest: false,
    });
    const arrow = new THREE.Mesh(arrowGeo, arrowMat);
    arrow.renderOrder = 14;
    const baseY = this.terrain.getHeight(x, z);
    arrow.position.set(x, baseY + 2.35, z);
    this.group.add(arrow);
    this.vfx.push({ kind: 'chevron', mesh: arrow, baseY, age: 0, duration: 0.46 });
  }

  spawnParticleBurst(x, y, z, colorHex, count = 10, speed = 5.5) {
    // Cap total live VFX meshes for rock-solid 60 FPS even in massive battles
    if (this.vfx.length > 260) return;
    if (!this.particleGeo) this.particleGeo = new THREE.OctahedronGeometry(0.28, 0);
    const geo = this.particleGeo;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.98,
      });
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = 12;
      m.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.75) * speed;
      const vy = (0.6 + Math.random() * 0.85) * speed;
      this.group.add(m);
      this.vfx.push({
        kind: 'particle',
        mesh: m,
        sharedGeo: true,
        vx: Math.cos(ang) * spd,
        vy,
        vz: Math.sin(ang) * spd,
        age: 0,
        duration: 0.52 + Math.random() * 0.34,
      });
    }
  }

  spawnRingVFX(x, z, maxRadius, colorHex, duration = 0.5) {
    const geo = new THREE.RingGeometry(0.42, 0.78, 28);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      depthTest: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 12;
    mesh.position.set(x, this.terrain.getHeight(x, z) + 0.34, z);
    this.group.add(mesh);
    this.vfx.push({ kind: 'ring', mesh, maxRadius, age: 0, duration });
  }

  spawnPillarVFX(x, z, colorHex, duration = 0.7) {
    const geo = new THREE.CylinderGeometry(0.75, 1.05, 8.5, 12, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, this.terrain.getHeight(x, z) + 4.2, z);
    this.group.add(mesh);
    this.vfx.push({ kind: 'pillar', mesh, age: 0, duration });
  }

  spawnFloatingText(x, y, z, text, color = '#ffffff') {
    const container = document.getElementById('world-overlays');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'floating-text';
    el.style.color = color;
    el.textContent = text;
    container.appendChild(el);
    this.floatingTexts.push({ x, y, z, el, age: 0, duration: 1.35 });
  }

  checkWinLoss() {
    if (this.gameOver) return;
    // Fences/Gates do NOT count toward survival — victory triggers once all main buildings AND all characters are wiped out!
    const hasActiveForces = (faction) => {
      const hasMainBuilding = this.buildings.some(
        (b) => b.alive && b.faction === faction && !b.type?.isWall
      );
      if (hasMainBuilding) return true;
      return this.units.some((u) => u.alive && u.faction === faction);
    };
    const foeFaction = this.localFaction === 'PLAYER' ? 'ENEMY' : 'PLAYER';
    if (!hasActiveForces(foeFaction)) {
      this.gameOver = 'VICTORY';
      sound.levelUp();
      if (this.callbacks.onGameOver) this.callbacks.onGameOver('VICTORY');
    } else if (!hasActiveForces(this.localFaction)) {
      this.gameOver = 'DEFEAT';
      sound.alert();
      if (this.callbacks.onGameOver) this.callbacks.onGameOver('DEFEAT');
    }
  }

  // === HOST-AUTHORITATIVE 2-PLAYER WEBRTC SYNC ===
  serializeSnapshot() {
    return {
      type: 'snap',
      dayTime: +this.dayTime.toFixed(3),
      dayCount: this.dayCount,
      gameOver: this.gameOver,
      resources: this.resources,
      units: this.units
        .filter((u) => u.alive)
        .map((u) => [
          u.id,
          u.typeId,
          u.faction,
          +u.x.toFixed(2),
          +u.z.toFixed(2),
          +u.rotation.toFixed(2),
          Math.round(u.hp),
          Math.round(u.maxHp),
          Math.round(u.mana),
          u.level,
          u.xp,
          u.skillPoints,
        ]),
      buildings: this.buildings
        .filter((b) => b.alive)
        .map((b) => [
          b.id,
          b.typeId,
          b.faction,
          +b.x.toFixed(2),
          +b.z.toFixed(2),
          +(b.rotationY || 0).toFixed(2),
          Math.round(b.hp),
          b.constructed ? 1 : 0,
          +b.buildProgress.toFixed(2),
          b.queue.map((q) => ({ kind: q.kind, id: q.id, remaining: +q.remaining.toFixed(1), total: q.total })),
          b.isGate ? +(b.gateSpan || 2).toFixed(2) : 0,
          b.gateLocked ? 1 : 0,
        ]),
    };
  }

  applySnapshot(snap) {
    if (!snap || snap.type !== 'snap') return;
    this.dayTime = snap.dayTime;
    this.dayCount = snap.dayCount;
    this.resources = snap.resources;

    // Sync Units
    const seenUnits = new Set();
    for (const row of snap.units) {
      const [id, typeId, faction, x, z, rot, hp, maxHp, mana, level, xp, sp] = row;
      seenUnits.add(id);
      let u = this.units.find((e) => e.id === id);
      if (!u) u = this.spawnUnit(typeId, x, z, faction, id);
      if (!u) continue;
      u.x = x;
      u.z = z;
      u.y = this.terrain.getHeight(x, z);
      u.rotation = rot;
      u.hp = hp;
      u.maxHp = maxHp;
      u.mana = mana;
      u.level = level;
      u.xp = xp;
      u.skillPoints = sp;
      u.mesh.position.set(u.x, u.y, u.z);
      u.mesh.rotation.y = u.rotation;
    }
    for (const u of this.units) {
      if (u.alive && !seenUnits.has(u.id)) {
        u.alive = false;
        u.selected = false;
        this.group.remove(u.mesh);
        if (u.hpEl) { u.hpEl.remove(); u.hpEl = null; }
      }
    }

    // Sync Buildings
    const seenBldgs = new Set();
    for (const row of snap.buildings) {
      const [id, typeId, faction, x, z, rotY, hp, constructed, prog, queue, gateSpan, gateLocked] = row;
      seenBldgs.add(id);
      let b = this.buildings.find((e) => e.id === id);
      if (!b) b = this.spawnBuilding(typeId, x, z, !!constructed, rotY, faction, id);
      if (!b) continue;
      if (Math.abs(b.x - x) > 0.01 || Math.abs(b.z - z) > 0.01) {
        b.x = x;
        b.z = z;
        b.y = this.terrain.getHeight(x, z);
        b.mesh.position.set(b.x, b.y, b.z);
        this.rebuildNavGrid();
      }
      if (gateSpan && !b.isGate) {
        b.isGate = true;
        b.gateSpan = gateSpan;
        b.gateOpen = false;
        b.gateAnim = 0;
        convertFenceMeshToGate(b.mesh, b.type.size, gateSpan);
        this.rebuildNavGrid();
      }
      if (b.isGate && b.gateLocked !== !!gateLocked) {
        b.gateLocked = !!gateLocked;
        this.rebuildNavGrid();
      }
      b.hp = hp;
      b.constructed = !!constructed;
      b.buildProgress = prog;
      b.queue = queue || [];
      if (b.constructed) {
        b.mesh.userData.body.scale.setScalar(0.82);
        if (b.mesh.userData.scaffold) b.mesh.userData.scaffold.visible = false;
      } else {
        b.mesh.userData.body.scale.set(0.82, (0.15 + prog * 0.85) * 0.82, 0.82);
        if (b.mesh.userData.scaffold) b.mesh.userData.scaffold.visible = true;
      }
    }
    for (const b of this.buildings) {
      if (b.alive && !seenBldgs.has(b.id)) {
        b.alive = false;
        b.selected = false;
        this.group.remove(b.mesh);
        if (b.hpEl) { b.hpEl.remove(); b.hpEl = null; }
      }
    }

    if (snap.gameOver && !this.gameOver) {
      // Host perspective VICTORY = Guest DEFEAT, Host DEFEAT = Guest VICTORY
      const guestResult = snap.gameOver === 'VICTORY' ? 'DEFEAT' : 'VICTORY';
      this.gameOver = guestResult;
      if (this.callbacks.onGameOver) this.callbacks.onGameOver(guestResult);
    }
  }

  applyRemoteCommand(faction, cmd) {
    if (!cmd) return;
    const findUnit = (id) => this.units.find((u) => u.alive && u.id === id && u.faction === faction);
    const findAny = (id) =>
      this.units.find((u) => u.alive && u.id === id) ||
      this.buildings.find((b) => b.alive && b.id === id);
    const findBldg = (id) => this.buildings.find((b) => b.alive && b.id === id && b.faction === faction);

    if (cmd.action === 'move' || cmd.action === 'attackMove' || cmd.action === 'patrol') {
      const units = (cmd.unitIds || []).map(findUnit).filter(Boolean);
      units.forEach((u, i) => {
        const ord =
          cmd.action === 'patrol'
            ? { type: 'patrol', startX: u.x, startZ: u.z, x: cmd.x + (i % 3), z: cmd.z + Math.floor(i / 3), returning: false }
            : { type: cmd.action, x: cmd.x + ((i % 3) - 1) * 1.5, z: cmd.z + Math.floor(i / 3) * 1.5 };
        this.orderUnit(u, ord, !!cmd.append);
      });
    } else if (cmd.action === 'attack') {
      const target = findAny(cmd.targetId);
      if (!target) return;
      (cmd.unitIds || []).map(findUnit).filter(Boolean).forEach((u) => this.orderUnit(u, { type: 'attack', target }, !!cmd.append));
    } else if (cmd.action === 'gatherGold') {
      const mine = this.goldMines.find((m) => m.id === cmd.targetId) || this.findNearestGoldMine(cmd.x, cmd.z);
      if (!mine) return;
      (cmd.unitIds || []).map(findUnit).filter(Boolean).forEach((u) => this.orderUnit(u, { type: 'gatherGold', target: mine }, !!cmd.append));
    } else if (cmd.action === 'gatherLumber') {
      const tree = this.terrain.trees.find((t) => t.id === cmd.targetId) || this.findNearestTree(cmd.x, cmd.z);
      if (!tree) return;
      (cmd.unitIds || []).map(findUnit).filter(Boolean).forEach((u) => this.orderUnit(u, { type: 'gatherLumber', target: tree }, !!cmd.append));
    } else if (cmd.action === 'build') {
      const w = findUnit(cmd.workerId);
      if (w) this.startConstruction(w, cmd.bldgType, cmd.x, cmd.z, !!cmd.queue, cmd.rotY || 0);
    } else if (cmd.action === 'repair') {
      const b = findBldg(cmd.targetId);
      if (!b) return;
      (cmd.unitIds || []).map(findUnit).filter(Boolean).forEach((u) => this.orderUnit(u, { type: 'build', target: b }, !!cmd.append));
    } else if (cmd.action === 'train') {
      const b = findBldg(cmd.bldgId);
      if (b) this.queueTraining(b, cmd.unitType);
    } else if (cmd.action === 'upgrade') {
      const b = findBldg(cmd.bldgId);
      if (b) this.queueUpgrade(b, cmd.upgradeId);
    } else if (cmd.action === 'convertGate') {
      const b = findBldg(cmd.bldgId);
      if (b) this.convertFenceToGate(b);
    } else if (cmd.action === 'toggleGateLock') {
      const b = findBldg(cmd.bldgId);
      if (b) this.toggleGateLock(b);
    } else if (cmd.action === 'stop') {
      (cmd.unitIds || []).map(findUnit).filter(Boolean).forEach((u) => { u.order = null; u.orderQueue = []; });
    } else if (cmd.action === 'hold') {
      (cmd.unitIds || []).map(findUnit).filter(Boolean).forEach((u) => this.orderUnit(u, { type: 'hold' }));
    } else if (cmd.action === 'learnSpell') {
      const h = findUnit(cmd.heroId);
      if (h) this.learnHeroSpell(h, cmd.spellId);
    } else if (cmd.action === 'castSpell') {
      const h = findUnit(cmd.heroId);
      const t = cmd.targetId
        ? findAny(cmd.targetId)
        : typeof cmd.x === 'number' && typeof cmd.z === 'number'
        ? { x: cmd.x, z: cmd.z, isPoint: true, alive: true }
        : null;
      if (h) this.castHeroSpell(h, cmd.spellId, t);
    } else if (cmd.action === 'rally') {
      const b = findBldg(cmd.bldgId);
      if (b) {
        b.rallyX = cmd.x;
        b.rallyZ = cmd.z;
        if (cmd.rallyKind === 'mine') {
          const mine = this.goldMines.find((m) => m.id === cmd.rallyTargetId) || this.findNearestGoldMine(cmd.x, cmd.z);
          b.rallyTarget = mine ? { kind: 'mine', target: mine } : null;
        } else if (cmd.rallyKind === 'tree') {
          const tree = this.terrain.trees.find((t) => t.id === cmd.rallyTargetId) || this.findNearestTree(cmd.x, cmd.z);
          b.rallyTarget = tree ? { kind: 'tree', target: tree } : null;
        } else {
          b.rallyTarget = null;
        }
      }
    }
  }

  // === HELPERS ===
  findNearestGoldMine(x, z) {
    let best = null;
    let bestD = Infinity;
    for (const m of this.goldMines) {
      if (m.gold <= 0) continue;
      const d = Math.hypot(m.x - x, m.z - z);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }

  findNearestTree(x, z) {
    let best = null;
    let bestD = Infinity;
    for (const t of this.terrain.trees) {
      if (!t.alive) continue;
      const d = Math.hypot(t.x - x, t.z - z);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    return best;
  }

  findNearestDropOff(faction, resourceType, x, z) {
    let best = null;
    let bestD = Infinity;
    for (const b of this.buildings) {
      if (!b.alive || !b.constructed || b.faction !== faction) continue;
      const drop = b.type.isDropOff;
      if (drop === 'both' || drop === resourceType) {
        const d = Math.hypot(b.x - x, b.z - z);
        if (d < bestD) {
          bestD = d;
          best = b;
        }
      }
    }
    return best;
  }

  findNearestEnemy(x, z, faction, maxRange) {
    let best = null;
    let bestD = maxRange;
    for (const u of this.units) {
      if (!u.alive || u.faction === faction) continue;
      if (faction === 'PLAYER' && u.faction === 'NEUTRAL') {
        // Only auto-engage neutral creeps if closer than 8.5
        const d = Math.hypot(u.x - x, u.z - z);
        if (d < Math.min(bestD, 8.5)) {
          bestD = d;
          best = u;
        }
        continue;
      }
      const d = Math.hypot(u.x - x, u.z - z);
      if (d < bestD) {
        bestD = d;
        best = u;
      }
    }
    if (!best) {
      let bestWall = null;
      let bestWallD = maxRange;
      for (const b of this.buildings) {
        if (!b.alive || b.faction === faction || b.faction === 'NEUTRAL') continue;
        const d = Math.hypot(b.x - x, b.z - z) - b.radius;
        if (b.type?.isWall) {
          if (d < bestWallD) {
            bestWallD = d;
            bestWall = b;
          }
        } else if (d < bestD) {
          bestD = d;
          best = b;
        }
      }
      if (!best) best = bestWall;
    }
    return best;
  }

  // === MAIN TICK ===
  update(dt, sunLight, ambientLight) {
    if (this.gameOver) return;
    this.stats.timeElapsed += dt;

    // Smooth California Day/Night cycle (atmosphere & lighting driven by main.js updateAtmosphere!)
    this.dayTime += dt / 180;
    if (this.dayTime >= 1) {
      this.dayTime -= 1;
      this.dayCount++;
    }

    // Animate Dumpster floating golden crystals & building rooftop beacons
    const tNow = this.stats.timeElapsed;
    for (const m of this.goldMines) {
      if (m.mesh.userData.crystal) {
        m.mesh.userData.crystal.rotation.y = tNow * 1.8;
        m.mesh.userData.crystal.position.y = 3.8 + Math.sin(tNow * 2.6) * 0.25;
      }
    }

    this.updateBuildings(dt, tNow);
    this.updateCollapsingBuildings(dt);
    this.updateUnits(dt);
    this.updateProjectiles(dt);
    this.updateVFX(dt);
    this.physics.interactWithUnits(this.units, dt);
    this.physics.update(dt, this.buildings);

    // Fog of War refresh (6x/sec for buttery FPS)
    this.fogTimer += dt;
    if (this.fogTimer >= 0.16) {
      this.fogTimer = 0;
      this.updateFog();
    }
  }

  updateFog() {
    const mine = this.localFaction;
    const sources = [];
    for (const u of this.units) {
      if (u.alive && u.faction === mine) {
        sources.push({ x: u.x, z: u.z, range: u.type.sightRange });
      }
    }
    for (const b of this.buildings) {
      if (b.alive && b.faction === mine) {
        sources.push({ x: b.x, z: b.z, range: b.constructed ? b.type.sightRange : 10 });
      }
    }
    this.terrain.updateFogOfWar(sources);

    // Hide enemy/neutral units inside Fog of War!
    for (const u of this.units) {
      if (!u.alive) continue;
      const vis = u.faction === mine || this.terrain.isVisible(u.x, u.z);
      u.mesh.visible = vis;
    }
    for (const b of this.buildings) {
      if (!b.alive) continue;
      // Keep base structures, store signs & graphics visible when panning over enemy territory (units stay hidden in fog!)
      b.mesh.visible = true;
    }
    for (const drop of this.itemDrops) {
      if (drop.alive) drop.mesh.visible = this.terrain.isVisible(drop.x, drop.z);
    }
  }

  updateBuildings(dt, tNow) {
    for (const b of this.buildings) {
      if (!b.alive) continue;
      if (b.mesh.userData.beacon) {
        b.mesh.userData.beacon.rotation.y = tNow * 1.4;
      }
      if (b.mesh.userData.flag) {
        b.mesh.userData.flag.rotation.y = Math.sin(tNow * 5.2) * 0.25;
      }

      // Animate piece-by-piece spring pop-in during construction + squash-and-stretch settle bounce on completion!
      if (!b.constructed && b.buildParts && b.buildParts.length > 0) {
        if (b.mesh.userData.scaffold) {
          const sy = Math.min(1.08, 0.25 + b.buildProgress * 0.9);
          b.mesh.userData.scaffold.scale.set(1, sy, 1);
        }
        for (let pi = 0; pi < b.buildParts.length; pi++) {
          const part = b.buildParts[pi];
          if (b.buildProgress >= part.threshold) {
            if (!part.revealed) {
              part.revealed = true;
              part.obj.visible = true;
              part.popAge = 0;
              if (b.mesh.visible) {
                this.physics.emitSparks(b.x, b.y + Math.max(0.8, part.origY), b.z, 8, {
                  color: 0xffe066,
                  colorEnd: 0xff8c00,
                  speed: 5.5,
                  bounce: 0.5,
                  life: 0.45,
                  scale: 0.75,
                });
                this.physics.emitSmoke(b.x, b.y + 0.4, b.z, 3, {
                  color: 0xa89f91,
                  colorEnd: 0x5c574f,
                  speed: 2.5,
                  life: 0.6,
                  scale: 0.9,
                });
                if (b.faction === this.localFaction) sound.hammerTap();
              }
            }
            part.popAge = Math.min(0.32, part.popAge + dt);
            const t = part.popAge / 0.32;
            // Elastic overshoot bounce as each wall/window/roof/sign drops into place!
            const c1 = 1.70158;
            const ease = 1 + (c1 + 1) * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
            const sc = Math.max(0.05, ease);
            part.obj.scale.set(part.origScale.x * sc, part.origScale.y * sc, part.origScale.z * sc);
            part.obj.position.y = part.origY + (1 - Math.min(1, t * 1.15)) * 1.15;
          }
        }
        continue;
      }

      if (b.completeBounce > 0) {
        b.completeBounce = Math.max(0, b.completeBounce - dt);
        const bt = 1 - b.completeBounce / 0.42;
        const squash = Math.sin(bt * Math.PI * 2.5) * (1 - bt) * 0.16;
        b.mesh.userData.body.scale.set(0.82 * (1 - squash * 0.5), 0.82 * (1 + squash), 0.82 * (1 - squash * 0.5));
        if (b.completeBounce <= 0) b.mesh.userData.body.scale.setScalar(0.82);
      }

      if (!b.constructed) continue;

      // Smoothly animate Fence Gate doors (auto-open for nearby friendly units, stay shut for enemies!)
      if (b.isGate) {
        let shouldOpen = false;
        if (!b.gateLocked) {
          let allyNear = false;
          let enemyNear = false;
          for (const u of this.units) {
            if (!u.alive) continue;
            const d = Math.hypot(u.x - b.x, u.z - b.z);
            if (u.faction === b.faction && d < 6.0) allyNear = true;
            else if (u.faction !== b.faction && u.faction !== 'NEUTRAL' && d < 4.2) enemyNear = true;
          }
          shouldOpen = allyNear && !enemyNear;
        }
        b.gateOpen = shouldOpen;
        const targetAnim = shouldOpen ? 1 : 0;
        b.gateAnim = THREE.MathUtils.lerp(b.gateAnim || 0, targetAnim, Math.min(1, dt * 8.5));
        const swingAngle = b.gateAnim * 1.42;
        if (b.mesh.userData.gateLeafL) b.mesh.userData.gateLeafL.rotation.y = -swingAngle;
        if (b.mesh.userData.gateLeafR) b.mesh.userData.gateLeafR.rotation.y = swingAngle;
      }

      // Always keep buildings firmly planted on the ground (never floating/rising on hit!)
      if (b.mesh.userData.body) {
        b.mesh.userData.body.position.y = 0;
      }

      // Crisp subtle scale-pop bounce when you click/select a building!
      if (b.selectPop && b.selectPop > 0) {
        b.selectPop = Math.max(0, b.selectPop - dt * 5.2);
        const pop = 1 + Math.sin(b.selectPop * Math.PI) * 0.055;
        b.mesh.userData.body.scale.set(pop, pop, pop);
      } else if (b.mesh.userData.body.scale.x !== 1) {
        b.mesh.userData.body.scale.set(1, 1, 1);
      }

      // Progressive Destructible Building Damage: smoke below 70% HP, sparks below 35% HP!
      const hpFrac = b.hp / b.maxHp;
      if (hpFrac < 0.72 && b.mesh.visible) {
        if (Math.random() < dt * (hpFrac < 0.35 ? 10 : 4.2)) {
          this.physics.emitSmoke(
            b.x + (Math.random() - 0.5) * b.radius,
            b.y + 1.8 + Math.random() * 1.2,
            b.z + (Math.random() - 0.5) * b.radius,
            1,
            { color: hpFrac < 0.35 ? 0x383430 : 0x6b6760, colorEnd: 0x161412, speed: 1.6, life: 1.3, scale: 1.25 }
          );
        }
        if (hpFrac < 0.35) {
          // Stay 100% planted on the ground (never tilt/lift a corner!) — show crisp damage sparks & smoke
          b.mesh.userData.body.rotation.z = 0;
          if (Math.random() < dt * 6.5) {
            this.physics.emitSparks(
              b.x + (Math.random() - 0.5) * b.radius,
              b.y + 1.4 + Math.random() * 1.1,
              b.z + (Math.random() - 0.5) * b.radius,
              2,
              { color: 0xffe066, colorEnd: 0xff3b00, speed: 3.6, upBias: 2.2, bounce: 0.3, life: 0.55 }
            );
          }
        } else {
          b.mesh.userData.body.rotation.z = 0;
        }
      }

      // Training / Upgrade Queue
      if (b.queue.length > 0) {
        const cur = b.queue[0];
        cur.remaining -= dt;
        if (cur.remaining <= 0) {
          b.queue.shift();
          if (cur.kind === 'unit') {
            const angle = Math.atan2(b.rallyZ - b.z, b.rallyX - b.x);
            const sx = b.x + Math.cos(angle) * (b.radius + 1.3);
            const sz = b.z + Math.sin(angle) * (b.radius + 1.3);
            const spawned = this.spawnUnit(cur.id, sx, sz, b.faction);
            if (spawned) {
              if (spawned.type.isHero) {
                spawned.inventory[0] = ITEMS.street_tacos;
                spawned.inventory[1] = ITEMS.mystery_baggie;
                this.recalcHeroItemBonuses(spawned);
              }
              // Classic WC3 Resource Rally Point: newly trained Can Collectors auto-harvest Cans or Newspapers!
              if (spawned.type.isWorker && b.rallyTarget) {
                if (b.rallyTarget.kind === 'mine' && b.rallyTarget.target?.gold > 0) {
                  this.orderUnit(spawned, { type: 'gatherGold', target: b.rallyTarget.target });
                } else if (b.rallyTarget.kind === 'tree') {
                  const stack =
                    b.rallyTarget.target?.alive
                      ? b.rallyTarget.target
                      : this.findNearestTree(b.rallyX, b.rallyZ);
                  if (stack) this.orderUnit(spawned, { type: 'gatherLumber', target: stack });
                  else this.orderUnit(spawned, { type: 'move', x: b.rallyX, z: b.rallyZ });
                } else {
                  this.orderUnit(spawned, { type: 'move', x: b.rallyX, z: b.rallyZ });
                }
              } else {
                this.orderUnit(spawned, { type: 'move', x: b.rallyX, z: b.rallyZ });
              }
              if (b.faction === this.localFaction) {
                this.stats.unitsTrained++;
                if (b.typeId === 'kfc_taco_bell') sound.tacoBellBong();
                else if (b.typeId === 'public_library') sound.librarySpawn();
                else if (spawned.type.isHero) sound.levelUp();
                else sound.unitReady();
                sound.playUnitVoice(spawned, 'ready', this.mapConfig.name);
                this.notify(`${spawned.type.icon || '✓'} ${spawned.type.name}`, spawned.type.isHero ? 'gold' : 'build', spawned);
              }
            }
          } else if (cur.kind === 'upgrade') {
            const res = this.resources[b.faction];
            if (!res.upgrades) res.upgrades = {};
            const upg = UPGRADES[cur.id];
            const nextLvl = (res.upgrades[cur.id] || 0) + 1;
            res.upgrades[cur.id] = nextLvl;
            if (cur.id === 'street_gear') res.upgradeLevel = nextLvl;

            if (cur.id === 'street_gear') {
              for (const u of this.units) {
                if (u.alive && u.faction === b.faction) u.damage += 4;
              }
            } else if (cur.id === 'cardboard_armor') {
              for (const u of this.units) {
                if (u.alive && u.faction === b.faction) {
                  u.armor += 2;
                  u.maxHp += 50;
                  u.hp += 50;
                }
              }
            } else if (cur.id === 'blue_tarps') {
              for (const fb of this.buildings) {
                if (fb.alive && fb.faction === b.faction) {
                  fb.maxHp += 250;
                  fb.hp += 250;
                  fb.armor += 3;
                }
              }
            } else if (cur.id === 'bottle_fury') {
              for (const u of this.units) {
                if (u.alive && u.faction === b.faction && u.typeId === 'warthog') {
                  u.damage += 6;
                }
              }
            }

            if (b.faction === this.localFaction && upg) {
              sound.levelUp();
              this.notify(`${upg.icon} ${upg.name} Lv.${nextLvl}`, 'build', b);
            }
          }
        }
      }

      // Defensive Tower Auto-Attack (boosted by High-Proof 40oz Bottle Toss!)
      if (b.type.damage) {
        b.attackTimer = Math.max(0, b.attackTimer - dt);
        if (b.attackTimer <= 0) {
          const furyLvl = b.typeId === 'lookout_tower' ? this.getUpgradeLevel(b.faction, 'bottle_fury') : 0;
          const range = b.type.attackRange + furyLvl * 2.5;
          const dmg = b.type.damage + furyLvl * 8;
          const target = this.findNearestEnemy(b.x, b.z, b.faction, range);
          if (target) {
            b.attackTimer = b.type.attackCooldown;
            this.spawnProjectile(b, target, b.type.projectile || 'bottle', dmg);
          }
        }
      }
    }
  }

  // Clean, Grounded Structural Implosion (100% anchored on the ground — straight downward pancaking collapse + clean rubble pile!)
  updateCollapsingBuildings(dt) {
    for (let i = this.collapsingBuildings.length - 1; i >= 0; i--) {
      const c = this.collapsingBuildings[i];
      c.age += dt;
      const t = Math.min(1, c.age / c.duration);
      const body = c.mesh.userData?.body || c.mesh;

      // Stay firmly planted at ground height c.y (ZERO lifting or corner-tilting off the ground!)
      const shake = (1 - t * 0.55) * 0.12;
      c.mesh.position.set(
        c.x + (Math.random() - 0.5) * shake,
        c.y,
        c.z + (Math.random() - 0.5) * shake
      );
      body.rotation.x = 0;
      body.rotation.z = 0;
      // Smooth, weighty downward structural collapse (telescoping straight down into the base!)
      const easeIn = t * t;
      body.scale.set(
        1 + easeIn * 0.06,
        Math.max(0.14, 1 - easeIn * 0.86),
        1 + easeIn * 0.06
      );

      // Clean ground-hugging demolition dust puffs & grounded falling brick chunks
      if (c.age >= c.nextBlast && !c.shattered) {
        c.nextBlast += 0.18;
        const ang = Math.random() * Math.PI * 2;
        const ox = Math.cos(ang) * c.radius * 0.72;
        const oz = Math.sin(ang) * c.radius * 0.72;
        this.physics.emitSmoke(c.x + ox, c.y + 0.35, c.z + oz, 6, {
          color: 0x9ca3af,
          colorEnd: 0x4b5563,
          speed: 2.8,
          upBias: 0.65,
          life: 1.05,
          scale: 1.2,
        });
        for (let k = 0; k < 2; k++) {
          this.physics.spawnDebris(c.x + ox, c.y + 0.65 + (1 - t) * 1.2, c.z + oz, k === 0 ? 0x7c5342 : 0x5c6066, {
            shape: 'box',
            scale: 0.34 + Math.random() * 0.28,
            speed: 3.0,
            vy: 1.2 + Math.random() * 1.4,
            restitution: 0.16,
            life: 2.2,
          });
        }
      }

      // Final Clean Explosion & Grounded Rubble Settlement!
      if (t >= 1) {
        this.physics.spawnFlashLight(c.x, c.y + 1.8, c.z, 0xff7a1a, 24, 22, 0.45);
        this.physics.collapseBuildingMesh(c.mesh, c.x, c.y, c.z, c.radius, this.units);
        this.group.remove(c.mesh);
        this.spawnRingVFX(c.x, c.z, c.radius * 2.4, 0xff7b29, 0.46);
        this.spawnRingVFX(c.x, c.z, c.radius * 1.7, 0xd6d3d1, 0.56);
        if (this.callbacks.onShake) this.callbacks.onShake(0.45);
        this.spawnRubbleCrater(c.x, c.y, c.z, c.radius);
        this.collapsingBuildings.splice(i, 1);
      }
    }

    // Update smoldering rubble craters on the concrete alley
    for (let i = this.rubbleCraters.length - 1; i >= 0; i--) {
      const r = this.rubbleCraters[i];
      r.age += dt;
      if (r.age < 9 && Math.random() < dt * 2.4) {
        this.physics.emitSmoke(
          r.x + (Math.random() - 0.5) * r.radius,
          r.y + 0.35,
          r.z + (Math.random() - 0.5) * r.radius,
          1,
          { color: 0x4b4844, colorEnd: 0x181715, speed: 1.1, upBias: 1.4, life: 1.4, scale: 1.1 }
        );
      }
      if (r.age >= r.duration) {
        this.group.remove(r.group);
        this.rubbleCraters.splice(i, 1);
      } else if (r.age > r.duration - 2.5) {
        const fade = Math.max(0.01, (r.duration - r.age) / 2.5);
        r.group.scale.setScalar(fade);
      }
    }
  }

  spawnRubbleCrater(x, y, z, radius) {
    const g = new THREE.Group();
    const padGeo = new THREE.CircleGeometry(radius * 0.96, 16);
    padGeo.rotateX(-Math.PI / 2);
    const pad = new THREE.Mesh(
      padGeo,
      new THREE.MeshStandardMaterial({ color: 0x57534e, roughness: 0.95, transparent: true, opacity: 0.72 })
    );
    pad.position.y = 0.05;
    g.add(pad);

    const slabMat = new THREE.MeshStandardMaterial({ color: 0x5c5750, roughness: 0.92 });
    const brickMat = new THREE.MeshStandardMaterial({ color: 0x7c4a38, roughness: 0.9 });
    for (let k = 0; k < 7; k++) {
      const ang = (k / 7) * Math.PI * 2 + Math.random() * 0.4;
      const dist = (0.25 + Math.random() * 0.65) * radius;
      const chunk = new THREE.Mesh(
        new THREE.BoxGeometry(0.55 + Math.random() * 0.6, 0.25 + Math.random() * 0.35, 0.45 + Math.random() * 0.5),
        k % 2 === 0 ? slabMat : brickMat
      );
      chunk.position.set(Math.cos(ang) * dist, 0.16, Math.sin(ang) * dist);
      chunk.rotation.set(Math.random() * 0.6, Math.random() * 3, Math.random() * 0.6);
      chunk.castShadow = chunk.receiveShadow = true;
      g.add(chunk);
    }
    g.position.set(x, y, z);
    this.group.add(g);
    this.rubbleCraters.push({ group: g, x, y, z, radius, age: 0, duration: 16 });
  }

  updateUnits(dt) {
    for (const u of this.units) {
      if (!u.alive) continue;

      // Cooldowns & regen
      u.attackTimer = Math.max(0, u.attackTimer - dt);
      u.swingTimer = Math.max(0, u.swingTimer - dt);
      u.flinchTimer = Math.max(0, (u.flinchTimer || 0) - dt);
      u.castAnimTimer = Math.max(0, (u.castAnimTimer || 0) - dt);
      u.hasteTimer = Math.max(0, u.hasteTimer - dt);
      if (u.frenzyTimer > 0) {
        u.frenzyTimer = Math.max(0, u.frenzyTimer - dt);
        if (u.frenzyTimer === 0) u.frenzyBonusDmg = 0;
      }
      if (u.type.isHero || u.maxMana > 0) {
        if (u.type.isHero) {
          for (const sid of Object.keys(u.spellCooldowns)) {
            u.spellCooldowns[sid] = Math.max(0, u.spellCooldowns[sid] - dt);
          }
          u.hp = Math.min(u.maxHp, u.hp + ((u.type.hpRegen || 1.5) + (u.passiveSelfRegen || 0)) * dt);
          if (u.mesh.userData.aura) u.mesh.userData.aura.rotation.z += dt * 0.8;

          // Character Passive Auto-Heal Pulse (Andrew's BART Bleach Auto-Scrub & Dan's Kaiser Auto-Hotfix Bot!)
          for (const spId of u.type.spells || []) {
            const plvl = u.spellLevels?.[spId] || 0;
            if (plvl <= 0) continue;
            const psp = HERO_SPELLS[spId];
            if (psp?.autoHealPulse) {
              u.passiveHealTimer = (u.passiveHealTimer || 0) - dt;
              if (u.passiveHealTimer <= 0) {
                let bestAlly = null;
                let bestPct = 0.98;
                for (const ally of this.units) {
                  if (!ally.alive || ally.faction !== u.faction || ally.hp >= ally.maxHp) continue;
                  if (Math.hypot(ally.x - u.x, ally.z - u.z) <= 13.5) {
                    const pct = ally.hp / ally.maxHp;
                    if (pct < bestPct) {
                      bestPct = pct;
                      bestAlly = ally;
                    }
                  }
                }
                if (bestAlly) {
                  u.passiveHealTimer = psp.autoHealInterval || 3.0;
                  const healAmt = Math.min(bestAlly.maxHp - bestAlly.hp, psp.autoHealPulse[plvl - 1] || 55);
                  bestAlly.hp += healAmt;
                  this.spawnPillarVFX(bestAlly.x, bestAlly.z, psp.vfxColor || 0x38bdf8, 0.45);
                  this.spawnFloatingText(bestAlly.x, bestAlly.y + 2.5, bestAlly.z, `${psp.icon} +${Math.round(healAmt)}`, '#5cff8d');
                } else {
                  u.passiveHealTimer = 0.6;
                }
              }
            }
          }
        }
        u.mana = Math.min(u.maxMana, u.mana + (u.type.manaRegen || 1.2) * dt);
      }

      // Hero Passive Aura HP regen for friendly units (supports all 5 Roommate Heroes!)
      if (u.faction === 'PLAYER' && u.hp < u.maxHp) {
        for (const h of this.units) {
          if (h.alive && h.faction === 'PLAYER' && h.type.isHero) {
            let applied = false;
            for (const spId of h.type.spells || []) {
              const sp = HERO_SPELLS[spId];
              if (sp?.effectType === 'passiveAura') {
                const alvl = h.spellLevels[spId] || 0;
                if (alvl > 0 && Math.hypot(h.x - u.x, h.z - u.z) <= sp.radius) {
                  u.hp = Math.min(u.maxHp, u.hp + sp.regenBonus[alvl - 1] * dt);
                  applied = true;
                  break;
                }
              }
            }
            if (applied) break;
          }
        }
      }

      // Dedicated Alley Medic Auto-Cast Heal (Warcraft III Priest style!)
      if (u.type.isHealer) {
        u.autoHealTimer -= dt;
        const cost = u.type.healCost || 10;
        if (u.autoHealTimer <= 0 && u.mana >= cost) {
          // Pick the MOST injured friendly unit/Hero within healRange!
          let bestAlly = null;
          let lowestPct = 0.96;
          for (const ally of this.units) {
            if (
              ally.alive &&
              ally.faction === u.faction &&
              ally.hp < ally.maxHp &&
              Math.hypot(ally.x - u.x, ally.z - u.z) <= (u.type.healRange || 12)
            ) {
              const pct = ally.hp / ally.maxHp;
              if (pct < lowestPct) {
                lowestPct = pct;
                bestAlly = ally;
              }
            }
          }
          if (bestAlly) {
            u.autoHealTimer = u.type.healCooldown || 1.35;
            u.mana -= cost;
            u.rotation = Math.atan2(bestAlly.x - u.x, bestAlly.z - u.z);
            u.swingTimer = 0.3;
            const amt = Math.min(bestAlly.maxHp - bestAlly.hp, u.type.healAmount || 45);
            bestAlly.hp += amt;
            this.spawnPillarVFX(bestAlly.x, bestAlly.z, 0x4dff88, 0.48);
            this.physics.emitSparks(bestAlly.x, bestAlly.y + 0.9, bestAlly.z, 18, {
              color: 0x4dff88,
              colorEnd: 0xa7f3d0,
              speed: 3.6,
              upBias: 4.5,
              gravity: 2.0,
              bounce: 0,
              swirl: 7.0,
              life: 0.72,
            });
            this.spawnFloatingText(bestAlly.x, bestAlly.y + 2.5, bestAlly.z, `+${Math.round(amt)} HP`, '#5cff8d');
            if (u.faction === this.localFaction) sound.spellCast();
          }
        }
      }

      // Stun check
      if (u.stunTimer > 0) {
        u.stunTimer -= dt;
        continue;
      }

      // Neutral Creep leashing back to camp
      if (u.faction === 'NEUTRAL' && u.homeX !== undefined) {
        const distHome = Math.hypot(u.x - u.homeX, u.z - u.homeZ);
        if (distHome > 18) {
          u.order = { type: 'move', x: u.homeX, z: u.homeZ };
        }
      }

      let moving = false;

      // Advance queued orders if idle
      if (!u.order && u.orderQueue.length > 0) {
        u.order = u.orderQueue.shift();
      }

      const ord = u.order;
      if (!ord) {
        // Idle auto-acquire nearby enemies (non-workers)
        if (!u.type.isWorker) {
          const enemy = this.findNearestEnemy(u.x, u.z, u.faction, u.faction === 'NEUTRAL' ? 6.2 : 12);
          if (enemy && !(u.faction === 'NEUTRAL' && enemy.type?.isWorker)) {
            this.performCombatStep(u, enemy, dt, false);
          }
        }
      } else if (ord.type === 'hold') {
        const enemy = this.findNearestEnemy(u.x, u.z, u.faction, u.type.attackRange + 0.6);
        if (enemy) this.performCombatStep(u, enemy, dt, true);
      } else if (ord.type === 'move') {
        moving = this.moveToward(u, ord.x, ord.z, dt, 0.7);
        if (!moving) u.order = null;
      } else if (ord.type === 'patrol') {
        const enemy = this.findNearestEnemy(u.x, u.z, u.faction, 12);
        if (enemy) {
          moving = this.performCombatStep(u, enemy, dt, false);
        } else {
          const destX = ord.returning ? ord.startX : ord.x;
          const destZ = ord.returning ? ord.startZ : ord.z;
          moving = this.moveToward(u, destX, destZ, dt, 0.9);
          if (!moving) ord.returning = !ord.returning;
        }
      } else if (ord.type === 'attackMove') {
        const enemy = this.findNearestEnemy(u.x, u.z, u.faction, 13.5);
        if (enemy) {
          moving = this.performCombatStep(u, enemy, dt, false);
        } else {
          moving = this.moveToward(u, ord.x, ord.z, dt, 0.9);
          if (!moving) u.order = null;
        }
      } else if (ord.type === 'healFollow') {
        const ally = ord.target;
        if (!ally || !ally.alive) {
          u.order = null;
        } else {
          const dist = Math.hypot(ally.x - u.x, ally.z - u.z);
          if (dist > (u.type.healRange || 12) * 0.72) {
            moving = this.moveToward(u, ally.x, ally.z, dt, (u.type.healRange || 12) * 0.6);
          }
        }
      } else if (ord.type === 'attack') {
        if (!ord.target || !ord.target.alive) {
          u.order = null;
        } else {
          moving = this.performCombatStep(u, ord.target, dt, false);
        }
      } else if (ord.type === 'castSpell') {
        if (!ord.target || (!ord.target.isPoint && !ord.target.alive)) {
          u.order = null;
        } else {
          const sp = HERO_SPELLS[ord.spellId];
          const dist = Math.hypot(ord.target.x - u.x, ord.target.z - u.z);
          if (dist <= sp.range) {
            u.order = null;
            this.castHeroSpell(u, ord.spellId, ord.target);
          } else {
            moving = this.moveToward(u, ord.target.x, ord.target.z, dt, sp.range * 0.9);
          }
        }
      } else if (ord.type === 'pickupItem') {
        if (!ord.target || !ord.target.alive || !u.type.isHero) {
          u.order = null;
        } else {
          const dist = Math.hypot(ord.target.x - u.x, ord.target.z - u.z);
          if (dist <= 2.1) {
            const freeSlot = u.inventory.findIndex((s) => s === null);
            if (freeSlot !== -1) {
              u.inventory[freeSlot] = ord.target.item;
              ord.target.alive = false;
              this.group.remove(ord.target.mesh);
              this.recalcHeroItemBonuses(u);
              sound.gold();
              this.spawnFloatingText(u.x, u.y + 2.8, u.z, `Picked up ${ord.target.item.name}!`, '#ffd854');
            } else {
              this.notify('Hero inventory full (6/6)!', 'danger');
            }
            u.order = null;
          } else {
            moving = this.moveToward(u, ord.target.x, ord.target.z, dt, 1.5);
          }
        }
      } else if (ord.type === 'build' || ord.type === 'repair') {
        const b = ord.target;
        if (!b || !b.alive) {
          u.order = null;
        } else {
          const dist = Math.hypot(b.x - u.x, b.z - u.z);
        const reach = b.radius + u.radius + (b.type?.isWall ? 1.35 : 1.15);
          if (dist > reach) {
            moving = this.moveToward(u, b.x, b.z, dt, b.radius + u.radius + 0.72, b.id);
            if ((u.stuckTimer || 0) > 1.35) {
              u.stuckTimer = 0;
              const altB = this.findNearestUnfinishedBuilding(u.faction, u.x, u.z, 35);
              if (altB && altB !== b) {
                ord.target = altB;
                u.path = null;
              }
            }
          } else {
            u.rotation = Math.atan2(b.x - u.x, b.z - u.z);
            u.swingTimer = 0.25;
            if (!b.constructed) {
              if (Math.random() < dt * 4.5) {
                this.physics.emitSparks(u.x + (b.x - u.x) * 0.5, b.y + 1.1, u.z + (b.z - u.z) * 0.5, 4, {
                  color: 0xffe066,
                  colorEnd: 0xff8c00,
                  speed: 4.8,
                  bounce: 0.55,
                  life: 0.45,
                  scale: 0.65,
                });
                if (Math.random() < 0.35) {
                  this.physics.spawnDebris(b.x + (Math.random() - 0.5) * b.radius, b.y + 1.2, b.z + (Math.random() - 0.5) * b.radius, 0xa87948, {
                    shape: 'box',
                    scale: 0.22,
                    speed: 4.5,
                    life: 1.1,
                  });
                }
              }
              b.buildProgress = Math.min(1, b.buildProgress + dt / b.type.buildTime);
              b.hp = Math.min(b.maxHp, b.hp + (b.maxHp / b.type.buildTime) * dt);
              if (b.buildProgress >= 1) {
                b.constructed = true;
                b.hp = b.maxHp;
                b.completeBounce = 0.42;
                // Snap all parts cleanly to final transforms
                if (b.buildParts) {
                  for (const part of b.buildParts) {
                    part.obj.visible = true;
                    part.obj.position.y = part.origY;
                    part.obj.scale.copy(part.origScale);
                  }
                }
                b.mesh.userData.body.scale.setScalar(0.82);
                if (b.mesh.userData.scaffold) {
                  b.mesh.userData.scaffold.visible = false;
                  // Blast wooden scaffolding planks outward on completion!
                  for (let k = 0; k < 6; k++) {
                    this.physics.spawnDebris(
                      b.x + (Math.random() - 0.5) * b.radius * 1.4,
                      b.y + 1.4 + Math.random() * 1.2,
                      b.z + (Math.random() - 0.5) * b.radius * 1.4,
                      0x9c6e3b,
                      { shape: 'box', scale: 0.32, speed: 6.5, life: 1.8 }
                    );
                  }
                }
                this.spawnRingVFX(b.x, b.z, b.radius * 1.9, 0xffd854, 0.55);
                this.physics.emitSmoke(b.x, b.y + 0.35, b.z, 12, {
                  color: 0xc2b8a3,
                  colorEnd: 0x6b655c,
                  speed: 5.2,
                  upBias: 0.8,
                  life: 0.85,
                  scale: 1.15,
                });
                u.order = null;
                if (b.faction === this.localFaction) {
                  this.stats.buildingsBuilt++;
                  if (b.typeId === 'kfc_taco_bell') sound.tacoBellBong();
                  else if (b.typeId === 'street_wall') sound.wallClank();
                  else sound.buildComplete();
                  if (this.callbacks.onShake) this.callbacks.onShake(0.16);
                  this.notify(`${b.type.icon || '🏗️'} ${b.type.name}`, 'build', b);
                }
                // Auto-resume building any remaining unfinished Fence or Structure nearby!
                if (u.orderQueue.length === 0) {
                  const nextUnfinished = this.findNearestUnfinishedBuilding(u.faction, u.x, u.z, 45);
                  if (nextUnfinished) {
                    u.order = { type: 'build', target: nextUnfinished };
                  }
                }
              }
            } else if (b.hp < b.maxHp) {
              b.hp = Math.min(b.maxHp, b.hp + 45 * dt);
              if (b.hp >= b.maxHp) u.order = null;
            } else {
              u.order = null;
            }
          }
        }
      } else if (ord.type === 'gatherGold') {
        moving = this.updateGatherGold(u, ord, dt);
      } else if (ord.type === 'gatherLumber') {
        moving = this.updateGatherLumber(u, ord, dt);
      }

      // Physics knockback impulse integration (from explosions, charges & heavy Hero strikes!)
      if (u.kbVx || u.kbVz || u.kbVy || u.kbHeight) {
        u.x += (u.kbVx || 0) * dt;
        u.z += (u.kbVz || 0) * dt;
        const kDrag = Math.pow(0.84, dt * 60);
        u.kbVx = (u.kbVx || 0) * kDrag;
        u.kbVz = (u.kbVz || 0) * kDrag;
        if (Math.hypot(u.kbVx, u.kbVz) < 0.15) { u.kbVx = 0; u.kbVz = 0; }
        u.kbVy = (u.kbVy || 0) - 24 * dt;
        u.kbHeight = Math.max(0, (u.kbHeight || 0) + u.kbVy * dt);
        if (u.kbHeight <= 0) { u.kbHeight = 0; u.kbVy = 0; }
        const limit = MAP_SIZE * 0.48;
        u.x = Math.max(-limit, Math.min(limit, u.x));
        u.z = Math.max(-limit, Math.min(limit, u.z));
      }

      // Soft separation between units + blocking by buildings/walls!
      this.applyCollisions(u, dt);

      // Smooth shortest-arc angular turn interpolation + subtle banking into turns!
      u.y = this.terrain.getHeight(u.x, u.z);
      u.mesh.position.set(u.x, u.y + (u.kbHeight || 0), u.z);
      if (typeof u.displayRot !== 'number') u.displayRot = u.rotation;
      let rotDiff = u.rotation - u.displayRot;
      while (rotDiff > Math.PI) rotDiff -= Math.PI * 2;
      while (rotDiff < -Math.PI) rotDiff += Math.PI * 2;
      const turnSmooth = 1 - Math.exp(-16 * dt);
      u.displayRot += rotDiff * turnSmooth;
      u.mesh.rotation.y = u.displayRot;
      const turnBank = moving ? THREE.MathUtils.clamp(-rotDiff * 0.16, -0.14, 0.14) : 0;

      const ud = u.mesh.userData;
      const damp = 1 - Math.exp(-14 * dt);
      const softDamp = 1 - Math.exp(-9 * dt);
      const tAnim = this.stats.timeElapsed + (u.animPhase || (u.animPhase = Math.random() * 12));
      const isGatheringCans = !moving && u.order?.type === 'gatherGold' && !u.carryType;
      const isGatheringPapers = !moving && u.order?.type === 'gatherLumber' && !u.carryType;
      const isBuildingWork = !moving && (u.order?.type === 'build' || u.order?.type === 'repair');
      const isWorking = isGatheringCans || isGatheringPapers || isBuildingWork;
      const isAirborne = (u.kbHeight || 0) > 0.12;
      const isAttacking = u.swingTimer > 0 && !isWorking;

      // Toggle visible carried resource props on Can Collectors (shiny Cans in sack, Newspaper bundle in arms, Can in claw!)
      if (ud.carryCans) ud.carryCans.visible = u.carryType === 'gold' && u.carryAmount > 0;
      if (ud.carryPapers) {
        ud.carryPapers.visible =
          (u.carryType === 'lumber' && u.carryAmount > 0) ||
          (isGatheringPapers && u.gatherTimer > 1.25);
      }
      if (ud.heldCan) {
        // Show aluminum can clamped inside the grabber claw during the lift/toss half of each scoop!
        const scoopPhase = (u.gatherTimer % 0.78) / 0.78;
        ud.heldCan.visible = isGatheringCans && scoopPhase > 0.42;
      }

      if (ud.stunStars) {
        ud.stunStars.visible = u.stunTimer > 0;
        if (u.stunTimer > 0) ud.stunStars.rotation.y += dt * 7.5;
      }

      if (ud.cigEmber && u.mesh.visible && Math.random() < dt * 4.5) {
        // Wispy cigarette smoke rising gently off Tyler Pitterle's lit cigarette!
        const cPos = new THREE.Vector3();
        ud.cigEmber.getWorldPosition(cPos);
        this.physics.emitSmoke(cPos.x, cPos.y + 0.05, cPos.z, 1, {
          color: 0xd1d5db,
          colorEnd: 0x6b7280,
          speed: 0.45,
          upBias: 1.4,
          gravity: 0.9,
          life: 0.85,
          scale: 0.34,
        });
      }

      if (u.stunTimer > 0) {
        // Stunned dizzy sway!
        ud.body.rotation.z = Math.sin(tAnim * 9) * 0.22;
        ud.body.rotation.x = Math.cos(tAnim * 7) * 0.1;
        if (ud.headPivot) ud.headPivot.rotation.y = Math.sin(tAnim * 10) * 0.45;
      } else if (isAirborne) {
        // Launched airborne by explosion/knockback — arms & legs flailing!
        ud.body.rotation.x = -0.32;
        if (ud.leftArm) ud.leftArm.rotation.x = -2.4 + Math.sin(tAnim * 24) * 0.4;
        if (ud.weaponPivot) ud.weaponPivot.rotation.x = -2.2 + Math.cos(tAnim * 24) * 0.4;
        if (ud.leftLeg && ud.rightLeg) {
          ud.leftLeg.rotation.x = Math.sin(tAnim * 22) * 0.7;
          ud.rightLeg.rotation.x = -Math.sin(tAnim * 22) * 0.7;
        }
      } else if (moving) {
        if (u.typeId === 'tyler_pitterle') {
          // TYLER PITTERLE'S SILKY-SMOOTH SKATEBOARDING MOTION:
          // Smooth Push Strokes -> Fluid S-Curve Carve Glide -> Clean Pop Ollie / Kickflip -> Soft Landing!
          u.animTime += dt;
          const cycle = u.animTime % 4.6;
          const board = ud.boardGroup;

          let targetY = 0;
          let targetTiltZ = 0;
          let targetLeanX = 0.14;
          let targetStanceY = 0.42; // classic sideways skater stance
          let lLegX = -0.12;
          let rLegX = 0.12;
          let boardY = 0.18;
          let boardRotX = 0;
          let boardRotZ = 0;

          if (cycle < 1.55) {
            // Phase 1: Two smooth, fluid skater foot-pushes on the concrete!
            const p = (cycle / 1.55) * Math.PI * 2;
            const push = Math.sin(p);
            const drop = Math.max(0, push);
            targetStanceY = THREE.MathUtils.lerp(0.42, 0.12, drop);
            targetY = 0.02 - drop * 0.06;
            targetLeanX = 0.22 + drop * 0.1;
            targetTiltZ = -drop * 0.1;
            lLegX = -0.18 - drop * 0.12;
            rLegX = -0.35 + push * 0.85; // back foot smoothly reaches forward, pushes off asphalt, sweeps back!
          } else if (cycle < 3.65) {
            // Phase 2: Buttery-smooth S-curve carving glide with both feet planted on the deck!
            const carveT = ((cycle - 1.55) / 2.1) * Math.PI * 2;
            const carve = Math.sin(carveT);
            targetY = 0.03 + Math.abs(carve) * 0.03;
            targetTiltZ = carve * 0.22;
            targetStanceY = 0.48 + carve * 0.18;
            targetLeanX = 0.14;
            lLegX = -0.18 + carve * 0.08;
            rLegX = 0.18 - carve * 0.08;
            boardRotZ = carve * 0.18;
          } else {
            // Phase 3: Clean Crouch -> Pop Ollie & Silky 360 Kickflip -> Soft Knee-Absorb Landing!
            const f = (cycle - 3.65) / 0.95;
            if (f < 0.2) {
              // Smooth crouch prep
              const c = Math.sin((f / 0.2) * Math.PI * 0.5);
              targetY = -c * 0.14;
              targetLeanX = 0.26;
              lLegX = -0.32;
              rLegX = 0.32;
            } else if (f < 0.82) {
              // Airborne Ollie + clean 360 Kickflip spin underfoot!
              const air = (f - 0.2) / 0.62;
              const arc = Math.sin(air * Math.PI);
              targetY = arc * 0.68;
              targetLeanX = 0.12 - Math.cos(air * Math.PI) * 0.14;
              lLegX = -0.45 * arc;
              rLegX = 0.35 * arc;
              boardY = 0.18 + arc * 0.12;
              boardRotX = -Math.sin(air * Math.PI) * 0.28 * Math.cos(air * Math.PI);
              boardRotZ = air * Math.PI * 2; // full silky 360 kickflip!
            } else {
              // Soft landing knee absorb
              const land = (f - 0.82) / 0.18;
              targetY = -Math.sin(land * Math.PI) * 0.1;
              targetLeanX = 0.2;
            }
          }

          const sm = Math.min(1, dt * 12);
          ud.body.position.y = THREE.MathUtils.lerp(ud.body.position.y, targetY, sm);
          ud.body.rotation.z = THREE.MathUtils.lerp(ud.body.rotation.z, targetTiltZ, sm);
          ud.body.rotation.x = THREE.MathUtils.lerp(ud.body.rotation.x, targetLeanX, sm);
          ud.body.rotation.y = THREE.MathUtils.lerp(ud.body.rotation.y, targetStanceY, sm);
          if (ud.leftLeg && ud.rightLeg) {
            ud.leftLeg.rotation.x = THREE.MathUtils.lerp(ud.leftLeg.rotation.x, lLegX, sm);
            ud.rightLeg.rotation.x = THREE.MathUtils.lerp(ud.rightLeg.rotation.x, rLegX, sm);
          }
          if (ud.leftArm) {
            ud.leftArm.rotation.x = THREE.MathUtils.lerp(ud.leftArm.rotation.x, -0.35 + targetTiltZ * 1.4, sm);
            ud.leftArm.rotation.z = THREE.MathUtils.lerp(ud.leftArm.rotation.z, 0.55 + Math.abs(targetTiltZ) * 0.6, sm);
          }
          if (ud.weaponPivot) {
            ud.weaponPivot.rotation.x = isAttacking
              ? -Math.sin(u.swingTimer * 22) * 1.65
              : THREE.MathUtils.lerp(ud.weaponPivot.rotation.x, -0.28 - targetTiltZ * 1.2, sm);
            ud.weaponPivot.rotation.z = THREE.MathUtils.lerp(ud.weaponPivot.rotation.z, -0.45, sm);
          }
          if (ud.headPivot) {
            // Keep eyes looking forward down the street even while body is in sideways skater stance!
            ud.headPivot.rotation.y = THREE.MathUtils.lerp(ud.headPivot.rotation.y, -targetStanceY * 0.85, sm);
          }
          if (board) {
            board.position.y = boardY;
            board.rotation.x = boardRotX;
            board.rotation.z = boardRotZ;
          }
          if (ud.wheels && ud.wheels.length) {
            for (let wi = 0; wi < ud.wheels.length; wi++) ud.wheels[wi].rotation.x += dt * 24;
          }
        } else if (u.typeId === 'stray_hound') {
          // Articulated 4-Legged Alley Hound Gallop: front/hind counter-bound, spine flex & tail stream!
          u.animTime += dt * 15.5;
          const g = Math.sin(u.animTime);
          ud.body.position.y = Math.max(0, g) * 0.14;
          ud.body.rotation.x = -g * 0.14;
          ud.body.rotation.z = THREE.MathUtils.lerp(ud.body.rotation.z, turnBank, damp);
          if (ud.leftLeg && ud.rightLeg) {
            ud.leftLeg.rotation.x = g * 0.72;
            ud.rightLeg.rotation.x = -g * 0.72;
          }
          if (ud.headPivot) {
            ud.headPivot.rotation.x = g * 0.12;
            ud.headPivot.rotation.y = 0;
          }
          if (ud.dogTail) {
            ud.dogTail.rotation.y = Math.sin(u.animTime * 1.5) * 0.35;
          }
        } else {
          // Biomechanical Articulated Run/Stride Cycle: hip swing + asymmetric knee flexion, grounded hip-bob & counter-twist!
          const sprintBoost = u.hasteTimer > 0 || u.typeId === 'cart_charger' ? 1.34 : 1.0;
          const speedScale = THREE.MathUtils.clamp((u.type.moveSpeed || 6) / 6.2, 0.78, 1.25);
          u.animTime += dt * 10.8 * sprintBoost * speedScale;
          const phase = u.animTime;
          const swing = Math.sin(phase);
          const cosP = Math.cos(phase);

          // Double-frequency grounded pelvis bob (lowest at pass-through, crisp peak at mid-stride — zero floaty pogo!)
          const strideBob = (1 - Math.abs(cosP)) * 0.095 + Math.max(0, Math.abs(swing) - 0.7) * 0.05;
          ud.body.position.y = THREE.MathUtils.lerp(ud.body.position.y, strideBob, damp);
          const swaggerZ = u.typeId === 'jason_schmidt' ? swing * 0.13 : swing * 0.045;
          ud.body.rotation.z = THREE.MathUtils.lerp(ud.body.rotation.z, swaggerZ + turnBank, damp);
          ud.body.rotation.x = THREE.MathUtils.lerp(ud.body.rotation.x, 0.12 * sprintBoost, damp);
          ud.body.rotation.y = THREE.MathUtils.lerp(ud.body.rotation.y, -swing * 0.09, damp);

          if (ud.leftLeg && ud.rightLeg) {
            const lKnee = Math.max(0, -cosP) * 0.86;
            const rKnee = Math.max(0, cosP) * 0.86;
            ud.leftLeg.rotation.x = swing * 0.62 - lKnee * 0.28;
            ud.rightLeg.rotation.x = -swing * 0.62 - rKnee * 0.28;
            if (ud.leftShin) ud.leftShin.rotation.x = lKnee;
            if (ud.rightShin) ud.rightShin.rotation.x = rKnee;
          }

          if (ud.leftArm) {
            const targetLX = u.carryType === 'lumber' ? -1.05 : -swing * 0.62 - 0.12;
            const targetLZ = u.carryType === 'lumber' ? -0.22 : 0.12;
            ud.leftArm.rotation.x = THREE.MathUtils.lerp(ud.leftArm.rotation.x, targetLX, damp);
            ud.leftArm.rotation.z = THREE.MathUtils.lerp(ud.leftArm.rotation.z, targetLZ, damp);
          }

          if (ud.weaponPivot) {
            if (isAttacking) {
              const ap = 1 - Math.min(1, u.swingTimer / 0.28);
              const snap = ap < 0.28 ? -0.55 * (ap / 0.28) : Math.sin(((ap - 0.28) / 0.72) * Math.PI);
              ud.weaponPivot.rotation.x = -0.35 - snap * 1.75;
            } else {
              const targetWX = u.carryType === 'lumber' ? -1.05 : swing * 0.48 - 0.14;
              ud.weaponPivot.rotation.x = THREE.MathUtils.lerp(ud.weaponPivot.rotation.x, targetWX, damp);
            }
            ud.weaponPivot.rotation.z = THREE.MathUtils.lerp(ud.weaponPivot.rotation.z, -0.08, damp);
            ud.weaponPivot.rotation.y = THREE.MathUtils.lerp(ud.weaponPivot.rotation.y, 0, damp);
          }

          if (ud.headPivot) {
            ud.headPivot.rotation.y = THREE.MathUtils.lerp(ud.headPivot.rotation.y, swing * 0.08, damp);
            ud.headPivot.rotation.x = THREE.MathUtils.lerp(ud.headPivot.rotation.x, -0.04, damp);
          }
          if (ud.cape) {
            ud.cape.rotation.x = THREE.MathUtils.lerp(ud.cape.rotation.x, 0.42 + Math.abs(swing) * 0.24, damp);
          }
          if (ud.lidPivot) {
            ud.lidPivot.rotation.x = -0.24 - Math.abs(swing) * 0.28;
          }
          if (ud.wheels && ud.wheels.length) {
            for (let wi = 0; wi < ud.wheels.length; wi++) ud.wheels[wi].rotation.x += dt * 16 * sprintBoost;
          }
          if (u.mesh.visible && Math.random() < dt * (u.typeId === 'cart_charger' ? 11 : 2.8)) {
            this.physics.emitSmoke(u.x, u.y + 0.12, u.z, 1, {
              color: 0x7c766c,
              colorEnd: 0x45413b,
              speed: 0.85,
              upBias: 0.4,
              gravity: 0.8,
              life: 0.42,
              scale: 0.42,
            });
          }
        }
      } else if (isAttacking) {
        // Multi-Phase Combat Choreography: Coiled Windup (0..0.26) -> Snappy Power Strike / Hurl (0.26..0.62) -> Smooth Follow-Through!
        const p = 1 - THREE.MathUtils.clamp(u.swingTimer / 0.28, 0, 1);
        const isCaster = u.typeId === 'cardboard_prophet' || u.type.isHealer;
        const isHurler = !!u.type.projectile && !isCaster;

        if (u.typeId === 'stray_hound') {
          const lunge = Math.sin(p * Math.PI);
          ud.body.position.y = lunge * 0.22;
          ud.body.rotation.x = -lunge * 0.26;
          if (ud.headPivot) ud.headPivot.rotation.x = lunge * 0.42;
          if (ud.leftLeg) ud.leftLeg.rotation.x = -lunge * 0.65;
          if (ud.rightLeg) ud.rightLeg.rotation.x = lunge * 0.45;
        } else if (isCaster) {
          const lift = Math.sin(p * Math.PI);
          ud.body.position.y = lift * 0.1;
          ud.body.rotation.x = -lift * 0.12;
          if (ud.weaponPivot) {
            ud.weaponPivot.rotation.x = -0.35 - lift * 1.45;
            ud.weaponPivot.rotation.z = -lift * 0.22;
          }
          if (ud.leftArm) ud.leftArm.rotation.x = -lift * 0.95;
        } else if (isHurler) {
          // Pitcher coil-back -> explosive forward hurl!
          const coil = p < 0.3 ? -(p / 0.3) : Math.sin(((p - 0.3) / 0.7) * Math.PI);
          ud.body.rotation.y = -coil * 0.46;
          ud.body.rotation.x = Math.max(-0.14, coil * 0.32);
          if (ud.weaponPivot) {
            ud.weaponPivot.rotation.x = coil < 0 ? 0.65 * -coil : -coil * 2.15;
            ud.weaponPivot.rotation.z = -0.18;
          }
          if (ud.leftArm) ud.leftArm.rotation.x = -coil * 0.7;
          if (ud.leftLeg && ud.rightLeg) {
            ud.leftLeg.rotation.x = -Math.max(0, coil) * 0.34;
            ud.rightLeg.rotation.x = Math.max(0, coil) * 0.28;
            if (ud.leftShin) ud.leftShin.rotation.x = Math.max(0, coil) * 0.35;
          }
        } else {
          // Crisp Alternating 2-Hit Melee Combo: Beat 1 Overhead Diagonal Smash | Beat 2 Wide Step-In Horizontal Cleave!
          let strike = 0;
          if (p < 0.24) {
            strike = -Math.sin((p / 0.24) * Math.PI * 0.5) * 0.48; // coiled anticipation windup
          } else {
            const sp = (p - 0.24) / 0.76;
            strike = Math.sin(Math.pow(sp, 0.64) * Math.PI); // explosive snap + smooth follow-through
          }
          const isBeat2 = (u.attackCombo || 0) % 2 === 1;
          ud.body.rotation.x = strike * (isBeat2 ? 0.24 : 0.32);
          ud.body.rotation.y = (isBeat2 ? 1 : -1) * strike * 0.44;
          ud.body.position.y = Math.max(0, strike) * 0.11;
          if (ud.weaponPivot) {
            if (isBeat2) {
              ud.weaponPivot.rotation.x = strike < 0 ? -0.95 - strike * 0.6 : -1.25 + strike * 1.45;
              ud.weaponPivot.rotation.z = -0.55 - strike * 0.68;
              ud.weaponPivot.rotation.y = strike * 0.92;
            } else {
              ud.weaponPivot.rotation.x = strike < 0 ? -2.35 * -strike - 0.4 : -2.35 + strike * 2.85;
              ud.weaponPivot.rotation.z = -0.18 - Math.max(0, strike) * 0.24;
              ud.weaponPivot.rotation.y = -strike * 0.28;
            }
          }
          if (ud.leftArm) {
            ud.leftArm.rotation.x = -0.28 + strike * 0.78;
            ud.leftArm.rotation.z = 0.24 + Math.max(0, strike) * 0.15;
          }
          if (ud.leftLeg && ud.rightLeg) {
            const stance = Math.max(0, strike);
            ud.leftLeg.rotation.x = (isBeat2 ? 1 : -1) * stance * 0.34;
            ud.rightLeg.rotation.x = (isBeat2 ? -1 : 1) * stance * 0.28;
            if (ud.leftShin) ud.leftShin.rotation.x = stance * (isBeat2 ? 0.18 : 0.42);
            if (ud.rightShin) ud.rightShin.rotation.x = stance * (isBeat2 ? 0.42 : 0.18);
          }
          if (ud.lidPivot) {
            ud.lidPivot.rotation.x = -0.26 - Math.max(0, -strike) * 0.85;
          }
        }
      } else if ((u.castAnimTimer || 0) > 0) {
        // Dramatic Heroic Spell-Cast Choreography: levitating arc, arched chest & skyward twin-arm flourish!
        const cp = 1 - Math.min(1, u.castAnimTimer / 0.58);
        const arc = Math.sin(cp * Math.PI);
        ud.body.position.y = arc * 0.32;
        ud.body.rotation.x = -arc * 0.22;
        ud.body.rotation.y = Math.sin(cp * Math.PI * 2) * 0.28;
        if (ud.weaponPivot) {
          ud.weaponPivot.rotation.x = -0.35 - arc * 2.25;
          ud.weaponPivot.rotation.z = -arc * 0.34;
        }
        if (ud.leftArm) {
          ud.leftArm.rotation.x = -0.3 - arc * 2.05;
          ud.leftArm.rotation.z = arc * 0.36;
        }
        if (ud.leftLeg && ud.rightLeg) {
          ud.leftLeg.rotation.x = -arc * 0.22;
          ud.rightLeg.rotation.x = arc * 0.18;
          if (ud.leftShin) ud.leftShin.rotation.x = arc * 0.38;
          if (ud.rightShin) ud.rightShin.rotation.x = arc * 0.28;
        }
        if (ud.cape) ud.cape.rotation.x = 0.25 + arc * 0.55;
      } else if (isGatheringCans) {
        // Zero-Clipping 3-Phase Dumpster Diving & Can-Scooping (knees flex cleanly so boot soles stay planted at y=0!):
        const cyc = (u.gatherTimer % 0.78) / 0.78;
        if (cyc < 0.45) {
          const p = cyc / 0.45;
          const wiggle = Math.sin(p * Math.PI * 3) * 0.16;
          ud.body.rotation.x = 0.44 + Math.sin(p * Math.PI) * 0.14;
          ud.body.rotation.y = wiggle;
          ud.body.position.y = -0.03;
          if (ud.leftLeg && ud.rightLeg) {
            ud.leftLeg.rotation.x = -0.22;
            ud.rightLeg.rotation.x = 0.16;
            if (ud.leftShin) ud.leftShin.rotation.x = 0.36;
            if (ud.rightShin) ud.rightShin.rotation.x = 0.12;
          }
          if (ud.weaponPivot) ud.weaponPivot.rotation.x = -1.42 + wiggle;
          if (ud.leftArm) ud.leftArm.rotation.x = -1.12 - wiggle;
          if (ud.headPivot) ud.headPivot.rotation.x = 0.26;
        } else {
          const p = (cyc - 0.45) / 0.55;
          const arc = Math.sin(p * Math.PI);
          ud.body.rotation.x = THREE.MathUtils.lerp(0.44, -0.14, p);
          ud.body.rotation.y = -arc * 0.26;
          ud.body.position.y = arc * 0.1;
          if (ud.leftLeg && ud.rightLeg) {
            ud.leftLeg.rotation.x = THREE.MathUtils.lerp(-0.22, 0, p);
            ud.rightLeg.rotation.x = THREE.MathUtils.lerp(0.16, 0, p);
            if (ud.leftShin) ud.leftShin.rotation.x = THREE.MathUtils.lerp(0.36, 0, p);
            if (ud.rightShin) ud.rightShin.rotation.x = THREE.MathUtils.lerp(0.12, 0, p);
          }
          if (ud.weaponPivot) ud.weaponPivot.rotation.x = THREE.MathUtils.lerp(-1.42, -2.75, p);
          if (ud.leftArm) ud.leftArm.rotation.x = THREE.MathUtils.lerp(-1.12, -0.25, p);
          if (ud.headPivot) ud.headPivot.rotation.x = -arc * 0.22;
        }
      } else if (isGatheringPapers) {
        // Zero-Clipping Newspaper Bundling: realistic knee bend matches hip drop so boots stay 100% on pavement!
        const p = Math.min(1, u.gatherTimer / 2.1);
        if (p < 0.62) {
          const tug = Math.sin(p * Math.PI * 5);
          ud.body.rotation.x = 0.46 + Math.abs(tug) * 0.12;
          ud.body.position.y = -0.055 + Math.abs(tug) * 0.04;
          if (ud.leftArm) {
            ud.leftArm.rotation.x = -1.28 - tug * 0.22;
            ud.leftArm.rotation.z = -0.26;
          }
          if (ud.weaponPivot) ud.weaponPivot.rotation.x = -1.28 + tug * 0.22;
          if (ud.headPivot) ud.headPivot.rotation.x = 0.28;
          if (ud.leftLeg && ud.rightLeg) {
            ud.leftLeg.rotation.x = -0.32;
            ud.rightLeg.rotation.x = -0.26;
            if (ud.leftShin) ud.leftShin.rotation.x = 0.56;
            if (ud.rightShin) ud.rightShin.rotation.x = 0.48;
          }
        } else {
          const lift = (p - 0.62) / 0.38;
          ud.body.rotation.x = THREE.MathUtils.lerp(0.46, -0.06, lift);
          ud.body.position.y = THREE.MathUtils.lerp(-0.05, 0.06, lift);
          if (ud.leftArm) {
            ud.leftArm.rotation.x = -1.1;
            ud.leftArm.rotation.z = -0.24;
          }
          if (ud.weaponPivot) ud.weaponPivot.rotation.x = -1.1;
          if (ud.headPivot) ud.headPivot.rotation.x = THREE.MathUtils.lerp(0.25, 0, lift);
          if (ud.leftLeg && ud.rightLeg) {
            ud.leftLeg.rotation.x = THREE.MathUtils.lerp(-0.32, 0, lift);
            ud.rightLeg.rotation.x = THREE.MathUtils.lerp(-0.26, 0, lift);
            if (ud.leftShin) ud.leftShin.rotation.x = THREE.MathUtils.lerp(0.56, 0, lift);
            if (ud.rightShin) ud.rightShin.rotation.x = THREE.MathUtils.lerp(0.48, 0, lift);
          }
        }
      } else if (isBuildingWork) {
        // Worker Construction Hammering with planted athletic stance!
        const wSwing = Math.sin(tAnim * 13);
        ud.body.rotation.x = 0.2 + Math.abs(wSwing) * 0.16;
        ud.body.rotation.y = wSwing * 0.18;
        ud.body.position.y = Math.abs(wSwing) * 0.06;
        if (ud.weaponPivot) ud.weaponPivot.rotation.x = -0.75 - wSwing * 0.98;
        if (ud.leftArm) ud.leftArm.rotation.x = -0.48 + wSwing * 0.5;
        if (ud.headPivot) ud.headPivot.rotation.x = wSwing * 0.15;
        if (ud.leftLeg && ud.rightLeg) {
          ud.leftLeg.rotation.x = -0.18;
          ud.rightLeg.rotation.x = 0.18;
          if (ud.leftShin) ud.leftShin.rotation.x = 0.26;
        }
      } else {
        // Elaborate Character-Specific Idle Theatrics, Weight-Shift & Living Personality Cycles!
        const breath = Math.sin(tAnim * 2.4);
        const sway = Math.sin(tAnim * 1.15);
        const look = Math.sin(tAnim * 0.92) * Math.cos(tAnim * 0.48);
        const idleBeat = (tAnim * 0.72) % 6.0; // 6-second expressive theatrical loop per unit!
        const actWindow = idleBeat > 3.8 ? Math.sin(((idleBeat - 3.8) / 2.2) * Math.PI) : 0;

        const isJason = u.typeId === 'jason_schmidt';
        const isMatt = u.typeId === 'matt_kelly';
        const isAndrew = u.typeId === 'andrew_holcomb';
        const isDan = u.typeId === 'dan_biggle';
        const isTyler = u.typeId === 'tyler_pitterle';
        const isMoleman = u.typeId === 'hans_moleman' || u.typeId === 'rival_moleman';
        const isWarthog = u.typeId === 'warthog';
        const isWorker = !!u.type.isWorker;
        const isMedic = !!u.type.isHealer;
        const isProphet = u.typeId === 'cardboard_prophet';
        const isCart = u.typeId === 'cart_charger';

        const idleTiltZ = isJason ? sway * 0.085 : isWorker ? sway * 0.042 : sway * 0.026;
        const idleLeanX = isMoleman
          ? 0.08 + actWindow * 0.09
          : isJason && actWindow > 0.2
          ? -actWindow * 0.18 // leans head/chest back chugging tallboy!
          : isMatt
          ? -0.04 - actWindow * 0.08 // proud Taco King chest-out salute!
          : isTyler
          ? 0.06 - actWindow * 0.12 // stationary nose-manual balance!
          : 0;
        const idleStanceY = isTyler
          ? 0.36 + sway * 0.08
          : isWorker
          ? sway * 0.12 + actWindow * 0.18
          : sway * 0.05;

        ud.body.position.y = THREE.MathUtils.lerp(ud.body.position.y, Math.max(0, (breath + 1) * 0.024), softDamp);
        ud.body.rotation.z = THREE.MathUtils.lerp(ud.body.rotation.z, idleTiltZ, softDamp);
        ud.body.rotation.x = THREE.MathUtils.lerp(ud.body.rotation.x, idleLeanX, softDamp);
        ud.body.rotation.y = THREE.MathUtils.lerp(ud.body.rotation.y, idleStanceY, softDamp);

        if (ud.leftLeg && ud.rightLeg) {
          const skateRoll = isTyler ? sway * 0.22 : isWorker ? sway * 0.06 : 0;
          ud.leftLeg.rotation.x = THREE.MathUtils.lerp(ud.leftLeg.rotation.x, skateRoll, damp);
          ud.rightLeg.rotation.x = THREE.MathUtils.lerp(ud.rightLeg.rotation.x, -skateRoll * 0.65, damp);
          if (ud.leftShin) {
            const kL = isTyler ? Math.max(0, skateRoll) * 0.35 + actWindow * 0.22 : Math.max(0, -sway) * 0.12;
            ud.leftShin.rotation.x = THREE.MathUtils.lerp(ud.leftShin.rotation.x, kL, damp);
          }
          if (ud.rightShin) {
            const kR = Math.max(0, sway) * 0.12;
            ud.rightShin.rotation.x = THREE.MathUtils.lerp(ud.rightShin.rotation.x, kR, damp);
          }
        }

        if (ud.leftArm) {
          let targetLX = breath * 0.09;
          let targetLZ = 0.1 + breath * 0.04;
          if (isJason && actWindow > 0.05) {
            targetLX = -1.45 * actWindow; // raises 40oz tallboy bottle to mouth!
            targetLZ = -0.24 * actWindow;
          } else if (isDan) {
            targetLX = -0.62; // cradles open glowing laptop
            targetLZ = -0.12;
          } else if (isMedic && actWindow > 0.05) {
            targetLX = -0.95 * actWindow; // lifts clipboard to read case notes!
            targetLZ = -0.18 * actWindow;
          } else if (isMatt && actWindow > 0.05) {
            targetLX = -1.25 * actWindow; // raises Royal Taco Scepter!
          } else if (isWorker && actWindow > 0.05) {
            targetLX = -0.55 * actWindow; // adjusts backpack strap / wipes brow
          } else if (isAndrew) {
            targetLX = sway * 0.18; // gently swings yellow mop bucket
          }
          ud.leftArm.rotation.x = THREE.MathUtils.lerp(ud.leftArm.rotation.x, targetLX, softDamp);
          ud.leftArm.rotation.z = THREE.MathUtils.lerp(ud.leftArm.rotation.z, targetLZ, softDamp);
        }

        if (ud.weaponPivot) {
          let targetWX = -0.14 + breath * 0.09;
          let targetWZ = -0.08;
          let targetWY = 0;
          if (isDan) {
            // Rapid IT keyboard typing + occasional glasses push!
            targetWX = actWindow > 0.5 ? -1.35 : -0.48 + Math.sin(tAnim * 18) * 0.08;
            targetWY = Math.cos(tAnim * 14) * 0.06;
          } else if (isWorker && actWindow > 0.05) {
            // Snappy double test-twirl of the aluminum can-grabber claw!
            targetWX = -0.65 - Math.sin(actWindow * Math.PI * 3) * 0.35;
            targetWZ = -0.22 * actWindow;
          } else if (isMoleman && actWindow > 0.05) {
            // Double cane tap on the concrete!
            targetWX = -0.28 + Math.abs(Math.sin(actWindow * Math.PI * 2)) * 0.24;
          } else if (isWarthog && actWindow > 0.05) {
            // Menacing brawler trash-bag shoulder heft!
            targetWX = -0.68 * actWindow;
            targetWZ = -0.28 * actWindow;
          } else if (isMatt && actWindow > 0.05) {
            // Holds Giant Supreme Taco high in royal decree!
            targetWX = -1.35 * actWindow;
          } else if (isAndrew && actWindow > 0.05) {
            // Inspects & pumps giant red rubber plunger!
            targetWX = -0.78 - Math.sin(actWindow * Math.PI * 2) * 0.25;
          } else if (isProphet && actWindow > 0.05) {
            targetWX = -1.15 * actWindow;
          }
          ud.weaponPivot.rotation.x = THREE.MathUtils.lerp(ud.weaponPivot.rotation.x, targetWX, softDamp);
          ud.weaponPivot.rotation.z = THREE.MathUtils.lerp(ud.weaponPivot.rotation.z, targetWZ, softDamp);
          ud.weaponPivot.rotation.y = THREE.MathUtils.lerp(ud.weaponPivot.rotation.y, targetWY, softDamp);
        }

        if (ud.headPivot) {
          const targetHY = isTyler ? -0.32 + look * 0.32 : look * 0.44;
          const targetHX =
            isJason && actWindow > 0.1
              ? -0.34 * actWindow
              : isMedic && actWindow > 0.1
              ? 0.26 * actWindow
              : isDan
              ? 0.16 + Math.sin(tAnim * 5) * 0.04
              : breath * 0.055;
          ud.headPivot.rotation.y = THREE.MathUtils.lerp(ud.headPivot.rotation.y, targetHY, softDamp);
          ud.headPivot.rotation.x = THREE.MathUtils.lerp(ud.headPivot.rotation.x, targetHX, softDamp);
        }
        if (ud.cape) {
          ud.cape.rotation.x = THREE.MathUtils.lerp(ud.cape.rotation.x, 0.22 + (breath + 1) * 0.07 + actWindow * 0.14, softDamp);
        }
        if (ud.dogTail) {
          ud.dogTail.rotation.y = Math.sin(tAnim * 7.5) * 0.48;
        }
        if (ud.lidPivot) {
          ud.lidPivot.rotation.x = THREE.MathUtils.lerp(
            ud.lidPivot.rotation.x,
            -0.22 - Math.max(0, breath) * 0.1 - actWindow * 0.32,
            softDamp
          );
        }
        if (ud.boardGroup) {
          const manualTilt = isTyler ? -actWindow * 0.28 : 0;
          ud.boardGroup.position.y = THREE.MathUtils.lerp(ud.boardGroup.position.y, 0.18 + actWindow * 0.04, damp);
          ud.boardGroup.position.z = THREE.MathUtils.lerp(ud.boardGroup.position.z || 0, isTyler ? sway * 0.16 : 0, damp);
          ud.boardGroup.rotation.x = THREE.MathUtils.lerp(ud.boardGroup.rotation.x, manualTilt, damp);
          ud.boardGroup.rotation.z = THREE.MathUtils.lerp(ud.boardGroup.rotation.z, 0, damp);
          if (isTyler && ud.wheels?.length) {
            for (let wi = 0; wi < ud.wheels.length; wi++) ud.wheels[wi].rotation.x += Math.cos(tAnim * 1.15) * dt * 5.0;
          }
        }
        if (isCart && ud.wheels?.length) {
          for (let wi = 0; wi < ud.wheels.length; wi++) ud.wheels[wi].rotation.x += Math.sin(tAnim * 2.2) * dt * 4.0;
        }
      }

      // Layer 3D orbiting Prophet plasma ring & additive Hit-Impact Flinch on top of any state!
      if (ud.prophetRing) {
        ud.prophetRing.rotation.x += dt * 2.4;
        ud.prophetRing.rotation.y += dt * 3.1;
      }
      if (ud.prophetOrb) {
        ud.prophetOrb.rotation.y -= dt * 2.8;
      }
      if ((u.flinchTimer || 0) > 0) {
        const fl = Math.sin((u.flinchTimer / 0.18) * Math.PI);
        ud.body.rotation.x -= fl * 0.28;
        ud.body.rotation.z += fl * 0.14;
      }

      // Zero-Clipping Slope-Aligned Tactical Selection Ring (rotates flat around Y, hugs terrain slope normal!)
      if (ud.selectionRing && ud.selectionRing.visible) {
        const eps = 0.6;
        const hL = this.terrain.getHeight(u.x - eps, u.z);
        const hR = this.terrain.getHeight(u.x + eps, u.z);
        const hD = this.terrain.getHeight(u.x, u.z - eps);
        const hU = this.terrain.getHeight(u.x, u.z + eps);
        const worldSlopeX = (hU - hD) / (2 * eps);
        const worldSlopeZ = -(hR - hL) / (2 * eps);
        const cR = Math.cos(-u.displayRot);
        const sR = Math.sin(-u.displayRot);
        ud.selectionRing.rotation.x = worldSlopeX * cR - worldSlopeZ * sR;
        ud.selectionRing.rotation.z = worldSlopeX * sR + worldSlopeZ * cR;
        const disc = ud.selectionRing.userData.disc;
        if (disc) {
          disc.rotation.y += dt * 0.55;
          const pulse = 1 + Math.sin(tAnim * 3.2) * 0.028;
          disc.scale.set(pulse, 1, pulse);
        }
      }
      if (ud.glowDisc) {
        ud.glowDisc.rotation.z -= dt * 0.55;
      }
      // Snappy tactile scale-pop bounce when you click/select a unit or hero!
      if (u.selectPop && u.selectPop > 0) {
        u.selectPop = Math.max(0, u.selectPop - dt * 5.5);
        const pop = 1 + Math.sin(u.selectPop * Math.PI) * 0.12;
        u.mesh.scale.setScalar(pop);
      } else if (u.mesh.scale.x !== 1) {
        u.mesh.scale.setScalar(1);
      }
    }
  }

  performCombatStep(u, target, dt, holdOnly) {
    const dist = Math.hypot(target.x - u.x, target.z - u.z) - (target.radius || 0.7);
    if (dist <= u.type.attackRange) {
      u.rotation = Math.atan2(target.x - u.x, target.z - u.z);
      if (u.attackTimer <= 0) {
        u.attackTimer = u.type.attackCooldown;
        u.swingTimer = 0.28;
        u.attackCombo = ((u.attackCombo || 0) + 1) % 2;
        if (u.type.projectile) {
          this.spawnProjectile(u, target, u.type.projectile, u.damage);
          if (u.typeId === 'warthog' && Math.random() < 0.55) sound.warthogYell(0.9);
        } else {
          if (u.typeId === 'hans_moleman' && Math.random() < 0.6) sound.molemanGrunt(0.95);
          else if (u.faction === 'PLAYER' || target.faction === 'PLAYER') sound.hit();
          this.damageEntity(target, u.damage, u);

          // Trigger Hero Passive Combat Procs (Wrench Bash, Plunger Suction Splash, Diablo Fire Cleave, RGB Static Shock, Shin Crack!)
          if (u.type.isHero) {
            for (const spId of u.type.spells || []) {
              const plvl = u.spellLevels?.[spId] || 0;
              if (plvl <= 0) continue;
              const psp = HERO_SPELLS[spId];
              if (!psp || psp.effectType !== 'passiveCombat') continue;
              const idx = Math.min(plvl - 1, (psp.maxLevel || 3) - 1);

              if (psp.cleaveSplash) {
                const splashDmg = u.damage * (psp.cleaveSplash[idx] || 0.4);
                this.physics.emitSparks(target.x, target.y + 1.1, target.z, 12, {
                  color: psp.vfxColor || 0xef4444,
                  colorEnd: 0xffffff,
                  speed: 6.5,
                  life: 0.45,
                });
                for (const foe of this.units) {
                  if (!foe.alive || foe === target || foe.faction === u.faction) continue;
                  if (Math.hypot(foe.x - target.x, foe.z - target.z) <= 3.2) {
                    this.damageEntity(foe, splashDmg, u);
                  }
                }
              }

              if (psp.bashChance && target.kind === 'unit' && target.alive && Math.random() < (psp.bashChance[idx] || 0.25)) {
                target.stunTimer = Math.max(target.stunTimer, psp.bashStun || 1.25);
                this.physics.emitSparks(target.x, target.y + 1.4, target.z, 16, {
                  color: psp.vfxColor || 0xfacc15,
                  colorEnd: 0xffffff,
                  speed: 7.5,
                  upBias: 3.5,
                  life: 0.5,
                });
                this.spawnFloatingText(target.x, target.y + 2.5, target.z, `${psp.icon} STUN!`, '#fde047');
              }
            }
          }
        }
      }
      return false;
    } else if (!holdOnly) {
      return this.moveToward(u, target.x, target.z, dt, u.type.attackRange * 0.85);
    }
    return false;
  }

  isWorkerSlotClear(x, z, worker, ignoreId = null) {
    const limit = MAP_SIZE * 0.465;
    if (Math.abs(x) > limit || Math.abs(z) > limit) return false;
    if (this.terrain.getHeight(x, z) <= this.mapConfig.waterLevel + 0.15) return false;
    const pad = worker.radius + 0.22;
    for (const b of this.buildings) {
      if (!b.alive || b.id === ignoreId) continue;
      if (b.isGate && !b.gateLocked && b.faction === worker.faction) continue;
      if (this.getBuildingPenetration(x, z, pad, b) > 0) return false;
    }
    for (const obs of this.terrain.obstacles || []) {
      if (Math.hypot(x - obs.x, z - obs.z) < obs.radius + pad) return false;
    }
    return true;
  }

  // Assign each worker a unique, non-overlapping perimeter slot around a Dumpster (or Drop-Off)
  // that never overlaps a nearby Fence, corner, or building!
  getWorkerRingSlot(target, worker, extraPad = 0.55, isMine = true) {
    const peers = this.units.filter(
      (o) =>
        o.alive &&
        o.type.isWorker &&
        o.faction === worker.faction &&
        o.order &&
        (isMine
          ? o.order.type === 'gatherGold' && o.order.target === target
          : o.order.type === 'gatherGold' || o.order.type === 'gatherLumber')
    );
    peers.sort((a, b) => (a.id < b.id ? -1 : 1));
    const idx = Math.max(0, peers.indexOf(worker));

    let baseAngle = Math.PI * 0.25;
    if (isMine) {
      const drop = this.findNearestDropOff(worker.faction, 'gold', target.x, target.z);
      if (drop) baseAngle = Math.atan2(drop.z - target.z, drop.x - target.x);
    } else {
      const mine = this.findNearestGoldMine(target.x, target.z);
      if (mine) baseAngle = Math.atan2(mine.z - target.z, mine.x - target.x);
    }

    const dist = (target.radius || 2.6) + worker.radius + extraPad;
    const validSlots = [];
    for (let k = 0; k < 14; k++) {
      const stepIdx = k === 0 ? 0 : (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2);
      const angle = baseAngle + stepIdx * 0.46;
      const sx = target.x + Math.cos(angle) * dist;
      const sz = target.z + Math.sin(angle) * dist;
      if (this.isWorkerSlotClear(sx, sz, worker, target.id)) {
        validSlots.push({ x: sx, z: sz });
      }
    }
    if (validSlots.length > 0) {
      return validSlots[idx % validSlots.length];
    }
    const fallbackStep = idx === 0 ? 0 : (idx % 2 === 1 ? 1 : -1) * Math.ceil(idx / 2);
    const fallbackAng = baseAngle + fallbackStep * 0.55;
    return {
      x: target.x + Math.cos(fallbackAng) * dist,
      z: target.z + Math.sin(fallbackAng) * dist,
    };
  }

  updateGatherGold(u, ord, dt) {
    const mine = ord.target;
    if (!mine || mine.gold <= 0) {
      u.order = null;
      return false;
    }
    if (u.carryType === 'gold' && u.carryAmount > 0) {
      const drop = this.findNearestDropOff(u.faction, 'gold', u.x, u.z);
      if (!drop) {
        u.order = null;
        return false;
      }
      const dist = Math.hypot(drop.x - u.x, drop.z - u.z);
      if (dist <= drop.radius + u.radius + 1.65) {
        const mult = this.getUpkeep(u.faction).rate;
        const earned = Math.max(1, Math.round(u.carryAmount * mult));
        this.resources[u.faction].gold += earned;
        if (u.faction === 'PLAYER') {
          this.stats.cashEarned += earned;
          this.spawnFloatingText(u.x, u.y + 2.4, u.z, `+${earned} Cans`, '#ffd44d');
          sound.gold();
        }
        u.carryAmount = 0;
        u.carryType = null;
        u.path = null;
        return false;
      }
      const slot = this.getWorkerRingSlot(drop, u, 0.75, false);
      return this.moveToward(u, slot.x, slot.z, dt, 0.85, drop.id);
    } else {
      const slot = this.getWorkerRingSlot(mine, u, 0.6, true);
      const distSlot = Math.hypot(slot.x - u.x, slot.z - u.z);
      const distMine = Math.hypot(mine.x - u.x, mine.z - u.z);
      if (distSlot <= 0.95 || (distMine <= mine.radius + u.radius + 1.15 && distSlot <= 1.65)) {
        u.rotation = Math.atan2(mine.x - u.x, mine.z - u.z);
        u.gatherTimer += dt;
        u.swingTimer = 0.2;
        if (u.mesh?.visible && Math.random() < dt * 3.8) {
          this.physics.emitSparks(mine.x + (Math.random() - 0.5) * 1.4, mine.y + 1.9, mine.z + (Math.random() - 0.5) * 1.2, 3, {
            color: 0xffe066,
            colorEnd: 0xffffff,
            speed: 3.4,
            upBias: 3.0,
            bounce: 0.4,
            life: 0.42,
            scale: 0.65,
          });
        }
        if (u.gatherTimer >= 1.55) {
          u.gatherTimer = 0;
          const magBonus = this.getUpgradeLevel(u.faction, 'can_magnets') * 5;
          const take = Math.min((u.type.carryGold || 10) + magBonus, mine.gold);
          mine.gold -= take;
          u.carryType = 'gold';
          u.carryAmount = take;
          u.path = null;
        }
        return false;
      }
      return this.moveToward(u, slot.x, slot.z, dt, 0.65);
    }
  }

  updateGatherLumber(u, ord, dt) {
    let tree = ord.target;
    if (!tree || !tree.alive) {
      tree = this.findNearestTree(u.x, u.z);
      if (!tree) {
        u.order = null;
        return false;
      }
      ord.target = tree;
      u.path = null;
    }
    if (u.carryType === 'lumber' && u.carryAmount > 0) {
      const drop = this.findNearestDropOff(u.faction, 'lumber', u.x, u.z);
      if (!drop) {
        u.order = null;
        return false;
      }
      const dist = Math.hypot(drop.x - u.x, drop.z - u.z);
      if (dist <= drop.radius + u.radius + 1.65) {
        this.resources[u.faction].lumber += u.carryAmount;
        if (u.faction === 'PLAYER') {
          this.spawnFloatingText(u.x, u.y + 2.4, u.z, `+${u.carryAmount} Papers`, '#e8e2cc');
        }
        u.carryAmount = 0;
        u.carryType = null;
        u.path = null;
        return false;
      }
      return this.moveToward(u, drop.x, drop.z, dt, drop.radius + u.radius + 0.85, drop.id);
    } else {
      const dist = Math.hypot(tree.x - u.x, tree.z - u.z);
      if (dist <= 2.65) {
        u.rotation = Math.atan2(tree.x - u.x, tree.z - u.z);
        u.gatherTimer += dt;
        u.swingTimer = 0.25;
        // Fluttering loose newspaper pages peeling off as the worker bundles them up!
        if (u.mesh?.visible && Math.random() < dt * 2.4) {
          this.physics.spawnDebris(tree.x + (Math.random() - 0.5) * 0.7, tree.y + 1.1, tree.z + (Math.random() - 0.5) * 0.7, 0xefe9d8, {
            shape: 'paper',
            scale: 0.85,
            speed: 2.6,
            vy: 3.4,
            restitution: 0.15,
            life: 1.3,
          });
        }
        if (u.gatherTimer >= 2.1) {
          u.gatherTimer = 0;
          const magBonus = this.getUpgradeLevel(u.faction, 'can_magnets') * 5;
          const take = Math.min((u.type.carryLumber || 10) + magBonus, tree.lumber);
          tree.lumber -= take;
          u.carryType = 'lumber';
          u.carryAmount = take;
          u.path = null;
          const frac = 0.38 + 0.62 * (tree.lumber / tree.maxLumber);
          tree.mesh.scale.setScalar(tree.baseScale * frac);
          if (tree.lumber <= 0) {
            tree.alive = false;
            this.terrain.group.remove(tree.mesh);
          }
        }
        return false;
      }
      // If worker got blocked trying to reach a boxed-in stack, automatically pick a closer reachable stack!
      if ((u.stuckTimer || 0) > 1.2) {
        u.stuckTimer = 0;
        const alt = this.findNearestTreeExcluding(u.x, u.z, tree.id);
        if (alt) {
          ord.target = alt;
          u.path = null;
        }
      }
      return this.moveToward(u, tree.x, tree.z, dt, 1.9);
    }
  }

  findNearestTreeExcluding(x, z, excludeId) {
    let best = null;
    let bestD = Infinity;
    for (const t of this.terrain.trees) {
      if (!t.alive || t.id === excludeId) continue;
      const d = Math.hypot(t.x - x, t.z - z);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    return best;
  }

  // === REAL-TIME 160x160 BINARY-HEAP A* NAVIGATION GRID WITH FACTION-AWARE GATE CORRIDORS ===
  worldToNav(x, z) {
    const N = this.navSize;
    const gx = Math.floor(((x + MAP_SIZE * 0.5) / MAP_SIZE) * N);
    const gz = Math.floor(((z + MAP_SIZE * 0.5) / MAP_SIZE) * N);
    return [Math.max(0, Math.min(N - 1, gx)), Math.max(0, Math.min(N - 1, gz))];
  }

  navToWorld(gx, gz) {
    const cell = MAP_SIZE / this.navSize;
    return {
      x: -MAP_SIZE * 0.5 + (gx + 0.5) * cell,
      z: -MAP_SIZE * 0.5 + (gz + 0.5) * cell,
    };
  }

  // Capsule-aware building distance helper (handles Double-Wide Gates cleanly when locked or blocking enemies!)
  getBuildingClosestPoint(x, z, b) {
    if (b.isGate && (b.gateSpan || 1) > 1.1) {
      const halfSeg = ((b.gateSpan || 1) - 1) * 1.09;
      const rot = b.rotationY || 0;
      const tx = Math.cos(rot);
      const tz = -Math.sin(rot);
      const proj = Math.max(-halfSeg, Math.min(halfSeg, (x - b.x) * tx + (z - b.z) * tz));
      return { x: b.x + tx * proj, z: b.z + tz * proj };
    }
    return { x: b.x, z: b.z };
  }

  getBuildingPenetration(x, z, unitRad, b) {
    const cp = this.getBuildingClosestPoint(x, z, b);
    const d = Math.hypot(x - cp.x, z - cp.z);
    return b.radius + unitRad - d;
  }

  rebuildNavGrid() {
    const N = this.navSize;
    const grid = this.navGrid;
    const gateCells = this.navGateCell;
    grid.fill(0);
    gateCells.fill(-1);
    this.navGates.length = 0;

    const cell = MAP_SIZE / N;
    const half = MAP_SIZE * 0.5;
    const waterY = this.mapConfig.waterLevel + 0.05;

    for (let gz = 0; gz < N; gz++) {
      const wz = -half + (gz + 0.5) * cell;
      const row = gz * N;
      for (let gx = 0; gx < N; gx++) {
        const wx = -half + (gx + 0.5) * cell;
        if (this.terrain.getHeight(wx, wz) <= waterY) {
          grid[row + gx] = 1;
        }
      }
    }

    const markCircle = (wx, wz, rad, val) => {
      const rCells = Math.ceil(rad / cell);
      const [cx, cz] = this.worldToNav(wx, wz);
      const rad2 = rad * rad;
      for (let dz = -rCells; dz <= rCells; dz++) {
        const gz = cz + dz;
        if (gz < 0 || gz >= N) continue;
        const pz = -half + (gz + 0.5) * cell - wz;
        const row = gz * N;
        for (let dx = -rCells; dx <= rCells; dx++) {
          const gx = cx + dx;
          if (gx < 0 || gx >= N) continue;
          const px = -half + (gx + 0.5) * cell - wx;
          if (px * px + pz * pz <= rad2) {
            grid[row + gx] = val;
          }
        }
      }
    };

    // 1. Stamp solid buildings, fences & locked gates
    for (const b of this.buildings) {
      if (!b.alive) continue;
      if (b.isGate && !b.gateLocked) continue;
      const pad = b.type?.isWall ? 0.36 : 0.68;
      if (b.isGate && (b.gateSpan || 1) > 1.1) {
        // Locked wide gate seals its entire span
        const halfSeg = ((b.gateSpan || 1) - 1) * 1.09;
        const tx = Math.cos(b.rotationY || 0);
        const tz = -Math.sin(b.rotationY || 0);
        for (const s of [-halfSeg, 0, halfSeg]) {
          markCircle(b.x + tx * s, b.z + tz * s, b.radius + pad, 1);
        }
      } else {
        markCircle(b.x, b.z, b.radius + pad, 1);
      }
    }

    // 2. Stamp solid city landmark obstacles
    for (const obs of this.terrain.obstacles || []) {
      markCircle(obs.x, obs.z, obs.radius + 0.68, 1);
    }

    // 3. Explicitly carve faction-aware walkthrough doorways across every unlocked Gate
    //    so adjacent Fence posts NEVER seal a Gate shut on the A* grid!
    for (const b of this.buildings) {
      if (!b.alive || !b.isGate || b.gateLocked) continue;
      const rot = b.rotationY || 0;
      const nx = Math.sin(rot);
      const nz = Math.cos(rot);
      const tx = Math.cos(rot);
      const tz = -Math.sin(rot);
      const gIdx = this.navGates.length;
      this.navGates.push({ id: b.id, x: b.x, z: b.z, nx, nz, faction: b.faction, span: b.gateSpan || 1 });

      const gateCode = b.faction === 'ENEMY' ? 3 : 2;
      const clearHalfWidth = (b.gateSpan || 1) >= 1.8 ? 1.45 : 0.85;
      const rCells = Math.ceil((clearHalfWidth + 2.1) / cell);
      const [cx, cz] = this.worldToNav(b.x, b.z);

      for (let dz = -rCells; dz <= rCells; dz++) {
        const gz = cz + dz;
        if (gz < 0 || gz >= N) continue;
        const wz = -half + (gz + 0.5) * cell;
        if (this.terrain.getHeight(-half + (cx + 0.5) * cell, wz) <= waterY) continue;
        const row = gz * N;
        for (let dx = -rCells; dx <= rCells; dx++) {
          const gx = cx + dx;
          if (gx < 0 || gx >= N) continue;
          const wx = -half + (gx + 0.5) * cell;
          if (this.terrain.getHeight(wx, wz) <= waterY) continue;
          const relX = wx - b.x;
          const relZ = wz - b.z;
          const alongFence = Math.abs(relX * tx + relZ * tz);
          const throughGate = Math.abs(relX * nx + relZ * nz);
          if (alongFence <= clearHalfWidth && throughGate <= 2.15) {
            // Make sure we don't carve through a solid non-wall building parked right behind a gate
            let blockedByNonWall = false;
            for (const ob of this.buildings) {
              if (!ob.alive || ob.type?.isWall) continue;
              if (Math.hypot(wx - ob.x, wz - ob.z) <= ob.radius + 0.55) {
                blockedByNonWall = true;
                break;
              }
            }
            if (!blockedByNonWall) {
              grid[row + gx] = gateCode;
              gateCells[row + gx] = gIdx;
            }
          }
        }
      }
    }

    this.navVersion++;
  }

  hasClearPath(x1, z1, x2, z2, ignoreBldgId = null, faction = 'PLAYER') {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.85) return true;
    const invLen2 = 1 / (len * len);

    for (const b of this.buildings) {
      if (!b.alive || b.id === ignoreBldgId) continue;
      if (b.isGate && !b.gateLocked && b.faction === faction) continue;

      if (b.isGate && (b.gateSpan || 1) > 1.1) {
        // Locked or enemy wide gate blocks across its full capsule span
        const halfSeg = ((b.gateSpan || 1) - 1) * 1.09;
        const tx = Math.cos(b.rotationY || 0);
        const tz = -Math.sin(b.rotationY || 0);
        for (const s of [-halfSeg, 0, halfSeg]) {
          const bx = b.x + tx * s;
          const bz = b.z + tz * s;
          const t = Math.max(0, Math.min(1, ((bx - x1) * dx + (bz - z1) * dz) * invLen2));
          if (Math.hypot(bx - (x1 + dx * t), bz - (z1 + dz * t)) < b.radius + 0.52) return false;
        }
        continue;
      }

      const t = Math.max(0, Math.min(1, ((b.x - x1) * dx + (b.z - z1) * dz) * invLen2));
      const px = x1 + dx * t;
      const pz = z1 + dz * t;
      const pad = b.type?.isWall ? 0.44 : 0.72;
      if (Math.hypot(b.x - px, b.z - pz) < b.radius + pad) {
        return false;
      }
    }
    for (const obs of this.terrain.obstacles || []) {
      const t = Math.max(0, Math.min(1, ((obs.x - x1) * dx + (obs.z - z1) * dz) * invLen2));
      const px = x1 + dx * t;
      const pz = z1 + dz * t;
      if (Math.hypot(obs.x - px, obs.z - pz) < obs.radius + 0.72) {
        return false;
      }
    }
    return true;
  }

  findPath(sx, sz, gx, gz, ignoreBldgId = null, faction = 'PLAYER') {
    if (this.hasClearPath(sx, sz, gx, gz, ignoreBldgId, faction)) {
      return [{ x: gx, z: gz }];
    }
    const N = this.navSize;
    const grid = this.navGrid;
    const gateCells = this.navGateCell;
    const waterY = this.mapConfig.waterLevel + 0.05;
    let [sxC, szC] = this.worldToNav(sx, sz);
    let [gxC, gzC] = this.worldToNav(gx, gz);

    const myGateCode = faction === 'ENEMY' ? 3 : 2;
    const ignoreBldg = ignoreBldgId ? this.buildings.find((b) => b.alive && b.id === ignoreBldgId) : null;

    const isBlocked = (cx, cz) => {
      if (cx < 0 || cz < 0 || cx >= N || cz >= N) return true;
      const code = grid[cz * N + cx];
      if (code === 0 || code === myGateCode) return false;
      if (ignoreBldg) {
        const wp = this.navToWorld(cx, cz);
        if (
          this.terrain.getHeight(wp.x, wp.z) > waterY &&
          Math.hypot(wp.x - ignoreBldg.x, wp.z - ignoreBldg.z) <= ignoreBldg.radius + 1.3
        ) {
          return false;
        }
      }
      return true;
    };

    // Snap blocked start/goal to the closest open neighbor by true Euclidean distance (up to 16m radius!)
    const snapOpen = (cx, cz) => {
      if (!isBlocked(cx, cz)) return [cx, cz];
      let bestX = cx;
      let bestZ = cz;
      let bestD2 = Infinity;
      for (let r = 1; r <= 16; r++) {
        for (let dz = -r; dz <= r; dz++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
            const nx = cx + dx;
            const nz = cz + dz;
            if (!isBlocked(nx, nz)) {
              const d2 = dx * dx + dz * dz;
              if (d2 < bestD2) {
                bestD2 = d2;
                bestX = nx;
                bestZ = nz;
              }
            }
          }
        }
        if (bestD2 < Infinity) return [bestX, bestZ];
      }
      return [cx, cz];
    };
    [sxC, szC] = snapOpen(sxC, szC);
    [gxC, gzC] = snapOpen(gxC, gzC);

    const startIdx = szC * N + sxC;
    const goalIdx = gzC * N + gxC;
    if (startIdx === goalIdx) return [{ x: gx, z: gz }];

    // Zero-allocation Binary Min-Heap A* across the entire 160x160 map!
    this._aRunId = (this._aRunId + 1) & 0x3fffffff || 1;
    const openMark = this._aRunId * 2;
    const closedMark = openMark + 1;
    const gScore = this._aG;
    const fScore = this._aF;
    const parent = this._aParent;
    const stamp = this._aStamp;
    const heap = this._aHeap;
    let heapLen = 0;

    const heapPush = (idx) => {
      let i = heapLen++;
      heap[i] = idx;
      const f = fScore[idx];
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (fScore[heap[p]] <= f) break;
        heap[i] = heap[p];
        heap[p] = idx;
        i = p;
      }
    };

    const heapPop = () => {
      const top = heap[0];
      const last = heap[--heapLen];
      if (heapLen > 0) {
        heap[0] = last;
        const f = fScore[last];
        let i = 0;
        while (true) {
          const l = (i << 1) + 1;
          const r = l + 1;
          let s = i;
          let sf = f;
          if (l < heapLen && fScore[heap[l]] < sf) {
            s = l;
            sf = fScore[heap[l]];
          }
          if (r < heapLen && fScore[heap[r]] < sf) {
            s = r;
          }
          if (s === i) break;
          heap[i] = heap[s];
          heap[s] = last;
          i = s;
        }
      }
      return top;
    };

    gScore[startIdx] = 0;
    fScore[startIdx] = Math.hypot(gxC - sxC, gzC - szC);
    parent[startIdx] = -1;
    stamp[startIdx] = openMark;
    heapPush(startIdx);

    const dirs = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.4142], [-1, 1, 1.4142], [1, -1, 1.4142], [-1, -1, 1.4142],
    ];

    let expanded = 0;
    let bestIdx = startIdx;
    let bestH = fScore[startIdx];
    let reachedGoal = false;

    while (heapLen > 0 && expanded < 18000) {
      const cur = heapPop();
      if (stamp[cur] === closedMark) continue;
      if (cur === goalIdx) {
        bestIdx = cur;
        reachedGoal = true;
        break;
      }
      stamp[cur] = closedMark;
      expanded++;

      const cx = cur % N;
      const cz = (cur / N) | 0;
      const hCur = Math.hypot(gxC - cx, gzC - cz);
      if (hCur < bestH) {
        bestH = hCur;
        bestIdx = cur;
      }

      const curG = gScore[cur];
      for (let d = 0; d < 8; d++) {
        const dx = dirs[d][0];
        const dz = dirs[d][1];
        const nx = cx + dx;
        const nz = cz + dz;
        if (isBlocked(nx, nz)) continue;
        // Prevent diagonal corner-cutting across solid wall/building corners
        if (d >= 4 && (isBlocked(cx + dx, cz) || isBlocked(cx, cz + dz))) continue;
        const nIdx = nz * N + nx;
        const st = stamp[nIdx];
        if (st === closedMark) continue;
        const ng = curG + dirs[d][2];
        if (st !== openMark || ng < gScore[nIdx]) {
          gScore[nIdx] = ng;
          parent[nIdx] = cur;
          fScore[nIdx] = ng + Math.hypot(gxC - nx, gzC - nz) * 1.02;
          stamp[nIdx] = openMark;
          heapPush(nIdx);
        }
      }
    }

    // Reconstruct cell chain from start -> bestIdx
    const cells = [];
    let cur = bestIdx;
    while (cur !== -1 && cur !== startIdx) {
      cells.push(cur);
      cur = parent[cur];
    }
    cells.reverse();

    // Build raw waypoints & pin centered Gate entry/center/exit threshold points so units march cleanly through Gates!
    const raw = [];
    let activeGate = -1;
    for (let k = 0; k < cells.length; k++) {
      const cIdx = cells[k];
      const gId = gateCells[cIdx];
      const wp = this.navToWorld(cIdx % N, (cIdx / N) | 0);
      if (gId >= 0 && gId !== activeGate) {
        activeGate = gId;
        const gate = this.navGates[gId];
        if (gate) {
          const prev = raw.length > 0 ? raw[raw.length - 1] : { x: sx, z: sz };
          const side = (prev.x - gate.x) * gate.nx + (prev.z - gate.z) * gate.nz >= 0 ? 1 : -1;
          const offset = 1.65;
          raw.push({ x: gate.x + gate.nx * side * offset, z: gate.z + gate.nz * side * offset, pinned: true });
          raw.push({ x: gate.x, z: gate.z, pinned: true });
          raw.push({ x: gate.x - gate.nx * side * offset, z: gate.z - gate.nz * side * offset, pinned: true });
          continue;
        }
      } else if (gId < 0) {
        activeGate = -1;
      }
      raw.push(wp);
    }

    // Only append exact click target if goal was actually reached (or unobstructed from best reachable point),
    // preventing units from pushing endlessly into locked walls!
    const tail = raw.length > 0 ? raw[raw.length - 1] : { x: sx, z: sz };
    if (reachedGoal || this.hasClearPath(tail.x, tail.z, gx, gz, ignoreBldgId, faction)) {
      raw.push({ x: gx, z: gz, pinned: true });
    } else if (raw.length === 0) {
      return [];
    }

    // Smooth collinear/LOS spans while preserving pinned Gate doorway alignment points!
    const smooth = [];
    let anchorX = sx;
    let anchorZ = sz;
    let i = 0;
    while (i < raw.length) {
      let nextPinned = raw.length - 1;
      for (let p = i; p < raw.length; p++) {
        if (raw[p].pinned) {
          nextPinned = p;
          break;
        }
      }
      let furthest = i;
      for (let j = nextPinned; j > i; j--) {
        if (this.hasClearPath(anchorX, anchorZ, raw[j].x, raw[j].z, ignoreBldgId, faction)) {
          furthest = j;
          break;
        }
      }
      smooth.push({ x: raw[furthest].x, z: raw[furthest].z, pinned: !!raw[furthest].pinned });
      anchorX = raw[furthest].x;
      anchorZ = raw[furthest].z;
      i = furthest + 1;
    }
    return smooth;
  }

  moveToward(u, tx, tz, dt, stopDist = 0.7, targetBldgId = null) {
    const finalDist = Math.hypot(tx - u.x, tz - u.z);
    if (finalDist <= stopDist) {
      u.path = null;
      u.stuckTimer = 0;
      return false;
    }

    // Fast stuck detection & corner-escape recovery so Can Collectors never stall!
    u.stuckCheckClock = (u.stuckCheckClock || 0) + dt;
    if (u.stuckCheckClock >= 0.35) {
      const moved = Math.hypot(u.x - (u.lastCheckX ?? u.x), u.z - (u.lastCheckZ ?? u.z));
      u.lastCheckX = u.x;
      u.lastCheckZ = u.z;
      u.stuckCheckClock = 0;
      if (moved < 0.28) {
        u.stuckTimer = (u.stuckTimer || 0) + 0.35;
      } else {
        u.stuckTimer = 0;
      }
    }

    // Recompute A* path cleanly whenever target changes, buildings/gates change, or unit slows against an obstacle
    const key = `${Math.round(tx * 2)},${Math.round(tz * 2)},${targetBldgId || ''}`;
    const isStuck = (u.stuckTimer || 0) >= 0.65;
    const needsPath =
      !u.path ||
      u.pathKey !== key ||
      u.pathNavVer !== this.navVersion ||
      isStuck;

    if (needsPath) {
      if (isStuck) {
        u.avoidDir = -(u.avoidDir || 1);
        // Nudge toward the nearest open nav cell center if wedged in a tight corner
        const [cx, cz] = this.worldToNav(u.x, u.z);
        const myGateCode = u.faction === 'ENEMY' ? 3 : 2;
        if (this.navGrid[cz * this.navSize + cx] !== 0 && this.navGrid[cz * this.navSize + cx] !== myGateCode) {
          for (let r = 1; r <= 3; r++) {
            let escaped = false;
            for (let dz = -r; dz <= r && !escaped; dz++) {
              for (let dx = -r; dx <= r && !escaped; dx++) {
                const gx = cx + dx;
                const gz = cz + dz;
                if (gx < 0 || gz < 0 || gx >= this.navSize || gz >= this.navSize) continue;
                const c = this.navGrid[gz * this.navSize + gx];
                if (c === 0 || c === myGateCode) {
                  const openPt = this.navToWorld(gx, gz);
                  u.x += (openPt.x - u.x) * 0.35;
                  u.z += (openPt.z - u.z) * 0.35;
                  escaped = true;
                }
              }
            }
            if (escaped) break;
          }
        }
        u.stuckTimer = 0.15;
      }
      u.path = this.findPath(u.x, u.z, tx, tz, targetBldgId, u.faction);
      u.pathKey = key;
      u.pathNavVer = this.navVersion;
    }

    if (!u.path || u.path.length === 0) {
      return false;
    }

    // Advance along waypoints (tighter capture radius on pinned Gate thresholds so units stay centered in doorways!)
    while (u.path.length > 1) {
      const captureR = u.path[0].pinned ? 0.72 : 1.05;
      if (Math.hypot(u.path[0].x - u.x, u.path[0].z - u.z) < captureR) {
        u.path.shift();
      } else {
        break;
      }
    }
    const wp = u.path[0];
    const dx = wp.x - u.x;
    const dz = wp.z - u.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0.05) {
      if (u.path.length <= 1) return false;
      u.path.shift();
      return true;
    }

    let wifiMult = 1.0;
    if (u.faction === 'PLAYER') {
      for (const h of this.units) {
        if (!h.alive || h.faction !== 'PLAYER' || !h.type.isHero) continue;
        const wlvl = h.spellLevels?.gigabit_wifi || 0;
        if (wlvl > 0 && Math.hypot(h.x - u.x, h.z - u.z) <= 13.5) {
          wifiMult += HERO_SPELLS.gigabit_wifi?.speedBonus?.[wlvl - 1] || 0;
          break;
        }
      }
    }
    const wd40Mult = 1 + this.getUpgradeLevel(u.faction, 'greased_wheels') * 0.15;
    const baseSpd = u.type.moveSpeed + (u.passiveBonusSpeed || 0);
    const speed = baseSpd * wd40Mult * wifiMult * (u.hasteTimer > 0 ? 1.35 : 1.0);
    const step = Math.min(dist, speed * dt);
    const nx = u.x + (dx / dist) * step;
    const nz = u.z + (dz / dist) * step;
    u.rotation = Math.atan2(dx, dz);

    const limit = MAP_SIZE * 0.48;
    const cx = Math.max(-limit, Math.min(limit, nx));
    const cz = Math.max(-limit, Math.min(limit, nz));
    if (this.terrain.getHeight(cx, cz) > this.mapConfig.waterLevel + 0.05) {
      u.x = cx;
      u.z = cz;
    } else {
      u.x += (-dz / dist) * step * 0.65;
      u.z += (dx / dist) * step * 0.65;
    }
    return true;
  }

  applyCollisions(u, dt) {
    // Keep personal spacing between ALL units (gentle push while workers walk past each other,
    // firm non-overlapping spacing when standing/gathering around dumpsters & drop-offs!)
    const uWalkingGather =
      u.type.isWorker &&
      u.order &&
      (u.order.type === 'gatherGold' || u.order.type === 'gatherLumber') &&
      u.gatherTimer === 0;

    for (const o of this.units) {
      if (o === u || !o.alive) continue;
      const dx = u.x - o.x;
      const dz = u.z - o.z;
      const d = Math.hypot(dx, dz);
      const extraPad = u.type.isWorker && o.type.isWorker && !uWalkingGather ? 0.42 : 0.08;
      const minD = u.radius + o.radius + extraPad;
      if (d > 0.001 && d < minD) {
        const strength = uWalkingGather && o.type.isWorker ? 2.6 : 6.2;
        const push = (minD - d) * strength * dt;
        u.x += (dx / d) * push;
        u.z += (dz / d) * push;
      }
    }

    // Solid building, Fence, Gate & Landmark collision with Corner-Bisector Escape
    // (prevents 2 perpendicular walls in a 90° corner from sliding a unit back into each other!)
    let hitCount = 0;
    let sumNx = 0;
    let sumNz = 0;

    for (const b of this.buildings) {
      if (!b.alive) continue;
      if (b.isGate && !b.gateLocked && u.faction === b.faction) continue;
      const cp = this.getBuildingClosestPoint(u.x, u.z, b);
      const dx = u.x - cp.x;
      const dz = u.z - cp.z;
      const d = Math.hypot(dx, dz);
      const minD = u.radius + b.radius;
      if (d > 0.001 && d < minD) {
        const nx = dx / d;
        const nz = dz / d;
        const push = minD - d;
        u.x += nx * push;
        u.z += nz * push;
        sumNx += nx;
        sumNz += nz;
        hitCount++;
      }
    }

    for (const obs of this.terrain.obstacles || []) {
      const dx = u.x - obs.x;
      const dz = u.z - obs.z;
      const d = Math.hypot(dx, dz);
      const minD = u.radius + obs.radius;
      if (d > 0.001 && d < minD) {
        const nx = dx / d;
        const nz = dz / d;
        const push = minD - d;
        u.x += nx * push;
        u.z += nz * push;
        sumNx += nx;
        sumNz += nz;
        hitCount++;
      }
    }

    if (hitCount > 0) {
      const nMag = Math.hypot(sumNx, sumNz);
      if (nMag > 0.001) {
        const bnx = sumNx / nMag;
        const bnz = sumNz / nMag;
        // If touching 2+ walls simultaneously (an interior corner!), push gently out along the 45° corner bisector
        if (hitCount >= 2) {
          const escape = u.type.moveSpeed * 0.55 * dt;
          u.x += bnx * escape;
          u.z += bnz * escape;
        }
        const wp = u.path && u.path.length > 0 ? u.path[0] : null;
        if (wp || (u.order && (u.order.x !== undefined || u.order.target))) {
          const gx = wp ? wp.x : u.order.target ? u.order.target.x : u.order.x;
          const gz = wp ? wp.z : u.order.target ? u.order.target.z : u.order.z;
          const tx = -bnz;
          const tz = bnx;
          const dot = (gx - u.x) * tx + (gz - u.z) * tz;
          if (Math.abs(dot) > 0.15) {
            u.avoidDir = dot >= 0 ? 1 : -1;
          } else if (!u.avoidDir) {
            u.avoidDir = 1;
          }
          const slide = u.type.moveSpeed * 0.85 * dt;
          u.x += tx * u.avoidDir * slide;
          u.z += tz * u.avoidDir * slide;
        }
      }
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (!p.target || !p.target.alive) {
        this.group.remove(p.mesh);
        this.projectiles.splice(i, 1);
        continue;
      }
      const totalDist = Math.max(1, Math.hypot(p.target.x - p.startX, p.target.z - p.startZ));
      p.progress += (p.speed * dt) / totalDist;
      const t = Math.min(1, p.progress);

      p.x = THREE.MathUtils.lerp(p.startX, p.target.x, t);
      p.z = THREE.MathUtils.lerp(p.startZ, p.target.z, t);
      const endY = p.target.y + 1.2;
      p.y = THREE.MathUtils.lerp(p.startY, endY, t) + Math.sin(t * Math.PI) * p.arc;
      p.mesh.position.set(p.x, p.y, p.z);

      // Tumble projectiles + emit live physics particle trails in mid-air!
      if (p.type === 'trash') {
        p.mesh.rotation.x += dt * 11;
        p.mesh.rotation.z += dt * 9;
        if (Math.random() < dt * 26) {
          this.physics.emitSmoke(p.x, p.y, p.z, 1, { color: 0x84cc16, colorEnd: 0x365314, speed: 1.4, life: 0.45, scale: 0.65 });
        }
      } else if (p.type === 'fireball' || p.type === 'bottle') {
        // Tumbling 40oz glass bottle spinning end-over-end!
        p.mesh.rotation.x += dt * 15;
        p.mesh.rotation.z += dt * 9;
      } else if (p.type === 'starbolt') {
        p.mesh.rotation.y += dt * 12;
        p.mesh.rotation.x += dt * 9;
        if (Math.random() < dt * 42) {
          this.physics.emitSparks(p.x, p.y, p.z, 2, { color: 0xa5f3fc, colorEnd: 0x0284c7, speed: 2.8, gravity: -4, life: 0.36, scale: 0.8 });
        }
      } else {
        p.mesh.rotation.y += dt * 10;
      }

      if (t >= 1) {
        if (p.type === 'trash') {
          sound.trashSplat();
          this.spawnRingVFX(p.target.x, p.target.z, 1.8, 0x84cc16, 0.45);
          this.physics.emitSmoke(p.target.x, p.target.y + 1.0, p.target.z, 14, { color: 0x84cc16, colorEnd: 0x262922, speed: 5.5, life: 0.9, scale: 1.05 });
          this.physics.emitSparks(p.target.x, p.target.y + 1.0, p.target.z, 12, { color: 0xa3e635, colorEnd: 0x365314, speed: 7.5, bounce: 0.55 });
          for (let d = 0; d < 3; d++) {
            this.physics.spawnDebris(p.target.x, p.target.y + 1.2, p.target.z, d === 0 ? 0xef4444 : 0x22262a, { shape: d === 0 ? 'can' : 'chunk', speed: 6.5, life: 2.2 });
          }
          this.physics.applyRadialImpulse(p.target.x, p.target.y + 0.8, p.target.z, 4.5, 9, null);
        } else if (p.type === 'fireball' || p.type === 'bottle') {
          // CRISP SHATTERING GLASS BOTTLE IMPACT — glittering green/amber glass shards bouncing on the alley!
          sound.glassShatter();
          this.physics.emitSparks(p.target.x, p.target.y + 1.15, p.target.z, 22, {
            color: 0xd9f99d,
            colorEnd: 0x22c55e,
            speed: 9.5,
            bounce: 0.68,
            life: 0.72,
            scale: 0.8,
          });
          const shardColors = [0x22c55e, 0x86efac, 0xd97706, 0xf8fafc];
          for (let s = 0; s < 6; s++) {
            this.physics.spawnDebris(p.target.x, p.target.y + 1.2, p.target.z, shardColors[s % shardColors.length], {
              shape: 'chunk',
              scale: 0.34 + Math.random() * 0.24,
              speed: 8.5,
              roughness: 0.1,
              metalness: 0.45,
              restitution: 0.58,
              life: 1.8,
            });
          }
        } else if (p.type === 'starbolt') {
          this.physics.spawnFlashLight(p.target.x, p.target.y + 1.8, p.target.z, 0x38bdf8, 18, 16, 0.45);
          this.physics.emitSparks(p.target.x, p.target.y + 1.2, p.target.z, 34, { color: 0xe0f7ff, colorEnd: 0x0284c7, speed: 11.5, bounce: 0.65, scale: 1.15 });
          this.physics.applyRadialImpulse(p.target.x, p.target.y + 0.8, p.target.z, 6, 13, this.units, p.source?.faction);
        }
        if (p.stunDuration > 0 && p.target.kind === 'unit') {
          p.target.stunTimer = Math.max(p.target.stunTimer, p.stunDuration);
          this.spawnRingVFX(p.target.x, p.target.z, 1.9, 0x38bdf8, 0.55);
          this.spawnFloatingText(p.target.x, p.target.y + 2.8, p.target.z, '💫 STUNNED!', '#7ee3ff');
        }
        this.damageEntity(p.target, p.damage, p.source);
        this.group.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  updateSpecials(dt) {
    for (let i = this.activeSpecials.length - 1; i >= 0; i--) {
      const s = this.activeSpecials[i];
      s.age += dt;
      const t = Math.min(1, s.age / s.duration);

      if (s.kind === 'airplaneCrash') {
        const px = THREE.MathUtils.lerp(s.sx, s.tx, t);
        const py = THREE.MathUtils.lerp(s.sy, s.ty + 0.5, t * t * 0.35 + t * 0.65);
        const pz = THREE.MathUtils.lerp(s.sz, s.tz, t);
        s.mesh.position.set(px, py, pz);
        s.mesh.lookAt(s.tx, s.ty + 0.2, s.tz);
        s.mesh.rotateZ(Math.sin(s.age * 16) * 0.18);
        if (s.mesh.userData.prop) s.mesh.userData.prop.rotation.z += dt * 45;
        if (Math.random() < dt * 55) {
          this.physics.emitSmoke(px, py, pz, 2, { color: 0x383430, colorEnd: 0x121212, speed: 2.5, life: 0.9, scale: 1.35 });
          this.physics.emitSparks(px, py, pz, 3, { color: 0xffb703, colorEnd: 0xdc2626, speed: 5.5, life: 0.45, scale: 1.0 });
        }
        if (t >= 1) {
          this.group.remove(s.mesh);
          // Spawn burning airplane fuselage & wing wreckage!
          const debrisCols = [0xe2e8f0, 0x1d4ed8, 0xef4444, 0x334155];
          for (let k = 0; k < 14; k++) {
            this.physics.spawnDebris(
              s.tx + (Math.random() - 0.5) * 2.4,
              s.ty + 1.4,
              s.tz + (Math.random() - 0.5) * 2.4,
              debrisCols[k % debrisCols.length],
              { shape: k % 2 === 0 ? 'box' : 'chunk', scale: 0.55 + Math.random() * 0.45, speed: 14, life: 2.8 }
            );
          }
          this.triggerC4Blast(s.tx, s.tz, s.radius, s.damage, 1.6, s.stun, s.hero, s.bannerText, 0xf97316);
          this.activeSpecials.splice(i, 1);
        }
      } else if (s.kind === 'toiletFlood') {
        // Shaking overflowing toilet + surging water geyser + tidal wash waves!
        const rumble = (1 - t * 0.5) * 0.12;
        s.mesh.position.set(s.tx + (Math.random() - 0.5) * rumble, s.ty, s.tz + (Math.random() - 0.5) * rumble);
        const geyser = s.mesh.userData.geyser;
        if (geyser) {
          const gScale = Math.sin(t * Math.PI) * 1.25 + 0.25;
          geyser.scale.set(1 + Math.sin(s.age * 18) * 0.18, gScale, 1 + Math.cos(s.age * 18) * 0.18);
          geyser.position.y = 1.1 + gScale * 1.9;
        }
        if (Math.random() < dt * 50) {
          this.physics.emitSparks(s.tx, s.ty + 2.8, s.tz, 4, {
            color: 0x7dd3fc,
            colorEnd: 0xe0f2fe,
            speed: 10.5,
            upBias: 7.5,
            bounce: 0.35,
            life: 0.7,
            scale: 1.05,
          });
        }
        s.waveTick += dt;
        if (s.waveTick >= 0.32) {
          s.waveTick = 0;
          this.spawnRingVFX(s.tx, s.tz, s.radius, 0x38bdf8, 0.55);
        }
        // Continuously wash every enemy inside the tidal radius violently outward!
        for (const u of this.units) {
          if (!u.alive || (s.hero && u.faction === s.hero.faction)) continue;
          const dx = u.x - s.tx;
          const dz = u.z - s.tz;
          const d = Math.hypot(dx, dz);
          if (d <= s.radius + 1.2) {
            const ang = d > 0.05 ? Math.atan2(dz, dx) : Math.random() * Math.PI * 2;
            const pushSpd = 17.5 * (1 - t * 0.35);
            u.kbVx = Math.cos(ang) * pushSpd;
            u.kbVz = Math.sin(ang) * pushSpd;
            if ((u.kbHeight || 0) < 0.25) u.kbVy = 4.2;
          }
        }
        if (t >= 1) {
          this.group.remove(s.mesh);
          this.activeSpecials.splice(i, 1);
        }
      } else if (s.kind === 'burritoBomb') {
        if (s.age < s.flightDur) {
          const ft = s.age / s.flightDur;
          const px = THREE.MathUtils.lerp(s.sx, s.tx, ft);
          const pz = THREE.MathUtils.lerp(s.sz, s.tz, ft);
          const py = THREE.MathUtils.lerp(s.sy, s.ty + 0.52, ft) + Math.sin(ft * Math.PI) * 6.2;
          s.mesh.position.set(px, py, pz);
          s.mesh.rotation.x += dt * 11;
          s.mesh.rotation.y += dt * 7;
        } else {
          // Armed on pavement: rapid C4 countdown beeps & swelling glow!
          const armT = (s.age - s.flightDur) / (s.duration - s.flightDur);
          const swell = 1.25 + Math.sin(armT * Math.PI * 10) * 0.16 + armT * 0.32;
          s.mesh.position.set(s.tx, s.ty + 0.5, s.tz);
          s.mesh.rotation.set(0, s.mesh.rotation.y, 0);
          s.mesh.scale.setScalar(swell);
          const nextBeep = Math.floor(armT * 4) + 1;
          if (nextBeep > s.beeps && nextBeep <= 4) {
            s.beeps = nextBeep;
            sound.burritoBeep(nextBeep === 4);
            this.spawnRingVFX(s.tx, s.tz, 2.6, 0xef4444, 0.22);
          }
        }
        if (t >= 1) {
          this.group.remove(s.mesh);
          sound.tacoBellBong();
          const burritoCols = [0xe2e8f0, 0xef4444, 0xfacc15, 0x84cc16];
          for (let k = 0; k < 14; k++) {
            this.physics.spawnDebris(
              s.tx + (Math.random() - 0.5) * 1.8,
              s.ty + 1.1,
              s.tz + (Math.random() - 0.5) * 1.8,
              burritoCols[k % burritoCols.length],
              { shape: k % 3 === 0 ? 'paper' : 'chunk', scale: 0.52 + Math.random() * 0.35, speed: 13.5, life: 2.4 }
            );
          }
          this.triggerC4Blast(s.tx, s.tz, s.radius, s.damage, 1.35, s.stun, s.hero, s.bannerText, 0xf97316);
          this.activeSpecials.splice(i, 1);
        }
      } else if (s.kind === 'hackBolts') {
        s.mat.opacity = (1 - t) * (0.55 + Math.abs(Math.sin(s.age * 42)) * 0.45);
        if (t >= 1) {
          this.group.remove(s.mesh);
          this.activeSpecials.splice(i, 1);
        }
      } else if (s.kind === 'kickflipShockwave') {
        const h = s.hero;
        if (h && h.alive) {
          h.x = THREE.MathUtils.lerp(s.sx, s.tx, t);
          h.z = THREE.MathUtils.lerp(s.sz, s.tz, t);
          h.y = this.terrain.getHeight(h.x, h.z);
          h.kbHeight = Math.sin(t * Math.PI) * 5.2;
          h.mesh.position.set(h.x, h.y + h.kbHeight, h.z);
          if (h.mesh.userData.boardGroup) {
            h.mesh.userData.boardGroup.rotation.z = t * Math.PI * 6; // triple 1080 mid-air kickflip!
            h.mesh.userData.boardGroup.rotation.x = Math.sin(t * Math.PI * 2) * 0.35;
          }
        }
        if (t >= 1) {
          if (h && h.alive) {
            h.kbHeight = 0;
            h.kbVy = 0;
            if (h.mesh.userData.boardGroup) {
              h.mesh.userData.boardGroup.rotation.set(0, 0, 0);
            }
          }
          for (let k = 0; k < 10; k++) {
            this.physics.spawnDebris(
              s.tx + (Math.random() - 0.5) * 2.2,
              s.ty + 0.8,
              s.tz + (Math.random() - 0.5) * 2.2,
              0x475569,
              { shape: 'chunk', scale: 0.48 + Math.random() * 0.3, speed: 11.5, life: 2.0 }
            );
          }
          this.triggerC4Blast(s.tx, s.tz, s.radius, s.damage, 1.25, s.stun, s.hero, s.bannerText, 0xf97316);
          this.activeSpecials.splice(i, 1);
        }
      }
    }
  }

  updateVFX(dt) {
    this.updateSpecials(dt);
    for (let i = this.vfx.length - 1; i >= 0; i--) {
      const v = this.vfx[i];
      v.age += dt;
      const t = v.age / v.duration;
      if (t >= 1) {
        this.group.remove(v.mesh);
        if (!v.sharedGeo && v.mesh.geometry) v.mesh.geometry.dispose();
        if (v.mesh.material) v.mesh.material.dispose();
        this.vfx.splice(i, 1);
        continue;
      }
      if (v.kind === 'ring') {
        const s = 0.5 + t * v.maxRadius * 1.4;
        v.mesh.scale.set(s, s, s);
        v.mesh.material.opacity = (1 - t) * 0.9;
      } else if (v.kind === 'pillar') {
        v.mesh.scale.set(1 + t * 0.6, 1, 1 + t * 0.6);
        v.mesh.material.opacity = (1 - t) * 0.7;
      } else if (v.kind === 'chevron') {
        // Plunge arrow smoothly down toward ground while spinning!
        v.mesh.position.y = v.baseY + (1 - t) * 2.1 + 0.45;
        v.mesh.rotation.y += dt * 7;
        v.mesh.material.opacity = (1 - t) * 0.95;
      } else if (v.kind === 'particle') {
        v.vy -= 18 * dt;
        v.mesh.position.x += v.vx * dt;
        v.mesh.position.y += v.vy * dt;
        v.mesh.position.z += v.vz * dt;
        v.mesh.rotation.x += dt * 9;
        v.mesh.rotation.y += dt * 7;
        const sc = Math.max(0.1, 1 - t * 0.85);
        v.mesh.scale.setScalar(sc);
        v.mesh.material.opacity = (1 - t) * 0.95;
      }
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.age += dt;
      ft.y += dt * 1.8;
      if (ft.age >= ft.duration) {
        ft.el.remove();
        this.floatingTexts.splice(i, 1);
      }
    }
  }

  updateScreenOverlays(camera, altPressed) {
    const container = document.getElementById('world-overlays');
    if (!container) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const v = new THREE.Vector3();

    // Floating combat/cash/XP texts
    for (const ft of this.floatingTexts) {
      v.set(ft.x, ft.y, ft.z).project(camera);
      if (v.z > 1) {
        ft.el.style.display = 'none';
      } else {
        ft.el.style.display = 'block';
        ft.el.style.left = `${(v.x * 0.5 + 0.5) * w}px`;
        ft.el.style.top = `${(-v.y * 0.5 + 0.5) * h}px`;
        ft.el.style.opacity = `${Math.max(0, 1 - ft.age / ft.duration)}`;
      }
    }

    // World-space Health & Mana bars (shown on selected, damaged, or holding Alt!)
    const allEntities = [...this.units, ...this.buildings];
    for (const e of allEntities) {
      const shouldShow =
        e.alive &&
        e.mesh.visible &&
        (altPressed || e.selected || e.hp < e.maxHp || e.type.isHero || (e.kind === 'building' && !e.constructed));

      if (!shouldShow) {
        if (e.hpEl) e.hpEl.style.display = 'none';
        continue;
      }

      if (!e.hpEl) {
        const el = document.createElement('div');
        el.className = 'hp-bar-world';
        el.style.width = e.kind === 'building' ? '64px' : e.type.isHero ? '48px' : '36px';
        el.innerHTML = `<div class="hp-bar-track"><div class="hp-bar-fill"></div></div>${
          e.type.isHero ? '<div class="mp-bar-track"><div class="mp-bar-fill"></div></div>' : ''
        }`;
        container.appendChild(el);
        e.hpEl = el;
      }

      const heightOffset = e.kind === 'building' ? 5.2 : e.type.isHero ? 3.2 : 2.3;
      v.set(e.x, e.y + heightOffset, e.z).project(camera);
      if (v.z > 1 || v.y < -1 || v.y > 1 || v.x < -1 || v.x > 1) {
        e.hpEl.style.display = 'none';
        continue;
      }

      e.hpEl.style.display = 'flex';
      e.hpEl.style.left = `${(v.x * 0.5 + 0.5) * w}px`;
      e.hpEl.style.top = `${(-v.y * 0.5 + 0.5) * h}px`;

      const pct = Math.max(0, Math.min(100, (e.hp / e.maxHp) * 100));
      const fill = e.hpEl.querySelector('.hp-bar-fill');
      fill.style.width = `${pct}%`;
      fill.style.background =
        e.faction === 'PLAYER'
          ? pct > 50 ? '#42eb66' : pct > 25 ? '#ffd44d' : '#ff4d4d'
          : e.faction === 'ENEMY'
          ? '#ff4545'
          : '#ffcf40';

      if (e.type.isHero) {
        const mpFill = e.hpEl.querySelector('.mp-bar-fill');
        if (mpFill) mpFill.style.width = `${Math.max(0, (e.mana / e.maxMana) * 100)}%`;
      }
    }
  }
}
