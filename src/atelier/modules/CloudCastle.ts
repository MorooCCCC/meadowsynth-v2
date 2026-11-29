import * as THREE from 'three';
import { createOilDabMesh } from '../../engine/OilDabSystem';
import { WORLD_ATMO_UNIFORMS } from '../../engine/PainterlyMaterial';
import { RENDER_ORDER, mergeSculptedParts, type AtelierModuleHandle } from './types';

interface CumulusLobeSpec {
  cx: number;
  cy: number;
  cz: number;
  rx: number;
  ry: number;
  rz: number;
  shadowBias: number;
  swirlSign: number;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function srgbColor(hex: string): THREE.Color {
  return new THREE.Color(hex).convertLinearToSRGB();
}

// Directional upper-right key light calibrated to sculpt multi-plane peach-ivory vs periwinkle-lavender folds
const CUMULUS_KEY_DIR = new THREE.Vector3(0.76, 0.58, 0.28).normalize();

/**
 * Towering Sculptural Morning Impasto Cumulus Cloud Mountain lobes in the upper-left sky
 * (`x ≈ -22..-4, y ≈ 2.6..18.2, z ≈ -29..-18`), completely free of sky-castle geometry,
 * matching `concept_atelier_v3_impasto_heavy_1795838764269.jpg`.
 */
const CUMULUS_MOUNTAIN_LOBES: CumulusLobeSpec[] = [
  // 1) Towering Upper-Left Summit Crown & Pinnacles (buttery ivory sunlit caps + left lavender shoulders)
  { cx: -12.6, cy: 16.5, cz: -24.4, rx: 1.85, ry: 1.65, rz: 1.65, shadowBias: 0.14, swirlSign: 1 },
  { cx: -11.4, cy: 15.1, cz: -23.4, rx: 2.35, ry: 2.10, rz: 2.00, shadowBias: 0.16, swirlSign: 1 },
  { cx: -14.2, cy: 14.8, cz: -24.8, rx: 2.25, ry: 1.95, rz: 1.95, shadowBias: -0.14, swirlSign: -1 },
  { cx: -16.4, cy: 13.5, cz: -25.8, rx: 2.35, ry: 2.05, rz: 2.10, shadowBias: -0.26, swirlSign: -1 },
  { cx: -9.5, cy: 13.4, cz: -22.6, rx: 2.15, ry: 1.90, rz: 1.85, shadowBias: 0.18, swirlSign: 1 },
  { cx: -12.2, cy: 12.6, cz: -21.6, rx: 2.65, ry: 2.25, rz: 2.15, shadowBias: 0.08, swirlSign: 1 },

  // 2) Sculpted Cauliflower Upper-Mid Tiers & Sunlit Right Shoulder
  { cx: -7.8, cy: 11.1, cz: -21.4, rx: 2.15, ry: 1.85, rz: 1.85, shadowBias: 0.16, swirlSign: 1 },
  { cx: -6.3, cy: 8.8, cz: -20.6, rx: 2.05, ry: 1.75, rz: 1.80, shadowBias: 0.12, swirlSign: 1 },
  { cx: -10.8, cy: 10.2, cz: -19.8, rx: 2.65, ry: 2.25, rz: 2.05, shadowBias: 0.10, swirlSign: 1 },
  { cx: -14.6, cy: 11.2, cz: -23.0, rx: 2.75, ry: 2.35, rz: 2.25, shadowBias: -0.18, swirlSign: -1 },
  { cx: -17.8, cy: 10.6, cz: -24.8, rx: 2.65, ry: 2.25, rz: 2.25, shadowBias: -0.28, swirlSign: -1 },
  { cx: -19.6, cy: 8.9, cz: -26.2, rx: 2.45, ry: 2.10, rz: 2.15, shadowBias: -0.32, swirlSign: -1 },

  // 3) Rich Overlapping Foreground & Mid-Flank Billow Cushions
  { cx: -8.6, cy: 8.1, cz: -19.2, rx: 2.35, ry: 1.90, rz: 1.85, shadowBias: 0.08, swirlSign: 1 },
  { cx: -12.8, cy: 8.2, cz: -19.6, rx: 2.55, ry: 2.05, rz: 1.95, shadowBias: -0.06, swirlSign: -1 },
  { cx: -16.0, cy: 8.0, cz: -21.8, rx: 2.75, ry: 2.15, rz: 2.15, shadowBias: -0.24, swirlSign: -1 },
  { cx: -20.6, cy: 6.8, cz: -26.8, rx: 2.15, ry: 1.80, rz: 1.95, shadowBias: -0.34, swirlSign: -1 },
  { cx: -6.4, cy: 6.2, cz: -19.6, rx: 2.10, ry: 1.70, rz: 1.80, shadowBias: 0.08, swirlSign: 1 },

  // 4) Broad Swirling Cloud Mountain Foundation & Dense Base Skirt (y = 2.6..6.5, zero holes!)
  { cx: -18.2, cy: 5.5, cz: -24.2, rx: 3.15, ry: 2.10, rz: 2.45, shadowBias: -0.30, swirlSign: -1 },
  { cx: -14.0, cy: 5.4, cz: -22.2, rx: 3.30, ry: 2.15, rz: 2.55, shadowBias: -0.14, swirlSign: -1 },
  { cx: -9.6, cy: 5.5, cz: -20.4, rx: 2.95, ry: 2.05, rz: 2.25, shadowBias: 0.02, swirlSign: 1 },
  { cx: -5.9, cy: 4.8, cz: -19.8, rx: 1.95, ry: 1.55, rz: 1.75, shadowBias: 0.04, swirlSign: 1 },
  { cx: -19.4, cy: 4.1, cz: -26.2, rx: 2.55, ry: 1.55, rz: 2.15, shadowBias: -0.30, swirlSign: -1 },
  { cx: -15.6, cy: 4.0, cz: -19.4, rx: 2.75, ry: 1.55, rz: 2.00, shadowBias: -0.22, swirlSign: -1 },
  { cx: -11.4, cy: 4.0, cz: -18.9, rx: 2.65, ry: 1.50, rz: 1.95, shadowBias: -0.08, swirlSign: 1 },
  { cx: -7.4, cy: 3.9, cz: -19.0, rx: 2.35, ry: 1.45, rz: 1.85, shadowBias: 0.02, swirlSign: 1 },
  { cx: -17.0, cy: 3.2, cz: -22.6, rx: 3.10, ry: 1.45, rz: 2.35, shadowBias: -0.24, swirlSign: -1 },
  { cx: -11.0, cy: 3.1, cz: -21.8, rx: 3.00, ry: 1.40, rz: 2.25, shadowBias: -0.10, swirlSign: 1 },

  // 5) Rear Depth Reinforcement Core Spheres (keeps silhouette solid from overview & side parallax)
  { cx: -13.5, cy: 11.4, cz: -26.4, rx: 3.10, ry: 2.60, rz: 2.20, shadowBias: -0.18, swirlSign: -1 },
  { cx: -11.0, cy: 8.0, cz: -25.4, rx: 3.20, ry: 2.40, rz: 2.30, shadowBias: -0.12, swirlSign: 1 },
  { cx: -16.2, cy: 6.4, cz: -26.8, rx: 3.15, ry: 2.25, rz: 2.10, shadowBias: -0.26, swirlSign: -1 },
];

/**
 * Draw Call 1: Smooth 32x20 SphereGeometry cumulus core underpainting (`#FFF6E8 -> #F5DEC8 -> #9CB0CD`),
 * softly tucked at `0.85` lobe scale so zero grey faceted blobs ever peek through gaps.
 */
function buildCloudCoreUnderpainting() {
  const rng = makeRng(44109);
  const parts: THREE.BufferGeometry[] = [];

  const cCoreDeep = srgbColor('#889FC2');
  const cCoreShade = srgbColor('#9CB0CD');
  const cCoreMid = srgbColor('#F5DEC8');
  const cCoreLight = srgbColor('#FFF6E8');
  const cTmp = new THREE.Color();
  const nVec = new THREE.Vector3();

  for (let i = 0; i < CUMULUS_MOUNTAIN_LOBES.length; i++) {
    const l = CUMULUS_MOUNTAIN_LOBES[i];
    const g = new THREE.SphereGeometry(1, 18, 12); // Round 7: hidden under dabs, trims ~20k tris
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const count = pos.count;

    const coreScale = 0.85;
    const seed = i * 3.17 + 1.4;

    for (let v = 0; v < count; v++) {
      const vx = pos.getX(v);
      const vy = pos.getY(v);
      const vz = pos.getZ(v);
      const bump =
        1.0 +
        Math.sin(vx * 3.4 + vy * 2.6 + seed) * 0.045 +
        Math.cos(vz * 3.8 - vx * 2.1 + seed * 1.5) * 0.035;

      const wx = l.cx + vx * l.rx * coreScale * bump;
      const wy = l.cy + vy * l.ry * coreScale * bump;
      const wz = l.cz + vz * l.rz * coreScale * bump;
      pos.setXYZ(v, wx, wy, wz);
    }

    g.computeVertexNormals();
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    const colors = new Float32Array(count * 3);

    for (let v = 0; v < count; v++) {
      nVec.set(nrm.getX(v), nrm.getY(v), nrm.getZ(v)).normalize();
      const ndl = nVec.dot(CUMULUS_KEY_DIR);
      const heightBoost = THREE.MathUtils.clamp((pos.getY(v) - 3.8) / 12.5, 0, 1) * 0.16;
      const underFade = nVec.y < 0 ? nVec.y * 0.22 : nVec.y * 0.10;
      const jitter = (rng() - 0.5) * 0.025;
      const lit = THREE.MathUtils.clamp(
        0.38 + ndl * 0.44 + l.shadowBias + heightBoost + underFade + jitter,
        0,
        1
      );

      if (lit < 0.26) {
        cTmp.copy(cCoreDeep).lerp(cCoreShade, lit / 0.26);
      } else if (lit < 0.58) {
        cTmp.copy(cCoreShade).lerp(cCoreMid, (lit - 0.26) / 0.32);
      } else {
        cTmp.copy(cCoreMid).lerp(cCoreLight, (lit - 0.58) / 0.42);
      }
      colors[v * 3 + 0] = cTmp.r;
      colors[v * 3 + 1] = cTmp.g;
      colors[v * 3 + 2] = cTmp.b;
    }

    g.setAttribute('aCloudColor', new THREE.BufferAttribute(colors, 3));
    parts.push(g);
  }

  // mergeSculptedParts normalizes standard attributes; store aCloudColor temporarily in color then rename
  for (const g of parts) {
    const attr = g.getAttribute('aCloudColor');
    g.setAttribute('color', attr);
    g.deleteAttribute('aCloudColor');
  }
  const mergedGeo = mergeSculptedParts(parts, true);
  const bakedColor = mergedGeo.getAttribute('color');
  if (bakedColor) {
    mergedGeo.setAttribute('aCloudColor', bakedColor);
    mergedGeo.deleteAttribute('color');
  }

  const coreMat = new THREE.ShaderMaterial({
    transparent: false,
    depthTest: true,
    depthWrite: true,
    side: THREE.FrontSide,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uHazeCol: { value: srgbColor('#D9EAF4') },
      uHazeWarm: { value: srgbColor('#FAF0DD') },
      uKeyDir: { value: CUMULUS_KEY_DIR.clone() },
    },
    vertexShader: `
      attribute vec3 aCloudColor;
      uniform float uTime;
      varying vec3 vColor;
      varying vec3 vWorldPos;

      void main() {
        vColor = aCloudColor;
        vec3 p = position;
        p.x += sin(uTime * 0.16 + p.x * 0.18 + p.y * 0.11) * 0.08;
        p.y += cos(uTime * 0.13 + p.z * 0.15) * 0.04;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uHazeCol;
      uniform vec3 uHazeWarm;
      uniform vec3 uKeyDir;
      varying vec3 vColor;
      varying vec3 vWorldPos;

      void main() {
        vec3 ray = normalize(vWorldPos - cameraPosition);
        float sunward = max(dot(ray, normalize(uKeyDir)), 0.0001);
        vec3 mist = mix(uHazeCol, uHazeWarm, pow(sunward, 1.6) * 0.45 + 0.15);
        float dist = length(vWorldPos - cameraPosition);
        float hazeAmt = clamp((dist - 26.0) * 0.0045, 0.0, 0.18);
        vec3 srgb = mix(vColor, mist, hazeAmt);
        gl_FragColor = vec4(pow(max(srgb, vec3(0.0001)), vec3(2.2)) * 1.06, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(mergedGeo, coreMat);
  mesh.name = 'CumulusMountainCore';
  mesh.renderOrder = RENDER_ORDER.CLOUD_CASTLE;
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  return {
    mesh,
    dispose: () => {
      mergedGeo.dispose();
      coreMat.dispose();
    },
  };
}

/**
 * Draw Call 2: ~3,600 puffy rounded impasto cloud brush dabs (`createOilDabMesh`, `cells: [4, 2]`,
 * `RENDER_ORDER.CLOUD_CASTLE`, `impastoScale: 0.56`) sculpted across cauliflower lobes with
 * buttery ivory tops (`#FFF8EC`), warm peach-cream midtones (`#F6DFCA`), and clear
 * periwinkle-lavender undersides & left folds (`#99ADCC` / `#7E95BA`).
 */
function buildCumulusMountainOilDabs() {
  const DAB_COUNT = 3600;
  const rng = makeRng(20260779);

  const weights: number[] = [];
  let totalW = 0;
  for (const l of CUMULUS_MOUNTAIN_LOBES) {
    const area = l.rx * l.ry + l.ry * l.rz + l.rz * l.rx;
    totalW += area;
    weights.push(totalW);
  }

  const pickLobe = (): CumulusLobeSpec => {
    const t = rng() * totalW;
    for (let i = 0; i < weights.length; i++) {
      if (t <= weights[i]) return CUMULUS_MOUNTAIN_LOBES[i];
    }
    return CUMULUS_MOUNTAIN_LOBES[CUMULUS_MOUNTAIN_LOBES.length - 1];
  };

  const aPos = new Float32Array(DAB_COUNT * 3);
  const aNrm = new Float32Array(DAB_COUNT * 3);
  const aDir = new Float32Array(DAB_COUNT * 3);
  const aData = new Float32Array(DAB_COUNT * 4); // [seed, across, along, litBias]
  const aMore = new Float32Array(DAB_COUNT * 3); // [tier, heightFactor, phase]

  const nTmp = new THREE.Vector3();
  const swirlAxis = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < DAB_COUNT; i++) {
    const l = pickLobe();

    let ux = 0;
    let uy = 0;
    let uz = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      const z = rng() * 2 - 1;
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      ux = r * Math.cos(a);
      uy = r * Math.sin(a);
      uz = z;
      if (uz > -0.26 || uy > 0.14 || rng() < 0.22) break;
    }

    const tierRoll = rng();
    const tier = tierRoll < 0.36 ? 0 : tierRoll < 0.80 ? 1 : 2;
    const shell =
      tier === 0 ? 0.88 + rng() * 0.08 : tier === 1 ? 0.94 + rng() * 0.09 : 0.98 + rng() * 0.07;

    const px = THREE.MathUtils.clamp(l.cx + ux * l.rx * shell, -22.2, -4.1);
    const py = THREE.MathUtils.clamp(l.cy + uy * l.ry * shell, 2.5, 18.4);
    const pz = THREE.MathUtils.clamp(l.cz + uz * l.rz * shell, -28.9, -18.1);

    nTmp.set(ux / l.rx, uy / l.ry, uz / l.rz).normalize();

    // Gentle curving tangent flow around each puffy cauliflower lobe
    swirlAxis.set(0.22 * l.swirlSign, -0.32, 0.92 * l.swirlSign).normalize();
    tangent.crossVectors(nTmp, swirlAxis);
    if (tangent.lengthSq() < 1e-4) {
      tangent.crossVectors(nTmp, upVec);
    }
    tangent.normalize();
    tangent.addScaledVector(upVec, 0.22 * (1.0 - Math.abs(nTmp.y) * 0.5)).normalize();

    // Puffy rounded oil-dab proportions (~1:1.25 aspect, zero sharp wooden planks!)
    let across = 0.88;
    let along = 1.15;
    if (tier === 0) {
      across = 1.05 + rng() * 0.42;
      along = 1.32 + rng() * 0.52;
    } else if (tier === 1) {
      across = 0.78 + rng() * 0.34;
      along = 0.98 + rng() * 0.42;
    } else {
      across = 0.54 + rng() * 0.24;
      along = 0.70 + rng() * 0.32;
    }

    // Multi-plane cumulus shading: strong shadow bias on undersides & lower-left flanks, sunlit ivory crowns
    const heightNorm = THREE.MathUtils.clamp((py - 3.0) / 13.5, 0, 1);
    const underside = nTmp.y < 0 ? nTmp.y * 0.26 : nTmp.y * 0.12;
    const leftShade = nTmp.x < 0 ? nTmp.x * 0.14 : nTmp.x * 0.16;
    const litBias = l.shadowBias + heightNorm * 0.16 + underside + leftShade;

    aPos[i * 3 + 0] = px;
    aPos[i * 3 + 1] = py;
    aPos[i * 3 + 2] = pz;

    aNrm[i * 3 + 0] = nTmp.x;
    aNrm[i * 3 + 1] = nTmp.y;
    aNrm[i * 3 + 2] = nTmp.z;

    aDir[i * 3 + 0] = tangent.x;
    aDir[i * 3 + 1] = tangent.y;
    aDir[i * 3 + 2] = tangent.z;

    aData[i * 4 + 0] = rng() * 1000.0;
    aData[i * 4 + 1] = across;
    aData[i * 4 + 2] = along;
    aData[i * 4 + 3] = litBias;

    aMore[i * 3 + 0] = tier;
    aMore[i * 3 + 1] = heightNorm;
    aMore[i * 3 + 2] = rng() * Math.PI * 2;
  }

  const mesh = createOilDabMesh(
    DAB_COUNT,
    {
      aPos: [aPos, 3],
      aNrm: [aNrm, 3],
      aDir: [aDir, 3],
      aData: [aData, 4],
      aMore: [aMore, 3],
    },
    {
      name: 'CumulusMountainOilDabs',
      order: RENDER_ORDER.CLOUD_CASTLE,
      depthTest: true,
      depthWrite: true,
      transparent: false,
      alphaToCoverage: true,
      impastoScale: 0.56,
      linearGain: 1.0,
      minPx: [5.0, 6.0],
      maxPx: [240, 340],
      cells: [4, 2],
      uniforms: {
        uCloudLight: { value: srgbColor('#FFF8EC') },
        uCloudMid: { value: srgbColor('#F6DFCA') },
        uCloudShade: { value: srgbColor('#99ADCC') },
        uCloudDeep: { value: srgbColor('#7E95BA') },
        uCloudHighlight: { value: srgbColor('#FFFDF6') },
        uCloudHaze: { value: srgbColor('#DCEBF4') },
        uCumulusKeyDir: { value: CUMULUS_KEY_DIR.clone() },
      },
      head: /* glsl */ `
        in vec3 aPos;
        in vec3 aNrm;
        in vec3 aDir;
        in vec4 aData;
        in vec3 aMore;
        uniform vec3 uCloudLight;
        uniform vec3 uCloudMid;
        uniform vec3 uCloudShade;
        uniform vec3 uCloudDeep;
        uniform vec3 uCloudHighlight;
        uniform vec3 uCloudHaze;
        uniform vec3 uCumulusKeyDir;
      `,
      body: /* glsl */ `
        void makeDab(inout Dab d) {
          float seed = aData.x;
          vec4 r = hash4(seed * 1.23 + 9.1);
          vec3 Nn = normalize(aNrm);

          vec3 p = aPos;
          p.x += sin(uTime * 0.16 + p.x * 0.18 + p.y * 0.11) * 0.08 + sin(uTime * 0.22 + aMore.z) * 0.04;
          p.y += cos(uTime * 0.13 + p.z * 0.15) * 0.04 + cos(uTime * 0.18 + aMore.z) * 0.025;

          // Multi-plane cumulus lighting from upper-right key light + underside/left lavender folds
          float ndl = dot(Nn, normalize(uCumulusKeyDir));
          float lit = clamp(0.36 + ndl * 0.44 + aData.w + (r.y - 0.5) * 0.06, 0.0, 1.0);

          vec3 baseCol = paint3(uCloudLight, uCloudMid, uCloudShade, lit, r.x);
          float deepMask = 1.0 - smoothstep(0.02, 0.30, lit);
          baseCol = mix(baseCol, uCloudDeep, deepMask * 0.78);

          float tier = aMore.x;
          if (tier > 1.5 && lit > 0.56) {
            baseCol = mix(baseCol, uCloudHighlight, smoothstep(0.56, 0.94, lit) * 0.52);
          }

          vec3 c1 = jitterPigment(baseCol, r.yzw, 0.15);
          vec3 streakTarget = lit > 0.56
            ? uCloudHighlight
            : (lit > 0.30 ? uCloudMid : mix(uCloudShade, uCloudMid, 0.30));
          vec3 c2 = jitterPigment(mix(c1, streakTarget, 0.45), r.wxy, 0.16);

          float dist = length(p - cameraPosition);
          float skirtFade = (1.0 - smoothstep(0.02, 0.28, aMore.y)) * 0.10;
          float hazeAmt = clamp((dist - 28.0) * 0.0040 + skirtFade, 0.0, 0.20);
          c1 = mix(c1, uCloudHaze, hazeAmt);
          c2 = mix(c2, uCloudHaze, hazeAmt);

          d.pos = p;
          d.dir = aDir;
          d.size = aData.yz;
          d.c1 = c1;
          d.c2 = c2;
          d.seed = seed;
          d.lift = tier > 1.5 ? 0.18 : 0.12;
          d.spin = (r.z - 0.5) * 0.26;
          d.lie = 0.0;
        }
      `,
    }
  );

  return {
    mesh,
    dispose: () => {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    },
  };
}

/**
 * Towering Sculptural Morning Impasto Cumulus Cloud Mountain in the upper-left sky (2 draw calls total):
 * 1) `CumulusMountainCore`: smooth 32x20 warm-cream/lavender core sphere cluster underpainting (1 DC)
 * 2) `CumulusMountainOilDabs`: 3,600 puffy rounded impasto oil dabs (`cells: [4, 2]`, `impastoScale: 0.56`, 1 DC)
 */
export function createCloudCastle(): AtelierModuleHandle {
  const group = new THREE.Group();
  group.name = 'CloudCastleModule';

  const core = buildCloudCoreUnderpainting();
  const dabs = buildCumulusMountainOilDabs();
  group.add(core.mesh, dabs.mesh);

  return {
    group,
    update: (_dt: number, _elapsed: number) => {
      // GPU-driven harmonic breathing via shared OIL_DAB_SHARED.uTime & WORLD_ATMO_UNIFORMS.uTime
    },
    dispose: () => {
      group.remove(core.mesh, dabs.mesh);
      core.dispose();
      dabs.dispose();
    },
  };
}
