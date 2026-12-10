import * as THREE from 'three';
import { MAP_SIZE } from '../data/roster.js?v=16';

// Silky-Smooth Damped Warcraft III Angled Top-Down RTS Camera
export class RTSCamera {
  constructor(aspect) {
    this.camera = new THREE.PerspectiveCamera(34, aspect, 1.0, 420);
    this.target = new THREE.Vector3(-48, 0, 48);
    this.desiredTarget = new THREE.Vector3(-48, 0, 48);

    this.zoom = 60;
    this.desiredZoom = 60;
    this.minZoom = 28;
    this.maxZoom = 92;
    this.panSpeed = 54;
    this.edgePanEnabled = true;

    this.keys = {
      ArrowUp: false,
      ArrowDown: false,
      ArrowLeft: false,
      ArrowRight: false,
    };
    this.mouseX = 0.5;
    this.mouseY = 0.5;
    this.mouseClientY = 300;
    this.mouseInWindow = false;
    this.touchActive = false;
    this.middleDragging = false;
    this.lastMidX = 0;
    this.lastMidY = 0;
    this.shakeIntensity = 0;

    this.updateCameraTransform();
  }

  addShake(amount = 0.2) {
    this.shakeIntensity = Math.min(0.85, Math.max(this.shakeIntensity, amount));
  }

  setAspect(aspect) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  focusOn(x, z, instant = false) {
    const limit = MAP_SIZE * 0.5 - 6;
    const cx = Math.max(-limit, Math.min(limit, x));
    const cz = Math.max(-limit, Math.min(limit, z));
    this.desiredTarget.x = cx;
    this.desiredTarget.z = cz;
    if (instant) {
      this.target.x = cx;
      this.target.z = cz;
      this.updateCameraTransform();
    }
  }

  handleWheel(deltaY) {
    this.desiredZoom = Math.max(
      this.minZoom,
      Math.min(this.maxZoom, this.desiredZoom + Math.sign(deltaY) * 5.2)
    );
  }

  panByScreenDelta(dx, dy) {
    const scale = this.zoom * 0.00175;
    this.focusOn(this.desiredTarget.x - dx * scale, this.desiredTarget.z - dy * scale);
  }

  pinchZoom(distanceRatio) {
    if (!distanceRatio || !Number.isFinite(distanceRatio) || distanceRatio <= 0) return;
    this.desiredZoom = Math.max(
      this.minZoom,
      Math.min(this.maxZoom, this.desiredZoom / distanceRatio)
    );
  }

  update(dt, terrainHeightFn) {
    let dx = 0;
    let dz = 0;

    if (this.keys.ArrowLeft) dx -= 1;
    if (this.keys.ArrowRight) dx += 1;
    if (this.keys.ArrowUp) dz -= 1;
    if (this.keys.ArrowDown) dz += 1;

    // Smooth progressive edge-panning — pauses cleanly when hovering over top bar, bottom HUD, or using touch!
    const overTopBar = this.mouseClientY < 42;
    const overBottomHud = this.mouseClientY > window.innerHeight - 196;
    if (this.edgePanEnabled && !this.touchActive && this.mouseInWindow && !this.middleDragging && !overTopBar && !overBottomHud) {
      const margin = 0.028;
      if (this.mouseX < margin) dx -= (margin - this.mouseX) / margin;
      else if (this.mouseX > 1 - margin) dx += (this.mouseX - (1 - margin)) / margin;

      const topPlayEdge = 42 / window.innerHeight;
      if (this.mouseY < topPlayEdge + 0.025) {
        dz -= Math.min(1, (topPlayEdge + 0.025 - this.mouseY) / 0.025);
      }
    }

    if (dx !== 0 || dz !== 0) {
      const len = Math.max(1, Math.hypot(dx, dz));
      const speed = this.panSpeed * (this.zoom / 52);
      this.desiredTarget.x += (dx / len) * speed * dt;
      this.desiredTarget.z += (dz / len) * speed * dt;
    }

    const limit = MAP_SIZE * 0.5 - 6;
    this.desiredTarget.x = Math.max(-limit, Math.min(limit, this.desiredTarget.x));
    this.desiredTarget.z = Math.max(-limit, Math.min(limit, this.desiredTarget.z));

    // Exponential damping for ultra-smooth AAA camera glide!
    const smooth = 1 - Math.exp(-13 * dt);
    this.target.x = THREE.MathUtils.lerp(this.target.x, this.desiredTarget.x, smooth);
    this.target.z = THREE.MathUtils.lerp(this.target.z, this.desiredTarget.z, smooth);
    this.zoom = THREE.MathUtils.lerp(this.zoom, this.desiredZoom, 1 - Math.exp(-11 * dt));

    const groundY = terrainHeightFn ? terrainHeightFn(this.target.x, this.target.z) : 0;
    this.target.y = THREE.MathUtils.lerp(this.target.y, groundY, smooth);
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.4);

    this.updateCameraTransform();
  }

  updateCameraTransform() {
    const t = (this.zoom - this.minZoom) / (this.maxZoom - this.minZoom);
    const pitch = THREE.MathUtils.lerp(0.82, 1.04, t);
    const horiz = Math.cos(pitch) * this.zoom;
    const vert = Math.sin(pitch) * this.zoom;
    const sx = this.shakeIntensity > 0 ? (Math.random() - 0.5) * this.shakeIntensity * 1.4 : 0;
    const sy = this.shakeIntensity > 0 ? (Math.random() - 0.5) * this.shakeIntensity * 1.1 : 0;

    this.camera.position.set(this.target.x + sx, this.target.y + vert + sy, this.target.z + horiz);
    this.camera.lookAt(this.target.x + sx * 0.5, this.target.y, this.target.z - 2.0);
  }

  getViewportBounds() {
    const halfW = this.zoom * 0.44 * this.camera.aspect;
    const halfH = this.zoom * 0.39;
    return {
      minX: this.target.x - halfW,
      maxX: this.target.x + halfW,
      minZ: this.target.z - halfH - 2,
      maxZ: this.target.z + halfH - 2,
    };
  }
}
