import * as THREE from 'three';
import { FACTIONS, KONBINI_THEMES } from '../data/roster.js?v=16';
import { getTextures } from './textures.js?v=16';

// Stylized AAA Warcraft III × California 3D Models
// Features: Articulated twin legs/boots, arms, glowing neon trim, bump-mapped PBR brickwork/cobble/shingles,
// backlit rooftop billboards in 3D steel trusses, spinning rooftop props & runic Hero auras!

function stdMat(
  color,
  roughness = 0.65,
  metalness = 0.12,
  emissive = 0x000000,
  emissiveIntensity = 0,
  map = null,
  bumpMap = null,
  bumpScale = 0.08
) {
  const opts = {
    color,
    roughness,
    metalness,
    emissive,
    emissiveIntensity,
  };
  if (map) opts.map = map;
  if (bumpMap) {
    opts.bumpMap = bumpMap;
    opts.bumpScale = bumpScale;
  }
  return new THREE.MeshStandardMaterial(opts);
}

// Backlit rooftop billboard framed inside a dark steel truss box (glows with Bloom at night!)
function createFramedBillboard(w, h, signTexture, borderHex = 0x22262e) {
  const g = new THREE.Group();
  const frameMat = stdMat(borderHex, 0.42, 0.72);
  const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, h + 0.18, 0.2), frameMat);
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({
      map: signTexture,
      emissive: 0xffffff,
      emissiveMap: signTexture,
      emissiveIntensity: 0.08,
      roughness: 0.42,
      metalness: 0.08,
    })
  );
  face.position.z = 0.11;
  // Steel mounting struts behind the billboard
  [-w * 0.32, w * 0.32].forEach((sx) => {
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.0, 6), frameMat);
    strut.position.set(sx, -h * 0.42, -0.25);
    strut.rotation.x = 0.55;
    g.add(strut);
  });
  g.add(back, face);
  return g;
}

function addGroundShadow(root, radius) {
  const geo = new THREE.PlaneGeometry(radius * 2.6, radius * 2.6);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: getTextures().shadowBlob,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.y = 0.03;
  m.renderOrder = 1;
  root.add(m);
  root.userData.groundShadow = m;
}

// Helper: 2-segment articulated hip + bending knee + sculpted boot (exact y=0.000 ground contact — zero sinking!)
function makeLegs(pantsMat, bootMat, height = 0.62, spacing = 0.15, radius = 0.11) {
  const thighLen = height * 0.45;
  const shinLen = height * 0.41;
  const soleMat = stdMat(0x0b0d10, 0.85, 0.1);

  const buildOneLeg = (xPos) => {
    const hip = new THREE.Group();
    hip.position.set(xPos, height, 0);

    const thigh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.06, radius * 0.94, thighLen, 9),
      pantsMat
    );
    thigh.position.y = -thighLen * 0.5;

    const kneeJoint = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.92, 8, 8), pantsMat);
    kneeJoint.position.y = -thighLen;

    const shinPivot = new THREE.Group();
    shinPivot.position.y = -thighLen;

    const shin = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.92, radius * 0.82, shinLen, 9),
      pantsMat
    );
    shin.position.y = -shinLen * 0.5;

    const bootAnkle = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.98, radius * 1.08, height * 0.16, 9),
      bootMat
    );
    bootAnkle.position.set(0, -shinLen - height * 0.02, 0.01);

    const bootFoot = new THREE.Mesh(
      new THREE.BoxGeometry(radius * 2.15, height * 0.16, radius * 2.85),
      bootMat
    );
    bootFoot.position.set(0, -shinLen - height * 0.06, radius * 0.42);

    const bootToe = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.02, 8, 7),
      bootMat
    );
    bootToe.scale.set(1.0, 0.58, 1.15);
    bootToe.position.set(0, -shinLen - height * 0.075, radius * 1.48);

    // Bottom of sole sits at -(0.45 + 0.41 + 0.11 + 0.03)*height = -1.00*height -> exact y=0.000!
    const bootSole = new THREE.Mesh(
      new THREE.BoxGeometry(radius * 2.28, height * 0.06, radius * 3.05),
      soleMat
    );
    bootSole.position.set(0, -shinLen - height * 0.11, radius * 0.46);

    shinPivot.add(shin, bootAnkle, bootFoot, bootToe, bootSole);
    hip.add(thigh, kneeJoint, shinPivot);
    hip.userData.shin = shinPivot;
    return hip;
  };

  const leftLeg = buildOneLeg(-spacing);
  const rightLeg = buildOneLeg(spacing);
  return { leftLeg, rightLeg };
}

// Helper: Expressive sculpted character face (eyes + specular catchlights + brows + nose + ears)
function addCharacterFace(headGroup, r = 0.28, opts = {}) {
  const skin = opts.skinMat || stdMat(0xeab68c, 0.68, 0.04);
  const browMat = stdMat(opts.browHex ?? 0x2b2118, 0.85);
  const eyeMat = stdMat(0x11151c, 0.18, 0.15);
  const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  // Sculpted ears
  [-1, 1].forEach((side) => {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(r * 0.22, 7, 7), skin);
    ear.scale.set(0.48, 0.85, 0.62);
    ear.position.set(side * r * 0.96, -r * 0.02, -r * 0.04);
    headGroup.add(ear);
  });

  // Sculpted nose bridge
  const nose = new THREE.Mesh(new THREE.ConeGeometry(r * 0.17, r * 0.34, 6), skin);
  nose.rotation.x = Math.PI * 0.48;
  nose.position.set(0, -r * 0.04, r * 1.02);
  headGroup.add(nose);

  if (!opts.noEyes) {
    [-1, 1].forEach((side) => {
      const ex = side * r * 0.34;
      const eye = new THREE.Mesh(new THREE.SphereGeometry(r * 0.125, 8, 8), eyeMat);
      eye.scale.set(0.95, 1.12, 0.65);
      eye.position.set(ex, r * 0.1, r * 0.91);

      const glint = new THREE.Mesh(new THREE.SphereGeometry(r * 0.048, 6, 6), glintMat);
      glint.position.set(ex + side * r * 0.03, r * 0.14, r * 0.98);

      const brow = new THREE.Mesh(new THREE.BoxGeometry(r * 0.34, r * 0.085, r * 0.1), browMat);
      brow.position.set(ex, r * 0.27, r * 0.92);
      brow.rotation.z = side * (opts.stern ? 0.18 : 0.07);
      headGroup.add(eye, glint, brow);
    });
  }
}

export function createSelectionRing(radius, colorHex = 0x3dff7a) {
  // Pivot group aligns cleanly to terrain slope normal, while inner disc spins flat in XZ around local Y!
  const pivot = new THREE.Group();
  pivot.position.y = 0.09;
  pivot.visible = false;

  const size = radius * 2.45;
  const geo = new THREE.PlaneGeometry(size, size);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    map: getTextures().selectionRing,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const disc = new THREE.Mesh(geo, mat);
  disc.renderOrder = 3;
  pivot.add(disc);
  pivot.userData.disc = disc;
  return pivot;
}

export function createUnitMesh(unitType, factionOverride = null, localFaction = 'PLAYER', teamBrand = null) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const tex = getTextures();
  const effFaction = factionOverride || unitType.faction;
  const brandTheme = teamBrand && effFaction !== 'NEUTRAL' ? KONBINI_THEMES[teamBrand] : null;
  const factionColor =
    unitType.heroColor ??
    (brandTheme?.color ?? FACTIONS[effFaction]?.color ?? 0x888888);
  const accentColor =
    unitType.heroAccent ??
    (brandTheme?.accent ?? FACTIONS[effFaction]?.accent ?? 0xf4c44e);

  const skinMat = stdMat(0xf1c29b, 0.72, 0.04);
  const teamMat = stdMat(factionColor, 0.52, 0.22);
  const accentMat = stdMat(accentColor, 0.35, 0.45);
  const darkMat = stdMat(0x23262e, 0.76, 0.14);
  const bootMat = stdMat(0x16181c, 0.55, 0.25);
  const woodMat = stdMat(0x7c542e, 0.82, 0.05);
  const metalMat = stdMat(0xd4dde8, 0.22, 0.86);

  let weaponPivot = new THREE.Group();
  let leftLeg = null;
  let rightLeg = null;
  let leftArm = null;
  let rightArm = weaponPivot;
  let headPivot = null;
  let torsoPivot = null;
  let capeMesh = null;
  let wheels = [];

  if (unitType.id === 'hans_moleman' || unitType.id === 'rival_moleman') {
    // HANS MOLEMAN (modeled directly from real-life SF street photos!):
    // - Hunched dark charcoal fleece zip jacket with rolled light-grey cuffs
    // - Bright golden-yellow draped blanket/shawl wrapped across shoulders & torso (crimson-rust for rival_moleman)
    // - Dark navy knit beanie layered under a faded red & tan/khaki headscarf (babushka) tied under white/silver scruffy beard
    // - Frayed khaki cargo shorts worn OVER dark navy sweatpants + sculpted grey Crocs with vent holes & heel strap
    // - Left hand carrying light-blue reusable "W" Walgreens tote bag; right hand swinging up-close melee walking stick!
    const isPlayerMole = unitType.id === 'hans_moleman';
    const jacketMat = stdMat(0x252830, 0.88, 0.04, 0x000000, 0, tex.scruffyCoat);
    const cuffMat = stdMat(0x949ba6, 0.86, 0.02);
    const shawlMat = stdMat(isPlayerMole ? 0xf5c518 : 0xc2410c, 0.78, 0.04);
    const shawlFoldMat = stdMat(isPlayerMole ? 0xdca80e : 0x9a3412, 0.82, 0.04);
    const sweatMat = stdMat(0x1b243b, 0.88, 0.03);
    const shortsMat = stdMat(0x948063, 0.9, 0.02);
    const shortsPocketMat = stdMat(0x7a684e, 0.92, 0.02);
    const crocMat = stdMat(0x838891, 0.62, 0.08);
    const crocStrapMat = stdMat(0x585d66, 0.7, 0.08);
    const crocHoleMat = stdMat(0x181b20, 0.9, 0.02);
    const sockMat = stdMat(0x14171f, 0.9, 0.02);
    const navyBeanieMat = stdMat(0x1c2844, 0.9, 0.02);
    const scarfRedMat = stdMat(isPlayerMole ? 0xc04d44 : 0x881337, 0.85, 0.02);
    const scarfTanMat = stdMat(0xa59276, 0.88, 0.02);
    const weatheredSkin = stdMat(0xdfa87e, 0.78, 0.04);
    const beardMat = stdMat(0xe5eaf1, 0.92, 0.02);
    const beardShadowMat = stdMat(0xc4ccd6, 0.94, 0.02);

    // Custom articulated legs: Khaki cargo shorts layered OVER dark navy sweatpants + Grey Crocs (exact y=0.000 contact!)
    const legH = 0.5;
    const thighLen = legH * 0.45;
    const shinLen = legH * 0.41;
    const legR = 0.106;
    const buildMolemanLeg = (xPos) => {
      const hip = new THREE.Group();
      hip.position.set(xPos, legH, 0);

      // Baggy frayed khaki cargo shorts leg over upper thigh
      const shortLeg = new THREE.Mesh(
        new THREE.CylinderGeometry(legR * 1.34, legR * 1.28, thighLen * 0.96, 9),
        shortsMat
      );
      shortLeg.position.y = -thighLen * 0.46;
      const frayedHem = new THREE.Mesh(
        new THREE.TorusGeometry(legR * 1.26, 0.022, 6, 10),
        shortsPocketMat
      );
      frayedHem.rotation.x = Math.PI / 2;
      frayedHem.position.y = -thighLen * 0.92;
      const cargoPocket = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, thighLen * 0.56, legR * 1.3),
        shortsPocketMat
      );
      cargoPocket.position.set(xPos < 0 ? -legR * 1.2 : legR * 1.2, -thighLen * 0.48, 0.01);

      const kneeJoint = new THREE.Mesh(new THREE.SphereGeometry(legR * 0.92, 8, 8), sweatMat);
      kneeJoint.position.y = -thighLen;

      const shinPivot = new THREE.Group();
      shinPivot.position.y = -thighLen;
      const shin = new THREE.Mesh(
        new THREE.CylinderGeometry(legR * 0.92, legR * 0.8, shinLen, 9),
        sweatMat
      );
      shin.position.y = -shinLen * 0.5;

      const sockAnkle = new THREE.Mesh(
        new THREE.CylinderGeometry(legR * 0.84, legR * 0.9, legH * 0.14, 8),
        sockMat
      );
      sockAnkle.position.set(0, -shinLen - legH * 0.02, 0);

      // Sculpted Grey Croc Clog (wide rounded toe-box, ventilation dots, heel strap & dark outsole at y=0.000!)
      const crocBody = new THREE.Mesh(
        new THREE.BoxGeometry(legR * 2.28, legH * 0.15, legR * 2.75),
        crocMat
      );
      crocBody.position.set(0, -shinLen - legH * 0.065, legR * 0.38);
      const crocToe = new THREE.Mesh(new THREE.SphereGeometry(legR * 1.12, 9, 8), crocMat);
      crocToe.scale.set(1.02, 0.58, 1.18);
      crocToe.position.set(0, -shinLen - legH * 0.072, legR * 1.48);
      const crocStrap = new THREE.Mesh(
        new THREE.TorusGeometry(legR * 1.02, 0.024, 5, 10, Math.PI),
        crocStrapMat
      );
      crocStrap.rotation.x = Math.PI * 0.58;
      crocStrap.rotation.z = Math.PI;
      crocStrap.position.set(0, -shinLen - legH * 0.045, -legR * 0.55);
      // Signature Croc ventilation holes across the upper vamp
      for (const [hx, hz] of [[-0.045, 1.25], [0.045, 1.25], [0, 1.62], [-0.05, 1.56], [0.05, 1.56]]) {
        const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.02, 6), crocHoleMat);
        hole.position.set(hx, -shinLen - legH * 0.012, legR * hz);
        shinPivot.add(hole);
      }
      const crocSole = new THREE.Mesh(
        new THREE.BoxGeometry(legR * 2.36, legH * 0.06, legR * 3.08),
        crocStrapMat
      );
      crocSole.position.set(0, -shinLen - legH * 0.11, legR * 0.46);

      shinPivot.add(shin, sockAnkle, crocBody, crocToe, crocStrap, crocSole);
      hip.add(shortLeg, frayedHem, cargoPocket, kneeJoint, shinPivot);
      hip.userData.shin = shinPivot;
      return hip;
    };
    leftLeg = buildMolemanLeg(-0.15);
    rightLeg = buildMolemanLeg(0.15);

    // Khaki cargo shorts pelvis seat
    const shortsSeat = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.24, 10), shortsMat);
    shortsSeat.position.set(0, 0.54, -0.03);
    body.add(shortsSeat);

    // Hunched dark charcoal zip fleece jacket torso
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.43, 0.86, 10), jacketMat);
    torso.position.set(0, 0.9, 0.07);
    torso.rotation.x = 0.28; // signature hunched street posture from photo 2
    const zipperLine = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.78, 0.04), crocStrapMat);
    zipperLine.position.set(0, 0.9, 0.44);
    zipperLine.rotation.x = 0.28;

    // Iconic Bright Yellow Draped Blanket / Shawl wrapped over shoulders & diagonally across chest (Photo 1!)
    const shawlMantle = new THREE.Mesh(
      new THREE.TorusGeometry(0.36, 0.125, 8, 14),
      shawlMat
    );
    shawlMantle.rotation.set(Math.PI / 2 + 0.24, 0.12, -0.18);
    shawlMantle.position.set(-0.04, 1.18, 0.16);

    const shawlShoulderL = new THREE.Mesh(new THREE.SphereGeometry(0.26, 9, 8), shawlMat);
    shawlShoulderL.scale.set(1.15, 0.95, 1.18);
    shawlShoulderL.position.set(-0.28, 1.12, 0.14);

    const shawlFrontDrape = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.68, 0.16), shawlMat);
    shawlFrontDrape.position.set(-0.1, 0.88, 0.39);
    shawlFrontDrape.rotation.set(0.24, 0.18, -0.24);

    const shawlSideFold = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.62, 7), shawlFoldMat);
    shawlSideFold.rotation.z = Math.PI + 0.18;
    shawlSideFold.position.set(-0.34, 0.78, 0.24);

    capeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.72, 0.1), shawlFoldMat);
    capeMesh.position.set(-0.02, 0.92, -0.26);
    capeMesh.rotation.x = 0.26;

    // Left Arm: Charcoal sleeve + rolled light-grey cuff + Blue Reusable "W" Walgreens Tote Bag! (Photo 2)
    leftArm = new THREE.Group();
    leftArm.position.set(-0.41, 1.09, 0.14);
    const lArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.105, 0.48, 8), jacketMat);
    lArmMesh.position.y = -0.21;
    const lCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.116, 0.116, 0.1, 8), cuffMat);
    lCuff.position.y = -0.43;
    const lHand = new THREE.Mesh(new THREE.SphereGeometry(0.082, 7, 7), weatheredSkin);
    lHand.position.y = -0.51;

    // Worn Sky-Blue Reusable Walgreens Tote Bag with red square + white 'W' motif!
    const toteGroup = new THREE.Group();
    toteGroup.position.set(-0.04, -0.78, 0.05);
    const toteMat = stdMat(0x3290c2, 0.82, 0.04);
    const toteStrapMat = stdMat(0x1f5f8b, 0.85, 0.04);
    const toteRedMat = stdMat(0xc81e1e, 0.72, 0.05);
    const toteWhiteMat = stdMat(0xf8fafc, 0.7, 0.05);
    const toteBag = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.36, 0.34), toteMat);
    const toteStuffing = new THREE.Mesh(new THREE.DodecahedronGeometry(0.13, 0), stdMat(0x525866, 0.9));
    toteStuffing.scale.set(0.85, 0.65, 1.15);
    toteStuffing.position.y = 0.19;
    // Handles connecting up to left hand
    [-0.07, 0.07].forEach((sz) => {
      const strap = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 5, 10, Math.PI), toteStrapMat);
      strap.rotation.y = Math.PI / 2;
      strap.position.set(0, 0.18, sz);
      toteGroup.add(strap);
    });
    // Red square patch + white 'W' strokes on outer face of the blue tote bag!
    const redPatch = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.19, 0.19), toteRedMat);
    redPatch.position.set(-0.122, -0.01, 0);
    [-0.048, 0, 0.048].forEach((wz, wi) => {
      const wBar = new THREE.Mesh(new THREE.BoxGeometry(0.026, wi === 1 ? 0.08 : 0.12, 0.024), toteWhiteMat);
      wBar.position.set(-0.125, wi === 1 ? -0.025 : -0.01, wz);
      wBar.rotation.x = wi === 0 ? 0.2 : wi === 2 ? -0.2 : 0;
      toteGroup.add(wBar);
    });
    const wBottom = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.024, 0.1), toteWhiteMat);
    wBottom.position.set(-0.125, -0.058, 0);
    toteGroup.add(toteBag, toteStuffing, redPatch, wBottom);
    leftArm.add(lArmMesh, lCuff, lHand, toteGroup);

    // Head: Weathered face (no glasses!), white/silver scruffy beard, dark navy beanie + red/tan tied headscarf (babushka)!
    headPivot = new THREE.Group();
    headPivot.position.set(0, 1.36, 0.27);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.295, 12, 12), weatheredSkin);
    addCharacterFace(headPivot, 0.295, { skinMat: weatheredSkin, browHex: 0xd1d5db, stern: true });

    // Short scruffy white-grey beard & mustache (Photos 1 & 2)
    const beardJaw = new THREE.Mesh(new THREE.DodecahedronGeometry(0.215, 1), beardMat);
    beardJaw.position.set(0, -0.15, 0.14);
    beardJaw.scale.set(1.18, 0.84, 0.88);
    const mustache = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.09), beardShadowMat);
    mustache.position.set(0, -0.065, 0.285);

    // Dark navy knit beanie underneath
    const beanieFront = new THREE.Mesh(
      new THREE.SphereGeometry(0.312, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
      navyBeanieMat
    );
    beanieFront.position.set(0, 0.03, 0.01);
    beanieFront.rotation.x = -0.14;
    const beanieRim = new THREE.Mesh(new THREE.TorusGeometry(0.292, 0.048, 7, 14), navyBeanieMat);
    beanieRim.rotation.x = Math.PI / 2 - 0.16;
    beanieRim.position.set(0, 0.075, 0.02);

    // Faded Crimson-Red & Tan/Khaki Headscarf (Babushka) wrapped over the navy beanie & knotted under his chin!
    const scarfHoodTan = new THREE.Mesh(
      new THREE.SphereGeometry(0.326, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.64),
      scarfTanMat
    );
    scarfHoodTan.position.set(0, 0.015, -0.035);
    scarfHoodTan.rotation.x = 0.22;

    const scarfBandRed = new THREE.Mesh(
      new THREE.CylinderGeometry(0.318, 0.322, 0.16, 12, 1, true),
      scarfRedMat
    );
    scarfBandRed.position.set(0, 0.04, -0.01);
    scarfBandRed.rotation.z = 0.05;
    scarfBandRed.rotation.x = 0.14;

    // Left & right headscarf cheek wraps meeting at the chin knot
    [-1, 1].forEach((side) => {
      const cheekWrap = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.34, 0.22), side < 0 ? scarfRedMat : scarfTanMat);
      cheekWrap.position.set(side * 0.255, -0.06, 0.04);
      cheekWrap.rotation.z = side * 0.32;
      cheekWrap.rotation.y = -side * 0.18;
      headPivot.add(cheekWrap);
    });
    const chinKnot = new THREE.Mesh(new THREE.SphereGeometry(0.085, 7, 7), scarfTanMat);
    chinKnot.position.set(0.02, -0.27, 0.12);
    // Two loose headscarf tails hanging down over his collar
    const tailA = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.28, 6), scarfTanMat);
    tailA.rotation.x = Math.PI - 0.2;
    tailA.rotation.z = -0.18;
    tailA.position.set(-0.04, -0.4, 0.13);
    const tailB = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.25, 6), scarfRedMat);
    tailB.rotation.x = Math.PI - 0.18;
    tailB.rotation.z = 0.22;
    tailB.position.set(0.07, -0.39, 0.14);

    headPivot.add(
      head,
      beardJaw,
      mustache,
      beanieFront,
      beanieRim,
      scarfHoodTan,
      scarfBandRed,
      chinKnot,
      tailA,
      tailB
    );

    // Right Arm (weaponPivot): Charcoal jacket sleeve + light-grey cuff + up-close melee wooden walking stick/cane!
    weaponPivot.position.set(0.43, 1.05, 0.18);
    const rArm = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.105, 0.46, 8), jacketMat);
    rArm.position.set(-0.03, -0.18, -0.02);
    const rCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.116, 0.116, 0.1, 8), cuffMat);
    rCuff.position.set(-0.03, -0.39, -0.02);
    const rHand = new THREE.Mesh(new THREE.SphereGeometry(0.082, 7, 7), weatheredSkin);
    rHand.position.set(-0.02, -0.46, 0.01);
    const caneShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.04, 1.26, 8), woodMat);
    caneShaft.position.y = -0.3;
    const brassTip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 0.16, 8), stdMat(0xd4a437, 0.36, 0.74));
    brassTip.position.y = -0.92;
    const caneHook = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.046, 7, 12, Math.PI), woodMat);
    caneHook.position.set(0, 0.33, 0.08);
    caneHook.rotation.y = Math.PI / 2;
    weaponPivot.add(rArm, rCuff, rHand, caneShaft, brassTip, caneHook);
    torsoPivot = torso;

    body.add(
      leftLeg,
      rightLeg,
      torso,
      zipperLine,
      shawlMantle,
      shawlShoulderL,
      shawlFrontDrape,
      shawlSideFold,
      capeMesh,
      leftArm,
      headPivot,
      weaponPivot
    );
  } else if (unitType.id === 'warthog') {
    // THE WARTHOG: really old, roundish, dead-serious scruffy brawler — GIANT bushy white beard, smoking a lit cigarette, grimy stained vest & filthy trash bag!
    const grimeShirtMat = stdMat(0x6e6a5c, 0.94, 0.04, 0x000000, 0, tex.scruffyCoat);
    const raggedVestMat = stdMat(0x3a3630, 0.92, 0.08, 0x000000, 0, tex.scruffyCoat);
    const dirtySkinMat = stdMat(0xd9ae82, 0.86);
    const whiteHairMat = stdMat(0xf1f5f9, 0.92);
    const whiteBeardMat = stdMat(0xeef2f6, 0.95);
    const trashMat = stdMat(0x16191d, 0.36, 0.24);

    ({ leftLeg, rightLeg } = makeLegs(stdMat(0x34322e, 0.94), bootMat, 0.52, 0.2, 0.14));

    // Really roundish heavy old-man belly in stained shirt + ragged vest flaps
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.6, 12, 12), grimeShirtMat);
    belly.scale.set(1.18, 0.98, 1.08);
    belly.position.y = 0.92;
    const stain = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), stdMat(0x6b4c28, 0.96));
    stain.position.set(0.1, 0.86, 0.54);
    stain.scale.set(1.1, 0.8, 0.25);
    [-0.35, 0.35].forEach((vx) => {
      const flap = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.78, 0.46), raggedVestMat);
      flap.position.set(vx, 0.98, 0.12);
      flap.rotation.z = vx < 0 ? 0.12 : -0.12;
      body.add(flap);
    });
    const sash = new THREE.Mesh(new THREE.TorusGeometry(0.57, 0.085, 7, 14), teamMat);
    sash.rotation.x = Math.PI / 2;
    sash.position.y = 0.9;

    leftArm = new THREE.Group();
    leftArm.position.set(-0.62, 1.18, 0.05);
    const lArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.58, 7), dirtySkinMat);
    lArmMesh.position.y = -0.22;
    const lRippedSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.17, 0.18, 7), raggedVestMat);
    lRippedSleeve.position.y = 0.02;
    leftArm.add(lArmMesh, lRippedSleeve);

    headPivot = new THREE.Group();
    headPivot.position.y = 1.58;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 12), dirtySkinMat);
    // Wild tangled old-man white hair tufts on sides & back!
    [[-0.35, 0.04, -0.02, 0.2], [0.35, 0.04, -0.02, 0.2], [-0.28, -0.08, -0.14, 0.17], [0.28, -0.08, -0.14, 0.17], [0, -0.02, -0.33, 0.2]].forEach(([hx, hy, hz, hr]) => {
      const tuft = new THREE.Mesh(new THREE.DodecahedronGeometry(hr, 0), whiteHairMat);
      tuft.position.set(hx, hy, hz);
      headPivot.add(tuft);
    });
    // GIANT bushy white beard cascading onto his chest + heavy serious white eyebrows!
    const beardUpper = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 1), whiteBeardMat);
    beardUpper.position.set(0, -0.22, 0.22);
    beardUpper.scale.set(1.38, 1.05, 0.95);
    const beardLower = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.46, 8), whiteBeardMat);
    beardLower.rotation.x = Math.PI;
    beardLower.position.set(0, -0.46, 0.25);
    const mustache = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.09, 0.12), whiteHairMat);
    mustache.position.set(0, -0.08, 0.33);
    const browL = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.065, 0.08), whiteHairMat);
    browL.position.set(-0.12, 0.13, 0.32);
    browL.rotation.z = -0.24;
    const browR = browL.clone();
    browR.position.x = 0.12;
    browR.rotation.z = 0.24;

    // Lit cigarette sticking out of the side of his mouth with glowing orange ember & smoke wisp!
    const cigGroup = new THREE.Group();
    cigGroup.position.set(0.13, -0.11, 0.35);
    cigGroup.rotation.set(0.12, 0.32, -0.08);
    const cigFilter = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.08, 6), stdMat(0xd9944e, 0.8));
    cigFilter.rotation.x = Math.PI / 2;
    cigFilter.position.z = 0.04;
    const cigPaper = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.18, 6), stdMat(0xf8fafc, 0.75));
    cigPaper.rotation.x = Math.PI / 2;
    cigPaper.position.z = 0.16;
    const cigEmber = new THREE.Mesh(
      new THREE.SphereGeometry(0.028, 6, 6),
      stdMat(0xff4500, 0.2, 0.0, 0xff5500, 2.2)
    );
    cigEmber.position.z = 0.26;
    const cigSmoke = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xcbd5e1, transparent: true, opacity: 0.45 })
    );
    cigSmoke.position.set(0.02, 0.12, 0.26);
    cigGroup.add(cigFilter, cigPaper, cigEmber, cigSmoke);
    root.userData.cigEmber = cigEmber;

    headPivot.add(head, beardUpper, beardLower, mustache, browL, browR, cigGroup);

    weaponPivot.position.set(0.65, 1.18, 0.16);
    const rArm = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.54, 7), dirtySkinMat);
    rArm.position.set(-0.04, -0.18, 0);
    const rRippedSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.17, 0.18, 7), raggedVestMat);
    rRippedSleeve.position.set(-0.04, 0.02, 0);
    // Filthy overstuffed Hefty garbage bag with tin cans & slime peeking out!
    const trashBag = new THREE.Mesh(new THREE.DodecahedronGeometry(0.4, 1), trashMat);
    trashBag.position.y = -0.12;
    const tie = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.16, 0.2, 7), stdMat(0xdc2626, 0.55));
    tie.position.y = 0.24;
    const junkCan = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.2, 8), stdMat(0x38bdf8, 0.3, 0.8));
    junkCan.position.set(0.24, 0.04, 0.16);
    junkCan.rotation.z = -0.5;
    const stinkCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 8, 8),
      stdMat(0x65a30d, 0.4, 0.1, 0x4d7c0f, 0.6)
    );
    stinkCore.position.set(0.16, 0.16, 0.16);
    weaponPivot.add(rArm, rRippedSleeve, trashBag, tie, junkCan, stinkCore);
    torsoPivot = belly;

    body.add(leftLeg, rightLeg, belly, stain, sash, leftArm, headPivot, weaponPivot);
  } else if (unitType.id === 'cart_charger') {
    // SHOPPING CART LARRY: detailed tubular chrome shopping cart with spiked front bumper, piled metallic cans & spinning wheels!
    const chromeMat = stdMat(0xdce6f0, 0.18, 0.9);
    const wireMat = new THREE.MeshStandardMaterial({
      color: 0xe2ecf5,
      metalness: 0.85,
      roughness: 0.22,
      wireframe: true,
    });
    const cartBasket = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.72, 1.48), wireMat);
    cartBasket.position.set(0, 0.78, 0.34);
    const cartBottom = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.08, 1.46), chromeMat);
    cartBottom.position.set(0, 0.42, 0.34);
    const cartRim = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.12, 1.54), teamMat);
    cartRim.position.set(0, 1.14, 0.34);
    const handleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.02, 8), stdMat(0xdc2626, 0.4));
    handleBar.rotation.z = Math.PI / 2;
    handleBar.position.set(0, 1.26, -0.44);

    // Badass spiked chrome bumper on the front of the cart!
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.16, 0.12), chromeMat);
    bumper.position.set(0, 0.48, 1.12);
    [-0.36, 0, 0.36].forEach((sx) => {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.34, 6), chromeMat);
      spike.rotation.x = Math.PI / 2;
      spike.position.set(sx, 0.48, 1.3);
      body.add(spike);
    });

    // Shiny cans rattling inside the cart!
    [
      [-0.22, 0.62, 0.55, 0xef4444],
      [0.2, 0.62, 0.42, 0x2563eb],
      [0.0, 0.72, 0.15, 0x22c55e],
    ].forEach(([cx, cy, cz, col]) => {
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.28, 8), stdMat(col, 0.2, 0.88));
      can.position.set(cx, cy, cz);
      can.rotation.z = 0.35;
      body.add(can);
    });

    // 4 Spinning Caster Wheels!
    [
      [-0.42, -0.25],
      [0.42, -0.25],
      [-0.42, 0.88],
      [0.42, 0.88],
    ].forEach(([wx, wz]) => {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.12, 10), darkMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.19, wz);
      body.add(wheel);
      wheels.push(wheel);
    });

    // Drifter Larry leaning into the charge behind the cart
    ({ leftLeg, rightLeg } = makeLegs(darkMat, bootMat, 0.58, 0.15, 0.1));
    leftLeg.position.z = -0.62;
    rightLeg.position.z = -0.62;

    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.82, 8), teamMat);
    torso.position.set(0, 1.0, -0.58);
    torso.rotation.x = 0.22;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), skinMat);
    head.position.set(0, 1.6, -0.52);
    const goggles = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.12, 0.12),
      stdMat(0xffd854, 0.15, 0.5, 0xffaa00, 0.65)
    );
    goggles.position.set(0, 1.63, -0.27);
    const beanie = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.36, 8), accentMat);
    beanie.position.set(0, 1.88, -0.54);
    const beard = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.36, 7), stdMat(0x5b4636, 0.88));
    beard.rotation.x = Math.PI;
    beard.position.set(0, 1.4, -0.3);

    body.add(
      cartBasket, cartBottom, cartRim, handleBar, bumper,
      leftLeg, rightLeg, torso, head, goggles, beanie, beard
    );
  } else if (unitType.id === 'cardboard_prophet') {
    // CARDBOARD PROPHET: corrugated "THE END IS NEAR" sandwich board, gleaming chrome tin-foil hat & glowing plasma staff!
    const boardMat = stdMat(0xffffff, 0.88, 0.04, 0x000000, 0, tex.prophetSign);
    const foilMat = stdMat(0xe8f2ff, 0.12, 0.96);
    ({ leftLeg, rightLeg } = makeLegs(darkMat, bootMat, 0.62, 0.14, 0.1));

    const frontBoard = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.02, 0.09), boardMat);
    frontBoard.position.set(0, 1.06, 0.3);
    const backBoard = frontBoard.clone();
    backBoard.position.z = -0.3;
    backBoard.rotation.y = Math.PI;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.15, 0.68), teamMat);
    trim.position.y = 1.54;
    headPivot = new THREE.Group();
    headPivot.position.y = 1.8;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 12, 12), skinMat);
    addCharacterFace(headPivot, 0.27, { skinMat, browHex: 0x4b3b2c });
    const foilHat = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.62, 6), foilMat);
    foilHat.position.y = 0.46;
    headPivot.add(head, foilHat);

    weaponPivot.position.set(0.52, 1.18, 0.16);
    const signStick = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 1.52, 7), woodMat);
    const orb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.24, 0),
      stdMat(0x70f8ff, 0.1, 0.25, 0x38bdf8, 1.85)
    );
    orb.position.y = 0.84;
    const orbRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.34, 0.03, 6, 16),
      stdMat(0x38bdf8, 0.2, 0.5, 0x0ea5e9, 1.3)
    );
    orbRing.position.y = 0.84;
    weaponPivot.add(signStick, orb, orbRing);
    root.userData.prophetOrb = orb;
    root.userData.prophetRing = orbRing;

    body.add(leftLeg, rightLeg, frontBoard, backBoard, trim, headPivot, weaponPivot);
  } else if (unitType.id === 'alley_medic') {
    // SOCIAL WORKER: city outreach blazer/vest, ID badge lanyard, clipboard in left hand, Narcan & Band-Aid med-pack!
    const blazerMat = stdMat(0x1e3a5f, 0.7);
    const shirtMat = stdMat(0xf8fafc, 0.65);
    const crossMat = stdMat(0x22c55e, 0.2, 0.2, 0x22c55e, 1.4);
    const redCrossMat = stdMat(0xef4444, 0.35, 0.1, 0xdc2626, 0.45);
    const boardMat = stdMat(0xa16207, 0.8);

    ({ leftLeg, rightLeg } = makeLegs(darkMat, bootMat, 0.62, 0.14, 0.1));
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.9, 10), blazerMat);
    torso.position.y = 1.04;
    const lanyard = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 0.06), shirtMat);
    lanyard.position.set(0.08, 1.16, 0.36);

    leftArm = new THREE.Group();
    leftArm.position.set(-0.4, 1.32, 0.08);
    const lArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.075, 0.5, 7), blazerMat);
    lArmMesh.position.y = -0.22;
    const clipboard = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.05), boardMat);
    clipboard.position.set(0, -0.34, 0.2);
    clipboard.rotation.x = -0.5;
    const paper = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.34, 0.06), shirtMat);
    paper.position.set(0, -0.34, 0.21);
    paper.rotation.x = -0.5;
    leftArm.add(lArmMesh, clipboard, paper);

    headPivot = new THREE.Group();
    headPivot.position.y = 1.74;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 12, 12), skinMat);
    addCharacterFace(headPivot, 0.27, { skinMat, browHex: 0x3f2a1d });
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.29, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), stdMat(0x3f2a1d, 0.8));
    hair.position.y = 0.04;
    const glasses = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.1, 0.08), darkMat);
    glasses.position.set(0, 0.02, 0.25);
    headPivot.add(head, hair, glasses);

    const medpack = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.52, 0.28), shirtMat);
    medpack.position.set(0, 1.14, -0.38);
    const packCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.06), redCrossMat);
    packCrossH.position.set(0, 1.14, -0.53);
    const packCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.06), redCrossMat);
    packCrossV.position.set(0, 1.14, -0.53);

    weaponPivot.position.set(0.46, 1.24, 0.14);
    const rArm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.075, 0.48, 7), blazerMat);
    rArm.position.set(-0.03, -0.2, 0);
    const kit = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.18), crossMat);
    kit.position.set(0, -0.44, 0.14);
    weaponPivot.add(rArm, kit);
    torsoPivot = torso;

    body.add(leftLeg, rightLeg, torso, lanyard, leftArm, headPivot, medpack, packCrossH, packCrossV, weaponPivot);
  } else if (unitType.isHero) {
    // CLEAN, ULTRA-DETAILED, INSTANTLY RECOGNIZABLE ROOMMATE HEROES (Zero noisy fantasy clutter or blinding halos!)
    const scale = unitType.id === 'matt_kelly' || unitType.id === 'rival_boss' ? 1.24 : 1.18;
    body.scale.setScalar(scale);

    // Per-hero clean outfit materials (tailored to each real-life character so their role is obvious at a glance!)
    let pantsMat = darkMat;
    let shoeMat = bootMat;
    let torsoMat = teamMat;
    let sleeveMat = teamMat;
    let handMat = skinMat;

    if (unitType.id === 'jason_schmidt') {
      // Navy blue aircraft mechanic coveralls
      pantsMat = stdMat(0x1d3557, 0.78);
      torsoMat = stdMat(0x1d3557, 0.78);
      sleeveMat = stdMat(0x1d3557, 0.78);
      shoeMat = stdMat(0x27201a, 0.85);
    } else if (unitType.id === 'matt_kelly') {
      // Royal crimson Taco King tunic
      pantsMat = stdMat(0x2b1d1d, 0.82);
      torsoMat = stdMat(0xb91c1c, 0.52);
      sleeveMat = stdMat(0xb91c1c, 0.52);
      shoeMat = stdMat(0x3f2718, 0.7);
    } else if (unitType.id === 'tyler_pitterle') {
      // Charcoal skater hoodie + baggy olive cargo pants + black/white skate shoes
      pantsMat = stdMat(0x4b5544, 0.86);
      torsoMat = stdMat(0x2f3746, 0.85);
      sleeveMat = stdMat(0x2f3746, 0.85);
      shoeMat = stdMat(0x111318, 0.65);
    } else if (unitType.id === 'andrew_holcomb') {
      // Navy BART janitor uniform + bright yellow rubber cleaning gloves
      pantsMat = stdMat(0x162b47, 0.8);
      torsoMat = stdMat(0x162b47, 0.8);
      sleeveMat = stdMat(0x162b47, 0.8);
      handMat = stdMat(0xfacc15, 0.32, 0.08);
    } else if (unitType.id === 'dan_biggle') {
      // Crisp white IT button-down shirt + khaki pants
      pantsMat = stdMat(0xb59c78, 0.85);
      torsoMat = stdMat(0xf1f5f9, 0.75);
      sleeveMat = stdMat(0xf1f5f9, 0.75);
      shoeMat = stdMat(0x3b2a1d, 0.75);
    } else {
      // Rival Boss (Big Tony)
      pantsMat = stdMat(0x1f191a, 0.8);
      torsoMat = stdMat(0x7f1d1d, 0.65);
      sleeveMat = stdMat(0x7f1d1d, 0.65);
    }

    ({ leftLeg, rightLeg } = makeLegs(pantsMat, shoeMat, 0.82, 0.18, 0.14));

    const jacket = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.35, 0.94, 12), torsoMat);
    jacket.position.y = 1.28;
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.12, 12), stdMat(0x1b1d22, 0.55));
    belt.position.y = 0.86;

    // Articulated Left Arm with rounded shoulder cap & sculpted forearm
    leftArm = new THREE.Group();
    leftArm.position.set(-0.5, 1.58, 0.04);
    const lShoulder = new THREE.Mesh(new THREE.SphereGeometry(0.135, 9, 9), sleeveMat);
    const lArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.095, 0.62, 9), sleeveMat);
    lArmMesh.position.y = -0.3;
    const lHand = new THREE.Mesh(new THREE.SphereGeometry(0.112, 9, 9), handMat);
    lHand.position.y = -0.62;
    leftArm.add(lShoulder, lArmMesh, lHand);

    headPivot = new THREE.Group();
    headPivot.position.y = 2.02;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.31, 14, 14), skinMat);
    addCharacterFace(headPivot, 0.31, {
      skinMat,
      noEyes: unitType.id === 'tyler_pitterle',
      stern: unitType.id === 'rival_boss' || unitType.id === 'jason_schmidt',
    });
    headPivot.add(head);

    // Articulated Right Arm / Weapon Pivot with rounded shoulder cap
    weaponPivot.position.set(0.54, 1.58, 0.08);
    const rShoulder = new THREE.Mesh(new THREE.SphereGeometry(0.135, 9, 9), sleeveMat);
    rShoulder.position.set(-0.04, 0, 0);
    const rArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.095, 0.6, 9), sleeveMat);
    rArmMesh.position.set(-0.04, -0.26, 0);
    const rHand = new THREE.Mesh(new THREE.SphereGeometry(0.112, 9, 9), handMat);
    rHand.position.set(-0.04, -0.58, 0);
    weaponPivot.add(rShoulder, rArmMesh, rHand);

    if (unitType.id === 'jason_schmidt') {
      // === JASON SCHMIDT — DRUNK AIRCRAFT MECHANIC ===
      // Crisp coveralls front zipper + white chest name patch + utility tool belt pouches
      const zipper = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.88, 0.04), metalMat);
      zipper.position.set(0, 1.3, 0.39);
      const namePatch = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, 0.04), stdMat(0xf8fafc, 0.7));
      namePatch.position.set(-0.16, 1.5, 0.39);
      const redStripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.03, 0.05), stdMat(0xdc2626, 0.6));
      redStripe.position.set(-0.16, 1.5, 0.4);
      const pouchL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.14), stdMat(0x5c3d22, 0.8));
      pouchL.position.set(-0.34, 0.86, 0.14);
      const pouchR = pouchL.clone();
      pouchR.position.x = 0.34;
      body.add(zipper, namePatch, redStripe, pouchL, pouchR);

      // Crooked mechanic cap + BIG BRIGHT YELLOW AIRPORT TARMAC EAR-DEFENDERS!
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.33, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.54), stdMat(0x0f172a, 0.72));
      cap.position.y = 0.07;
      cap.rotation.z = 0.14;
      const brim = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.05, 0.36), stdMat(0x0f172a, 0.65));
      brim.position.set(0.04, 0.09, 0.3);
      brim.rotation.set(0.12, 0, 0.14);
      const earBand = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.04, 6, 14, Math.PI), stdMat(0x111318, 0.5));
      earBand.position.y = 0.08;
      headPivot.add(cap, brim, earBand);
      [-0.37, 0.37].forEach((ex) => {
        const muff = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.14, 12), stdMat(0xfacc15, 0.28, 0.15));
        muff.rotation.z = Math.PI / 2;
        muff.position.set(ex, 0.04, 0);
        headPivot.add(muff);
      });

      // Classic Green 40oz Tallboy Beer Bottle in brown paper bag sleeve (left hand!)
      const tallboy = new THREE.Group();
      const bagSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.34, 10), stdMat(0xa47545, 0.92));
      const bNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.1, 0.24, 10), stdMat(0x16a34a, 0.14, 0.2));
      bNeck.position.y = 0.26;
      const bCap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 8), stdMat(0xfacc15, 0.3, 0.8));
      bCap.position.y = 0.39;
      tallboy.add(bagSleeve, bNeck, bCap);
      tallboy.position.set(0, -0.56, 0.18);
      tallboy.rotation.x = 0.3;
      leftArm.add(tallboy);

      // HUGE, UNMISTAKABLE CHROME OPEN-END AIRCRAFT TORQUE WRENCH (right hand!)
      const chromeMat = stdMat(0xe2e8f0, 0.14, 0.92);
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.65, 0.1), chromeMat);
      shaft.position.y = 0.68;
      const jawHead = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.1, 8, 14, Math.PI * 1.38), chromeMat);
      jawHead.position.y = 1.62;
      jawHead.rotation.z = -Math.PI * 0.19;
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.48, 8), stdMat(0xef4444, 0.45));
      grip.position.y = -0.05;
      weaponPivot.add(shaft, jawHead, grip);

    } else if (unitType.id === 'matt_kelly') {
      // === MATT KELLY — THE TACO KING ===
      // Royal Gold King's Sash + Crisp Ermine-Trimmed Crimson King's Cape!
      const goldMat = stdMat(0xfbbf24, 0.2, 0.88);
      const ermineMat = stdMat(0xf8fafc, 0.85);
      const sash = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.16, 0.56), goldMat);
      sash.position.set(0, 1.34, 0.05);
      sash.rotation.z = 0.52;
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.48, 0.18, 12), ermineMat);
      collar.position.y = 1.74;
      capeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.28, 0.1), stdMat(0x991b1b, 0.65));
      capeMesh.position.set(0, 1.12, -0.38);
      capeMesh.rotation.x = 0.2;
      const capeTrim = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.16, 0.12), ermineMat);
      capeTrim.position.y = -0.58;
      capeMesh.add(capeTrim);
      body.add(sash, collar, capeMesh);

      // BIG, UNMISTAKABLE 5-POINT GOLDEN KING'S CROWN WITH RUBY JEWELS!
      const crownBase = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.34, 0.26, 12), goldMat);
      crownBase.position.y = 0.3;
      headPivot.add(crownBase);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const pt = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 4), goldMat);
        pt.position.set(Math.cos(ang) * 0.31, 0.56, Math.sin(ang) * 0.31);
        const jewel = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), stdMat(i % 2 === 0 ? 0xef4444 : 0x22c55e, 0.2, 0.3));
        jewel.position.set(Math.cos(ang) * 0.31, 0.74, Math.sin(ang) * 0.31);
        headPivot.add(pt, jewel);
      }

      // GIANT, SUPER-DETAILED 3D HARD-SHELL TACO HELD HIGH IN RIGHT HAND!
      const tacoGroup = new THREE.Group();
      const shellMat = stdMat(0xf59e0b, 0.78);
      const shellL = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.12, 14, 1, false, 0, Math.PI), shellMat);
      shellL.rotation.z = Math.PI / 2;
      shellL.position.x = -0.16;
      const shellR = shellL.clone();
      shellR.position.x = 0.16;
      const shellBase = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.92), shellMat);
      shellBase.position.y = 0.04;
      const beef = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.86), stdMat(0x5c3317, 0.92));
      beef.position.y = 0.18;
      const lettuce = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.9), stdMat(0x22c55e, 0.78));
      lettuce.position.y = 0.34;
      const cheese = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.84), stdMat(0xfde047, 0.7));
      cheese.position.y = 0.44;
      [-0.26, 0, 0.26].forEach((tz) => {
        const tomato = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.14), stdMat(0xef4444, 0.45));
        tomato.position.set(0, 0.5, tz);
        tacoGroup.add(tomato);
      });
      tacoGroup.add(shellL, shellR, shellBase, beef, lettuce, cheese);
      tacoGroup.position.set(0.05, 0.62, 0.25);
      tacoGroup.rotation.set(0.25, 0.35, 0);
      weaponPivot.add(tacoGroup);

      // Golden Royal Taco Scepter in left hand!
      const scepter = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.15, 8), goldMat);
      scepter.position.set(0, -0.3, 0.25);
      scepter.rotation.x = 0.7;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), stdMat(0xef4444, 0.25, 0.5));
      orb.position.set(0, 0.1, 0.65);
      leftArm.add(scepter, orb);

    } else if (unitType.id === 'tyler_pitterle') {
      // === TYLER PITTERLE — SKETCHY CIGARETTE-SMOKING SKATEBOARDER ===
      // Pullover hoodie kangaroo pocket + hood draped behind neck
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.24, 0.12), stdMat(0x222834, 0.88));
      pocket.position.set(0, 1.04, 0.35);
      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.28, 0.32), stdMat(0x222834, 0.88));
      hood.position.set(0, 1.72, -0.26);
      body.add(pocket, hood);

      // Backward Flat-Brim Skater Cap + Dark Sunglasses + UNMISTAKABLE LIT CIGARETTE!
      const capTop = new THREE.Mesh(new THREE.SphereGeometry(0.33, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56), stdMat(0x111827, 0.75));
      capTop.position.y = 0.08;
      const backBrim = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.38), stdMat(0xf97316, 0.65));
      backBrim.position.set(0, 0.1, -0.32); // worn backwards!
      const shades = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.12, 0.12), stdMat(0x050507, 0.12, 0.88));
      shades.position.set(0, 0.02, 0.28);

      const cigGroup = new THREE.Group();
      cigGroup.position.set(0.12, -0.1, 0.29);
      cigGroup.rotation.set(0.12, 0.3, 0);
      const filter = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.11, 6), stdMat(0xd97706, 0.8));
      filter.rotation.x = Math.PI / 2;
      const paper = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.28, 6), stdMat(0xffffff, 0.85));
      paper.rotation.x = Math.PI / 2;
      paper.position.z = 0.18;
      const ember = new THREE.Mesh(
        new THREE.SphereGeometry(0.038, 6, 6),
        stdMat(0xff6b2b, 0.2, 0.1, 0xff4500, 2.0)
      );
      ember.position.z = 0.33;
      cigGroup.add(filter, paper, ember);
      headPivot.add(capTop, backBrim, shades, cigGroup);
      root.userData.cigEmber = ember;

      // BIG, SUPER-DETAILED, UNMISTAKABLE 3D SKATEBOARD UNDERFOOT!
      const boardGroup = new THREE.Group();
      boardGroup.position.y = 0.18;
      const deckTop = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.07, 1.85), stdMat(0x18181b, 0.95));
      const deckGraphic = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.05, 1.8), stdMat(0xf97316, 0.4));
      deckGraphic.position.y = -0.05;
      const deckStripe = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.04, 0.45), stdMat(0x06b6d4, 0.4));
      deckStripe.position.y = 0.02;
      const nose = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.07, 0.36), stdMat(0x18181b, 0.95));
      nose.position.set(0, 0.07, 1.04);
      nose.rotation.x = -0.38;
      const tail = nose.clone();
      tail.position.z = -1.04;
      tail.rotation.x = 0.38;
      boardGroup.add(deckTop, deckGraphic, deckStripe, nose, tail);
      // Metal trucks + 4 bright neon-yellow spinning urethane wheels!
      [0.58, -0.58].forEach((tz) => {
        const truck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.68, 6), metalMat);
        truck.rotation.z = Math.PI / 2;
        truck.position.set(0, -0.12, tz);
        boardGroup.add(truck);
      });
      [[-0.32, 0.58], [0.32, 0.58], [-0.32, -0.58], [0.32, -0.58]].forEach(([wx, wz]) => {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.11, 10), stdMat(0xfef08a, 0.32));
        w.rotation.z = Math.PI / 2;
        w.position.set(wx, -0.12, wz);
        boardGroup.add(w);
        wheels.push(w);
      });
      body.add(boardGroup);
      root.userData.boardGroup = boardGroup;
      leftLeg.position.y += 0.22;
      rightLeg.position.y += 0.22;
      leftLeg.position.z = 0.28;
      rightLeg.position.z = -0.28;

      // Clean silver skater crowbar / rail-bar in right hand
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.25, 8), metalMat);
      bar.position.y = 0.55;
      const hook = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.05, 6, 10, Math.PI), stdMat(0xf97316, 0.35));
      hook.position.set(0, 1.18, 0.1);
      hook.rotation.y = Math.PI / 2;
      weaponPivot.add(bar, hook);

    } else if (unitType.id === 'andrew_holcomb') {
      // === ANDREW HOLCOMB — BART STATION JANITOR ===
      // Crisp Neon Lime-Yellow High-Vis Safety Vest with Silver Reflective Stripes!
      const vestMat = stdMat(0xbef264, 0.35, 0.08);
      const reflMat = stdMat(0xe2e8f0, 0.2, 0.85);
      const vest = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.39, 0.72, 12), vestMat);
      vest.position.y = 1.32;
      const stripe1 = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.44, 0.09, 12), reflMat);
      stripe1.position.y = 1.46;
      const stripe2 = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.41, 0.09, 12), reflMat);
      stripe2.position.y = 1.15;
      body.add(vest, stripe1, stripe2);

      // Classic BART Work Cap with bright cyan BART emblem
      const capCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.31, 0.2, 12), stdMat(0x0f294a, 0.6));
      capCrown.position.y = 0.24;
      const capBrim = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.34), stdMat(0x111318, 0.4));
      capBrim.position.set(0, 0.16, 0.28);
      const badge = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.06), stdMat(0x38bdf8, 0.25, 0.5));
      badge.position.set(0, 0.24, 0.33);
      headPivot.add(capCrown, capBrim, badge);

      // Classic Yellow Janitor Mop Bucket carried in left hand!
      const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.38, 10), stdMat(0xfacc15, 0.4));
      bucket.position.set(-0.08, -0.78, 0.08);
      leftArm.add(bucket);

      // GIANT, UNMISTAKABLE RED-RUBBER TOILET PLUNGER (right hand!)
      const plungerStick = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 1.58, 8), woodMat);
      plungerStick.position.y = 0.68;
      const rubberCup = new THREE.Mesh(
        new THREE.SphereGeometry(0.36, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.64),
        stdMat(0xdc2626, 0.45, 0.05)
      );
      rubberCup.rotation.x = Math.PI;
      rubberCup.position.y = 1.68;
      const cupRim = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.055, 8, 16), stdMat(0xb91c1c, 0.52));
      cupRim.rotation.x = Math.PI / 2;
      cupRim.position.y = 1.78;
      weaponPivot.add(plungerStick, rubberCup, cupRim);

    } else if (unitType.id === 'dan_biggle') {
      // === DANIEL BIGGLE — KAISER PERMANENTE COMPUTER SUPER-NERD ===
      // Black clip-on tie + Kaiser blue ID badge + shirt pocket protector with pens!
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.54, 0.04), stdMat(0x111318, 0.65));
      tie.position.set(0, 1.32, 0.4);
      const badge = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.04), stdMat(0x0284c7, 0.35));
      badge.position.set(0.18, 1.24, 0.4);
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.05), stdMat(0x334155, 0.7));
      pocket.position.set(-0.18, 1.48, 0.39);
      const pen1 = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.12, 6), stdMat(0xef4444, 0.5));
      pen1.position.set(-0.21, 1.58, 0.4);
      const pen2 = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.12, 6), stdMat(0x2563eb, 0.5));
      pen2.position.set(-0.15, 1.58, 0.4);
      body.add(tie, badge, pocket, pen1, pen2);

      // Neat side-part hair + BIG THICK BLACK NERD GLASSES WITH WHITE TAPE BRIDGE + IT HEADSET!
      const hair = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.2, 0.56), stdMat(0x2d2219, 0.82));
      hair.position.y = 0.26;
      const glasses = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.2, 0.12), stdMat(0x111318, 0.3));
      glasses.position.set(0, 0.04, 0.28);
      const lensL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.13, 0.135), stdMat(0xbae6fd, 0.15, 0.3));
      lensL.position.set(-0.13, 0.04, 0.285);
      const lensR = lensL.clone();
      lensR.position.x = 0.13;
      const tapeBridge = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.145), stdMat(0xffffff, 0.85));
      tapeBridge.position.set(0, 0.05, 0.285);
      [-0.33, 0.33].forEach((ex) => {
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 8), stdMat(0x1f2937, 0.4, 0.5));
        cup.rotation.z = Math.PI / 2;
        cup.position.set(ex, 0.04, 0);
        headPivot.add(cup);
      });
      headPivot.add(hair, glasses, lensL, lensR, tapeBridge);

      // Crisp Open Silver Laptop with Glowing Blue Screen (left hand!)
      const laptopBase = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.06, 0.4), metalMat);
      laptopBase.position.set(-0.04, -0.46, 0.28);
      const laptopScreen = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 0.38, 0.04),
        stdMat(0x38bdf8, 0.15, 0.2, 0x0ea5e9, 0.9)
      );
      laptopScreen.position.set(-0.04, -0.28, 0.1);
      laptopScreen.rotation.x = -0.22;
      leftArm.add(laptopBase, laptopScreen);

      // Detailed Full-Size Mechanical Keyboard swung as his weapon (right hand!)
      const kbBody = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.18, 0.1), stdMat(0x1e293b, 0.4, 0.4));
      kbBody.position.y = 0.72;
      const kbKeys = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.04, 0.12), stdMat(0x38bdf8, 0.3, 0.2, 0x0284c7, 0.6));
      kbKeys.position.y = 0.72;
      const kbGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.35, 8), darkMat);
      kbGrip.position.y = 0.02;
      weaponPivot.add(kbGrip, kbBody, kbKeys);

    } else {
      // Rival Boss (Big Tony) — clean heavy dark silhouette
      const beanie = new THREE.Mesh(new THREE.SphereGeometry(0.33, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), stdMat(0x111318, 0.75));
      beanie.position.y = 0.08;
      headPivot.add(beanie);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 1.55, 8), darkMat);
      shaft.position.y = 0.55;
      const mace = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), stdMat(0xdc2626, 0.35, 0.6));
      mace.position.y = 1.38;
      weaponPivot.add(shaft, mace);
    }
    torsoPivot = jacket;

    body.add(leftLeg, rightLeg, jacket, belt, leftArm, headPivot, weaponPivot);
  } else if (unitType.category === 'creep') {
    if (
      unitType.id === 'alley_beggar' ||
      unitType.id === 'alley_junkie' ||
      unitType.id === 'scrappy_tweaker' ||
      unitType.id === 'skid_row_king'
    ) {
      // Neutral street NPCs: easy sidewalk beggars/junkies + tougher scrappy center-camp tweakers & Skid Row King!
      const isBeggar = unitType.id === 'alley_beggar';
      const isTweaker = unitType.id === 'scrappy_tweaker';
      const isKing = unitType.id === 'skid_row_king';
      const coatMat = stdMat(isKing ? 0x581c87 : isTweaker ? 0x7f1d1d : isBeggar ? 0x6b5a45 : 0x4b5563, 0.88);
      const pantsMat = stdMat(isKing ? 0x1e1b24 : isTweaker ? 0x1f2937 : isBeggar ? 0x3f3b36 : 0x263242, 0.86);
      const shoeMat = stdMat(isKing ? 0xd97706 : isTweaker ? 0xb91c1c : isBeggar ? 0x292524 : 0x991b1b, 0.75);
      ({ leftLeg, rightLeg } = makeLegs(pantsMat, shoeMat, 0.72, 0.16, 0.12));

      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.34, 0.84, 10), coatMat);
      torso.position.y = 1.12;
      if (!isBeggar && !isKing) torso.rotation.x = isTweaker ? 0.24 : 0.18; // twitchy hunched forward posture!

      leftArm = new THREE.Group();
      leftArm.position.set(-0.42, 1.38, 0.05);
      const lArm = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.56, 7), coatMat);
      lArm.position.y = -0.26;
      leftArm.add(lArm);

      headPivot = new THREE.Group();
      headPivot.position.set(0, 1.78, isBeggar || isKing ? 0 : 0.08);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 12, 12), skinMat);
      addCharacterFace(headPivot, 0.27, { skinMat, stern: !isBeggar });
      headPivot.add(head);

      weaponPivot.position.set(0.44, 1.38, 0.08);
      const rArm = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.56, 7), coatMat);
      rArm.position.y = -0.26;
      weaponPivot.add(rArm);

      if (isBeggar) {
        // Wool knit beanie + cardboard "SPARE CHANGE" sign + shaking change cup!
        const beanie = new THREE.Mesh(
          new THREE.SphereGeometry(0.29, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
          stdMat(0x9a3412, 0.9)
        );
        beanie.position.y = 0.06;
        headPivot.add(beanie);
        const sign = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.48, 0.05), stdMat(0xb88b58, 0.92, 0, 0, 0, tex.prophetSign));
        sign.position.set(0, -0.34, 0.24);
        leftArm.add(sign);
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.08, 0.2, 8), stdMat(0xe2e8f0, 0.5));
        cup.position.set(0, -0.52, 0.16);
        weaponPivot.add(cup);
      } else if (isKing) {
        // Skid Row King: battered golden cardboard crown + ragged cape-shoulders + heavy rebar crowbar!
        const crownMat = stdMat(0xf59e0b, 0.35, 0.65);
        const crownBand = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.25, 0.16, 8), crownMat);
        crownBand.position.y = 0.24;
        headPivot.add(crownBand);
        for (let ci = 0; ci < 5; ci++) {
          const ang = (ci / 5) * Math.PI * 2;
          const spike = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.18, 4), crownMat);
          spike.position.set(Math.cos(ang) * 0.22, 0.38, Math.sin(ang) * 0.22);
          headPivot.add(spike);
        }
        const rebar = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.05, 1.35, 8), stdMat(0xd97706, 0.35, 0.78));
        rebar.position.set(0, 0.25, 0.1);
        rebar.rotation.x = 0.32;
        weaponPivot.add(rebar);
        body.scale.setScalar(1.34);
      } else {
        // Pulled-up tattered hood + bent copper/rebar pipe!
        const hood = new THREE.Mesh(
          new THREE.SphereGeometry(0.32, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.66),
          stdMat(isTweaker ? 0x450a0a : 0x374151, 0.9)
        );
        hood.position.set(0, 0.04, -0.04);
        headPivot.add(hood);
        const pipe = new THREE.Mesh(
          new THREE.CylinderGeometry(0.045, 0.045, isTweaker ? 1.1 : 0.95, 7),
          stdMat(isTweaker ? 0xd97706 : 0xb45309, 0.38, 0.72)
        );
        pipe.position.set(0, 0.18, 0.08);
        pipe.rotation.x = 0.35;
        weaponPivot.add(pipe);
        if (isTweaker) body.scale.setScalar(1.12);
      }
      torsoPivot = torso;
      body.add(leftLeg, rightLeg, torso, leftArm, headPivot, weaponPivot);
    } else if (unitType.id === 'stray_hound') {
      // Fierce articulated 4-legged Alley Hound with galloping front/hind legs, snapping head & wagging tail!
      const furMat = stdMat(0x524438, 0.86);
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.48, 1.24), furMat);
      torso.position.y = 0.68;

      leftLeg = new THREE.Group();
      leftLeg.position.set(0, 0.56, 0.42);
      [-0.22, 0.22].forEach((lx) => {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.068, 0.56, 7), furMat);
        leg.position.set(lx, -0.28, 0);
        const paw = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.1, 0.22), darkMat);
        paw.position.set(lx, -0.52, 0.05);
        leftLeg.add(leg, paw);
      });

      rightLeg = new THREE.Group();
      rightLeg.position.set(0, 0.56, -0.42);
      [-0.22, 0.22].forEach((lx) => {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.56, 7), furMat);
        leg.position.set(lx, -0.28, 0);
        const paw = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.1, 0.22), darkMat);
        paw.position.set(lx, -0.52, 0.05);
        rightLeg.add(leg, paw);
      });

      headPivot = new THREE.Group();
      headPivot.position.set(0, 0.92, 0.64);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.38, 0.52), furMat);
      head.position.z = 0.08;
      const snout = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.3), darkMat);
      snout.position.set(0, -0.08, 0.38);
      const eyeMat = stdMat(0xffd44d, 0.1, 0.1, 0xffaa00, 1.8);
      [-0.12, 0.12].forEach((ex) => {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.24, 5), furMat);
        ear.position.set(ex * 1.4, 0.28, 0.0);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), eyeMat);
        eye.position.set(ex, 0.06, 0.33);
        headPivot.add(ear, eye);
      });
      headPivot.add(head, snout);

      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.055, 6, 12), stdMat(0xdc2626, 0.45));
      collar.position.set(0, 0.82, 0.44);
      const tailPivot = new THREE.Group();
      tailPivot.position.set(0, 0.78, -0.62);
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.075, 0.52, 6), furMat);
      tail.position.set(0, 0.16, -0.18);
      tail.rotation.x = -0.78;
      tailPivot.add(tail);
      root.userData.dogTail = tailPivot;
      torsoPivot = torso;
      body.add(torso, leftLeg, rightLeg, headPivot, collar, tailPivot);
    } else {
      // DUMPSTER KING: towering corrugated-metal trash golem with hinged chomping lid, glowing furnace eyes & crushing arms!
      const dumpMat = stdMat(0x286648, 0.48, 0.55, 0x000000, 0, tex.corrugated);
      const sludgeMat = stdMat(0x84cc16, 0.2, 0.1, 0x65a30d, 1.5);
      ({ leftLeg, rightLeg } = makeLegs(darkMat, metalMat, 0.68, 0.36, 0.2));
      const bin = new THREE.Mesh(new THREE.BoxGeometry(1.44, 1.42, 1.16), dumpMat);
      bin.position.y = 1.38;
      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 2.09, -0.58);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.18, 1.24), darkMat);
      lid.position.set(0, 0.09, 0.58);
      lidPivot.rotation.x = -0.26;
      lidPivot.add(lid);
      root.userData.lidPivot = lidPivot;
      const eyes = new THREE.Mesh(
        new THREE.BoxGeometry(0.72, 0.2, 0.14),
        stdMat(0xffe066, 0.1, 0.1, 0xffaa00, 2.2)
      );
      eyes.position.set(0, 1.78, 0.58);
      const sludge = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), sludgeMat);
      sludge.position.set(0.35, 2.02, 0.2);

      // Massive articulated crushing arms!
      leftArm = new THREE.Group();
      leftArm.position.set(-0.92, 1.62, 0.12);
      const lArm = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.05, 0.38), dumpMat);
      lArm.position.y = -0.32;
      leftArm.add(lArm);
      weaponPivot.position.set(0.92, 1.62, 0.12);
      const rArm = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.1, 0.4), dumpMat);
      rArm.position.y = -0.32;
      weaponPivot.add(rArm);
      torsoPivot = bin;

      body.add(leftLeg, rightLeg, bin, lidPivot, eyes, sludge, leftArm, weaponPivot);
    }
  } else if (unitType.isWorker) {
    // CAN COLLECTOR — Iconic Skid Row Traffic-Cone Weirdo (consistent across all Can Collectors!)
    const wSkin = stdMat(0xe8b992, 0.78, 0.04);
    const coatMat = stdMat(0x4c583e, 0.9, 0.03, 0x000000, 0, tex.scruffyCoat);
    const pantsMat = stdMat(0x2b313d, 0.92, 0.02);
    const bootA = stdMat(0x3b2a1e, 0.72, 0.14);
    const bootB = stdMat(0xd97706, 0.72, 0.14);
    const ragMat = stdMat(0x8c7b65, 0.92, 0.02);
    const ductTapeMat = stdMat(0xb8c2cc, 0.45, 0.35);
    const hairMat = stdMat(0x94a3b8, 0.94, 0.02);

    ({ leftLeg, rightLeg } = makeLegs(pantsMat, bootA, 0.58, 0.145, 0.105));
    // Mismatched right boot + duct-taped shin patch
    const mismatchPatch = new THREE.Mesh(new THREE.CylinderGeometry(0.114, 0.114, 0.13, 8), ductTapeMat);
    mismatchPatch.position.y = -0.14;
    if (rightLeg.userData.shin) rightLeg.userData.shin.add(mismatchPatch);
    const mismatchBoot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.3), bootB);
    mismatchBoot.position.set(0, -0.27, 0.05);
    if (rightLeg.userData.shin) rightLeg.userData.shin.add(mismatchBoot);

    // Slightly hunched tattered olive thrift-store army coat
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.41, 0.84, 9), coatMat);
    torso.position.set(0, 0.98, 0.04);
    torso.rotation.x = 0.12;

    // Team-colored bandana & belt so your Can Collectors stay instantly team-readable!
    const teamBandana = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.065, 6, 12), teamMat);
    teamBandana.rotation.x = Math.PI / 2 + 0.14;
    teamBandana.position.set(0, 1.36, 0.08);
    const teamBelt = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.052, 6, 12), teamMat);
    teamBelt.rotation.x = Math.PI / 2;
    teamBelt.position.set(0, 0.82, 0.04);
    const patch = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.06), ragMat);
    patch.position.set(-0.2, 0.88, 0.38);
    patch.rotation.z = 0.18;
    body.add(teamBandana, teamBelt, patch);

    // Left Arm (scruffy rolled sleeve)
    leftArm = new THREE.Group();
    leftArm.position.set(-0.4, 1.26, 0.08);
    const lArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.09, 0.52, 7), coatMat);
    lArmMesh.position.y = -0.22;
    const lHand = new THREE.Mesh(new THREE.SphereGeometry(0.08, 7, 7), wSkin);
    lHand.position.y = -0.5;
    leftArm.add(lArmMesh, lHand);

    // Head: Wild eccentric face, goofy uneven eyes, frizzy grey hair, scruffy beard & Traffic-Cone Hat!
    headPivot = new THREE.Group();
    headPivot.position.set(0, 1.56, 0.12);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 12, 12), wSkin);
    addCharacterFace(headPivot, 0.27, { skinMat: wSkin, browHex: 0x94a3b8, stern: false, noEyes: true });

    const whiteMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const pupilMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    [
      [-0.095, 0.04, 0.068, 0.032],
      [0.095, 0.055, 0.052, 0.028],
    ].forEach(([ex, ey, er, pr]) => {
      const sclera = new THREE.Mesh(new THREE.SphereGeometry(er, 8, 8), whiteMat);
      sclera.position.set(ex, ey, 0.235);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(pr, 7, 7), pupilMat);
      pupil.position.set(ex + (ex < 0 ? 0.01 : -0.01), ey + 0.005, 0.285);
      headPivot.add(sclera, pupil);
    });

    [-0.25, 0.25].forEach((hx) => {
      const tuft = new THREE.Mesh(new THREE.DodecahedronGeometry(0.13, 0), hairMat);
      tuft.position.set(hx, 0.02, -0.04);
      headPivot.add(tuft);
    });
    const scruffBeard = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), hairMat);
    scruffBeard.position.set(0, -0.16, 0.14);
    scruffBeard.scale.set(1.15, 0.9, 0.78);

    // Signature Tilted Reflective Orange Traffic-Cone Hat!
    const coneGrp = new THREE.Group();
    coneGrp.position.set(0.03, 0.22, -0.02);
    coneGrp.rotation.set(-0.12, 0, -0.18);
    const coneBase = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.46), stdMat(0x1f2937, 0.85));
    const coneTop = new THREE.Mesh(new THREE.ConeGeometry(0.21, 0.56, 10), stdMat(0xf97316, 0.45, 0.08));
    coneTop.position.y = 0.29;
    const coneStripe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.105, 0.145, 0.11, 10),
      stdMat(0xf8fafc, 0.3, 0.1, 0xffffff, 0.25)
    );
    coneStripe.position.y = 0.32;
    coneGrp.add(coneBase, coneTop, coneStripe);
    headPivot.add(head, scruffBeard, coneGrp);

    // Overstuffed Black Hefty Trash-Bag Backpack with red tie knot!
    const sack = new THREE.Mesh(new THREE.DodecahedronGeometry(0.4, 1), stdMat(0x1c1f24, 0.38, 0.18));
    sack.scale.set(0.95, 1.15, 0.88);
    sack.position.set(0, 1.06, -0.44);
    const sackKnot = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.22, 6), stdMat(0xdc2626, 0.6));
    sackKnot.position.set(0, 1.5, -0.42);
    body.add(sack, sackKnot);

    // Overflowing shiny soda cans bursting out of the backpack when hauling Cans back to 7-Eleven!
    const carryCans = new THREE.Group();
    carryCans.position.set(0, 1.48, -0.42);
    [
      [-0.18, 0.06, 0.02, 0xef4444, 0.28],
      [0.18, 0.1, -0.05, 0x2563eb, -0.34],
      [0, 0.18, 0.08, 0x22c55e, 0.12],
      [-0.06, 0.12, -0.16, 0xfacc15, -0.22],
      [0.08, 0.22, -0.08, 0xf97316, 0.18],
    ].forEach(([cx, cy, cz, col, rz]) => {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.3, 8), stdMat(col, 0.14, 0.92, col, 0.35));
      c.position.set(cx, cy, cz);
      c.rotation.z = rz;
      carryCans.add(c);
    });
    carryCans.visible = false;
    body.add(carryCans);

    // Crisp bundled stack of DAILY NEWS newspapers held in front of chest when grabbing/hauling Papers!
    const carryPapers = new THREE.Group();
    carryPapers.position.set(0, 1.04, 0.46);
    const paperTopMat = stdMat(0xffffff, 0.82, 0.04, 0x000000, 0, tex.newspaper);
    const paperSideMat = stdMat(0xe2dac6, 0.9);
    const pMats = [paperSideMat, paperSideMat, paperTopMat, paperSideMat, paperSideMat, paperSideMat];
    const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.22, 0.42), pMats);
    const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.2, 0.38), pMats);
    p2.position.y = 0.21;
    p2.rotation.y = 0.12;
    carryPapers.add(p1, p2);
    carryPapers.visible = false;
    body.add(carryPapers);

    // Right Arm + Duct-Taped Aluminum Can-Grabber Claw!
    weaponPivot.position.set(0.43, 1.22, 0.14);
    const rArm = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.09, 0.5, 7), coatMat);
    rArm.position.set(-0.03, -0.2, 0);
    const rHand = new THREE.Mesh(new THREE.SphereGeometry(0.08, 7, 7), wSkin);
    rHand.position.set(-0.02, -0.46, 0.02);
    const tool = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.12, 7), woodMat);
    tool.position.y = -0.14;
    const tapeWrap = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.14, 7), ductTapeMat);
    tapeWrap.position.y = 0.24;
    const claw = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.032, 6, 8, Math.PI), metalMat);
    claw.position.y = 0.42;
    const heldCan = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.09, 0.25, 8),
      stdMat(0xef4444, 0.15, 0.92, 0xef4444, 0.25)
    );
    heldCan.position.set(0, 0.54, 0.04);
    heldCan.rotation.z = 0.4;
    heldCan.visible = false;
    weaponPivot.add(rArm, rHand, tool, tapeWrap, claw, heldCan);
    body.add(weaponPivot);

    torsoPivot = torso;
    root.userData.heldCan = heldCan;
    root.userData.carryCans = carryCans;
    root.userData.carryPapers = carryPapers;
    body.add(leftLeg, rightLeg, torso, leftArm, headPivot);
  } else {
    // Back-Alley Punk / generic street brawler
    ({ leftLeg, rightLeg } = makeLegs(darkMat, bootMat, 0.62, 0.14, 0.1));
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.35, 0.78, 8), teamMat);
    torso.position.y = 1.04;
    leftArm = new THREE.Group();
    leftArm.position.set(-0.38, 1.32, 0.05);
    const lArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.075, 0.56, 7), teamMat);
    lArmMesh.position.y = -0.24;
    leftArm.add(lArmMesh);

    headPivot = new THREE.Group();
    headPivot.position.y = 1.64;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 12), skinMat);
    addCharacterFace(headPivot, 0.26, { skinMat, stern: true });
    const hoodie = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 12, 9, 0, Math.PI * 2, 0, Math.PI * 0.64),
      teamMat
    );
    hoodie.position.set(0, 0.04, -0.04);
    headPivot.add(head, hoodie);

    weaponPivot.position.set(0.44, 1.24, 0.16);
    const rArm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.075, 0.5, 7), teamMat);
    rArm.position.set(-0.03, -0.2, 0);
    const bottle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.12, 0.44, 8),
      stdMat(0x46e078, 0.18, 0.3, 0x22c55e, 0.55)
    );
    bottle.position.y = -0.18;
    weaponPivot.add(rArm, bottle);
    body.add(weaponPivot);
    torsoPivot = torso;
    body.add(leftLeg, rightLeg, torso, leftArm, headPivot);
  }

  body.scale.multiplyScalar(0.82);
  body.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });

  addGroundShadow(root, unitType.radius);
  const selColor =
    effFaction === localFaction ? 0x3dff7a : effFaction === 'NEUTRAL' ? 0xffcf40 : 0xff4545;
  const ring = createSelectionRing(unitType.radius * 1.35, selColor);
  root.add(ring);

  // Spinning dizzy stars halo (shown automatically when unit is stunned!)
  const stunStars = new THREE.Group();
  stunStars.position.y = unitType.isHero ? 2.6 : 2.1;
  const starMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
  for (let s = 0; s < 3; s++) {
    const a = (s / 3) * Math.PI * 2;
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), starMat);
    star.position.set(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42);
    stunStars.add(star);
  }
  stunStars.visible = false;
  root.add(stunStars);

  root.userData.body = body;
  root.userData.weaponPivot = weaponPivot;
  root.userData.selectionRing = ring;
  root.userData.leftLeg = leftLeg;
  root.userData.rightLeg = rightLeg;
  root.userData.leftShin = leftLeg?.userData?.shin || null;
  root.userData.rightShin = rightLeg?.userData?.shin || null;
  root.userData.leftArm = leftArm;
  root.userData.rightArm = rightArm;
  root.userData.headPivot = headPivot;
  root.userData.torsoPivot = torsoPivot;
  root.userData.cape = capeMesh;
  root.userData.wheels = wheels;
  root.userData.stunStars = stunStars;
  return root;
}

const _hqSignCache = {};
function getKonbiniSignTex(brand, fallbackTex) {
  if (brand === 'seven_eleven' || !brand) return fallbackTex;
  if (_hqSignCache[brand]) return _hqSignCache[brand];
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d');
  if (brand === 'lawson') {
    ctx.fillStyle = '#006cb7';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(10, 10, c.width - 20, c.height - 20);
    ctx.fillStyle = '#006cb7';
    ctx.fillRect(18, 18, c.width - 36, c.height - 36);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 76px Arial Black, Impact, sans-serif';
    ctx.fillText('LAWSON', c.width / 2, 78);
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '800 30px Arial, sans-serif';
    ctx.fillText('STATION · OPEN 24 HOURS', c.width / 2, 140);
  } else if (brand === 'family_mart') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#00a651';
    ctx.fillRect(0, 0, c.width, 34);
    ctx.fillStyle = '#009fe3';
    ctx.fillRect(0, c.height - 34, c.width, 34);
    ctx.fillStyle = '#0078b5';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 66px Arial Black, sans-serif';
    ctx.fillText('FamilyMart', c.width / 2, c.height / 2 + 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  _hqSignCache[brand] = t;
  return t;
}

export function createBuildingMesh(bType, factionOverride = null, localFaction = 'PLAYER', hqBrand = 'seven_eleven') {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const tex = getTextures();
  const effFaction = factionOverride || bType.faction;
  const brandTheme = hqBrand && effFaction !== 'NEUTRAL' ? KONBINI_THEMES[hqBrand] : null;
  const factionColor = brandTheme?.color ?? FACTIONS[effFaction]?.color ?? 0x888888;
  const accentColor = brandTheme?.accent ?? FACTIONS[effFaction]?.accent ?? 0xf4c44e;

  const teamMat = stdMat(factionColor, 0.58, 0.18, 0x000000, 0, tex.shingles, tex.shinglesBump, 0.1);
  const accentMat = stdMat(accentColor, 0.42, 0.38);
  const concreteMat = stdMat(0xb8b5ae, 0.88, 0.04);
  const brickMat = stdMat(
    effFaction === 'PLAYER' ? 0xb56d5c : 0x8f4e4e,
    0.86,
    0.05,
    0x000000,
    0,
    tex.brick,
    tex.brickBump,
    0.1
  );
  const roofMat = stdMat(0x3a4350, 0.84, 0.1, 0x000000, 0, tex.shingles, tex.shinglesBump, 0.08);
  const windowMat = stdMat(0xfef3c7, 0.16, 0.25, 0xf59e0b, 0.45);
  const darkTrimMat = stdMat(0x272c35, 0.55, 0.35);
  const whiteTrimMat = stdMat(0xe8e4dc, 0.72, 0.06);
  const glassDarkMat = stdMat(0x1f3347, 0.12, 0.45, 0x38bdf8, 0.22);

  const s = bType.size;

  // Clean, consistent architectural concrete foundation curb pad (skipped on walls & parked scrap cars!)
  if (!bType.isWall && bType.id !== 'scrap_car') {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(s * 1.62, 0.22, s * 1.52), concreteMat);
    pad.position.y = 0.11;
    pad.receiveShadow = true;
    root.add(pad);
  }

  // Wooden Warcraft III construction scaffolding frame
  const scaffold = new THREE.Group();
  const woodMat = stdMat(0xb88b58, 0.88, 0.04, 0x000000, 0, tex.wood);
  const sw = s * 0.72;
  [
    [-sw, -sw], [sw, -sw], [-sw, sw], [sw, sw],
  ].forEach(([px, pz]) => {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.5, 0.18), woodMat);
    post.position.set(px, 1.75, pz);
    scaffold.add(post);
  });
  const plank1 = new THREE.Mesh(new THREE.BoxGeometry(sw * 2.1, 0.16, 0.24), woodMat);
  plank1.position.set(0, 1.6, sw);
  const plank2 = plank1.clone();
  plank2.position.z = -sw;
  const plank3 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, sw * 2.1), woodMat);
  plank3.position.set(sw, 2.4, 0);
  scaffold.add(plank1, plank2, plank3);
  scaffold.visible = false;
  root.add(scaffold);
  root.userData.scaffold = scaffold;

  if (bType.id === 'crew_hq' || bType.id === 'rival_hq') {
    // CLEAN, ICONIC KONBINI / CORNER MART HQ — Randomly 7-Eleven, Lawson, or FamilyMart per team!
    const brand = hqBrand || 'seven_eleven';
    const palettes = {
      seven_eleven: { s1: 0xf97316, s2: 0x00875a, s3: 0xdc2626, vend: 0xdc2626, cup: 0x2563eb, lid: 0x22c55e, straw: 0xdc2626 },
      lawson: { s1: 0x006cb7, s2: 0xf8fafc, s3: 0x0284c7, vend: 0x006cb7, cup: 0x006cb7, lid: 0xf8fafc, straw: 0x38bdf8 },
      family_mart: { s1: 0x00a651, s2: 0xf8fafc, s3: 0x009fe3, vend: 0x00a651, cup: 0x00a651, lid: 0x009fe3, straw: 0xffffff },
    };
    const pal = palettes[brand] || palettes.seven_eleven;

    const stuccoMat = stdMat(0xf5efe0, 0.82, 0.04, 0x000000, 0, tex.stucco);
    const roofDeckMat = stdMat(0x4b525c, 0.9, 0.08);
    const stripeMat1 = stdMat(pal.s1, 0.38, 0.12);
    const stripeMat2 = stdMat(pal.s2, 0.38, 0.12);
    const stripeMat3 = stdMat(pal.s3, 0.38, 0.12);
    const vendMat = stdMat(pal.vend, 0.38, 0.12);
    const glassMat = stdMat(0xbbeeff, 0.12, 0.3, 0x38bdf8, 0.45);
    const frameMat = stdMat(0x94a3b8, 0.4, 0.65);

    const store = new THREE.Mesh(new THREE.BoxGeometry(s * 1.48, 2.65, s * 1.24), stuccoMat);
    store.position.y = 1.44;

    // Clean flat rooftop deck
    const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(s * 1.5, 0.16, s * 1.28), roofDeckMat);
    roofDeck.position.y = 3.44;

    // Crisp iconic 3-stripe wrap-around fascia canopy matching the team's convenience store!
    const stripeOrange = new THREE.Mesh(new THREE.BoxGeometry(s * 1.6, 0.24, s * 1.38), stripeMat1);
    stripeOrange.position.y = 2.74;
    const stripeGreen = new THREE.Mesh(new THREE.BoxGeometry(s * 1.62, 0.36, s * 1.4), stripeMat2);
    stripeGreen.position.y = 3.04;
    const stripeRed = new THREE.Mesh(new THREE.BoxGeometry(s * 1.6, 0.2, s * 1.38), stripeMat3);
    stripeRed.position.y = 3.32;

    // Clean recessed glass storefront with neat aluminum mullions & double entry doors
    const storefront = new THREE.Mesh(new THREE.BoxGeometry(s * 1.12, 1.56, 0.14), glassMat);
    storefront.position.set(0, 1.02, s * 0.62);
    const doorHeader = new THREE.Mesh(new THREE.BoxGeometry(s * 1.18, 0.14, 0.2), frameMat);
    doorHeader.position.set(0, 1.84, s * 0.63);
    [-1.4, -0.55, 0.55, 1.4].forEach((mx) => {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.62, 0.18), frameMat);
      bar.position.set(mx, 1.02, s * 0.63);
      body.add(bar);
    });

    // Neat sidewalk vending machine (left) & recycling drop-off bin (right)
    const vending = new THREE.Mesh(new THREE.BoxGeometry(0.82, 1.52, 0.62), vendMat);
    vending.position.set(-2.35, 0.98, s * 0.72);
    const vendGlow = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.84, 0.06), windowMat);
    vendGlow.position.set(-2.35, 1.08, s * 0.72 + 0.31);
    const recycleBin = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.96, 0.72), teamMat);
    recycleBin.position.set(2.35, 0.7, s * 0.72);

    // Cleanly separated rooftop layout: AC unit on back-left, spinning drink cup on back-right!
    const acUnit = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.62, 1.08), frameMat);
    acUnit.position.set(-1.75, 3.82, -1.05);
    const acFan = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.08, 10), stdMat(0x1f242c, 0.5, 0.7));
    acFan.position.set(-1.75, 4.15, -1.05);

    const slurpee = new THREE.Group();
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.68, 0.22, 12), stuccoMat);
    ped.position.y = 0.11;
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.44, 1.32, 14), stdMat(pal.cup, 0.24, 0.35, pal.cup, 0.3));
    cup.position.y = 0.86;
    const cupBand = new THREE.Mesh(new THREE.CylinderGeometry(0.57, 0.52, 0.24, 14), stdMat(0xffffff, 0.5));
    cupBand.position.y = 0.92;
    const domeLid = new THREE.Mesh(
      new THREE.SphereGeometry(0.64, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      stdMat(pal.lid, 0.18, 0.15, pal.lid, 0.4)
    );
    domeLid.position.y = 1.52;
    const straw = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.88, 8), stdMat(pal.straw, 0.35, 0.15));
    straw.position.set(0.15, 2.08, 0);
    straw.rotation.z = -0.22;
    slurpee.add(ped, cup, cupBand, domeLid, straw);
    slurpee.position.set(1.85, 3.52, -1.05);
    root.userData.beacon = slurpee;

    // Crisp Backlit Convenience Store Sign (7-ELEVEN / LAWSON / FamilyMart) mounted cleanly on the front canopy!
    const signTex = getKonbiniSignTex(brand, tex.cornerMartSign);
    const martBillboard = createFramedBillboard(3.4, 1.35, signTex);
    martBillboard.position.set(0, 3.72, s * 0.72);
    martBillboard.rotation.x = -0.26;

    body.add(
      store, roofDeck, stripeOrange, stripeGreen, stripeRed, storefront, doorHeader,
      vending, vendGlow, recycleBin, acUnit, acFan, slurpee, martBillboard
    );
  } else if (bType.id === 'crash_pad') {
    const walls = new THREE.Mesh(new THREE.BoxGeometry(s * 1.3, 1.8, s * 1.2), stdMat(0xd6c7ab, 0.85, 0.04, 0x000000, 0, tex.stucco));
    walls.position.y = 0.9;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(s * 1.05, 1.5, 4), teamMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 2.55;
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.65, 0.14), windowMat);
    win.position.set(0, 1.0, s * 0.61);
    body.add(walls, roof, win);
  } else if (bType.id === 'kfc_taco_bell') {
    // CLEAN, MODERN KFC / TACO BELL COMBO STOREFRONT (crisp split-brand architecture, ZERO overlapping signs!)
    const stuccoMat = stdMat(0xf3ece0, 0.82, 0.04, 0x000000, 0, tex.stucco);
    const kfcRedMat = stdMat(0xc81e1e, 0.44, 0.1);
    const kfcWhiteMat = stdMat(0xf8fafc, 0.6);
    const tbPurpleMat = stdMat(0x6d28d9, 0.4, 0.15, 0x5b21b6, 0.35);
    const tbGoldMat = stdMat(0xfbbf24, 0.25, 0.78);
    const roofDeckMat = stdMat(0x474e57, 0.9);

    const mainBox = new THREE.Mesh(new THREE.BoxGeometry(s * 1.46, 2.15, s * 1.18), stuccoMat);
    mainBox.position.y = 1.18;
    const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(s * 1.48, 0.14, s * 1.2), roofDeckMat);
    roofDeck.position.y = 2.3;

    // Clean KFC red/white striped awning overhang on left half
    for (let i = 0; i < 4; i++) {
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(0.46, 0.34, s * 1.26),
        i % 2 === 0 ? kfcRedMat : kfcWhiteMat
      );
      stripe.position.set(-1.38 + i * 0.46, 2.34, 0);
      body.add(stripe);
    }

    // Crisp framed storefront windows & aluminum entrance mullions
    const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.12, 0.14), glassDarkMat);
    frontGlass.position.set(-0.25, 0.92, s * 0.59);
    const winTrim = new THREE.Mesh(new THREE.BoxGeometry(2.52, 0.12, 0.18), darkTrimMat);
    winTrim.position.set(-0.25, 1.5, s * 0.6);
    [-1.4, -0.5, 0.35, 0.9].forEach((mx) => {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.18, 0.17), darkTrimMat);
      bar.position.set(mx, 0.92, s * 0.6);
      body.add(bar);
    });
    const frontCanopy = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.16, 0.72), darkTrimMat);
    frontCanopy.position.set(-0.25, 1.72, s * 0.76);

    // Spinning Rooftop KFC Bucket on clean white pedestal (back-left, 100% clear!)
    const bucketGroup = new THREE.Group();
    const bPed = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.52, 0.18, 12), whiteTrimMat);
    bPed.position.y = 0.09;
    const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.36, 0.92, 12), kfcWhiteMat);
    bucket.position.y = 0.62;
    const bucketBand = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.42, 0.28, 12), kfcRedMat);
    bucketBand.position.y = 0.65;
    bucketGroup.add(bPed, bucket, bucketBand);
    bucketGroup.position.set(-1.12, 2.48, -0.58);
    root.userData.beacon = bucketGroup;

    // Clean Taco Bell Mission Tower on back-right (100% clear of front sign!)
    const tower = new THREE.Mesh(new THREE.BoxGeometry(1.16, 2.85, 1.12), stuccoMat);
    tower.position.set(1.12, 1.54, -0.28);
    const purpleTrim = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.36, 1.24), tbPurpleMat);
    purpleTrim.position.set(1.12, 3.12, -0.28);
    const bell = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.46, 10), tbGoldMat);
    bell.position.set(1.12, 3.56, -0.28);

    // Flush-mounted compact KFC / TACO BELL front fascia sign!
    const roofBillboard = createFramedBillboard(2.45, 1.05, tex.kfcTbSign);
    roofBillboard.position.set(-0.2, 2.68, s * 0.64);
    roofBillboard.rotation.x = -0.18;

    body.add(mainBox, roofDeck, frontGlass, winTrim, frontCanopy, bucketGroup, tower, purpleTrim, bell, roofBillboard);
  } else if (bType.id === 'street_shelter') {
    // CLEAN, PROFESSIONAL 2-STORY CIVIC BRICK HOMELESS SHELTER (framed windows, entry portico, rooftop HVAC, flush fascia sign!)
    const shelterWalls = new THREE.Mesh(new THREE.BoxGeometry(s * 1.44, 2.85, s * 1.22), brickMat);
    shelterWalls.position.y = 1.54;
    const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(s * 1.52, 0.28, s * 1.3), roofMat);
    roofSlab.position.y = 3.06;
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(s * 1.56, 0.16, s * 1.34), whiteTrimMat);
    cornice.position.y = 2.94;

    // Stone corner pilasters for crisp architectural framing
    [[-s * 0.72, s * 0.61], [s * 0.72, s * 0.61], [-s * 0.72, -s * 0.61], [s * 0.72, -s * 0.61]].forEach(([px, pz]) => {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.85, 0.28), whiteTrimMat);
      pil.position.set(px, 1.54, pz);
      body.add(pil);
    });

    // Clean recessed double entry doors + covered navy portico canopy with steel posts
    const entryDoor = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.48, 0.14), glassDarkMat);
    entryDoor.position.set(0, 0.94, s * 0.61);
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.32, 1.56, 0.1), darkTrimMat);
    doorFrame.position.set(0, 0.96, s * 0.6);
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.2, 0.95), teamMat);
    canopy.position.set(0, 1.92, s * 0.85);
    [-1.05, 1.05].forEach((cx) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.72, 8), darkTrimMat);
      post.position.set(cx, 1.02, s * 1.05);
      body.add(post);
    });

    // Neat framed upper & side windows with white stone sills!
    [-1.45, 1.45].forEach((wx) => {
      const wFrame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.82, 0.12), darkTrimMat);
      wFrame.position.set(wx, 1.25, s * 0.61);
      const wGlass = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.66, 0.15), windowMat);
      wGlass.position.set(wx, 1.25, s * 0.61);
      const wSill = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.1, 0.2), whiteTrimMat);
      wSill.position.set(wx, 0.82, s * 0.63);
      body.add(wFrame, wGlass, wSill);
    });

    // Rooftop HVAC unit & clean skylight
    const vent = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.52, 0.92), stdMat(0x8a95a3, 0.45, 0.6));
    vent.position.set(-1.35, 3.44, -0.68);
    const skylight = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.24, 0.85), glassDarkMat);
    skylight.position.set(1.0, 3.3, -0.55);

    // Flush-mounted crisp HOMELESS SHELTER fascia sign (clean & grounded right on the roofline!)
    const shelterBillboard = createFramedBillboard(3.15, 1.15, tex.shelterSign);
    shelterBillboard.position.set(0, 3.45, s * 0.66);
    shelterBillboard.rotation.x = -0.18;

    body.add(shelterWalls, roofSlab, cornice, entryDoor, doorFrame, canopy, vent, skylight, shelterBillboard);
  } else if (bType.id === 'public_library') {
    // CLEAN, CRISP CORNER PAWN SHOP (emerald awning, barred display windows, golden 3-ball emblem, flush marquee!)
    const shopWalls = new THREE.Mesh(new THREE.BoxGeometry(s * 1.42, 2.55, s * 1.2), brickMat);
    shopWalls.position.y = 1.38;
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(s * 1.5, 0.34, s * 1.28), roofMat);
    parapet.position.y = 2.78;
    const trimBand = new THREE.Mesh(new THREE.BoxGeometry(s * 1.48, 0.16, s * 1.26), whiteTrimMat);
    trimBand.position.y = 2.58;

    const emeraldMat = stdMat(0x14532d, 0.55, 0.12);
    const awning = new THREE.Mesh(new THREE.BoxGeometry(s * 1.32, 0.28, 0.92), emeraldMat);
    awning.position.set(0, 1.98, s * 0.72);
    awning.rotation.x = 0.16;

    // Recessed warm display window + clean black security bars + entry door
    const dispWin = new THREE.Mesh(new THREE.BoxGeometry(1.95, 1.05, 0.14), windowMat);
    dispWin.position.set(-0.55, 1.08, s * 0.6);
    const winFrame = new THREE.Mesh(new THREE.BoxGeometry(2.08, 1.16, 0.1), darkTrimMat);
    winFrame.position.set(-0.55, 1.08, s * 0.59);
    for (let bx = -1.35; bx <= 0.25; bx += 0.32) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.05, 0.17), darkTrimMat);
      bar.position.set(bx, 1.08, s * 0.61);
      body.add(bar);
    }
    const shopDoor = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.45, 0.14), glassDarkMat);
    shopDoor.position.set(1.15, 0.92, s * 0.6);

    // Classic Golden 3-Ball Pawnbroker Sign hanging neatly off the right corner!
    const goldBallMat = stdMat(0xfbbf24, 0.2, 0.88);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.08, 0.08), darkTrimMat);
    arm.position.set(s * 0.76, 2.25, s * 0.45);
    [[-0.16, -0.26], [0.16, -0.26], [0, -0.52]].forEach(([ox, oy]) => {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 10), goldBallMat);
      ball.position.set(s * 0.88 + ox, 2.25 + oy, s * 0.45);
      body.add(ball);
    });

    // Rooftop AC box
    const hvac = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.48, 0.88), stdMat(0x8a95a3, 0.45, 0.6));
    hvac.position.set(-1.1, 3.16, -0.5);

    // Clean flush-mounted PAWN SHOP marquee on the front cornice!
    const pawnBillboard = createFramedBillboard(2.9, 1.08, tex.librarySign);
    pawnBillboard.position.set(0, 3.22, s * 0.64);
    pawnBillboard.rotation.x = -0.18;

    body.add(shopWalls, parapet, trimBand, awning, dispWin, winFrame, shopDoor, arm, hvac, pawnBillboard);
  } else if (bType.id === 'street_wall') {
    const steelMat = stdMat(0xc8d4e0, 0.25, 0.88);
    const curbMat = stdMat(0x7d8085, 0.86, 0.05, 0x000000, 0, tex.cobble);
    const meshMat = new THREE.MeshStandardMaterial({
      map: tex.chainLink,
      transparent: true,
      alphaTest: 0.15,
      side: THREE.DoubleSide,
      metalness: 0.78,
      roughness: 0.25,
    });
    const curb = new THREE.Mesh(new THREE.BoxGeometry(s * 1.15, 0.34, 0.4), curbMat);
    curb.position.y = 0.17;
    const fencePanel = new THREE.Mesh(new THREE.PlaneGeometry(s * 1.14, 2.55), meshMat);
    fencePanel.position.y = 1.56;
    const topRail = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, s * 1.16, 8), steelMat);
    topRail.rotation.z = Math.PI / 2;
    topRail.position.y = 2.82;
    const midRail = topRail.clone();
    midRail.position.y = 1.45;
    const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 3.05, 8), steelMat);
    postL.position.set(-s * 0.56, 1.52, 0);
    const postR = postL.clone();
    postR.position.x = s * 0.56;
    const barbArmL = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.55, 6), steelMat);
    barbArmL.position.set(-s * 0.56, 3.12, 0.14);
    barbArmL.rotation.x = 0.55;
    const barbArmR = barbArmL.clone();
    barbArmR.position.x = s * 0.56;
    body.add(curb, fencePanel, topRail, midRail, postL, postR, barbArmL, barbArmR);
    root.userData.fenceStatic = [fencePanel, topRail, midRail];
    root.userData.fencePosts = [postL, postR];
    root.userData.fenceBarbArms = [barbArmL, barbArmR];
    root.userData.fenceCurb = curb;
  } else if (bType.id === 'rival_bar') {
    // Detailed Rival Dive Bar & Street Barracks (storefront windows, double doors, awning & backlit billboard!)
    const walls = new THREE.Mesh(new THREE.BoxGeometry(s * 1.4, 2.6, s * 1.24), brickMat);
    walls.position.y = 1.3;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(s * 1.48, 0.36, s * 1.32), roofMat);
    roof.position.y = 2.72;
    const trimBand = new THREE.Mesh(new THREE.BoxGeometry(s * 1.5, 0.24, s * 1.34), teamMat);
    trimBand.position.y = 2.46;
    const awning = new THREE.Mesh(new THREE.BoxGeometry(s * 1.28, 0.28, 0.96), accentMat);
    awning.position.set(0, 1.94, s * 0.76);
    awning.rotation.x = 0.2;
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.48, 0.14), stdMat(0x2a1e17, 0.72));
    door.position.set(0, 0.86, s * 0.62);
    [-1.45, 1.45].forEach((wx) => {
      const winFrame = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.92, 0.12), whiteTrimMat);
      winFrame.position.set(wx, 1.22, s * 0.62);
      const winGlass = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.76, 0.15), windowMat);
      winGlass.position.set(wx, 1.22, s * 0.62);
      body.add(winFrame, winGlass);
    });
    const barSign = createFramedBillboard(3.15, 1.15, tex.shelterSign);
    barSign.position.set(0, 3.45, s * 0.56);
    barSign.rotation.x = -0.2;
    body.add(walls, roof, trimBand, awning, door, barSign);
  } else if (bType.id === 'clubhouse') {
    // CLEAN CALIFORNIA CRAFTSMAN ROOMMATE HOUSE (sloped roof, covered column porch, framed shutter windows, flush porch sign!)
    const stuccoMat = stdMat(0xf1e7d4, 0.82, 0.04, 0x000000, 0, tex.stucco);
    const houseWalls = new THREE.Mesh(new THREE.BoxGeometry(s * 1.4, 2.32, s * 1.18), stuccoMat);
    houseWalls.position.y = 1.28;
    const eaves = new THREE.Mesh(new THREE.BoxGeometry(s * 1.54, 0.16, s * 1.32), whiteTrimMat);
    eaves.position.y = 2.46;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(s * 1.14, 1.62, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1.12, 1, 0.94);
    roof.position.y = 3.26;
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.55, 0.56), brickMat);
    chimney.position.set(1.38, 3.22, -0.58);

    // Cozy covered California front porch with 4 white craftsman columns & steps!
    const porchDeck = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.24, 1.05), concreteMat);
    porchDeck.position.set(0, 0.24, s * 0.74);
    const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.18, 1.12), roofMat);
    porchRoof.position.set(0, 1.92, s * 0.78);
    [-1.18, -0.52, 0.52, 1.18].forEach((px) => {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.56, 0.14), whiteTrimMat);
      col.position.set(px, 1.08, s * 0.98);
      body.add(col);
    });
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.42, 0.14), stdMat(0x5c3a21, 0.78));
    door.position.set(0, 0.98, s * 0.59);

    // Framed windows with dark navy shutters
    [-1.45, 1.45].forEach((wx) => {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.78, 0.12), whiteTrimMat);
      frame.position.set(wx, 1.34, s * 0.59);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.62, 0.15), windowMat);
      pane.position.set(wx, 1.34, s * 0.59);
      body.add(frame, pane);
    });

    // Clean flush-mounted ROOMMATE HOUSE sign neatly on the front porch eaves (zero clipping through roof!)
    const houseBillboard = createFramedBillboard(2.65, 0.98, tex.heroHouseSign);
    houseBillboard.position.set(0, 2.38, s * 0.94);
    houseBillboard.rotation.x = -0.18;

    body.add(houseWalls, eaves, roof, chimney, porchDeck, porchRoof, door, houseBillboard);
  } else if (bType.id === 'scrapyard') {
    const shed = new THREE.Mesh(new THREE.BoxGeometry(s * 1.25, 2.1, s * 1.05), stdMat(0x6b5c49, 0.85, 0.2, 0x000000, 0, tex.corrugated));
    shed.position.y = 1.05;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(s * 1.38, 0.3, s * 1.18), teamMat);
    roof.position.y = 2.25;
    roof.rotation.z = 0.08;
    const pallet = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.9, 1.2), stdMat(0x9b703e, 0.9, 0.04, 0x000000, 0, tex.wood));
    pallet.position.set(1.5, 0.45, 1.1);
    body.add(shed, roof, pallet);
  } else if (bType.id === 'lookout_tower') {
    // REALISTIC, PROPORTIONAL STREET 55-GALLON FLAMING TRASH CAN (clean galvanized steel barrel + charred wood + crisp fire!)
    const drumMat = stdMat(0x525d6b, 0.48, 0.72, 0x000000, 0, tex.corrugated);
    const rimMat = stdMat(0x8894a4, 0.34, 0.82);
    const charWoodMat = stdMat(0x2b211a, 0.94);

    // Compact realistic 55-gallon ribbed steel drum planted straight on the curb pad
    const canDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.44, 1.24, 14), drumMat);
    canDrum.position.y = 0.82;
    const topLip = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.045, 7, 16), rimMat);
    topLip.rotation.x = Math.PI / 2;
    topLip.position.y = 1.44;
    const ribTop = new THREE.Mesh(new THREE.TorusGeometry(0.49, 0.028, 6, 16), rimMat);
    ribTop.rotation.x = Math.PI / 2;
    ribTop.position.y = 1.06;
    const ribBot = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.028, 6, 16), teamMat);
    ribBot.rotation.x = Math.PI / 2;
    ribBot.position.y = 0.6;

    // Small realistic side handles
    [-0.51, 0.51].forEach((hx) => {
      const hdl = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.024, 6, 10), rimMat);
      hdl.position.set(hx, 1.15, 0);
      hdl.rotation.y = Math.PI / 2;
      body.add(hdl);
    });

    // Glowing coal bed + two charred scrap-wood planks sticking out + realistic proportional flame
    const coals = new THREE.Mesh(
      new THREE.CylinderGeometry(0.44, 0.42, 0.12, 12),
      stdMat(0xd93800, 0.35, 0.08, 0xff4500, 1.2)
    );
    coals.position.y = 1.41;
    const plankA = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.56, 0.08), charWoodMat);
    plankA.position.set(-0.14, 1.56, 0.05);
    plankA.rotation.z = 0.32;
    const plankB = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.08), charWoodMat);
    plankB.position.set(0.15, 1.54, -0.06);
    plankB.rotation.set(0.24, 0.4, -0.28);

    const flameGroup = new THREE.Group();
    const f1 = new THREE.Mesh(
      new THREE.ConeGeometry(0.36, 0.86, 7),
      new THREE.MeshBasicMaterial({ color: 0xff5a1f, transparent: true, opacity: 0.88 })
    );
    f1.position.y = 0.42;
    const f2 = new THREE.Mesh(
      new THREE.ConeGeometry(0.21, 0.58, 6),
      new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.94 })
    );
    f2.position.y = 0.3;
    flameGroup.add(f1, f2);
    flameGroup.position.y = 1.44;
    root.userData.beacon = flameGroup;

    body.add(canDrum, topLip, ribTop, ribBot, coals, plankA, plankB, flameGroup);
  } else {
    // Neutral Destructible Alley Structures (Scrap Car, Alley Tent Shack, Billboard Tower)
    if (bType.id === 'scrap_car') {
      const carColor = [0x8b3a3a, 0x3b5978, 0x7c6a3e, 0x4b5563][Math.floor(Math.random() * 4)];
      const carMat = stdMat(carColor, 0.55, 0.52);
      const glassMat = stdMat(0x283645, 0.15, 0.65);
      const tireMat = stdMat(0x181a1f, 0.9, 0.05);
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.72, 4.1), carMat);
      chassis.position.y = 0.66;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.66, 2.0), carMat);
      cabin.position.set(0, 1.3, -0.15);
      const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.5, 2.08), glassMat);
      windshield.position.set(0, 1.3, -0.15);
      const hood = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.14, 1.25), carMat);
      hood.position.set(0, 1.05, 1.22);
      const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.24, 0.24), stdMat(0x9ca3af, 0.3, 0.85));
      bumperF.position.set(0, 0.45, 2.1);
      const bumperB = bumperF.clone();
      bumperB.position.z = -2.1;
      [[-1.02, 1.28], [1.02, 1.28], [-1.02, -1.28], [1.02, -1.28]].forEach(([wx, wz]) => {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.24, 10), tireMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(wx, 0.36, wz);
        body.add(w);
      });
      body.add(chassis, cabin, windshield, hood, bumperF, bumperB);
    } else if (bType.id === 'alley_shack') {
      // Destructible Alley Cardboard & Corrugated Tent Shack!
      const tarpMat = stdMat(0x2563eb, 0.82);
      const boardMat = stdMat(0x9c7244, 0.92, 0.02, 0x000000, 0, tex.wood);
      const rustMat = stdMat(0x6b4c35, 0.75, 0.4, 0x000000, 0, tex.corrugated);
      const wallL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.9, 2.6), boardMat);
      wallL.position.set(-1.3, 0.95, 0);
      const wallR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.9, 2.6), rustMat);
      wallR.position.set(1.3, 0.95, 0);
      const backW = new THREE.Mesh(new THREE.BoxGeometry(2.7, 1.95, 0.18), boardMat);
      backW.position.set(0, 0.98, -1.28);
      const roofTarp = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.16, 3.0), tarpMat);
      roofTarp.position.set(0, 2.02, 0);
      roofTarp.rotation.z = 0.14;
      const mattress = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.28, 2.1), stdMat(0xd6d1c4, 0.95));
      mattress.position.set(0, 0.18, 0.1);
      body.add(wallL, wallR, backW, roofTarp, mattress);
    } else {
      // Detailed Turf Guard Tower with themed watch deck, windows, and mounted sign
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.35, 3.8, 8), concreteMat);
      base.position.y = 1.9;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.0, 2.3), teamMat);
      deck.position.y = 4.2;
      const slit = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.38, 2.36), windowMat);
      slit.position.y = 4.25;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(1.85, 1.4, 4), accentMat);
      cap.rotation.y = Math.PI / 4;
      cap.position.y = 5.4;
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 8, 8),
        stdMat(0xff4d4d, 0.15, 0.2, 0xff2222, 2.0)
      );
      orb.position.y = 6.2;
      const towerSign = createFramedBillboard(2.1, 0.78, tex.librarySign);
      towerSign.position.set(0, 3.15, 1.28);
      towerSign.rotation.x = -0.15;
      body.add(base, deck, slit, cap, orb, towerSign);
    }
  }

  body.scale.setScalar(0.82);
  body.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });

  const selColor = effFaction === localFaction ? 0x3dff7a : 0xff4545;
  const ring = createSelectionRing(s * 0.95, selColor);
  root.add(ring);
  root.userData.body = body;
  root.userData.selectionRing = ring;
  return root;
}

// Convert any built Chain-Link Fence mesh in-place into a Wide Double-Swinging Driveway Gate!
export function convertFenceMeshToGate(root, size = 2.3, span = 2) {
  const body = root?.userData?.body;
  if (!body || root.userData.isGateMesh) return;
  root.userData.isGateMesh = true;

  // Hide static solid fence center panel, rails & old narrow single-bay posts
  for (const m of root.userData.fenceStatic || []) m.visible = false;
  for (const m of root.userData.fencePosts || []) m.visible = false;
  for (const m of root.userData.fenceBarbArms || []) m.visible = false;

  const halfW = span >= 1.8 ? 2.02 : size * 0.56 * span;
  if (root.userData.fenceCurb) {
    // Low drive-over concrete threshold apron across the full widened gate opening
    root.userData.fenceCurb.scale.set((halfW * 2 + 0.28) / (size * 1.15), 0.42, 1.25);
    root.userData.fenceCurb.position.y = 0.07;
  }

  const tex = getTextures();
  const steelMat = stdMat(0xd4e0ec, 0.26, 0.86);
  const frameMat = stdMat(0xe2e8f0, 0.3, 0.82);
  const hazardMat = stdMat(0xfacc15, 0.34, 0.24);
  const darkMat = stdMat(0x1e293b, 0.5, 0.65);
  const meshMat = new THREE.MeshStandardMaterial({
    map: tex.chainLink,
    transparent: true,
    alphaTest: 0.15,
    side: THREE.DoubleSide,
    metalness: 0.78,
    roughness: 0.25,
  });

  // Heavy-duty wide Gate Pillars + High-Vis Yellow/Black Hazard Collars + Tall Overhead Arch Truss!
  [-halfW, halfW].forEach((px) => {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 3.44, 10), steelMat);
    pillar.position.set(px, 1.72, 0);
    const collarLow = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.34, 10), hazardMat);
    collarLow.position.set(px, 0.35, 0);
    const collarHigh = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.46, 10), hazardMat);
    collarHigh.position.set(px, 3.05, 0);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 8), darkMat);
    cap.position.set(px, 3.46, 0);
    body.add(pillar, collarLow, collarHigh, cap);
  });

  const archSpan = halfW * 2 + 0.36;
  const archBar = new THREE.Mesh(new THREE.BoxGeometry(archSpan, 0.22, 0.22), hazardMat);
  archBar.position.set(0, 3.38, 0);
  body.add(archBar);
  for (let s = -3; s <= 3; s += 2) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.23, 0.24), darkMat);
    stripe.position.set(s * (halfW * 0.24), 3.38, 0);
    body.add(stripe);
  }

  // Twin Wide Double-Swinging Chain-Link Gate Doors (left & right leaves meeting at center latch!)
  const leafW = halfW - 0.03;
  const buildLeaf = (isLeft) => {
    const dir = isLeft ? 1 : -1;
    const pivot = new THREE.Group();
    pivot.position.set(isLeft ? -halfW : halfW, 0, 0);

    const panel = new THREE.Mesh(new THREE.PlaneGeometry(leafW, 2.58), meshMat);
    panel.position.set(dir * leafW * 0.5, 1.62, 0);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(leafW, 0.11, 0.11), frameMat);
    topBar.position.set(dir * leafW * 0.5, 2.9, 0);
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(leafW, 0.11, 0.11), frameMat);
    botBar.position.set(dir * leafW * 0.5, 0.36, 0);
    const midBar = new THREE.Mesh(new THREE.BoxGeometry(leafW, 0.08, 0.08), frameMat);
    midBar.position.set(dir * leafW * 0.5, 1.62, 0);
    const endBar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.58, 0.11), frameMat);
    endBar.position.set(dir * leafW, 1.62, 0);
    const diagLen = Math.hypot(leafW, 2.5);
    const diagBrace = new THREE.Mesh(new THREE.BoxGeometry(diagLen, 0.065, 0.065), frameMat);
    diagBrace.position.set(dir * leafW * 0.5, 1.62, 0);
    diagBrace.rotation.z = dir * Math.atan2(2.45, leafW);
    const latch = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 0.18), hazardMat);
    latch.position.set(dir * (leafW - 0.07), 1.62, 0);

    pivot.add(panel, topBar, botBar, midBar, endBar, diagBrace, latch);
    pivot.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });
    return pivot;
  };

  const gateLeafL = buildLeaf(true);
  const gateLeafR = buildLeaf(false);
  body.add(gateLeafL, gateLeafR);
  root.userData.gateLeafL = gateLeafL;
  root.userData.gateLeafR = gateLeafR;
}

export function createGoldMineMesh() {
  // CORRUGATED STEEL ALLEY DUMPSTER OVERFLOWING WITH GLEAMING METALLIC SODA CANS + FLOATING GOLDEN CAN CRYSTAL!
  const root = new THREE.Group();
  const tex = getTextures();

  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(5.2, 0.18, 3.8),
    stdMat(0x888680, 0.88, 0.05, 0x000000, 0, tex.cobble, tex.cobbleBump, 0.12)
  );
  pad.position.y = 0.09;

  const greenWallMat = stdMat(0x23754e, 0.45, 0.52, 0x000000, 0, tex.corrugated);
  const rimMat = stdMat(0x164d33, 0.42, 0.58);
  const darkInsideMat = stdMat(0x18201c, 0.92);
  const lidMat = stdMat(0x22262e, 0.62, 0.35);

  const W = 4.0;
  const H = 1.95;
  const D = 2.6;
  const T = 0.22;

  const floor = new THREE.Mesh(new THREE.BoxGeometry(W - T, 0.22, D - T), darkInsideMat);
  floor.position.y = 0.42;

  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(W, H, T), greenWallMat);
  frontWall.position.set(0, 0.3 + H * 0.5, D * 0.5 - T * 0.5);
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(W, H + 0.28, T), greenWallMat);
  backWall.position.set(0, 0.3 + (H + 0.28) * 0.5, -D * 0.5 + T * 0.5);
  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(T, H + 0.12, D), greenWallMat);
  leftWall.position.set(-W * 0.5 + T * 0.5, 0.3 + (H + 0.12) * 0.5, 0);
  const rightWall = new THREE.Mesh(new THREE.BoxGeometry(T, H + 0.12, D), greenWallMat);
  rightWall.position.set(W * 0.5 - T * 0.5, 0.3 + (H + 0.12) * 0.5, 0);

  const frontLip = new THREE.Mesh(new THREE.BoxGeometry(W + 0.16, 0.16, 0.34), rimMat);
  frontLip.position.set(0, 0.3 + H, D * 0.5 - 0.1);
  const sleeveL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 1.3), rimMat);
  sleeveL.position.set(-W * 0.5 - 0.12, 1.15, 0);
  const sleeveR = sleeveL.clone();
  sleeveR.position.x = W * 0.5 + 0.12;

  [
    [-1.55, -0.95], [1.55, -0.95], [-1.55, 0.95], [1.55, 0.95],
  ].forEach(([wx, wz]) => {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.16, 10), lidMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(wx, 0.24, wz);
    root.add(wheel);
  });

  [-0.98, 0.98].forEach((lx) => {
    const lid = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.12, 1.8), lidMat);
    lid.position.set(lx, 2.75, -D * 0.5 - 0.48);
    lid.rotation.x = -1.25;
    root.add(lid);
  });

  const mound = new THREE.Mesh(new THREE.BoxGeometry(W - 0.5, 0.95, D - 0.5), stdMat(0x282d2b, 0.9));
  mound.position.y = 1.0;

  const canColors = [0xef4444, 0x2563eb, 0xf1f5f9, 0x22c55e, 0xffd23f, 0xf97316];
  const canMats = canColors.map((c) => stdMat(c, 0.14, 0.94, c, 0.22));
  const silverCapMat = stdMat(0xf8fafc, 0.1, 0.96);

  for (let i = 0; i < 28; i++) {
    const canGroup = new THREE.Group();
    const canBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.17, 0.42, 10),
      canMats[i % canMats.length]
    );
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.04, 10), silverCapMat);
    cap.position.y = 0.22;
    canGroup.add(canBody, cap);

    const col = i % 7;
    const row = Math.floor(i / 7);
    const cx = -1.45 + col * 0.48 + (((i * 19) % 5) - 2) * 0.05;
    const cz = -0.78 + row * 0.52 + (((i * 29) % 5) - 2) * 0.06;
    const cy = 1.62 + (i % 3) * 0.22;
    canGroup.position.set(cx, cy, cz);
    canGroup.rotation.set(
      ((i * 37) % 10) * 0.22,
      ((i * 53) % 10) * 0.35,
      ((i * 71) % 10) * 0.24
    );
    root.add(canGroup);
  }

  // Glowing golden recycling emblem stripe
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(2.3, 0.28, 0.06),
    stdMat(0xffd854, 0.25, 0.5, 0xffbe0b, 0.65)
  );
  stripe.position.set(0, 1.3, D * 0.5 + 0.02);

  // Subtle floating spinning Golden Can Crystal above the dumpster so mines shine unmistakably!
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.32, 0),
    stdMat(0xffe066, 0.1, 0.85, 0xffb703, 1.6)
  );
  crystal.position.y = 3.8;
  root.userData.crystal = crystal;

  root.add(pad, floor, frontWall, backWall, leftWall, rightWall, frontLip, sleeveL, sleeveR, mound, stripe, crystal);
  root.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });
  root.scale.setScalar(0.92);
  return root;
}

export function createProjectileMesh(type) {
  if (type === 'trash') {
    const g = new THREE.Group();
    const bag = new THREE.Mesh(new THREE.DodecahedronGeometry(0.34, 1), stdMat(0x1b2024, 0.38, 0.2));
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.28, 8), stdMat(0xef4444, 0.2, 0.88));
    can.position.set(0.24, 0.16, 0);
    const stink = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 8, 8),
      stdMat(0x84cc16, 0.15, 0.1, 0x84cc16, 1.5)
    );
    stink.position.set(-0.2, 0.18, 0.1);
    g.add(bag, can, stink);
    return g;
  }
  if (type === 'fireball' || type === 'bottle') {
    // Tumbling 3D 40oz glass bottle (green or amber beer bottle with neck, label & cap) that shatters on impact!
    const g = new THREE.Group();
    const isGreen = type === 'bottle' || Math.random() > 0.45;
    const glassMat = new THREE.MeshStandardMaterial({
      color: isGreen ? 0x22c55e : 0xb45309,
      roughness: 0.08,
      metalness: 0.25,
      emissive: isGreen ? 0x15803d : 0x78350f,
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.88,
    });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.14, 0.44, 10), glassMat);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.11, 0.24, 10), glassMat);
    neck.position.y = 0.32;
    const label = new THREE.Mesh(new THREE.CylinderGeometry(0.136, 0.138, 0.16, 10), stdMat(0xf5ead2, 0.8));
    label.position.y = -0.02;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 8), stdMat(0xeab308, 0.25, 0.85));
    cap.position.y = 0.45;
    g.add(body, neck, label, cap);
    return g;
  }
  if (type === 'starbolt') {
    const g = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.28, 0),
      stdMat(0xa5f3fc, 0.1, 0.2, 0x38bdf8, 2.3)
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.38, 0.04, 6, 14),
      stdMat(0x38bdf8, 0.15, 0.3, 0x0ea5e9, 1.8)
    );
    g.add(core, ring);
    return g;
  }
  return new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.12, 0.46, 8),
    stdMat(0x46e078, 0.15, 0.3, 0x22c55e, 1.2)
  );
}

export function createItemDropMesh() {
  const g = new THREE.Group();
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(0.76, 0.56, 0.76),
    stdMat(0xeab308, 0.22, 0.78, 0xffaa00, 1.1)
  );
  box.position.y = 0.46;
  const ring = createSelectionRing(0.92, 0xffd84d);
  ring.visible = true;
  g.add(box, ring);
  return g;
}
