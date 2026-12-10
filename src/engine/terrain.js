import * as THREE from 'three';
import { MAP_SIZE } from '../data/roster.js?v=16';
import { getTextures } from './textures.js?v=16';

// Stylized 3D California City & Park Terrain + Animated Water + Palm Trees + Streetlamps + Real-Time Fog of War
export class TerrainSystem {
  constructor(scene, mapConfig) {
    this.scene = scene;
    this.mapConfig = mapConfig;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.fogGridSize = 128;
    // 0 = unexplored, 1 = explored shroud, 2 = visible now
    this.fogState = new Uint8Array(this.fogGridSize * this.fogGridSize);
    this.fogRawCanvas = document.createElement('canvas');
    this.fogRawCanvas.width = this.fogGridSize;
    this.fogRawCanvas.height = this.fogGridSize;
    this.fogRawCtx = this.fogRawCanvas.getContext('2d');
    this.fogImageData = this.fogRawCtx.createImageData(this.fogGridSize, this.fogGridSize);

    // Display fog canvas with silky high-resolution Gaussian blur for smooth Warcraft III Fog of War edges
    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = 512;
    this.fogCanvas.height = 512;
    this.fogCtx = this.fogCanvas.getContext('2d');
    this.fogTexture = new THREE.CanvasTexture(this.fogCanvas);
    this.fogTexture.minFilter = THREE.LinearFilter;
    this.fogTexture.magFilter = THREE.LinearFilter;

    this.trees = [];       // harvestable newspaper stacks
    this.obstacles = [];   // solid non-buildable city-block landmark buildings (units pathfind smoothly around!)
    this.burnFlames = [];  // animated flickering flames inside 55-gallon alley burn barrels!
    this.lampHalos = [];   // warm glowing sodium-vapor alley halos
    this.lampMats = [];
    this.animTime = 0;

    this.buildTerrain();
    this.buildWaterAndLandmarks();
    this.buildFogOverlay();
    this.buildTreesAndStreetProps();
    this.buildDirtyAlleyEnvironment();
  }

  dispose() {
    this.scene.remove(this.group);
    this.fogTexture.dispose();
  }

  // Deterministic heightmap tailored to Monrovia, San Francisco, or Pasadena
  getHeight(x, z) {
    const id = this.mapConfig.id;

    // Flatten player & enemy base plateaus for clean building placement
    const dPlayer = Math.hypot(x - this.mapConfig.playerStart.x, z - this.mapConfig.playerStart.z);
    const dEnemy = Math.hypot(x - this.mapConfig.enemyStart.x, z - this.mapConfig.enemyStart.z);
    const flatMask = Math.min(
      1,
      Math.max(0, (dPlayer - 16) / 10),
      Math.max(0, (dEnemy - 16) / 10)
    );

    let h = 0;

    if (id === 'monrovia') {
      // Skid Row, CA: clean flat urban blocks with gentle northern slope (NO random pond circles!)
      const foothill = Math.max(0, (-z - 52) * 0.14);
      const gentle = (Math.sin(x * 0.045) * Math.cos(z * 0.045) + 1) * 0.24;
      h = (foothill + gentle) * flatMask;
    } else if (id === 'san_francisco') {
      // Tenderloin, SF: gentle rolling dry hills strictly >= 0 (NO random blue water circles in the middle!)
      // Water exists ONLY in the far outer bay corners (58, 58) & (-58, -58) beneath the Golden Gate towers!
      const hills =
        ((Math.sin(x * 0.06) * Math.sin(z * 0.06) + 1) * 0.65 +
          (Math.cos((x + z) * 0.04) + 1) * 0.35) *
        flatMask;
      const bayCut = Math.exp(-((x - 62) ** 2 + (z - 62) ** 2) / 280) * -2.6;
      const bayCut2 = Math.exp(-((x + 62) ** 2 + (z + 62) ** 2) / 280) * -2.6;
      h = hills + bayCut + bayCut2;
    } else {
      // El Monte, CA: clean walkable concrete wash & sun-baked lots (dry & 100% walkable, NO blue water pockets!)
      const arroyoDist = Math.abs(x + z) / Math.SQRT2;
      const centerBridge = Math.exp(-(x * x + z * z) / 220);
      const dryWash = Math.exp(-(arroyoDist * arroyoDist) / 56) * -0.42 * (1 - centerBridge);
      const rolls = (Math.sin(x * 0.045) * Math.cos(z * 0.05) + 1) * 0.28 * flatMask;
      h = rolls + dryWash * flatMask;
    }

    return h;
  }

  isRoad(x, z) {
    // Clean, simple straight city cross-streets ONLY (NO diagonal runway strip cutting through your base!)
    const crossHoriz = Math.abs(z) < 4.2 && Math.abs(x) < 68;
    const crossVert = Math.abs(x) < 4.2 && Math.abs(z) < 68;
    return crossHoriz || crossVert;
  }

  isSidewalk(x, z) {
    if (this.isRoad(x, z)) return false;
    const crossHoriz = Math.abs(z) < 5.6 && Math.abs(x) < 69;
    const crossVert = Math.abs(x) < 5.6 && Math.abs(z) < 69;
    return crossHoriz || crossVert;
  }

  buildTerrain() {
    const segs = 148;
    const geo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const { grassColor, dirtColor, roadColor, hillColor } = this.mapConfig;

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = this.getHeight(x, z);
      pos.setY(i, y);

      const n = (Math.sin(x * 0.23) * Math.cos(z * 0.19) + 1) * 0.5;
      const n2 = (Math.sin(x * 0.61 + z * 0.43) + 1) * 0.5;
      let r = grassColor[0] + (n - 0.5) * 0.08 + (n2 - 0.5) * 0.03;
      let g = grassColor[1] + (n - 0.5) * 0.09 + (n2 - 0.5) * 0.04;
      let b = grassColor[2] + (n - 0.5) * 0.05;

      // Packed urban earth & concrete plaza near bases
      const dP = Math.hypot(x - this.mapConfig.playerStart.x, z - this.mapConfig.playerStart.z);
      const dE = Math.hypot(x - this.mapConfig.enemyStart.x, z - this.mapConfig.enemyStart.z);
      const nearBase = Math.min(dP, dE);
      if (nearBase < 17) {
        const t = THREE.MathUtils.smoothstep(17 - nearBase, 0, 7) * 0.62;
        r = THREE.MathUtils.lerp(r, dirtColor[0], t);
        g = THREE.MathUtils.lerp(g, dirtColor[1], t);
        b = THREE.MathUtils.lerp(b, dirtColor[2], t);
      }

      // Clean straight city streets + subtle sidewalks (crisp 3D curbs & road dashes added below — zero jagged vertex stripes!)
      if (this.isRoad(x, z) && y > this.mapConfig.waterLevel + 0.1) {
        r = roadColor[0] + (n2 - 0.5) * 0.018;
        g = roadColor[1] + (n2 - 0.5) * 0.018;
        b = roadColor[2] + (n2 - 0.5) * 0.018;
      } else if (this.isSidewalk(x, z) && y > this.mapConfig.waterLevel + 0.15) {
        r = Math.min(1, grassColor[0] + 0.1);
        g = Math.min(1, grassColor[1] + 0.1);
        b = Math.min(1, grassColor[2] + 0.1);
      } else if (y > 1.65) {
        const t = Math.min(1, (y - 1.65) / 2.3);
        r = THREE.MathUtils.lerp(r, hillColor[0], t);
        g = THREE.MathUtils.lerp(g, hillColor[1], t);
        b = THREE.MathUtils.lerp(b, hillColor[2], t);
      } else if (y < this.mapConfig.waterLevel + 0.4) {
        // Wet shoreline sand/pebbles
        r = 0.42;
        g = 0.39;
        b = 0.31;
      }

      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const tex = getTextures();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: tex.terrainDetail,
      bumpMap: tex.terrainBump,
      bumpScale: 0.06,
      roughness: 0.92,
      metalness: 0.02,
    });

    this.groundMesh = new THREE.Mesh(geo, mat);
    this.groundMesh.receiveShadow = true;
    this.groundMesh.name = 'terrain';
    this.group.add(this.groundMesh);

    // Crisp Painted White Zebra Crosswalks at Central Intersection (polygonOffset eliminates z-fighting)!
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.75,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const cwGeo = new THREE.PlaneGeometry(0.65, 2.2);
    cwGeo.rotateX(-Math.PI / 2);
    const addCrosswalk = (cx, cz, horiz) => {
      for (let k = -2; k <= 2; k++) {
        const sx = horiz ? cx : cx + k * 1.2;
        const sz = horiz ? cz + k * 1.2 : cz;
        const y = this.getHeight(sx, sz);
        if (y < this.mapConfig.waterLevel + 0.15) continue;
        const m = new THREE.Mesh(cwGeo, stripeMat);
        m.position.set(sx, y + 0.06, sz);
        if (horiz) m.rotation.y = Math.PI / 2;
        m.receiveShadow = true;
        this.group.add(m);
      }
    };
    addCrosswalk(6.2, 0, true);
    addCrosswalk(-6.2, 0, true);
    addCrosswalk(0, 6.2, false);
    addCrosswalk(0, -6.2, false);

    // Crisp 3D Raised Concrete Sidewalk Curbs, Painted Yellow Road Dashes & Cast-Iron Manhole Covers!
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0xa39e95,
      map: tex.cobble,
      bumpMap: tex.cobbleBump,
      bumpScale: 0.08,
      roughness: 0.86,
    });
    const yellowDashMat = new THREE.MeshStandardMaterial({
      color: 0xf5b82e,
      roughness: 0.65,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const dashGeoH = new THREE.PlaneGeometry(2.4, 0.22);
    dashGeoH.rotateX(-Math.PI / 2);
    const dashGeoV = new THREE.PlaneGeometry(0.22, 2.4);
    dashGeoV.rotateX(-Math.PI / 2);

    for (let d = -62; d <= 62; d += 5.2) {
      if (Math.abs(d) < 8.5) continue;
      const yh = this.getHeight(d, 0);
      if (yh > this.mapConfig.waterLevel + 0.15) {
        const dh = new THREE.Mesh(dashGeoH, yellowDashMat);
        dh.position.set(d, yh + 0.055, 0);
        dh.receiveShadow = true;
        this.group.add(dh);
      }
      const yv = this.getHeight(0, d);
      if (yv > this.mapConfig.waterLevel + 0.15) {
        const dv = new THREE.Mesh(dashGeoV, yellowDashMat);
        dv.position.set(0, yv + 0.055, d);
        dv.receiveShadow = true;
        this.group.add(dv);
      }
    }

    // Raised curb segments flanking the cross-streets (skipping intersection & base entrances cleanly)
    const curbSegH = new THREE.BoxGeometry(7.6, 0.12, 0.28);
    const curbSegV = new THREE.BoxGeometry(0.28, 0.12, 7.6);
    for (let s = -62; s <= 62; s += 8) {
      if (Math.abs(s) < 9.5) continue;
      for (const offset of [-4.25, 4.25]) {
        const yh = this.getHeight(s, offset);
        if (yh > this.mapConfig.waterLevel + 0.2) {
          const ch = new THREE.Mesh(curbSegH, curbMat);
          ch.position.set(s, yh + 0.05, offset);
          ch.receiveShadow = ch.castShadow = true;
          this.group.add(ch);
        }
        const yv = this.getHeight(offset, s);
        if (yv > this.mapConfig.waterLevel + 0.2) {
          const cv = new THREE.Mesh(curbSegV, curbMat);
          cv.position.set(offset, yv + 0.05, s);
          cv.receiveShadow = cv.castShadow = true;
          this.group.add(cv);
        }
      }
    }

    // Cast-iron street manhole covers at key avenue points
    const manholeMat = new THREE.MeshStandardMaterial({ color: 0x3b4048, metalness: 0.78, roughness: 0.42 });
    const manholeGeo = new THREE.CylinderGeometry(0.68, 0.68, 0.05, 14);
    [[0, 0], [-22, 0], [22, 0], [0, -22], [0, 22]].forEach(([mx, mz]) => {
      const my = this.getHeight(mx, mz);
      if (my > this.mapConfig.waterLevel + 0.2) {
        const mh = new THREE.Mesh(manholeGeo, manholeMat);
        mh.position.set(mx, my + 0.035, mz);
        mh.receiveShadow = true;
        this.group.add(mh);
      }
    });
  }

  buildWaterAndLandmarks() {
    const tex = getTextures();
    const waterGeo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterMat = new THREE.MeshStandardMaterial({
      color: this.mapConfig.waterColor,
      normalMap: tex.waterNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.12,
      metalness: 0.58,
      transparent: true,
      opacity: 0.86,
    });
    this.waterMesh = new THREE.Mesh(waterGeo, this.waterMat);
    this.waterMesh.position.y = this.mapConfig.waterLevel;
    this.waterMesh.receiveShadow = true;
    this.group.add(this.waterMesh);

    // Map-specific iconic visual landmarks
    if (this.mapConfig.hasBayBridge) {
      // San Francisco International Orange Golden Gate towers + suspension cables + glowing red aviation beacons!
      const towerMat = new THREE.MeshStandardMaterial({ color: 0xd03b26, roughness: 0.42, metalness: 0.35 });
      const cableMat = new THREE.MeshStandardMaterial({ color: 0xdf583c, roughness: 0.45, metalness: 0.5 });
      const beaconMat = new THREE.MeshStandardMaterial({
        color: 0xff3b3b,
        emissive: 0xff2222,
        emissiveIntensity: 2.2,
      });
      [
        [58, 58],
        [-58, -58],
      ].forEach(([bx, bz]) => {
        const g = new THREE.Group();
        const p1 = new THREE.Mesh(new THREE.BoxGeometry(1.15, 16, 1.15), towerMat);
        p1.position.set(-2.6, 7, 0);
        const p2 = new THREE.Mesh(new THREE.BoxGeometry(1.15, 16, 1.15), towerMat);
        p2.position.set(2.6, 7, 0);
        const cross1 = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.95, 0.95), towerMat);
        cross1.position.set(0, 13.5, 0);
        const cross2 = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.85, 0.85), towerMat);
        cross2.position.set(0, 9.2, 0);
        const cross3 = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.8, 0.8), towerMat);
        cross3.position.set(0, 5.2, 0);
        const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), beaconMat);
        b1.position.set(-2.6, 15.3, 0);
        const b2 = b1.clone();
        b2.position.x = 2.6;
        // Diagonal steel suspension cables
        [-2.6, 2.6].forEach((cx) => {
          const cab = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 16, 6), cableMat);
          cab.position.set(cx, 7.6, 5.8);
          cab.rotation.x = 0.62;
          g.add(cab);
        });
        g.add(p1, p2, cross1, cross2, cross3, b1, b2);
        g.position.set(bx, this.mapConfig.waterLevel, bz);
        g.rotation.y = Math.PI / 4;
        g.traverse((c) => {
          if (c.isMesh) c.castShadow = true;
        });
        this.group.add(g);
      });
    }

    if (this.mapConfig.hasArroyo) {
      // Pasadena Colorado Street historic arched stone bridge parapets + vintage globe lamps!
      const stoneMat = new THREE.MeshStandardMaterial({
        color: 0xe2d6bf,
        map: tex.cobble,
        bumpMap: tex.cobbleBump,
        bumpScale: 0.15,
        roughness: 0.78,
      });
      const globeMat = new THREE.MeshStandardMaterial({
        color: 0xfff3c4,
        emissive: 0xffca4b,
        emissiveIntensity: 1.4,
      });
      [-5.2, 5.2].forEach((rz) => {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(15, 1.15, 0.7), stoneMat);
        rail.position.set(0, 0.62, rz);
        rail.castShadow = rail.receiveShadow = true;
        this.group.add(rail);
        [-6, 0, 6].forEach((px) => {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.85, 0.95), stoneMat);
          post.position.set(px, 0.95, rz);
          post.castShadow = true;
          const orb = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 10), globeMat);
          orb.position.set(px, 2.15, rz);
          this.group.add(post, orb);
        });
      });
    }

    // Ornate California Streetlamps with glowing warm halos (brighten dramatically at dusk & night!)
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2b313a, metalness: 0.72, roughness: 0.35 });
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xfff3c2,
      emissive: 0xffc84d,
      emissiveIntensity: 1.5,
      roughness: 0.15,
    });
    this.lampMats.push(lampMat);

    const lampSpots = [
      [-14, 5.3], [14, -5.3], [-5.3, 14], [5.3, -14],
      [-32, 5.3], [32, -5.3], [-5.3, 32], [5.3, -32],
      [-24, 29], [24, -29],
    ];
    lampSpots.forEach(([lx, lz]) => {
      const y = this.getHeight(lx, lz);
      if (y < this.mapConfig.waterLevel + 0.2) return;
      const g = new THREE.Group();
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.55, 8), poleMat);
      plinth.position.y = 0.28;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 4.7, 8), poleMat);
      pole.position.y = 2.6;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.09, 0.09), poleMat);
      arm.position.set(0.35, 4.85, 0);
      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.24, 8), poleMat);
      hood.position.set(0.72, 4.88, 0);
      const globe = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), lampMat);
      globe.position.set(0.72, 4.65, 0);
      g.add(plinth, pole, arm, hood, globe);
      g.traverse((c) => {
        if (c.isMesh) c.castShadow = true;
      });

      g.position.set(lx, y, lz);
      this.group.add(g);
    });
  }

  // Gritty Dirty Bum-Filled Alley Environment: Burn Barrels, Graffiti Walls, Trash Piles, Pallets, Tents & Puddles!
  buildDirtyAlleyEnvironment() {
    let seed = this.mapConfig.id.length * 4242 + 99;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const tex = getTextures();
    const rustDrumMat = new THREE.MeshStandardMaterial({
      color: 0x5c3e2e,
      map: tex.corrugated,
      roughness: 0.72,
      metalness: 0.55,
    });
    const flameOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff5a1f,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const graffitiMat = new THREE.MeshStandardMaterial({
      map: tex.graffitiWall,
      bumpMap: tex.cobbleBump,
      bumpScale: 0.14,
      roughness: 0.88,
    });
    const concreteWallMat = new THREE.MeshStandardMaterial({
      color: 0x5e5c58,
      map: tex.cobble,
      roughness: 0.92,
    });
    const trashBagMat = new THREE.MeshStandardMaterial({ color: 0x16191d, roughness: 0.36, metalness: 0.18 });
    const cardboardMat = new THREE.MeshStandardMaterial({ color: 0xa47b4c, roughness: 0.94 });
    const tarpBlueMat = new THREE.MeshStandardMaterial({ color: 0x1e40af, roughness: 0.78 });
    const tarpOliveMat = new THREE.MeshStandardMaterial({ color: 0x4b5320, roughness: 0.85 });
    const palletMat = new THREE.MeshStandardMaterial({ color: 0x7c5832, map: tex.wood, roughness: 0.92 });
    const puddleMat = new THREE.MeshStandardMaterial({
      color: 0x1d262b,
      roughness: 0.08,
      metalness: 0.82,
      transparent: true,
      opacity: 0.72,
    });
    const hydrantMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.42, metalness: 0.45 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.3, metalness: 0.75 });

    // Clean, Stylized Yet Weathered City-Block Buildings & Unmistakable Neighborhood Landmarks!
    const style = this.mapConfig.treeStyle;
    const roofTarMat = new THREE.MeshStandardMaterial({ color: 0x383c42, roughness: 0.94 });
    const parapetMat = new THREE.MeshStandardMaterial({ color: 0x625d56, roughness: 0.88 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x1e2228, metalness: 0.72, roughness: 0.42 });
    const hvacMat = new THREE.MeshStandardMaterial({ color: 0x8a9199, metalness: 0.48, roughness: 0.58 });
    const rustMetalMat = new THREE.MeshStandardMaterial({ color: 0x7c533c, map: tex.corrugated, roughness: 0.76, metalness: 0.45 });
    const woodTankMat = new THREE.MeshStandardMaterial({ color: 0x7a5738, map: tex.wood, roughness: 0.9 });
    const boardMat = new THREE.MeshStandardMaterial({ color: 0xb08250, map: tex.wood, roughness: 0.92 });
    const trimWhiteMat = new THREE.MeshStandardMaterial({ color: 0xdad5cc, roughness: 0.8 });

    // Helper: place a clean-looking yet weathered architectural building with solid nav/collision footprint
    const addCityBuilding = (x, z, rotY, builderFn, colRadius) => {
      const y = this.getHeight(x, z);
      if (y < this.mapConfig.waterLevel + 0.42) return;
      if (this.mapConfig.goldMines.some((m) => Math.hypot(x - m.x, z - m.z) < colRadius + 7.5)) return;
      const g = builderFn();
      g.position.set(x, y, z);
      g.rotation.y = rotY;
      g.traverse((c) => {
        if (c.isMesh) {
          c.castShadow = true;
          c.receiveShadow = true;
        }
      });
      this.group.add(g);
      this.obstacles.push({ x, z, radius: colRadius });
    };

    const makeLandmarkSignMat = (title, subtitle, bg, fg, border = '#ffffff') => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 192;
      const ctx = c.getContext('2d');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.strokeStyle = border;
      ctx.lineWidth = 10;
      ctx.strokeRect(8, 8, c.width - 16, c.height - 16);
      ctx.fillStyle = fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 54px Impact, Arial Black, sans-serif';
      ctx.fillText(title, c.width / 2, subtitle ? 76 : 96, c.width - 36);
      if (subtitle) {
        ctx.font = '700 26px Arial, sans-serif';
        ctx.fillText(subtitle, c.width / 2, 140, c.width - 36);
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshStandardMaterial({
        map: t,
        emissive: 0xffffff,
        emissiveMap: t,
        emissiveIntensity: 0.28,
        roughness: 0.35,
      });
    };

    if (style === 'tenderloin') {
      // === TENDERLOIN, SF: Classic Bay-Window SRO Hotels, Fire Escapes, Corner Bodegas, Muni Rails & Eddy/Turk Sign ===
      const facadeMat = new THREE.MeshStandardMaterial({ map: tex.facadeTenderloin, roughness: 0.85 });
      const sageMat = new THREE.MeshStandardMaterial({ color: 0x5c736b, map: tex.stucco, roughness: 0.86 });
      const brickSroMat = new THREE.MeshStandardMaterial({ color: 0x8a5448, map: tex.brick, bumpMap: tex.brickBump, bumpScale: 0.1, roughness: 0.88 });
      const hotelSignMat = new THREE.MeshStandardMaterial({
        map: tex.signHotelSF,
        emissive: 0xff3b5c,
        emissiveMap: tex.signHotelSF,
        emissiveIntensity: 0.85,
        roughness: 0.3,
      });
      const awningGreenMat = new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.82 });
      const awningBurgundyMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.82 });

      const makeSROHotel = (withNeon = true, isSage = false, signSpec = null) => {
        const g = new THREE.Group();
        const w = 6.4, h = 7.4, d = 5.2;
        const sideMat = isSage ? sageMat : brickSroMat;
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          [sideMat, sideMat, roofTarMat, roofTarMat, facadeMat, sideMat]
        );
        body.position.y = h * 0.5;
        g.add(body);

        // Clean stepped cornice parapet framing the roofline
        const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, 0.42, d + 0.35), trimWhiteMat);
        cornice.position.y = h + 0.12;
        g.add(cornice);

        // Classic San Francisco Protruding Bay Windows on the front face!
        [-1.75, 1.75].forEach((bx) => {
          const bay = new THREE.Mesh(new THREE.BoxGeometry(1.65, 4.3, 0.72), trimWhiteMat);
          bay.position.set(bx, 4.6, d * 0.5 + 0.32);
          const bayGlass = new THREE.Mesh(new THREE.BoxGeometry(1.3, 3.6, 0.78), new THREE.MeshStandardMaterial({ color: 0x243447, roughness: 0.2, metalness: 0.45 }));
          bayGlass.position.set(bx, 4.6, d * 0.5 + 0.34);
          g.add(bay, bayGlass);
        });

        // Neat black wrought-iron SF Fire Escape balconies & diagonal ladder on right side
        [2.7, 5.1].forEach((fy) => {
          const balc = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 2.4), ironMat);
          balc.position.set(w * 0.5 + 0.46, fy, 0);
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.65, 2.4), ironMat);
          rail.position.set(w * 0.5 + 0.9, fy + 0.34, 0);
          g.add(balc, rail);
        });
        const ladder = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.2, 0.45), ironMat);
        ladder.position.set(w * 0.5 + 0.52, 3.9, 0);
        ladder.rotation.x = 0.48;
        g.add(ladder);

        // Faded striped ground-floor entry awning
        const awning = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.25, 1.15), isSage ? awningBurgundyMat : awningGreenMat);
        awning.position.set(-1.1, 2.15, d * 0.5 + 0.52);
        awning.rotation.x = 0.25;
        g.add(awning);

        // Rooftop SF wooden water tank + rusted AC box
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.78, 1.45, 10), woodTankMat);
        tank.position.set(-1.7, h + 1.05, -0.8);
        const tankRoof = new THREE.Mesh(new THREE.ConeGeometry(0.84, 0.55, 10), ironMat);
        tankRoof.position.set(-1.7, h + 2.02, -0.8);
        const hvac = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.72, 1.2), hvacMat);
        hvac.position.set(1.5, h + 0.55, 0.6);
        g.add(tank, tankRoof, hvac);

        // Crisp Vertical Glowing "HOTEL" Neon Marquee Sign on the corner!
        if (withNeon) {
          const sign = new THREE.Mesh(new THREE.BoxGeometry(0.95, 3.3, 0.26), hotelSignMat);
          sign.position.set(-w * 0.5 - 0.52, 4.9, d * 0.5 - 0.2);
          sign.rotation.z = 0.04; // slightly crooked weathered vibe
          const bracket1 = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.1, 0.1), ironMat);
          bracket1.position.set(-w * 0.5 - 0.24, 5.9, d * 0.5 - 0.2);
          const bracket2 = bracket1.clone();
          bracket2.position.y = 3.9;
          g.add(sign, bracket1, bracket2);
        }
        if (signSpec) {
          const roofSign = new THREE.Mesh(
            new THREE.BoxGeometry(5.6, 1.7, 0.3),
            makeLandmarkSignMat(...signSpec)
          );
          roofSign.position.set(0, h + 1.05, d * 0.5 - 0.15);
          g.add(roofSign);
        }
        return g;
      };

      const makeTenderloinBodega = (signSpec = null) => {
        const g = new THREE.Group();
        const w = 5.4, h = 4.5, d = 4.6;
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          [sageMat, sageMat, roofTarMat, roofTarMat, facadeMat, sageMat]
        );
        body.position.y = h * 0.5;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.32, d + 0.25), parapetMat);
        cap.position.y = h + 0.1;
        const awning = new THREE.Mesh(new THREE.BoxGeometry(w - 0.4, 0.22, 1.05), awningBurgundyMat);
        awning.position.set(0, 2.05, d * 0.5 + 0.48);
        awning.rotation.x = 0.24;
        const hvac = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.62, 1.1), hvacMat);
        hvac.position.set(1.1, h + 0.45, -0.4);
        g.add(body, cap, awning, hvac);
        if (signSpec) {
          const roofSign = new THREE.Mesh(
            new THREE.BoxGeometry(5.2, 1.65, 0.28),
            makeLandmarkSignMat(...signSpec)
          );
          roofSign.position.set(0, h + 0.95, d * 0.5 - 0.1);
          g.add(roofSign);
        }
        return g;
      };

      // Iconic Tenderloin / SF & Classic Restaurant Landmarks!
      addCityBuilding(-28, 68, Math.PI, () => makeSROHotel(true, false, ['RED LOBSTER', 'CHEDDAR BAY BISCUITS', '#b91c1c', '#fef08a', '#ffffff']), 3.9);
      addCityBuilding(-70, 22, Math.PI / 2, () => makeSROHotel(true, true, ['SOUPLANTATION', 'SALADS · SOUPS · BAKERY', '#15803d', '#fef9c3', '#facc15']), 3.9);
      addCityBuilding(-24, -14, 0, () => makeSROHotel(true, false, ["TOMMY'S JOYNT", 'SF HOFBRAU · VAN NESS', '#7c2d12', '#fde047', '#f97316']), 3.9);
      addCityBuilding(24, 14, Math.PI, () => makeSROHotel(true, true, ['HOUSE OF PRIME RIB', 'VAN NESS AVE · SF', '#450a0a', '#fde68a', '#f59e0b']), 3.9);
      addCityBuilding(-14, 34, -Math.PI / 2, () => makeTenderloinBodega(['EL FAROLITO', 'MISSION SUPER BURRITOS', '#dc2626', '#fef08a', '#facc15']), 3.4);
      addCityBuilding(14, -34, Math.PI / 2, () => makeTenderloinBodega(['BOUDIN BAKERY', 'SF SOURDOUGH · EST. 1849', '#9a3412', '#fef3c7', '#fbbf24']), 3.4);
      addCityBuilding(28, -68, 0, () => makeSROHotel(true, false, ["DENNY'S", 'OPEN 24 HOURS · GRAND SLAM', '#facc15', '#dc2626', '#dc2626']), 3.9);
      addCityBuilding(70, -22, -Math.PI / 2, () => makeTenderloinBodega(['SIZZLER', 'STEAK · SEAFOOD · SALAD BAR', '#7f1d1d', '#ffffff', '#facc15']), 3.4);

      // Twin Steel Muni / Cable-Car Streetcar Tracks down Eddy St.
      const railMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.85, roughness: 0.25 });
      [-1.1, 1.1].forEach((rz) => {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(132, 0.08, 0.16), railMat);
        rail.position.set(0, 0.06, rz);
        this.group.add(rail);
      });

      // Classic Green SF "EDDY & TURK" Street Sign at the central corner!
      const sfSignMat = new THREE.MeshStandardMaterial({ map: tex.signTenderloinSt, roughness: 0.35 });
      const sfSignPost = new THREE.Group();
      const sPole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 4.4, 8), ironMat);
      sPole.position.y = 2.2;
      const sBlade = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.72, 0.1), sfSignMat);
      sBlade.position.y = 4.15;
      sfSignPost.add(sPole, sBlade);
      const sy = this.getHeight(-6.8, 6.8);
      sfSignPost.position.set(-6.8, sy, 6.8);
      sfSignPost.rotation.y = Math.PI / 4;
      this.group.add(sfSignPost);

    } else if (style === 'skid_row') {
      // === SKID ROW / DOWNTOWN LA: 8 Iconic Los Angeles Landmarks + I-10 Freeway ===
      const concSideMat = new THREE.MeshStandardMaterial({ color: 0x8e887d, map: tex.stucco, roughness: 0.9 });
      const loftBrickMat = new THREE.MeshStandardMaterial({ color: 0x7e4d3f, map: tex.brick, bumpMap: tex.brickBump, bumpScale: 0.1, roughness: 0.88 });
      const windowGlowMat = new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xfde68a, emissiveIntensity: 0.45, roughness: 0.25 });

      const makeLASignMat = makeLandmarkSignMat;

      // 1. KING TACO #2 — Iconic LA yellow & red taqueria
      const makeKingTaco = () => {
        const g = new THREE.Group();
        const w = 6.8, h = 4.0, d = 5.0;
        const yellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, map: tex.stucco, roughness: 0.78 });
        const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.6 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), yellowMat);
        body.position.y = h * 0.5;
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 0.72, d + 0.14), redMat);
        stripe.position.y = h - 0.35;
        const awning = new THREE.Mesh(new THREE.BoxGeometry(w - 0.4, 0.16, 1.3), redMat);
        awning.position.set(0, 2.45, d * 0.5 + 0.58);
        awning.rotation.x = 0.22;
        const win = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.35, 0.12), windowGlowMat);
        win.position.set(0, 1.55, d * 0.5 + 0.04);
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(5.2, 1.85, 0.32),
          makeLASignMat('KING TACO', 'LOS ANGELES · EST. 1974', '#dc2626', '#fde047', '#fef08a')
        );
        sign.position.set(0, h + 1.05, 0.4);
        g.add(body, stripe, awning, win, sign);
        return g;
      };

      // 2. RANDY'S DONUTS — Classic LA stand with GIANT 3D glazed rooftop donut!
      const makeRandysDonuts = () => {
        const g = new THREE.Group();
        const w = 5.8, h = 3.8, d = 4.8;
        const creamMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, map: tex.stucco, roughness: 0.8 });
        const redMat = new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.55 });
        const donutMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.45 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), creamMat);
        body.position.y = h * 0.5;
        const roofTrim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, 0.45, d + 0.35), redMat);
        roofTrim.position.y = h + 0.12;
        const win = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.4, 0.12), windowGlowMat);
        win.position.set(0, 1.6, d * 0.5 + 0.04);
        const donut = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.62, 14, 24), donutMat);
        donut.position.set(0, h + 2.35, 0);
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(4.8, 1.45, 0.25),
          makeLASignMat("RANDY'S DONUTS", 'OPEN 24 HOURS', '#ffffff', '#dc2626', '#dc2626')
        );
        sign.position.set(0, h + 0.72, d * 0.5 + 0.14);
        g.add(body, roofTrim, win, donut, sign);
        return g;
      };

      // 3. PHILIPPE THE ORIGINAL — Historic DTLA brick French Dip landmark
      const makePhilippe = () => {
        const g = new THREE.Group();
        const w = 7.0, h = 4.6, d = 5.2;
        const greenMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.68 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), loftBrickMat);
        body.position.y = h * 0.5;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.26, 0.36, d + 0.26), parapetMat);
        cap.position.y = h + 0.14;
        const awning = new THREE.Mesh(new THREE.BoxGeometry(w - 0.5, 0.22, 1.4), greenMat);
        awning.position.set(0, 2.55, d * 0.5 + 0.65);
        awning.rotation.x = 0.2;
        const win = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.4, 0.12), windowGlowMat);
        win.position.set(0, 1.5, d * 0.5 + 0.04);
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(5.6, 1.7, 0.3),
          makeLASignMat('PHILIPPE', 'THE ORIGINAL · FRENCH DIP 1908', '#14532d', '#fef9c3', '#facc15')
        );
        sign.position.set(0, h + 0.95, 0.2);
        g.add(body, cap, awning, win, sign);
        return g;
      };

      // 4. HOTEL CECIL — Infamous DTLA Main St. brick tower with vertical neon blade sign
      const makeHotelCecil = () => {
        const g = new THREE.Group();
        const w = 5.8, h = 7.2, d = 5.0;
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), loftBrickMat);
        body.position.y = h * 0.5;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.38, d + 0.3), parapetMat);
        cap.position.y = h + 0.15;
        for (let row = 0; row < 3; row++) {
          for (let col = -1; col <= 1; col++) {
            const win = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.0, 0.1), windowGlowMat);
            win.position.set(col * 1.6, 2.2 + row * 1.65, d * 0.5 + 0.04);
            g.add(win);
          }
        }
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.74, 1.35, 10), woodTankMat);
        tank.position.set(1.2, h + 0.9, -0.6);
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(5.0, 1.65, 0.32),
          makeLASignMat('HOTEL CECIL', 'MAIN ST · DOWNTOWN LA', '#111827', '#f87171', '#fca5a5')
        );
        sign.position.set(0, h + 1.0, d * 0.5 - 0.15);
        g.add(body, cap, tank, sign);
        return g;
      };

      // 5. SOUPLANTATION — Legendary SoCal Soup, Salad & Muffin Buffet (R.I.P.)
      const makeSouplantation = () => {
        const g = new THREE.Group();
        const w = 6.8, h = 4.4, d = 5.0;
        const stuccoCream = new THREE.MeshStandardMaterial({ color: 0xf7f3e3, map: tex.stucco, roughness: 0.8 });
        const soupGreen = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.65 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), stuccoCream);
        body.position.y = h * 0.5;
        const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.58, d + 0.25), soupGreen);
        trim.position.y = h + 0.14;
        const awning = new THREE.Mesh(new THREE.BoxGeometry(w - 0.4, 0.18, 1.35), soupGreen);
        awning.position.set(0, 2.5, d * 0.5 + 0.6);
        awning.rotation.x = 0.2;
        const win = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.5, 0.12), windowGlowMat);
        win.position.set(0, 1.5, d * 0.5 + 0.04);
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(5.8, 1.75, 0.3),
          makeLASignMat('SOUPLANTATION', 'FRESH SALADS · SOUPS · BAKERY', '#15803d', '#fef9c3', '#facc15')
        );
        sign.position.set(0, h + 1.0, 0.25);
        g.add(body, trim, awning, win, sign);
        return g;
      };

      // 6. PINK'S HOT DOGS — Classic bright pink & white LA hot dog stand
      const makePinksHotDogs = () => {
        const g = new THREE.Group();
        const w = 6.2, h = 3.8, d = 4.6;
        const pinkMat = new THREE.MeshStandardMaterial({ color: 0xf472b6, map: tex.stucco, roughness: 0.75 });
        const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), whiteMat);
        body.position.y = h * 0.5;
        const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, 0.85, d + 0.18), pinkMat);
        trim.position.y = h - 0.35;
        const awning = new THREE.Mesh(new THREE.BoxGeometry(w - 0.4, 0.16, 1.35), pinkMat);
        awning.position.set(0, 2.35, d * 0.5 + 0.62);
        awning.rotation.x = 0.22;
        const win = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.25, 0.12), windowGlowMat);
        win.position.set(0, 1.45, d * 0.5 + 0.04);
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(5.2, 1.75, 0.3),
          makeLASignMat("PINK'S HOT DOGS", 'HOLLYWOOD LEGEND · EST. 1939', '#ec4899', '#ffffff', '#fde047')
        );
        sign.position.set(0, h + 1.0, 0.25);
        g.add(body, trim, awning, win, sign);
        return g;
      };

      // 7. GRAND CENTRAL MARKET — Historic Broadway food hall arcade
      const makeGrandCentralMarket = () => {
        const g = new THREE.Group();
        const w = 7.4, h = 5.0, d = 5.4;
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), loftBrickMat);
        body.position.y = h * 0.5;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.4, d + 0.25), parapetMat);
        cap.position.y = h + 0.16;
        const arcade = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.3, 0.14), windowGlowMat);
        arcade.position.set(0, 1.65, d * 0.5 + 0.04);
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(6.4, 1.8, 0.32),
          makeLASignMat('GRAND CENTRAL', 'MARKET · BROADWAY LA', '#18181b', '#facc15', '#ef4444')
        );
        sign.position.set(0, h + 1.0, 0.3);
        g.add(body, cap, arcade, sign);
        return g;
      };

      // 8. IN-N-OUT BURGER — White & red LA diner with iconic yellow arrow sign
      const makeInNOut = () => {
        const g = new THREE.Group();
        const w = 6.8, h = 3.9, d = 5.0;
        const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, map: tex.stucco, roughness: 0.72 });
        const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.55 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), whiteMat);
        body.position.y = h * 0.5;
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.65, d + 0.4), redMat);
        roof.position.y = h + 0.15;
        const win = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.4, 0.12), windowGlowMat);
        win.position.set(0, 1.5, d * 0.5 + 0.04);
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(5.4, 1.75, 0.32),
          makeLASignMat('IN-N-OUT BURGER', 'DOUBLE-DOUBLE ANIMAL STYLE', '#ffffff', '#dc2626', '#facc15')
        );
        sign.position.set(0, h + 1.15, 0.3);
        g.add(body, roof, win, sign);
        return g;
      };

      // 8 Iconic Los Angeles Landmarks around the Skid Row / Downtown LA map!
      addCityBuilding(-28, 68, Math.PI, () => makeKingTaco(), 4.2);
      addCityBuilding(-70, 22, Math.PI / 2, () => makeRandysDonuts(), 3.6);
      addCityBuilding(-24, -14, 0, () => makeGrandCentralMarket(), 4.2);
      addCityBuilding(24, 14, Math.PI, () => makePhilippe(), 4.2);
      addCityBuilding(-14, 34, -Math.PI / 2, () => makePinksHotDogs(), 3.6);
      addCityBuilding(14, -34, Math.PI / 2, () => makeSouplantation(), 3.6);
      addCityBuilding(28, -68, 0, () => makeInNOut(), 4.2);
      addCityBuilding(70, -22, -Math.PI / 2, () => makeHotelCecil(), 3.6);

      // Iconic Downtown LA Concrete I-10 Freeway Overpass Deck + Classic Caltrans Green Overhead Exit Sign!
      const fwyMat = new THREE.MeshStandardMaterial({ color: 0x73706a, roughness: 0.9 });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(118, 1.4, 5.5), fwyMat);
      deck.position.set(0, 8.2, -74);
      deck.castShadow = true;
      this.group.add(deck);
      for (let px = -48; px <= 48; px += 16) {
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.05, 8.2, 8), fwyMat);
        pillar.position.set(px, 4.1, -74);
        pillar.castShadow = true;
        this.group.add(pillar);
      }
      const fwySignMat = new THREE.MeshStandardMaterial({ map: tex.signFreewayLA, roughness: 0.35 });
      const fwySign = new THREE.Mesh(new THREE.BoxGeometry(16, 4.2, 0.35), fwySignMat);
      fwySign.position.set(0, 10.6, -71.2);
      this.group.add(fwySign);

    } else if (style === 'el_monte') {
      // === EL MONTE, CA: Valley Blvd Stucco Strip-Malls, Run-Down 2-Story VALLEY MOTEL, Parking Stalls & Wash ===
      const emFacadeMat = new THREE.MeshStandardMaterial({ map: tex.facadeElMonte, roughness: 0.86 });
      const emStuccoMat = new THREE.MeshStandardMaterial({ color: 0xd1b184, map: tex.stucco, roughness: 0.88 });
      const tileRoofMat = new THREE.MeshStandardMaterial({ color: 0xa84b2e, map: tex.shingles, roughness: 0.82 });
      const tealTrimMat = new THREE.MeshStandardMaterial({ color: 0x1e6f78, roughness: 0.7 });
      const motelSignMat = new THREE.MeshStandardMaterial({
        map: tex.signValleyMotel,
        emissive: 0xf59e0b,
        emissiveMap: tex.signValleyMotel,
        emissiveIntensity: 0.55,
        roughness: 0.3,
      });
      const plazaSignMat = new THREE.MeshStandardMaterial({ map: tex.signElMontePlaza, roughness: 0.4 });

      const makeValleyMotel = (withPylon = true, signSpec = null) => {
        const g = new THREE.Group();
        const w = 7.8, h = 5.0, d = 4.6;
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          [emStuccoMat, emStuccoMat, roofTarMat, roofTarMat, emFacadeMat, emStuccoMat]
        );
        body.position.y = h * 0.5;
        // Slanted mission-tile roof fascia trim
        const fascia = new THREE.Mesh(new THREE.BoxGeometry(w + 0.55, 0.65, d + 0.55), tileRoofMat);
        fascia.position.y = h + 0.22;
        // Classic California exterior 2nd-floor motel walkway balcony & black railing
        const walkway = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.16, 1.05), parapetMat);
        walkway.position.set(0, 2.55, d * 0.5 + 0.52);
        const railTop = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.09, 0.09), ironMat);
        railTop.position.set(0, 3.32, d * 0.5 + 1.0);
        [-3.2, -1.1, 1.1, 3.2].forEach((rx) => {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.78, 0.09), ironMat);
          post.position.set(rx, 2.95, d * 0.5 + 1.0);
          g.add(post);
        });
        // Rusted rooftop swamp coolers
        [-2.0, 2.0].forEach((sx) => {
          const cooler = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.75, 1.15), hvacMat);
          cooler.position.set(sx, h + 0.78, 0);
          g.add(cooler);
        });
        g.add(body, fascia, walkway, railTop);

        if (withPylon) {
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 6.2, 8), ironMat);
          pole.position.set(w * 0.5 + 1.1, 3.1, d * 0.5 + 0.6);
          const signBox = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.7, 0.42), motelSignMat);
          signBox.position.set(w * 0.5 + 1.1, 6.1, d * 0.5 + 0.6);
          g.add(pole, signBox);
        }
        if (signSpec) {
          const roofSign = new THREE.Mesh(
            new THREE.BoxGeometry(6.0, 1.75, 0.3),
            makeLandmarkSignMat(...signSpec)
          );
          roofSign.position.set(0, h + 1.25, d * 0.5 - 0.1);
          g.add(roofSign);
        }
        return g;
      };

      const makeStripMallPlaza = (signSpec = null) => {
        const g = new THREE.Group();
        const w = 7.2, h = 3.5, d = 4.6;
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          [emStuccoMat, emStuccoMat, roofTarMat, roofTarMat, emFacadeMat, emStuccoMat]
        );
        body.position.y = h * 0.5;
        // Slanted terracotta mansard overhang
        const mansard = new THREE.Mesh(new THREE.BoxGeometry(w + 0.45, 0.9, d + 0.45), tileRoofMat);
        mansard.position.y = h + 0.35;
        // Landmark fascia sign
        const signMat = signSpec ? makeLandmarkSignMat(...signSpec) : plazaSignMat;
        const sign = new THREE.Mesh(new THREE.BoxGeometry(w - 0.4, 1.45, 0.28), signMat);
        sign.position.set(0, h + 0.68, d * 0.5 + 0.26);
        // Teal trim stripe & rooftop AC unit
        const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.22, d + 0.1), tealTrimMat);
        trim.position.y = 0.22;
        const ac = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.65, 1.1), hvacMat);
        ac.position.set(0, h + 1.05, -0.4);
        g.add(body, mansard, sign, trim, ac);
        return g;
      };

      // Iconic El Monte / SGV & SoCal Restaurant Landmarks!
      addCityBuilding(-28, 68, Math.PI, () => makeValleyMotel(true, ['RED LOBSTER', 'CHEDDAR BAY BISCUITS', '#b91c1c', '#fef08a', '#ffffff']), 4.3);
      addCityBuilding(-70, 22, Math.PI / 2, () => makeStripMallPlaza(['SOUPLANTATION', 'SALADS · SOUPS · BAKERY', '#15803d', '#fef9c3', '#facc15']), 4.1);
      addCityBuilding(-24, -14, 0, () => makeStripMallPlaza(['KING TACO', 'VALLEY BLVD · EL MONTE', '#dc2626', '#fde047', '#fef08a']), 4.1);
      addCityBuilding(24, 14, Math.PI, () => makeValleyMotel(true, ['SIZZLER', 'STEAK · SEAFOOD · SALAD BAR', '#7f1d1d', '#ffffff', '#facc15']), 4.3);
      addCityBuilding(-14, 34, -Math.PI / 2, () => makeStripMallPlaza(['THE HAT', 'WORLD FAMOUS PASTRAMI', '#991b1b', '#fef08a', '#facc15']), 4.1);
      addCityBuilding(14, -34, Math.PI / 2, () => makeStripMallPlaza(['EL POLLO LOCO', 'FIRE-GRILLED CHICKEN', '#eab308', '#b91c1c', '#b91c1c']), 4.1);
      addCityBuilding(28, -68, 0, () => makeValleyMotel(true, ["DENNY'S", 'OPEN 24 HOURS · GRAND SLAM', '#facc15', '#dc2626', '#dc2626']), 4.3);
      addCityBuilding(70, -22, -Math.PI / 2, () => makeStripMallPlaza(['JACK IN THE BOX', '2 TACOS FOR 99¢ · OPEN 24H', '#dc2626', '#ffffff', '#fde047']), 4.1);

      // Clean Faded Valley Blvd Parking-Lot Stall Stripes
      const stripeMat = new THREE.MeshStandardMaterial({ color: 0xe7dfd0, roughness: 0.85 });
      const stallGeo = new THREE.PlaneGeometry(0.24, 3.4);
      stallGeo.rotateX(-Math.PI / 2);
      for (let px = -34; px <= -14; px += 4.5) {
        const y1 = this.getHeight(px, 28);
        const s1 = new THREE.Mesh(stallGeo, stripeMat);
        s1.position.set(px, y1 + 0.05, 28);
        this.group.add(s1);
        const y2 = this.getHeight(-px, -28);
        const s2 = new THREE.Mesh(stallGeo, stripeMat);
        s2.position.set(-px, y2 + 0.05, -28);
        this.group.add(s2);
      }
    }

    // Crisp Fire Hydrants neatly aligned along main street corners
    const hydrantSpots = [[-9.5, 5.2], [9.5, -5.2], [-5.2, 22], [5.2, -22]];
    hydrantSpots.forEach(([hx, hz]) => {
      const y = this.getHeight(hx, hz);
      if (y < this.mapConfig.waterLevel + 0.25) return;
      const g = new THREE.Group();
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.72, 8), hydrantMat);
      cyl.position.y = 0.36;
      const top = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 6), capMat);
      top.position.y = 0.74;
      const side = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.48, 6), capMat);
      side.rotation.z = Math.PI / 2;
      side.position.y = 0.48;
      g.add(cyl, top, side);
      g.traverse((c) => { if (c.isMesh) c.castShadow = true; });
      g.position.set(hx, y, hz);
      this.group.add(g);
    });
  }

  // Subtle floating California golden-hour dust motes / night fireflies across the map!
  buildAmbientMotes() {
    const count = 160;
    const positions = new Float32Array(count * 3);
    this.moteSeeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const x = (Math.random() - 0.5) * (MAP_SIZE - 16);
      const z = (Math.random() - 0.5) * (MAP_SIZE - 16);
      const y = Math.max(this.mapConfig.waterLevel, this.getHeight(x, z)) + 1.2 + Math.random() * 6.5;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      this.moteSeeds[i] = Math.random() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.moteMat = new THREE.PointsMaterial({
      color: 0xffe699,
      map: getTextures().glowSprite,
      size: 0.95,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.motePoints = new THREE.Points(geo, this.moteMat);
    this.group.add(this.motePoints);
  }

  update(dt, dayTime = 0.28) {
    this.animTime += dt;
    const t = this.animTime;

    // 1. Animate shimmering water ripples
    if (this.waterMat?.normalMap) {
      this.waterMat.normalMap.offset.x = (t * 0.032) % 1;
      this.waterMat.normalMap.offset.y = (t * 0.021) % 1;
    }

    // 2. Flickering Burn Barrel Flames across the dirty alley!
    for (let i = 0; i < this.burnFlames.length; i++) {
      const bf = this.burnFlames[i];
      const f1 = 0.85 + Math.sin(t * 14 + bf.phase) * 0.2 + Math.cos(t * 23 + bf.phase) * 0.1;
      const f2 = 0.82 + Math.cos(t * 18 + bf.phase * 1.4) * 0.2;
      bf.flame1.scale.set(0.95, f1, 0.95);
      bf.flame1.rotation.y = t * 3.5 + bf.phase;
      bf.flame2.scale.set(0.95, f2 * 1.05, 0.95);
    }

    // 3. Streetlamps glow brighter at dusk and night!
    const nightFactor = THREE.MathUtils.clamp(0.5 - Math.sin(dayTime * Math.PI * 2) * 0.75, 0, 1);
    for (const m of this.lampMats) {
      m.emissiveIntensity = 1.0 + nightFactor * 2.2;
    }

    // 4. Gently drift floating dust motes / night fireflies
    if (this.motePoints) {
      const pos = this.motePoints.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const s = this.moteSeeds[i];
        pos.setY(i, pos.getY(i) + Math.sin(t * 1.1 + s) * dt * 0.28);
        pos.setX(i, pos.getX(i) + Math.cos(t * 0.55 + s) * dt * 0.35);
      }
      pos.needsUpdate = true;
      this.moteMat.opacity = 0.28 + nightFactor * 0.55;
      this.moteMat.color.setHex(nightFactor > 0.45 ? 0xb8ff7a : 0xffe49c);
    }
  }

  buildFogOverlay() {
    const segs = 96;
    const geo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, segs, segs);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, Math.max(this.mapConfig.waterLevel, this.getHeight(x, z)) + 0.28);
    }
    const mat = new THREE.MeshBasicMaterial({
      map: this.fogTexture,
      transparent: true,
      depthWrite: false,
    });
    this.fogMesh = new THREE.Mesh(geo, mat);
    this.fogMesh.renderOrder = 5;
    this.group.add(this.fogMesh);
  }

  buildTreesAndStreetProps() {
    const tex = getTextures();
    const paperTopMat = new THREE.MeshStandardMaterial({
      map: tex.newspaper,
      roughness: 0.84,
    });
    const paperEdgeMat = new THREE.MeshStandardMaterial({ color: 0xd8d0bc, roughness: 0.9 });
    const paperMats = [
      paperEdgeMat,
      paperEdgeMat,
      paperTopMat,
      paperEdgeMat,
      paperEdgeMat,
      paperEdgeMat,
    ];
    const boxBlueMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.38, metalness: 0.48 });
    const boxRedMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.38, metalness: 0.48 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0xe2eef8, roughness: 0.14, metalness: 0.35 });

    let seed = this.mapConfig.id.length * 1337 + 42;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Organic, Randomized Newspaper Clumps in the same base corners & alley pockets (looks like real street piles!)
    const paperClumps = [
      // Player SW Base natural newspaper clump (cleanly inside your Skid Row fence compound!)
      { cx: -63.5, cz: 64.5, rx: 5.8, rz: 5.0, count: 15 },
      // Enemy NE Base mirror clump
      { cx: 63.5, cz: -64.5, rx: 5.8, rz: 5.0, count: 15 },
      // Mid-map alley expansion clumps
      { cx: -63.0, cz: 10.0, rx: 3.8, rz: 4.5, count: 9 },
      { cx: 63.0, cz: -10.0, rx: 3.8, rz: 4.5, count: 9 },
      { cx: -8.0, cz: -63.5, rx: 4.5, rz: 3.6, count: 9 },
      { cx: 8.0, cz: 63.5, rx: 4.5, rz: 3.6, count: 9 },
    ];

    let stackId = 1;
    const placed = [];
    for (const clump of paperClumps) {
      let spawned = 0;
      let tries = 0;
      while (spawned < clump.count && tries < clump.count * 20) {
        tries++;
        // Clustered gaussian-like radial spread so it forms one natural dense mound/clump!
        const ang = rand() * Math.PI * 2;
        const dist = Math.sqrt(rand()) * (0.35 + rand() * 0.65);
        const x = clump.cx + Math.cos(ang) * clump.rx * dist;
        const z = clump.cz + Math.sin(ang) * clump.rz * dist;

        if (Math.abs(x) > MAP_SIZE * 0.44 || Math.abs(z) > MAP_SIZE * 0.44) continue;
        if (this.isRoad(x, z)) continue;
        const y = this.getHeight(x, z);
        if (y < this.mapConfig.waterLevel + 0.35) continue;
        if (this.mapConfig.goldMines.some((m) => Math.hypot(x - m.x, z - m.z) < 6.8)) continue;
        if (Math.hypot(x - this.mapConfig.playerStart.x, z - this.mapConfig.playerStart.z) < 9.5) continue;
        if (Math.hypot(x - this.mapConfig.enemyStart.x, z - this.mapConfig.enemyStart.z) < 9.5) continue;
        if (placed.some((p) => Math.hypot(x - p.x, z - p.z) < 1.95)) continue;

        placed.push({ x, z });
        spawned++;

        const g = new THREE.Group();
        const scale = 0.82 + rand() * 0.32;
        const hasNewsbox = spawned === 1 || (spawned === 6 && rand() > 0.35);

        // Messy uneven base bundle
        const b1 = new THREE.Mesh(
          new THREE.BoxGeometry(1.45 + rand() * 0.35, 0.52 + rand() * 0.25, 1.15 + rand() * 0.3),
          paperMats
        );
        b1.position.y = 0.3;
        b1.rotation.set((rand() - 0.5) * 0.08, rand() * Math.PI * 2, (rand() - 0.5) * 0.08);
        b1.castShadow = b1.receiveShadow = true;
        g.add(b1);

        // Crooked middle bundle
        const b2 = new THREE.Mesh(
          new THREE.BoxGeometry(1.22 + rand() * 0.28, 0.48 + rand() * 0.24, 1.0 + rand() * 0.24),
          paperMats
        );
        b2.position.set((rand() - 0.5) * 0.38, 0.82, (rand() - 0.5) * 0.38);
        b2.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
        b2.castShadow = b2.receiveShadow = true;
        g.add(b2);

        // Optional tilted top stack
        if (rand() > 0.25) {
          const b3 = new THREE.Mesh(
            new THREE.BoxGeometry(0.95 + rand() * 0.26, 0.38 + rand() * 0.22, 0.82 + rand() * 0.22),
            paperMats
          );
          b3.position.set((rand() - 0.5) * 0.42, 1.28, (rand() - 0.5) * 0.42);
          b3.rotation.set((rand() - 0.5) * 0.22, rand() * Math.PI * 2, (rand() - 0.5) * 0.22);
          b3.castShadow = true;
          g.add(b3);
        }

        // 2-3 scattered loose flat newspaper sheets fanned around the pile base
        const sheetCount = 2 + Math.floor(rand() * 2);
        for (let s = 0; s < sheetCount; s++) {
          const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.04, 0.48), paperMats);
          const sa = rand() * Math.PI * 2;
          const sd = 0.78 + rand() * 0.55;
          sheet.position.set(Math.cos(sa) * sd, 0.04 + s * 0.015, Math.sin(sa) * sd);
          sheet.rotation.y = rand() * Math.PI * 2;
          sheet.receiveShadow = true;
          g.add(sheet);
        }

        // Occasional slightly crooked street newspaper dispenser box tucked next to the clump
        if (hasNewsbox) {
          const boxMat = rand() > 0.5 ? boxBlueMat : boxRedMat;
          const boxGrp = new THREE.Group();
          const stand = new THREE.Mesh(new THREE.BoxGeometry(0.88, 1.78, 0.76), boxMat);
          stand.position.y = 0.89;
          stand.castShadow = true;
          const windowPane = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.68, 0.08), glassMat);
          windowPane.position.set(0, 1.18, 0.39);
          boxGrp.add(stand, windowPane);
          boxGrp.position.set(0.92, 0, (rand() - 0.5) * 0.5);
          boxGrp.rotation.set((rand() - 0.5) * 0.06, (rand() - 0.5) * 0.7, (rand() - 0.5) * 0.08);
          g.add(boxGrp);
        }

        const shadowGeo = new THREE.PlaneGeometry(3.0, 3.0);
        shadowGeo.rotateX(-Math.PI / 2);
        const shadowMesh = new THREE.Mesh(
          shadowGeo,
          new THREE.MeshBasicMaterial({ map: tex.shadowBlob, transparent: true, depthWrite: false })
        );
        shadowMesh.position.y = 0.04;
        g.add(shadowMesh);

        g.scale.setScalar(scale);
        g.position.set(x, y, z);
        this.group.add(g);

        const stackCapacity = hasNewsbox ? 550 : 400;
        this.trees.push({
          id: `paper_${stackId++}`,
          x,
          z,
          y,
          lumber: stackCapacity,
          maxLumber: stackCapacity,
          mesh: g,
          baseScale: scale,
          alive: true,
        });
      }
    }
  }

  worldToFog(x, z) {
    const u = (x + MAP_SIZE * 0.5) / MAP_SIZE;
    const v = (z + MAP_SIZE * 0.5) / MAP_SIZE;
    const gx = Math.floor(u * this.fogGridSize);
    const gz = Math.floor(v * this.fogGridSize);
    return [
      Math.max(0, Math.min(this.fogGridSize - 1, gx)),
      Math.max(0, Math.min(this.fogGridSize - 1, gz)),
    ];
  }

  isVisible(x, z) {
    const [gx, gz] = this.worldToFog(x, z);
    return this.fogState[gz * this.fogGridSize + gx] === 2;
  }

  isExplored(x, z) {
    const [gx, gz] = this.worldToFog(x, z);
    return this.fogState[gz * this.fogGridSize + gx] >= 1;
  }

  updateFogOfWar(visionSources) {
    const N = this.fogGridSize;
    const state = this.fogState;

    for (let i = 0; i < state.length; i++) {
      if (state[i] === 2) state[i] = 1;
    }

    const scale = N / MAP_SIZE;
    for (const src of visionSources) {
      const [cx, cz] = this.worldToFog(src.x, src.z);
      const r = Math.ceil(src.range * scale);
      const r2 = r * r;
      const minX = Math.max(0, cx - r);
      const maxX = Math.min(N - 1, cx + r);
      const minZ = Math.max(0, cz - r);
      const maxZ = Math.min(N - 1, cz + r);
      for (let gz = minZ; gz <= maxZ; gz++) {
        const dz = gz - cz;
        const row = gz * N;
        for (let gx = minX; gx <= maxX; gx++) {
          const dx = gx - cx;
          if (dx * dx + dz * dz <= r2) {
            state[row + gx] = 2;
          }
        }
      }
    }

    const data = this.fogImageData.data;
    for (let i = 0; i < state.length; i++) {
      const s = state[i];
      const idx = i * 4;
      data[idx] = 8;
      data[idx + 1] = 12;
      data[idx + 2] = 22;
      data[idx + 3] = s === 2 ? 0 : s === 1 ? 124 : 236;
    }
    this.fogRawCtx.putImageData(this.fogImageData, 0, 0);
    this.fogCtx.clearRect(0, 0, 512, 512);
    this.fogCtx.filter = 'blur(6.5px)';
    this.fogCtx.drawImage(this.fogRawCanvas, 0, 0, 512, 512);
    this.fogCtx.filter = 'none';
    this.fogTexture.needsUpdate = true;
  }
}
