import * as THREE from 'three';
import {
  RENDER_ORDER,
  makeStencilShaderMat,
  mergeSculptedParts,
  type PocketWorldHandle,
} from './types';
import { createPainterlyMaterial, WORLD_ATMO_UNIFORMS } from '../../engine/PainterlyMaterial';
import { type PainterlyTextureBank } from '../../engine/TextureBakery';

const TAU = Math.PI * 2;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic meandering S-curve centerline curving rightward as it recedes into the gorge,
 * so BOTH `water_closeup` (centered near x ~ 0.1) and `ref0` (angled rightward through Left Portal
 * `[-2.85, 0.04, -4.65], rotY: 0.28` toward x ~ 1.8..2.9) frame cascades & sparkling brook dead-center!
 */
export function streamCenterX(z: number): number {
  return Math.sin(-z * 0.56) * 0.14 + smoothstep(-0.4, -6.7, z) * 1.36;
}

/** Irregular organic left shoreline X bound lapping beneath EmeraldForestTrees' mossy ferns & boulders. */
export function streamLeftX(z: number): number {
  const cx = streamCenterX(z);
  const organicL = Math.sin(z * 1.45 + 0.4) * 0.08 + Math.cos(z * 2.8 - 0.5) * 0.05;
  const lowerPoolBulge = Math.exp(-Math.pow((z + 3.92) / 0.58, 2)) * 0.72;
  const upperPoolBulge = smoothstep(-4.35, -5.65, z) * 1.10;
  const halfW = 0.74 + organicL + lowerPoolBulge + upperPoolBulge;
  return cx - halfW;
}

/** Irregular organic right shoreline X bound opening generously across both ref0 and water_closeup vistas. */
export function streamRightX(z: number): number {
  const cx = streamCenterX(z);
  const organicR = Math.cos(z * 1.25 - 0.3) * 0.09 + Math.sin(z * 2.6 + 0.9) * 0.06;
  const lowerPoolBulge = Math.exp(-Math.pow((z + 3.92) / 0.58, 2)) * 0.88;
  const upperPoolBulge = smoothstep(-4.35, -5.65, z) * 1.44;
  const halfW = 0.82 + organicR + lowerPoolBulge + upperPoolBulge;
  return cx + halfW;
}

/** Elevation of upper plunge pool (z <= -4.14, with convex spill rollover) and sloping foreground brook. */
export function streamSurfaceY(z: number): number {
  if (z <= -4.14) {
    const spill = smoothstep(-4.36, -4.14, z);
    const base = 1.32 + clamp01((-4.36 - z) / 2.38) * 0.03;
    return mix(base, 1.255, Math.pow(spill, 1.6));
  }
  const s = clamp01((z + 3.92) / (-0.06 + 3.92));
  return 0.72 - 0.678 * Math.pow(s, 1.12);
}

/** Multi-frequency craggy noise for natural granite riverbeds & wet cliff strata. */
function rockNoise(x: number, z: number): number {
  const a = Math.sin(x * 3.1 + z * 2.4) * Math.cos(z * 3.7 - x * 1.8);
  const b = Math.sin(x * 7.3 - z * 6.1) * 0.42;
  const c = Math.cos(x * 13.5 + z * 11.7) * 0.16;
  return a * 0.55 + b + c;
}

/**
 * Contoured stony riverbed & staggered waterfall cliff elevation.
 * Carves clean cascade chutes at both tiers (eliminating any dark horizontal lip bar at z=-4.2),
 * tucks smoothly beneath EmeraldForestTrees' mossy banks, and blends cleanly onto threshold z = -0.06.
 */
export function cliffAndBedY(x: number, z: number): number {
  const lx = streamLeftX(z);
  const rx = streamRightX(z);
  const midX = (lx + rx) * 0.5;
  const halfSpan = Math.max(0.32, (rx - lx) * 0.5);
  const normOffset = Math.abs(x - midX) / halfSpan;
  const bankDist = clamp01(1 - normOffset);

  const crag = rockNoise(x, z);
  const finePebble = Math.sin(x * 15.0 + z * 12.0) * Math.cos(x * 10.0 - z * 16.0) * 0.016;

  // 1) Upper rocky cliff shelf (z <= -6.72), wide twin-gorge granite shelves visible in both ref0 & water_closeup
  if (z <= -6.72) {
    const cliffBlend = smoothstep(-6.72, -7.08, z);
    const backRise = smoothstep(-7.20, -8.45, z) * 0.44;

    const westNotch = 1.0 - smoothstep(0.55, 1.08, Math.abs(x - 0.48));
    const heroEastNotch = 1.0 - smoothstep(0.75, 1.28, Math.abs(x - 2.38));
    const farEastNotch = 1.0 - smoothstep(0.28, 0.60, Math.abs(x - 3.42));

    const shoulderH = 2.98 + backRise + crag * 0.17;
    let crestH = mix(shoulderH, 2.55 + crag * 0.05, westNotch * 0.90);
    crestH = mix(crestH, 2.52 + crag * 0.05, heroEastNotch * 0.92);
    crestH = mix(crestH, 2.48 + crag * 0.05, farEastNotch * 0.86);

    const plungeFloor = 0.70 + crag * 0.05;
    return mix(plungeFloor, crestH, cliffBlend);
  }

  // 2) Middle cascade drop shelf (z in [-4.38, -3.94]) & contoured submerged riverbed
  const waterY = streamSurfaceY(z);
  const stepDrop = smoothstep(-4.36, -3.94, z);
  const upperPoolBase = 1.32 - Math.pow(bankDist, 0.72) * 0.50;

  let bedY: number;
  if (z < -4.36) {
    const westPlunge = Math.exp(-Math.pow((z + 6.26) / 0.56, 2) - Math.pow((x - 0.48) / 0.95, 2));
    const eastPlunge = Math.exp(-Math.pow((z + 6.26) / 0.56, 2) - Math.pow((x - 2.48) / 1.15, 2));
    bedY = upperPoolBase - Math.max(westPlunge, eastPlunge) * 0.18;
  } else if (z <= -3.94) {
    // Carve smooth recessed spillway bed beneath lower chutes so rock never makes a dark horizontal lip bar
    const chuteCarve = Math.max(
      Math.exp(-Math.pow((x + 0.22) / 0.34, 2)),
      Math.exp(-Math.pow((x - 0.40) / 0.36, 2)),
      Math.exp(-Math.pow((x - 1.06) / 0.36, 2)),
      Math.exp(-Math.pow((x - 1.72) / 0.35, 2)),
      Math.exp(-Math.pow((x - 2.22) / 0.28, 2))
    );
    const ledgeLip = 1.24 - chuteCarve * 0.12 - Math.pow(bankDist, 0.8) * 0.06;
    const lowerBowl = 0.28 + (1.0 - bankDist) * 0.36;
    bedY = mix(ledgeLip, lowerBowl, stepDrop) + crag * 0.04;
  } else {
    const lowerPlunge = Math.exp(-Math.pow((z + 3.84) / 0.50, 2) - Math.pow((x - 1.00) / 1.45, 2));
    const thresholdTaper = smoothstep(-0.08, -0.80, z);
    const brookDepth = mix(0.42, 0.13, smoothstep(-3.7, -0.35, z)) * (0.28 + 0.72 * thresholdTaper);
    bedY = waterY - Math.pow(bankDist, 0.72) * brookDepth - lowerPlunge * 0.14;
  }

  if (bankDist > 0.01) {
    return Math.min(waterY - 0.015, bedY + finePebble + crag * 0.018);
  }

  // Tuck outer stone bed smoothly underneath EmeraldForestTrees' mossy shore banks (NO gutter wall!)
  const shoreDist = (normOffset - 1.0) * halfSpan;
  const outerTuck = smoothstep(0.0, 0.32, shoreDist) * 0.24;
  return waterY - 0.024 - outerTuck + crag * 0.016;
}

/**
 * Sculpt rugged, fractured river granite/slate geometry with directional cleavage planes & crags
 * (eliminates smooth oval "gumdrop" boulders!).
 */
function makeRuggedGraniteGeo(
  sx: number,
  sy: number,
  sz: number,
  seed: number
): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const ph = seed * 1.73;

  // Deterministic asymmetric cleavage planes so each rock reads as real fractured granite
  const cutA = new THREE.Vector3(Math.cos(ph), 0.55, Math.sin(ph)).normalize();
  const cutB = new THREE.Vector3(-Math.sin(ph * 1.3), 0.35, Math.cos(ph * 1.3)).normalize();
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i));

    // Cleave flat strata shoulders
    const dA = v.dot(cutA);
    if (dA > 0.52) v.addScaledVector(cutA, -(dA - 0.52) * 0.72);
    const dB = v.dot(cutB);
    if (dB > 0.58) v.addScaledVector(cutB, -(dB - 0.58) * 0.65);

    // Craggy multi-octave granite relief
    const crag =
      1.0 +
      (Math.abs(Math.sin(v.x * 3.4 + v.z * 2.9 + ph)) * 0.16 - 0.06) +
      Math.cos(v.y * 4.2 - v.x * 2.7 + ph * 0.8) * 0.10;

    const ny = v.y < -0.1 ? v.y * 0.52 : v.y * (0.88 + Math.sin(v.x * 2.5 + v.z * 2.2) * 0.10);
    pos.setXYZ(i, v.x * sx * crag, ny * sy, v.z * sz * crag);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Build merged multi-tier wet mossy granite waterfall cliff + contoured riverbed + lip ledges (1 draw call). */
function buildCliffAndRiverbed(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank
): { mesh: THREE.Mesh; geo: THREE.BufferGeometry; mat: THREE.Material } {
  const segX = 48;
  const segZ = 54;
  const zMin = -8.55;
  const zMax = -0.04;

  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const colWetGranite = new THREE.Color('#273D42');
  const colWetSlate = new THREE.Color('#375256');
  const colMoss = new THREE.Color('#306434');
  const colDeepMoss = new THREE.Color('#214A28');
  const colSubmergedDeep = new THREE.Color('#16595A');
  const colSubmergedShallow = new THREE.Color('#4EA388');
  const colThresholdWarm = new THREE.Color('#82A17E');
  const tmpCol = new THREE.Color();

  for (let iz = 0; iz <= segZ; iz++) {
    const vz = iz / segZ;
    const z = mix(zMin, zMax, vz);
    const lx = streamLeftX(z);
    const rx = streamRightX(z);
    const midX = (lx + rx) * 0.5;
    const halfSpan = Math.max(0.32, (rx - lx) * 0.5);
    const waterY = streamSurfaceY(z);

    const cliffSpread = smoothstep(-6.35, -6.95, z);
    const xLeft = mix(lx - 0.25, -2.85, cliffSpread);
    const xRight = mix(rx + 0.25, 5.45, cliffSpread);

    for (let ix = 0; ix <= segX; ix++) {
      const ux = ix / segX;
      const x = mix(xLeft, xRight, ux);
      const y = cliffAndBedY(x, z);

      positions.push(x, y, z);
      uvs.push(x * 0.72, (y - z) * 0.72);

      const normOffset = Math.abs(x - midX) / halfSpan;
      const bankDist = clamp01(1 - normOffset);
      const depthBelow = waterY - y;
      const n = rockNoise(x * 1.3, z * 1.3);

      if (z <= -6.72) {
        const shelfTop = smoothstep(2.25, 2.86, y) * smoothstep(-6.80, -7.35, z);
        const westSplash = smoothstep(2.2, 1.2, y) * (1.0 - smoothstep(0.58, 1.25, Math.abs(x - 0.48)));
        const eastSplash = smoothstep(2.2, 1.2, y) * (1.0 - smoothstep(0.80, 1.50, Math.abs(x - 2.48)));
        const mossMask = clamp01(shelfTop * (0.74 + n * 0.36) * (1.0 - Math.max(westSplash, eastSplash) * 0.86));
        tmpCol.copy(colWetGranite).lerp(colWetSlate, clamp01(0.40 + n * 0.44));
        tmpCol.lerp(n > 0 ? colMoss : colDeepMoss, mossMask * 0.92);
      } else if (bankDist > 0.01 && depthBelow > 0.0) {
        const dT = clamp01(depthBelow / 0.40);
        const thresholdWarm = 1.0 - smoothstep(-1.15, -0.06, z);
        tmpCol.copy(colSubmergedShallow).lerp(colSubmergedDeep, dT);
        tmpCol.lerp(colThresholdWarm, thresholdWarm * 0.68);
        tmpCol.lerp(colWetGranite, clamp01(0.14 + n * 0.20) * (1.0 - thresholdWarm * 0.65));
      } else {
        const thresholdWarm = 1.0 - smoothstep(-0.90, -0.06, z);
        tmpCol.copy(colSubmergedShallow).lerp(colDeepMoss, 0.45);
        tmpCol.lerp(colThresholdWarm, thresholdWarm * 0.72);
      }

      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * (segX + 1) + ix;
      const b = a + 1;
      const c = a + (segX + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  terrainGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  terrainGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  terrainGeo.setIndex(indices);
  terrainGeo.computeVertexNormals();

  // Rugged craggy granite cliff buttresses & mossy lip dividers parting upper & lower cascades organically
  const parts: THREE.BufferGeometry[] = [terrainGeo];
  const rockSpecs: Array<[number, number, number, number, number, number, boolean]> = [
    // Upper cliff shoulders, central gorge pillar (x = 1.38), & right gorge walls
    [-0.78, 2.08, -6.90, 0.54, 0.94, 0.52, true],
    [-1.48, 2.48, -7.24, 0.78, 0.86, 0.66, true],
    [1.38, 2.12, -6.82, 0.36, 0.92, 0.48, true],
    [3.92, 2.24, -7.02, 0.62, 0.88, 0.58, true],
    [4.65, 2.52, -7.36, 0.84, 0.94, 0.68, true],
    // Protruding mossy granite shelves breaking upper waterfall lips (z = -6.7) into multi-strand ribbons
    [0.24, 2.58, -6.72, 0.16, 0.13, 0.20, true],
    [0.84, 2.50, -6.74, 0.15, 0.12, 0.18, true],
    [2.08, 2.60, -6.72, 0.17, 0.13, 0.20, true],
    [2.68, 2.54, -6.74, 0.16, 0.13, 0.19, true],
    [3.20, 2.46, -6.76, 0.15, 0.12, 0.18, true],
    // Staggered mossy granite dividers strictly BETWEEN lower cascade chutes (eliminating any dark horizontal lip bar!)
    [-0.58, 1.12, -4.24, 0.26, 0.24, 0.28, true],
    [0.09, 1.16, -4.22, 0.14, 0.18, 0.20, true],
    [0.73, 1.14, -4.20, 0.15, 0.18, 0.20, true],
    [1.39, 1.15, -4.22, 0.15, 0.18, 0.20, true],
    [1.99, 1.14, -4.24, 0.14, 0.17, 0.20, true],
    [2.52, 1.08, -4.20, 0.32, 0.28, 0.32, true],
  ];

  rockSpecs.forEach(([rx, ry, rz, sx, sy, sz, mossyTop], idx) => {
    const g = makeRuggedGraniteGeo(sx, sy, sz, idx + 11.3);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uvAttr = g.attributes.uv as THREE.BufferAttribute;
    const colArr = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      const lz = pos.getZ(i);
      const px = lx + rx;
      const py = ly + ry;
      const pz = lz + rz;
      pos.setXYZ(i, px, py, pz);
      uvAttr.setXY(i, px * 0.72, (py - pz) * 0.72);

      const nyNorm = ly / Math.max(0.01, sy);
      const isTop = mossyTop && nyNorm > 0.15;
      tmpCol.copy(colWetGranite).lerp(colWetSlate, clamp01(0.38 + nyNorm * 0.35));
      if (isTop) tmpCol.lerp(colMoss, smoothstep(0.14, 0.68, nyNorm) * 0.92);
      colArr[i * 3 + 0] = tmpCol.r;
      colArr[i * 3 + 1] = tmpCol.g;
      colArr[i * 3 + 2] = tmpCol.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    g.computeVertexNormals();
    parts.push(g);
  });

  const mergedGeo = mergeSculptedParts(parts);

  const mat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.cc0.medievalStoneAlbedo,
    normalMap: bank.cc0.medievalStoneNormal,
    normalScale: 1.05,
    roughness: 0.24,
    metalness: 0.05,
    shadowLift: 0.46,
    sunRim: 0.32,
    highlightGlow: 0.22,
    brushStrength: 0.80,
    albedoLift: 0.58,
    fogScale: 0,
    stencilRef,
  });
  mat.vertexColors = true;

  const mesh = new THREE.Mesh(mergedGeo, mat);
  mesh.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return { mesh, geo: mergedGeo, mat };
}

export interface WetBoulderPlacement {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  rz: number;
  col: string;
  mossAmt: number;
  inChannel: boolean;
}

/** Generate ~38 rugged asymmetrical granite boulder clusters + warm submerged cobbles. */
export function generateWetBoulderSpecs(): WetBoulderPlacement[] {
  const specs: WetBoulderPlacement[] = [];
  const rng = makeRng(88317);

  interface ClusterAnchor {
    xOffset: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    mossAmt: number;
    inChannel: boolean;
    side?: -1 | 1;
  }

  const anchors: ClusterAnchor[] = [
    // Upper plunge pool left granite cluster (z ~ -6.4)
    { side: -1, xOffset: 0.06, z: -6.42, sx: 0.44, sy: 0.24, sz: 0.36, mossAmt: 0.92, inChannel: true },
    { side: -1, xOffset: 0.30, z: -6.22, sx: 0.22, sy: 0.14, sz: 0.18, mossAmt: 0.45, inChannel: true },
    // Upper plunge pool center-divider & right mossy shelf boulders (visible in BOTH ref0 & water_closeup!)
    { xOffset: -0.18, z: -5.84, sx: 0.36, sy: 0.18, sz: 0.30, mossAmt: 0.86, inChannel: true },
    { side: 1, xOffset: -0.12, z: -5.76, sx: 0.44, sy: 0.20, sz: 0.34, mossAmt: 0.88, inChannel: true },
    { xOffset: 0.56, z: -5.25, sx: 0.26, sy: 0.14, sz: 0.20, mossAmt: 0.20, inChannel: true },
    // Lower plunge pool left craggy bank cluster (z ~ -3.8)
    { side: -1, xOffset: 0.08, z: -3.82, sx: 0.46, sy: 0.24, sz: 0.36, mossAmt: 0.85, inChannel: true },
    { side: -1, xOffset: 0.30, z: -3.62, sx: 0.22, sy: 0.12, sz: 0.19, mossAmt: 0.28, inChannel: true },
    { side: -1, xOffset: -0.08, z: -3.50, sx: 0.16, sy: 0.10, sz: 0.15, mossAmt: 0.88, inChannel: true },
    // Lower plunge pool right mossy slab cluster (prominently visible in ref0!)
    { side: 1, xOffset: -0.06, z: -3.56, sx: 0.44, sy: 0.20, sz: 0.34, mossAmt: 0.84, inChannel: true },
    { side: 1, xOffset: -0.34, z: -3.38, sx: 0.18, sy: 0.10, sz: 0.16, mossAmt: 0.18, inChannel: true },
    // Mid-brook left bend asymmetric granite cluster (z ~ -2.55)
    { side: -1, xOffset: 0.08, z: -2.62, sx: 0.40, sy: 0.20, sz: 0.30, mossAmt: 0.90, inChannel: true },
    { side: -1, xOffset: 0.30, z: -2.46, sx: 0.19, sy: 0.11, sz: 0.16, mossAmt: 0.32, inChannel: true },
    { side: -1, xOffset: 0.18, z: -2.82, sx: 0.14, sy: 0.09, sz: 0.13, mossAmt: 0.68, inChannel: true },
    // Two wet mid-stream stones carving streaky downstream V-wakes (visible in both water_closeup & ref0!)
    { xOffset: -0.06, z: -1.86, sx: 0.24, sy: 0.12, sz: 0.18, mossAmt: 0.14, inChannel: true },
    { xOffset: 0.22, z: -2.96, sx: 0.22, sy: 0.11, sz: 0.17, mossAmt: 0.22, inChannel: true },
    // Foreground right shoreline rugged granite cluster (z ~ -1.48)
    { side: 1, xOffset: -0.06, z: -1.52, sx: 0.42, sy: 0.19, sz: 0.32, mossAmt: 0.88, inChannel: true },
    { side: 1, xOffset: -0.28, z: -1.36, sx: 0.19, sy: 0.10, sz: 0.17, mossAmt: 0.30, inChannel: true },
    { side: 1, xOffset: -0.10, z: -1.24, sx: 0.13, sy: 0.08, sz: 0.12, mossAmt: 0.62, inChannel: true },
    // Foreground left mossy bank boulder (z ~ -0.78, clear of threshold)
    { side: -1, xOffset: 0.08, z: -0.78, sx: 0.28, sy: 0.13, sz: 0.23, mossAmt: 0.80, inChannel: true },
    { side: -1, xOffset: 0.24, z: -0.66, sx: 0.14, sy: 0.08, sz: 0.13, mossAmt: 0.22, inChannel: true },
  ];

  // Rich wet granite/slate tones (NOT pitch-black!)
  const wetGranitePalette = ['#385054', '#425B5E', '#2F464B'];

  for (const a of anchors) {
    let bx: number;
    if (a.side === -1) {
      bx = streamLeftX(a.z) + a.xOffset;
    } else if (a.side === 1) {
      bx = streamRightX(a.z) + a.xOffset;
    } else {
      bx = streamCenterX(a.z) + a.xOffset;
    }
    const wy = streamSurfaceY(a.z);
    const by = a.side === undefined ? wy - a.sy * 0.12 : wy + a.sy * 0.14;

    specs.push({
      x: bx,
      y: by,
      z: a.z,
      sx: a.sx,
      sy: a.sy,
      sz: a.sz,
      rx: (rng() - 0.5) * 0.24,
      ry: rng() * TAU,
      rz: (rng() - 0.5) * 0.22,
      col: wetGranitePalette[Math.floor(rng() * wetGranitePalette.length)],
      mossAmt: a.mossAmt,
      inChannel: a.inChannel,
    });
  }

  // 14 warm sunlit river cobbles submerged cleanly inside shallow crystal zones (z <= -0.58)
  const cobblePalette = ['#4E7260', '#5E7C60', '#6E8562', '#3E625B'];
  for (let i = 0; i < 14; i++) {
    const z = -0.60 - (i / 14) * 5.25 + (rng() - 0.5) * 0.22;
    if (z > -4.35 && z < -3.88) continue;
    const lx = streamLeftX(z);
    const rx = streamRightX(z);
    const u = 0.18 + rng() * 0.64;
    const x = mix(lx, rx, u);
    const bed = cliffAndBedY(x, z);
    const wy = streamSurfaceY(z);
    const maxR = Math.max(0.045, Math.min(0.105, (wy - bed) * 0.60));

    specs.push({
      x,
      y: bed + maxR * 0.14,
      z,
      sx: maxR * (1.18 + rng() * 0.42),
      sy: maxR * 0.38,
      sz: maxR * (0.94 + rng() * 0.36),
      rx: (rng() - 0.5) * 0.14,
      ry: rng() * TAU,
      rz: (rng() - 0.5) * 0.14,
      col: cobblePalette[Math.floor(rng() * cobblePalette.length)],
      mossAmt: 0.0,
      inChannel: false,
    });
  }

  return specs;
}

/**
 * Build instanced rugged granite/slate boulders with stone texture + glossy wet bases (`roughness: 0.18`)
 * transitioning to velvety emerald-moss caps (`roughness: 0.80`) in 1 draw call (~10.2k tris).
 */
function buildWetRiverBoulders(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank,
  specs: WetBoulderPlacement[]
): { inst: THREE.InstancedMesh; geo: THREE.BufferGeometry; mat: THREE.Material } {
  const geo = makeRuggedGraniteGeo(1.0, 1.0, 1.0, 3.14);

  const mat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.cc0.medievalStoneAlbedo,
    normalMap: bank.cc0.medievalStoneNormal,
    normalScale: 1.15,
    roughness: 0.18,
    metalness: 0.06,
    shadowLift: 0.46,
    sunRim: 0.30,
    highlightGlow: 0.20,
    brushStrength: 0.72,
    albedoLift: 0.56,
    fogScale: 0,
    stencilRef,
  });

  const baseCompile = mat.onBeforeCompile;
  mat.customProgramCacheKey = () => 'meadow-painterly-std-v2-wet-granite';
  mat.onBeforeCompile = (shader, renderer) => {
    baseCompile.call(mat, shader, renderer);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aMossAmt;
         varying float vBoulderLocalY;
         varying float vMossAmt;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vBoulderLocalY = position.y;
         vMossAmt = aMossAmt;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vBoulderLocalY;
         varying float vMossAmt;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float mossNoise = (pmNoise(vPmWorldPos.xz * 7.5) - 0.5) * 0.36 + (pmNoise(vPmWorldPos.xz * 16.0) - 0.5) * 0.18;
         float wetHeightMask = smoothstep(-0.02, 0.36, vBoulderLocalY + (vPmWorldNorm.y - 0.40) * 0.42 + mossNoise);
         float mossCap = clamp(wetHeightMask * vMossAmt, 0.0, 1.0);
         vec3 velvetMossLin = pow(vec3(0.22, 0.43, 0.22), vec3(2.2));
         diffuseColor.rgb = mix(diffuseColor.rgb, velvetMossLin, mossCap * 0.90);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = mix(0.18, 0.80, mossCap);`
      );
  };

  const inst = new THREE.InstancedMesh(geo, mat, specs.length);
  inst.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  inst.castShadow = false;
  inst.receiveShadow = true;

  const mossAttr = new Float32Array(specs.length);
  const dummy = new THREE.Object3D();
  const c = new THREE.Color();

  specs.forEach((s, idx) => {
    dummy.position.set(s.x, s.y, s.z);
    dummy.rotation.set(s.rx, s.ry, s.rz);
    dummy.scale.set(s.sx, s.sy, s.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
    c.set(s.col);
    inst.setColorAt(idx, c);
    mossAttr[idx] = s.mossAmt;
  });

  geo.setAttribute('aMossAmt', new THREE.InstancedBufferAttribute(mossAttr, 1));
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();

  return { inst, geo, mat };
}

export interface WaterfallStrandSpec {
  cx: number;
  width: number;
  topY: number;
  botY: number;
  feedZ: number;
  lipZ: number;
  botZ: number;
  bulgeZ: number;
  lipDropL: number;
  lipDropR: number;
  segX: number;
  segY: number;
}

export const UPPER_CASCADE_SPECS: readonly WaterfallStrandSpec[] = [
  // West gorge ribbons (center-stage in water_closeup)
  { cx: -0.02, width: 0.56, topY: 2.74, botY: 1.27, feedZ: -7.24, lipZ: -6.78, botZ: -6.30, bulgeZ: 0.08, lipDropL: 0.09, lipDropR: 0.04, segX: 10, segY: 20 },
  { cx: 0.56, width: 0.68, topY: 2.62, botY: 1.27, feedZ: -7.18, lipZ: -6.68, botZ: -6.22, bulgeZ: 0.09, lipDropL: 0.05, lipDropR: 0.07, segX: 12, segY: 20 },
  { cx: 1.04, width: 0.38, topY: 2.54, botY: 1.27, feedZ: -7.22, lipZ: -6.76, botZ: -6.30, bulgeZ: 0.06, lipDropL: 0.04, lipDropR: 0.09, segX: 8, segY: 18 },
  // Hero East gorge ribbons (spanning BOTH water_closeup right half AND dead-center ref0!)
  { cx: 1.80, width: 0.54, topY: 2.72, botY: 1.27, feedZ: -7.24, lipZ: -6.76, botZ: -6.30, bulgeZ: 0.08, lipDropL: 0.07, lipDropR: 0.04, segX: 10, segY: 18 },
  { cx: 2.38, width: 0.68, topY: 2.64, botY: 1.27, feedZ: -7.18, lipZ: -6.68, botZ: -6.22, bulgeZ: 0.09, lipDropL: 0.05, lipDropR: 0.06, segX: 10, segY: 18 },
  { cx: 2.94, width: 0.52, topY: 2.58, botY: 1.27, feedZ: -7.22, lipZ: -6.74, botZ: -6.28, bulgeZ: 0.07, lipDropL: 0.04, lipDropR: 0.08, segX: 9, segY: 18 },
  { cx: 3.44, width: 0.42, topY: 2.50, botY: 1.27, feedZ: -7.24, lipZ: -6.78, botZ: -6.32, bulgeZ: 0.06, lipDropL: 0.04, lipDropR: 0.09, segX: 8, segY: 18 },
];

export const LOWER_CASCADE_SPECS: readonly WaterfallStrandSpec[] = [
  // Lower stepped chutes (x in [-0.50, +2.42]): joins upper pool seamlessly (topY >= 1.33) and shines in BOTH cameras!
  { cx: -0.22, width: 0.58, topY: 1.345, botY: 0.67, feedZ: -4.52, lipZ: -4.22, botZ: -3.86, bulgeZ: 0.07, lipDropL: 0.05, lipDropR: 0.03, segX: 10, segY: 16 },
  { cx: 0.40, width: 0.64, topY: 1.340, botY: 0.67, feedZ: -4.48, lipZ: -4.16, botZ: -3.82, bulgeZ: 0.08, lipDropL: 0.03, lipDropR: 0.04, segX: 12, segY: 16 },
  { cx: 1.06, width: 0.66, topY: 1.340, botY: 0.67, feedZ: -4.48, lipZ: -4.16, botZ: -3.82, bulgeZ: 0.08, lipDropL: 0.03, lipDropR: 0.04, segX: 11, segY: 16 },
  { cx: 1.72, width: 0.62, topY: 1.335, botY: 0.67, feedZ: -4.50, lipZ: -4.18, botZ: -3.84, bulgeZ: 0.07, lipDropL: 0.03, lipDropR: 0.05, segX: 10, segY: 16 },
  { cx: 2.22, width: 0.42, topY: 1.330, botY: 0.67, feedZ: -4.52, lipZ: -4.22, botZ: -3.86, bulgeZ: 0.06, lipDropL: 0.03, lipDropR: 0.06, segX: 8, segY: 16 },
];

/** Evaluate a point on a parabolic cascade strand for both mesh geometry and oil-dab foam placement. */
export function evalCascadePoint(
  spec: WaterfallStrandSpec,
  uNorm: number,
  t: number
): THREE.Vector3 {
  const { cx, width, topY, botY, feedZ, lipZ, botZ, bulgeZ, lipDropL, lipDropR } = spec;
  const rawX = uNorm * (width * 0.5);
  const lateralCurve = (1.0 - uNorm * uNorm) * bulgeZ;
  const edgeDrop = uNorm < 0 ? Math.abs(uNorm) * lipDropL : Math.abs(uNorm) * lipDropR;
  const lipWave = Math.sin(uNorm * 4.2 + cx * 2.5) * 0.024;
  const localTopY = topY - edgeDrop + lipWave;

  let y: number;
  let z: number;
  if (t < 0.16) {
    const k = t / 0.16;
    y = mix(localTopY, localTopY - 0.04, k * k);
    z = mix(feedZ, lipZ, k) + lateralCurve * k;
  } else {
    const k = (t - 0.16) / 0.84;
    const archFactor = Math.sin(k * Math.PI * 0.56);
    y = mix(localTopY - 0.04, botY, Math.pow(k, 1.38));
    const ribbonFlute = Math.sin(uNorm * 7.5 + cx * 1.9) * 0.024 * smoothstep(0.10, 0.78, k);
    z = mix(lipZ, botZ, archFactor) + lateralCurve + ribbonFlute;
  }

  const flareX = rawX * (1.0 + smoothstep(0.55, 1.0, t) * 0.16);
  return new THREE.Vector3(cx + flareX, y, z);
}

/** Create a curved 3D parabolic waterfall ribbon with organic stepped lip profile. */
function makeParabolicCascadePart(
  spec: WaterfallStrandSpec,
  centroid: THREE.Vector3
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(spec.width, 1.0, spec.segX, spec.segY);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const rawX = pos.getX(i);
    const v = uv.getY(i);
    const t = 1.0 - v;
    const uNorm = rawX / (spec.width * 0.5);
    const pt = evalCascadePoint(spec, uNorm, t);
    pos.setXYZ(i, pt.x - centroid.x, pt.y - centroid.y, pt.z - centroid.z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Build staggered multi-strand 3D waterfall curtains shining in both water_closeup & ref0 (1 draw call). */
function buildWaterfallCurtain(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank
): { mesh: THREE.Mesh; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial } {
  const centroid = new THREE.Vector3(1.25, 1.65, -5.85);

  const parts = [
    ...UPPER_CASCADE_SPECS.map((s) => makeParabolicCascadePart(s, centroid)),
    ...LOWER_CASCADE_SPECS.map((s) => makeParabolicCascadePart(s, centroid)),
  ];
  const geo = mergeSculptedParts(parts);

  const mat = makeStencilShaderMat(stencilRef, {
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      tFoamCaustic: { value: bank.waterFoamCaustic },
      tFlowNormal: { value: bank.waterFlowNormal },
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uSunDir: WORLD_ATMO_UNIFORMS.uSunDir,
      uBoost: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D tFoamCaustic;
      uniform sampler2D tFlowNormal;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uBoost;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;

      float wfHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float wfNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(wfHash(i), wfHash(i + vec2(1.0, 0.0)), f.x),
          mix(wfHash(i + vec2(0.0, 1.0)), wfHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        float tFall = 1.0 - vUv.y;
        float speedBoost = 1.0 + uBoost * 0.28;

        vec2 nWarp = texture2D(tFlowNormal, vec2(vUv.x * 1.15, vUv.y * 0.55 + uTime * 0.98 * speedBoost)).xy * 2.0 - 1.0;
        float wFbm = wfNoise(vec2(vUv.x * 5.2 + nWarp.x * 0.4, vUv.y * 3.8 + uTime * 1.65 * speedBoost));
        float wFine = wfNoise(vec2(vUv.x * 11.4 - wFbm * 0.6, vUv.y * 5.5 + uTime * 2.25 * speedBoost));

        vec2 uvA = vec2(vUv.x * 1.28 + nWarp.x * 0.065, vUv.y * 0.62 + uTime * 1.24 * speedBoost);
        vec2 uvB = vec2(vUv.x * 2.13 - nWarp.x * 0.055 + 0.37, vUv.y * 1.04 + uTime * 1.82 * speedBoost);
        vec2 uvChurn = vec2(vUv.x * 1.85 + nWarp.x * 0.06, vUv.y * 1.55 + uTime * 1.48 * speedBoost);

        vec3 detA = texture2D(tFoamCaustic, uvA).rgb;
        vec3 detB = texture2D(tFoamCaustic, uvB).rgb;
        float foamImpact = texture2D(tFoamCaustic, uvChurn).r;

        float lacy = clamp(detA.r * 0.56 + detB.r * 0.54, 0.0, 1.0);
        float streak = clamp(detA.b * 0.52 + detB.b * 0.48, 0.0, 1.0);
        float silkyFlow = clamp(lacy * 0.54 + streak * 0.26 + wFbm * 0.28 + wFine * 0.16, 0.0, 1.0);

        float lipGlassy = 1.0 - smoothstep(0.05, 0.22, tFall);
        float lipCurl = smoothstep(0.03, 0.18, tFall) * (1.0 - smoothstep(0.28, 0.46, tFall));
        float plungeApron = smoothstep(0.68, 0.95, tFall);

        float sideFade = smoothstep(0.0, 0.20, vUv.x) * (1.0 - smoothstep(0.80, 1.0, vUv.x));
        float topFade = 0.84 + 0.16 * smoothstep(0.0, 0.07, tFall);
        float botFade = 1.0 - smoothstep(0.92, 1.0, tFall);

        vec3 deepWater = vec3(0.045, 0.30, 0.31);
        vec3 midJade = vec3(0.18, 0.64, 0.60);
        vec3 silkyMint = vec3(0.82, 0.97, 0.95);
        vec3 foamWhite = vec3(0.98, 1.00, 0.99);

        vec3 rawN = gl_FrontFacing ? vWorldNorm : -vWorldNorm;
        vec3 N = normalize(rawN + vec3(nWarp.x * 0.26, 0.0, nWarp.y * 0.18));
        vec3 V = normalize(cameraPosition - vWorldPos);
        float sunFace = clamp(dot(N, normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
        float rimGlow = pow(1.0 - max(dot(N, V), 0.0), 2.3);

        vec3 waterCol = mix(deepWater, midJade, sunFace * 0.72 + lipGlassy * 0.50 + rimGlow * 0.26);

        float aeratedMask = clamp(
          smoothstep(0.34, 0.84, silkyFlow + tFall * 0.12) +
          lipGlassy * 0.28 * (0.55 + lacy * 0.45) +
          lipCurl * (0.46 + lacy * 0.44) +
          plungeApron * (0.54 + foamImpact * 0.54),
          0.0,
          1.0
        );

        vec3 colSrgb = mix(waterCol, silkyMint, smoothstep(0.18, 0.64, aeratedMask));
        colSrgb = mix(colSrgb, foamWhite, smoothstep(0.56, 0.92, aeratedMask));
        colSrgb += vec3(0.09, 0.17, 0.15) * (rimGlow * 0.42 + uBoost * 0.38);

        vec3 linCol = pow(max(colSrgb, vec3(0.0)), vec3(2.2));
        vec3 H = normalize(normalize(uSunDir) + V);
        float specGlint = pow(max(dot(N, H), 0.0), 82.0) * (0.45 + aeratedMask * 0.55);
        linCol += vec3(1.28, 1.26, 1.10) * specGlint + vec3(0.12, 0.18, 0.16) * pow(aeratedMask, 2.2);

        float coreDensity = mix(0.50, 0.95, clamp(aeratedMask * 0.88 + plungeApron * 0.36, 0.0, 1.0));
        float alpha = coreDensity * sideFade * topFade * (0.35 + 0.65 * botFade);
        gl_FragColor = vec4(linCol, clamp(alpha, 0.0, 0.96));
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(centroid);
  mesh.renderOrder = RENDER_ORDER.POCKET_VFX;
  mesh.castShadow = false;
  return { mesh, geo, mat };
}

/**
 * Build contoured stream + plunge pool surface (18 × 46 grid) with high-contrast Fresnel canopy/sky mirror,
 * sunlit pebble shimmer, directional downstream V-wakes, and seamless threshold blending.
 */
function buildStreamSurface(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank,
  boulderSpecs: WetBoulderPlacement[]
): { mesh: THREE.Mesh; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial } {
  const centroid = new THREE.Vector3(0.24, 0.78, -3.40);
  const wakeBoulders = boulderSpecs.filter((b) => b.inChannel);

  const buildSection = (zStart: number, zEnd: number, segX: number, segZ: number, uvStart: number, uvEnd: number) => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const bankDistArr: number[] = [];
    const depthArr: number[] = [];
    const plungeArr: number[] = [];
    const wakeArr: number[] = [];
    const speedArr: number[] = [];
    const spillArr: number[] = [];
    const indices: number[] = [];

    for (let iz = 0; iz <= segZ; iz++) {
      const tz = iz / segZ;
      const z = mix(zStart, zEnd, tz);
      const lx = streamLeftX(z);
      const rx = streamRightX(z);
      const waterY = streamSurfaceY(z);
      const vFlow = mix(uvStart, uvEnd, tz);
      const spillLip = z <= -4.12 ? smoothstep(-4.44, -4.15, z) : 0.0;

      for (let ix = 0; ix <= segX; ix++) {
        const ux = ix / segX;
        const x = mix(lx, rx, ux);

        const bankDist = Math.sin(ux * Math.PI);
        const bed = cliffAndBedY(x, z);
        const depth = Math.max(0.014, waterY - bed);

        // Boiling plunge pool rings beneath upper (west + hero east) & lower stepped cascades
        const dUpperWL = Math.hypot((x + 0.02) * 1.25, (z + 6.28) * 1.65);
        const dUpperWM = Math.hypot((x - 0.56) * 1.15, (z + 6.20) * 1.65);
        const dUpperEL = Math.hypot((x - 1.80) * 1.20, (z + 6.28) * 1.65);
        const dUpperEM = Math.hypot((x - 2.38) * 1.12, (z + 6.20) * 1.65);
        const dUpperER = Math.hypot((x - 2.94) * 1.18, (z + 6.26) * 1.65);
        const dLowerL = Math.hypot((x + 0.22) * 1.22, (z + 3.86) * 1.70);
        const dLowerML = Math.hypot((x - 0.40) * 1.15, (z + 3.82) * 1.70);
        const dLowerMR = Math.hypot((x - 1.06) * 1.15, (z + 3.82) * 1.70);
        const dLowerR = Math.hypot((x - 1.72) * 1.18, (z + 3.84) * 1.70);
        const dLowerE = Math.hypot((x - 2.22) * 1.28, (z + 3.86) * 1.70);

        const plunge = clamp01(
          Math.exp(-dUpperWL * dUpperWL * 2.5) * 1.08 +
            Math.exp(-dUpperWM * dUpperWM * 2.3) * 1.16 +
            Math.exp(-dUpperEL * dUpperEL * 2.4) * 1.10 +
            Math.exp(-dUpperEM * dUpperEM * 2.3) * 1.16 +
            Math.exp(-dUpperER * dUpperER * 2.4) * 1.08 +
            Math.exp(-dLowerL * dLowerL * 2.5) * 1.06 +
            Math.exp(-dLowerML * dLowerML * 2.4) * 1.14 +
            Math.exp(-dLowerMR * dLowerMR * 2.4) * 1.14 +
            Math.exp(-dLowerR * dLowerR * 2.4) * 1.10 +
            Math.exp(-dLowerE * dLowerE * 2.5) * 1.02
        );

        // Directional downstream streaky V-wake trailing along +z behind boulders (ZERO circular lace doilies!)
        let wake = 0;
        for (const b of wakeBoulders) {
          const dx = x - b.x;
          const dz = z - b.z;
          const rxB = Math.max(0.12, b.sx * 0.74);
          const rzB = Math.max(0.10, b.sz * 0.72);
          if (dz >= -rzB && dz <= 0.76) {
            if (dz < 0) {
              const dFront = Math.hypot(dx / rxB, dz / rzB);
              const bow = Math.exp(-Math.pow((dFront - 1.0) / 0.22, 2)) * 0.42 * smoothstep(-rzB, 0.0, dz);
              if (bow > wake) wake = bow;
            } else {
              const tTail = dz / 0.76;
              const armX = rxB * 0.62 + dz * 0.32;
              const armDist = Math.abs(Math.abs(dx) - armX);
              const vArms = Math.exp(-Math.pow(armDist / (0.065 + tTail * 0.085), 2)) * (1.0 - smoothstep(0.10, 1.0, tTail));
              const eddyCore = Math.exp(-Math.pow(dx / (rxB * 0.75), 2)) * Math.exp(-tTail * 3.4) * 0.76;
              const tailWake = Math.max(vArms * 0.85, eddyCore);
              if (tailWake > wake) wake = tailWake;
            }
          }
        }

        const widthFactor = clamp01(1.38 / Math.max(0.95, rx - lx));
        const speed = clamp01(0.38 + widthFactor * 0.45 + plunge * 0.3 + spillLip * 0.25);

        const swell = plunge * 0.015;
        positions.push(x - centroid.x, waterY + swell - centroid.y, z - centroid.z);

        uvs.push(ux * 1.25, vFlow);
        bankDistArr.push(bankDist);
        depthArr.push(depth);
        plungeArr.push(plunge);
        wakeArr.push(clamp01(wake));
        speedArr.push(speed);
        spillArr.push(spillLip);
      }
    }

    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * (segX + 1) + ix;
        const b = a + 1;
        const c = a + (segX + 1);
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('aBankDist', new THREE.Float32BufferAttribute(bankDistArr, 1));
    g.setAttribute('aDepth', new THREE.Float32BufferAttribute(depthArr, 1));
    g.setAttribute('aPlunge', new THREE.Float32BufferAttribute(plungeArr, 1));
    g.setAttribute('aWake', new THREE.Float32BufferAttribute(wakeArr, 1));
    g.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speedArr, 1));
    g.setAttribute('aSpill', new THREE.Float32BufferAttribute(spillArr, 1));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  };

  const upperPoolGeo = buildSection(-6.74, -4.14, 22, 18, 3.8, 2.45);
  const lowerStreamGeo = buildSection(-3.92, -0.06, 20, 30, 2.4, 0.0);
  const geo = mergeSculptedParts([upperPoolGeo, lowerStreamGeo]);

  const mat = makeStencilShaderMat(stencilRef, {
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      tFlowNormal: { value: bank.waterFlowNormal },
      tFoamCaustic: { value: bank.waterFoamCaustic },
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uSunDir: WORLD_ATMO_UNIFORMS.uSunDir,
      uBoost: { value: 0 },
    },
    vertexShader: `
      attribute float aBankDist;
      attribute float aDepth;
      attribute float aPlunge;
      attribute float aWake;
      attribute float aSpeed;
      attribute float aSpill;
      varying vec2 vUv;
      varying float vBankDist;
      varying float vDepth;
      varying float vPlunge;
      varying float vWake;
      varying float vSpeed;
      varying float vSpill;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;

      void main() {
        vUv = uv;
        vBankDist = aBankDist;
        vDepth = aDepth;
        vPlunge = aPlunge;
        vWake = aWake;
        vSpeed = aSpeed;
        vSpill = aSpill;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D tFlowNormal;
      uniform sampler2D tFoamCaustic;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uBoost;

      varying vec2 vUv;
      varying float vBankDist;
      varying float vDepth;
      varying float vPlunge;
      varying float vWake;
      varying float vSpeed;
      varying float vSpill;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;

      void main() {
        float flowBoost = 1.0 + uBoost * 0.24;

        // 1) Crisp multi-scale normal ripples perturbing Fresnel sky/canopy reflection sharply
        vec2 uvN1 = vec2(vUv.x * 1.95, vUv.y * 2.15 + uTime * 0.48 * flowBoost);
        vec2 uvN2 = vec2(vUv.x * 3.15 - 0.14, vUv.y * 3.25 + uTime * 0.32 * flowBoost);
        vec3 n1 = texture2D(tFlowNormal, uvN1).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(tFlowNormal, uvN2).xyz * 2.0 - 1.0;

        float plungeRipple = sin(vPlunge * 30.0 + uTime * 5.2) * vPlunge * 0.24;
        vec2 nMix = (n1.xy * 0.60 + n2.xy * 0.50) * (0.72 + vSpeed * 0.45) + vec2(plungeRipple, plungeRipple * 0.8);

        vec3 baseN = normalize(vWorldNorm);
        vec3 approxFwd = normalize(cross(vec3(1.0, 0.0, 0.0), baseN));
        vec3 worldRight = normalize(cross(baseN, approxFwd));
        vec3 worldFwd = normalize(cross(worldRight, baseN));
        vec3 N = normalize(baseN + worldRight * (nMix.x * 0.78) + worldFwd * (nMix.y * 0.78));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float NdotV = max(dot(N, V), 0.0);

        // 2) High-contrast Fresnel canopy/sky mirror reflection (vivid in close-up + luminous emerald jewel in ref0!)
        float schlick = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);
        float rippleMirror = 0.06 + 0.94 * pow(1.0 - NdotV, 3.1);
        float fresnel = mix(schlick, rippleMirror, 0.58);

        vec3 R = reflect(-V, N);
        float skyGap = (1.0 - smoothstep(0.10, 0.52, abs(R.x))) * smoothstep(0.10, 0.54, R.y);
        float canopyDapple = sin(R.x * 9.5 + R.z * 7.0 + uTime * 0.25) * 0.5 + 0.5;
        vec3 deepPineRefl = vec3(0.045, 0.28, 0.26);
        vec3 sunlitCanopy = vec3(0.22, 0.62, 0.48);
        vec3 sunlitSkyGap = vec3(0.86, 0.99, 0.92);
        vec3 reflSrgb = mix(deepPineRefl, sunlitCanopy, smoothstep(-0.08, 0.38, R.y) * (0.42 + 0.58 * canopyDapple));
        reflSrgb = mix(reflSrgb, sunlitSkyGap, skyGap * 0.94);

        // 3) Crystal-clear sunlit turquoise-emerald shallows -> deep emerald-jade pool
        vec3 shallowSrgb = vec3(0.36, 0.90, 0.84);
        vec3 midSrgb     = vec3(0.095, 0.54, 0.52);
        vec3 deepSrgb    = vec3(0.032, 0.24, 0.27);

        float midMix = smoothstep(0.02, 0.16, vDepth);
        float deepMix = smoothstep(0.12, 0.34, vDepth);
        vec3 bodySrgb = mix(shallowSrgb, midSrgb, midMix);
        bodySrgb = mix(bodySrgb, deepSrgb, deepMix);

        float transmit = exp(-vDepth * 2.25);

        // 4) Golden-aqua sunlit refractive caustics shimmering over shallow pebbles
        vec2 uvC1 = vec2(vUv.x * 1.95, vUv.y * 2.25 + uTime * 0.22) + nMix * 0.14;
        vec2 uvC2 = vec2(vUv.x * 2.75 + 0.31, vUv.y * 2.80 + uTime * 0.15) - nMix * 0.11;
        float c1 = texture2D(tFoamCaustic, uvC1).g;
        float c2 = texture2D(tFoamCaustic, uvC2).g;
        float caustic = pow(clamp(c1 * 0.62 + c2 * 0.56, 0.0, 1.25), 1.85);
        float shallowMask = (1.0 - smoothstep(0.04, 0.28, vDepth)) * smoothstep(0.05, 0.28, vBankDist);

        // 5) Directional streaky V-wakes, upper-pool spill streaks & turbulent plunge foam
        vec2 uvWakeA = vec2(vUv.x * 3.80, vUv.y * 1.25 + uTime * 0.58 * flowBoost) + nMix * 0.05;
        vec2 uvWakeB = vec2(vUv.x * 5.20 + 0.19, vUv.y * 1.65 + uTime * 0.80 * flowBoost) - nMix * 0.04;
        float wfA = texture2D(tFoamCaustic, uvWakeA).r;
        float wfB = texture2D(tFoamCaustic, uvWakeB).b;
        float streakyFoam = clamp(wfA * 0.58 + wfB * 0.52, 0.0, 1.0);

        vec2 uvPlunge = vec2(vUv.x * 2.15, vUv.y * 2.35 + uTime * 0.45 * flowBoost) + nMix * 0.06;
        float pFoam = texture2D(tFoamCaustic, uvPlunge).r;

        float plungeFoam = smoothstep(0.24, 0.78, pFoam + vPlunge * 0.68) * smoothstep(0.10, 0.76, vPlunge);
        float wakeFoam = smoothstep(0.32, 0.80, streakyFoam + vWake * 0.60) * smoothstep(0.14, 0.76, vWake) * 0.86;
        float spillLipFoam = smoothstep(0.22, 0.76, streakyFoam + vSpill * 0.46) * vSpill * 0.88;
        float flowTrail = smoothstep(0.84, 0.98, streakyFoam) * vSpeed * 0.20 * smoothstep(0.22, 0.55, vBankDist);
        float foamMask = clamp(max(max(plungeFoam, spillLipFoam), max(wakeFoam, flowTrail)), 0.0, 1.0);

        vec3 waterSrgb = mix(bodySrgb, reflSrgb, clamp(fresnel * 1.08, 0.0, 0.78));
        waterSrgb += vec3(0.08, 0.16, 0.15) * uBoost;

        vec3 foamShadow = vec3(0.64, 0.91, 0.89);
        vec3 foamCrest = vec3(0.97, 1.00, 0.99);
        vec3 foamCol = mix(foamShadow, foamCrest, smoothstep(0.35, 0.88, foamMask));

        vec3 baseLinear = pow(max(waterSrgb, vec3(0.0)), vec3(2.2));
        vec3 foamLinear = pow(max(foamCol, vec3(0.0)), vec3(2.2));

        // Warm sunlit turquoise-amber shallow pebble shimmer & caustics
        baseLinear += vec3(0.42, 0.88, 0.68) * caustic * shallowMask * 0.78;

        // Crisp HDR sun & canopy-gap diamond glints sparkling across ripples
        vec3 sunDir = normalize(uSunDir);
        vec3 Hsun = normalize(sunDir + V);
        vec3 Hsky = normalize(vec3(-0.04, 0.96, 0.22) + V);
        float specPin = pow(max(dot(N, Hsun), 0.0), 210.0);
        float specTight = pow(max(dot(N, Hsun), 0.0), 38.0);
        float specZenith = pow(max(dot(N, Hsky), 0.0), 54.0);
        baseLinear +=
          (vec3(2.55, 2.38, 1.85) * specPin +
           vec3(0.62, 0.94, 0.84) * specTight * 0.42 +
           vec3(0.95, 1.18, 1.02) * specZenith * 0.56) * (1.0 - foamMask * 0.72);

        vec3 finalLinear = mix(baseLinear, foamLinear, foamMask);
        finalLinear += vec3(0.08, 0.11, 0.10) * pow(foamMask, 2.2);

        // Organic rippled bank feathering + smooth threshold fade
        float edgeFeather = smoothstep(0.0, 0.11, vBankDist + n1.x * 0.035);
        float thresholdFeather = smoothstep(0.0, 0.08, vUv.y);
        float opticalAlpha = clamp((1.0 - transmit) * 0.88 + fresnel * 0.84, 0.28, 0.94) * edgeFeather * thresholdFeather;
        float foamAlpha = foamMask * 0.94 * smoothstep(0.0, 0.03, vBankDist) * thresholdFeather;
        float alpha = clamp(1.0 - (1.0 - opticalAlpha) * (1.0 - foamAlpha), 0.0, 0.97);

        gl_FragColor = vec4(finalLinear, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(centroid);
  mesh.renderOrder = RENDER_ORDER.POCKET_VFX;
  mesh.castShadow = false;
  return { mesh, geo, mat };
}

/** Build soft billowy plunge-pool mist cards rising at both waterfall bases (1 draw call). */
function buildWaterfallMistCards(
  stencilRef: 1 | 2 | 3
): { mesh: THREE.Mesh; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial } {
  const centroid = new THREE.Vector3(1.10, 1.30, -3.10);
  const parts: THREE.BufferGeometry[] = [];
  const rng = makeRng(72613);

  interface MistCardSpec {
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    rotY: number;
    phase: number;
  }

  const cardSpecs: MistCardSpec[] = [
    { x: 0.28, y: 1.58, z: -6.22, w: 1.44, h: 0.96, rotY: 0.14, phase: 0.2 },
    { x: 2.05, y: 1.62, z: -6.22, w: 1.56, h: 1.00, rotY: 0.18, phase: 1.7 },
    { x: 2.95, y: 1.58, z: -6.24, w: 1.38, h: 0.94, rotY: 0.22, phase: 4.1 },
    { x: 0.22, y: 0.96, z: -3.84, w: 1.42, h: 0.86, rotY: 0.14, phase: 0.9 },
    { x: 1.48, y: 0.98, z: -3.80, w: 1.58, h: 0.92, rotY: 0.20, phase: 2.5 },
  ];

  for (const s of cardSpecs) {
    const p = new THREE.PlaneGeometry(s.w, s.h, 1, 1);
    p.rotateY(s.rotY);
    p.translate(s.x - centroid.x, s.y - centroid.y, s.z - centroid.z);
    const count = p.attributes.position.count;
    const phaseArr = new Float32Array(count).fill(s.phase + rng() * 0.2);
    p.setAttribute('aPhase', new THREE.BufferAttribute(phaseArr, 1));
    parts.push(p);
  }

  const geo = mergeSculptedParts(parts);

  const mat = makeStencilShaderMat(stencilRef, {
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uBoost: { value: 0 },
    },
    vertexShader: `
      attribute float aPhase;
      uniform float uTime;
      varying vec2 vUv;
      varying float vPhase;
      void main() {
        vUv = uv;
        vPhase = aPhase;
        vec3 p = position;
        float rise = sin(uTime * 0.68 + aPhase) * 0.06;
        float sway = cos(uTime * 0.52 + aPhase * 1.3) * 0.07;
        p.y += rise * uv.y;
        p.x += sway * (0.4 + 0.6 * uv.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uBoost;
      varying vec2 vUv;
      varying float vPhase;

      float mHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float mNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mHash(i), mHash(i + vec2(1.0, 0.0)), f.x),
          mix(mHash(i + vec2(0.0, 1.0)), mHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec2 centered = (vUv - 0.5) * 2.0;
        float radial2 = dot(centered * vec2(1.05, 1.18), centered * vec2(1.05, 1.18));
        float wisp =
          mNoise(vUv * 4.4 + vec2(vPhase, -uTime * 0.30)) * 0.64 +
          mNoise(vUv * 8.8 - vec2(uTime * 0.12, uTime * 0.46)) * 0.36;

        float puff = exp(-radial2 * 2.2) * smoothstep(0.28, 0.85, wisp + 0.25);
        float vertFade = smoothstep(0.0, 0.24, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
        float alpha = puff * vertFade * (0.28 + uBoost * 0.08);

        vec3 mistMint = vec3(0.72, 0.96, 0.92);
        vec3 mistIvory = vec3(0.95, 0.99, 0.98);
        vec3 colSrgb = mix(mistMint, mistIvory, smoothstep(0.25, 0.85, wisp + vUv.y * 0.3));
        vec3 linCol = pow(max(colSrgb, vec3(0.0)), vec3(2.2));
        gl_FragColor = vec4(linCol, clamp(alpha, 0.0, 0.30));
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(centroid);
  mesh.renderOrder = RENDER_ORDER.POCKET_VFX;
  mesh.castShadow = false;
  return { mesh, geo, mat };
}

/** Build dainty sparkling spray droplets rising from upper, eastern, and lower plunge pools (1 draw call). */
function buildPlungeSprayPoints(
  stencilRef: 1 | 2 | 3
): { points: THREE.Points; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial } {
  const centroid = new THREE.Vector3(1.10, 1.30, -2.90);
  const count = 140;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);
  const dirs = new Float32Array(count * 3);

  const rng = makeRng(91205);
  for (let i = 0; i < count; i++) {
    const zone = i % 10;
    let ox: number;
    let oy: number;
    let oz: number;
    if (zone < 3) {
      ox = 0.48 + (rng() - 0.5) * 1.25;
      oy = 1.32;
      oz = -6.24 + (rng() - 0.5) * 0.40;
    } else if (zone < 6) {
      ox = 1.05 + (rng() - 0.5) * 2.55;
      oy = 0.72;
      oz = -3.84 + (rng() - 0.5) * 0.36;
    } else {
      ox = 2.52 + (rng() - 0.5) * 1.65;
      oy = 1.32;
      oz = -6.26 + (rng() - 0.5) * 0.40;
    }

    positions[i * 3 + 0] = ox - centroid.x;
    positions[i * 3 + 1] = oy - centroid.y;
    positions[i * 3 + 2] = oz - centroid.z;

    seeds[i * 3 + 0] = rng();
    seeds[i * 3 + 1] = 0.34 + rng() * 0.40;
    seeds[i * 3 + 2] = 0.60 + rng() * 0.75;

    dirs[i * 3 + 0] = (rng() - 0.5) * 0.28;
    dirs[i * 3 + 1] = 0.38 + rng() * 0.42;
    dirs[i * 3 + 2] = (rng() - 0.25) * 0.30;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  geo.setAttribute('aDir', new THREE.BufferAttribute(dirs, 3));

  const mat = makeStencilShaderMat(stencilRef, {
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uBoost: { value: 0 },
    },
    vertexShader: `
      attribute vec3 aSeed;
      attribute vec3 aDir;
      uniform float uTime;
      uniform float uBoost;
      varying float vAlpha;

      void main() {
        float life = fract(aSeed.x + uTime * aSeed.y);
        float arc = life * (1.0 - 0.34 * life);
        vec3 p = position + aDir * arc;
        p.x += sin(uTime * 1.7 + aSeed.x * 12.0) * 0.04 * life;

        vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPos;
        float dist = max(1.0, -mvPos.z);
        gl_PointSize = clamp((21.0 * aSeed.z * (1.0 + uBoost * 0.20)) / dist, 1.2, 8.0);

        float fadeIn = smoothstep(0.0, 0.16, life);
        float fadeOut = 1.0 - smoothstep(0.45, 1.0, life);
        vAlpha = fadeIn * fadeOut * (0.42 + uBoost * 0.20);
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float core = exp(-d * d * 4.8);
        vec3 sprayCol = pow(vec3(0.88, 0.99, 0.97), vec3(2.2)) * 1.22;
        gl_FragColor = vec4(sprayCol * core, core * vAlpha);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.position.copy(centroid);
  points.renderOrder = RENDER_ORDER.POCKET_VFX;
  points.frustumCulled = false;
  points.castShadow = false;
  return { points, geo, mat };
}

/**
 * Creates the physical multi-tier forest waterfall, wet mossy granite gorge, rugged boulder clusters,
 * crystal Beer-Lambert/Fresnel stream surface, and rising plunge-pool spray & mist for Left Gateway (stencilRef = 1).
 * Budget: 6 main draw calls, 0 shadow-pass draw calls.
 */
export function createForestStreamWater(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank
): PocketWorldHandle {
  const group = new THREE.Group();
  group.name = 'ForestStreamWater';

  const boulderSpecs = generateWetBoulderSpecs();
  const cliff = buildCliffAndRiverbed(stencilRef, bank);
  const boulders = buildWetRiverBoulders(stencilRef, bank, boulderSpecs);
  const waterfall = buildWaterfallCurtain(stencilRef, bank);
  const stream = buildStreamSurface(stencilRef, bank, boulderSpecs);
  const mist = buildWaterfallMistCards(stencilRef);
  const spray = buildPlungeSprayPoints(stencilRef);

  group.add(cliff.mesh, boulders.inst, stream.mesh, waterfall.mesh, mist.mesh, spray.points);

  return {
    group,
    update: (_dt: number, _elapsed: number, boost: number) => {
      waterfall.mat.uniforms.uBoost.value = boost;
      stream.mat.uniforms.uBoost.value = boost;
      mist.mat.uniforms.uBoost.value = boost;
      spray.mat.uniforms.uBoost.value = boost;
    },
    dispose: () => {
      boulders.inst.dispose();
      cliff.geo.dispose();
      boulders.geo.dispose();
      waterfall.geo.dispose();
      stream.geo.dispose();
      mist.geo.dispose();
      spray.geo.dispose();

      cliff.mat.dispose();
      boulders.mat.dispose();
      waterfall.mat.dispose();
      stream.mat.dispose();
      mist.mat.dispose();
      spray.mat.dispose();
    },
  };
}
