import * as THREE from 'three';
import {
  BRIDGE_ANGLE,
  BRIDGE_LENGTH,
  BRIDGE_START_DIST,
  BRIDGE_WIDTH,
  GATEWAY_PLACEMENTS,
  RENDER_ORDER,
  TERRACE_CENTER,
  TERRACE_RADIUS,
  applyPortalStencil,
  mergeSculptedParts,
  type AtelierModuleHandle,
  type GatewayPlacement,
} from './types';
import { createOilDabMesh } from '../../engine/OilDabSystem';
import { createPainterlyMaterial, WORLD_ATMO_UNIFORMS } from '../../engine/PainterlyMaterial';
import { getPainterlyTextureBank, type PainterlyTextureBank } from '../../engine/TextureBakery';

export interface BotanicalBordersHandle extends AtelierModuleHandle {
  /** Stencil-masked lush sunlit ivy & blossoms mounted inside Right Hero Gateway local frame */
  pergolaInteriorVines: THREE.Group;
}

type FlowerSpecies = 'buttercup' | 'daisy' | 'lavender' | 'ochre' | 'cornflower' | 'peach';

interface BorderBed {
  x: number;
  y: number;
  z: number;
  bladeCount: number;
  mossScale: number;
  mossYaw: number;
  heightBoost: number;
  spread: number;
  dominantSpecies: FlowerSpecies;
  flowerWeight: number;
  placeMoss: boolean;
}

interface HangingVineRecord {
  index: number;
  pos: THREE.Vector3;
  rot: THREE.Euler;
  scale: THREE.Vector3;
  phase: number;
  amp: number;
}

const BRIDGE_DIR_X = Math.sin(BRIDGE_ANGLE);
const BRIDGE_DIR_Z = Math.cos(BRIDGE_ANGLE);
const BRIDGE_RIGHT_X = Math.cos(BRIDGE_ANGLE);
const BRIDGE_RIGHT_Z = -Math.sin(BRIDGE_ANGLE);

const SPECIES_COLORS: Record<FlowerSpecies, string[]> = {
  buttercup: ['#FFD942', '#F8B230', '#FFE266'],
  daisy: ['#FFFDF4', '#F7F1DE'],
  lavender: ['#9B76E0', '#B895F2', '#8763CE'],
  ochre: ['#E89C3C', '#F2B456'],
  cornflower: ['#6CA6F2', '#7DB4F6'],
  peach: ['#F8B288', '#F29E70'],
};

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bridgeToWorld(dist: number, lat: number, y: number): THREE.Vector3 {
  return new THREE.Vector3(
    TERRACE_CENTER.x + BRIDGE_DIR_X * dist + BRIDGE_RIGHT_X * lat,
    y,
    TERRACE_CENTER.z + BRIDGE_DIR_Z * dist + BRIDGE_RIGHT_Z * lat
  );
}

/** Transform world XZ into gateway-local space (divided by gateway scale). */
function worldToGatewayLocal(cfg: GatewayPlacement, wx: number, wz: number): { lx: number; lz: number } {
  const dx = wx - cfg.pos[0];
  const dz = wz - cfg.pos[2];
  const cos = Math.cos(cfg.rotY);
  const sin = Math.sin(cfg.rotY);
  return {
    lx: (dx * cos - dz * sin) / cfg.scale,
    lz: (dx * sin + dz * cos) / cfg.scale,
  };
}

/**
 * Prevent exterior flora from entering walkable doorway thresholds, solid plinth cores,
 * or behind-portal aperture corridors where exterior opaque depth would occlude pocket worlds.
 */
function isBlockedByGateway(wx: number, wz: number, includePlinthCore = true): boolean {
  for (const cfg of GATEWAY_PLACEMENTS) {
    const { lx, lz } = worldToGatewayLocal(cfg, wx, wz);
    if (Math.abs(lx) < cfg.innerHalfW + 0.46 && lz > -3.8 && lz < 0.72) {
      return true;
    }
    if (
      includePlinthCore &&
      ((Math.abs(lx) < cfg.innerHalfW + 0.50 && lz > -0.35 && lz < 0.40) ||
        (Math.abs(lx) < cfg.innerHalfW + 0.52 && lz > -0.10 && lz < 0.58))
    ) {
      return true;
    }
  }
  return false;
}

/** Keep center stone medallion and bridge walkable center clear. */
function isBlockedByWalkway(wx: number, wz: number): boolean {
  const dx = wx - TERRACE_CENTER.x;
  const dz = wz - TERRACE_CENTER.z;
  if (Math.hypot(dx, dz) < 3.60) return true;

  const dist = dx * BRIDGE_DIR_X + dz * BRIDGE_DIR_Z;
  const lat = dx * BRIDGE_RIGHT_X + dz * BRIDGE_RIGHT_Z;
  if (dist > BRIDGE_START_DIST - 0.5 && dist < BRIDGE_START_DIST + BRIDGE_LENGTH + 0.5 && Math.abs(lat) < 1.14) {
    return true;
  }
  return false;
}

function setFloatAttr(geo: THREE.BufferGeometry, name: string, value: number): THREE.BufferGeometry {
  const count = geo.getAttribute('position').count;
  const arr = new Float32Array(count);
  arr.fill(value);
  geo.setAttribute(name, new THREE.BufferAttribute(arr, 1));
  return geo;
}

function tintGeometry(geo: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const count = geo.getAttribute('position').count;
  const col = new THREE.Color(hex);
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    col.toArray(data, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return geo;
}

/**
 * Low-poly smooth crevice-hugging moss pillow (SphereGeometry(r, 10, 4) ~ 60 tris)
 * with gentle organic swell & tucked edge skirt so normals stay sunlit without black facet lines.
 */
function buildMossCushionGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.38, 10, 4, 0, Math.PI * 2, 0, Math.PI * 0.48);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const ex = x * 1.26;
    const ez = z * 0.66;
    const swell = 1.0 + Math.sin(ex * 5.2 + ez * 6.4) * 0.11;
    const edgeDrop = r > 0.30 ? -0.022 * ((r - 0.30) / 0.08) : 0;
    pos.setXYZ(i, ex, y * 0.11 * swell + edgeDrop, ez);
    uv.setXY(
      i,
      THREE.MathUtils.clamp((x / 0.38) * 0.44 + 0.5, 0.04, 0.96),
      THREE.MathUtils.clamp((z / 0.38) * 0.44 + 0.5, 0.04, 0.96)
    );
  }
  geo.computeVertexNormals();
  return geo;
}

/** 3-segment curved tapering meadow grass blade (6 triangles per blade). */
function buildMeadowBladeGeo(bladeH: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(0.042, bladeH, 1, 3);
  geo.translate(0, bladeH * 0.5, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const t = THREE.MathUtils.clamp(y / bladeH, 0, 1);
    const widthScale = Math.pow(Math.max(0, 1.0 - t), 0.72) * (0.80 + 0.34 * Math.sin(t * Math.PI));
    const droop = Math.pow(t, 1.92) * 0.165;
    const liftY = y * (1.0 - t * t * 0.11);
    pos.setXYZ(i, x * Math.max(0.04, widthScale), liftY, droop);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Build a single 2-triangle cupped diamond petal (4 verts, 2 tris) pointing along +Z. */
function makeDiamondPetal(
  length: number,
  halfWidth: number,
  cupMidY: number,
  tipY: number,
  zOffset: number
): THREE.BufferGeometry {
  const midZ = zOffset + length * 0.52;
  const tipZ = zOffset + length;
  const positions = new Float32Array([
    0, 0, zOffset,
    -halfWidth, cupMidY, midZ,
    0, tipY, tipZ,
    0, 0, zOffset,
    0, tipY, tipZ,
    halfWidth, cupMidY, midZ,
  ]);
  const uvs = new Float32Array([
    0.5, 0,
    0, 0.5,
    0.5, 1,
    0.5, 0,
    0.5, 1,
    1, 0.5,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Combined 26-triangle wildflower geometry (14-tri leafy stem + golden pollen + 12-tri 6-petal bloom)
 * with `aIsPetal` vertex mask so 1 single InstancedMesh renders green stems, gold pollen, and multi-hue petals!
 */
function buildMergedWildflowerGeo(): THREE.BufferGeometry {
  const stem = setFloatAttr(
    tintGeometry(new THREE.CylinderGeometry(0.0028, 0.0048, 0.30, 3, 1, true).translate(0, 0.15, 0), '#3B6127'),
    'aIsPetal',
    0.0
  );
  const leafA = setFloatAttr(
    tintGeometry(
      makeDiamondPetal(0.068, 0.014, 0.004, 0.006, 0).rotateX(-0.92).rotateY(0.45).translate(0.002, 0.12, 0.002),
      '#4E7A2E'
    ),
    'aIsPetal',
    0.0
  );
  const leafB = setFloatAttr(
    tintGeometry(
      makeDiamondPetal(0.058, 0.013, 0.004, 0.005, 0).rotateX(-0.96).rotateY(-2.45).translate(-0.002, 0.085, -0.002),
      '#446E2A'
    ),
    'aIsPetal',
    0.0
  );
  const pollen = setFloatAttr(
    tintGeometry(new THREE.TetrahedronGeometry(0.011, 0).scale(1.0, 0.65, 1.0).translate(0, 0.304, 0.005), '#F5BE32'),
    'aIsPetal',
    0.0
  );

  const petals: THREE.BufferGeometry[] = [];
  for (let p = 0; p < 6; p++) {
    const petal = makeDiamondPetal(0.044, 0.0155, 0.006, 0.013, 0.003);
    petal.rotateY((p * Math.PI) / 3);
    petals.push(petal);
  }
  const bloom = setFloatAttr(
    tintGeometry(mergeSculptedParts(petals).rotateX(0.62).translate(0, 0.300, 0.003), '#FFFFFF'),
    'aIsPetal',
    1.0
  );

  return mergeSculptedParts([stem, leafA, leafB, pollen, bloom]);
}

/** 35% daintier sculpted 3-lobed English ivy leaf with gentle central fold (~10 tris). */
function buildIvyLeafGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.036);
  shape.quadraticCurveTo(-0.029, -0.040, -0.050, -0.010);
  shape.quadraticCurveTo(-0.062, 0.012, -0.031, 0.014);
  shape.quadraticCurveTo(-0.016, 0.040, 0, 0.062);
  shape.quadraticCurveTo(0.016, 0.040, 0.031, 0.014);
  shape.quadraticCurveTo(0.062, 0.012, 0.050, -0.010);
  shape.quadraticCurveTo(0.029, -0.040, 0, -0.036);

  const geo = new THREE.ShapeGeometry(shape, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const fold = 0.009 - Math.abs(x) * 0.28 - Math.max(0, y) * 0.14;
    pos.setZ(i, fold);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Ultra-lean 5-petal star jasmine blossom with golden eye (14 triangles total!). */
function buildJasmineBlossomGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let p = 0; p < 5; p++) {
    const petal = tintGeometry(makeDiamondPetal(0.024, 0.0068, 0.0025, 0.006, 0.002), '#FFFDF4');
    petal.rotateY((p * Math.PI * 2) / 5);
    parts.push(petal);
  }
  const eye = tintGeometry(new THREE.TetrahedronGeometry(0.0055, 0).translate(0, 0.003, 0), '#F5CD4E');
  parts.push(eye);
  return mergeSculptedParts(parts).rotateX(Math.PI * 0.42);
}

/** Combined pergola leaf spray + optional twin 5-petal blossom cluster (folded into 1 InstancedMesh). */
function buildPergolaSprayWithBlossomGeo(): THREE.BufferGeometry {
  const p1 = new THREE.PlaneGeometry(0.54, 0.52, 2, 2);
  const p2 = new THREE.PlaneGeometry(0.50, 0.48, 2, 2);
  for (const p of [p1, p2]) {
    const pos = p.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      pos.setZ(i, -0.05 * (x * x + y * y));
    }
    p.computeVertexNormals();
  }
  p2.rotateY(0.68).rotateX(0.18).translate(0.025, -0.025, 0.02);
  const spray = setFloatAttr(mergeSculptedParts([p1, p2]), 'aIsBlossom', 0.0);

  // Twin nested 5-petal blossom clusters attached to front face of the spray (collapsed via shader when aHasBlossom == 0)
  const petalParts: THREE.BufferGeometry[] = [];
  for (const [bx, by, bz, bSc, tiltY] of [
    [0.05, -0.05, 0.055, 1.0, 0.0],
    [-0.07, 0.04, 0.050, 0.85, 0.5],
  ] as const) {
    const singlePetals: THREE.BufferGeometry[] = [];
    for (let p = 0; p < 5; p++) {
      const petal = makeDiamondPetal(0.036 * bSc, 0.011 * bSc, 0.0035, 0.009, 0.002);
      petal.rotateY((p * Math.PI * 2) / 5 + tiltY);
      singlePetals.push(petal);
    }
    petalParts.push(mergeSculptedParts(singlePetals).rotateX(Math.PI * 0.42).translate(bx, by, bz));
  }
  const blossom = setFloatAttr(mergeSculptedParts(petalParts), 'aIsBlossom', 1.0);

  return mergeSculptedParts([spray, blossom]);
}

function buildBorderBeds(rng: () => number): BorderBed[] {
  const beds: BorderBed[] = [];

  // 1) Continuous bridge left & right inner-curb meadow & foreground framing beds
  const bridgeStepCount = 22;
  for (let i = 0; i < bridgeStepCount; i++) {
    const t = i / (bridgeStepCount - 1);
    const dist = BRIDGE_START_DIST + 0.16 + t * (BRIDGE_LENGTH - 0.48);
    const isNearFg = dist > BRIDGE_START_DIST + 4.2;

    for (const side of [-1, 1] as const) {
      const lat = side * (BRIDGE_WIDTH * 0.5 - 0.56 + (rng() - 0.5) * 0.06);
      const p = bridgeToWorld(dist, lat, 0.056);
      const species: FlowerSpecies =
        side < 0
          ? i % 3 === 0
            ? 'lavender'
            : i % 2 === 0
            ? 'daisy'
            : 'buttercup'
          : i % 3 === 0
          ? 'peach'
          : i % 2 === 0
          ? 'buttercup'
          : 'ochre';

      beds.push({
        x: p.x,
        y: p.y,
        z: p.z,
        bladeCount: isNearFg ? 48 + Math.floor(rng() * 12) : 30 + Math.floor(rng() * 10),
        mossScale: isNearFg ? 0.62 + rng() * 0.14 : 0.50 + rng() * 0.12,
        mossYaw: BRIDGE_ANGLE + (rng() - 0.5) * 0.24,
        heightBoost: isNearFg ? 1.28 : 0.98,
        spread: isNearFg ? 0.34 : 0.27,
        dominantSpecies: species,
        flowerWeight: isNearFg ? 1.35 : 0.95,
        placeMoss: i % 3 === (side > 0 ? 0 : 1),
      });
    }
  }

  // Extra lush foreground bridge framing plumes (bottom-left & bottom-right foreground framing!)
  const fgExtras: Array<[number, number, number, number, number, FlowerSpecies]> = [
    [BRIDGE_START_DIST + 4.8, -BRIDGE_WIDTH * 0.34, 48, 0.66, 1.34, 'daisy'],
    [BRIDGE_START_DIST + 6.4, -BRIDGE_WIDTH * 0.35, 56, 0.70, 1.40, 'buttercup'],
    [BRIDGE_START_DIST + 8.0, -BRIDGE_WIDTH * 0.33, 64, 0.74, 1.44, 'lavender'],
    [BRIDGE_START_DIST + 4.2, BRIDGE_WIDTH * 0.33, 46, 0.64, 1.28, 'buttercup'],
    [BRIDGE_START_DIST + 5.9, BRIDGE_WIDTH * 0.34, 54, 0.68, 1.36, 'daisy'],
    [BRIDGE_START_DIST + 7.6, BRIDGE_WIDTH * 0.33, 58, 0.70, 1.38, 'ochre'],
  ];
  for (const [d, lat, cnt, mSc, hB, sp] of fgExtras) {
    const p = bridgeToWorld(d, lat, 0.058);
    beds.push({
      x: p.x,
      y: p.y,
      z: p.z,
      bladeCount: cnt,
      mossScale: mSc,
      mossYaw: BRIDGE_ANGLE + (rng() - 0.5) * 0.22,
      heightBoost: hB,
      spread: 0.33,
      dominantSpecies: sp,
      flowerWeight: 1.45,
      placeMoss: true,
    });
  }

  // Bridge-to-terrace stone step shoulder beds
  for (const side of [-1, 1] as const) {
    const shoulder = bridgeToWorld(BRIDGE_START_DIST - 0.14, side * (BRIDGE_WIDTH * 0.5 + 0.14), 0.066);
    beds.push({
      x: shoulder.x,
      y: shoulder.y,
      z: shoulder.z,
      bladeCount: 66,
      mossScale: 0.70,
      mossYaw: BRIDGE_ANGLE + side * 0.35,
      heightBoost: 1.12,
      spread: 0.42,
      dominantSpecies: side < 0 ? 'lavender' : 'buttercup',
      flowerWeight: 1.30,
      placeMoss: true,
    });
  }

  // 2) Continuous lush terrace outer stone coping rim ribbon (52 tightly overlapping beds — zero bald gaps!)
  const rimCount = 52;
  for (let i = 0; i < rimCount; i++) {
    const a = (i / rimCount) * Math.PI * 2 + (rng() - 0.5) * 0.02;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    if (dx * BRIDGE_DIR_X + dz * BRIDGE_DIR_Z > 0.922) continue;

    const r = TERRACE_RADIUS - 0.72 + (rng() - 0.5) * 0.22;
    const wx = TERRACE_CENTER.x + dx * r;
    const wz = TERRACE_CENTER.z + dz * r;
    if (isBlockedByGateway(wx, wz, true)) continue;

    const isRightSide = wx > 0.8 && wz > -2.5;
    const isLeftBorder = wx < -1.2 && wz > -4.6;
    const speciesPool: FlowerSpecies[] = isRightSide
      ? ['buttercup', 'daisy', 'ochre', 'peach']
      : isLeftBorder
      ? ['lavender', 'daisy', 'buttercup', 'cornflower']
      : ['daisy', 'buttercup', 'lavender'];

    beds.push({
      x: wx,
      y: 0.066,
      z: wz,
      bladeCount: isRightSide || isLeftBorder ? 48 + Math.floor(rng() * 14) : 34 + Math.floor(rng() * 10),
      mossScale: 0.58 + rng() * 0.14,
      mossYaw: a + Math.PI * 0.5 + (rng() - 0.5) * 0.25,
      heightBoost: isRightSide || isLeftBorder ? 1.12 : 0.96,
      spread: 0.46,
      dominantSpecies: speciesPool[i % speciesPool.length],
      flowerWeight: isRightSide || isLeftBorder ? 1.45 : 1.05,
      placeMoss: i % 2 === 0,
    });
  }

  // 3) All 3 Gateway pedestal flank & inter-gateway shoulder beds (bridging gateways to terrace rim smoothly)
  for (const cfg of GATEWAY_PLACEMENTS) {
    const rightX = Math.cos(cfg.rotY);
    const rightZ = -Math.sin(cfg.rotY);
    const frontX = Math.sin(cfg.rotY);
    const frontZ = Math.cos(cfg.rotY);

    for (const side of [-1, 1] as const) {
      const lat = side * (cfg.innerHalfW + 0.58) * cfg.scale;
      const fwd = (0.30 + (side > 0 ? 0.05 : 0.02)) * cfg.scale;
      const gx = cfg.pos[0] + rightX * lat + frontX * fwd;
      const gz = cfg.pos[2] + rightZ * lat + frontZ * fwd;
      if (isBlockedByGateway(gx, gz, true)) continue;

      const sp: FlowerSpecies =
        cfg.index === 0 ? 'cornflower' : cfg.index === 1 ? 'lavender' : side < 0 ? 'buttercup' : 'peach';
      beds.push({
        x: gx,
        y: 0.058,
        z: gz,
        bladeCount: cfg.index === 2 ? 68 : 54,
        mossScale: cfg.index === 2 ? 0.68 : 0.58,
        mossYaw: cfg.rotY + Math.PI * 0.5 + side * 0.25,
        heightBoost: cfg.index === 2 ? 1.16 : 1.00,
        spread: 0.36 * cfg.scale,
        dominantSpecies: sp,
        flowerWeight: 1.40,
        placeMoss: true,
      });

      const lat2 = side * (cfg.innerHalfW + 0.72) * cfg.scale;
      const fwd2 = -0.14 * cfg.scale;
      const gx2 = cfg.pos[0] + rightX * lat2 + frontX * fwd2;
      const gz2 = cfg.pos[2] + rightZ * lat2 + frontZ * fwd2;
      if (
        !isBlockedByGateway(gx2, gz2, true) &&
        Math.hypot(gx2 - TERRACE_CENTER.x, gz2 - TERRACE_CENTER.z) < TERRACE_RADIUS - 0.25
      ) {
        beds.push({
          x: gx2,
          y: 0.062,
          z: gz2,
          bladeCount: 38,
          mossScale: 0.54,
          mossYaw: cfg.rotY,
          heightBoost: 0.96,
          spread: 0.32,
          dominantSpecies: 'daisy',
          flowerWeight: 0.85,
          placeMoss: false,
        });
      }
    }
  }

  return beds;
}

function createMossInstancedMesh(
  beds: BorderBed[],
  bank: PainterlyTextureBank,
  rng: () => number,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): THREE.InstancedMesh {
  const mossGeo = buildMossCushionGeo();
  const mossMat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.mossPatchAlbedo,
    normalMap: bank.impastoNormal,
    normalScale: 0.38,
    alphaTest: 0.18,
    roughness: 0.92,
    albedoLift: 0.45,
    shadowLift: 0.46,
    sunRim: 0.22,
    highlightGlow: 0.14,
    brushStrength: 0.90,
    microDetail: 0.65,
  });
  geos.push(mossGeo);
  mats.push(mossMat);

  const mossBeds = beds.filter((b) => b.placeMoss).slice(0, 72);
  const mossInst = new THREE.InstancedMesh(mossGeo, mossMat, mossBeds.length);
  mossInst.name = 'VelvetMossCushions';
  mossInst.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;
  mossInst.castShadow = false;
  mossInst.receiveShadow = true;

  // Sunlit olive-emerald tints (#8AB24E .. #B4D268) without triple dark multiplication
  const tints = ['#8AB24E', '#9BC258', '#B4D268', '#94BC53', '#A6CA5F'].map((h) => new THREE.Color(h));
  const dummy = new THREE.Object3D();

  mossBeds.forEach((b, i) => {
    dummy.position.set(b.x, b.y + (i % 3) * 0.001, b.z);
    dummy.rotation.set((rng() - 0.5) * 0.04, b.mossYaw, (rng() - 0.5) * 0.04);
    dummy.scale.set(
      b.mossScale * (0.94 + rng() * 0.26),
      0.88 + rng() * 0.36,
      b.mossScale * (0.76 + rng() * 0.24)
    );
    dummy.updateMatrix();
    mossInst.setMatrixAt(i, dummy.matrix);
    mossInst.setColorAt(i, tints[Math.floor(rng() * tints.length)]);
  });

  mossInst.instanceMatrix.needsUpdate = true;
  if (mossInst.instanceColor) mossInst.instanceColor.needsUpdate = true;
  mossInst.computeBoundingSphere();
  return mossInst;
}

function createMeadowGrassInstancedMesh(
  beds: BorderBed[],
  rng: () => number,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): THREE.InstancedMesh {
  const bladeH = 0.30;
  const bladeGeo = buildMeadowBladeGeo(bladeH);
  geos.push(bladeGeo);

  const grassMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uSunDir: WORLD_ATMO_UNIFORMS.uSunDir,
      uSunColor: WORLD_ATMO_UNIFORMS.uSunColor,
      uShadowTint: WORLD_ATMO_UNIFORMS.uShadowTint,
      uTravelerPos: WORLD_ATMO_UNIFORMS.uTravelerPos,
    },
    vertexShader: `
      attribute float aPhase;
      attribute float aShade;
      attribute vec3 aTipColor;
      uniform float uTime;
      uniform vec3 uTravelerPos;
      varying float vTip;
      varying float vShade;
      varying vec3 vTipColor;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vTip = clamp(uv.y, 0.0, 1.0);
        vShade = aShade;
        vTipColor = aTipColor;

        vec4 baseWorld = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 p = position;
        float gust = sin(uTime * 1.95 + baseWorld.x * 0.62 + baseWorld.z * 0.48 + aPhase * 0.45);
        float flutter = cos(uTime * 3.85 + aPhase * 1.75) * 0.024;
        float bend = (gust * 0.078 + flutter) * vTip * vTip;
        p.x += bend;
        p.z += bend * 0.46;

        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);

        // Interactive footstep parting around Traveler position
        vec2 away = wp.xz - uTravelerPos.xz;
        float dist = length(away);
        float push = (1.0 - smoothstep(0.10, 1.02, dist)) * vTip * vTip;
        if (dist > 0.001) {
          wp.xz += (away / dist) * push * 0.34;
          wp.y -= push * 0.11;
        }

        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      varying float vTip;
      varying float vShade;
      varying vec3 vTipColor;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec3 rootSrgb = vec3(0.094, 0.176, 0.106);
        vec3 midOliveSrgb = vec3(0.275, 0.427, 0.157);
        vec3 midSrgb = mix(midOliveSrgb, vTipColor, 0.24);

        vec3 colSrgb = mix(rootSrgb, midSrgb, smoothstep(0.0, 0.46, vTip));
        colSrgb = mix(colSrgb, vTipColor, smoothstep(0.42, 0.96, vTip));

        float patchVar = sin(vWorldPos.x * 4.4 + vWorldPos.z * 3.6) * 0.06;
        colSrgb *= (0.84 + vShade * 0.28 + patchVar);

        vec3 linCol = pow(max(colSrgb, vec3(0.0)), vec3(2.2));

        linCol = mix(linCol, linCol * vec3(0.68, 0.82, 1.12) + uShadowTint * 0.055, (1.0 - vTip) * 0.48);
        float sunFace = abs(dot(normalize(vWorldNormal), normalize(uSunDir))) * 0.6 + 0.4;
        linCol += uSunColor * pow(vTip, 2.2) * (0.07 + 0.10 * vShade) * sunFace;

        gl_FragColor = vec4(clamp(linCol, 0.0, 2.2), 1.0);
      }
    `,
  });
  mats.push(grassMat);

  const tipPalette = [
    '#C8CA4C',
    '#E0D25E',
    '#8CA43B',
    '#A8BA44',
    '#D4CE54',
    '#789636',
    '#B5C248',
  ].map((hex) => new THREE.Color(hex).convertLinearToSRGB());

  const matrices: THREE.Matrix4[] = [];
  const phasesList: number[] = [];
  const shadesList: number[] = [];
  const tipsList: number[] = [];
  const dummy = new THREE.Object3D();

  for (const b of beds) {
    let placed = 0;
    let attempts = 0;
    const maxAttempts = b.bladeCount * 4;
    while (placed < b.bladeCount && attempts < maxAttempts) {
      attempts++;
      const roll = rng();
      const isShort = roll < 0.44;
      const isTallWisp = roll > 0.84;

      const angle = ((placed + attempts * 0.37) / b.bladeCount) * Math.PI * 2 + (rng() - 0.5) * 0.75;
      const radialFrac = Math.pow(rng(), isShort ? 0.58 : 0.82);
      const radius = radialFrac * b.spread;
      const wx = b.x + Math.cos(angle) * radius;
      const wz = b.z + Math.sin(angle) * radius;

      if (isBlockedByGateway(wx, wz, true) || isBlockedByWalkway(wx, wz)) continue;
      placed++;

      dummy.position.set(wx, b.y - 0.004, wz);
      const tilt = (isShort ? 0.32 : isTallWisp ? 0.14 : 0.24) + radialFrac * 0.44 + (rng() - 0.5) * 0.18;
      dummy.rotation.set(0, Math.atan2(Math.cos(angle), Math.sin(angle)) + (rng() - 0.5) * 0.4, 0);
      dummy.rotateX(tilt);

      const widthSc = (isTallWisp ? 0.78 : 0.86) + rng() * 0.40;
      const heightSc =
        b.heightBoost *
        (isShort ? 0.36 + rng() * 0.24 : isTallWisp ? 1.12 + rng() * 0.44 : 0.64 + rng() * 0.40);
      dummy.scale.set(widthSc, heightSc, 0.85 + rng() * 0.38);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());

      phasesList.push(rng() * Math.PI * 2 + wx * 0.32);
      shadesList.push(isShort ? 0.32 + rng() * 0.34 : isTallWisp ? 0.72 + rng() * 0.36 : 0.48 + rng() * 0.48);

      const c = tipPalette[Math.floor(rng() * tipPalette.length)];
      tipsList.push(c.r, c.g, c.b);
    }
  }

  const count = matrices.length;
  const grassInst = new THREE.InstancedMesh(bladeGeo, grassMat, count);
  grassInst.name = 'InteractiveMeadowGrass';
  grassInst.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;
  grassInst.castShadow = false;
  grassInst.receiveShadow = true;

  for (let i = 0; i < count; i++) {
    grassInst.setMatrixAt(i, matrices[i]);
  }
  grassInst.instanceMatrix.needsUpdate = true;
  grassInst.geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(new Float32Array(phasesList), 1));
  grassInst.geometry.setAttribute('aShade', new THREE.InstancedBufferAttribute(new Float32Array(shadesList), 1));
  grassInst.geometry.setAttribute('aTipColor', new THREE.InstancedBufferAttribute(new Float32Array(tipsList), 3));
  grassInst.computeBoundingSphere();
  return grassInst;
}

/** Single merged vertex-colored InstancedMesh for stems, leaves, pollen, and multi-species petals (-1 DC). */
function createWildflowerBorders(
  beds: BorderBed[],
  rng: () => number,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): THREE.InstancedMesh {
  const flowerGeo = buildMergedWildflowerGeo();
  geos.push(flowerGeo);

  const flowerMat = createPainterlyMaterial({
    color: '#FFFFFF',
    roughness: 0.78,
    shadowLift: 0.56,
    sunRim: 0.20,
    highlightGlow: 0.20,
    side: THREE.DoubleSide,
  });
  flowerMat.vertexColors = true;

  const baseCompile = flowerMat.onBeforeCompile;
  flowerMat.customProgramCacheKey = () => 'meadow-painterly-wildflower-v1';
  flowerMat.onBeforeCompile = (shader, renderer) => {
    baseCompile(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aIsPetal;
         attribute vec3 aBloomColor;
         varying float vWfPetal;
         varying vec3 vWfBloomCol;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vWfPetal = aIsPetal;
         vWfBloomCol = aBloomColor;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vWfPetal;
         varying vec3 vWfBloomCol;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         diffuseColor.rgb = mix(diffuseColor.rgb, vWfBloomCol, vWfPetal);`
      );
  };
  mats.push(flowerMat);

  const floralBeds = beds.filter((b) => b.flowerWeight > 0.20);
  const totalWeight = floralBeds.reduce((acc, b) => acc + b.flowerWeight, 0);
  const targetClusters = 910;

  const matrices: THREE.Matrix4[] = [];
  const bloomColors: number[] = [];

  const dummy = new THREE.Object3D();
  const spikeDummy = new THREE.Object3D();
  const allSpecies: FlowerSpecies[] = ['buttercup', 'daisy', 'lavender', 'ochre', 'cornflower', 'peach'];

  for (let bIdx = 0; bIdx < floralBeds.length; bIdx++) {
    const bed = floralBeds[bIdx];
    const bedCount = Math.max(4, Math.round((bed.flowerWeight / totalWeight) * targetClusters));

    let placed = 0;
    let attempts = 0;
    const maxAttempts = bedCount * 5;
    while (placed < bedCount && attempts < maxAttempts) {
      attempts++;
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * bed.spread * 0.85;
      const wx = bed.x + Math.cos(a) * r;
      const wz = bed.z + Math.sin(a) * r;

      if (isBlockedByGateway(wx, wz, true) || isBlockedByWalkway(wx, wz)) continue;
      const k = placed++;

      const species = rng() < 0.76 ? bed.dominantSpecies : allSpecies[Math.floor(rng() * allSpecies.length)];
      const hexChoices = SPECIES_COLORS[species];
      const hex = hexChoices[Math.floor(rng() * hexChoices.length)];
      const color = new THREE.Color(hex);

      const isLavenderSpike = species === 'lavender';
      const baseScale = (isLavenderSpike ? 0.72 : 0.65) + rng() * 0.40;
      const heightMul = (isLavenderSpike ? 1.26 : 0.90) + rng() * 0.40;

      dummy.position.set(wx, bed.y + 0.008, wz);
      dummy.rotation.set((rng() - 0.5) * 0.28, a, (rng() - 0.5) * 0.32);
      dummy.scale.set(baseScale, baseScale * heightMul, baseScale);
      dummy.updateMatrix();

      matrices.push(dummy.matrix.clone());
      bloomColors.push(color.r, color.g, color.b);

      // Cluster companion spikelet tightly next to lavender blooms for natural cottage spires
      if (isLavenderSpike && rng() < 0.55) {
        const cx = wx + (rng() - 0.5) * 0.036;
        const cz = wz + (rng() - 0.5) * 0.036;
        spikeDummy.position.set(cx, bed.y + 0.008, cz);
        spikeDummy.rotation.set(dummy.rotation.x * 0.8, a + 1.2, dummy.rotation.z * 0.8);
        spikeDummy.scale.set(baseScale * 0.84, baseScale * heightMul * 1.18, baseScale * 0.84);
        spikeDummy.updateMatrix();
        matrices.push(spikeDummy.matrix.clone());
        const c2 = new THREE.Color(SPECIES_COLORS.lavender[(k + 1) % SPECIES_COLORS.lavender.length]);
        bloomColors.push(c2.r, c2.g, c2.b);
      }
    }
  }

  const inst = new THREE.InstancedMesh(flowerGeo, flowerMat, matrices.length);
  inst.name = 'WildflowerBorders';
  inst.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;
  inst.castShadow = false;
  inst.receiveShadow = true;
  matrices.forEach((m, i) => inst.setMatrixAt(i, m));
  inst.instanceMatrix.needsUpdate = true;
  inst.geometry.setAttribute('aBloomColor', new THREE.InstancedBufferAttribute(new Float32Array(bloomColors), 3));
  inst.computeBoundingSphere();
  return inst;
}

interface VineAnchor {
  pos: THREE.Vector3;
  nrm: THREE.Vector3;
  dir: THREE.Vector3;
  isLongTop: boolean;
}

function createExteriorClimbingAndCorniceIvy(
  bank: PainterlyTextureBank,
  rng: () => number,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): {
  stemsMesh: THREE.Mesh;
  leavesInst: THREE.InstancedMesh;
  jasmineInst: THREE.InstancedMesh;
  vineAnchors: VineAnchor[];
} {
  const stemMat = createPainterlyMaterial({
    color: '#3B4E28',
    map: bank.woodBarkAlbedo,
    roughness: 0.90,
    shadowLift: 0.70,
    sunRim: 0.14,
  });

  const leafMat = createPainterlyMaterial({
    color: '#FFFFFF',
    roughness: 0.78,
    shadowLift: 0.60,
    sunRim: 0.12,
    highlightGlow: 0.16,
    side: THREE.DoubleSide,
  });

  const jasmineMat = createPainterlyMaterial({
    roughness: 0.68,
    shadowLift: 0.45,
    sunRim: 0.18,
    highlightGlow: 0.22,
    side: THREE.DoubleSide,
  });
  jasmineMat.vertexColors = true;

  mats.push(stemMat, leafMat, jasmineMat);

  const leafGeo = buildIvyLeafGeo();
  const jasmineGeo = buildJasmineBlossomGeo();
  geos.push(leafGeo, jasmineGeo);

  const stemParts: THREE.BufferGeometry[] = [];
  const leafMatrices: THREE.Matrix4[] = [];
  const leafColors: THREE.Color[] = [];
  const jasmineMatrices: THREE.Matrix4[] = [];

  const ivyPalette = ['#285422', '#3F6F2B', '#6A9236', '#336026', '#568232'].map((h) => new THREE.Color(h));
  const gwRoot = new THREE.Object3D();
  const localPose = new THREE.Object3D();
  const vineAnchors: VineAnchor[] = [];
  const tmpWPos = new THREE.Vector3();
  const tmpWNrm = new THREE.Vector3();
  const tmpWDir = new THREE.Vector3();
  const gwNormMat = new THREE.Matrix3();

  const pushLeaf = (mat: THREE.Matrix4, colorIdx: number) => {
    leafMatrices.push(mat);
    leafColors.push(ivyPalette[Math.max(0, Math.min(ivyPalette.length - 1, colorIdx))]);
  };

  // 1) Organic varied-size cascading ivy garlands synced strictly to equal-height GATEWAY_PLACEMENTS
  for (const cfg of GATEWAY_PLACEMENTS) {
    gwRoot.position.set(...cfg.pos);
    gwRoot.rotation.set(0, cfg.rotY, 0);
    gwRoot.scale.setScalar(cfg.scale);
    gwRoot.updateMatrix();
    gwNormMat.getNormalMatrix(gwRoot.matrix);

    const isHero = cfg.index === 2;
    const pilasterX = cfg.innerHalfW + (isHero ? 0.50 : 0.37);
    const pierZ = isHero ? 0.25 : 0.28;
    // Left portal climbs tall on left pier (-1), Center & Right portals climb tall on right pier (+1)
    const longSide = cfg.index === 0 ? -1 : 1;

    for (const side of [-1, 1] as const) {
      const isLong = side === longSide;
      const steps = isLong ? 28 : 16;
      const maxH = isLong ? cfg.jambH + 0.44 : cfg.jambH * 0.56;
      const vinePts: THREE.Vector3[] = [];

      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const y = 0.04 + t * maxH;
        const wiggle = Math.sin(t * 11.0 + cfg.index * 2.1 + side) * 0.024;
        const plinthStepZ = y < 0.48 ? (1.0 - THREE.MathUtils.smoothstep(y, 0.28, 0.50)) * 0.09 : 0;
        const corbelT = isLong ? Math.pow(Math.max(0, t - 0.72) / 0.28, 1.35) : 0;
        const wrapOut = corbelT * (isHero ? 0.16 : 0.22);
        const corbelBackZ = corbelT * -0.04;
        const x = side * (pilasterX + wrapOut) + wiggle;
        const z = pierZ + plinthStepZ + corbelBackZ + Math.cos(t * 9.0 + cfg.index) * 0.012;
        vinePts.push(new THREE.Vector3(x, y, z));

        if (i % 2 === 0) {
          tmpWPos.set(x, y, z + 0.02).applyMatrix4(gwRoot.matrix);
          tmpWNrm.set(side * 0.38, corbelT * 0.35, 0.90).applyMatrix3(gwNormMat).normalize();
          tmpWDir.set(side * (0.25 + corbelT * 0.55), 0.92 - corbelT * 0.35, 0.05).applyMatrix3(gwNormMat).normalize();
          vineAnchors.push({
            pos: tmpWPos.clone(),
            nrm: tmpWNrm.clone(),
            dir: tmpWDir.clone(),
            isLongTop: isLong && t > 0.65,
          });
        }

        // Bursting organic clusters (varied sizes 0.65..1.42) instead of even polka-dots
        const nodeWave = Math.sin(t * 16.0 + cfg.index * 1.7 + side);
        const burstCount = nodeWave > 0.25 ? 3 : nodeWave > -0.35 ? 1 : 0;
        for (let j = 0; j < burstCount; j++) {
          const spreadDir = j % 2 === 0 ? 1 : -1;
          localPose.position.set(
            x + spreadDir * (0.016 + rng() * 0.028),
            y + (rng() - 0.5) * 0.036,
            z + 0.012 + rng() * 0.015
          );
          localPose.rotation.set(
            -0.30 + (rng() - 0.5) * 0.44,
            side * (0.28 + (rng() - 0.5) * 0.42),
            spreadDir * (0.38 + rng() * 0.68)
          );
          const sc = (isLong && t > 0.65 ? 0.85 : 0.68) + rng() * 0.62;
          localPose.scale.setScalar(sc);
          localPose.updateMatrix();
          pushLeaf(localPose.matrix.clone().premultiply(gwRoot.matrix), t > 0.55 ? 1 + Math.floor(rng() * 4) : Math.floor(rng() * 4));
        }

        // Cascading hanging side garlands off mid-collar and corbel corner
        if (isLong && (i === steps || i === Math.floor(steps * 0.54))) {
          const dropLen = i === steps ? 5 : 4;
          for (let d = 1; d <= dropLen; d++) {
            localPose.position.set(
              x + side * 0.016 * Math.sin(d * 0.9),
              y - d * 0.058,
              z + 0.015 + d * 0.002
            );
            localPose.rotation.set(-0.18, side * 0.22, side * (0.35 + d * 0.14));
            localPose.scale.setScalar(1.12 - d * 0.13);
            localPose.updateMatrix();
            pushLeaf(localPose.matrix.clone().premultiply(gwRoot.matrix), d <= 2 ? 2 : 4);
          }
        }

        // Tight focal white jasmine bouquets at 3 natural nodes per vine (never uniform dots)
        const isBouquetNode =
          i === Math.floor(steps * 0.18) ||
          (isLong && (i === Math.floor(steps * 0.54) || i === Math.floor(steps * 0.88)));
        if (isBouquetNode) {
          const count = isLong && i > steps * 0.8 ? 5 : 4;
          for (let c = 0; c < count; c++) {
            localPose.position.set(
              x + (rng() - 0.5) * 0.055,
              y + (rng() - 0.5) * 0.048,
              z + 0.028 + rng() * 0.014
            );
            localPose.rotation.set(
              -0.25 + (rng() - 0.5) * 0.35,
              side * 0.25 + (rng() - 0.5) * 0.45,
              rng() * Math.PI * 2
            );
            localPose.scale.setScalar(0.78 + rng() * 0.32);
            localPose.updateMatrix();
            jasmineMatrices.push(localPose.matrix.clone().premultiply(gwRoot.matrix));
          }
        }
      }

      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(vinePts), 22, 0.012, 4, false);
      tube.applyMatrix4(gwRoot.matrix);
      stemParts.push(tube);
    }
  }

  // 2) Prominent cascading trailing ivy spilling clearly over outer terrace cornice (r = 7.44 overhang) & bridge curb edges!
  const corniceGarlands = 30;
  const cornicePose = new THREE.Object3D();
  for (let i = 0; i < corniceGarlands; i++) {
    const a = (i / corniceGarlands) * Math.PI * 2 + (rng() - 0.5) * 0.05;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    // Skip bridge opening
    if (dx * BRIDGE_DIR_X + dz * BRIDGE_DIR_Z > 0.90) continue;

    const rimCheckR = TERRACE_RADIUS + 0.16;
    const wx = TERRACE_CENTER.x + dx * rimCheckR;
    const wz = TERRACE_CENTER.z + dz * rimCheckR;
    if (isBlockedByGateway(wx, wz, true)) continue;

    // Emphasize front-right blind arcade rim & left rim visible in ref0
    const isHeroSide = dz > -0.25 || dx > 0.25;
    const leavesInCascade = isHeroSide ? 6 + (i % 3) : 4 + (i % 2);
    for (let d = 0; d < leavesInCascade; d++) {
      const drop = d * 0.088;
      // Start atop coping lip (r = 7.26) -> curl cleanly over the 7.44 coping edge -> hang down r = 7.48..7.56
      const outR = d === 0 ? 7.28 : d === 1 ? 7.45 : 7.48 + Math.sin(d * 1.3 + i) * 0.032;
      const yPos = d === 0 ? 0.115 : d === 1 ? 0.075 : 0.03 - (d - 2) * 0.095;
      cornicePose.position.set(
        TERRACE_CENTER.x + dx * outR + dz * (rng() - 0.5) * 0.12,
        yPos - drop * 0.12,
        TERRACE_CENTER.z + dz * outR - dx * (rng() - 0.5) * 0.12
      );
      cornicePose.rotation.set(
        d === 0 ? -1.15 : -0.34 + (rng() - 0.5) * 0.28,
        a + (rng() - 0.5) * 0.45,
        (rng() - 0.5) * 0.58
      );
      cornicePose.scale.setScalar((1.65 - d * 0.12) * (0.9 + rng() * 0.30));
      cornicePose.updateMatrix();
      pushLeaf(cornicePose.matrix.clone(), d < 2 ? 2 : d % 3 === 0 ? 4 : 1);

      // Add a lush paired side leaf on top & mid drape so cascades read richly at 2K
      if (d === 1 || d === 3) {
        cornicePose.position.x += dz * (d === 1 ? 0.075 : -0.07);
        cornicePose.position.z -= dx * (d === 1 ? 0.075 : -0.07);
        cornicePose.rotation.z += 0.42;
        cornicePose.scale.multiplyScalar(0.88);
        cornicePose.updateMatrix();
        pushLeaf(cornicePose.matrix.clone(), 0);
      }
    }
  }

  // 3) Trailing ivy cascades spilling over both left & right outer bridge stone curb faces (|lat| ~ 1.88, 0 extra DCs)
  for (let b = 0; b < 14; b++) {
    const dist = BRIDGE_START_DIST + 0.8 + (b / 13) * (BRIDGE_LENGTH - 1.5);
    const side = b % 2 === 0 ? -1 : 1;
    const cascadeCount = b > 6 ? 5 : 4;
    for (let d = 0; d < cascadeCount; d++) {
      const lat = side * (d === 0 ? 1.72 : 1.88 + Math.sin(d * 1.4 + b) * 0.025);
      const yPos = d === 0 ? 0.25 : 0.18 - (d - 1) * 0.095;
      const wp = bridgeToWorld(dist + (rng() - 0.5) * 0.14, lat, yPos);
      cornicePose.position.copy(wp);
      cornicePose.rotation.set(
        d === 0 ? -1.10 : -0.30 + (rng() - 0.5) * 0.25,
        BRIDGE_ANGLE + side * Math.PI * 0.5 + (rng() - 0.5) * 0.4,
        (rng() - 0.5) * 0.5
      );
      cornicePose.scale.setScalar((1.48 - d * 0.13) * (0.9 + rng() * 0.28));
      cornicePose.updateMatrix();
      pushLeaf(cornicePose.matrix.clone(), d < 2 ? 2 : 1);
    }
  }

  const mergedStemsGeo = mergeSculptedParts(stemParts);
  geos.push(mergedStemsGeo);
  const stemsMesh = new THREE.Mesh(mergedStemsGeo, stemMat);
  stemsMesh.name = 'GatewayIvyStems';
  stemsMesh.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;
  stemsMesh.castShadow = false; // -1 shadow DC
  stemsMesh.receiveShadow = true;

  const leavesInst = new THREE.InstancedMesh(leafGeo, leafMat, leafMatrices.length);
  leavesInst.name = 'GatewayIvyLeaves';
  leavesInst.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;
  leavesInst.castShadow = false;
  leavesInst.receiveShadow = true;
  leafMatrices.forEach((m, i) => {
    leavesInst.setMatrixAt(i, m);
    leavesInst.setColorAt(i, leafColors[i]);
  });
  leavesInst.instanceMatrix.needsUpdate = true;
  if (leavesInst.instanceColor) leavesInst.instanceColor.needsUpdate = true;
  leavesInst.computeBoundingSphere();

  const jasmineInst = new THREE.InstancedMesh(jasmineGeo, jasmineMat, jasmineMatrices.length);
  jasmineInst.name = 'GatewayJasmineClusters';
  jasmineInst.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;
  jasmineInst.castShadow = false;
  jasmineInst.receiveShadow = true;
  jasmineMatrices.forEach((m, i) => jasmineInst.setMatrixAt(i, m));
  jasmineInst.instanceMatrix.needsUpdate = true;
  jasmineInst.computeBoundingSphere();

  return { stemsMesh, leavesInst, jasmineInst, vineAnchors };
}

/**
 * Synced strictly to equal-height right_map1 (innerHalfW: 1.06, jambH: 2.38, archRadius: 1.06),
 * PergolaArcadeWorld.ts crossbeams (y = 2.98), rafters (y = 3.08) at z = -1.25, -2.85, -4.45,
 * and left dry-stone garden wall (x ~ -0.53..-0.74, y = 0.45..1.25, z = -0.6..-4.25).
 * Folded into 1 single InstancedMesh draw call combining backlit leaf sprays + blossoms (castShadow = false)!
 */
function createPergolaInteriorVines(
  rightStencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank,
  rng: () => number,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): {
  group: THREE.Group;
  foliageInst: THREE.InstancedMesh;
  hangingRecords: HangingVineRecord[];
} {
  const pergolaGroup = new THREE.Group();
  pergolaGroup.name = 'PergolaInteriorVines';

  const sprayGeo = buildPergolaSprayWithBlossomGeo();
  geos.push(sprayGeo);

  const foliageMat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.leafDabAlpha,
    side: THREE.DoubleSide,
    alphaTest: 0.25,
    stencilRef: rightStencilRef,
    fogScale: 0,
    roughness: 0.74,
    albedoLift: 0.14,
    shadowLift: 0.44,
    sunRim: 0.12,
    highlightGlow: 0.22,
  });
  applyPortalStencil(foliageMat, rightStencilRef);

  const baseCompile = foliageMat.onBeforeCompile;
  foliageMat.customProgramCacheKey = () => 'meadow-painterly-pergola-vine-v1';
  foliageMat.onBeforeCompile = (shader, renderer) => {
    baseCompile(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aIsBlossom;
         attribute float aHasBlossom;
         attribute vec3 aBlossomColor;
         varying float vIsBlossom;
         varying vec3 vBlossomColor;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vIsBlossom = aIsBlossom;
         vBlossomColor = aBlossomColor;
         if (aIsBlossom > 0.5 && aHasBlossom < 0.5) {
           transformed = vec3(0.0);
         }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vIsBlossom;
         varying vec3 vBlossomColor;`
      )
      .replace(
        'vec4 sampledDiffuseColor = texture2D( map, vMapUv );',
        'vec4 sampledDiffuseColor = vIsBlossom > 0.5 ? vec4(1.0) : texture2D( map, vMapUv );'
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         if (vIsBlossom > 0.5) {
           diffuseColor.rgb = vBlossomColor;
         }`
      );
  };
  mats.push(foliageMat);

  const foliageGreens = ['#326829', '#4A8233', '#75A83E', '#3D762E', '#629839'].map((h) => new THREE.Color(h));
  const blossomTints = ['#FFB48A', '#FFFDF4', '#FFE26A', '#F69C72', '#FAF2D0'].map((h) => new THREE.Color(h));

  const matrices: THREE.Matrix4[] = [];
  const colors: THREE.Color[] = [];
  const hasBlossomList: number[] = [];
  const blossomColorList: number[] = [];
  const hangingRecords: HangingVineRecord[] = [];

  const dummy = new THREE.Object3D();

  const pushSpray = (
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number,
    colorBias = -1,
    hasBlossom = false,
    animate = false
  ) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    const index = matrices.length;
    matrices.push(dummy.matrix.clone());
    const col =
      colorBias >= 0
        ? foliageGreens[colorBias % foliageGreens.length]
        : foliageGreens[Math.floor(rng() * foliageGreens.length)];
    colors.push(col);

    hasBlossomList.push(hasBlossom ? 1.0 : 0.0);
    const bc = blossomTints[Math.floor(rng() * blossomTints.length)];
    blossomColorList.push(bc.r, bc.g, bc.b);

    if (animate) {
      hangingRecords.push({
        index,
        pos: dummy.position.clone(),
        rot: dummy.rotation.clone(),
        scale: dummy.scale.clone(),
        phase: rng() * Math.PI * 2,
        amp: 0.026 + rng() * 0.022,
      });
    }
  };

  // 1) Lush multi-tier cascading emerald ivy + tiny peach/white blossoms down the front/+x-facing face of the left dry-stone wall
  //    (x ~ -0.53..-0.74, y = 0.45..1.25, z = -0.65..-4.21)
  for (let i = 0; i < 24; i++) {
    const t = i / 23;
    const wz = -0.65 - t * 3.56;
    // Upper stone-wall coping crown (x = -0.74..-0.68, y = 1.14..1.24)
    pushSpray(
      -0.71 + Math.cos(i * 1.5) * 0.03,
      1.19 + Math.sin(i * 2.1) * 0.05,
      wz,
      0.16 * Math.sin(i),
      0.78 + (i % 3) * 0.18,
      -0.25 + Math.cos(i) * 0.18,
      0.64 + rng() * 0.16,
      0.68 + rng() * 0.14,
      0.64,
      i % 2 === 0 ? 1 : 2,
      i % 2 === 0,
      false
    );

    // Mid & lower +x-facing wall cascade drapes clearly visible in 04_gateways_closeup (x = -0.53..-0.59, y = 0.46..1.02)
    if (i >= 3) {
      const midY = 0.94 - (i % 3) * 0.12;
      pushSpray(
        -0.56 + Math.sin(i * 1.7) * 0.025,
        midY,
        wz + 0.04,
        0.12,
        1.15 + (i % 2) * 0.22,
        -0.18,
        0.66 + rng() * 0.14,
        0.78 + rng() * 0.16,
        0.62,
        i % 3 === 0 ? 4 : 2,
        i % 2 === 1,
        true
      );
      if (i % 2 === 0) {
        pushSpray(
          -0.54 + Math.cos(i * 2.3) * 0.015,
          0.48 + (i % 4) * 0.05,
          wz - 0.02,
          0.08,
          1.22,
          -0.12,
          0.56 + rng() * 0.12,
          0.70 + rng() * 0.14,
          0.56,
          0,
          i % 4 === 0,
          true
        );
      }
    }
  }

  // 2) Overhead pergola crossbeams (y = 2.98) & rafters (y = 3.08) at z = -1.25, -2.85, -4.45
  //    Thick sunlit vine garlands wrapping warmly across & gently below front beam (keeping 5 lanterns & arch crown y=3.44 clear!)
  const beamZs = [-1.25, -2.85, -4.45];
  beamZs.forEach((pz, bIdx) => {
    const beamY = 2.98;

    // Left corner lush cascading vines (x in [-1.00, -0.64], cascading y = 3.03 -> 2.52)
    for (let k = 0; k < 4; k++) {
      const vx = -1.00 + k * 0.105;
      const vy = beamY + 0.05 - k * 0.15 + Math.sin(k * 1.7 + bIdx) * 0.03;
      const vz = pz + 0.10 + (k % 2) * 0.05;
      const sc = (bIdx === 0 ? 0.76 : 0.62) - k * 0.04;
      pushSpray(vx, vy, vz, 0.12, 0.25, -0.22 + k * 0.08, sc, sc * 1.14, sc, k < 2 ? 0 : 2, k % 2 === 0, k >= 2);
    }

    // Right corner sunlit foliage framing (x in [+0.68, +1.00], cascading y = 3.03 -> 2.58)
    for (let k = 0; k < 4; k++) {
      const vx = 0.68 + k * 0.10;
      const vy = beamY + 0.05 - k * 0.14 + Math.cos(k * 1.9 + bIdx) * 0.03;
      const vz = pz + 0.09;
      const sc = bIdx === 0 ? 0.72 : 0.56;
      pushSpray(vx, vy, vz, 0.10, -0.25, 0.18 - k * 0.07, sc, sc * 1.12, sc, k === 0 ? 1 : 2, k === 1, k >= 1);
    }

    // Extra thick sunlit garland wrapping across & gently beneath the front beam (y ~ 2.82..3.06, z = -1.25)
    const spanXs = bIdx === 0 ? [-0.46, -0.22, 0.0, 0.22, 0.46] : [-0.36, -0.10, 0.16, 0.40];
    for (const cx of spanXs) {
      const dropArc = bIdx === 0 ? 0.10 - Math.abs(cx) * 0.18 : 0.0;
      const vy = beamY + 0.05 - dropArc + (rng() - 0.5) * 0.05;
      const sc = bIdx === 0 ? 0.66 : 0.52;
      pushSpray(cx, vy, pz + 0.10, 0.18, (rng() - 0.5) * 0.35, (rng() - 0.5) * 0.3, sc * 1.10, sc * 0.92, sc, 4, rng() < 0.65, true);
    }
  });

  // 3) Longitudinal overhead rafters (rx = -0.78, -0.26, 0.26, 0.78 at y = 3.08, z = -1.15..-4.55)
  for (let s = 0; s < 14; s++) {
    const t = s / 13;
    const sz = -1.15 - t * 3.40;
    const rxLane = [-0.78, -0.26, 0.26, 0.78][s % 4];
    const sy = 3.06 + (s % 2) * 0.04;
    pushSpray(rxLane, sy, sz, 0.10, rxLane < 0 ? 0.45 : -0.45, (rng() - 0.5) * 0.3, 0.56, 0.66, 0.56, s % 4, s % 2 === 0, true);
  }

  const foliageInst = new THREE.InstancedMesh(sprayGeo, foliageMat, matrices.length);
  foliageInst.name = 'PergolaInteriorFoliage';
  foliageInst.renderOrder = RENDER_ORDER.POCKET_VFX;
  foliageInst.castShadow = false;
  foliageInst.receiveShadow = false;
  foliageInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  matrices.forEach((m, i) => {
    foliageInst.setMatrixAt(i, m);
    foliageInst.setColorAt(i, colors[i]);
  });
  foliageInst.instanceMatrix.needsUpdate = true;
  if (foliageInst.instanceColor) foliageInst.instanceColor.needsUpdate = true;
  foliageInst.geometry.setAttribute('aHasBlossom', new THREE.InstancedBufferAttribute(new Float32Array(hasBlossomList), 1));
  foliageInst.geometry.setAttribute('aBlossomColor', new THREE.InstancedBufferAttribute(new Float32Array(blossomColorList), 3));
  foliageInst.computeBoundingSphere();

  pergolaGroup.add(foliageInst);

  return { group: pergolaGroup, foliageInst, hangingRecords };
}

/**
 * 1 single instanced BotanicalOilDabs mesh (~1,600 thick impasto oil-dab flower, moss & trailing-ivy
 * accents, impastoScale: 1.32) enriching foreground bridge parapet edges, terrace rim, cornice trailing ivy,
 * and gateway shoulders matching concept_atelier_v3.
 */
function createBotanicalOilDabs(
  beds: BorderBed[],
  vineAnchors: VineAnchor[],
  rng: () => number,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): THREE.Mesh {
  const posArr: number[] = [];
  const nrmArr: number[] = [];
  const dirArr: number[] = [];
  const dataArr: number[] = []; // [seed, across, along, mode]
  const col1Arr: number[] = [];
  const col2Arr: number[] = [];
  const moreArr: number[] = []; // [heightOrSway, cell, litBias]

  const tmpCol = new THREE.Color();
  const hexSrgb = (hex: string): [number, number, number] => {
    tmpCol.set(hex);
    return [
      Math.pow(Math.max(0, tmpCol.r), 1 / 2.2),
      Math.pow(Math.max(0, tmpCol.g), 1 / 2.2),
      Math.pow(Math.max(0, tmpCol.b), 1 / 2.2),
    ];
  };

  const daisyWhiteHi = hexSrgb('#F0EAE0');
  const daisyWhiteShd = hexSrgb('#D4CBB8');
  const daisyGold = hexSrgb('#E6BC54');
  const daisyGoldShd = hexSrgb('#BE8836');
  const buttercupHi = hexSrgb('#EBD06A');
  const buttercupShd = hexSrgb('#C4923E');
  const lavenderHi = hexSrgb('#AC97D6');
  const lavenderMid = hexSrgb('#8E75C0');
  const lavenderShd = hexSrgb('#6A529A');
  const mossHi = hexSrgb('#809C46');
  const mossMid = hexSrgb('#658036');
  const mossShd = hexSrgb('#485E26');
  const ivyHi = hexSrgb('#6A8F3A');
  const ivyMid = hexSrgb('#4D702C');
  const ivyShd = hexSrgb('#355020');

  const pushDab = (
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    dx: number,
    dy: number,
    dz: number,
    across: number,
    along: number,
    mode: 0 | 1 | 2,
    c1: [number, number, number],
    c2: [number, number, number],
    heightOrSway: number,
    cell: number,
    litBias = 1.0
  ) => {
    posArr.push(px, py, pz);
    nrmArr.push(nx, ny, nz);
    dirArr.push(dx, dy, dz);
    dataArr.push(rng() * 1000, across, along, mode);
    col1Arr.push(...c1);
    col2Arr.push(...c2);
    moreArr.push(heightOrSway, cell, litBias);
  };

  const pushDaisyCluster = (cx: number, cy: number, cz: number, scale = 1.0) => {
    const petalCount = 4;
    for (let p = 0; p < petalCount; p++) {
      const a = (p / petalCount) * Math.PI * 2 + rng() * 0.7;
      const r = (0.024 + rng() * 0.016) * scale;
      pushDab(
        cx + Math.cos(a) * r,
        cy + (rng() - 0.5) * 0.014,
        cz + Math.sin(a) * r,
        0.18 * Math.cos(a),
        0.96,
        0.18 * Math.sin(a),
        Math.cos(a),
        0.35,
        Math.sin(a),
        (0.036 + rng() * 0.014) * scale,
        (0.056 + rng() * 0.022) * scale,
        2,
        daisyWhiteHi,
        daisyWhiteShd,
        0.022 * scale,
        p % 2 === 0 ? 4 : 5,
        1.06
      );
    }
    pushDab(
      cx,
      cy + 0.008,
      cz,
      0,
      1,
      0,
      0.2,
      1.0,
      0.1,
      0.034 * scale,
      0.038 * scale,
      2,
      daisyGold,
      daisyGoldShd,
      0.022 * scale,
      4,
      1.08
    );
  };

  const pushButtercupCluster = (cx: number, cy: number, cz: number, count: number, scale = 1.0) => {
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const r = rng() * 0.09 * scale;
      pushDab(
        cx + Math.cos(a) * r,
        cy + rng() * 0.04 * scale,
        cz + Math.sin(a) * r,
        0.2 * Math.cos(a),
        0.95,
        0.2 * Math.sin(a),
        Math.cos(a),
        0.7,
        Math.sin(a),
        (0.040 + rng() * 0.020) * scale,
        (0.048 + rng() * 0.024) * scale,
        2,
        buttercupHi,
        buttercupShd,
        0.026 * scale,
        i % 2 === 0 ? 4 : 5,
        1.06
      );
    }
  };

  const pushLavenderCluster = (cx: number, cy: number, cz: number, spikes: number, scale = 1.0) => {
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * Math.PI * 2 + rng() * 0.6;
      const r = rng() * 0.065 * scale;
      const tilt = (rng() - 0.5) * 0.34;
      pushDab(
        cx + Math.cos(a) * r,
        cy,
        cz + Math.sin(a) * r,
        0.15,
        0.96,
        0.15,
        Math.cos(a) * 0.22 + tilt,
        1.0,
        Math.sin(a) * 0.22,
        (0.028 + rng() * 0.012) * scale,
        (0.095 + rng() * 0.055) * scale,
        1,
        i % 2 === 0 ? lavenderHi : lavenderMid,
        lavenderShd,
        0.030 * scale,
        4 + (i % 2),
        1.02
      );
    }
  };

  const pushLeafOrMoss = (
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    dx: number,
    dy: number,
    dz: number,
    across: number,
    along: number,
    isSurface: boolean,
    isMoss: boolean
  ) => {
    const c1 = isMoss ? (rng() > 0.38 ? mossHi : mossMid) : rng() > 0.42 ? ivyHi : ivyMid;
    const c2 = isMoss ? mossShd : ivyShd;
    pushDab(
      px,
      py,
      pz,
      nx,
      ny,
      nz,
      dx,
      dy,
      dz,
      across,
      along,
      isSurface ? 0 : 1,
      c1,
      c2,
      isSurface ? 0.012 + rng() * 0.010 : 0.025,
      isMoss ? (rng() > 0.4 ? 4 : 5) : rng() > 0.5 ? 1 : 3,
      isMoss ? 1.04 : 0.98
    );
  };

  // 1) Foreground Bridge Parapet Floral Plumes (daisies, buttercups, lavender spikes, olive moss ~560 dabs)
  //    Concentrated warmly on left & right foreground bridge framing beds matching concept_atelier_v3
  for (let i = 0; i < 32; i++) {
    const dist = BRIDGE_START_DIST + 2.4 + (i / 31) * (BRIDGE_LENGTH - 2.9);
    const isNear = dist > BRIDGE_START_DIST + 4.4;
    const side = i % 2 === 0 ? -1 : 1;
    const latBase = side * (1.28 + rng() * 0.36);
    const p = bridgeToWorld(dist + (rng() - 0.5) * 0.25, latBase, 0.072);
    if (isBlockedByWalkway(p.x, p.z) || isBlockedByGateway(p.x, p.z, true)) continue;

    const sc = isNear ? 1.15 : 0.94;
    if (i % 3 === 0 || isNear) {
      pushDaisyCluster(p.x, p.y + 0.14 + rng() * 0.12, p.z, sc);
    }
    pushButtercupCluster(
      p.x + (rng() - 0.5) * 0.18,
      p.y + 0.10 + rng() * 0.10,
      p.z + (rng() - 0.5) * 0.18,
      isNear ? 4 : 3,
      sc
    );
    if (side < 0 || i % 2 === 1) {
      pushLavenderCluster(
        p.x + (rng() - 0.5) * 0.18,
        p.y + 0.06,
        p.z + (rng() - 0.5) * 0.18,
        isNear ? 4 : 3,
        sc
      );
    }
    for (let m = 0; m < 4; m++) {
      pushLeafOrMoss(
        p.x + (rng() - 0.5) * 0.28,
        p.y + 0.01,
        p.z + (rng() - 0.5) * 0.28,
        0,
        1,
        0,
        (rng() - 0.5) * 0.5,
        1.0,
        (rng() - 0.5) * 0.5,
        0.048 + rng() * 0.032,
        0.10 + rng() * 0.08,
        false,
        m % 2 === 0
      );
    }
  }

  // 2) Bridge Parapet Coping Olive Moss & Trailing Ivy Cascades (~240 dabs)
  //    Thick mossy cushions & trailing ivy spilling cleanly over bridge curb tops & arch flanks!
  for (let b = 0; b < 28; b++) {
    const dist = BRIDGE_START_DIST + 0.35 + (b / 27) * (BRIDGE_LENGTH - 1.15);
    const side = b % 2 === 0 ? -1 : 1;
    const curbTop = bridgeToWorld(dist + (rng() - 0.5) * 0.16, side * (1.66 + (rng() - 0.5) * 0.12), 0.27);
    const outX = BRIDGE_RIGHT_X * side;
    const outZ = BRIDGE_RIGHT_Z * side;

    // 4 surface-hugging olive moss dabs along the stone parapet cap
    for (let m = 0; m < 4; m++) {
      const mx = curbTop.x + (rng() - 0.5) * 0.24;
      const mz = curbTop.z + (rng() - 0.5) * 0.24;
      pushLeafOrMoss(
        mx,
        curbTop.y + (rng() - 0.5) * 0.03,
        mz,
        outX * 0.22,
        0.96,
        outZ * 0.22,
        BRIDGE_DIR_X + outX * (rng() - 0.5),
        0.15,
        BRIDGE_DIR_Z + outZ * (rng() - 0.5),
        0.11 + rng() * 0.08,
        0.15 + rng() * 0.11,
        true,
        true
      );
    }

    // 4-5 trailing ivy cascades spilling down the vertical curb & arch shoulder
    const spillCount = side > 0 && dist < BRIDGE_START_DIST + 6.5 ? 5 : 4;
    for (let d = 0; d < spillCount; d++) {
      const spillPos = bridgeToWorld(dist + (rng() - 0.5) * 0.16, side * (1.84 + d * 0.025), 0.22 - d * 0.11);
      pushLeafOrMoss(
        spillPos.x,
        spillPos.y,
        spillPos.z,
        outX,
        0.24,
        outZ,
        outX * 0.22 + (rng() - 0.5) * 0.18,
        -0.96,
        outZ * 0.22 + (rng() - 0.5) * 0.18,
        0.056 + rng() * 0.026,
        0.11 + rng() * 0.06,
        false,
        d === 0
      );
    }
  }

  // 3) Terrace Rim Olive Moss & Cornice Trailing Ivy Waterfalls (~300 dabs)
  for (let i = 0; i < 42; i++) {
    const a = (i / 42) * Math.PI * 2 + (rng() - 0.5) * 0.04;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    if (dx * BRIDGE_DIR_X + dz * BRIDGE_DIR_Z > 0.90) continue;
    const checkX = TERRACE_CENTER.x + dx * (TERRACE_RADIUS + 0.15);
    const checkZ = TERRACE_CENTER.z + dz * (TERRACE_RADIUS + 0.15);
    if (isBlockedByGateway(checkX, checkZ, true)) continue;

    // 3 olive moss coping dabs
    for (let m = 0; m < 3; m++) {
      const rr = TERRACE_RADIUS - 0.22 + rng() * 0.36;
      pushLeafOrMoss(
        TERRACE_CENTER.x + dx * rr + dz * (rng() - 0.5) * 0.18,
        0.098 + rng() * 0.018,
        TERRACE_CENTER.z + dz * rr - dx * (rng() - 0.5) * 0.18,
        dx * 0.20,
        0.97,
        dz * 0.20,
        -dz + dx * (rng() - 0.5) * 0.4,
        0.10,
        dx + dz * (rng() - 0.5) * 0.4,
        0.10 + rng() * 0.08,
        0.16 + rng() * 0.12,
        true,
        true
      );
    }

    // 4 trailing cornice ivy dabs hanging over the coping lip
    for (let d = 0; d < 4; d++) {
      const outR = TERRACE_RADIUS + 0.16 + d * 0.02;
      pushLeafOrMoss(
        TERRACE_CENTER.x + dx * outR + dz * (rng() - 0.5) * 0.14,
        0.05 - d * 0.10,
        TERRACE_CENTER.z + dz * outR - dx * (rng() - 0.5) * 0.14,
        dx,
        0.22,
        dz,
        dx * 0.18 + (rng() - 0.5) * 0.16,
        -0.96,
        dz * 0.18 + (rng() - 0.5) * 0.16,
        0.054 + rng() * 0.024,
        0.11 + rng() * 0.06,
        false,
        false
      );
    }
  }

  // 4) Terrace Rim Wildflower & Moss Beds (~260 dabs)
  for (let bIdx = 0; bIdx < beds.length; bIdx++) {
    const bed = beds[bIdx];
    if (bed.z > 2.8) continue; // bridge beds already richly populated above
    if (isBlockedByGateway(bed.x, bed.z, true) || isBlockedByWalkway(bed.x, bed.z)) continue;
    if (posArr.length / 3 > 1360) break;

    if (bIdx % 3 === 0) {
      pushDaisyCluster(bed.x + (rng() - 0.5) * 0.2, bed.y + 0.16, bed.z + (rng() - 0.5) * 0.2, 0.92);
    } else if (bIdx % 3 === 1) {
      pushButtercupCluster(bed.x + (rng() - 0.5) * 0.2, bed.y + 0.14, bed.z + (rng() - 0.5) * 0.2, 2, 0.95);
    } else {
      pushLavenderCluster(bed.x + (rng() - 0.5) * 0.2, bed.y + 0.06, bed.z + (rng() - 0.5) * 0.2, 3, 0.95);
    }
    pushLeafOrMoss(
      bed.x,
      bed.y + 0.03,
      bed.z,
      0,
      1,
      0,
      Math.cos(bed.mossYaw),
      0.08,
      Math.sin(bed.mossYaw),
      0.11,
      0.16,
      true,
      true
    );
  }

  // 5) Gateway Shoulders & Exterior Climbing Ivy Impasto Accents (fill smoothly to ~1,600 dabs)
  for (const anc of vineAnchors) {
    if (posArr.length / 3 >= 1560) break;
    for (let k = 0; k < (anc.isLongTop ? 3 : 2); k++) {
      pushLeafOrMoss(
        anc.pos.x + (rng() - 0.5) * 0.08,
        anc.pos.y + (rng() - 0.5) * 0.08,
        anc.pos.z + (rng() - 0.5) * 0.04,
        anc.nrm.x,
        anc.nrm.y,
        anc.nrm.z,
        anc.dir.x + (rng() - 0.5) * 0.35,
        anc.dir.y + (rng() - 0.5) * 0.25,
        anc.dir.z + (rng() - 0.5) * 0.35,
        0.048 + rng() * 0.024,
        0.090 + rng() * 0.048,
        true,
        false
      );
    }
    if (anc.isLongTop && rng() < 0.45) {
      pushDab(
        anc.pos.x + (rng() - 0.5) * 0.05,
        anc.pos.y + (rng() - 0.5) * 0.05,
        anc.pos.z + 0.02,
        anc.nrm.x,
        anc.nrm.y,
        anc.nrm.z,
        0,
        1,
        0,
        0.038,
        0.044,
        2,
        daisyWhiteHi,
        daisyWhiteShd,
        0.020,
        4,
        1.06
      );
    }
  }

  // Top off gateway pedestal shoulder moss/blossom clusters cleanly to ~1,600 dabs
  let gwShoulderSeed = 0;
  while (posArr.length / 3 < 1600 && gwShoulderSeed < 260) {
    const cfg = GATEWAY_PLACEMENTS[gwShoulderSeed % GATEWAY_PLACEMENTS.length];
    const side = gwShoulderSeed % 2 === 0 ? -1 : 1;
    gwShoulderSeed++;
    const rightX = Math.cos(cfg.rotY);
    const rightZ = -Math.sin(cfg.rotY);
    const frontX = Math.sin(cfg.rotY);
    const frontZ = Math.cos(cfg.rotY);
    const lat = side * (cfg.innerHalfW + 0.56 + rng() * 0.28) * cfg.scale;
    const fwd = (0.16 + (rng() - 0.5) * 0.44) * cfg.scale;
    const wx = cfg.pos[0] + rightX * lat + frontX * fwd;
    const wz = cfg.pos[2] + rightZ * lat + frontZ * fwd;
    if (isBlockedByGateway(wx, wz, true) || isBlockedByWalkway(wx, wz)) continue;
    if (gwShoulderSeed % 3 === 0) {
      pushDaisyCluster(wx, 0.14 + rng() * 0.08, wz, 0.88);
    } else if (gwShoulderSeed % 3 === 1) {
      pushLavenderCluster(wx, 0.07, wz, 2, 0.88);
    } else {
      pushButtercupCluster(wx, 0.14 + rng() * 0.08, wz, 2, 0.90);
    }
    pushLeafOrMoss(wx, 0.068, wz, 0, 1, 0, rightX, 0.1, rightZ, 0.10, 0.14, true, true);
  }

  const count = posArr.length / 3;
  const mesh = createOilDabMesh(
    count,
    {
      aPos: [new Float32Array(posArr), 3],
      aNrm: [new Float32Array(nrmArr), 3],
      aDir: [new Float32Array(dirArr), 3],
      aData: [new Float32Array(dataArr), 4],
      aCol1: [new Float32Array(col1Arr), 3],
      aCol2: [new Float32Array(col2Arr), 3],
      aMore: [new Float32Array(moreArr), 3],
    },
    {
      name: 'BotanicalOilDabs',
      order: RENDER_ORDER.EXTERIOR_OPAQUE,
      impastoScale: 0.42,
      linearGain: 0.82,
      minPx: [2.5, 4.0],
      maxPx: [130, 220],
      cells: [4, 2],
      allowThinning: true,
      head: /* glsl */ `
        in vec3 aPos;
        in vec3 aNrm;
        in vec3 aDir;
        in vec4 aData;
        in vec3 aCol1;
        in vec3 aCol2;
        in vec3 aMore;
      `,
      body: /* glsl */ `
        void makeDab(inout Dab d) {
          vec3 Nn = normalize(aNrm);
          vec4 r = hash4(aData.x);
          float mode = aData.w;
          vec3 pos = aPos;
          vec3 dir = aDir;

          if (mode < 0.5) {
            if (dot(Nn, normalize(cameraPosition - pos)) < -0.15) {
              d.alive = 0.0;
              return;
            }
            d.lie = 1.0;
            d.height = aMore.x;
            d.cell = floor(mod(r.w * 4.0, 4.0));
          } else {
            float sway = sin(uTime * 1.85 + pos.x * 0.72 + pos.z * 0.58 + aData.x * 0.11) * aMore.x;
            if (mode < 1.5) {
              d.lie = 0.0;
              d.base = 1.0;
              dir = normalize(dir + vec3(sway * 3.2, 0.0, sway * 1.8));
              d.cell = floor(mod(r.w * 4.0, 4.0));
            } else {
              d.lie = 0.0;
              d.base = 0.0;
              pos.x += sway * 0.65;
              pos.z += sway * 0.42;
            }
            vec2 away = pos.xz - uTravelerPos.xz;
            float dist = length(away);
            if (dist > 0.001 && dist < 1.05 && pos.y < 0.65) {
              float push = (1.0 - smoothstep(0.12, 1.05, dist)) * 0.22;
              pos.xz += (away / dist) * push;
              pos.y -= push * 0.16;
            }
            d.lift = 0.10;
          }

          float ndl = dot(Nn, uSunDir);
          float skyLift = max(Nn.y, 0.0) * 0.20;
          float lit = clamp((ndl * 0.48 + 0.50 + skyLift) * aMore.z, 0.0, 1.0);
          vec3 cHi = min(aCol1 * 1.02 + vec3(0.008, 0.006, 0.004), vec3(0.96));
          vec3 c = paint3(cHi, aCol1, aCol2, lit, r.x);
          c += uLampCol * lampAt(pos, Nn) * 0.18;
          c = jitterPigment(c, r.yzw, 0.12);
          vec3 c2 = jitterPigment(mix(aCol1, aCol2, 0.32), r.wxy, 0.14);

          d.pos = pos;
          d.nrm = Nn;
          d.dir = dir;
          d.size = aData.yz;
          d.c1 = hazedPigment(c, pos, 0.84);
          d.c2 = hazedPigment(c2, pos, 0.84);
          d.seed = aData.x;
        }
      `,
    }
  );
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  geos.push(mesh.geometry);
  mats.push(mesh.material as THREE.Material);
  return mesh;
}

export function createBotanicalBorders(rightStencilRef: 1 | 2 | 3): BotanicalBordersHandle {
  const group = new THREE.Group();
  group.name = 'BotanicalBorders';

  const bank = getPainterlyTextureBank();
  const rng = makeRng(20261127);
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const beds = buildBorderBeds(rng);

  // 1) 3D Velvet Olive-Emerald Moss Crevice Pillows (1 draw call)
  const mossInst = createMossInstancedMesh(beds, bank, rng, geos, mats);
  group.add(mossInst);

  // 2) 4,200+ Interactive 3-Segment Meadow Grass Blades (1 draw call)
  const grassInst = createMeadowGrassInstancedMesh(beds, rng, geos, mats);
  group.add(grassInst);

  // 3) 1,000+ Multi-Species Wildflower Borders (1 merged vertex-colored InstancedMesh draw call)
  const wildflowersInst = createWildflowerBorders(beds, rng, geos, mats);
  group.add(wildflowersInst);

  // 4) Exterior Gateway & Terrace Cornice Cascading Ivy (3 draw calls, castShadow=false)
  const { stemsMesh, leavesInst, jasmineInst, vineAnchors } = createExteriorClimbingAndCorniceIvy(bank, rng, geos, mats);
  group.add(stemsMesh, leavesInst, jasmineInst);

  // 5) ~1,600 Thick Impasto Botanical Oil Dabs (1 draw call, castShadow=false)
  const botanicalOilDabs = createBotanicalOilDabs(beds, vineAnchors, rng, geos, mats);
  group.add(botanicalOilDabs);

  // 6) Interior Right-Portal Sunlit Pergola Vines + Blossoms (1 draw call, stencil-masked local group)
  const pergola = createPergolaInteriorVines(rightStencilRef, bank, rng, geos, mats);

  const animDummy = new THREE.Object3D();

  return {
    group,
    pergolaInteriorVines: pergola.group,
    update: (_dt, elapsed) => {
      if (pergola.hangingRecords.length > 0) {
        for (const rec of pergola.hangingRecords) {
          const sway = Math.sin(elapsed * 1.45 + rec.phase) * rec.amp;
          animDummy.position.set(rec.pos.x + sway * 0.35, rec.pos.y, rec.pos.z);
          animDummy.rotation.set(rec.rot.x + sway * 0.4, rec.rot.y, rec.rot.z + sway);
          animDummy.scale.copy(rec.scale);
          animDummy.updateMatrix();
          pergola.foliageInst.setMatrixAt(rec.index, animDummy.matrix);
        }
        pergola.foliageInst.instanceMatrix.needsUpdate = true;
      }
    },
    dispose: () => {
      for (const root of [group, pergola.group]) {
        root.traverse((child) => {
          if (child instanceof THREE.InstancedMesh) child.dispose();
        });
      }
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}
