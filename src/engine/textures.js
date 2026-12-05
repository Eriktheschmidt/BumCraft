import * as THREE from 'three';

// Procedural Hand-Painted PBR Textures (Diffuse + Bump/Normal + Neon Signs + VFX Sprites)
// Zero external asset dependencies — crisp, high-anisotropy stylized Warcraft III × Urban California look!

function makeCanvasTexture(size, drawFn, repeatX = 1, repeatY = 1, isColor = true) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function makeWideSignTexture(w, h, drawFn) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function seededRand(seedInit = 1337) {
  let s = seedInit;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const cache = {};

export function getTextures() {
  if (cache.ready) return cache;

  // 1. Ultra-Clean, Smooth Grid-Free Stylized Urban Ground (ZERO grid lines, ZERO circles or blotches!)
  cache.terrainDetail = makeCanvasTexture(512, (ctx, s) => {
    const rand = seededRand(101);
    ctx.fillStyle = '#d4d2cc';
    ctx.fillRect(0, 0, s, s);
    // Soft, broad, seamless painterly tonal variation (feels clean and natural, zero grid!)
    for (let i = 0; i < 18; i++) {
      const gx = rand() * s;
      const gy = rand() * s;
      const gr = 70 + rand() * 110;
      const shade = rand() > 0.5 ? 'rgba(255,253,248,0.06)' : 'rgba(40,42,46,0.05)';
      const grad = ctx.createRadialGradient(gx, gy, 4, gx, gy, gr);
      grad.addColorStop(0, shade);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, s, s);
    }
    // Ultra-fine subtle stone grain
    for (let i = 0; i < 1600; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(30,32,36,0.035)' : 'rgba(255,253,248,0.04)';
      ctx.fillRect(rand() * s, rand() * s, 2, 2);
    }
  }, 6, 6, true);

  // Graffiti Concrete Alley Wall Texture!
  cache.graffitiWall = makeCanvasTexture(512, (ctx, s) => {
    const rand = seededRand(909);
    ctx.fillStyle = '#706c66';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 2000; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(30,28,25,0.16)' : 'rgba(210,205,195,0.12)';
      ctx.fillRect(rand() * s, rand() * s, 3, 3);
    }
    // Spray-paint wildstyle graffiti tags!
    const tags = [
      { text: 'BUMS', x: 130, y: 170, col: '#ff3b5c', rot: -0.1 },
      { text: 'SKID', x: 360, y: 260, col: '#38bdf8', rot: 0.08 },
      { text: 'CANS!', x: 210, y: 380, col: '#facc15', rot: -0.06 },
    ];
    tags.forEach((tg) => {
      ctx.save();
      ctx.translate(tg.x, tg.y);
      ctx.rotate(tg.rot);
      ctx.font = '900 94px Impact, Arial Black, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 12;
      ctx.strokeStyle = '#111111';
      ctx.strokeText(tg.text, 0, 0);
      ctx.fillStyle = tg.col;
      ctx.fillText(tg.text, 0, 0);
      ctx.restore();
    });
    // Grime along bottom
    const gr = ctx.createLinearGradient(0, s * 0.65, 0, s);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(15,12,10,0.55)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, s, s);
  }, 1, 1, true);

  cache.terrainBump = makeCanvasTexture(256, (ctx, s) => {
    const rand = seededRand(102);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 1200; i++) {
      const v = 112 + Math.floor(rand() * 34);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(rand() * s, rand() * s, 2 + rand() * 3, 2 + rand() * 3);
    }
  }, 8, 8, false);

  // 2. Crisp Asphalt Road Texture (with subtle cracks, aggregate & tire wear)
  cache.asphalt = makeCanvasTexture(512, (ctx, s) => {
    const rand = seededRand(202);
    ctx.fillStyle = '#333840';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 6500; i++) {
      const v = 38 + Math.floor(rand() * 36);
      ctx.fillStyle = `rgba(${v},${v + 2},${v + 5},0.45)`;
      ctx.fillRect(rand() * s, rand() * s, 2, 2);
    }
    // Subtle tar cracks
    ctx.strokeStyle = 'rgba(15,18,22,0.45)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 10; i++) {
      let cx = rand() * s;
      let cy = rand() * s;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let k = 0; k < 6; k++) {
        cx += (rand() - 0.5) * 38;
        cy += (rand() - 0.5) * 38;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }
  }, 1, 14, true);

  // 3. Stylized Beveled Cobblestone / Concrete Sidewalk Pad + Bump Map
  cache.cobble = makeCanvasTexture(256, (ctx, s) => {
    const rand = seededRand(303);
    ctx.fillStyle = '#484642';
    ctx.fillRect(0, 0, s, s);
    const rows = 8;
    const h = s / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * 18;
      for (let x = -20; x < s + 20; x += 36) {
        const shade = 104 + Math.floor(rand() * 36);
        const gx = x + offset + 2;
        const gy = r * h + 2;
        const grad = ctx.createLinearGradient(gx, gy, gx, gy + h - 4);
        grad.addColorStop(0, `rgb(${shade + 14},${shade + 11},${shade + 5})`);
        grad.addColorStop(1, `rgb(${shade - 12},${shade - 14},${shade - 18})`);
        ctx.fillStyle = grad;
        ctx.fillRect(gx, gy, 32, h - 4);
        ctx.strokeStyle = 'rgba(20,18,15,0.68)';
        ctx.lineWidth = 2;
        ctx.strokeRect(gx, gy, 32, h - 4);
      }
    }
  }, 2, 2, true);

  cache.cobbleBump = makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#252525';
    ctx.fillRect(0, 0, s, s);
    const rows = 8;
    const h = s / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * 18;
      for (let x = -20; x < s + 20; x += 36) {
        ctx.fillStyle = '#d8d8d8';
        ctx.fillRect(x + offset + 3, r * h + 3, 30, h - 6);
      }
    }
  }, 2, 2, false);

  // 4. Hand-Painted Weathered Brick Wall + Brick Bump Map
  cache.brick = makeCanvasTexture(256, (ctx, s) => {
    const rand = seededRand(404);
    ctx.fillStyle = '#3b2b23';
    ctx.fillRect(0, 0, s, s);
    const rows = 10;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 20;
      for (let x = -20; x < s + 20; x += 40) {
        const red = 132 + Math.floor(rand() * 44);
        const grn = 64 + Math.floor(rand() * 24);
        const blu = 48 + Math.floor(rand() * 18);
        const bx = x + off + 2;
        const by = r * rh + 2;
        const grad = ctx.createLinearGradient(bx, by, bx, by + rh - 4);
        grad.addColorStop(0, `rgb(${red + 12},${grn + 8},${blu + 6})`);
        grad.addColorStop(1, `rgb(${red - 18},${grn - 10},${blu - 8})`);
        ctx.fillStyle = grad;
        ctx.fillRect(bx, by, 36, rh - 4);
      }
    }
    // Subtle weathering grime along bottom
    const grime = ctx.createLinearGradient(0, s * 0.65, 0, s);
    grime.addColorStop(0, 'rgba(0,0,0,0)');
    grime.addColorStop(1, 'rgba(18,14,10,0.34)');
    ctx.fillStyle = grime;
    ctx.fillRect(0, 0, s, s);
  }, 2, 2, true);

  cache.brickBump = makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#202020';
    ctx.fillRect(0, 0, s, s);
    const rows = 10;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 20;
      for (let x = -20; x < s + 20; x += 40) {
        ctx.fillStyle = '#dcdcdc';
        ctx.fillRect(x + off + 3, r * rh + 3, 34, rh - 6);
      }
    }
  }, 2, 2, false);

  // 5. Stylized California Stucco with Warm Plaster Grain + Timber Trim
  cache.stucco = makeCanvasTexture(256, (ctx, s) => {
    const rand = seededRand(505);
    const grad = ctx.createLinearGradient(0, 0, 0, s);
    grad.addColorStop(0, '#eee2cb');
    grad.addColorStop(1, '#d4c3a4');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,252,240,0.22)' : 'rgba(98,80,58,0.16)';
      ctx.fillRect(rand() * s, rand() * s, 2.5, 2.5);
    }
    ctx.strokeStyle = '#523b24';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, s - 10, s - 10);
  }, 1, 1, true);

  // 6. Roof Shingles / Tiles + Bump
  cache.shingles = makeCanvasTexture(256, (ctx, s) => {
    const rand = seededRand(606);
    ctx.fillStyle = '#2b405a';
    ctx.fillRect(0, 0, s, s);
    const rows = 10;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 14;
      for (let x = -14; x < s + 14; x += 28) {
        const l = 0.05 + rand() * 0.12;
        ctx.fillStyle = `rgba(255,255,255,${l})`;
        ctx.fillRect(x + off + 1, r * rh + 2, 25, rh - 4);
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + off, (r + 1) * rh);
        ctx.lineTo(x + off + 28, (r + 1) * rh);
        ctx.stroke();
      }
    }
  }, 2, 2, true);

  cache.shinglesBump = makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#404040';
    ctx.fillRect(0, 0, s, s);
    const rows = 10;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      const grad = ctx.createLinearGradient(0, r * rh, 0, (r + 1) * rh);
      grad.addColorStop(0, '#555555');
      grad.addColorStop(0.85, '#efefef');
      grad.addColorStop(1, '#1a1a1a');
      ctx.fillStyle = grad;
      ctx.fillRect(0, r * rh, s, rh);
    }
  }, 2, 2, false);

  // 7. Corrugated Industrial Metal (Dumpsters, Scrap Sheds, Rooftop AC)
  cache.corrugated = makeCanvasTexture(256, (ctx, s) => {
    const rand = seededRand(707);
    ctx.fillStyle = '#5a7866';
    ctx.fillRect(0, 0, s, s);
    for (let x = 0; x < s; x += 16) {
      const g = ctx.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.28)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.16)');
      g.addColorStop(1, 'rgba(0,0,0,0.28)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 16, s);
    }
    // Scratches & rust specks
    for (let i = 0; i < 180; i++) {
      ctx.fillStyle = rand() > 0.4 ? 'rgba(130,72,32,0.25)' : 'rgba(220,235,240,0.15)';
      ctx.fillRect(rand() * s, rand() * s, 2 + rand() * 8, 1 + rand() * 2);
    }
  }, 1, 1, true);

  // 8. Animated Water Ripple Normal/Bump Texture
  cache.waterNormal = makeCanvasTexture(256, (ctx, s) => {
    const rand = seededRand(808);
    ctx.fillStyle = '#8080ff';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 95; i++) {
      const x = rand() * s;
      const y = rand() * s;
      const rx = 14 + rand() * 34;
      const ry = 6 + rand() * 14;
      const g = ctx.createRadialGradient(x, y, 1, x, y, rx);
      g.addColorStop(0, 'rgba(165,175,255,0.55)');
      g.addColorStop(0.55, 'rgba(95,115,245,0.35)');
      g.addColorStop(1, 'rgba(128,128,255,0)');
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, ry / rx);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }, 10, 10, false);

  // 9. RAZOR-SHARP 1024x512 Neon-Styled Rooftop Signs (with glossy sheen & backlit glow!)
  cache.kfcTbSign = makeWideSignTexture(1024, 512, (ctx, w, h) => {
    const gTop = ctx.createLinearGradient(0, 0, 0, h * 0.48);
    gTop.addColorStop(0, '#ef233c');
    gTop.addColorStop(1, '#a4161a');
    ctx.fillStyle = gTop;
    ctx.fillRect(0, 0, w, h * 0.48);

    const gBot = ctx.createLinearGradient(0, h * 0.48, 0, h);
    gBot.addColorStop(0, '#7e22ce');
    gBot.addColorStop(1, '#4c1d95');
    ctx.fillStyle = gBot;
    ctx.fillRect(0, h * 0.48, w, h * 0.52);

    ctx.strokeStyle = '#ffe066';
    ctx.lineWidth = 24;
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.fillStyle = '#ffe066';
    ctx.fillRect(0, h * 0.46, w, 18);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 185px Arial Black, Impact, sans-serif';
    ctx.fillText('KFC', w * 0.5, h * 0.25);
    ctx.fillStyle = '#ffe14d';
    ctx.font = '900 135px Arial Black, Impact, sans-serif';
    ctx.fillText('TACO BELL', w * 0.5, h * 0.74);
  });

  cache.shelterSign = makeWideSignTexture(1024, 512, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#1e3a5f');
    grad.addColorStop(1, '#0f2036');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffd15c';
    ctx.lineWidth = 24;
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(255,209,92,0.45)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 142px Arial Black, Impact, sans-serif';
    ctx.fillText('HOMELESS', w * 0.5, h * 0.32);
    ctx.fillStyle = '#ffd854';
    ctx.font = '900 146px Arial Black, Impact, sans-serif';
    ctx.fillText('SHELTER', w * 0.5, h * 0.72);
  });

  cache.heroHouseSign = makeWideSignTexture(1024, 512, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#2563eb');
    grad.addColorStop(1, '#1e3a8a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffe066';
    ctx.lineWidth = 24;
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#ffe066';
    ctx.font = '900 132px Arial Black, Impact, sans-serif';
    ctx.fillText('ROOMMATE', w * 0.5, h * 0.32);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 150px Arial Black, Impact, sans-serif';
    ctx.fillText('HOUSE', w * 0.5, h * 0.72);
  });

  cache.cornerMartSign = makeWideSignTexture(1024, 512, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#00875a';
    ctx.fillRect(0, 0, w, 62);
    ctx.fillStyle = '#f97316';
    ctx.fillRect(0, 62, w, 30);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, h - 58, w, 58);
    ctx.strokeStyle = '#00875a';
    ctx.lineWidth = 18;
    ctx.strokeRect(9, 9, w - 18, h - 18);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.18)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#ef4444';
    ctx.font = '900 325px Arial Black, Impact, sans-serif';
    ctx.fillText('7', w * 0.22, h * 0.54);

    ctx.fillStyle = '#008060';
    ctx.font = '900 156px Arial Black, Impact, sans-serif';
    ctx.fillText('ELEVEN', w * 0.63, h * 0.53);
  });

  cache.librarySign = makeWideSignTexture(1024, 512, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#15803d');
    grad.addColorStop(1, '#0b3b1e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffd854';
    ctx.lineWidth = 24;
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.shadowColor = 'rgba(255,216,84,0.4)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#ffd854';
    ctx.font = '900 165px Arial Black, Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('PAWN', w * 0.5, h * 0.32);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 160px Arial Black, Impact, sans-serif';
    ctx.fillText('SHOP', w * 0.5, h * 0.72);
  });

  // Cardboard Prophet Sandwich Board Sign!
  cache.prophetSign = makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#b98952';
    ctx.fillRect(0, 0, s, s);
    // Corrugated lines
    ctx.strokeStyle = 'rgba(72,46,20,0.18)';
    ctx.lineWidth = 3;
    for (let y = 8; y < s; y += 12) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(s, y);
      ctx.stroke();
    }
    ctx.strokeStyle = '#5c3c1e';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, s - 12, s - 12);
    ctx.fillStyle = '#1b1512';
    ctx.textAlign = 'center';
    ctx.font = '900 42px Impact, Arial Black, sans-serif';
    ctx.fillText('THE END', s * 0.5, 74);
    ctx.fillStyle = '#b91c1c';
    ctx.font = '900 48px Impact, Arial Black, sans-serif';
    ctx.fillText('IS NEAR!', s * 0.5, 134);
    ctx.fillStyle = '#222';
    ctx.font = '700 24px monospace';
    ctx.fillText('DONATE CANS', s * 0.5, 206);
  }, 1, 1, true);

  // Chain-Link Fence Alpha Texture
  cache.chainLink = makeCanvasTexture(128, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    ctx.strokeStyle = '#dce6f0';
    ctx.lineWidth = 3.2;
    const step = 16;
    for (let i = -s; i < s * 2; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + s, s);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i + s, 0);
      ctx.lineTo(i, s);
      ctx.stroke();
    }
  }, 2, 1, true);

  // Vintage Newspaper Front Page Texture
  cache.newspaper = makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#efe9d8';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#333';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, s - 16, s - 16);
    ctx.fillStyle = '#141414';
    ctx.font = '900 32px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('DAILY NEWS', s * 0.5, 42);
    ctx.fillRect(18, 52, s - 36, 4);
    ctx.fillStyle = '#252525';
    ctx.fillRect(20, 68, s - 40, 14);
    ctx.fillStyle = '#555555';
    for (let col = 0; col < 3; col++) {
      const cx = 20 + col * 74;
      for (let row = 0; row < 10; row++) {
        ctx.fillRect(cx, 96 + row * 14, 62, 6);
      }
    }
    ctx.strokeStyle = '#b86b35';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(s * 0.5, 0);
    ctx.lineTo(s * 0.5, s);
    ctx.moveTo(0, s * 0.5);
    ctx.lineTo(s, s * 0.5);
    ctx.stroke();
  }, 1, 1, true);

  // Soft Ground Contact Shadow Blob
  cache.shadowBlob = makeCanvasTexture(128, (ctx, s) => {
    const grad = ctx.createRadialGradient(s / 2, s / 2, 6, s / 2, s / 2, s / 2);
    grad.addColorStop(0, 'rgba(0,0,0,0.56)');
    grad.addColorStop(0.62, 'rgba(0,0,0,0.24)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);
  }, 1, 1, true);

  // Hero Runic Glowing Radial Disc Aura
  cache.heroGlow = makeCanvasTexture(256, (ctx, s) => {
    const cx = s / 2;
    const grad = ctx.createRadialGradient(cx, cx, 8, cx, cx, cx);
    grad.addColorStop(0, 'rgba(255,240,165,0.85)');
    grad.addColorStop(0.45, 'rgba(255,205,70,0.38)');
    grad.addColorStop(0.78, 'rgba(255,175,40,0.12)');
    grad.addColorStop(1, 'rgba(255,175,40,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);

    // Subtle crisp WC3 Hero rune circle notches
    ctx.strokeStyle = 'rgba(255,245,190,0.75)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cx, cx * 0.78, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * cx * 0.68, cx + Math.sin(a) * cx * 0.68);
      ctx.lineTo(cx + Math.cos(a) * cx * 0.86, cx + Math.sin(a) * cx * 0.86);
      ctx.stroke();
    }
  }, 1, 1, true);

  // Soft Glowing Orb / Streetlamp Halo Sprite Texture
  cache.glowSprite = makeCanvasTexture(128, (ctx, s) => {
    const c = s / 2;
    const grad = ctx.createRadialGradient(c, c, 2, c, c, c);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.28, 'rgba(255,245,210,0.65)');
    grad.addColorStop(0.65, 'rgba(255,220,140,0.18)');
    grad.addColorStop(1, 'rgba(255,200,100,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);
  }, 1, 1, true);

  // Wooden Scaffolding Planks
  cache.wood = makeCanvasTexture(128, (ctx, s) => {
    ctx.fillStyle = '#825831';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 16) {
      ctx.fillStyle = y % 32 === 0 ? 'rgba(255,220,170,0.12)' : 'rgba(30,15,5,0.16)';
      ctx.fillRect(0, y, s, 14);
      ctx.strokeStyle = 'rgba(25,12,4,0.48)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(s, y);
      ctx.stroke();
    }
  }, 2, 2, true);

  // 10. Clean-Looking Yet Weathered Neighborhood Building Facades & Landmark Signage!
  // Tenderloin SF SRO Apartment Facade (weathered terracotta-brick / sash windows / boarded ground window)
  cache.facadeTenderloin = makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#7c5347';
    ctx.fillRect(0, 0, s, s);
    // Clean horizontal cornice bands
    ctx.fillStyle = '#533932';
    ctx.fillRect(0, 0, s, 18);
    ctx.fillRect(0, s * 0.68, s, 10);
    // 2 upper rows of classic SF sash windows (warm lit + dark/shuttered)
    for (let r = 0; r < 2; r++) {
      const wy = 32 + r * 66;
      for (let c = 0; c < 3; c++) {
        const wx = 22 + c * 78;
        ctx.fillStyle = '#2a2220';
        ctx.fillRect(wx - 4, wy - 4, 54, 52);
        ctx.fillStyle = (r + c) % 3 === 0 ? '#f6d38b' : '#263445';
        ctx.fillRect(wx, wy, 46, 44);
        // White window sill & sash mullion
        ctx.fillStyle = '#d6cfc4';
        ctx.fillRect(wx - 6, wy + 44, 58, 6);
        ctx.fillRect(wx, wy + 20, 46, 3);
      }
    }
    // Ground floor: dark storefront + one neat plywood-boarded window
    ctx.fillStyle = '#362d2b';
    ctx.fillRect(0, s * 0.72, s, s * 0.28);
    ctx.fillStyle = '#20262e';
    ctx.fillRect(18, s * 0.76, 94, 52);
    ctx.fillStyle = '#a97b4c'; // clean plywood board-up
    ctx.fillRect(136, s * 0.76, 100, 52);
    ctx.strokeStyle = '#6b4725';
    ctx.lineWidth = 4;
    ctx.strokeRect(136, s * 0.76, 100, 52);
    ctx.beginPath();
    ctx.moveTo(136, s * 0.76); ctx.lineTo(236, s * 0.76 + 52);
    ctx.moveTo(236, s * 0.76); ctx.lineTo(136, s * 0.76 + 52);
    ctx.stroke();
  }, 1, 1, true);

  // Skid Row LA Industrial Warehouse Facade (clean sun-bleached concrete + corrugated steel roll-up doors)
  cache.facadeSkidRow = makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#9b9488';
    ctx.fillRect(0, 0, s, s);
    // Faded industrial blue accent stripe
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 0, s, 22);
    ctx.fillStyle = '#b45309';
    ctx.fillRect(0, 92, s, 10);
    // High industrial clerestory windows
    for (let c = 0; c < 4; c++) {
      const wx = 18 + c * 58;
      ctx.fillStyle = '#2b323b';
      ctx.fillRect(wx, 38, 42, 34);
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 3;
      ctx.strokeRect(wx, 38, 42, 34);
    }
    // Two corrugated steel roll-up loading doors (with subtle grime)
    [24, 144].forEach((dx) => {
      ctx.fillStyle = '#5c646d';
      ctx.fillRect(dx, 124, 88, 128);
      ctx.strokeStyle = '#272c32';
      ctx.lineWidth = 4;
      ctx.strokeRect(dx, 124, 88, 128);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      for (let ry = 134; ry < 248; ry += 12) {
        ctx.fillRect(dx + 2, ry, 84, 3);
      }
    });
  }, 1, 1, true);

  // El Monte CA Valley Blvd Stucco Strip-Mall / Motel Facade (warm faded ochre stucco + barred storefront windows)
  cache.facadeElMonte = makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#d4b387';
    ctx.fillRect(0, 0, s, s);
    // Faded terracotta trim band
    ctx.fillStyle = '#b35c3e';
    ctx.fillRect(0, 0, s, 24);
    ctx.fillStyle = '#3b828e';
    ctx.fillRect(0, 24, s, 12);
    // Two neat storefront windows with clean black security bars + faded door
    [18, 148].forEach((wx) => {
      ctx.fillStyle = '#27303b';
      ctx.fillRect(wx, 72, 90, 112);
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 4;
      ctx.strokeRect(wx, 72, 90, 112);
      ctx.lineWidth = 2.5;
      for (let bx = wx + 18; bx < wx + 86; bx += 18) {
        ctx.beginPath(); ctx.moveTo(bx, 72); ctx.lineTo(bx, 184); ctx.stroke();
      }
    });
    // Bottom concrete wainscot
    ctx.fillStyle = '#8b7a66';
    ctx.fillRect(0, 206, s, 50);
  }, 1, 1, true);

  // Crisp Vertical Glowing SF Tenderloin "HOTEL" Neon Sign
  cache.signHotelSF = makeWideSignTexture(256, 768, (ctx, w, h) => {
    ctx.fillStyle = '#1a1f2c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ff4d6d';
    ctx.lineWidth = 14;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#fff1f2';
    ctx.shadowColor = '#ff3b5c';
    ctx.shadowBlur = 18;
    ctx.font = '900 120px Impact, Arial Black, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const letters = ['H', 'O', 'T', 'E', 'L'];
    letters.forEach((ch, idx) => {
      ctx.fillText(ch, w * 0.5, 108 + idx * 136);
    });
  });

  // Classic SF Green Street Sign (EDDY ST / TURK ST)
  cache.signTenderloinSt = makeWideSignTexture(512, 160, (ctx, w, h) => {
    ctx.fillStyle = '#0f6a44';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 66px Arial Black, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('EDDY & TURK', w * 0.5, h * 0.52);
  });

  // Classic Caltrans LA Green I-10 Freeway Overhead Sign (EXIT 14B · 5TH ST · SKID ROW)
  cache.signFreewayLA = makeWideSignTexture(1024, 320, (ctx, w, h) => {
    ctx.fillStyle = '#0b6b43';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 14;
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 76px Arial Black, sans-serif';
    ctx.fillText('5TH ST  ·  SKID ROW', w * 0.5, h * 0.38);
    ctx.fillStyle = '#fde047';
    ctx.font = '900 54px Arial Black, sans-serif';
    ctx.fillText('I-10 DOWNTOWN LA  ▼  EXIT 14B', w * 0.5, h * 0.74);
  });

  // El Monte Retro Teal & Amber "VALLEY MOTEL · VACANCY" Pylon Sign
  cache.signValleyMotel = makeWideSignTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#0f766e';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 16;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 72px Impact, Arial Black, sans-serif';
    ctx.fillText('VALLEY MOTEL', w * 0.5, h * 0.38);
    ctx.fillStyle = '#fb923c';
    ctx.font = '900 52px Arial Black, sans-serif';
    ctx.fillText('★ VACANCY ★', w * 0.5, h * 0.74);
  });

  // El Monte Strip-Mall Fascia Sign ("CHECK CASHING · TACOS")
  cache.signElMontePlaza = makeWideSignTexture(1024, 220, (ctx, w, h) => {
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 14;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.fillStyle = '#dc2626';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 74px Arial Black, sans-serif';
    ctx.fillText('CHECK CASHING  ·  TACOS  ·  LOTTO', w * 0.5, h * 0.52);
  });

  // Grimy, Dirty, Patched Scruffy Coat Texture (for The Warthog & Hans Moleman!)
  cache.scruffyCoat = makeCanvasTexture(256, (ctx, s) => {
    const rand = seededRand(888);
    ctx.fillStyle = '#9c9382';
    ctx.fillRect(0, 0, s, s);
    // Mud & grease grime splatters
    for (let i = 0; i < 42; i++) {
      const gx = rand() * s;
      const gy = rand() * s;
      const gr = 12 + rand() * 34;
      const g = ctx.createRadialGradient(gx, gy, 2, gx, gy, gr);
      g.addColorStop(0, rand() > 0.4 ? 'rgba(48,36,24,0.42)' : 'rgba(65,72,42,0.34)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
    }
    // 3 stitched mismatched fabric patches
    const patches = [
      { x: 26, y: 42, w: 54, h: 48, col: '#6d5843' },
      { x: 158, y: 118, w: 62, h: 52, col: '#5a6350' },
      { x: 54, y: 176, w: 56, h: 46, col: '#78624d' },
    ];
    patches.forEach((p) => {
      ctx.fillStyle = p.col;
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.strokeStyle = '#261e16';
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 5]);
      ctx.strokeRect(p.x + 2, p.y + 2, p.w - 4, p.h - 4);
      ctx.setLineDash([]);
    });
    // Heavy mud/dirt hem gradient at bottom
    const hem = ctx.createLinearGradient(0, s * 0.62, 0, s);
    hem.addColorStop(0, 'rgba(0,0,0,0)');
    hem.addColorStop(1, 'rgba(28,22,15,0.68)');
    ctx.fillStyle = hem;
    ctx.fillRect(0, 0, s, s);
  }, 1, 1, true);

  // Crisp Tactical Warcraft-Style Selection Ring Texture (glowing outer band + inner aura + 4 cardinal ticks)
  cache.selectionRing = makeCanvasTexture(256, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    const c = s * 0.5;
    const aura = ctx.createRadialGradient(c, c, s * 0.24, c, c, s * 0.49);
    aura.addColorStop(0, 'rgba(255,255,255,0.0)');
    aura.addColorStop(0.68, 'rgba(255,255,255,0.14)');
    aura.addColorStop(0.88, 'rgba(255,255,255,0.42)');
    aura.addColorStop(0.95, 'rgba(255,255,255,0.95)');
    aura.addColorStop(1, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(c, c, s * 0.49, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.98)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(c, c, s * 0.445, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([16, 10]);
    ctx.beginPath();
    ctx.arc(c, c, s * 0.39, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4 crisp cardinal ticks
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate((i * Math.PI) / 2);
      ctx.fillRect(-3, -s * 0.475, 6, 13);
      ctx.restore();
    }
  }, 1, 1, false);
  cache.selectionRing.wrapS = THREE.ClampToEdgeWrapping;
  cache.selectionRing.wrapT = THREE.ClampToEdgeWrapping;

  cache.ready = true;
  return cache;
}
