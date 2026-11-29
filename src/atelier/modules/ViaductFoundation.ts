import * as THREE from 'three';
import {
  TERRACE_CENTER,
  TERRACE_RADIUS,
  BRIDGE_ANGLE,
  BRIDGE_START_DIST,
  BRIDGE_LENGTH,
  BRIDGE_WIDTH,
  RENDER_ORDER,
  mergeSculptedParts,
  type AtelierModuleHandle,
} from './types';
import { createSurfaceDabPainter } from '../../engine/OilDabSystem';
import { createPainterlyMaterial } from '../../engine/PainterlyMaterial';
import { getPainterlyTextureBank } from '../../engine/TextureBakery';

const N_ARCADE_SLOTS = 20;
const BAY_ANGLE = (Math.PI * 2) / N_ARCADE_SLOTS;
const WALL_REF_RADIUS = TERRACE_RADIUS - 0.34; // 6.91

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Compute proportional metric box-projected UVs on a geometry in its local meter-scale coordinates,
 * avoiding texture stretching regardless of stone proportions.
 */
function applyBoxProjectedUVs(
  geo: THREE.BufferGeometry,
  tileMeters: number,
  offsetU = 0,
  offsetV = 0
): THREE.BufferGeometry {
  const g = geo.index !== null ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();

  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uvs = new Float32Array(pos.count * 2);

  const ax = new THREE.Vector3();
  const bx = new THREE.Vector3();
  const cx = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();

  for (let i = 0; i < pos.count; i += 3) {
    ax.fromBufferAttribute(pos, i);
    bx.fromBufferAttribute(pos, i + 1);
    cx.fromBufferAttribute(pos, i + 2);
    ab.subVectors(bx, ax);
    ac.subVectors(cx, ax);
    fn.crossVectors(ab, ac);

    const nx = Math.abs(fn.x);
    const ny = Math.abs(fn.y);
    const nz = Math.abs(fn.z);

    for (let k = 0; k < 3; k++) {
      const idx = i + k;
      const vx = pos.getX(idx);
      const vy = pos.getY(idx);
      const vz = pos.getZ(idx);

      let u = 0;
      let v = 0;
      if (ny >= nx && ny >= nz) {
        u = vx / tileMeters + offsetU;
        v = vz / tileMeters + offsetV;
      } else if (nx >= ny && nx >= nz) {
        u = vz / tileMeters + offsetU;
        v = vy / tileMeters + offsetV;
      } else {
        u = vx / tileMeters + offsetU;
        v = vy / tileMeters + offsetV;
      }
      uvs[idx * 2 + 0] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return g;
}

/**
 * Apply uniform linear-space vertex color tinting (single color or per-vertex callback).
 */
function applyVertexColor(
  geo: THREE.BufferGeometry,
  colorOrFn: string | THREE.Color | ((x: number, y: number, z: number, out: THREE.Color) => void)
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();

  if (typeof colorOrFn === 'string' || colorOrFn instanceof THREE.Color) {
    tmp.set(colorOrFn);
    for (let i = 0; i < pos.count; i++) {
      tmp.toArray(colors, i * 3);
    }
  } else {
    for (let i = 0; i < pos.count; i++) {
      colorOrFn(pos.getX(i), pos.getY(i), pos.getZ(i), tmp);
      tmp.toArray(colors, i * 3);
    }
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Create a hand-chiseled beveled stone block centered at (0, 0, 0) with subtle organic edge chipping.
 * Uses a crisp 4-corner beveled box (28 tris) for dressed ashlar masonry, or an 8-corner chamfered block
 * (52 tris) for sculpted rugged parapet curbs.
 */
function buildChiseledBlock(
  w: number,
  h: number,
  d: number,
  bevel: number,
  chipAmp: number,
  seed: number,
  tileMeters: number,
  offsetU: number,
  offsetV: number,
  chamfered = false
): THREE.BufferGeometry {
  const hw = Math.max(0.02, w * 0.5 - bevel);
  const hd = Math.max(0.02, d * 0.5 - bevel);

  const shape = new THREE.Shape();
  if (chamfered) {
    const r = Math.min(0.038, hw * 0.32, hd * 0.32);
    shape.moveTo(-hw + r, -hd);
    shape.lineTo(hw - r, -hd);
    shape.lineTo(hw, -hd + r);
    shape.lineTo(hw, hd - r);
    shape.lineTo(hw - r, hd);
    shape.lineTo(-hw + r, hd);
    shape.lineTo(-hw, hd - r);
    shape.lineTo(-hw, -hd + r);
    shape.closePath();
  } else {
    shape.moveTo(-hw, -hd);
    shape.lineTo(hw, -hd);
    shape.lineTo(hw, hd);
    shape.lineTo(-hw, hd);
    shape.closePath();
  }

  const coreH = Math.max(0.01, h - bevel * 2);
  let geo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(shape, {
    depth: coreH,
    steps: 1,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
  });

  geo.rotateX(-Math.PI * 0.5);
  geo.translate(0, -coreH * 0.5, 0);

  if (chipAmp > 0) {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const edgeMask = Math.min(1, Math.max(Math.abs(x) / (w * 0.5), Math.abs(z) / (d * 0.5)));
      const n =
        Math.sin(x * 11.7 + y * 8.3 - z * 9.9 + seed) * chipAmp +
        Math.cos(z * 14.1 - y * 6.7 + seed * 1.7) * chipAmp * 0.55;
      pos.setXYZ(i, x + n * edgeMask * 0.85, y + n * 0.42, z - n * edgeMask * 0.75);
    }
  }

  geo = applyBoxProjectedUVs(geo, tileMeters, offsetU, offsetV);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Bend a bay-local geometry (x = arc offset along WALL_REF_RADIUS, y = world Y, z = radial distance from TERRACE_CENTER)
 * seamlessly onto the circular terrace retaining cylinder while preserving analytical normals & metric UVs.
 */
function bendBayOntoCylinder(
  geo: THREE.BufferGeometry,
  centerAngle: number,
  refRadius: number
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);

    const theta = centerAngle + vx / refRadius;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    pos.setXYZ(
      i,
      TERRACE_CENTER.x + sinT * vz,
      vy,
      TERRACE_CENTER.z + cosT * vz
    );

    if (norm) {
      const nx = norm.getX(i);
      const ny = norm.getY(i);
      const nz = norm.getZ(i);
      norm.setXYZ(
        i,
        nx * cosT + nz * sinT,
        ny,
        -nx * sinT + nz * cosT
      );
    }
  }

  pos.needsUpdate = true;
  if (norm) norm.needsUpdate = true;
  return geo;
}

/**
 * Build an extruded radial arch voussoir wedge in (d, y) around (centerD, centerY), spanning u in [uMin, uMax].
 */
function buildArchVoussoir(
  centerD: number,
  centerY: number,
  rIn: number,
  rOut: number,
  a0: number,
  a1: number,
  uMin: number,
  uMax: number,
  bevel: number,
  tileMeters: number,
  uOffset: number
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(rIn * Math.cos(a0), rIn * Math.sin(a0));
  shape.lineTo(rOut * Math.cos(a0), rOut * Math.sin(a0));
  shape.lineTo(rOut * Math.cos(a1), rOut * Math.sin(a1));
  shape.lineTo(rIn * Math.cos(a1), rIn * Math.sin(a1));
  shape.closePath();

  const spanU = Math.max(0.02, uMax - uMin - bevel * 2);
  let geo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(shape, {
    depth: spanU,
    steps: 1,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.72,
    bevelSegments: 1,
  });

  // Extrude is along +Z in [0, spanU]; center at -spanU/2 then rotateY(-PI/2) -> +Z becomes -u, +X becomes +d
  geo.translate(0, 0, -spanU * 0.5);
  geo.rotateY(-Math.PI * 0.5);
  const uCenter = (uMin + uMax) * 0.5;
  geo.translate(uCenter, centerY, centerD);

  // Curved radial masonry UVs following the arch arc
  const g = geo.index !== null ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uvs = new Float32Array(pos.count * 2);
  const midR = (rIn + rOut) * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i);
    const y = pos.getY(i);
    const d = pos.getZ(i);
    const dd = d - centerD;
    const dy = y - centerY;
    let ang = Math.atan2(dy, dd);
    if (ang < -Math.PI * 0.5) ang += Math.PI * 2;
    const rad = Math.hypot(dd, dy);
    uvs[i * 2 + 0] = (ang * midR) / tileMeters + uOffset;
    uvs[i * 2 + 1] = ((rad - rIn) + (u - uCenter) * 0.35) / tileMeters;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

/**
 * Build a crisp front-beveled archivolt hood wedge (20 tris) with radial ashlar UVs,
 * omitting redundant hidden back bevels since zBack embeds cleanly inside the spandrel wall.
 */
function buildBayArchivoltWedge(
  centerY: number,
  rIn: number,
  rOut: number,
  a0: number,
  a1: number,
  zBack: number,
  zFront: number,
  bevel: number,
  tileMeters: number,
  uOffset: number
): THREE.BufferGeometry {
  const zRim = zFront - bevel;
  const midR = (rIn + rOut) * 0.5;
  const da = Math.min((a1 - a0) * 0.28, bevel / midR);
  const rInF = rIn + bevel * 0.72;
  const rOutF = rOut - bevel * 0.72;
  const a0F = a0 + da;
  const a1F = a1 - da;

  const makeRing = (ri: number, ro: number, ang0: number, ang1: number, z: number) => [
    [ri * Math.cos(ang0), centerY + ri * Math.sin(ang0), z],
    [ro * Math.cos(ang0), centerY + ro * Math.sin(ang0), z],
    [ro * Math.cos(ang1), centerY + ro * Math.sin(ang1), z],
    [ri * Math.cos(ang1), centerY + ri * Math.sin(ang1), z],
  ];

  const B = makeRing(rIn, rOut, a0, a1, zBack);
  const R = makeRing(rIn, rOut, a0, a1, zRim);
  const F = makeRing(rInF, rOutF, a0F, a1F, zFront);

  const verts: number[] = [];
  const pushTri = (a: number[], b: number[], c: number[]) => {
    verts.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  pushTri(F[0], F[1], F[2]);
  pushTri(F[0], F[2], F[3]);
  pushTri(B[0], B[2], B[1]);
  pushTri(B[0], B[3], B[2]);

  for (let e = 0; e < 4; e++) {
    const ne = (e + 1) & 3;
    pushTri(R[e], R[ne], F[ne]);
    pushTri(R[e], F[ne], F[e]);
    pushTri(B[e], B[ne], R[ne]);
    pushTri(B[e], R[ne], R[e]);
  }

  const g = new THREE.BufferGeometry();
  const posArr = new Float32Array(verts);
  const vertCount = posArr.length / 3;
  const uvs = new Float32Array(vertCount * 2);

  for (let i = 0; i < vertCount; i++) {
    const x = posArr[i * 3 + 0];
    const y = posArr[i * 3 + 1] - centerY;
    const z = posArr[i * 3 + 2];
    let ang = Math.atan2(y, x);
    if (ang < -Math.PI * 0.5) ang += Math.PI * 2;
    const rad = Math.hypot(x, y);
    uvs[i * 2 + 0] = (ang * midR) / tileMeters + uOffset;
    uvs[i * 2 + 1] = ((rad - rIn) + (z - zBack) * 0.3) / tileMeters;
  }

  g.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

/**
 * Build a clean single-sided grid patch facing +Z (zero hidden back/side extrusion faces)
 * for deep shadowed blind-arch alcove masonry.
 */
function buildNicheWallPatch(
  halfW: number,
  yBottom: number,
  yTop: number,
  z: number,
  cols: number,
  rows: number,
  tileMeters: number,
  uOffset: number
): THREE.BufferGeometry {
  const verts: number[] = [];
  const uvs: number[] = [];
  const pushVert = (vx: number, vy: number) => {
    verts.push(vx, vy, z);
    uvs.push(vx / tileMeters + uOffset, vy / tileMeters);
  };

  for (let iy = 0; iy < rows; iy++) {
    const y0 = yBottom + (iy / rows) * (yTop - yBottom);
    const y1 = yBottom + ((iy + 1) / rows) * (yTop - yBottom);
    for (let ix = 0; ix < cols; ix++) {
      const x0 = -halfW + (ix / cols) * (halfW * 2);
      const x1 = -halfW + ((ix + 1) / cols) * (halfW * 2);
      pushVert(x0, y0);
      pushVert(x1, y0);
      pushVert(x1, y1);
      pushVert(x0, y0);
      pushVert(x1, y1);
      pushVert(x0, y1);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  g.computeVertexNormals();
  return g;
}

/**
 * Approach Viaduct Stone Bridge & Blind-Arcade Terrace Retaining Wall (`ViaductFoundation.ts`).
 * - Diagonal approach bridge (`BRIDGE_ANGLE = -0.56`) with sun-bleached travertine flagstones,
 *   rugged low stacked-stone parapet curbs, and dual open semicircular stone viaduct arch tunnels
 *   lined with radial beveled stone voussoirs & keystones so clouds glow through underneath.
 * - 18-bay circular Blind-Arcade terrace retaining wall (`r ≈ TERRACE_RADIUS - 0.34`, `y = -0.05..-2.45`)
 *   with stubby chamfered travertine piers, molded plinths & impost capitals, airy luminous powder-slate
 *   ashlar stone alcove masonry (`#697F9E` / `#586E8E`) with soft mossy mortar drips, and raised sculpted archivolt voussoirs.
 * - Merged into 4 shadow-casting masonry draw calls + 1 surface-lying `ViaductOilDabs` draw call (5 main DCs total).
 */
export function createViaductFoundation(): AtelierModuleHandle {
  const group = new THREE.Group();
  group.name = 'ViaductFoundation';

  const bank = getPainterlyTextureBank();
  const rng = makeRng(409823);

  // Unified calm sunlit travertine palettes & airy luminous powder-slate shadow tones
  const warmStoneTints = ['#E6DBC6', '#DBD0BA', '#CFC2A6', '#C5B89A'];
  const flagstoneTints = ['#E6DBC6', '#DBD0BA', '#CFC2A6', '#C5B89A'];
  const pickWarm = () => warmStoneTints[Math.floor(rng() * warmStoneTints.length)];
  const pickFlag = () => flagstoneTints[Math.floor(rng() * flagstoneTints.length)];

  // 4 Materials (4 merged draw calls total + 1 ViaductOilDabs DC)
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
  flagstoneMat.vertexColors = true;

  const ashlarTrimMat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.ashlarAlbedo,
    normalMap: bank.ashlarNormal,
    normalScale: 0.66,
    roughness: 0.86,
    shadowLift: 0.76,
    sunRim: 0.16,
    highlightGlow: 0.10,
    brushStrength: 0.86,
    microDetail: 0.54,
    albedoLift: 0.12,
  });
  ashlarTrimMat.vertexColors = true;

  const substructureStoneMat = createPainterlyMaterial({
    color: '#F4EDE0',
    map: bank.cc0.medievalStoneAlbedo,
    normalMap: bank.cc0.medievalStoneNormal,
    normalScale: 0.72,
    roughness: 0.88,
    shadowLift: 0.78,
    sunRim: 0.14,
    highlightGlow: 0.08,
    albedoLift: 0.74,
  });
  substructureStoneMat.vertexColors = true;

  const recessMat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.ashlarAlbedo,
    normalMap: bank.ashlarNormal,
    normalScale: 0.82,
    roughness: 0.90,
    shadowLift: 0.78,
    sunRim: 0.10,
    highlightGlow: 0.06,
    emissive: '#586E8E',
    emissiveIntensity: 0.34,
  });
  recessMat.vertexColors = true;

  const flagstoneParts: THREE.BufferGeometry[] = [];
  const trimParts: THREE.BufferGeometry[] = [];
  const subParts: THREE.BufferGeometry[] = [];
  const recessParts: THREE.BufferGeometry[] = [];

  // Bridge transform from bridge-local (u = lateral, y = up, d = radial distance from TERRACE_CENTER)
  const bridgeMatrix = new THREE.Matrix4()
    .makeRotationY(BRIDGE_ANGLE)
    .setPosition(TERRACE_CENTER.x, 0, TERRACE_CENTER.z);

  const pushBridge = (target: THREE.BufferGeometry[], geo: THREE.BufferGeometry) => {
    geo.applyMatrix4(bridgeMatrix);
    target.push(geo);
  };

  // =========================================================================
  // PART 1: APPROACH BRIDGE WALKABLE DECK & LOW STACKED-STONE PARAPET CURBS
  // =========================================================================
  const bridgeEndDist = BRIDGE_START_DIST + BRIDGE_LENGTH; // 16.45
  const innerDeckHalfW = 1.37; // Flagstones span [-1.37, +1.37], overlapping neatly under curbs

  // 1A) Continuous powder-slate & moss mortar bed beneath bridge flagstones (routed to substructureStoneMat)
  const mortarLen = BRIDGE_LENGTH + 0.12;
  const mortarGeo = applyBoxProjectedUVs(
    new THREE.BoxGeometry(innerDeckHalfW * 2 + 0.10, 0.07, mortarLen),
    1.5
  );
  mortarGeo.translate(0, -0.012, BRIDGE_START_DIST - 0.10 + mortarLen * 0.5);
  applyVertexColor(mortarGeo, '#6E7F85');
  pushBridge(subParts, mortarGeo);

  // 1B) Flush weathered flagstones (y = 0.055, tight 3cm mortar seams, staggered 2/3-column rows)
  const deckStartD = BRIDGE_START_DIST - 0.09; // Tucks smoothly up to terrace paving ring
  const deckRows = 11;
  const rowStep = (bridgeEndDist - deckStartD) / deckRows;
  const seam = 0.03;

  for (let r = 0; r < deckRows; r++) {
    const dMid = deckStartD + (r + 0.5) * rowStep;
    const cols = r % 2 === 0 ? 3 : 2;
    const totalW = innerDeckHalfW * 2;
    const baseColW = totalW / cols;

    // Slight organic column-split drift so rows read as authentic hand-laid stone
    const splits: number[] = [-innerDeckHalfW];
    for (let c = 1; c < cols; c++) {
      splits.push(-innerDeckHalfW + c * baseColW + (rng() - 0.5) * 0.14);
    }
    splits.push(innerDeckHalfW);

    for (let c = 0; c < cols; c++) {
      const u0 = splits[c] + (c === 0 ? 0 : seam * 0.5);
      const u1 = splits[c + 1] - (c === cols - 1 ? 0 : seam * 0.5);
      const slabW = Math.max(0.25, u1 - u0);
      const slabLen = rowStep - seam;
      const slabH = 0.088 + (rng() - 0.5) * 0.008;
      const topY = 0.055 + (rng() - 0.5) * 0.008;

      const slab = buildChiseledBlock(
        slabW,
        slabH,
        slabLen,
        0.014,
        0.003,
        r * 17 + c * 5,
        1.45,
        rng(),
        rng()
      );
      slab.rotateX((rng() - 0.5) * 0.012);
      slab.rotateZ((rng() - 0.5) * 0.012);
      slab.translate((u0 + u1) * 0.5, topY - slabH * 0.5, dMid);
      applyVertexColor(slab, pickFlag());
      pushBridge(flagstoneParts, slab);
    }
  }

  // 1C) Rugged Low Stacked-Stone Parapet Curbs (both sides, rising 0.16..0.34m above deck)
  // Leave d = [6.65..7.22] low flush stone base clear of TerraceDeck's shoulder coping blocks
  for (const side of [-1, 1]) {
    const curbU = side * (BRIDGE_WIDTH * 0.5 - 0.27); // ±1.58

    // Low transitional threshold curb connecting cleanly to terrace shoulder coping
    const threshLen = 0.56;
    const thresh = buildChiseledBlock(
      0.52,
      0.13,
      threshLen,
      0.02,
      0.006,
      side * 31,
      1.7,
      rng(),
      rng()
    );
    thresh.translate(curbU, 0.025, BRIDGE_START_DIST + threshLen * 0.5 + 0.02);
    applyVertexColor(thresh, pickWarm());
    pushBridge(trimParts, thresh);

    const curbStart = 7.22;
    const curbEnd = bridgeEndDist - 0.02;
    const curbLen = curbEnd - curbStart;

    // Lower stacked base course (10 irregular blocks)
    const baseCount = 10;
    const baseStep = curbLen / baseCount;
    for (let i = 0; i < baseCount; i++) {
      const bLen = baseStep - 0.028;
      const bW = 0.55 + (rng() - 0.5) * 0.04;
      const bH = 0.21 + (rng() - 0.5) * 0.03;
      const topY = 0.185 + (rng() - 0.5) * 0.025;
      const b = buildChiseledBlock(
        bW,
        bH,
        bLen,
        0.022,
        0.01,
        i * 19 + side * 7,
        1.7,
        rng(),
        rng()
      );
      b.rotateY((rng() - 0.5) * 0.024);
      b.rotateZ((rng() - 0.5) * 0.018);
      b.translate(
        curbU + (rng() - 0.5) * 0.02,
        topY - bH * 0.5,
        curbStart + (i + 0.5) * baseStep
      );
      applyVertexColor(b, pickWarm());
      pushBridge(trimParts, b);
    }

    // Upper rugged weathered cap stones (11 staggered blocks rising 0.16..0.34m above deck y=0.055)
    const capCount = 11;
    const capStep = curbLen / capCount;
    for (let i = 0; i < capCount; i++) {
      const tSpan = i / (capCount - 1);
      const isShoulder = i === 0 || i === capCount - 1;
      // Organic rise above deck strictly within 0.16..0.34m (slightly sturdier bolster near bridge ends)
      const riseAboveDeck = isShoulder
        ? 0.28 + rng() * 0.055
        : 0.175 + Math.sin(tSpan * Math.PI * 2.2 + side) * 0.04 + rng() * 0.10;
      const clampedRise = THREE.MathUtils.clamp(riseAboveDeck, 0.16, 0.34);
      const topY = 0.055 + clampedRise;
      const capBottomY = 0.145;
      const capH = Math.max(0.11, topY - capBottomY);
      const capW = 0.51 + (rng() - 0.5) * 0.05;
      const capL = capStep - 0.03;

      const cap = buildChiseledBlock(
        capW,
        capH,
        capL,
        0.026,
        0.014,
        i * 43 + side * 13 + 700,
        1.7,
        rng(),
        rng(),
        true
      );
      cap.rotateX((rng() - 0.5) * 0.032);
      cap.rotateY((rng() - 0.5) * 0.036);
      cap.rotateZ((rng() - 0.5) * 0.035);
      cap.translate(
        curbU + (rng() - 0.5) * 0.026,
        capBottomY + capH * 0.5,
        curbStart + (i + 0.5) * capStep
      );
      applyVertexColor(cap, pickWarm());
      pushBridge(trimParts, cap);
    }
  }

  // =========================================================================
  // PART 2: BRIDGE VIADUCT SUBSTRUCTURE WITH DUAL OPEN SEMICIRCULAR ARCHES
  // =========================================================================
  const subStartD = BRIDGE_START_DIST - 0.15; // 6.50 (tucks cleanly inside terrace wall)
  const subBottomY = -2.60;
  const subTopY = -0.02;
  const archCenterD = 9.72;
  const archRadius = 2.22;
  const archSpringY = -2.50; // Crown at -2.50 + 2.22 = -0.28 for crisp ref0 visibility!
  const archLeftD = archCenterD - archRadius; // 7.50
  const archRightD = archCenterD + archRadius; // 11.94

  const outerArchD = 14.35;
  const outerArchR = 1.05;
  const outerArchSpringY = -1.47; // Crown at -0.42
  const outerLeftD = outerArchD - outerArchR; // 13.30
  const outerRightD = outerArchD + outerArchR; // 15.40

  // 2A) Manifold Extruded Viaduct Spandrels + Dual Open Semicircular Arch Tunnels
  const subShape = new THREE.Shape();
  subShape.moveTo(subStartD, subBottomY);
  subShape.lineTo(subStartD, subTopY);
  subShape.lineTo(bridgeEndDist, subTopY);
  subShape.lineTo(bridgeEndDist, subBottomY);
  subShape.lineTo(outerRightD, subBottomY);
  subShape.lineTo(outerRightD, outerArchSpringY);
  subShape.absarc(outerArchD, outerArchSpringY, outerArchR, 0, Math.PI, false);
  subShape.lineTo(outerLeftD, subBottomY);
  subShape.lineTo(archRightD, subBottomY);
  subShape.lineTo(archRightD, archSpringY);
  // Semicircular grand arch cutout sweeping UP over crown (9.72, -0.28)
  subShape.absarc(archCenterD, archSpringY, archRadius, 0, Math.PI, false);
  subShape.lineTo(archLeftD, subBottomY);
  subShape.closePath();

  const bodyHalfU = 1.74;
  const bodyDepth = bodyHalfU * 2 - 0.07; // Subtract 2 * bevelThickness (0.035)
  let subBodyGeo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(subShape, {
    depth: bodyDepth,
    steps: 1,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.025,
    bevelSegments: 1,
    curveSegments: 24,
  });

  subBodyGeo.translate(0, 0, -bodyDepth * 0.5);
  subBodyGeo.rotateY(-Math.PI * 0.5);
  subBodyGeo = applyBoxProjectedUVs(subBodyGeo, 1.85);
  subBodyGeo.computeVertexNormals();

  // Shade open arch tunnels airy luminous powder-slate while outer flanks get sun-bleached travertine + subtle moss drips
  const warmFlank = new THREE.Color('#DDD1BC');
  const coolTunnel = new THREE.Color('#697F9E');
  const mossDrip = new THREE.Color('#7B915E');
  const lowerShadow = new THREE.Color('#9AA7B8');
  applyVertexColor(subBodyGeo, (u, y, d, out) => {
    const rToMain = Math.hypot(d - archCenterD, y - archSpringY);
    const rToOuter = Math.hypot(d - outerArchD, y - outerArchSpringY);
    const inMainTunnel = rToMain < archRadius + 0.16 && Math.abs(u) < 1.66;
    const inOuterTunnel =
      (rToOuter < outerArchR + 0.14 || (y < outerArchSpringY && d > outerLeftD - 0.08 && d < outerRightD + 0.08)) &&
      Math.abs(u) < 1.66;
    if (inMainTunnel || inOuterTunnel) {
      const depthFactor = THREE.MathUtils.clamp((1.66 - Math.abs(u)) / 0.9, 0, 1);
      out.copy(warmFlank).lerp(coolTunnel, 0.45 + depthFactor * 0.50);
    } else {
      const lowMix = THREE.MathUtils.clamp((-1.85 - y) / 0.8, 0, 1) * 0.24;
      const corniceDrip =
        THREE.MathUtils.clamp((y + 0.48) / 0.42, 0, 1) *
        THREE.MathUtils.clamp(Math.sin(d * 5.2 + u * 2.1) * 0.5 + 0.5, 0, 1) *
        0.38;
      out.copy(warmFlank).lerp(lowerShadow, lowMix).lerp(mossDrip, corniceDrip);
    }
  });
  pushBridge(subParts, subBodyGeo);

  // 2B) Stepped Pier Plinth Footings & Middle/End Abutment Buttress Pilasters
  const pierButtresses: Array<[number, number, number, number]> = [
    // [dCenter, dLen, yBottom, yTop]
    [7.05, 0.78, -2.60, -2.26], // Inner arch springer footing
    [12.62, 1.12, -2.60, -2.26], // Middle pier footing
    [12.62, 0.68, -2.30, -0.15], // Middle pier pilaster
    [15.95, 0.78, -2.60, -2.26], // Outer end pier footing
    [16.05, 0.66, -2.30, -0.15], // End corner buttress pilaster
  ];
  for (const [dC, dL, y0, y1] of pierButtresses) {
    const pGeo = buildChiseledBlock(
      bodyHalfU * 2 + 0.16,
      y1 - y0,
      dL,
      0.025,
      0.008,
      dC * 11,
      1.75,
      rng(),
      rng()
    );
    pGeo.translate(0, (y0 + y1) * 0.5, dC);
    applyVertexColor(pGeo, pickWarm());
    pushBridge(trimParts, pGeo);
  }

  // Companion Outer Open Viaduct Arch Trim: Impost Capitals & Radial Beveled Voussoirs + Keystone (d = 14.35)
  for (const side of [-1, 1]) {
    for (const jSign of [-1, 1]) {
      const impD = outerArchD + jSign * (outerArchR + 0.13);
      const impCap = buildChiseledBlock(
        0.22,
        0.11,
        0.34,
        0.016,
        0.004,
        jSign * 61 + side * 23,
        1.7,
        rng(),
        rng()
      );
      impCap.translate(side * 1.77, outerArchSpringY - 0.055, impD);
      applyVertexColor(impCap, '#E2D6BE');
      pushBridge(trimParts, impCap);
    }

    const segs = 9;
    const step = Math.PI / segs;
    for (let s = 0; s < segs; s++) {
      const isOuterKey = s === 4;
      const gap = isOuterKey ? 0.008 : 0.012;
      const a0 = s * step + gap;
      const a1 = (s + 1) * step - gap;
      const proj = isOuterKey ? 0.14 : 0.09;
      const uIn = side > 0 ? bodyHalfU - 0.10 : -(bodyHalfU + proj);
      const uOut = side > 0 ? bodyHalfU + proj : -(bodyHalfU - 0.10);
      const vGeo = buildArchVoussoir(
        outerArchD,
        outerArchSpringY,
        outerArchR - 0.03,
        isOuterKey ? outerArchR + 0.28 : outerArchR + 0.21,
        a0,
        a1,
        uIn,
        uOut,
        isOuterKey ? 0.022 : 0.016,
        1.7,
        s * 0.14
      );
      applyVertexColor(vGeo, isOuterKey ? '#E8DEC9' : pickWarm());
      pushBridge(trimParts, vGeo);
    }
  }

  // 2C) Bridge Flank Cornice Stringcourse Molding under parapet curbs (y = -0.15 .. -0.02)
  for (const side of [-1, 1]) {
    const cornice = buildChiseledBlock(
      0.18,
      0.13,
      BRIDGE_LENGTH - 0.10,
      0.018,
      0.004,
      side * 97,
      1.7,
      rng(),
      rng()
    );
    cornice.translate(side * (bodyHalfU + 0.06), -0.085, BRIDGE_START_DIST + BRIDGE_LENGTH * 0.5);
    applyVertexColor(cornice, '#E2D6BE');
    pushBridge(trimParts, cornice);
  }

  // 2D) Radial Beveled Stone Voussoirs & Crisp Keystone framing the Grand Open Viaduct Arch (BOTH sides!)
  const voussoirCount = 15;
  const vStep = Math.PI / voussoirCount;
  for (const side of [-1, 1]) {
    for (let i = 0; i < voussoirCount; i++) {
      const isKeystone = i === 7;
      const gap = isKeystone ? 0.008 : 0.012;
      const a0 = i * vStep + gap;
      const a1 = (i + 1) * vStep - gap;
      const rIn = isKeystone ? archRadius - 0.06 : archRadius - 0.03;
      const rOut = isKeystone ? archRadius + 0.33 : archRadius + 0.25 + (i % 2 === 0 ? 0.025 : 0.0);
      const proj = isKeystone ? 0.17 : 0.10;
      const uMin = side > 0 ? bodyHalfU - 0.12 : -(bodyHalfU + proj);
      const uMax = side > 0 ? bodyHalfU + proj : -(bodyHalfU - 0.12);

      const vGeo = buildArchVoussoir(
        archCenterD,
        archSpringY,
        rIn,
        rOut,
        a0,
        a1,
        uMin,
        uMax,
        isKeystone ? 0.026 : 0.020,
        1.7,
        i * 0.17 + side * 0.3
      );
      applyVertexColor(vGeo, isKeystone ? '#E8DEC9' : pickWarm());
      pushBridge(trimParts, vGeo);
    }
  }

  // 2E) Bridge-to-Terrace Shoulder Filler Blocks (sealing the ±18deg blind-arcade junction solid!)
  for (const side of [-1, 1]) {
    const filler = buildChiseledBlock(
      0.56,
      2.30,
      0.66,
      0.02,
      0.005,
      side * 211,
      1.85,
      rng(),
      rng()
    );
    filler.translate(side * 1.92, -1.30, 6.62);
    applyVertexColor(filler, '#D2C5AA');
    pushBridge(subParts, filler);
  }

  // =========================================================================
  // PART 3: ARCHITECTURAL BLIND-ARCADE TERRACE RETAINING WALL (y = -0.05..-2.45)
  // =========================================================================
  // 20 slots around 360deg; omit slots 0 & 19 (bridge opening), leaving 18 continuous blind-arch bays
  const halfBayArc = WALL_REF_RADIUS * BAY_ANGLE * 0.5; // ~1.085m at r = 6.91
  const pierHalfW = 0.285;
  const bayArchR = 0.79;
  const baySpringY = -1.26;
  const wallTopY = -0.06;
  const wallBottomY = -2.45;
  const spandrelInnerR = 6.60;
  const spandrelOuterR = 6.88;

  // 3A) 18 Curved Blind-Arch Bays (spandrel wall + dark-indigo niche backing + raised archivolt hood + upper cornice)
  for (let k = 1; k <= 18; k++) {
    const centerAngle = BRIDGE_ANGLE + (k + 0.5) * BAY_ANGLE;
    const uSeed = (k * 0.37) % 1;

    // 1. Spandrel arch wall (solid from y = -1.26..wallTopY with semicircular arch cutout, plus vertical side cheeks down to -2.45)
    const bayShape = new THREE.Shape();
    bayShape.moveTo(-halfBayArc, wallBottomY);
    // Subdivide top horizontal span so cylindrical bending hugs circular terrace tightly
    const topSegs = 4;
    bayShape.lineTo(-halfBayArc, wallTopY);
    for (let t = 1; t <= topSegs; t++) {
      const tx = -halfBayArc + (t / topSegs) * (halfBayArc * 2);
      bayShape.lineTo(tx, wallTopY);
    }
    bayShape.lineTo(halfBayArc, wallBottomY);
    bayShape.lineTo(bayArchR, wallBottomY);
    bayShape.lineTo(bayArchR, baySpringY);
    bayShape.absarc(0, baySpringY, bayArchR, 0, Math.PI, false);
    bayShape.lineTo(-bayArchR, wallBottomY);
    bayShape.closePath();

    const spandrelDepth = spandrelOuterR - spandrelInnerR;
    let spandrelGeo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(bayShape, {
      depth: spandrelDepth,
      steps: 1,
      bevelEnabled: false,
      curveSegments: 10,
    });
    const spNonIdx = spandrelGeo.index !== null ? spandrelGeo.toNonIndexed() : spandrelGeo;
    spandrelGeo.dispose();
    spandrelGeo = spNonIdx;
    spandrelGeo.translate(0, 0, spandrelInnerR);
    spandrelGeo = applyBoxProjectedUVs(spandrelGeo, 1.85, uSeed, 0.1);
    spandrelGeo.computeVertexNormals();

    // Shade inner arch soffit airy powder-slate and add subtle weathered mossy mortar drips beneath cornice
    const warmWall = new THREE.Color('#DDD1BC');
    const coolSoffit = new THREE.Color('#697F9E');
    const wallMoss = new THREE.Color('#7B915E');
    applyVertexColor(spandrelGeo, (vx, vy, vz, out) => {
      const rFromArch = Math.hypot(vx, vy - baySpringY);
      const isRecessedSoffit = vz < spandrelOuterR - 0.05 && (rFromArch < bayArchR + 0.04 || vy < baySpringY);
      if (isRecessedSoffit) {
        const depthT = THREE.MathUtils.clamp((spandrelOuterR - vz) / spandrelDepth, 0, 1);
        out.copy(warmWall).lerp(coolSoffit, 0.45 + depthT * 0.50);
      } else {
        const mossPatch =
          THREE.MathUtils.clamp((vy + 0.62) / 0.40, 0, 1) *
          THREE.MathUtils.clamp(Math.sin(vx * 6.8 + k * 1.9) * 0.5 + 0.5, 0, 1) *
          0.32;
        out.copy(warmWall).lerp(wallMoss, mossPatch);
      }
    });
    bendBayOntoCylinder(spandrelGeo, centerAngle, WALL_REF_RADIUS);
    subParts.push(spandrelGeo);

    // 2. Airy luminous powder-slate textured ashlar stone alcove (#697F9E / #586E8E) — soft painted blue-grey shadows!
    const nicheGeo = buildNicheWallPatch(
      bayArchR + 0.04,
      wallBottomY,
      baySpringY + bayArchR + 0.03,
      6.61,
      6,
      3,
      1.45,
      uSeed
    );

    const nicheTop = new THREE.Color('#586E8E');
    const nicheMid = new THREE.Color('#697F9E');
    const nicheMossDrip = new THREE.Color('#63796B');
    applyVertexColor(nicheGeo, (vx, vy, _vz, out) => {
      const hoodShadow = THREE.MathUtils.clamp((vy - -1.10) / 0.70, 0, 1);
      const streak = Math.max(0, Math.sin(vx * 7.4 + k * 2.3) * 0.6 + 0.4);
      const dripBand =
        (THREE.MathUtils.clamp((-2.05 - vy) / 0.35, 0, 1) * 0.48 +
          THREE.MathUtils.clamp((vy + 1.55) / 0.35, 0, 1) * (1 - hoodShadow) * 0.28) *
        streak;
      out.copy(nicheMid).lerp(nicheTop, hoodShadow * 0.78).lerp(nicheMossDrip, dripBand);
    });
    bendBayOntoCylinder(nicheGeo, centerAngle, WALL_REF_RADIUS);
    recessParts.push(nicheGeo);

    // 3. Raised sculpted stone archivolt voussoirs & center keystone framing the recessed blind arch (9 wedges)
    const archSegs = 9;
    const aStep = Math.PI / archSegs;
    for (let s = 0; s < archSegs; s++) {
      const isCrownKey = s === 4;
      const a0 = s * aStep + (isCrownKey ? 0.008 : 0.012);
      const a1 = (s + 1) * aStep - (isCrownKey ? 0.008 : 0.012);
      const archi = buildBayArchivoltWedge(
        baySpringY,
        bayArchR - 0.025,
        bayArchR + (isCrownKey ? 0.24 : 0.195 + (s % 2 === 0 ? 0.018 : 0)),
        a0,
        a1,
        6.72,
        isCrownKey ? 7.04 : 7.01,
        isCrownKey ? 0.020 : 0.016,
        1.7,
        uSeed + s * 0.13
      );
      applyVertexColor(archi, isCrownKey ? '#E8DEC9' : pickWarm());
      bendBayOntoCylinder(archi, centerAngle, WALL_REF_RADIUS);
      trimParts.push(archi);
    }

    // 4. Molded upper cornice frieze course tucked cleanly beneath terrace rim coping (y = -0.28..-0.17)
    const corniceSeg = buildChiseledBlock(
      halfBayArc * 2 + 0.02,
      0.11,
      0.24,
      0.014,
      0.003,
      k * 23,
      1.7,
      uSeed,
      0.2
    );
    corniceSeg.translate(0, -0.225, 6.84);
    applyVertexColor(corniceSeg, '#E2D6BE');
    bendBayOntoCylinder(corniceSeg, centerAngle, WALL_REF_RADIUS);
    trimParts.push(corniceSeg);

    // 5. Recessed niche bottom stone sill plinth grounding the arch base cleanly (y = -2.45..-2.31)
    const sillGeo = buildChiseledBlock(
      bayArchR * 2,
      0.14,
      0.22,
      0.015,
      0.004,
      k * 41,
      1.7,
      uSeed,
      0.5
    );
    sillGeo.translate(0, -2.38, 6.65);
    applyVertexColor(sillGeo, '#C7BA9B');
    bendBayOntoCylinder(sillGeo, centerAngle, WALL_REF_RADIUS);
    trimParts.push(sillGeo);
  }

  // 3B) 19 Stubby Chamfered Limestone Piers with Molded Plinth Bases & Flared Impost Capitals
  for (let m = 1; m <= 19; m++) {
    const pierAngle = BRIDGE_ANGLE + m * BAY_ANGLE;
    const pSeed = (m * 0.29) % 1;
    const pierTint = pickWarm();

    // Molded pier plinth base (y = -2.45..-2.14)
    const baseGeo = buildChiseledBlock(
      pierHalfW * 2 + 0.09,
      0.31,
      0.49,
      0.024,
      0.006,
      m * 13,
      1.7,
      pSeed,
      0.1
    );
    baseGeo.translate(0, -2.295, 6.81);
    applyVertexColor(baseGeo, pierTint);
    bendBayOntoCylinder(baseGeo, pierAngle, WALL_REF_RADIUS);
    trimParts.push(baseGeo);

    // Stubby chamfered limestone pier shaft (y = -2.14..-1.42)
    const shaftGeo = buildChiseledBlock(
      pierHalfW * 2,
      0.72,
      0.41,
      0.038,
      0.008,
      m * 29 + 5,
      1.7,
      pSeed,
      0.4
    );
    shaftGeo.translate(0, -1.78, 6.79);
    applyVertexColor(shaftGeo, pierTint);
    bendBayOntoCylinder(shaftGeo, pierAngle, WALL_REF_RADIUS);
    trimParts.push(shaftGeo);

    // Molded impost necking & flared capital abacus (y = -1.42..-1.26)
    const neckGeo = buildChiseledBlock(
      pierHalfW * 2 + 0.06,
      0.06,
      0.44,
      0.014,
      0.003,
      m * 37,
      1.7,
      pSeed,
      0.7
    );
    neckGeo.translate(0, -1.39, 6.80);
    applyVertexColor(neckGeo, '#E2D6BE');
    bendBayOntoCylinder(neckGeo, pierAngle, WALL_REF_RADIUS);
    trimParts.push(neckGeo);

    const capGeo = buildChiseledBlock(
      pierHalfW * 2 + 0.13,
      0.11,
      0.49,
      0.022,
      0.005,
      m * 47,
      1.7,
      pSeed,
      0.85
    );
    capGeo.translate(0, -1.305, 6.82);
    applyVertexColor(capGeo, '#E8DEC9');
    bendBayOntoCylinder(capGeo, pierAngle, WALL_REF_RADIUS);
    trimParts.push(capGeo);
  }

  // =========================================================================
  // MERGE INTO <= 4 DRAW CALLS BY MATERIAL
  // =========================================================================
  const batches: Array<{ name: string; parts: THREE.BufferGeometry[]; mat: THREE.Material }> = [
    { name: 'ViaductBridgeFlagstones', parts: flagstoneParts, mat: flagstoneMat },
    { name: 'ViaductAshlarTrimAndCurbs', parts: trimParts, mat: ashlarTrimMat },
    { name: 'ViaductSubstructureMasonry', parts: subParts, mat: substructureStoneMat },
    { name: 'ViaductRecessedNichesAndMortar', parts: recessParts, mat: recessMat },
  ];

  const mergedGeos: THREE.BufferGeometry[] = [];
  const matsToDispose: THREE.Material[] = [
    flagstoneMat,
    ashlarTrimMat,
    substructureStoneMat,
    recessMat,
  ];

  for (const batch of batches) {
    if (batch.parts.length === 0) continue;
    const mergedGeo = mergeSculptedParts(batch.parts);
    mergedGeos.push(mergedGeo);
    const mesh = new THREE.Mesh(mergedGeo, batch.mat);
    mesh.name = batch.name;
    mesh.renderOrder = RENDER_ORDER.EXTERIOR_OPAQUE;
    mesh.castShadow = batch.mat !== flagstoneMat;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // =========================================================================
  // SURFACE-LYING VIADUCT MASONRY OIL DABS (~1,800 DABS, 1 DRAW CALL)
  // =========================================================================
  const dabPainter = createSurfaceDabPainter(
    {
      travLight: { light: '#E2D7C2', mid: '#CFC2A8', shade: '#8A9BB2', streakBoost: 1.03 },
      travMid: { light: '#DDD1BA', mid: '#C9BC9F', shade: '#8697AE', streakBoost: 1.03 },
      travWarm: { light: '#D8CCB4', mid: '#C4B699', shade: '#8091A8', streakBoost: 1.03 },
      travStone: { light: '#D2C5AC', mid: '#BEB093', shade: '#7B8CA3', streakBoost: 1.03 },
      powderSlate: { light: '#94A3B8', mid: '#7D8FA8', shade: '#63758E', streakBoost: 1.03 },
      oliveMoss: { light: '#88986C', mid: '#728458', shade: '#586644', streakBoost: 1.03 },
    },
    {
      seed: 61823,
      fogMult: 0.88,
      impastoScale: 0.34,
      linearGain: 0.72,
      minPx: [2.8, 5.2],
      maxPx: [175, 320],
      jitterAmt: 0.14,
      name: 'ViaductOilDabs',
      order: RENDER_ORDER.EXTERIOR_OPAQUE,
    }
  );

  const travPals = ['travLight', 'travMid', 'travWarm', 'travStone'] as const;
  const pickTravPal = () => travPals[Math.floor(rng() * travPals.length)];
  const bridgeRotMat = new THREE.Matrix4().extractRotation(bridgeMatrix);
  const vPos = new THREE.Vector3();
  const vNrm = new THREE.Vector3();
  const vDir = new THREE.Vector3();

  const pushBridgeStroke = (
    u: number,
    y: number,
    d: number,
    nu: number,
    ny: number,
    nd: number,
    du: number,
    dy: number,
    dd: number,
    across: number,
    along: number,
    pal: string,
    tone: number,
    height = 0.010
  ) => {
    vPos.set(u, y, d).applyMatrix4(bridgeMatrix);
    vNrm.set(nu, ny, nd).applyMatrix4(bridgeRotMat).normalize();
    vDir.set(du, dy, dd).applyMatrix4(bridgeRotMat).normalize();
    dabPainter.addStroke(vPos, vNrm, vDir, across, along, pal, Math.min(0.88, tone), height, false);
  };

  const pushBayStroke = (
    centerAngle: number,
    vx: number,
    vy: number,
    vz: number,
    nx: number,
    ny: number,
    nz: number,
    dx: number,
    dy: number,
    dz: number,
    across: number,
    along: number,
    pal: string,
    tone: number,
    height = 0.010
  ) => {
    const theta = centerAngle + vx / WALL_REF_RADIUS;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    vPos.set(TERRACE_CENTER.x + sinT * vz, vy, TERRACE_CENTER.z + cosT * vz);
    vNrm.set(nx * cosT + nz * sinT, ny, -nx * sinT + nz * cosT).normalize();
    vDir.set(dx * cosT + dz * sinT, dy, -dx * sinT + dz * cosT).normalize();
    dabPainter.addStroke(vPos, vNrm, vDir, across, along, pal, Math.min(0.88, tone), height, false);
  };

  // A) Grand & Outer Bridge Viaduct Arch Voussoirs + Flanks + Cornice (~500 strokes)
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < voussoirCount; i++) {
      const isKey = i === 7;
      const a0 = i * vStep;
      const a1 = (i + 1) * vStep;
      const rIn = isKey ? archRadius - 0.06 : archRadius - 0.03;
      const rOut = isKey ? archRadius + 0.33 : archRadius + 0.25;
      const uFace = side * (bodyHalfU + (isKey ? 0.17 : 0.10));
      const vPal = isKey ? 'travLight' : pickTravPal();
      for (let k = 0; k < 4; k++) {
        const a = THREE.MathUtils.lerp(a0 + 0.02, a1 - 0.02, rng());
        const r = THREE.MathUtils.lerp(rIn + 0.03, rOut - 0.03, rng());
        const radialGrain = k % 2 === 0;
        pushBridgeStroke(
          uFace,
          archSpringY + r * Math.sin(a),
          archCenterD + r * Math.cos(a),
          side,
          0,
          0,
          0,
          radialGrain ? Math.sin(a) : Math.cos(a),
          radialGrain ? Math.cos(a) : -Math.sin(a),
          0.11 + rng() * 0.05,
          0.22 + rng() * 0.12,
          vPal,
          0.62 + rng() * 0.36,
          0.012
        );
      }
      for (let k = 0; k < 3; k++) {
        const a = THREE.MathUtils.lerp(a0 + 0.03, a1 - 0.03, (k + 0.5) / 3);
        const uSoffit = side * (bodyHalfU - 0.04 - rng() * 0.30);
        pushBridgeStroke(
          uSoffit,
          archSpringY + rIn * Math.sin(a),
          archCenterD + rIn * Math.cos(a),
          0,
          -Math.sin(a),
          -Math.cos(a),
          1,
          0,
          0,
          0.12 + rng() * 0.06,
          0.24 + rng() * 0.12,
          k === 1 ? 'powderSlate' : vPal,
          0.56 + rng() * 0.34,
          0.012
        );
      }
    }

    // Outer open arch voussoirs (d = 14.35)
    const oStep = Math.PI / 9;
    for (let s = 0; s < 9; s++) {
      const isOuterKey = s === 4;
      const a0 = s * oStep;
      const a1 = (s + 1) * oStep;
      const rIn = outerArchR - 0.03;
      const rOut = isOuterKey ? outerArchR + 0.28 : outerArchR + 0.21;
      const uFace = side * (bodyHalfU + (isOuterKey ? 0.14 : 0.09));
      const vPal = isOuterKey ? 'travLight' : pickTravPal();
      for (let k = 0; k < 3; k++) {
        const a = THREE.MathUtils.lerp(a0 + 0.02, a1 - 0.02, rng());
        const r = THREE.MathUtils.lerp(rIn + 0.02, rOut - 0.02, rng());
        pushBridgeStroke(
          uFace,
          outerArchSpringY + r * Math.sin(a),
          outerArchD + r * Math.cos(a),
          side,
          0,
          0,
          0,
          Math.sin(a),
          Math.cos(a),
          0.09 + rng() * 0.04,
          0.18 + rng() * 0.10,
          vPal,
          0.62 + rng() * 0.34,
          0.012
        );
      }
      for (let k = 0; k < 2; k++) {
        const a = THREE.MathUtils.lerp(a0 + 0.04, a1 - 0.04, (k + 0.5) / 2);
        pushBridgeStroke(
          side * (bodyHalfU - 0.05 - rng() * 0.24),
          outerArchSpringY + rIn * Math.sin(a),
          outerArchD + rIn * Math.cos(a),
          0,
          -Math.sin(a),
          -Math.cos(a),
          1,
          0,
          0,
          0.10 + rng() * 0.05,
          0.20 + rng() * 0.10,
          'powderSlate',
          0.60 + rng() * 0.30,
          0.012
        );
      }
    }

    // Bridge spandrel flanks, cornice stringcourse & pier buttresses (~100 per side)
    let flankPlaced = 0;
    let guard = 0;
    while (flankPlaced < 60 && guard < 360) {
      guard++;
      const d = THREE.MathUtils.lerp(subStartD + 0.25, bridgeEndDist - 0.25, rng());
      const y = THREE.MathUtils.lerp(-2.35, -0.18, rng());
      if (Math.hypot(d - archCenterD, y - archSpringY) < archRadius + 0.28) continue;
      if (
        Math.hypot(d - outerArchD, y - outerArchSpringY) < outerArchR + 0.24 ||
        (y < outerArchSpringY && d > outerLeftD - 0.12 && d < outerRightD + 0.12)
      ) {
        continue;
      }
      const isMoss = y > -0.52 && rng() > 0.62;
      pushBridgeStroke(
        side * (bodyHalfU + 0.005),
        y,
        d,
        side,
        0,
        0,
        0,
        (rng() - 0.5) * 0.22,
        1,
        0.13 + rng() * 0.08,
        0.30 + rng() * 0.18,
        isMoss ? 'oliveMoss' : pickTravPal(),
        0.58 + rng() * 0.38,
        0.012
      );
      flankPlaced++;
    }

    for (let c = 0; c < 18; c++) {
      const d = THREE.MathUtils.lerp(BRIDGE_START_DIST + 0.2, bridgeEndDist - 0.2, (c + 0.5) / 18);
      pushBridgeStroke(
        side * (bodyHalfU + 0.155),
        -0.085 + (rng() - 0.5) * 0.03,
        d,
        side,
        0,
        0,
        0,
        0,
        1,
        0.09 + rng() * 0.04,
        0.34 + rng() * 0.16,
        'travLight',
        0.68 + rng() * 0.30,
        0.012
      );
    }

    for (const [dC, dL, y0, y1] of pierButtresses) {
      for (let b = 0; b < 4; b++) {
        pushBridgeStroke(
          side * (bodyHalfU + 0.085),
          THREE.MathUtils.lerp(y0 + 0.1, y1 - 0.1, (b + 0.5) / 4),
          dC + (rng() - 0.5) * dL * 0.5,
          side,
          0,
          0,
          0,
          0,
          1,
          0.12 + rng() * 0.06,
          0.28 + rng() * 0.14,
          pickTravPal(),
          0.62 + rng() * 0.34,
          0.012
        );
      }
    }
  }

  // B) Bridge Parapet Stone Courses (~520 strokes across lower base & rugged cap courses)
  const pCurbStart = 7.22;
  const pCurbEnd = bridgeEndDist - 0.02;
  const pCurbLen = pCurbEnd - pCurbStart;
  for (const side of [-1, 1] as const) {
    const curbU = side * (BRIDGE_WIDTH * 0.5 - 0.27);

    // Lower stacked base course (10 blocks x 9 strokes)
    const baseCount = 10;
    const baseStep = pCurbLen / baseCount;
    for (let i = 0; i < baseCount; i++) {
      const bD = pCurbStart + (i + 0.5) * baseStep;
      const bPal = pickTravPal();
      for (const faceSign of [-1, 1] as const) {
        const fU = curbU + faceSign * 0.275;
        for (let k = 0; k < 4; k++) {
          pushBridgeStroke(
            fU,
            0.09 + (rng() - 0.5) * 0.09,
            bD + (rng() - 0.5) * (baseStep - 0.10),
            faceSign,
            0,
            0,
            0,
            (rng() - 0.5) * 0.16,
            1,
            0.09 + rng() * 0.05,
            0.24 + rng() * 0.14,
            bPal,
            0.60 + rng() * 0.36,
            0.011
          );
        }
      }
      if (i % 2 === 0) {
        pushBridgeStroke(
          curbU + side * 0.275,
          0.16,
          bD + (rng() - 0.5) * 0.2,
          side,
          0,
          0,
          0,
          0,
          1,
          0.07 + rng() * 0.03,
          0.20 + rng() * 0.10,
          'oliveMoss',
          0.64 + rng() * 0.28,
          0.012
        );
      }
    }

    // Upper rugged cap stones (11 blocks x 15 strokes)
    const capCount = 11;
    const capStep = pCurbLen / capCount;
    for (let i = 0; i < capCount; i++) {
      const cD = pCurbStart + (i + 0.5) * capStep;
      const capPal = pickTravPal();
      const approxTopY = 0.28 + (i === 0 || i === capCount - 1 ? 0.05 : 0);
      for (let k = 0; k < 6; k++) {
        pushBridgeStroke(
          curbU + (rng() - 0.5) * 0.32,
          approxTopY,
          cD + (rng() - 0.5) * (capStep - 0.09),
          0,
          1,
          0,
          (rng() - 0.5) * 0.24,
          0,
          1,
          0.11 + rng() * 0.06,
          0.24 + rng() * 0.14,
          capPal,
          0.64 + rng() * 0.34,
          0.015
        );
      }
      for (const faceSign of [-1, 1] as const) {
        const fU = curbU + faceSign * 0.255;
        for (let k = 0; k < 4; k++) {
          pushBridgeStroke(
            fU,
            0.20 + (rng() - 0.5) * 0.08,
            cD + (rng() - 0.5) * (capStep - 0.09),
            faceSign,
            0,
            0,
            0,
            (rng() - 0.5) * 0.16,
            1,
            0.09 + rng() * 0.04,
            0.22 + rng() * 0.12,
            capPal,
            0.60 + rng() * 0.36,
            0.012
          );
        }
      }
      pushBridgeStroke(
        curbU - side * 0.18,
        approxTopY - 0.01,
        cD + (rng() - 0.5) * 0.24,
        0,
        1,
        0,
        0,
        0,
        1,
        0.07 + rng() * 0.03,
        0.20 + rng() * 0.10,
        i % 3 === 0 ? 'oliveMoss' : 'powderSlate',
        0.66 + rng() * 0.28,
        0.016
      );
    }

    // Transitional threshold curbs (5 strokes per side)
    for (let k = 0; k < 5; k++) {
      pushBridgeStroke(
        curbU + (rng() - 0.5) * 0.32,
        0.09,
        BRIDGE_START_DIST + 0.08 + rng() * 0.44,
        0,
        1,
        0,
        0,
        0,
        1,
        0.10 + rng() * 0.05,
        0.20 + rng() * 0.10,
        pickTravPal(),
        0.65 + rng() * 0.32,
        0.012
      );
    }
  }

  // C) Terrace Blind-Arcade Piers, Archivolts & Luminous Powder-Slate Alcoves (~776 strokes)
  for (let m = 1; m <= 19; m++) {
    const pierAngle = BRIDGE_ANGLE + m * BAY_ANGLE;
    const pPal = pickTravPal();
    // Plinth base (6 strokes)
    for (let k = 0; k < 6; k++) {
      const onFront = k < 4;
      const sideSign = k === 4 ? -1 : 1;
      pushBayStroke(
        pierAngle,
        onFront ? (rng() - 0.5) * 0.52 : sideSign * 0.33,
        -2.295 + (rng() - 0.5) * 0.22,
        onFront ? 7.055 : 6.81 + (rng() - 0.5) * 0.32,
        onFront ? 0 : sideSign,
        0,
        onFront ? 1 : 0,
        onFront ? 1 : 0,
        0,
        onFront ? 0 : 1,
        0.11 + rng() * 0.05,
        0.22 + rng() * 0.12,
        pPal,
        0.60 + rng() * 0.36,
        0.012
      );
    }
    // Pier shaft (8 vertical masonry strokes)
    for (let k = 0; k < 8; k++) {
      const onFront = k < 5;
      const sideSign = k % 2 === 0 ? -1 : 1;
      pushBayStroke(
        pierAngle,
        onFront ? (rng() - 0.5) * 0.44 : sideSign * 0.285,
        -1.78 + (rng() - 0.5) * 0.56,
        onFront ? 6.995 : 6.79 + (rng() - 0.5) * 0.26,
        onFront ? 0 : sideSign,
        0,
        onFront ? 1 : 0,
        0,
        1,
        0,
        0.11 + rng() * 0.05,
        0.26 + rng() * 0.14,
        pPal,
        0.62 + rng() * 0.34,
        0.012
      );
    }
    // Necking & Capital abacus (6 horizontal highlight strokes)
    for (let k = 0; k < 6; k++) {
      const onFront = k < 4;
      const sideSign = k === 4 ? -1 : 1;
      pushBayStroke(
        pierAngle,
        onFront ? (rng() - 0.5) * 0.54 : sideSign * 0.35,
        -1.32 + (rng() - 0.5) * 0.11,
        onFront ? 7.065 : 6.82 + (rng() - 0.5) * 0.30,
        onFront ? 0 : sideSign,
        0,
        onFront ? 1 : 0,
        onFront ? 1 : 0,
        0,
        onFront ? 0 : 1,
        0.10 + rng() * 0.04,
        0.22 + rng() * 0.12,
        'travLight',
        0.68 + rng() * 0.30,
        0.012
      );
    }
  }

  for (let k = 1; k <= 18; k++) {
    const centerAngle = BRIDGE_ANGLE + (k + 0.5) * BAY_ANGLE;
    // Archivolt hood voussoirs (7 strokes front + 7 strokes soffit/spandrel = 14)
    for (let s = 1; s <= 7; s++) {
      const a = (s / 8) * Math.PI;
      const rMid = bayArchR + (s === 4 ? 0.12 : 0.09);
      const ax = rMid * Math.cos(a);
      const ay = baySpringY + rMid * Math.sin(a);
      pushBayStroke(
        centerAngle,
        ax,
        ay,
        s === 4 ? 7.04 : 7.01,
        0,
        0,
        1,
        Math.cos(a),
        Math.sin(a),
        0,
        0.10 + rng() * 0.04,
        0.20 + rng() * 0.08,
        s === 4 ? 'travLight' : pickTravPal(),
        0.66 + rng() * 0.32,
        0.012
      );
      pushBayStroke(
        centerAngle,
        (bayArchR - 0.02) * Math.cos(a),
        baySpringY + (bayArchR - 0.02) * Math.sin(a),
        6.74 + rng() * 0.10,
        -Math.cos(a),
        -Math.sin(a),
        0,
        0,
        0,
        1,
        0.10 + rng() * 0.04,
        0.18 + rng() * 0.08,
        'powderSlate',
        0.68 + rng() * 0.28,
        0.011
      );
    }
    // Upper cornice frieze & spandrel wall strokes (4 per bay)
    for (let j = 0; j < 4; j++) {
      const isCornice = j < 2;
      pushBayStroke(
        centerAngle,
        (rng() - 0.5) * halfBayArc * 1.6,
        isCornice ? -0.225 : -0.45 + (rng() - 0.5) * 0.26,
        isCornice ? 6.96 : 6.885,
        0,
        0,
        1,
        1,
        0,
        0,
        0.11 + rng() * 0.05,
        0.28 + rng() * 0.14,
        !isCornice && rng() > 0.65 ? 'oliveMoss' : pickTravPal(),
        0.64 + rng() * 0.32,
        0.012
      );
    }
    // Luminous powder-slate alcove niche strokes (4 per bay)
    for (let j = 0; j < 4; j++) {
      pushBayStroke(
        centerAngle,
        (rng() - 0.5) * bayArchR * 1.35,
        THREE.MathUtils.lerp(-2.22, -0.78, (j + 0.5) / 4),
        6.615,
        0,
        0,
        1,
        j % 2 === 0 ? 1 : 0,
        j % 2 === 0 ? 0 : 1,
        0,
        0.13 + rng() * 0.06,
        0.26 + rng() * 0.12,
        'powderSlate',
        0.72 + rng() * 0.26,
        0.011
      );
    }
  }

  const viaductOilDabs = dabPainter.build();
  // Round 7: elongated grain-aligned strokes only (no oval "petal" spots on masonry)
  ((viaductOilDabs.material as THREE.ShaderMaterial).uniforms.uCells.value as THREE.Vector2).set(0, 4);
  viaductOilDabs.castShadow = false;
  viaductOilDabs.receiveShadow = false;
  group.add(viaductOilDabs);
  mergedGeos.push(viaductOilDabs.geometry);
  matsToDispose.push(viaductOilDabs.material as THREE.Material);

  return {
    group,
    update: (_dt: number, _elapsed: number) => {
      // Static sculpted stone viaduct & blind-arcade retaining foundation
    },
    dispose: () => {
      for (const g of mergedGeos) g.dispose();
      for (const m of matsToDispose) m.dispose();
    },
  };
}
