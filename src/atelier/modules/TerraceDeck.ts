import * as THREE from 'three';
import { createSurfaceDabPainter } from '../../engine/OilDabSystem';
import { createPainterlyMaterial } from '../../engine/PainterlyMaterial';
import { getPainterlyTextureBank } from '../../engine/TextureBakery';
import {
  BRIDGE_ANGLE,
  BRIDGE_LENGTH,
  BRIDGE_START_DIST,
  BRIDGE_WIDTH,
  GATEWAY_PLACEMENTS,
  RENDER_ORDER,
  TERRACE_CENTER,
  TERRACE_RADIUS,
  mergeSculptedParts,
  type AtelierModuleHandle,
  type GatewayPlacement,
} from './types';

export interface TerraceDeckHandle extends AtelierModuleHandle {
  walkableMesh: THREE.Mesh;
  setPortalSpillBoost: (portalIndex: 0 | 1 | 2, boost: number) => void;
}

type StonePalKey = 'travWarm' | 'travBuff' | 'travSand' | 'travMuted';

interface BlockInstance {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  color: THREE.Color;
  palKey: StonePalKey;
  tone: number;
}

interface SpillConfig {
  x: number;
  z: number;
  rotY: number;
  color: string;
  lightColor: string;
  baseAlpha: number;
  boostAlpha: number;
  baseLight: number;
  boostLight: number;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function tintGeometry(geo: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const col = new THREE.Color(hex);
  const count = geo.getAttribute('position').count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const off = i * 3;
    data[off + 0] = col.r;
    data[off + 1] = col.g;
    data[off + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return geo;
}

function worldToGatewayLocal(
  cfg: GatewayPlacement,
  wx: number,
  wz: number
): { lx: number; lz: number } {
  const dx = wx - cfg.pos[0];
  const dz = wz - cfg.pos[2];
  const cosG = Math.cos(cfg.rotY);
  const sinG = Math.sin(cfg.rotY);
  return {
    lx: (dx * cosG - dz * sinG) / cfg.scale,
    lz: (dx * sinG + dz * cosG) / cfg.scale,
  };
}

function gatewayLocalToWorld(
  cfg: GatewayPlacement,
  lx: number,
  lz: number
): { x: number; z: number } {
  const cosG = Math.cos(cfg.rotY);
  const sinG = Math.sin(cfg.rotY);
  return {
    x: cfg.pos[0] + cfg.scale * (lx * cosG + lz * sinG),
    z: cfg.pos[2] + cfg.scale * (-lx * sinG + lz * cosG),
  };
}

/**
 * Returns true if a stone's center or 3x3 footprint encroaches behind any gateway
 * aperture/pier threshold or camera sightline cone (prevents exterior flagstones or
 * coping slabs from poking inside stencil pocket-world floors or doorway steps).
 */
function entersGatewayInterior(
  x: number,
  z: number,
  sx: number,
  sz: number,
  rotY: number,
  isCoping = false
): boolean {
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  for (const cfg of GATEWAY_PLACEMENTS) {
    const ctr = worldToGatewayLocal(cfg, x, z);
    if (
      ctr.lz < -0.025 &&
      Math.abs(ctr.lx) < cfg.innerHalfW + 0.38 + Math.max(0, -ctr.lz) * 0.24
    ) {
      return true;
    }
    if (isCoping && ctr.lz < 0.44 && Math.abs(ctr.lx) < cfg.innerHalfW + 0.42) {
      return true;
    }
    for (const fx of [-0.48, 0, 0.48]) {
      for (const fz of [-0.48, 0, 0.48]) {
        const dx = sx * fx;
        const dz = sz * fz;
        const pt = worldToGatewayLocal(
          cfg,
          x + dx * cosR + dz * sinR,
          z - dx * sinR + dz * cosR
        );
        if (
          pt.lz < -0.02 &&
          Math.abs(pt.lx) < cfg.innerHalfW + 0.18 + Math.max(0, -pt.lz) * 0.22
        ) {
          return true;
        }
        if (isCoping && pt.lz < 0.40 && Math.abs(pt.lx) < cfg.innerHalfW + 0.34) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Compute world-proportioned triplanar UVs so hand-painted stone textures wrap
 * naturally across top faces, bevels, and vertical edges without stretching.
 */
function applyBoxProjectedUVs(geo: THREE.BufferGeometry, tileSize: number): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));
    if (ny >= nx && ny >= nz) {
      uv.setXY(i, x / tileSize + 0.5, z / tileSize + 0.5);
    } else if (nx >= nz) {
      uv.setXY(i, z / tileSize + 0.5, y / tileSize + 0.5);
    } else {
      uv.setXY(i, x / tileSize + 0.5, y / tileSize + 0.5);
    }
  }
  uv.needsUpdate = true;
}

/**
 * Flush radially-tapered limestone flagstone slab with crisp chamfered bevel
 * so concentric paving rings interlock tightly with ~2.5-3cm mossy mortar joints.
 */
function buildFlushFlagstoneGeo(): THREE.BufferGeometry {
  const halfZ = 0.482;
  const wInner = 0.430; // +y in 2D shape -> -z (toward TERRACE_CENTER)
  const wOuter = 0.518; // -y in 2D shape -> +z (away from TERRACE_CENTER)
  const r = 0.04;

  const shape = new THREE.Shape();
  shape.moveTo(-wOuter + r, -halfZ);
  shape.lineTo(wOuter - r, -halfZ);
  shape.quadraticCurveTo(wOuter, -halfZ, wOuter - 0.004, -halfZ + r);
  shape.lineTo(wInner + 0.004, halfZ - r);
  shape.quadraticCurveTo(wInner, halfZ, wInner - r, halfZ);
  shape.lineTo(-wInner + r, halfZ);
  shape.quadraticCurveTo(-wInner, halfZ, -wInner - 0.004, halfZ - r);
  shape.lineTo(-wOuter + 0.004, -halfZ + r);
  shape.quadraticCurveTo(-wOuter, -halfZ, -wOuter + r, -halfZ);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.80,
    bevelEnabled: true,
    bevelThickness: 0.10,
    bevelSize: 0.024,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI * 0.5);
  geo.translate(0, -0.40, 0);
  geo.computeVertexNormals();
  applyBoxProjectedUVs(geo, 1.08);
  return geo;
}

/**
 * Hand-chiseled overhanging rim coping block with subtle weathered edge chipping ("破直边")
 * crowning the terrace perimeter without any balustrade railing.
 */
function buildChiseledCopingGeo(): THREE.BufferGeometry {
  const halfZ = 0.475;
  const wInner = 0.435;
  const wOuter = 0.515;
  const r = 0.04;

  const shape = new THREE.Shape();
  shape.moveTo(-wOuter + r, -halfZ);
  shape.lineTo(wOuter - r, -halfZ);
  shape.quadraticCurveTo(wOuter, -halfZ, wOuter - 0.004, -halfZ + r);
  shape.lineTo(wInner + 0.004, halfZ - r);
  shape.quadraticCurveTo(wInner, halfZ, wInner - r, halfZ);
  shape.lineTo(-wInner + r, halfZ);
  shape.quadraticCurveTo(-wInner, halfZ, -wInner - 0.004, halfZ - r);
  shape.lineTo(-wOuter + 0.004, -halfZ + r);
  shape.quadraticCurveTo(-wOuter, -halfZ, -wOuter + r, -halfZ);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.88,
    steps: 3,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.03,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI * 0.5);
  geo.translate(0, -0.44, 0);

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const notch =
      Math.sin(x * 11.4 + y * 7.2 - z * 9.1) * 0.019 +
      Math.cos(z * 13.7 - y * 6.5) * 0.012;
    const edgeMask = Math.min(1, Math.max(Math.abs(x), Math.abs(z)) * 1.85);
    const topMask = THREE.MathUtils.smoothstep(y, -0.35, 0.35);
    pos.setXYZ(
      i,
      x + notch * edgeMask,
      y + notch * 0.24 * topMask,
      z - notch * edgeMask * 0.85
    );
  }
  geo.computeVertexNormals();
  applyBoxProjectedUVs(geo, 1.35);
  return geo;
}

/**
 * Terrace Deck & Stone Medallion Module:
 * - Central carved concentric mandala/rosette medallion + twin chiseled powder-slate groove rings
 * - Recessed cool powder-slate (#7488A2) & olive-moss (#7B915E) crevice mortar bed
 * - 4 tightly-interlocked concentric sun-bleached travertine flagstone rings (1 InstancedMesh)
 * - Hand-hewn overhanging travertine rim coping slabs (NO balustrade railing, 1 InstancedMesh)
 * - Tactile surface-lying stone oil brushstrokes (TerraceOilDabs, 1 InstancedMesh with traveler shadow glaze)
 * - Merged invisible walkable collider covering circular terrace + approach bridge
 * - 3 reactive colored portal floor light spills (1 InstancedMesh) + local bounce PointLights
 * Total rendered draw calls: 6 main DCs (+ 1 shadow-casting coping mesh).
 */
export function createTerraceDeck(): TerraceDeckHandle {
  const group = new THREE.Group();
  group.name = 'TerraceDeck';

  const bank = getPainterlyTextureBank();
  const rng = makeRng(314159);
  const geosToDispose: THREE.BufferGeometry[] = [];
  const matsToDispose: THREE.Material[] = [];

  // ---------------------------------------------------------------------------
  // 1) PAINTERLY AIRY SUN-BLEACHED TRAVERTINE & POWDER-SLATE MORTAR MATERIALS
  // ---------------------------------------------------------------------------
  const medallionMat = createPainterlyMaterial({
    color: '#F3EFE6',
    map: bank.medallionAlbedo,
    normalMap: bank.medallionNormal,
    normalScale: 0.82,
    roughness: 0.85,
    shadowLift: 0.74,
    sunRim: 0.16,
    highlightGlow: 0.10,
    brushStrength: 0.86,
    microDetail: 0.52,
    albedoLift: 0.14,
  });

  const flagstoneMat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.flagstoneAlbedo,
    normalMap: bank.flagstoneNormal,
    normalScale: 0.56,
    roughness: 0.85,
    shadowLift: 0.74,
    sunRim: 0.16,
    highlightGlow: 0.10,
    brushStrength: 0.86,
    microDetail: 0.54,
    albedoLift: 0.14,
  });

  const copingMat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.ashlarAlbedo,
    normalMap: bank.ashlarNormal,
    normalScale: 0.74,
    roughness: 0.86,
    shadowLift: 0.76,
    sunRim: 0.18,
    highlightGlow: 0.10,
    brushStrength: 0.86,
    microDetail: 0.54,
    albedoLift: 0.12,
  });

  // Vertex-colored mortar: cool powder-slate mortar (#7488A2) with subtle olive-moss crevices (#7B915E)
  const mortarMat = createPainterlyMaterial({
    color: '#FFFFFF',
    normalMap: bank.impastoNormal,
    normalScale: 0.30,
    roughness: 0.93,
    shadowLift: 0.68,
    sunRim: 0.05,
    highlightGlow: 0.0,
    brushStrength: 0.72,
    microDetail: 0.45,
  });
  mortarMat.vertexColors = true;

  matsToDispose.push(medallionMat, flagstoneMat, copingMat, mortarMat);

  // ---------------------------------------------------------------------------
  // 2) CENTRAL CARVED CONCENTRIC MANDALA/ROSETTE MEDALLION (Draw Call 1)
  // ---------------------------------------------------------------------------
  const medallionGeo = new THREE.CylinderGeometry(2.65, 2.68, 0.12, 48);
  const medallionMesh = new THREE.Mesh(medallionGeo, medallionMat);
  medallionMesh.position.set(TERRACE_CENTER.x, 0.0, TERRACE_CENTER.z);
  medallionMesh.castShadow = false;
  medallionMesh.receiveShadow = true;
  medallionMesh.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;
  group.add(medallionMesh);
  geosToDispose.push(medallionGeo);

  // ---------------------------------------------------------------------------
  // 3) RECESSED POWDER-SLATE & OLIVE-MOSS MORTAR BED + CHISELED GROOVES (Draw Call 2)
  // ---------------------------------------------------------------------------
  // Top sits at y = +0.023 (safely below pocket floors; tucked inside r = 6.68 retaining wall)
  const mortarCylGeo = new THREE.CylinderGeometry(
    TERRACE_RADIUS - 0.57,
    TERRACE_RADIUS - 0.69,
    0.236,
    48
  );
  mortarCylGeo.translate(TERRACE_CENTER.x, -0.095, TERRACE_CENTER.z);
  {
    const pos = mortarCylGeo.getAttribute('position') as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    const slateCol = new THREE.Color('#7488A2');
    const mossCol = new THREE.Color('#7B915E');
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i) - TERRACE_CENTER.x;
      const pz = pos.getZ(i) - TERRACE_CENTER.z;
      const r = Math.hypot(px, pz);
      const ang = Math.atan2(px, pz);
      const mossMix = THREE.MathUtils.clamp(
        THREE.MathUtils.smoothstep(r, 4.2, 6.4) * 0.45 +
          (Math.sin(ang * 7.0 + r * 1.9) * 0.5 + 0.5) * 0.35,
        0,
        0.78
      );
      tmp.copy(slateCol).lerp(mossCol, mossMix);
      tmp.toArray(cols, i * 3);
    }
    mortarCylGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }

  const grooveSpecs: ReadonlyArray<[number, number]> = [
    [1.80, 1.86],
    [2.62, 2.69],
  ];
  const mortarParts: THREE.BufferGeometry[] = [mortarCylGeo];
  for (const [rIn, rOut] of grooveSpecs) {
    const ringGeo = new THREE.RingGeometry(rIn, rOut, 48);
    ringGeo.rotateX(-Math.PI * 0.5);
    ringGeo.translate(TERRACE_CENTER.x, 0.0618, TERRACE_CENTER.z);
    tintGeometry(ringGeo, '#7488A2');
    mortarParts.push(ringGeo);
  }

  const mergedMortarGeo = mergeSculptedParts(mortarParts);
  const mortarMesh = new THREE.Mesh(mergedMortarGeo, mortarMat);
  mortarMesh.castShadow = false;
  mortarMesh.receiveShadow = true;
  mortarMesh.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;
  group.add(mortarMesh);
  geosToDispose.push(mergedMortarGeo);

  // ---------------------------------------------------------------------------
  // 4) FLUSH TIGHTLY-INTERLOCKED SUN-BLEACHED TRAVERTINE FLAGSTONES (Draw Call 3)
  // ---------------------------------------------------------------------------
  // Unified calm sunlit travertine/limestone palette matching bridge & terrace seamlessly
  const stoneEntries: ReadonlyArray<{ hex: string; palKey: StonePalKey }> = [
    { hex: '#E6DBC6', palKey: 'travWarm' },
    { hex: '#DBD0BA', palKey: 'travBuff' },
    { hex: '#CFC2A6', palKey: 'travSand' },
    { hex: '#C5B89A', palKey: 'travMuted' },
  ];
  const pickStone = (): { color: THREE.Color; palKey: StonePalKey; tone: number } => {
    const e = stoneEntries[Math.floor(rng() * stoneEntries.length)];
    return {
      color: new THREE.Color(e.hex),
      palKey: e.palKey,
      tone: 0.62 + rng() * 0.28,
    };
  };

  const bridgeDirX = Math.sin(BRIDGE_ANGLE);
  const bridgeDirZ = Math.cos(BRIDGE_ANGLE);
  const bridgeRightX = Math.cos(BRIDGE_ANGLE);
  const bridgeRightZ = -Math.sin(BRIDGE_ANGLE);

  const flushSlabs: BlockInstance[] = [];
  const paveRings: ReadonlyArray<{ r: number; count: number; radialLen: number }> = [
    { r: 3.14, count: 20, radialLen: 0.94 },
    { r: 4.06, count: 26, radialLen: 0.94 },
    { r: 4.94, count: 32, radialLen: 0.88 },
    { r: 5.92, count: 38, radialLen: 1.00 },
  ];

  paveRings.forEach((ring, ringIdx) => {
    const arcW = (Math.PI * 2 * ring.r) / ring.count;
    const stagger = (ringIdx % 2) * 0.5;
    for (let i = 0; i < ring.count; i++) {
      const a = ((i + stagger) / ring.count) * Math.PI * 2 + (rng() - 0.5) * 0.010;
      const x = TERRACE_CENTER.x + Math.sin(a) * ring.r;
      const z = TERRACE_CENTER.z + Math.cos(a) * ring.r;
      const sy = 0.085 + (rng() - 0.5) * 0.010;
      const topY = 0.060 + (rng() - 0.5) * 0.008;
      const pack = 0.962 + (rng() - 0.5) * 0.014;
      const sx = arcW * pack;
      const sz = ring.radialLen * pack;

      // Omit any outer ring slab whose center or footprint enters behind a gateway aperture
      if (ringIdx >= 2 && entersGatewayInterior(x, z, sx, sz, a, false)) continue;

      const st = pickStone();
      flushSlabs.push({
        x,
        y: topY - sy * 0.5,
        z,
        sx,
        sy,
        sz,
        rotY: a,
        tiltX: (rng() - 0.5) * 0.008,
        tiltZ: (rng() - 0.5) * 0.008,
        ...st,
      });
    }
  });

  // Seamless threshold paving meeting the approach bridge deck (BRIDGE_START_DIST = 6.65)
  for (const lat of [-0.94, 0.0, 0.94]) {
    const dist = BRIDGE_START_DIST - 0.14;
    const sy = 0.084;
    const topY = 0.058 + (rng() - 0.5) * 0.005;
    const st = pickStone();
    flushSlabs.push({
      x: TERRACE_CENTER.x + bridgeDirX * dist + bridgeRightX * lat,
      y: topY - sy * 0.5,
      z: TERRACE_CENTER.z + bridgeDirZ * dist + bridgeRightZ * lat,
      sx: 0.91,
      sy,
      sz: 0.44,
      rotY: BRIDGE_ANGLE,
      tiltX: 0,
      tiltZ: 0,
      ...st,
    });
  }

  // Front apron pavers bridging Ring 1 cleanly up to Right Gateway's threshold step
  const rightGateway = GATEWAY_PLACEMENTS[2];
  for (const lx of [-0.72, 0.0, 0.72]) {
    const apronPos = gatewayLocalToWorld(rightGateway, lx, 0.68);
    if (!entersGatewayInterior(apronPos.x, apronPos.z, 0.74, 0.46, rightGateway.rotY, false)) {
      const sy = 0.084;
      const st = pickStone();
      flushSlabs.push({
        x: apronPos.x,
        y: 0.059 - sy * 0.5,
        z: apronPos.z,
        sx: 0.74,
        sy,
        sz: 0.46,
        rotY: rightGateway.rotY,
        tiltX: 0,
        tiltZ: 0,
        ...st,
      });
    }
  }

  const slabGeo = buildFlushFlagstoneGeo();
  geosToDispose.push(slabGeo);

  const dummy = new THREE.Object3D();
  const slabInst = new THREE.InstancedMesh(slabGeo, flagstoneMat, flushSlabs.length);
  slabInst.name = 'TerraceFlagstones';
  slabInst.castShadow = false;
  slabInst.receiveShadow = true;
  slabInst.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;

  flushSlabs.forEach((st, idx) => {
    dummy.position.set(st.x, st.y, st.z);
    dummy.rotation.set(st.tiltX, st.rotY, st.tiltZ);
    dummy.scale.set(st.sx, st.sy, st.sz);
    dummy.updateMatrix();
    slabInst.setMatrixAt(idx, dummy.matrix);
    slabInst.setColorAt(idx, st.color);
  });
  slabInst.instanceMatrix.needsUpdate = true;
  if (slabInst.instanceColor) slabInst.instanceColor.needsUpdate = true;
  group.add(slabInst);

  // ---------------------------------------------------------------------------
  // 5) CANTILEVERED HAND-HEWN RIM COPING SLABS — NO BALUSTRADE! (Draw Call 4)
  // ---------------------------------------------------------------------------
  const copingBlocks: BlockInstance[] = [];
  const rimCount = 30;
  const rimR = 6.92;
  const rimArcW = (Math.PI * 2 * rimR) / rimCount;
  const bridgeOpeningHalfLat = BRIDGE_WIDTH * 0.5 + 0.35;

  for (let i = 0; i < rimCount; i++) {
    const a = (i / rimCount) * Math.PI * 2 + (rng() - 0.5) * 0.008;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    const along = (dx * bridgeDirX + dz * bridgeDirZ) * rimR;
    const lat = (dx * bridgeRightX + dz * bridgeRightZ) * rimR;

    // Leave clean flush opening where the diagonal approach bridge meets the terrace
    if (along > 0 && Math.abs(lat) < bridgeOpeningHalfLat) continue;

    const x = TERRACE_CENTER.x + dx * rimR;
    const z = TERRACE_CENTER.z + dz * rimR;
    const sx = rimArcW * 0.965;
    const sz = 1.04 + (rng() - 0.5) * 0.05;

    // Omit any coping slab entering behind a gateway aperture or threshold step
    if (entersGatewayInterior(x, z, sx, sz, a, true)) continue;

    const sy = 0.23 + (rng() - 0.5) * 0.03;
    const topY = 0.095 + (rng() - 0.5) * 0.016;
    const st = pickStone();
    copingBlocks.push({
      x,
      y: topY - sy * 0.5,
      z,
      sx,
      sy,
      sz,
      rotY: a,
      tiltX: (rng() - 0.5) * 0.014,
      tiltZ: (rng() - 0.5) * 0.014,
      ...st,
    });
  }

  // Symmetrical outer coping pads supporting Left & Right Gateways' outer plinths cleanly outside apertures
  const leftGateway = GATEWAY_PLACEMENTS[0];
  for (const [gw, lxPad] of [
    [leftGateway, -1.82],
    [rightGateway, 1.82],
  ] as const) {
    const pierPadPos = gatewayLocalToWorld(gw, lxPad, 0.10);
    if (!entersGatewayInterior(pierPadPos.x, pierPadPos.z, 0.72, 0.56, gw.rotY, true)) {
      const sy = 0.23;
      const st = pickStone();
      copingBlocks.push({
        x: pierPadPos.x,
        y: 0.092 - sy * 0.5,
        z: pierPadPos.z,
        sx: 0.72,
        sy,
        sz: 0.56,
        rotY: gw.rotY,
        tiltX: 0,
        tiltZ: 0,
        ...st,
      });
    }
  }

  // Left & right corner shoulder coping blocks sealing the bridge-to-terrace masonry junction
  for (const side of [-1, 1] as const) {
    const jDist = BRIDGE_START_DIST + 0.08;
    const jLat = side * (BRIDGE_WIDTH * 0.5 + 0.06);
    const sy = 0.24;
    const topY = 0.10;
    const st = pickStone();
    copingBlocks.push({
      x: TERRACE_CENTER.x + bridgeDirX * jDist + bridgeRightX * jLat,
      y: topY - sy * 0.5,
      z: TERRACE_CENTER.z + bridgeDirZ * jDist + bridgeRightZ * jLat,
      sx: 0.88,
      sy,
      sz: 1.12,
      rotY: BRIDGE_ANGLE + side * 0.34,
      tiltX: 0,
      tiltZ: 0,
      ...st,
    });
  }

  const copingGeo = buildChiseledCopingGeo();
  geosToDispose.push(copingGeo);

  const copingInst = new THREE.InstancedMesh(copingGeo, copingMat, copingBlocks.length);
  copingInst.name = 'TerraceRimCoping';
  copingInst.castShadow = true;
  copingInst.receiveShadow = true;
  copingInst.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;

  copingBlocks.forEach((st, idx) => {
    dummy.position.set(st.x, st.y, st.z);
    dummy.rotation.set(st.tiltX, st.rotY, st.tiltZ);
    dummy.scale.set(st.sx, st.sy, st.sz);
    dummy.updateMatrix();
    copingInst.setMatrixAt(idx, dummy.matrix);
    copingInst.setColorAt(idx, st.color);
  });
  copingInst.instanceMatrix.needsUpdate = true;
  if (copingInst.instanceColor) copingInst.instanceColor.needsUpdate = true;
  group.add(copingInst);

  // ---------------------------------------------------------------------------
  // 5B) SURFACE-LYING TRAVERTINE OIL-PAINT STROKES (~3,226 DABS, 1 DC)
  // ---------------------------------------------------------------------------
  const dabPainter = createSurfaceDabPainter(
    {
      travWarm: { light: '#E2D7C2', mid: '#CFC2A8', shade: '#8A9BB2', streakBoost: 1.03 },
      travBuff: { light: '#DDD1BA', mid: '#C9BC9F', shade: '#8697AE', streakBoost: 1.03 },
      travSand: { light: '#D8CCB4', mid: '#C4B699', shade: '#8091A8', streakBoost: 1.03 },
      travMuted: { light: '#D2C5AC', mid: '#BEB093', shade: '#7B8CA3', streakBoost: 1.03 },
      slateMortar: { light: '#94A3B8', mid: '#7D8FA8', shade: '#63758E', streakBoost: 1.03 },
      oliveMoss: { light: '#88986C', mid: '#728458', shade: '#586644', streakBoost: 1.03 },
    },
    {
      seed: 4211,
      fogMult: 0.85,
      impastoScale: 0.34,
      linearGain: 0.72,
      minPx: [2.8, 5.2],
      maxPx: [175, 340],
      jitterAmt: 0.14,
      name: 'TerraceOilDabs',
      order: RENDER_ORDER.EXTERIOR_OPAQUE,
    }
  );

  const dabPals: readonly StonePalKey[] = [
    'travWarm',
    'travBuff',
    'travSand',
    'travMuted',
  ];
  const pickDabPal = () => dabPals[Math.floor(rng() * dabPals.length)];
  const upNrm = new THREE.Vector3(0, 1, 0);
  const dabPos = new THREE.Vector3();
  const dabNrm = new THREE.Vector3();
  const dabDir = new THREE.Vector3();
  const slabRot = new THREE.Euler();
  const slabQuat = new THREE.Quaternion();

  // A) Central Medallion concentric & rosette stone brushstrokes (~630 dabs)
  const medRings: ReadonlyArray<{ r: number; count: number; across: number; along: number }> = [
    { r: 0.25, count: 8, across: 0.09, along: 0.28 },
    { r: 0.52, count: 16, across: 0.10, along: 0.32 },
    { r: 0.84, count: 26, across: 0.10, along: 0.36 },
    { r: 1.16, count: 36, across: 0.11, along: 0.38 },
    { r: 1.48, count: 46, across: 0.11, along: 0.40 },
    { r: 1.74, count: 54, across: 0.10, along: 0.38 },
    { r: 2.02, count: 62, across: 0.11, along: 0.40 },
    { r: 2.34, count: 72, across: 0.12, along: 0.42 },
    { r: 2.54, count: 78, across: 0.11, along: 0.40 },
  ];
  for (const mr of medRings) {
    for (let i = 0; i < mr.count; i++) {
      const a = ((i + 0.5) / mr.count) * Math.PI * 2 + (rng() - 0.5) * 0.04;
      const rr = mr.r + (rng() - 0.5) * 0.12;
      dabPos.set(TERRACE_CENTER.x + Math.cos(a) * rr, 0.060, TERRACE_CENTER.z + Math.sin(a) * rr);
      const tang = rng() > 0.22;
      dabDir
        .set(tang ? -Math.sin(a) : Math.cos(a), 0, tang ? Math.cos(a) : Math.sin(a))
        .add(new THREE.Vector3((rng() - 0.5) * 0.16, 0, (rng() - 0.5) * 0.16))
        .normalize();
      dabPainter.addStroke(
        dabPos,
        upNrm,
        dabDir,
        mr.across * (0.88 + rng() * 0.26),
        mr.along * (0.88 + rng() * 0.30),
        pickDabPal(),
        0.56 + rng() * 0.20,
        0.008 + rng() * 0.002,
        true
      );
    }
  }
  for (let i = 0; i < 136; i++) {
    const a = (i / 136) * Math.PI * 2 + (rng() - 0.5) * 0.03;
    const rr = 0.45 + rng() * 2.05;
    dabPos.set(TERRACE_CENTER.x + Math.cos(a) * rr, 0.060, TERRACE_CENTER.z + Math.sin(a) * rr);
    dabDir.set(Math.cos(a), 0, Math.sin(a)).normalize();
    dabPainter.addStroke(
      dabPos,
      upNrm,
      dabDir,
      0.09 + rng() * 0.04,
      0.28 + rng() * 0.16,
      pickDabPal(),
      0.56 + rng() * 0.20,
      0.008 + rng() * 0.002,
      true
    );
  }
  for (const [grooveR, grooveCount] of [
    [1.83, 42],
    [2.64, 56],
  ] as const) {
    for (let i = 0; i < grooveCount; i++) {
      const a = (i / grooveCount) * Math.PI * 2 + (rng() - 0.5) * 0.03;
      dabPos.set(TERRACE_CENTER.x + Math.cos(a) * grooveR, 0.062, TERRACE_CENTER.z + Math.sin(a) * grooveR);
      dabDir.set(-Math.sin(a), 0, Math.cos(a)).normalize();
      dabPainter.addStroke(
        dabPos,
        upNrm,
        dabDir,
        0.045 + rng() * 0.02,
        0.26 + rng() * 0.12,
        'slateMortar',
        0.58 + rng() * 0.18,
        0.008 + rng() * 0.002,
        true
      );
    }
  }

  // B) Terrace Flagstones (~1,420 surface-lying flat-bristle strokes with traveler shadow glaze)
  for (const st of flushSlabs) {
    slabRot.set(st.tiltX, st.rotY, st.tiltZ);
    slabQuat.setFromEuler(slabRot);
    dabNrm.set(0, 1, 0).applyQuaternion(slabQuat).normalize();
    const topY = st.y + st.sy * 0.5;
    const dirMode = rng() > 0.45;
    const strokesPerSlab = 13;
    for (let k = 0; k < strokesPerSlab; k++) {
      const lx = (rng() - 0.5) * st.sx * 0.78;
      const lz = (rng() - 0.5) * st.sz * 0.78;
      dabPos.set(lx, 0, lz).applyQuaternion(slabQuat).add(new THREE.Vector3(st.x, topY, st.z));
      const baseAxis = dirMode ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      dabDir
        .copy(baseAxis)
        .add(new THREE.Vector3((rng() - 0.5) * 0.22, 0, (rng() - 0.5) * 0.22))
        .applyQuaternion(slabQuat)
        .normalize();
      dabPainter.addStroke(
        dabPos,
        dabNrm,
        dabDir,
        0.10 + rng() * 0.06,
        0.34 + rng() * 0.18,
        rng() > 0.25 ? st.palKey : pickDabPal(),
        THREE.MathUtils.clamp(st.tone * 0.85 + (rng() - 0.5) * 0.12, 0.52, 0.78),
        0.008 + rng() * 0.002,
        true
      );
    }
    if (rng() > 0.35) {
      const edgeSide = rng() > 0.5 ? 1 : -1;
      const onRadialEdge = rng() > 0.5;
      const lx = onRadialEdge ? edgeSide * st.sx * 0.46 : (rng() - 0.5) * st.sx * 0.6;
      const lz = onRadialEdge ? (rng() - 0.5) * st.sz * 0.6 : edgeSide * st.sz * 0.46;
      dabPos.set(lx, 0, lz).applyQuaternion(slabQuat).add(new THREE.Vector3(st.x, topY, st.z));
      dabDir
        .set(onRadialEdge ? 0 : 1, 0, onRadialEdge ? 1 : 0)
        .applyQuaternion(slabQuat)
        .normalize();
      dabPainter.addStroke(
        dabPos,
        dabNrm,
        dabDir,
        0.045 + rng() * 0.025,
        0.24 + rng() * 0.12,
        rng() > 0.45 ? 'oliveMoss' : 'slateMortar',
        0.56 + rng() * 0.18,
        0.008 + rng() * 0.002,
        true
      );
    }
  }

  // C) Terrace Rim Coping Blocks (top + visible outer cornice faces, ~420 dabs)
  for (const st of copingBlocks) {
    slabRot.set(st.tiltX, st.rotY, st.tiltZ);
    slabQuat.setFromEuler(slabRot);
    const topNrm = new THREE.Vector3(0, 1, 0).applyQuaternion(slabQuat).normalize();
    const outNrm = new THREE.Vector3(0, 0, 1).applyQuaternion(slabQuat).normalize();
    const topY = st.y + st.sy * 0.5;

    for (let k = 0; k < 12; k++) {
      const lx = (rng() - 0.5) * st.sx * 0.80;
      const lz = (rng() - 0.5) * st.sz * 0.78;
      dabPos.set(lx, 0, lz).applyQuaternion(slabQuat).add(new THREE.Vector3(st.x, topY, st.z));
      dabDir
        .set(1, 0, (rng() - 0.5) * 0.20)
        .applyQuaternion(slabQuat)
        .normalize();
      dabPainter.addStroke(
        dabPos,
        topNrm,
        dabDir,
        0.11 + rng() * 0.06,
        0.34 + rng() * 0.20,
        rng() > 0.25 ? st.palKey : pickDabPal(),
        THREE.MathUtils.clamp(st.tone * 0.85 + (rng() - 0.5) * 0.12, 0.52, 0.78),
        0.008 + rng() * 0.002,
        true
      );
    }
    for (let k = 0; k < 5; k++) {
      const lx = (rng() - 0.5) * st.sx * 0.82;
      const ly = (rng() - 0.5) * st.sy * 0.65;
      dabPos
        .set(lx, ly, st.sz * 0.51)
        .applyQuaternion(slabQuat)
        .add(new THREE.Vector3(st.x, st.y, st.z));
      dabDir.set(1, (rng() - 0.5) * 0.15, 0).applyQuaternion(slabQuat).normalize();
      dabPainter.addStroke(
        dabPos,
        outNrm,
        dabDir,
        0.075 + rng() * 0.04,
        0.30 + rng() * 0.16,
        st.palKey,
        THREE.MathUtils.clamp(st.tone * 0.82, 0.50, 0.76),
        0.008 + rng() * 0.002,
        false
      );
    }
    if (rng() > 0.40) {
      dabPos
        .set((rng() - 0.5) * st.sx * 0.65, 0, st.sz * 0.42)
        .applyQuaternion(slabQuat)
        .add(new THREE.Vector3(st.x, topY, st.z));
      dabDir.set(1, 0, 0).applyQuaternion(slabQuat).normalize();
      dabPainter.addStroke(
        dabPos,
        topNrm,
        dabDir,
        0.055 + rng() * 0.03,
        0.26 + rng() * 0.12,
        'oliveMoss',
        0.58 + rng() * 0.18,
        0.008 + rng() * 0.002,
        true
      );
    }
  }

  // D) Foreground Approach Bridge Pavers (11 staggered rows, ~820 strokes with traveler shadow glaze)
  const bDeckStartD = BRIDGE_START_DIST - 0.09;
  const bEndD = BRIDGE_START_DIST + BRIDGE_LENGTH;
  const bRows = 11;
  const bRowStep = (bEndD - bDeckStartD) / bRows;
  const bHalfW = 1.32;
  const bFwd = new THREE.Vector3(bridgeDirX, 0, bridgeDirZ);
  const bRight = new THREE.Vector3(bridgeRightX, 0, bridgeRightZ);

  for (let r = 0; r < bRows; r++) {
    const dMid = bDeckStartD + (r + 0.5) * bRowStep;
    const cols = r % 2 === 0 ? 3 : 2;
    const colW = (bHalfW * 2) / cols;
    for (let c = 0; c < cols; c++) {
      const u0 = -bHalfW + c * colW;
      const slabPal = pickDabPal();
      const slabTone = 0.58 + rng() * 0.18;
      const alongBridge = rng() > 0.35;
      const nStrokes = cols === 2 ? 32 : 22;
      for (let k = 0; k < nStrokes; k++) {
        const u = u0 + (0.08 + rng() * 0.84) * colW;
        const d = dMid + (rng() - 0.5) * (bRowStep - 0.08);
        dabPos.set(
          TERRACE_CENTER.x + bridgeDirX * d + bridgeRightX * u,
          0.056,
          TERRACE_CENTER.z + bridgeDirZ * d + bridgeRightZ * u
        );
        dabDir
          .copy(alongBridge ? bFwd : bRight)
          .addScaledVector(alongBridge ? bRight : bFwd, (rng() - 0.5) * 0.20)
          .normalize();
        dabPainter.addStroke(
          dabPos,
          upNrm,
          dabDir,
          0.10 + rng() * 0.05,
          0.34 + rng() * 0.18,
          rng() > 0.22 ? slabPal : pickDabPal(),
          THREE.MathUtils.clamp(slabTone + (rng() - 0.5) * 0.12, 0.52, 0.78),
          0.009 + rng() * 0.002,
          true
        );
      }
      // Subtle olive-moss & powder-slate crevice strokes along parapet curb joints
      if (c === 0 || c === cols - 1) {
        const curbSide = c === 0 ? -1 : 1;
        for (let m = 0; m < 2; m++) {
          const u = curbSide * (1.26 + rng() * 0.08);
          const d = dMid + (rng() - 0.5) * (bRowStep * 0.85);
          dabPos.set(
            TERRACE_CENTER.x + bridgeDirX * d + bridgeRightX * u,
            0.057,
            TERRACE_CENTER.z + bridgeDirZ * d + bridgeRightZ * u
          );
          dabDir.copy(bFwd).normalize();
          dabPainter.addStroke(
            dabPos,
            upNrm,
            dabDir,
            0.05 + rng() * 0.025,
            0.26 + rng() * 0.12,
            m === 0 ? 'oliveMoss' : 'slateMortar',
            0.56 + rng() * 0.18,
            0.009 + rng() * 0.002,
            true
          );
        }
      }
    }
  }

  const terraceOilDabs = dabPainter.build();
  const terraceDabMat = terraceOilDabs.material as THREE.ShaderMaterial;
  (terraceDabMat.uniforms.uCells.value as THREE.Vector2).set(0, 4);
  terraceOilDabs.castShadow = false;
  terraceOilDabs.receiveShadow = false;
  group.add(terraceOilDabs);
  geosToDispose.push(terraceOilDabs.geometry);
  matsToDispose.push(terraceDabMat);

  // ---------------------------------------------------------------------------
  // 6) INVISIBLE WALKABLE COLLIDER (0 Draw Calls)
  // ---------------------------------------------------------------------------
  const walkShape = new THREE.Shape();
  walkShape.absarc(0, 0, TERRACE_RADIUS - 0.40, 0, Math.PI * 2, false);
  const walkCircleGeo = new THREE.ShapeGeometry(walkShape, 36);
  walkCircleGeo.rotateX(-Math.PI * 0.5);

  const bMidDist = BRIDGE_START_DIST + BRIDGE_LENGTH * 0.5;
  const walkBridgeGeo = new THREE.PlaneGeometry(BRIDGE_WIDTH - 0.48, BRIDGE_LENGTH);
  walkBridgeGeo.rotateX(-Math.PI * 0.5);
  walkBridgeGeo.rotateY(BRIDGE_ANGLE);
  walkBridgeGeo.translate(bridgeDirX * bMidDist, 0, bridgeDirZ * bMidDist);

  const walkableGeo = mergeSculptedParts([walkCircleGeo, walkBridgeGeo]);
  geosToDispose.push(walkableGeo);

  const walkMat = new THREE.MeshBasicMaterial({ visible: false });
  matsToDispose.push(walkMat);
  const walkableMesh = new THREE.Mesh(walkableGeo, walkMat);
  walkableMesh.position.set(TERRACE_CENTER.x, 0.06, TERRACE_CENTER.z);
  walkableMesh.name = 'WalkableTerrace';
  group.add(walkableMesh);

  // ---------------------------------------------------------------------------
  // 7) 3 REACTIVE COLORED PORTAL FLOOR LIGHT SPILLS & BOUNCE LIGHTS (Draw Call 6)
  // ---------------------------------------------------------------------------
  const leftSpillPos = gatewayLocalToWorld(GATEWAY_PLACEMENTS[0], 0, 1.35);
  const centerSpillPos = gatewayLocalToWorld(GATEWAY_PLACEMENTS[1], 0, 1.35);
  const rightSpillPos = gatewayLocalToWorld(GATEWAY_PLACEMENTS[2], 0, 1.35);

  const spillConfigs: ReadonlyArray<SpillConfig> = [
    {
      x: leftSpillPos.x,
      z: leftSpillPos.z,
      rotY: GATEWAY_PLACEMENTS[0].rotY,
      color: '#64EBD8',
      lightColor: '#64EBD8',
      baseAlpha: 0.28,
      boostAlpha: 0.30,
      baseLight: 1.5,
      boostLight: 2.0,
    },
    {
      x: centerSpillPos.x,
      z: centerSpillPos.z,
      rotY: GATEWAY_PLACEMENTS[1].rotY,
      color: '#F2DA90',
      lightColor: '#F2DA90',
      baseAlpha: 0.22,
      boostAlpha: 0.28,
      baseLight: 1.3,
      boostLight: 1.8,
    },
    {
      x: rightSpillPos.x,
      z: rightSpillPos.z,
      rotY: GATEWAY_PLACEMENTS[2].rotY,
      color: '#F2C17A',
      lightColor: '#F2C17A',
      baseAlpha: 0.24,
      boostAlpha: 0.28,
      baseLight: 1.4,
      boostLight: 1.8,
    },
  ];

  const spillGeo = new THREE.PlaneGeometry(4.2, 4.8);
  spillGeo.rotateX(-Math.PI * 0.5);
  geosToDispose.push(spillGeo);

  const spillMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {},
    vertexShader: `
      attribute vec3 aSpillColor;
      attribute float aSpillAlpha;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vUv = uv;
        vColor = aSpillColor;
        vAlpha = aSpillAlpha;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        // vUv.y = 1 is at local -z (portal threshold), vUv.y = 0 fans out onto the terrace
        float d = 1.0 - vUv.y;
        vec2 p = vec2((vUv.x - 0.5) * 2.0, d);
        float halfW = 0.46 + d * 0.56;
        float widthFade = 1.0 - smoothstep(0.10, 1.0, abs(p.x) / halfW);
        float lenFade = smoothstep(0.06, 0.24, d) * (1.0 - smoothstep(0.28, 1.0, d));
        float brushRipple = 0.90 + 0.10 * sin(vUv.x * 22.0 + d * 11.0);
        float core = widthFade * lenFade;
        gl_FragColor = vec4(vColor, core * core * brushRipple * vAlpha);
      }
    `,
  });
  matsToDispose.push(spillMat);

  const spillInst = new THREE.InstancedMesh(spillGeo, spillMat, spillConfigs.length);
  spillInst.name = 'PortalFloorSpills';
  spillInst.renderOrder = RENDER_ORDER.EXTERIOR_FX;
  spillInst.frustumCulled = false;

  const spillColors = new Float32Array(spillConfigs.length * 3);
  const spillAlphas = new Float32Array(spillConfigs.length);
  const portalLights: THREE.PointLight[] = [];
  const spillTargets = [0, 0, 0];
  const spillCurrent = [0, 0, 0];

  spillConfigs.forEach((cfg, idx) => {
    dummy.position.set(cfg.x, 0.084, cfg.z);
    dummy.rotation.set(0, cfg.rotY, 0);
    dummy.scale.set(1.0, 1.0, 1.0);
    dummy.updateMatrix();
    spillInst.setMatrixAt(idx, dummy.matrix);

    const col = new THREE.Color(cfg.color);
    spillColors[idx * 3 + 0] = col.r;
    spillColors[idx * 3 + 1] = col.g;
    spillColors[idx * 3 + 2] = col.b;
    spillAlphas[idx] = cfg.baseAlpha;

    const pl = new THREE.PointLight(cfg.lightColor, cfg.baseLight, 7.8, 1.6);
    pl.position.set(cfg.x, 1.32, cfg.z);
    group.add(pl);
    portalLights.push(pl);
  });

  spillInst.instanceMatrix.needsUpdate = true;
  spillInst.geometry.setAttribute('aSpillColor', new THREE.InstancedBufferAttribute(spillColors, 3));
  const spillAlphaAttr = new THREE.InstancedBufferAttribute(spillAlphas, 1);
  spillAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  spillInst.geometry.setAttribute('aSpillAlpha', spillAlphaAttr);
  group.add(spillInst);

  return {
    group,
    walkableMesh,
    setPortalSpillBoost: (portalIndex, boost) => {
      spillTargets[portalIndex] = boost;
    },
    update: (dt, elapsed) => {
      const safeDt = Math.min(Math.max(dt, 0), 0.1);
      const lerpAlpha = 1 - Math.exp(-safeDt * 6.0);
      for (let i = 0; i < spillConfigs.length; i++) {
        const cfg = spillConfigs[i];
        spillCurrent[i] = THREE.MathUtils.lerp(spillCurrent[i], spillTargets[i], lerpAlpha);
        const pulse = 0.94 + 0.06 * Math.sin(elapsed * 2.2 + i * 1.7);
        spillAlphaAttr.setX(i, (cfg.baseAlpha + spillCurrent[i] * cfg.boostAlpha) * pulse);
        portalLights[i].intensity = (cfg.baseLight + spillCurrent[i] * cfg.boostLight) * pulse;
      }
      spillAlphaAttr.needsUpdate = true;
    },
    dispose: () => {
      group.traverse((child) => {
        if (child instanceof THREE.InstancedMesh) {
          child.dispose();
        }
      });
      geosToDispose.forEach((g) => g.dispose());
      matsToDispose.forEach((m) => m.dispose());
    },
  };
}
