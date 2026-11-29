import * as THREE from 'three';
import { createOilDabMesh } from '../../engine/OilDabSystem';
import { WORLD_ATMO_UNIFORMS } from '../../engine/PainterlyMaterial';
import {
  BRIDGE_ANGLE,
  BRIDGE_LENGTH,
  BRIDGE_START_DIST,
  BRIDGE_WIDTH,
  RENDER_ORDER,
  TERRACE_CENTER,
  TERRACE_RADIUS,
  type AtelierModuleHandle,
} from './types';

interface CloudBankSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
  rotX: number;
  rotZ: number;
  seed: number;
  crestBias: number;
  horizonBlend: number;
  driftWeight: number;
}

interface PillowMoundSpec {
  cx: number;
  cy: number;
  cz: number;
  rx: number;
  ry: number;
  rz: number;
  lightBias: number;
  dabBudget: number;
  sizeMult: number;
  horizonMix: number;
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

// Directional upper-right key light sculpting warm peach-ivory crowns against cool periwinkle troughs
const SEA_KEY_DIR = new THREE.Vector3(0.76, 0.58, 0.28).normalize();

/**
 * Lightweight subdivided horizontal cloud-ocean underpainting patch (`10x8`).
 */
function createCloudPatchGeometry(segX = 10, segZ = 8): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(1, 1, segX, segZ);
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

/**
 * Generates the 360-degree softly billowy pastel cloud-ocean underpainting bed (118 patches, 1 DC),
 * gently cradling the lower-right viaduct arcade, lower-left bridge arch, and mid-left ocean banks.
 */
function buildCloudSeaSpecs(): CloudBankSpec[] {
  const rng = makeRng(20261128);
  const specs: CloudBankSpec[] = [];

  const bridgeDirX = Math.sin(BRIDGE_ANGLE);
  const bridgeDirZ = Math.cos(BRIDGE_ANGLE);
  const bridgeRightX = Math.cos(BRIDGE_ANGLE);
  const bridgeRightZ = -Math.sin(BRIDGE_ANGLE);

  // LAYER A: 360-Degree Distant Horizon Pastel Cloud Ocean Floor (34 banks)
  const outerRings: Array<{ count: number; rMin: number; rMax: number; yBase: number; scale: number; horizon: number }> = [
    { count: 17, rMin: 88, rMax: 136, yBase: -2.65, scale: 58, horizon: 0.85 },
    { count: 17, rMin: 46, rMax: 80, yBase: -2.35, scale: 36, horizon: 0.45 },
  ];

  for (const ring of outerRings) {
    for (let i = 0; i < ring.count; i++) {
      const a = (i / ring.count) * Math.PI * 2 + (rng() - 0.5) * 0.16;
      const r = THREE.MathUtils.lerp(ring.rMin, ring.rMax, rng());
      const wx = TERRACE_CENTER.x + Math.cos(a) * r;
      const wz = TERRACE_CENTER.z + Math.sin(a) * r;

      const isLeftHorizon = wx < -18 && wz > -76 && wz < 26;
      const horizonLift = isLeftHorizon ? 0.85 + rng() * 0.45 : rng() * 0.35;
      const sx = ring.scale * (0.88 + rng() * 0.44);
      const sz = ring.scale * (0.72 + rng() * 0.34);

      specs.push({
        x: wx,
        y: ring.yBase + horizonLift - rng() * 0.45,
        z: wz,
        sx,
        sy: 0.92 + rng() * 0.36,
        sz,
        rotY: (rng() - 0.5) * Math.PI,
        rotX: (rng() - 0.5) * 0.03,
        rotZ: (rng() - 0.5) * 0.03,
        seed: rng() * 50,
        crestBias: isLeftHorizon ? 0.58 + rng() * 0.20 : 0.46 + rng() * 0.24,
        horizonBlend: Math.min(1, ring.horizon + (isLeftHorizon ? 0.10 : 0)),
        driftWeight: 0.35 + rng() * 0.28,
      });
    }
  }

  // LAYER B: Mid-Ground 360-Degree Continuity & Left-Abyss Billowing Banks (40 banks)
  for (let i = 0; i < 16; i++) {
    const t = i / 15;
    const a = THREE.MathUtils.lerp(-1.85, 1.85, t) + (rng() - 0.5) * 0.12;
    const r = 13 + rng() * 26;
    const wx = TERRACE_CENTER.x + Math.cos(a) * r;
    const wz = TERRACE_CENTER.z + Math.sin(a) * r;
    specs.push({
      x: wx,
      y: -1.95 - rng() * 0.95,
      z: wz,
      sx: 16 + rng() * 11,
      sy: 0.95 + rng() * 0.38,
      sz: 13 + rng() * 9,
      rotY: (rng() - 0.5) * Math.PI,
      rotX: (rng() - 0.5) * 0.03,
      rotZ: (rng() - 0.5) * 0.03,
      seed: rng() * 50,
      crestBias: 0.50 + rng() * 0.26,
      horizonBlend: 0.12 + rng() * 0.12,
      driftWeight: 0.55 + rng() * 0.30,
    });
  }

  const leftOceanAnchors: Array<[number, number, number, number, number, number, number]> = [
    [-64, -1.65, -62, 34, 26, 0.64, 0.52],
    [-42, -1.60, -64, 32, 24, 0.62, 0.48],
    [-72, -1.75, -36, 36, 28, 0.65, 0.46],
    [-50, -1.55, -44, 30, 23, 0.62, 0.38],
    [-28, -1.65, -48, 26, 20, 0.56, 0.32],
    [-72, -1.80, -12, 34, 26, 0.62, 0.42],
    [-52, -1.58, -20, 28, 22, 0.58, 0.30],
    [-34, -1.52, -30, 24, 19, 0.58, 0.24],
    [-21, -1.72, -36, 22, 17, 0.52, 0.20],
    [-60, -1.78, 6, 30, 24, 0.58, 0.30],
    [-42, -1.62, -5, 24, 19, 0.56, 0.20],
    [-26, -1.58, -14, 20, 16, 0.56, 0.14],
    [-15, -1.82, -20, 17, 14, 0.48, 0.10],
    [-38, -1.85, 14, 22, 17, 0.52, 0.14],
    [-24, -1.66, 6, 17, 14, 0.58, 0.08],
    [-18, -1.58, -5, 15, 13, 0.62, 0.06],
    [-13, -1.92, -10, 13, 11, 0.48, 0.05],
    [-21, -1.98, 16, 16, 13, 0.50, 0.08],
    [-15, -1.68, 2, 13, 11, 0.60, 0.05],
    [-11, -1.96, -3, 11, 10, 0.46, 0.05],
    [-30, -1.55, 2, 18, 14, 0.66, 0.08],
    [-22, -1.52, -9, 15, 12, 0.68, 0.06],
    [-16, -1.56, 9, 13, 10, 0.64, 0.05],
    [-46, -1.48, -14, 24, 18, 0.66, 0.22],
  ];

  for (const [x, y, z, sx, sz, crestBias, horizonBlend] of leftOceanAnchors) {
    specs.push({
      x,
      y,
      z,
      sx,
      sy: 0.92 + rng() * 0.30,
      sz,
      rotY: (rng() - 0.5) * Math.PI,
      rotX: (rng() - 0.5) * 0.03,
      rotZ: (rng() - 0.5) * 0.03,
      seed: rng() * 50,
      crestBias,
      horizonBlend,
      driftWeight: 0.70 + rng() * 0.28,
    });
  }

  // LAYER C: Gently Billowing Valley Bed Under Bridge Arch & Bottom-Right Terrace Viaduct (44 banks)
  const archCenterDist = TERRACE_RADIUS + 2.6;
  for (let i = 0; i < 10; i++) {
    const along = BRIDGE_START_DIST + 0.8 + (i / 9) * (BRIDGE_LENGTH - 0.4);
    const lat = (i % 2 === 0 ? -1 : 1) * (0.4 + rng() * 2.8);
    specs.push({
      x: TERRACE_CENTER.x + bridgeDirX * along + bridgeRightX * lat,
      y: -2.25 - rng() * 0.45,
      z: TERRACE_CENTER.z + bridgeDirZ * along + bridgeRightZ * lat,
      sx: 7.5 + rng() * 3.5,
      sy: 0.88 + rng() * 0.28,
      sz: 6.5 + rng() * 3.0,
      rotY: BRIDGE_ANGLE + (rng() - 0.5) * 1.2,
      rotX: (rng() - 0.5) * 0.03,
      rotZ: (rng() - 0.5) * 0.03,
      seed: rng() * 50,
      crestBias: 0.50 + rng() * 0.22,
      horizonBlend: 0.02,
      driftWeight: 0.75,
    });
  }

  const viaductArchFloor: Array<[number, number, number, number, number, number]> = [
    [0.0, 0.0, -2.05, 6.8, 5.8, 0.72],
    [-0.9, -1.8, -1.92, 6.4, 5.4, 0.70],
    [0.9, 1.5, -1.98, 6.4, 5.4, 0.68],
    [-0.3, -3.4, -1.85, 7.2, 6.0, 0.72],
    [0.6, 3.3, -1.92, 6.8, 5.8, 0.68],
    [2.4, -2.1, -1.88, 7.0, 6.0, 0.68],
    [3.8, 1.6, -1.96, 7.2, 6.0, 0.66],
    [-2.1, -2.8, -1.92, 6.6, 5.6, 0.66],
  ];

  for (const [dAlong, lat, y, sx, sz, crestBias] of viaductArchFloor) {
    const along = archCenterDist + dAlong;
    specs.push({
      x: TERRACE_CENTER.x + bridgeDirX * along + bridgeRightX * lat,
      y,
      z: TERRACE_CENTER.z + bridgeDirZ * along + bridgeRightZ * lat,
      sx,
      sy: 0.84 + rng() * 0.24,
      sz,
      rotY: BRIDGE_ANGLE + (rng() - 0.5) * 1.4,
      rotX: (rng() - 0.5) * 0.03,
      rotZ: (rng() - 0.5) * 0.03,
      seed: rng() * 50,
      crestBias,
      horizonBlend: 0.02,
      driftWeight: 0.85,
    });
  }

  const leftForegroundFloor: Array<[number, number, number, number, number, number]> = [
    [-10.4, -1.68, 6.0, 8.2, 6.8, 0.70],
    [-13.0, -1.56, 2.2, 8.8, 7.2, 0.72],
    [-9.8, -1.78, -1.8, 7.8, 6.5, 0.66],
    [-12.6, -1.82, 11.0, 9.2, 7.6, 0.64],
    [-16.8, -1.62, 7.2, 10.0, 8.2, 0.68],
    [-11.2, -2.02, 14.6, 8.6, 7.2, 0.60],
    [-8.2, -1.92, 13.8, 7.4, 6.2, 0.64],
    [-15.0, -1.88, -4.5, 9.2, 7.4, 0.66],
  ];

  for (const [x, y, z, sx, sz, crestBias] of leftForegroundFloor) {
    specs.push({
      x,
      y,
      z,
      sx,
      sy: 0.88 + rng() * 0.24,
      sz,
      rotY: (rng() - 0.5) * Math.PI,
      rotX: 0.02,
      rotZ: (rng() - 0.5) * 0.03,
      seed: rng() * 50,
      crestBias,
      horizonBlend: 0.03,
      driftWeight: 0.82,
    });
  }

  const rightArcadeFloor: Array<[number, number, number, number, number, number]> = [
    [6.2, -1.92, 4.2, 7.4, 6.4, 0.56],
    [9.2, -1.78, 5.8, 8.2, 7.0, 0.64],
    [12.8, -1.70, 4.6, 9.4, 7.8, 0.66],
    [5.0, -1.96, 7.8, 7.4, 6.4, 0.56],
    [8.0, -1.68, 3.2, 7.0, 6.0, 0.70],
    [10.6, -1.62, 6.0, 7.8, 6.6, 0.72],
    [13.8, -1.60, 3.6, 8.4, 7.0, 0.72],
    [16.4, -1.68, 7.2, 9.0, 7.6, 0.66],
    [7.2, -1.74, 7.2, 7.0, 6.0, 0.66],
    [11.4, -1.70, 9.2, 8.0, 6.6, 0.66],
    [15.0, -1.74, 1.8, 8.0, 6.8, 0.64],
    [9.0, -1.66, 1.8, 6.4, 5.6, 0.68],
    [4.4, -1.88, 9.0, 7.2, 6.0, 0.60],
    [1.4, -2.02, 9.4, 7.0, 5.8, 0.58],
    // Rear terrace skirt underpainting so 07_overview has zero empty grey gap behind terrace
    [2.5, -1.96, -8.5, 9.2, 7.4, 0.56],
    [-4.5, -1.92, -8.8, 9.0, 7.2, 0.58],
    [-9.2, -1.82, -5.2, 8.6, 7.0, 0.62],
    [8.2, -1.82, -5.6, 8.8, 7.2, 0.60],
  ];

  for (const [x, y, z, sx, sz, crestBias] of rightArcadeFloor) {
    specs.push({
      x,
      y,
      z,
      sx,
      sy: 0.85 + rng() * 0.24,
      sz,
      rotY: (rng() - 0.5) * Math.PI,
      rotX: 0.02,
      rotZ: (rng() - 0.5) * 0.03,
      seed: rng() * 50,
      crestBias,
      horizonBlend: 0.03,
      driftWeight: 0.85,
    });
  }

  return specs;
}

/**
 * Cohesive rounded billowing pillow mounds totaling ~4,600 puffy rounded oil dabs (`cells: [4, 2]`,
 * `1.1..2.35m` card size — ZERO jagged vertical shards!).
 */
function buildCumulusSeaMounds(): PillowMoundSpec[] {
  const mounds: PillowMoundSpec[] = [];
  const bridgeDirX = Math.sin(BRIDGE_ANGLE);
  const bridgeDirZ = Math.cos(BRIDGE_ANGLE);
  const bridgeRightX = Math.cos(BRIDGE_ANGLE);
  const bridgeRightZ = -Math.sin(BRIDGE_ANGLE);

  const bridgePt = (along: number, lat: number) => ({
    x: TERRACE_CENTER.x + bridgeDirX * along + bridgeRightX * lat,
    z: TERRACE_CENTER.z + bridgeDirZ * along + bridgeRightZ * lat,
  });

  // -------------------------------------------------------------------------
  // A) Bottom-Right Terrace Viaduct Arches & Foreground Cushions (1,450 dabs)
  // -------------------------------------------------------------------------
  const rightSpecs: Array<[number, number, number, number, number, number, number, number, number]> = [
    [6.6, -1.58, 4.4, 2.1, 0.95, 1.9, -0.04, 62, 0.86],
    [4.6, -1.68, 6.2, 2.0, 0.90, 1.8, -0.08, 60, 0.84],
    [2.6, -1.78, 7.2, 1.9, 0.86, 1.7, -0.10, 58, 0.82],
    [7.6, -1.48, 1.6, 2.2, 0.98, 2.0, 0.02, 64, 0.88],
    [7.4, -1.54, -1.4, 2.1, 0.95, 1.9, 0.00, 60, 0.88],
    // Cohesive foreground billowing pillows cradling bottom-right corner of ref0 & overview
    [9.2, -1.24, 2.4, 2.6, 1.02, 2.3, 0.10, 76, 0.92],
    [10.0, -1.18, 5.2, 2.8, 1.06, 2.4, 0.08, 80, 0.94],
    [7.8, -1.32, 6.2, 2.4, 0.98, 2.2, 0.02, 72, 0.90],
    [5.6, -1.42, 7.8, 2.3, 0.94, 2.1, -0.04, 68, 0.88],
    [3.4, -1.54, 9.0, 2.2, 0.90, 2.0, -0.06, 64, 0.86],
    [12.2, -1.14, 3.2, 3.0, 1.08, 2.6, 0.12, 80, 0.98],
    [13.0, -1.10, 6.6, 3.1, 1.10, 2.7, 0.10, 82, 1.00],
    [10.6, -1.22, 8.4, 2.8, 1.02, 2.5, 0.04, 74, 0.96],
    [8.2, -1.36, 9.4, 2.5, 0.96, 2.3, -0.02, 68, 0.94],
    [11.4, -1.26, -0.6, 2.8, 1.04, 2.5, 0.10, 72, 0.96],
    [14.4, -1.20, 0.4, 3.1, 1.06, 2.7, 0.08, 70, 1.00],
    [15.2, -1.24, 4.6, 3.2, 1.08, 2.8, 0.06, 70, 1.02],
    [12.4, -1.42, 10.4, 2.9, 1.00, 2.6, -0.06, 62, 0.98],
    [9.0, -1.58, 11.2, 2.6, 0.94, 2.3, -0.10, 58, 0.94],
    [5.8, -1.68, 10.2, 2.4, 0.90, 2.2, -0.12, 56, 0.90],
    [10.0, -1.46, -3.6, 2.7, 0.98, 2.4, 0.02, 52, 0.96],
    [13.4, -1.40, -2.8, 2.9, 1.02, 2.6, 0.04, 52, 0.98],
    // Fill outer right-edge pillows smoothly
    [16.2, -1.36, 8.4, 3.2, 1.04, 2.8, 0.00, 40, 1.02],
  ];
  for (const [cx, cy, cz, rx, ry, rz, lightBias, dabBudget, sizeMult] of rightSpecs) {
    mounds.push({ cx, cy, cz, rx, ry, rz, lightBias, dabBudget, sizeMult, horizonMix: 0.04 });
  }

  // -------------------------------------------------------------------------
  // B) Terrace Left & Rear Perimeter Skirt (450 dabs — eliminates empty moat in 07_overview!)
  // -------------------------------------------------------------------------
  const perimeterSpecs: Array<[number, number, number, number, number, number, number, number, number]> = [
    [-6.6, -1.56, 3.8, 2.3, 0.95, 2.1, -0.04, 56, 0.88],
    [-7.6, -1.48, 0.6, 2.4, 0.98, 2.2, 0.00, 56, 0.90],
    [-7.2, -1.52, -2.8, 2.3, 0.96, 2.1, -0.04, 54, 0.90],
    [-5.2, -1.62, -5.8, 2.4, 0.96, 2.2, -0.06, 54, 0.92],
    [-1.4, -1.66, -7.6, 2.5, 0.96, 2.2, -0.08, 54, 0.92],
    [2.8, -1.62, -7.4, 2.5, 0.96, 2.2, -0.04, 54, 0.92],
    [6.4, -1.56, -5.0, 2.4, 0.96, 2.2, 0.02, 54, 0.92],
    [9.4, -1.46, -6.4, 2.8, 1.00, 2.5, 0.04, 68, 0.98],
  ];
  for (const [cx, cy, cz, rx, ry, rz, lightBias, dabBudget, sizeMult] of perimeterSpecs) {
    mounds.push({ cx, cy, cz, rx, ry, rz, lightBias, dabBudget, sizeMult, horizonMix: 0.06 });
  }

  // -------------------------------------------------------------------------
  // C) Lower-Left Curved Bridge Viaduct Arch & Flanks (900 dabs)
  // -------------------------------------------------------------------------
  const archBase = TERRACE_RADIUS + 2.47; // 9.72 grand arch
  const outerBase = 14.35; // outer viaduct arch
  const bridgeSpecs: Array<[number, number, number, number, number, number, number, number, number]> = [
    [archBase - 0.6, 0.0, -1.85, 1.9, 0.88, 1.8, 0.02, 60, 0.82],
    [archBase + 0.5, -1.6, -1.66, 2.1, 0.94, 1.9, 0.04, 62, 0.86],
    [archBase + 0.2, 2.2, -1.48, 2.2, 0.98, 2.0, 0.08, 64, 0.88],
    [archBase - 1.1, 2.6, -1.55, 2.1, 0.94, 1.9, 0.04, 58, 0.86],
    [archBase + 1.4, 3.2, -1.38, 2.4, 1.02, 2.2, 0.06, 60, 0.92],
    [archBase - 0.4, -2.9, -1.42, 2.3, 1.00, 2.1, 0.02, 60, 0.90],
    [archBase + 1.2, -3.5, -1.36, 2.5, 1.04, 2.2, 0.00, 58, 0.92],
    [archBase - 2.0, -2.4, -1.60, 2.1, 0.94, 1.9, -0.04, 54, 0.86],
    [outerBase - 0.4, 0.0, -1.94, 1.8, 0.82, 1.8, 0.00, 52, 0.82],
    [outerBase + 0.3, -2.5, -1.48, 2.3, 0.98, 2.1, 0.02, 56, 0.90],
    [outerBase - 0.6, 2.6, -1.50, 2.2, 0.96, 2.0, 0.04, 56, 0.90],
    [outerBase + 1.4, 1.8, -1.64, 2.3, 0.94, 2.1, -0.02, 52, 0.92],
    [outerBase + 1.6, -1.8, -1.66, 2.3, 0.94, 2.1, -0.04, 52, 0.92],
    [12.2, 2.9, -1.46, 2.3, 0.98, 2.1, 0.02, 54, 0.90],
    [12.4, -3.1, -1.42, 2.4, 1.00, 2.2, 0.00, 54, 0.92],
    [7.8, -2.6, -1.70, 2.1, 0.92, 1.9, -0.06, 48, 0.86],
  ];
  for (const [along, lat, cy, rx, ry, rz, lightBias, dabBudget, sizeMult] of bridgeSpecs) {
    const pt = bridgePt(along, lat);
    mounds.push({
      cx: pt.x,
      cy,
      cz: pt.z,
      rx,
      ry,
      rz,
      lightBias,
      dabBudget,
      sizeMult,
      horizonMix: 0.03,
    });
  }

  // -------------------------------------------------------------------------
  // D) Mid-Left Ocean Banks & Cloud-Mountain Base Skirt (1,150 dabs)
  // -------------------------------------------------------------------------
  const leftSpecs: Array<[number, number, number, number, number, number, number, number, number]> = [
    [-9.6, -1.36, 4.2, 2.5, 1.05, 2.2, 0.02, 56, 0.92],
    [-11.4, -1.24, 7.6, 2.8, 1.12, 2.5, 0.04, 58, 0.96],
    [-14.4, -1.10, 5.4, 3.2, 1.18, 2.8, 0.08, 62, 1.00],
    [-13.6, -1.34, 10.8, 3.0, 1.10, 2.6, -0.02, 54, 0.98],
    [-17.8, -1.06, 7.8, 3.5, 1.22, 3.0, 0.06, 58, 1.04],
    [-10.2, -1.28, 0.2, 2.6, 1.08, 2.3, 0.00, 52, 0.94],
    [-13.4, -1.08, -2.4, 3.2, 1.16, 2.8, 0.06, 56, 1.00],
    [-17.6, -1.00, 1.2, 3.6, 1.24, 3.1, 0.08, 60, 1.06],
    [-22.0, -1.04, 4.4, 4.0, 1.28, 3.4, 0.04, 56, 1.10],
    [-11.6, -1.24, -6.4, 2.9, 1.12, 2.6, 0.00, 50, 0.98],
    [-15.8, -1.02, -7.8, 3.4, 1.20, 3.0, 0.06, 54, 1.04],
    [-20.8, -0.94, -4.8, 3.8, 1.26, 3.3, 0.08, 54, 1.08],
    [-26.2, -1.00, -0.6, 4.2, 1.32, 3.6, 0.04, 52, 1.12],
    [-13.0, -1.18, -11.6, 3.1, 1.16, 2.8, 0.02, 50, 1.02],
    [-18.2, -0.90, -12.4, 3.7, 1.24, 3.2, 0.08, 54, 1.08],
    [-24.0, -0.88, -10.2, 4.1, 1.28, 3.5, 0.06, 52, 1.12],
    [-30.0, -0.96, -7.0, 4.5, 1.34, 3.8, 0.02, 48, 1.16],
    // Smooth bridge from mid-left cloud sea into CloudCastle lower mountain skirt
    [-8.8, 0.15, -16.8, 2.9, 1.16, 2.5, 0.06, 48, 1.04],
    [-13.8, 0.35, -17.2, 3.4, 1.24, 2.8, 0.00, 52, 1.08],
    [-19.0, 0.15, -19.6, 3.7, 1.26, 3.0, -0.10, 50, 1.12],
    [-24.6, -0.30, -17.2, 4.1, 1.28, 3.4, -0.04, 46, 1.14],
    [-31.2, -0.55, -15.8, 4.6, 1.32, 3.8, 0.00, 38, 1.18],
  ];
  for (const [cx, cy, cz, rx, ry, rz, lightBias, dabBudget, sizeMult] of leftSpecs) {
    mounds.push({ cx, cy, cz, rx, ry, rz, lightBias, dabBudget, sizeMult, horizonMix: 0.14 });
  }

  // -------------------------------------------------------------------------
  // E) Soft Undulating Low Horizon Pillows (650 dabs — ZERO tall vertical shards!)
  // -------------------------------------------------------------------------
  const horizonSpecs: Array<[number, number, number, number, number, number, number, number, number]> = [
    [-28.0, -0.65, -28.0, 4.8, 1.05, 3.8, 0.04, 42, 1.18],
    [-22.5, -0.45, -33.5, 4.6, 1.00, 3.6, 0.06, 44, 1.16],
    [-15.5, -0.40, -35.5, 4.4, 0.96, 3.5, 0.04, 42, 1.16],
    [-9.5, -0.75, -33.0, 4.0, 0.92, 3.2, 0.00, 38, 1.12],
    [-36.5, -0.82, -20.0, 5.0, 1.08, 4.0, 0.02, 38, 1.20],
    [-38.0, -0.95, -6.0, 4.8, 1.04, 3.8, 0.00, 36, 1.18],
    // Open far-right gentle horizon billows (low and rounded, clear of gateways)
    [20.5, -1.25, -20.0, 4.4, 0.92, 3.6, 0.08, 40, 1.12],
    [27.5, -1.08, -23.0, 4.8, 0.98, 3.8, 0.10, 42, 1.16],
    [34.5, -0.98, -17.0, 5.0, 1.02, 4.0, 0.10, 42, 1.18],
    [35.5, -1.10, -8.5, 4.8, 0.98, 3.8, 0.06, 38, 1.16],
    [28.5, -1.22, -4.5, 4.4, 0.94, 3.5, 0.06, 36, 1.12],
    [22.0, -1.26, 2.0, 4.0, 0.90, 3.3, 0.06, 36, 1.08],
    // 360° back continuity ridges for overview / orbit
    [14.0, -1.35, -33.0, 4.8, 0.95, 3.8, 0.02, 36, 1.14],
    [1.5, -1.40, -35.0, 4.6, 0.92, 3.6, 0.00, 36, 1.14],
    [24.0, -1.28, 13.0, 4.6, 0.96, 3.8, 0.04, 36, 1.12],
    [13.0, -1.42, 20.0, 4.4, 0.92, 3.6, 0.00, 34, 1.10],
    [-5.0, -1.48, 22.0, 4.4, 0.92, 3.6, -0.02, 34, 1.10],
  ];
  for (const [cx, cy, cz, rx, ry, rz, lightBias, dabBudget, sizeMult] of horizonSpecs) {
    mounds.push({ cx, cy, cz, rx, ry, rz, lightBias, dabBudget, sizeMult, horizonMix: 0.36 });
  }

  return mounds;
}

/**
 * Airy Pastel Morning Cloud Sea (`CloudSea.ts`, 2 Draw Calls total):
 * 1) `CloudSeaOceanInstanced` (1 DC): softly billowy pastel cloud-ocean underpainting bed
 *    (warm peach-ivory `#F9E9D8` crests × muted periwinkle-powder `#9EB1CF` valleys) cradling
 *    both the bottom-right terrace viaduct arches and lower-left bridge viaduct arch.
 * 2) `CloudSeaOilDabs` (1 DC): ~4,600 puffy rounded impasto cloud dabs (`cells: [4, 2]`,
 *    `1.1..2.35m` cohesive pillow clusters, `impastoScale: 0.50`, `RENDER_ORDER.CLOUD_SEA`)
 *    with ZERO jagged vertical shards, strictly clamped `y <= -0.58` inside terrace & bridge corridor.
 */
export function createCloudSea(): AtelierModuleHandle {
  const group = new THREE.Group();
  group.name = 'CloudSea';

  const specs = buildCloudSeaSpecs();
  const geo = createCloudPatchGeometry(10, 8);

  const cloudMeta = new Float32Array(specs.length * 4);
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const off = i * 4;
    cloudMeta[off + 0] = s.seed;
    cloudMeta[off + 1] = s.crestBias;
    cloudMeta[off + 2] = s.horizonBlend;
    cloudMeta[off + 3] = s.driftWeight;
  }
  geo.setAttribute('aCloudMeta', new THREE.InstancedBufferAttribute(cloudMeta, 4));

  const bridgeDir = new THREE.Vector2(Math.sin(BRIDGE_ANGLE), Math.cos(BRIDGE_ANGLE));
  const bridgeRight = new THREE.Vector2(Math.cos(BRIDGE_ANGLE), -Math.sin(BRIDGE_ANGLE));
  const terraceSafeR = TERRACE_RADIUS + 1.1;
  const bridgeStart = BRIDGE_START_DIST - 0.8;
  const bridgeEnd = BRIDGE_START_DIST + BRIDGE_LENGTH + 0.9;
  const bridgeHalfW = BRIDGE_WIDTH * 0.5 + 0.85;

  const sharedBoundsUniforms = {
    uTerraceCenter: { value: new THREE.Vector2(TERRACE_CENTER.x, TERRACE_CENTER.z) },
    uTerraceSafeR: { value: terraceSafeR },
    uBridgeDir: { value: bridgeDir },
    uBridgeRight: { value: bridgeRight },
    uBridgeStart: { value: bridgeStart },
    uBridgeEnd: { value: bridgeEnd },
    uBridgeHalfW: { value: bridgeHalfW },
  };

  // =========================================================================
  // 1) GENTLY BILLOWY PASTEL MORNING CLOUD-OCEAN UNDERPAINTING BED (1 DC)
  // =========================================================================
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uSunDir: WORLD_ATMO_UNIFORMS.uSunDir,
      uMistDensity: WORLD_ATMO_UNIFORMS.uMistDensity,
      uValleyPeriwinkle: { value: srgbColor('#728CB4') },
      uMidLavender: { value: srgbColor('#88A0C4') },
      uPearlMist: { value: srgbColor('#D5C8CA') },
      uPeachIvory: { value: srgbColor('#EFD2BC') },
      uSunCream: { value: srgbColor('#FAF0E2') },
      uHorizonMelt: { value: srgbColor('#DCEBF4') },
      uSkyHaze: { value: srgbColor('#F7EBDC') },
      ...sharedBoundsUniforms,
    },
    vertexShader: `
      attribute vec4 aCloudMeta;

      uniform float uTime;
      uniform vec2 uTerraceCenter;
      uniform float uTerraceSafeR;
      uniform vec2 uBridgeDir;
      uniform vec2 uBridgeRight;
      uniform float uBridgeStart;
      uniform float uBridgeEnd;
      uniform float uBridgeHalfW;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec4 vCloudMeta;
      varying float vLocalHeight;
      varying float vCorridorMask;

      float evalLocalPillowH(vec2 p, float seed) {
        vec2 p2 = p * 2.0;
        float r2 = dot(p2, p2);
        float dome = pow(max(0.0001, 1.0 - r2 * 0.86), 1.24);
        float puffA = sin(p.x * 6.2 + seed * 2.7 + cos(p.y * 5.1 + seed) * 1.15);
        float puffB = cos(p.y * 6.6 - p.x * 3.6 + seed * 4.3);
        return dome * (0.52 + 0.22 * puffA + 0.16 * puffB) - 0.10 * (1.0 - dome);
      }

      float evalCorridorMask(vec2 xz) {
        vec2 rel = xz - uTerraceCenter;
        float distT = length(rel);
        float inTerrace = 1.0 - smoothstep(uTerraceSafeR, uTerraceSafeR + 1.2, distT);

        float alongB = dot(rel, uBridgeDir);
        float latB = abs(dot(rel, uBridgeRight));
        float inBridgeLen = smoothstep(uBridgeStart - 0.8, uBridgeStart, alongB)
          * (1.0 - smoothstep(uBridgeEnd, uBridgeEnd + 0.8, alongB));
        float inBridgeLat = 1.0 - smoothstep(uBridgeHalfW, uBridgeHalfW + 0.9, latB);
        return clamp(max(inTerrace, inBridgeLen * inBridgeLat), 0.0, 1.0);
      }

      void main() {
        vUv = uv;
        vCloudMeta = aCloudMeta;

        float seed = aCloudMeta.x;
        float horizonBlend = aCloudMeta.z;
        float driftWeight = aCloudMeta.w;

        float h = evalLocalPillowH(position.xz, seed);
        float eps = 0.04;
        float hx = evalLocalPillowH(position.xz + vec2(eps, 0.0), seed) - evalLocalPillowH(position.xz - vec2(eps, 0.0), seed);
        float hz = evalLocalPillowH(position.xz + vec2(0.0, eps), seed) - evalLocalPillowH(position.xz - vec2(0.0, eps), seed);
        vec3 localN = normalize(vec3(-hx / (2.0 * eps), 1.0, -hz / (2.0 * eps)));

        vec3 localPos = vec3(position.x, position.y + h, position.z);
        vLocalHeight = clamp((h + 0.10) / 0.86, 0.0, 1.0);

        vec3 col0 = instanceMatrix[0].xyz;
        vec3 col1 = instanceMatrix[1].xyz;
        vec3 col2 = instanceMatrix[2].xyz;
        vec3 invSq = 1.0 / max(vec3(0.0001), vec3(dot(col0, col0), dot(col1, col1), dot(col2, col2)));
        vec3 instWorldN = col0 * (localN.x * invSq.x) + col1 * (localN.y * invSq.y) + col2 * (localN.z * invSq.z);
        vWorldNormal = normalize(mat3(modelMatrix) * instWorldN);

        vec4 wp = modelMatrix * instanceMatrix * vec4(localPos, 1.0);

        float phase = uTime * 0.20 + seed * 1.37;
        float swell = sin(wp.x * 0.13 + wp.z * 0.10 - uTime * 0.18 + seed) * 0.5 + 0.5;
        float corridorMask = evalCorridorMask(wp.xz);
        float motionCalm = (1.0 - corridorMask * 0.72) * (1.0 - horizonBlend * 0.35);

        wp.x += sin(phase) * 0.22 * driftWeight * motionCalm;
        wp.z += cos(phase * 0.85) * 0.18 * driftWeight * motionCalm;
        wp.y += (swell - 0.5) * 0.12 * driftWeight * (1.0 - corridorMask * 0.6);
        wp.y = mix(wp.y, min(wp.y, -0.58), corridorMask);

        vCorridorMask = corridorMask;
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uMistDensity;
      uniform vec2 uTerraceCenter;
      uniform vec3 uValleyPeriwinkle;
      uniform vec3 uMidLavender;
      uniform vec3 uPearlMist;
      uniform vec3 uPeachIvory;
      uniform vec3 uSunCream;
      uniform vec3 uHorizonMelt;
      uniform vec3 uSkyHaze;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec4 vCloudMeta;
      varying float vLocalHeight;
      varying float vCorridorMask;

      float cHash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float cNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(cHash(i), cHash(i + vec2(1.0, 0.0)), u.x),
          mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm3(vec2 p) {
        float val = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.84, -0.54, 0.54, 0.84);
        for (int i = 0; i < 3; i++) {
          val += cNoise(p) * amp;
          p = rot * p * 2.07;
          amp *= 0.48;
        }
        return val;
      }

      float billowNoise(vec2 p) {
        float n = cNoise(p);
        float b = 1.0 - abs(n * 2.0 - 1.0);
        return b * b;
      }

      float billowFbm3(vec2 p) {
        float val = 0.0;
        float amp = 0.54;
        mat2 rot = mat2(0.82, -0.57, 0.57, 0.82);
        for (int i = 0; i < 3; i++) {
          val += billowNoise(p) * amp;
          p = rot * p * 2.04 + vec2(3.1, 1.7);
          amp *= 0.48;
        }
        return val;
      }

      float evalCloudBillowField(vec2 worldFlow, vec2 localUv, float seed) {
        vec2 warp = vec2(
          fbm3(worldFlow * 0.72 + vec2(seed * 0.37, 1.4)) - 0.5,
          fbm3(worldFlow * 0.72 + vec2(4.2, seed * 0.51)) - 0.5
        ) * 0.90;
        float macroBillow = billowFbm3(worldFlow * 0.90 + warp);
        float midBillow = billowFbm3(worldFlow * 1.90 - warp * 0.55 + vec2(seed * 0.41, 2.3));
        float localPuff = billowFbm3(localUv * 3.3 + vec2(seed * 1.3, seed * 0.7));
        return macroBillow * 0.48 + midBillow * 0.30 + localPuff * 0.22;
      }

      void main() {
        float seed = vCloudMeta.x;
        float crestBias = vCloudMeta.y;
        float horizonBlend = vCloudMeta.z;
        float driftWeight = vCloudMeta.w;

        vec2 centered = (vUv - 0.5) * 2.0;
        float er = length(centered);
        float outerSafety = 1.0 - smoothstep(0.76, 0.985, er);
        if (outerSafety <= 0.002) discard;

        vec2 driftFlow = vec2(-uTime * 0.024, uTime * 0.014) * driftWeight;
        vec2 worldFlow = vWorldPos.xz * 0.14 + driftFlow;

        float edgeMacro = fbm3(vUv * 4.4 + vec2(seed * 3.1, seed * 1.7) + driftFlow * 0.35) - 0.5;
        float edgeFine = cNoise(vUv * 9.5 + vec2(seed * 5.2, -seed * 2.3)) - 0.5;
        float ruffledDist = er + edgeMacro * 0.30 + edgeFine * 0.09;
        float silhouetteAlpha = (1.0 - smoothstep(0.52, 0.95, ruffledDist)) * outerSafety;

        if (vCorridorMask > 0.01) {
          silhouetteAlpha *= 1.0 - smoothstep(-0.72, -0.58, vWorldPos.y) * vCorridorMask;
        }
        if (silhouetteAlpha <= 0.01) discard;

        vec3 sunDir = normalize(uSunDir);
        vec2 sunXZ = normalize(sunDir.xz);
        float d0 = evalCloudBillowField(worldFlow, vUv, seed);
        float dSun = evalCloudBillowField(worldFlow + sunXZ * 0.14, vUv + vec2(-0.04, 0.04), seed);
        float slopeRelief = clamp((d0 - dSun) * 3.2, -1.0, 1.0);

        float camDist = length(vWorldPos - cameraPosition);
        float nearFactor = 1.0 - smoothstep(14.0, 95.0, camDist);
        float swirlX = fbm3(worldFlow * 1.15 + vec2(2.3, 0.8)) * 2.6;
        float swirlZ = fbm3(worldFlow * 1.15 + vec2(7.1, 4.4)) * 2.6;
        vec2 dabUv = worldFlow * 2.1 + vec2(swirlX, swirlZ);
        float brushMain = cNoise(dabUv * vec2(1.3, 1.7));
        float brushFine = cNoise(dabUv * vec2(2.5, 2.9) + vec2(seed * 1.7, -seed));
        float brushPerturb = ((brushMain * 0.65 + brushFine * 0.35) - 0.5) * mix(0.10, 0.22, nearFactor);

        vec3 n = normalize(vWorldNormal);
        float nDotSun = dot(n, sunDir) * 0.5 + 0.5;
        float domeGrad = clamp((vUv.y - 0.5) * 0.10 + (0.5 - vUv.x) * 0.10 + vLocalHeight * 0.32, 0.0, 1.0);

        float lit = clamp(
          nDotSun * 0.28 +
          slopeRelief * 0.36 +
          (d0 - 0.46) * 0.84 +
          domeGrad * 0.24 +
          (crestBias - 0.54) * 0.28 +
          brushPerturb,
          0.0,
          1.0
        );

        vec3 col = mix(uValleyPeriwinkle, uMidLavender, smoothstep(0.02, 0.32, lit));
        col = mix(col, uPearlMist, smoothstep(0.26, 0.54, lit));
        col = mix(col, uPeachIvory, smoothstep(0.48, 0.78, lit));
        col = mix(col, uSunCream, smoothstep(0.76, 0.98, lit));

        float worldR = length(vWorldPos.xz - uTerraceCenter);
        float distMist = smoothstep(52.0, 148.0, worldR);
        float skyMerge = max(horizonBlend * 0.24, distMist * (0.64 + uMistDensity * 0.32));
        vec3 horizonTarget = mix(uHorizonMelt, uSkyHaze, 0.36 * smoothstep(0.42, 0.92, crestBias));
        col = mix(col, horizonTarget, clamp(skyMerge, 0.0, 0.82));

        float rimFade = 1.0 - smoothstep(130.0, 182.0, worldR);
        float coreFill = mix(0.88, 0.96, smoothstep(0.20, 0.82, lit));
        float alpha = clamp(silhouetteAlpha * coreFill * rimFade, 0.0, 0.96);
        if (alpha <= 0.01) discard;

        vec3 linCol = pow(max(col, vec3(0.0001)), vec3(2.2)) * 0.92;
        float peakGlow = smoothstep(0.76, 0.99, lit) * (1.0 - distMist * 0.55);
        linCol *= 1.0 + peakGlow * 0.06;

        gl_FragColor = vec4(linCol, alpha);
      }
    `,
  });

  const inst = new THREE.InstancedMesh(geo, mat, specs.length);
  inst.name = 'CloudSeaOceanInstanced';
  inst.renderOrder = RENDER_ORDER.CLOUD_SEA;
  inst.frustumCulled = false;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    dummy.position.set(s.x, s.y, s.z);
    dummy.rotation.set(s.rotX, s.rotY, s.rotZ);
    dummy.scale.set(s.sx, s.sy, s.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  group.add(inst);

  // =========================================================================
  // 2) ~4,600 PUFFY ROUNDED CLOUD OIL DABS (`cells: [4, 2]`, `impastoScale: 0.50`, 1 DC)
  // =========================================================================
  const mounds = buildCumulusSeaMounds();
  let dabCount = 0;
  for (const m of mounds) dabCount += m.dabBudget;

  const aPos = new Float32Array(dabCount * 3);
  const aNrm = new Float32Array(dabCount * 3);
  const aDir = new Float32Array(dabCount * 3);
  const aData = new Float32Array(dabCount * 4); // [seed, across, along, lightBias]
  const aMore = new Float32Array(dabCount * 3); // [tier, horizonMix, phase]

  const rng = makeRng(20260890);
  const nTmp = new THREE.Vector3();
  const tangent = new THREE.Vector3();

  let idx = 0;
  for (let mIdx = 0; mIdx < mounds.length; mIdx++) {
    const m = mounds[mIdx];
    for (let k = 0; k < m.dabBudget; k++) {
      let ux = 0;
      let uy = 0;
      let uz = 0;
      for (let attempt = 0; attempt < 4; attempt++) {
        const z = rng() * 2 - 1;
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(Math.max(0, 1 - z * z));
        ux = r * Math.cos(a);
        // Sample full rounded pillow & underside flanks so lower clouds show rich periwinkle troughs
        uy = r * Math.sin(a) * 0.92 + 0.06;
        uz = z;
        const normLen = Math.hypot(ux, uy, uz) || 1;
        ux /= normLen;
        uy /= normLen;
        uz /= normLen;
        if (uy > -0.78 || uz > -0.25 || rng() < 0.25) break;
      }

      const tierRoll = rng();
      const tier = tierRoll < 0.36 ? 0 : tierRoll < 0.80 ? 1 : 2;
      const shell =
        tier === 0 ? 0.86 + rng() * 0.10 : tier === 1 ? 0.93 + rng() * 0.09 : 0.97 + rng() * 0.07;

      const px = m.cx + ux * m.rx * shell;
      let py = m.cy + uy * m.ry * shell;
      const pz = m.cz + uz * m.rz * shell;

      // Cohesive billowing card scale clamped strictly within 1.1..2.35m (ZERO giant vertical shards!)
      let rawAcross = 1.25 * m.sizeMult;
      let rawAlong = 1.55 * m.sizeMult;
      if (tier === 0) {
        rawAcross *= 1.12 + rng() * 0.26;
        rawAlong *= 1.15 + rng() * 0.28;
      } else if (tier === 1) {
        rawAcross *= 0.92 + rng() * 0.24;
        rawAlong *= 0.95 + rng() * 0.26;
      } else {
        rawAcross *= 0.78 + rng() * 0.20;
        rawAlong *= 0.82 + rng() * 0.22;
      }
      const across = THREE.MathUtils.clamp(rawAcross, 1.05, 1.95);
      const along = THREE.MathUtils.clamp(rawAlong, 1.15, 2.35);

      const relX = px - TERRACE_CENTER.x;
      const relZ = pz - TERRACE_CENTER.z;
      const distT = Math.hypot(relX, relZ);
      const alongB = relX * bridgeDir.x + relZ * bridgeDir.y;
      const latB = Math.abs(relX * bridgeRight.x + relZ * bridgeRight.y);
      const inCorridor =
        distT <= terraceSafeR + 0.35 ||
        (alongB >= bridgeStart - 0.3 && alongB <= bridgeEnd + 0.3 && latB <= bridgeHalfW + 0.35);
      if (inCorridor) {
        py = Math.min(py, -0.58 - along * 0.70 - 0.10);
      }

      nTmp.set(ux / m.rx, uy / m.ry, uz / m.rz).normalize();

      // Gentle horizontal billow flow tangent to mound surface (ZERO vertical spikes above horizon!)
      tangent.set(-nTmp.z + (rng() - 0.5) * 0.28, (rng() - 0.5) * 0.18, nTmp.x + (rng() - 0.5) * 0.28);
      if (tangent.lengthSq() < 1e-4) {
        tangent.set(1, 0, 0);
      }
      tangent.normalize();

      // Bias underside & lower-hemisphere dabs cooler and deeper so troughs match CloudCastle sculpture
      const domeShade = nTmp.y < 0 ? nTmp.y * 0.44 : nTmp.y * 0.20;
      const underPocket = uy < 0.0 ? uy * 0.22 : 0.0;
      const leftShade = nTmp.x < 0 ? nTmp.x * 0.20 : nTmp.x * 0.16;
      const tierShade = tier === 0 ? -0.10 : tier === 1 ? -0.02 : 0.06;

      aPos[idx * 3 + 0] = px;
      aPos[idx * 3 + 1] = py;
      aPos[idx * 3 + 2] = pz;

      aNrm[idx * 3 + 0] = nTmp.x;
      aNrm[idx * 3 + 1] = nTmp.y;
      aNrm[idx * 3 + 2] = nTmp.z;

      aDir[idx * 3 + 0] = tangent.x;
      aDir[idx * 3 + 1] = tangent.y;
      aDir[idx * 3 + 2] = tangent.z;

      aData[idx * 4 + 0] = rng() * 1000.0;
      aData[idx * 4 + 1] = across;
      aData[idx * 4 + 2] = along;
      aData[idx * 4 + 3] = m.lightBias + domeShade + underPocket + leftShade + tierShade;

      aMore[idx * 3 + 0] = tier;
      aMore[idx * 3 + 1] = m.horizonMix;
      aMore[idx * 3 + 2] = rng() * Math.PI * 2;
      idx++;
    }
  }

  const dabMesh = createOilDabMesh(
    dabCount,
    {
      aPos: [aPos, 3],
      aNrm: [aNrm, 3],
      aDir: [aDir, 3],
      aData: [aData, 4],
      aMore: [aMore, 3],
    },
    {
      name: 'CloudSeaOilDabs',
      order: RENDER_ORDER.CLOUD_SEA,
      depthTest: true,
      depthWrite: true,
      transparent: false,
      alphaToCoverage: true,
      impastoScale: 0.54,
      linearGain: 0.82,
      minPx: [5.0, 6.0],
      maxPx: [200, 260],
      cells: [4, 2],
      uniforms: {
        uSeaCreamTop: { value: srgbColor('#FAF0E2') },
        uSeaPeachIvory: { value: srgbColor('#F5DEC9') },
        uSeaWarmMid: { value: srgbColor('#EFD2BC') },
        uSeaLavender: { value: srgbColor('#88A0C4') },
        uSeaDeepShadow: { value: srgbColor('#728CB4') },
        uSeaHaze: { value: srgbColor('#C4D9EA') },
        uSeaSunMist: { value: srgbColor('#F2E5D5') },
        uSeaKeyDir: { value: SEA_KEY_DIR.clone() },
        ...sharedBoundsUniforms,
      },
      head: /* glsl */ `
        in vec3 aPos;
        in vec3 aNrm;
        in vec3 aDir;
        in vec4 aData;
        in vec3 aMore;
        uniform vec3 uSeaCreamTop;
        uniform vec3 uSeaPeachIvory;
        uniform vec3 uSeaWarmMid;
        uniform vec3 uSeaLavender;
        uniform vec3 uSeaDeepShadow;
        uniform vec3 uSeaHaze;
        uniform vec3 uSeaSunMist;
        uniform vec3 uSeaKeyDir;
        uniform vec2 uTerraceCenter;
        uniform float uTerraceSafeR;
        uniform vec2 uBridgeDir;
        uniform vec2 uBridgeRight;
        uniform float uBridgeStart;
        uniform float uBridgeEnd;
        uniform float uBridgeHalfW;

        float cs_corridorMask(vec2 xz) {
          vec2 rel = xz - uTerraceCenter;
          float distT = length(rel);
          float inTerrace = 1.0 - smoothstep(uTerraceSafeR, uTerraceSafeR + 1.15, distT);

          float alongB = dot(rel, uBridgeDir);
          float latB = abs(dot(rel, uBridgeRight));
          float inBridgeLen = smoothstep(uBridgeStart - 0.7, uBridgeStart, alongB)
            * (1.0 - smoothstep(uBridgeEnd, uBridgeEnd + 0.7, alongB));
          float inBridgeLat = 1.0 - smoothstep(uBridgeHalfW, uBridgeHalfW + 0.85, latB);
          return clamp(max(inTerrace, inBridgeLen * inBridgeLat), 0.0, 1.0);
        }
      `,
      body: /* glsl */ `
        void makeDab(inout Dab d) {
          float seed = aData.x;
          vec4 r = hash4(seed * 1.31 + 4.9);
          vec3 Nn = normalize(aNrm);

          vec3 p = aPos;
          float corr = cs_corridorMask(p.xz);
          float calm = 1.0 - corr * 0.72;
          p.x += sin(uTime * 0.16 + aMore.z) * 0.11 * calm;
          p.z += cos(uTime * 0.13 + aMore.z * 1.17) * 0.08 * calm;
          p.y += sin(uTime * 0.18 + aMore.z * 0.83) * 0.045 * calm;

          // Strict terrace & bridge corridor safety clamp (y <= -0.58 including igpu 1/sqrt(keep) card reach)
          float cardHalfReach = max(aData.y, aData.z) * 0.70 + 0.12;
          if (corr > 0.01) {
            p.y = mix(p.y, min(p.y, -0.58 - cardHalfReach), corr);
          }

          float ndl = dot(Nn, normalize(uSeaKeyDir));
          float lit = clamp(0.32 + ndl * 0.45 + aData.w + (r.y - 0.5) * 0.06, 0.0, 1.0);

          // Rich sculptural peach-and-periwinkle impasto contrast (#FAF0E2 tops, #EFD2BC peach, #88A0C4/#728CB4 troughs)
          vec3 baseCol = paint3(uSeaPeachIvory, uSeaWarmMid, uSeaLavender, lit, r.x);
          float deepMask = 1.0 - smoothstep(0.02, 0.34, lit);
          baseCol = mix(baseCol, uSeaDeepShadow, deepMask * 0.82);

          float tier = aMore.x;
          if (lit > 0.60) {
            float topMix = smoothstep(0.60, 0.92, lit) * (tier > 1.5 ? 0.84 : 0.52);
            baseCol = mix(baseCol, uSeaCreamTop, topMix);
          }

          vec3 c1 = jitterPigment(baseCol, r.yzw, 0.14);
          vec3 streakCol = lit > 0.56 ? uSeaCreamTop : mix(uSeaLavender, uSeaWarmMid, 0.32);
          vec3 c2 = jitterPigment(mix(c1, streakCol, 0.48), r.wxy, 0.16);

          float worldR = length(p.xz - uTerraceCenter);
          float distMist = smoothstep(38.0, 88.0, worldR);
          float sunward = max(dot(normalize(p - cameraPosition), normalize(uSunDir)), 0.0001);
          vec3 mistCol = mix(uSeaHaze, uSeaSunMist, 0.32 + 0.35 * pow(sunward, 1.8));
          float mistAmt = clamp(max(aMore.y * 0.24, distMist * 0.44), 0.0, 0.52);
          c1 = mix(c1, mistCol, mistAmt);
          c2 = mix(c2, mistCol, mistAmt);

          d.pos = p;
          d.dir = aDir;
          d.size = aData.yz;
          d.c1 = c1;
          d.c2 = c2;
          d.seed = seed;
          d.lift = mix(tier > 1.5 ? 0.14 : 0.08, 0.02, corr);
          d.spin = (r.z - 0.5) * 0.22;
          d.lie = 0.0;
        }
      `,
    }
  );
  group.add(dabMesh);

  return {
    group,
    update: (_dt: number, _elapsed: number) => {
      // GPU-driven drift via shared WORLD_ATMO_UNIFORMS.uTime & OIL_DAB_SHARED.uTime
    },
    dispose: () => {
      group.remove(inst, dabMesh);
      inst.dispose();
      geo.dispose();
      mat.dispose();
      dabMesh.geometry.dispose();
      (dabMesh.material as THREE.Material).dispose();
    },
  };
}
