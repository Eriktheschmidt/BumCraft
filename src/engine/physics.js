import * as THREE from 'three';

// BumCraft 3D Rigid-Body Physics & Instanced Physics-Particle Engine
// Features:
//  - Gravity, 3D linear & angular velocity, aerodynamic drag, ground/slope normal bouncing, rolling friction
//  - Building & wall cylinder/box collision deflection
//  - Radial explosion shockwaves (blasts props, debris, particles, and knocks back enemy units!)
//  - Interactive street props (soda cans, traffic cones, barrels, crates) that scatter when units walk/charge into them
//  - Physics ragdoll death launches & tumbling building rubble
//  - High-performance InstancedMesh physics particles (bouncing sparks, rising smoke, swirling heal motes, fire embers)

const GRAVITY = -26.0;
const MAX_PARTICLES = 900;
const MAX_RIGID_BODIES = 220;

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export class PhysicsEngine {
  constructor(scene, terrain) {
    this.scene = scene;
    this.terrain = terrain;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.bodies = []; // Dynamic rigid bodies (debris, props, ragdolls)
    this.props = [];  // Persistent interactive street props (subset of bodies with isProp=true)
    this.lights = []; // Dynamic transient point lights for explosions & spells

    // Reusable geometries & materials for debris chunks
    this.sharedGeos = {
      box: new THREE.BoxGeometry(1, 1, 1),
      can: new THREE.CylinderGeometry(0.14, 0.14, 0.34, 8),
      cone: new THREE.ConeGeometry(0.24, 0.62, 8),
      barrel: new THREE.CylinderGeometry(0.36, 0.36, 0.92, 10),
      crate: new THREE.BoxGeometry(0.74, 0.68, 0.74),
      paper: new THREE.BoxGeometry(0.46, 0.04, 0.34),
      chunk: new THREE.DodecahedronGeometry(0.28, 0),
    };

    // High-speed InstancedMesh Physics Particle System (up to 900 live 3D particles at 1 draw call!)
    const partGeo = new THREE.OctahedronGeometry(0.18, 0);
    const partMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLES);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.count = 0;
    this.group.add(this.sparkMesh);

    // Solid/smoke InstancedMesh particles (normal blending for smoke, dust, trash splat, wood chips!)
    const smokeGeo = new THREE.DodecahedronGeometry(0.26, 0);
    const smokeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.05,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_PARTICLES);
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.count = 0;
    this.group.add(this.smokeMesh);

    this.sparks = [];
    this.smokes = [];
  }

  dispose() {
    this.scene.remove(this.group);
    this.sparkMesh.geometry.dispose();
    this.sparkMesh.material.dispose();
    this.smokeMesh.geometry.dispose();
    this.smokeMesh.material.dispose();
    Object.values(this.sharedGeos).forEach((g) => g.dispose());
    for (const b of this.bodies) {
      if (b.ownsGeo && b.mesh.geometry) b.mesh.geometry.dispose();
      if (b.ownsMat && b.mesh.material) b.mesh.material.dispose();
    }
  }

  // Compute terrain surface normal via finite differences for true slope bouncing!
  getTerrainNormal(x, z, out = new THREE.Vector3()) {
    const e = 0.45;
    const hL = this.terrain.getHeight(x - e, z);
    const hR = this.terrain.getHeight(x + e, z);
    const hD = this.terrain.getHeight(x, z - e);
    const hU = this.terrain.getHeight(x, z + e);
    out.set(hL - hR, 2 * e, hD - hU).normalize();
    return out;
  }

  // Spawn an interactive California street physics prop (traffic cone, barrel, crate, loose soda can!)
  spawnStreetProp(kind, x, z) {
    if (this.bodies.length >= MAX_RIGID_BODIES) return null;
    const y = this.terrain.getHeight(x, z);
    let mesh;
    let radius = 0.35;
    let mass = 1.0;
    let restitution = 0.42;

    if (kind === 'cone') {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        this.sharedGeos.cone,
        new THREE.MeshStandardMaterial({ color: 0xff6b1a, roughness: 0.45, metalness: 0.08 })
      );
      body.position.y = 0.31;
      const stripe = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.16, 0.14, 8),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.3 })
      );
      stripe.position.y = 0.36;
      const base = new THREE.Mesh(
        new THREE.BoxGeometry(0.46, 0.06, 0.46),
        new THREE.MeshStandardMaterial({ color: 0x1e2228, roughness: 0.85 })
      );
      base.position.y = 0.03;
      g.add(body, stripe, base);
      mesh = g;
      radius = 0.26;
      mass = 0.65;
      restitution = 0.48;
    } else if (kind === 'barrel') {
      const mat = new THREE.MeshStandardMaterial({
        color: Math.random() > 0.5 ? 0xb91c1c : 0x1d4ed8,
        roughness: 0.48,
        metalness: 0.52,
      });
      mesh = new THREE.Mesh(this.sharedGeos.barrel, mat);
      radius = 0.44;
      mass = 2.4;
      restitution = 0.32;
    } else if (kind === 'crate') {
      const mat = new THREE.MeshStandardMaterial({ color: 0x9b6b3a, roughness: 0.88, metalness: 0.05 });
      mesh = new THREE.Mesh(this.sharedGeos.crate, mat);
      radius = 0.42;
      mass = 1.7;
      restitution = 0.28;
    } else {
      // Loose metallic soda can!
      const colors = [0xef4444, 0x2563eb, 0x22c55e, 0xfacc15, 0xf97316];
      const c = colors[Math.floor(Math.random() * colors.length)];
      const mat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.22, metalness: 0.88 });
      mesh = new THREE.Mesh(this.sharedGeos.can, mat);
      radius = 0.18;
      mass = 0.25;
      restitution = 0.62;
    }

    mesh.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });
    mesh.position.set(x, y + radius, z);
    mesh.rotation.y = Math.random() * Math.PI * 2;
    this.group.add(mesh);

    const body = {
      mesh,
      kind,
      x,
      y: y + radius,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      avx: 0,
      avy: 0,
      avz: 0,
      radius,
      mass,
      restitution,
      friction: 0.82,
      isProp: true,
      asleep: true,
      age: 0,
      maxAge: Infinity,
      ownsGeo: false,
      ownsMat: false,
    };
    this.bodies.push(body);
    this.props.push(body);
    return body;
  }

  // Spawn temporary 3D rigid-body debris chunk (bricks, wood splinters, flying cans, newspapers, rubble!)
  spawnDebris(x, y, z, colorHex, opts = {}) {
    if (this.bodies.length >= MAX_RIGID_BODIES) {
      // Evict oldest non-prop debris
      const idx = this.bodies.findIndex((b) => !b.isProp);
      if (idx !== -1) this.removeBodyAt(idx);
      else return null;
    }
    const shape = opts.shape || 'chunk';
    const scale = opts.scale || (0.65 + Math.random() * 0.75);
    const geo = this.sharedGeos[shape] || this.sharedGeos.chunk;
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: opts.roughness ?? 0.68,
      metalness: opts.metalness ?? 0.2,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 0,
      transparent: true,
      opacity: 1,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.scale.setScalar(scale);
    mesh.position.set(x, y, z);
    mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    mesh.castShadow = true;
    this.group.add(mesh);

    const ang = Math.random() * Math.PI * 2;
    const spd = (opts.speed ?? 7.5) * (0.45 + Math.random() * 0.85);
    const body = {
      mesh,
      kind: 'debris',
      x,
      y,
      z,
      vx: opts.vx ?? Math.cos(ang) * spd,
      vy: opts.vy ?? (4.5 + Math.random() * 7.5),
      vz: opts.vz ?? Math.sin(ang) * spd,
      avx: (Math.random() - 0.5) * 16,
      avy: (Math.random() - 0.5) * 16,
      avz: (Math.random() - 0.5) * 16,
      radius: 0.22 * scale,
      mass: 0.6,
      restitution: opts.restitution ?? 0.46,
      friction: 0.78,
      isProp: false,
      asleep: false,
      age: 0,
      maxAge: opts.life ?? (2.8 + Math.random() * 2.2),
      ownsGeo: false,
      ownsMat: true,
    };
    this.bodies.push(body);
    return body;
  }

  // Launch a defeated unit mesh as a tumbling physics ragdoll!
  spawnRagdoll(unitMesh, x, y, z, impulseX = 0, impulseZ = 0) {
    // Reparent existing unit mesh into physics group (hide selection ring & hero aura)
    if (unitMesh.userData?.selectionRing) unitMesh.userData.selectionRing.visible = false;
    if (unitMesh.userData?.aura) unitMesh.userData.aura.visible = false;
    this.group.add(unitMesh);
    unitMesh.position.set(x, y + 0.4, z);

    const mag = Math.hypot(impulseX, impulseZ);
    const nx = mag > 0.01 ? impulseX / mag : Math.cos(Math.random() * Math.PI * 2);
    const nz = mag > 0.01 ? impulseZ / mag : Math.sin(Math.random() * Math.PI * 2);
    const launchSpeed = Math.min(18, Math.max(6.5, mag || 9.0));

    const body = {
      mesh: unitMesh,
      kind: 'ragdoll',
      x,
      y: y + 0.5,
      z,
      vx: nx * launchSpeed + (Math.random() - 0.5) * 2.5,
      vy: 6.8 + Math.random() * 3.8,
      vz: nz * launchSpeed + (Math.random() - 0.5) * 2.5,
      avx: (Math.random() - 0.5) * 11,
      avy: (Math.random() - 0.5) * 9,
      avz: (Math.random() - 0.5) * 11,
      radius: 0.52,
      mass: 1.5,
      restitution: 0.36,
      friction: 0.74,
      isProp: false,
      asleep: false,
      age: 0,
      maxAge: 2.3,
      ownsGeo: false,
      ownsMat: false,
    };
    this.bodies.push(body);
    return body;
  }

  // CLEAN GROUNDED BUILDING COLLAPSE: Releases upper architectural pieces cleanly downward into a tight, weighty rubble settlement (ZERO launching/lifting off the ground!)
  collapseBuildingMesh(bldgMesh, cx, cy, cz, radius = 3.2, units = null) {
    bldgMesh.updateMatrixWorld(true);
    const bodyGroup = bldgMesh.userData?.body || bldgMesh;
    const parts = [];
    bodyGroup.traverse((child) => {
      if (child.isMesh && parts.length < 14) {
        parts.push(child);
      }
    });

    const wp = new THREE.Vector3();
    const wq = new THREE.Quaternion();
    const ws = new THREE.Vector3();

    for (let i = 0; i < parts.length; i++) {
      const mesh = parts[i];
      mesh.getWorldPosition(wp);
      mesh.getWorldQuaternion(wq);
      mesh.getWorldScale(ws);

      // Skip huge flat base pads so foundations never pop up off the terrain
      if (wp.y < cy + 0.16 && Math.max(ws.x, ws.z) > 1.8) continue;

      // Reparent directly into physics group so parts tumble cleanly downward onto the footprint
      this.group.add(mesh);
      mesh.position.set(wp.x, Math.max(cy + 0.28, wp.y), wp.z);
      mesh.quaternion.copy(wq);
      mesh.scale.set(ws.x * 0.72, Math.max(0.18, ws.y), ws.z * 0.72);

      const dx = wp.x - cx + (Math.random() - 0.5) * 0.6;
      const dz = wp.z - cz + (Math.random() - 0.5) * 0.6;
      const d = Math.max(0.25, Math.hypot(dx, dz));
      const outSpeed = 1.4 + Math.random() * 2.6;
      const upSpeed = 0.35 + Math.random() * 1.45; // weighty grounded drop — NEVER skyrockets!

      if (this.bodies.length >= MAX_RIGID_BODIES) {
        const ev = this.bodies.findIndex((b) => !b.isProp);
        if (ev !== -1) this.removeBodyAt(ev);
      }

      this.bodies.push({
        mesh,
        kind: 'ragdoll',
        x: mesh.position.x,
        y: mesh.position.y,
        z: mesh.position.z,
        vx: (dx / d) * outSpeed,
        vy: upSpeed,
        vz: (dz / d) * outSpeed,
        avx: (Math.random() - 0.5) * 4.2,
        avy: (Math.random() - 0.5) * 4.2,
        avz: (Math.random() - 0.5) * 4.2,
        radius: Math.max(0.22, Math.min(0.55, (ws.x + ws.y + ws.z) * 0.12)),
        mass: 2.2,
        restitution: 0.15,
        friction: 0.88,
        isProp: false,
        asleep: false,
        age: 0,
        maxAge: 2.8 + Math.random() * 1.0,
        ownsGeo: false,
        ownsMat: false,
      });
    }

    // Clean, ground-hugging demolition dust ring & crisp concrete sparks (no messy sky explosion!)
    this.applyRadialImpulse(cx, cy + 0.6, cz, radius * 2.4 + 2, 10, units);
    this.emitSparks(cx, cy + 0.65, cz, 22, {
      color: 0xfde68a,
      colorEnd: 0xd97706,
      speed: 5.5,
      upBias: 1.5,
      bounce: 0.35,
      life: 0.65,
      scale: 0.85,
    });
    this.emitSmoke(cx, cy + 0.45, cz, 22, {
      color: 0xa8a29e,
      colorEnd: 0x44403c,
      speed: 4.2,
      upBias: 0.75,
      life: 1.35,
      scale: 1.45,
    });
  }

  // Spawn a dynamic temporary point light (lights up terrain & units during explosions, fireballs & spells!)
  spawnFlashLight(x, y, z, colorHex, intensity = 16, distance = 18, duration = 0.42) {
    if (this.lights.length >= 6) {
      const oldest = this.lights.shift();
      this.group.remove(oldest.light);
    }
    const light = new THREE.PointLight(colorHex, intensity, distance, 1.7);
    light.position.set(x, y, z);
    this.group.add(light);
    this.lights.push({ light, baseIntensity: intensity, age: 0, duration });
  }

  // Emit additive glowing physics sparks / energy motes (bounce off ground, swirl, glow with Bloom!)
  emitSparks(x, y, z, count, opts = {}) {
    const colorA = new THREE.Color(opts.color ?? 0xffc845);
    const colorB = new THREE.Color(opts.colorEnd ?? opts.color ?? 0xff4500);
    const speed = opts.speed ?? 9.5;
    const gravity = opts.gravity ?? -22.0;
    const bounce = opts.bounce ?? 0.55;
    const life = opts.life ?? 0.75;
    const scale = opts.scale ?? 1.0;
    const swirl = opts.swirl ?? 0;

    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= MAX_PARTICLES) this.sparks.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.25 + Math.random() * 0.9);
      const up = opts.upBias !== undefined ? opts.upBias + Math.random() * speed * 0.55 : (Math.random() * 0.8 + 0.25) * speed * 0.75;
      this.sparks.push({
        x: x + (Math.random() - 0.5) * (opts.spread ?? 0.5),
        y: y + (Math.random() - 0.5) * (opts.spreadY ?? 0.35),
        z: z + (Math.random() - 0.5) * (opts.spread ?? 0.5),
        vx: Math.cos(ang) * spd,
        vy: up,
        vz: Math.sin(ang) * spd,
        gravity,
        bounce,
        drag: opts.drag ?? 0.985,
        swirl,
        scale: scale * (0.65 + Math.random() * 0.7),
        age: 0,
        maxAge: life * (0.65 + Math.random() * 0.65),
        c1: colorA,
        c2: colorB,
      });
    }
  }

  // Emit physical smoke / dust / toxic gas / debris puffs
  emitSmoke(x, y, z, count, opts = {}) {
    const colorA = new THREE.Color(opts.color ?? 0x55585e);
    const colorB = new THREE.Color(opts.colorEnd ?? 0x222428);
    const speed = opts.speed ?? 3.5;
    const gravity = opts.gravity ?? 2.8; // Positive = rises buoyantly!
    const life = opts.life ?? 1.05;
    const scale = opts.scale ?? 1.2;

    for (let i = 0; i < count; i++) {
      if (this.smokes.length >= MAX_PARTICLES) this.smokes.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.2 + Math.random() * 0.85);
      this.smokes.push({
        x: x + (Math.random() - 0.5) * (opts.spread ?? 0.7),
        y: y + (Math.random() - 0.5) * 0.3,
        z: z + (Math.random() - 0.5) * (opts.spread ?? 0.7),
        vx: Math.cos(ang) * spd,
        vy: (opts.upBias ?? 1.5) + Math.random() * 2.2,
        vz: Math.sin(ang) * spd,
        gravity,
        bounce: opts.bounce ?? 0.25,
        drag: opts.drag ?? 0.96,
        scale: scale * (0.7 + Math.random() * 0.65),
        grow: opts.grow ?? 1.6,
        age: 0,
        maxAge: life * (0.7 + Math.random() * 0.6),
        c1: colorA,
        c2: colorB,
      });
    }
  }

  // Explosive radial shockwave impulse — blasts rigid bodies, street props, AND particles outward!
  applyRadialImpulse(cx, cy, cz, radius, force, units = null, friendlyFaction = null) {
    const r2 = radius * radius;
    for (const b of this.bodies) {
      const dx = b.x - cx;
      const dz = b.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < r2) {
        const d = Math.max(0.4, Math.sqrt(d2));
        const falloff = 1 - d / radius;
        const imp = (force * falloff) / Math.max(0.35, b.mass);
        b.asleep = false;
        b.vx += (dx / d) * imp;
        b.vz += (dz / d) * imp;
        b.vy += Math.min(18, imp * 0.68 + 3.5 * falloff);
        b.avx += (Math.random() - 0.5) * imp * 1.4;
        b.avy += (Math.random() - 0.5) * imp * 1.4;
        b.avz += (Math.random() - 0.5) * imp * 1.4;
      }
    }

    // Knock back living units cleanly with velocity impulses!
    if (units) {
      for (const u of units) {
        if (!u.alive) continue;
        if (friendlyFaction && u.faction === friendlyFaction) continue;
        const dx = u.x - cx;
        const dz = u.z - cz;
        const d = Math.hypot(dx, dz);
        if (d < radius && d > 0.01) {
          const falloff = 1 - d / radius;
          const kb = force * 0.62 * falloff * (u.type.isHero ? 0.55 : 1.0);
          u.kbVx = (u.kbVx || 0) + (dx / d) * kb;
          u.kbVz = (u.kbVz || 0) + (dz / d) * kb;
          u.kbVy = Math.max(u.kbVy || 0, Math.min(7.5, kb * 0.35));
        }
      }
    }
  }

  // Let moving units physically kick & scatter loose street props (cones, cans, crates, barrels!)
  interactWithUnits(units, dt) {
    for (const p of this.props) {
      for (const u of units) {
        if (!u.alive) continue;
        const dx = p.x - u.x;
        const dz = p.z - u.z;
        const minD = p.radius + u.radius + 0.12;
        const d2 = dx * dx + dz * dz;
        if (d2 > 0.0001 && d2 < minD * minD) {
          const d = Math.sqrt(d2);
          const nx = dx / d;
          const nz = dz / d;
          const boost = u.typeId === 'cart_charger' ? 14.5 : u.type.isHero ? 10.5 : 7.0;
          p.asleep = false;
          p.vx += nx * boost / p.mass;
          p.vz += nz * boost / p.mass;
          p.vy = Math.max(p.vy, (2.2 + Math.random() * 2.8) / Math.max(0.5, p.mass));
          p.avx += (Math.random() - 0.5) * 10;
          p.avz += (Math.random() - 0.5) * 10;
        }
      }
    }
  }

  removeBodyAt(idx) {
    const b = this.bodies[idx];
    this.group.remove(b.mesh);
    if (b.ownsGeo && b.mesh.geometry) b.mesh.geometry.dispose();
    if (b.ownsMat && b.mesh.material) b.mesh.material.dispose();
    this.bodies.splice(idx, 1);
  }

  update(dt, buildings = []) {
    const normal = new THREE.Vector3();

    // 1. Update dynamic point lights
    for (let i = this.lights.length - 1; i >= 0; i--) {
      const l = this.lights[i];
      l.age += dt;
      const t = l.age / l.duration;
      if (t >= 1) {
        this.group.remove(l.light);
        this.lights.splice(i, 1);
      } else {
        l.light.intensity = l.baseIntensity * (1 - t) * (1 - t);
      }
    }

    // 2. Step Rigid Bodies (gravity, slope normal bounce, building bounce, angular tumbling)
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i];
      if (!b.isProp) {
        b.age += dt;
        if (b.age >= b.maxAge) {
          this.removeBodyAt(i);
          continue;
        }
        // Smooth fade-out / sink in final 0.5s
        const rem = b.maxAge - b.age;
        if (rem < 0.5) {
          const f = Math.max(0.01, rem / 0.5);
          if (b.kind === 'ragdoll') {
            b.mesh.scale.setScalar(f);
          } else if (b.mesh.material) {
            b.mesh.material.opacity = f;
          }
        }
      }

      if (b.asleep) continue;

      b.vy += GRAVITY * dt;
      const drag = Math.pow(0.985, dt * 60);
      b.vx *= drag;
      b.vz *= drag;

      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;

      b.mesh.rotation.x += b.avx * dt;
      b.mesh.rotation.y += b.avy * dt;
      b.mesh.rotation.z += b.avz * dt;

      // Ground collision with true terrain slope normal reflection!
      const groundY = Math.max(this.terrain.mapConfig.waterLevel, this.terrain.getHeight(b.x, b.z));
      if (b.y - b.radius < groundY) {
        b.y = groundY + b.radius;
        this.getTerrainNormal(b.x, b.z, normal);
        const vn = b.vx * normal.x + b.vy * normal.y + b.vz * normal.z;
        if (vn < 0) {
          const bounceFactor = Math.abs(vn) > 1.4 ? 1 + b.restitution : 1;
          b.vx -= bounceFactor * vn * normal.x;
          b.vy -= bounceFactor * vn * normal.y;
          b.vz -= bounceFactor * vn * normal.z;

          // Surface friction + spin damping
          b.vx *= b.friction;
          b.vz *= b.friction;
          b.avx *= 0.72;
          b.avy *= 0.72;
          b.avz *= 0.72;
        }

        // Put slow props cleanly to sleep to save CPU!
        if (b.isProp && Math.hypot(b.vx, b.vy, b.vz) < 0.35 && Math.hypot(b.avx, b.avy, b.avz) < 0.5) {
          b.vx = b.vy = b.vz = b.avx = b.avy = b.avz = 0;
          b.asleep = true;
        }
      }

      // Solid building & fence bounce!
      for (let j = 0; j < buildings.length; j++) {
        const bldg = buildings[j];
        if (!bldg.alive) continue;
        const dx = b.x - bldg.x;
        const dz = b.z - bldg.z;
        const minD = b.radius + bldg.radius;
        const d2 = dx * dx + dz * dz;
        if (d2 > 0.0001 && d2 < minD * minD && b.y < bldg.y + 4.2) {
          const d = Math.sqrt(d2);
          const nx = dx / d;
          const nz = dz / d;
          b.x = bldg.x + nx * minD;
          b.z = bldg.z + nz * minD;
          const dot = b.vx * nx + b.vz * nz;
          if (dot < 0) {
            b.vx -= (1 + b.restitution) * dot * nx;
            b.vz -= (1 + b.restitution) * dot * nz;
          }
        }
      }

      b.mesh.position.set(b.x, b.y, b.z);
    }

    // 3. Step Additive Physics Sparks (with real terrain bouncing & swirl!)
    let sCount = 0;
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.age += dt;
      const t = p.age / p.maxAge;
      if (t >= 1) {
        this.sparks.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      if (p.swirl) {
        const ang = p.swirl * dt;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const nvx = p.vx * cos - p.vz * sin;
        const nvz = p.vx * sin + p.vz * cos;
        p.vx = nvx;
        p.vz = nvz;
      }
      const d = Math.pow(p.drag, dt * 60);
      p.vx *= d;
      p.vz *= d;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      // Ground bounce for sparks!
      if (p.bounce > 0) {
        const gy = this.terrain.getHeight(p.x, p.z) + 0.08;
        if (p.y < gy) {
          p.y = gy;
          p.vy = Math.abs(p.vy) * p.bounce;
          p.vx *= 0.76;
          p.vz *= 0.76;
        }
      }

      const sc = p.scale * (1 - t * 0.85);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(p.age * 8, p.age * 11, 0);
      _dummy.scale.setScalar(Math.max(0.01, sc));
      _dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(sCount, _dummy.matrix);
      _color.copy(p.c1).lerp(p.c2, t);
      this.sparkMesh.setColorAt(sCount, _color);
      sCount++;
    }
    this.sparkMesh.count = sCount;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;

    // 4. Step Smoke / Dust / Splat Physics Particles
    let mCount = 0;
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const p = this.smokes[i];
      p.age += dt;
      const t = p.age / p.maxAge;
      if (t >= 1) {
        this.smokes.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      const d = Math.pow(p.drag, dt * 60);
      p.vx *= d;
      p.vz *= d;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const gy = this.terrain.getHeight(p.x, p.z) + 0.14;
      if (p.y < gy) {
        p.y = gy;
        p.vy = Math.abs(p.vy) * p.bounce;
        p.vx *= 0.7;
        p.vz *= 0.7;
      }

      const sc = p.scale * (0.55 + t * p.grow) * (1 - t * 0.75);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(p.age * 3, p.age * 2.5, p.age * 2);
      _dummy.scale.setScalar(Math.max(0.01, sc));
      _dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(mCount, _dummy.matrix);
      _color.copy(p.c1).lerp(p.c2, t);
      this.smokeMesh.setColorAt(mCount, _color);
      mCount++;
    }
    this.smokeMesh.count = mCount;
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
  }
}
