import * as THREE from 'three';
import {
  GATEWAY_PLACEMENTS,
  RENDER_ORDER,
  mergeSculptedParts,
  type AtelierModuleHandle,
  type GatewayPlacement,
} from './types';
import { ATELIER_PORTAL_SPECS, type PortalId, type WorldMapSpec } from '../../types/world';
import { createSurfaceDabPainter } from '../../engine/OilDabSystem';
import { createPainterlyMaterial, WORLD_ATMO_UNIFORMS } from '../../engine/PainterlyMaterial';
import { getPainterlyTextureBank } from '../../engine/TextureBakery';

export interface GatewayInstance {
  id: PortalId;
  index: 0 | 1 | 2;
  spec: WorldMapSpec;
  root: THREE.Group;
  hitMesh: THREE.Mesh;
  worldCenter: THREE.Vector3;
  lintelAnchor: THREE.Vector3;
  entryPoint: THREE.Vector3;
  approachPoint: THREE.Vector3;
}

export interface AtelierGatewaysHandle extends AtelierModuleHandle {
  portals: GatewayInstance[];
  setHighlightedPortal: (id: PortalId | null) => void;
}

interface CanopySpec {
  eaveHalfW: number;
  eaveY: number;
  apexY: number;
}

interface CanopySample {
  x: number;
  y: number;
  zFront: number;
  zBack: number;
  t: number;
}

// Compensating vertex colors over carvedReliefAlbedo so antique bronze inner architrave (#C49A52),
// bronze collars/bells, and pierced charcoal wrought-iron (#2D3642) merge cleanly into 1 DC.
const GOLD_RELIEF_TINT = '#D6A85E';
const BRONZE_SATIN_TINT = '#C49A52';
const IRON_SATIN_TINT = '#364150';

function evalOgeeCanopy(uHalf: number, canopy: CanopySpec): CanopySample {
  const t = Math.min(1, Math.abs(uHalf));
  // Broad Art Nouveau cupola-ogee profile hugging the semicircular arch cleanly, flaring to upturned eaves
  const dome = Math.pow(Math.cos(t * Math.PI * 0.5), 0.85);
  const curl = Math.pow(Math.max(0, t - 0.62) / 0.38, 2.0) * 0.16;
  const y = canopy.eaveY + (canopy.apexY - canopy.eaveY) * dome + curl;
  const x = uHalf * canopy.eaveHalfW;
  const zFront = 0.62 - 0.10 * t;
  const zBack = -0.46 + 0.06 * t;
  return { x, y, zFront, zBack, t };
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

function prepFlatMetalPart(geo: THREE.BufferGeometry, tintHex: string): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv');
  if (uv) {
    // Sample strictly inside the uncarved flat band across the v=0/1 seam so normals stay smooth
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, 0.25, 0.0);
    }
    uv.needsUpdate = true;
  }
  return tintGeometry(geo, tintHex);
}

function addFxAttributes(
  geo: THREE.BufferGeometry,
  mode: number,
  center: THREE.Vector3,
  size: number
): THREE.BufferGeometry {
  const count = geo.getAttribute('position').count;
  const modes = new Float32Array(count);
  const centers = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    modes[i] = mode;
    sizes[i] = size;
    const off = i * 3;
    centers[off + 0] = center.x;
    centers[off + 1] = center.y;
    centers[off + 2] = center.z;
  }
  geo.setAttribute('aFxMode', new THREE.BufferAttribute(modes, 1));
  geo.setAttribute('aFxCenter', new THREE.BufferAttribute(centers, 3));
  geo.setAttribute('aFxSize', new THREE.BufferAttribute(sizes, 1));
  return geo;
}

function makeWorldUVBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  uvScale = 0.58,
  colorHex?: string
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    if (nx > 0.5) {
      uv.setXY(i, (pz + d * 0.5) * uvScale, (py + h * 0.5) * uvScale);
    } else if (ny > 0.5) {
      uv.setXY(i, (px + w * 0.5) * uvScale, (pz + d * 0.5) * uvScale);
    } else {
      uv.setXY(i, (px + w * 0.5) * uvScale, (py + h * 0.5) * uvScale);
    }
  }
  uv.needsUpdate = true;
  if (colorHex) tintGeometry(geo, colorHex);
  return geo.translate(x, y, z);
}

function makeFlutedOakBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  fluteSpan = 1.0,
  grainAxis: 'x' | 'y' | 'z' = 'y',
  colorHex?: string
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    if (grainAxis === 'y') {
      if (nx > 0.5) {
        uv.setXY(i, ((pz + d * 0.5) / Math.max(0.05, d)) * fluteSpan, (py + h * 0.5) * 0.45);
      } else if (ny > 0.5) {
        uv.setXY(i, ((px + w * 0.5) / Math.max(0.05, w)) * fluteSpan, (pz + d * 0.5) * 0.45);
      } else {
        uv.setXY(i, ((px + w * 0.5) / Math.max(0.05, w)) * fluteSpan, (py + h * 0.5) * 0.45);
      }
    } else if (grainAxis === 'x') {
      uv.setXY(i, (ny > 0.5 ? pz + d * 0.5 : py + h * 0.5) * 0.85, (px + w * 0.5) * 0.48);
    } else {
      uv.setXY(i, (nx > 0.5 ? py + h * 0.5 : px + w * 0.5) * 0.85, (pz + d * 0.5) * 0.48);
    }
  }
  uv.needsUpdate = true;
  if (colorHex) tintGeometry(geo, colorHex);
  return geo.translate(x, y, z);
}

function makeExtrudedArchBand(
  innerR: number,
  outerR: number,
  jambH: number,
  depth: number,
  zCenter: number,
  bevelSize: number,
  curveSegments = 24,
  mapCarvedFrieze = true
): THREE.BufferGeometry {
  const rIn = innerR + bevelSize;
  const rOut = outerR - bevelSize;
  const shape = new THREE.Shape();
  shape.moveTo(-rOut, 0);
  shape.lineTo(-rOut, jambH);
  shape.absarc(0, jambH, rOut, Math.PI, 0, true);
  shape.lineTo(rOut, 0);
  shape.lineTo(rIn, 0);
  shape.lineTo(rIn, jambH);
  shape.absarc(0, jambH, rIn, 0, Math.PI, false);
  shape.lineTo(-rIn, 0);
  shape.closePath();

  const coreDepth = Math.max(0.01, depth - bevelSize * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: bevelSize > 0,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: 1,
    curveSegments,
  });

  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  const rMid = (innerR + outerR) * 0.5;
  const totalLen = 2 * jambH + Math.PI * rMid;
  const spanR = Math.max(0.01, outerR - innerR);
  const tileRepeats = Math.max(8, Math.round(totalLen / (spanR * 4.2) / 2) * 2);

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const nz = Math.abs(norm.getZ(i));

    let arcDist: number;
    let rLocal: number;
    if (py < jambH) {
      if (px < 0) {
        arcDist = Math.max(0, py);
        rLocal = -px;
      } else {
        arcDist = jambH + Math.PI * rMid + Math.max(0, jambH - py);
        rLocal = px;
      }
    } else {
      const theta = Math.atan2(py - jambH, px);
      const angFromLeft = THREE.MathUtils.clamp(Math.PI - theta, 0, Math.PI);
      arcDist = jambH + angFromLeft * rMid;
      rLocal = Math.hypot(px, py - jambH);
    }

    if (mapCarvedFrieze) {
      const u = (arcDist / totalLen) * tileRepeats;
      if (nz > 0.45) {
        const radialFrac = THREE.MathUtils.clamp((rLocal - innerR) / spanR, 0, 1);
        uv.setXY(i, u, 0.06 + radialFrac * 0.88);
      } else {
        uv.setXY(i, 0.25, 0.0);
      }
    } else {
      uv.setXY(i, 0.25, 0.0);
    }
  }
  uv.needsUpdate = true;
  tintGeometry(geo, mapCarvedFrieze ? GOLD_RELIEF_TINT : BRONZE_SATIN_TINT);

  return geo.translate(0, 0, zCenter - coreDepth * 0.5);
}

function makeSculptedTimberCorbel(
  side: -1 | 1,
  xInner: number,
  yBase: number,
  xOuter: number,
  yTopInner: number,
  yTopOuter: number,
  zCenter: number,
  depth: number
): THREE.BufferGeometry {
  const spanX = xOuter - xInner;
  const spanY = yTopOuter - yBase;
  const rawPts: Array<[number, number]> = [
    [xInner, yBase],
    [xInner, yTopInner],
    [xOuter + 0.05, yTopOuter + 0.01],
    [xOuter + 0.08, yTopOuter - 0.09],
    [xOuter - 0.02, yTopOuter - 0.20],
    [xInner + spanX * 0.44, yBase + spanY * 0.44],
    [xInner + 0.08, yBase + 0.04],
  ];

  const ordered = side === 1 ? rawPts : [...rawPts].reverse().map(([px, py]) => [-px, py] as [number, number]);
  const shape = new THREE.Shape();
  shape.moveTo(ordered[0][0], ordered[0][1]);
  for (let i = 1; i < ordered.length; i++) {
    shape.lineTo(ordered[i][0], ordered[i][1]);
  }
  shape.closePath();

  const bevel = 0.014;
  const coreDepth = Math.max(0.02, depth - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 10,
  });

  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getZ(i) * 1.1 + 0.5, (pos.getX(i) + pos.getY(i)) * 0.55);
  }
  uv.needsUpdate = true;
  tintGeometry(geo, '#F5EBDC');
  return geo.translate(0, 0, zCenter - coreDepth * 0.5);
}

function makeTube(
  points: Array<[number, number, number]>,
  radius: number,
  tubularSegments = 14,
  radialSegments = 5
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  return new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
}

function makeSpiralScroll(
  cx: number,
  cy: number,
  cz: number,
  rStart: number,
  rEnd: number,
  turns: number,
  dir: -1 | 1,
  startAngle: number,
  tubeRadius: number,
  segments = 14
): THREE.BufferGeometry {
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = startAngle + dir * t * turns * Math.PI * 2;
    const r = THREE.MathUtils.lerp(rStart, rEnd, t);
    pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, cz]);
  }
  return makeTube(pts, tubeRadius, segments, 4);
}

function buildQuadGrid(
  cols: number,
  rows: number,
  evalVertex: (ic: number, ir: number) => { pos: [number, number, number]; uv: [number, number] },
  flipWinding = false
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const v = evalVertex(c, r);
      positions.push(v.pos[0], v.pos[1], v.pos[2]);
      uvs.push(v.uv[0], v.uv[1]);
    }
  }

  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * stride + c;
      const b = a + 1;
      const d = (r + 1) * stride + c;
      const e = d + 1;
      if (!flipWinding) {
        indices.push(a, d, b, b, d, e);
      } else {
        indices.push(a, b, d, b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildOgeeCopperCanopyParts(
  canopy: CanopySpec,
  copperParts: THREE.BufferGeometry[],
  metalParts: THREE.BufferGeometry[],
  oakParts: THREE.BufferGeometry[]
): void {
  const thick = 0.068;
  const nSlope = 14;
  const nDepth = 3;
  const uvDepthScale = 0.72;
  const uvSlopeScale = 0.92;

  for (const side of [-1, 1] as const) {
    const sampleAt = (ic: number, ir: number) => {
      const t = ic / nSlope;
      const uHalf = side * t;
      const s = evalOgeeCanopy(uHalf, canopy);
      const zFrac = ir / nDepth;
      const z = THREE.MathUtils.lerp(s.zBack, s.zFront, zFrac);
      return { s, z, zFrac, t };
    };

    copperParts.push(
      buildQuadGrid(
        nSlope,
        nDepth,
        (ic, ir) => {
          const { s, z, zFrac, t } = sampleAt(ic, ir);
          return { pos: [s.x, s.y, z], uv: [zFrac * uvDepthScale, t * uvSlopeScale] };
        },
        side === -1
      )
    );

    copperParts.push(
      buildQuadGrid(
        nSlope,
        nDepth,
        (ic, ir) => {
          const { s, z, zFrac, t } = sampleAt(ic, ir);
          return { pos: [s.x, s.y - thick, z], uv: [zFrac * uvDepthScale, t * uvSlopeScale] };
        },
        side === 1
      )
    );

    for (const isFront of [true, false]) {
      copperParts.push(
        buildQuadGrid(
          nSlope,
          1,
          (ic, ir) => {
            const t = ic / nSlope;
            const s = evalOgeeCanopy(side * t, canopy);
            const z = isFront ? s.zFront : s.zBack;
            const y = ir === 0 ? s.y : s.y - thick;
            return { pos: [s.x, y, z], uv: [t * 0.9, ir * 0.12] };
          },
          isFront ? side === -1 : side === 1
        )
      );
    }

    copperParts.push(
      buildQuadGrid(
        nDepth,
        1,
        (ic, ir) => {
          const zFrac = ic / nDepth;
          const s = evalOgeeCanopy(side, canopy);
          const z = THREE.MathUtils.lerp(s.zBack, s.zFront, zFrac);
          const y = ir === 0 ? s.y : s.y - thick;
          return { pos: [s.x, y, z], uv: [zFrac * 0.6, ir * 0.12] };
        },
        side === 1
      )
    );

    for (const zFrac of [0.11, 0.31, 0.51, 0.71, 0.90]) {
      const seamPts: Array<[number, number, number]> = [];
      for (let i = 0; i <= 8; i++) {
        const t = THREE.MathUtils.lerp(0.03, 0.985, i / 8);
        const s = evalOgeeCanopy(side * t, canopy);
        const z = THREE.MathUtils.lerp(s.zBack, s.zFront, zFrac);
        seamPts.push([s.x, s.y + 0.012, z]);
      }
      copperParts.push(makeTube(seamPts, 0.016, 10, 4));
    }

    for (const zRafter of [-0.30, -0.09, 0.12, 0.33, 0.50]) {
      const rafterPts: Array<[number, number, number]> = [];
      for (let i = 0; i <= 6; i++) {
        const t = THREE.MathUtils.lerp(0.24, 0.97, i / 6);
        const s = evalOgeeCanopy(side * t, canopy);
        rafterPts.push([s.x, s.y - thick - 0.022, zRafter]);
      }
      oakParts.push(tintGeometry(makeTube(rafterPts, 0.032, 8, 4), '#DFD3C5'));
    }

    const eaveEdge = evalOgeeCanopy(side, canopy);
    metalParts.push(
      prepFlatMetalPart(
        new THREE.SphereGeometry(0.044, 7, 5).translate(eaveEdge.x, eaveEdge.y - thick * 0.3, eaveEdge.zFront + 0.015),
        BRONZE_SATIN_TINT
      )
    );
  }

  const ridgeFront = evalOgeeCanopy(0, canopy);
  metalParts.push(
    prepFlatMetalPart(
      new THREE.CylinderGeometry(0.042, 0.048, ridgeFront.zFront - ridgeFront.zBack + 0.08, 6)
        .rotateX(Math.PI * 0.5)
        .translate(0, canopy.apexY + 0.02, (ridgeFront.zFront + ridgeFront.zBack) * 0.5),
      BRONZE_SATIN_TINT
    )
  );
  metalParts.push(
    prepFlatMetalPart(
      new THREE.SphereGeometry(0.052, 7, 5).translate(0, canopy.apexY + 0.02, ridgeFront.zFront + 0.04),
      BRONZE_SATIN_TINT
    )
  );

  for (const isFront of [true, false]) {
    const trimPts: Array<[number, number, number]> = [];
    for (let i = 0; i <= 16; i++) {
      const uHalf = THREE.MathUtils.lerp(-1, 1, i / 16);
      const s = evalOgeeCanopy(uHalf, canopy);
      trimPts.push([s.x, s.y - thick * 0.35, isFront ? s.zFront + 0.014 : s.zBack - 0.014]);
    }
    metalParts.push(prepFlatMetalPart(makeTube(trimPts, 0.024, 18, 5), BRONZE_SATIN_TINT));
  }
}

function buildSpandrelFiligree(
  cfg: GatewayPlacement,
  canopy: CanopySpec,
  metalParts: THREE.BufferGeometry[]
): void {
  const archOuterR = cfg.innerHalfW + 0.132;
  const yArchOuter = (xAbs: number) =>
    xAbs < archOuterR ? cfg.jambH + Math.sqrt(Math.max(0, archOuterR * archOuterR - xAbs * xAbs)) : cfg.jambH;
  const ySoffit = (xAbs: number) => evalOgeeCanopy(xAbs / canopy.eaveHalfW, canopy).y - 0.072;
  const zFiligree = 0.17;
  const addIron = (g: THREE.BufferGeometry) => metalParts.push(prepFlatMetalPart(g, IRON_SATIN_TINT));
  const addBronze = (g: THREE.BufferGeometry) => metalParts.push(prepFlatMetalPart(g, BRONZE_SATIN_TINT));

  for (const side of [-1, 1] as const) {
    // 1) Primary sweeping whiplash S-scroll spanning the full spandrel shoulder into the arch crown
    const xA = cfg.innerHalfW + 0.36;
    const xB = cfg.innerHalfW + 0.16;
    const xC = cfg.innerHalfW - 0.12;
    const xD = cfg.innerHalfW - 0.48;
    const xE = cfg.innerHalfW - 0.68;

    addIron(
      makeTube(
        [
          [side * xA, THREE.MathUtils.lerp(cfg.jambH + 0.24, ySoffit(xA), 0.24), zFiligree],
          [side * xB, THREE.MathUtils.lerp(yArchOuter(xB), ySoffit(xB), 0.76), zFiligree],
          [side * xC, THREE.MathUtils.lerp(yArchOuter(xC), ySoffit(xC), 0.72), zFiligree],
          [side * xD, THREE.MathUtils.lerp(yArchOuter(xD), ySoffit(xD), 0.45), zFiligree],
          [side * xE, THREE.MathUtils.lerp(yArchOuter(xE), ySoffit(xE), 0.36), zFiligree],
        ],
        0.017,
        16,
        5
      )
    );

    // 2) Lower arch-hugging scroll rib joining the outer pier to the middle tympanum
    const xL0 = cfg.innerHalfW + 0.30;
    const xL1 = cfg.innerHalfW + 0.02;
    const xL2 = cfg.innerHalfW - 0.26;
    addIron(
      makeTube(
        [
          [side * xL0, THREE.MathUtils.lerp(cfg.jambH + 0.18, ySoffit(xL0), 0.16), zFiligree],
          [side * xL1, THREE.MathUtils.lerp(yArchOuter(xL1), ySoffit(xL1), 0.24), zFiligree],
          [side * xL2, THREE.MathUtils.lerp(yArchOuter(xL2), ySoffit(xL2), 0.52), zFiligree],
        ],
        0.014,
        10,
        4
      )
    );

    // 3) Corner pierced Art Nouveau filigree medallion (3-lobe inner rings + bronze boss)
    const xMed = cfg.innerHalfW + 0.08;
    const yLo = yArchOuter(xMed);
    const yHi = ySoffit(xMed);
    const medY = THREE.MathUtils.lerp(yLo, yHi, 0.50);
    const medR = Math.min(0.145, Math.max(0.08, (yHi - yLo) * 0.36));
    addIron(new THREE.TorusGeometry(medR, 0.015, 5, 16).translate(side * xMed, medY, zFiligree));
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + (side < 0 ? 0.35 : -0.35);
      addIron(
        new THREE.TorusGeometry(medR * 0.38, 0.010, 4, 10).translate(
          side * xMed + Math.cos(a) * medR * 0.48,
          medY + Math.sin(a) * medR * 0.48,
          zFiligree
        )
      );
    }
    addBronze(new THREE.SphereGeometry(0.028, 6, 5).translate(side * xMed, medY, zFiligree + 0.01));

    // 4) Secondary upper teardrop/ring medallion bridging toward the keystone
    const xSub = cfg.innerHalfW - 0.32;
    const ySubLo = yArchOuter(xSub);
    const ySubHi = ySoffit(xSub);
    if (ySubHi - ySubLo > 0.16) {
      const subY = THREE.MathUtils.lerp(ySubLo, ySubHi, 0.52);
      const subR = Math.min(0.095, (ySubHi - ySubLo) * 0.33);
      addIron(new THREE.TorusGeometry(subR, 0.013, 5, 14).translate(side * xSub, subY, zFiligree));
      addBronze(new THREE.SphereGeometry(0.020, 6, 5).translate(side * xSub, subY, zFiligree + 0.008));
    }

    // 5) Spiral volute curling neatly into the outer eave bracket
    const eaveScrollX = canopy.eaveHalfW - 0.25;
    const eaveScrollY = ySoffit(eaveScrollX) - 0.08;
    addIron(makeSpiralScroll(side * eaveScrollX, eaveScrollY, zFiligree, 0.135, 0.030, 1.1, side, side > 0 ? 0 : Math.PI, 0.013, 11));
  }
}

function buildWindChimeBell(
  x: number,
  y: number,
  z: number,
  dropLen: number,
  metalParts: THREE.BufferGeometry[]
) {
  metalParts.push(
    prepFlatMetalPart(
      new THREE.CylinderGeometry(0.008, 0.008, dropLen, 4).translate(x, y - dropLen * 0.5, z),
      IRON_SATIN_TINT
    )
  );
  const bellPts = [
    new THREE.Vector2(0.004, 0.09),
    new THREE.Vector2(0.026, 0.085),
    new THREE.Vector2(0.036, 0.055),
    new THREE.Vector2(0.044, 0.02),
    new THREE.Vector2(0.058, 0.0),
    new THREE.Vector2(0.042, 0.006),
  ];
  const bellTopY = y - dropLen - 0.09;
  metalParts.push(prepFlatMetalPart(new THREE.LatheGeometry(bellPts, 10).translate(x, bellTopY, z), BRONZE_SATIN_TINT));
  metalParts.push(prepFlatMetalPart(new THREE.SphereGeometry(0.014, 5, 4).translate(x, bellTopY - 0.028, z), BRONZE_SATIN_TINT));
}

function buildPortalFinial(
  cfg: GatewayPlacement,
  canopy: CanopySpec,
  metalParts: THREE.BufferGeometry[]
): number {
  const zPeak = 0.22;
  const baseY = canopy.apexY + 0.02;
  const addIron = (g: THREE.BufferGeometry) => metalParts.push(prepFlatMetalPart(g, IRON_SATIN_TINT));
  const addBronze = (g: THREE.BufferGeometry) => metalParts.push(prepFlatMetalPart(g, BRONZE_SATIN_TINT));
  const addGold = (g: THREE.BufferGeometry) => metalParts.push(prepFlatMetalPart(g, GOLD_RELIEF_TINT));

  // Shared sculpted bronze ridge socket pedestal
  addBronze(new THREE.CylinderGeometry(0.055, 0.088, 0.09, 8).translate(0, baseY + 0.045, zPeak));

  if (cfg.id === 'left_tbd') {
    // Symmetrical Art Nouveau curling fern-lily forged-iron crest
    for (const side of [-1, 1] as const) {
      addIron(
        makeTube(
          [
            [0, baseY + 0.07, zPeak],
            [side * 0.095, baseY + 0.22, zPeak],
            [side * 0.085, baseY + 0.39, zPeak],
            [0, baseY + 0.54, zPeak],
          ],
          0.016,
          12,
          5
        )
      );
      addIron(
        makeTube(
          [
            [side * 0.03, baseY + 0.08, zPeak],
            [side * 0.17, baseY + 0.14, zPeak],
            [side * 0.26, baseY + 0.25, zPeak],
            [side * 0.21, baseY + 0.34, zPeak],
            [side * 0.14, baseY + 0.28, zPeak],
          ],
          0.014,
          14,
          4
        )
      );
      addBronze(new THREE.SphereGeometry(0.022, 6, 5).translate(side * 0.16, baseY + 0.28, zPeak));

      // Symmetrical hanging bronze wind-chime bells tucked cleanly beneath upturned copper eave tips
      const eave = evalOgeeCanopy(side, canopy);
      buildWindChimeBell(side * (canopy.eaveHalfW - 0.09), eave.y - 0.07, eave.zFront - 0.04, 0.12, metalParts);
    }
    addIron(new THREE.CylinderGeometry(0.011, 0.013, 0.52, 5).translate(0, baseY + 0.33, zPeak));
    addGold(new THREE.SphereGeometry(0.036, 7, 5).scale(0.85, 1.25, 0.65).translate(0, baseY + 0.29, zPeak));
    addBronze(new THREE.SphereGeometry(0.026, 6, 5).translate(0, baseY + 0.59, zPeak));

    return baseY + 0.63;
  }

  if (cfg.id === 'center_tbd') {
    // Balanced Art Nouveau compass / sun-dial ring crest matching concept_atelier_v3
    const cy = baseY + 0.31;
    addIron(new THREE.CylinderGeometry(0.015, 0.018, 0.12, 5).translate(0, baseY + 0.10, zPeak));
    addIron(new THREE.TorusGeometry(0.195, 0.018, 5, 20).translate(0, cy, zPeak));
    addBronze(new THREE.TorusGeometry(0.105, 0.013, 5, 16).translate(0, cy, zPeak));
    addGold(new THREE.CylinderGeometry(0.058, 0.058, 0.034, 12).rotateX(Math.PI * 0.5).translate(0, cy, zPeak));

    addIron(makeSpiralScroll(-0.18, baseY + 0.12, zPeak, 0.09, 0.024, 0.85, -1, 0.2, 0.012, 10));
    addIron(makeSpiralScroll(0.18, baseY + 0.12, zPeak, 0.09, 0.024, 0.85, 1, Math.PI - 0.2, 0.012, 10));

    // 8 symmetrical compass/sun-dial radial points around the full ring
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const isCardinal = i % 2 === 0;
      const len = isCardinal ? 0.16 : 0.11;
      const rx = Math.sin(a);
      const ry = Math.cos(a);
      addIron(
        new THREE.CylinderGeometry(0.008, 0.008, 0.12, 4)
          .translate(0, 0.13, 0)
          .rotateZ(-a)
          .translate(0, cy, zPeak)
      );
      const tip = new THREE.ConeGeometry(isCardinal ? 0.020 : 0.015, len, 4)
        .translate(0, len * 0.5, 0)
        .rotateZ(-a)
        .translate(rx * 0.195, cy + ry * 0.195, zPeak);
      if (isCardinal) addGold(tip);
      else addIron(tip);
    }

    return cy + 0.35;
  }

  // Right Gateway: slender symmetrical musical lyre finial matching equal-height stature (no exterior sconces!)
  const lyreBaseY = baseY + 0.06;
  addBronze(new THREE.SphereGeometry(0.036, 7, 5).translate(0, lyreBaseY + 0.06, zPeak));
  addIron(new THREE.CylinderGeometry(0.014, 0.016, 0.08, 5).translate(0, lyreBaseY + 0.02, zPeak));

  for (const side of [-1, 1] as const) {
    addIron(
      makeTube(
        [
          [side * 0.035, lyreBaseY + 0.04, zPeak],
          [side * 0.175, lyreBaseY + 0.16, zPeak],
          [side * 0.195, lyreBaseY + 0.36, zPeak],
          [side * 0.115, lyreBaseY + 0.50, zPeak],
          [side * 0.165, lyreBaseY + 0.57, zPeak],
        ],
        0.016,
        12,
        5
      )
    );
  }
  addIron(new THREE.CylinderGeometry(0.013, 0.013, 0.27, 4).rotateZ(Math.PI * 0.5).translate(0, lyreBaseY + 0.47, zPeak));
  addIron(new THREE.CylinderGeometry(0.011, 0.013, 0.11, 5).translate(0, lyreBaseY + 0.52, zPeak));
  addBronze(new THREE.SphereGeometry(0.024, 6, 5).translate(0, lyreBaseY + 0.59, zPeak));

  for (const sx of [-0.055, 0, 0.055]) {
    addGold(new THREE.CylinderGeometry(0.007, 0.007, 0.39, 4).translate(sx, lyreBaseY + 0.27, zPeak));
  }

  return lyreBaseY + 0.62;
}

function buildApertureMaskGeometry(halfW: number, jambH: number, archR: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-halfW, 0);
  shape.lineTo(-halfW, jambH);
  shape.absarc(0, jambH, archR, Math.PI, 0, true);
  shape.lineTo(halfW, 0);
  shape.closePath();
  return new THREE.ShapeGeometry(shape, 24);
}

function buildArchGlowRimGeometry(innerR: number, outerR: number, jambH: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-outerR, 0);
  shape.lineTo(-outerR, jambH);
  shape.absarc(0, jambH, outerR, Math.PI, 0, true);
  shape.lineTo(outerR, 0);
  shape.lineTo(innerR, 0);
  shape.lineTo(innerR, jambH);
  shape.absarc(0, jambH, innerR, 0, Math.PI, false);
  shape.lineTo(-innerR, 0);
  shape.closePath();
  return new THREE.ShapeGeometry(shape, 22);
}

export function createAtelierGateways(): AtelierGatewaysHandle {
  const group = new THREE.Group();
  group.name = 'ArtNouveauAtelierGateways';

  const bank = getPainterlyTextureBank();
  const geosToDispose: THREE.BufferGeometry[] = [];
  const matsToDispose: THREE.Material[] = [];

  // 1) Weathered travertine/limestone plinths & outer piers
  const ashlarMat = createPainterlyMaterial({
    color: '#F5EFE4',
    map: bank.ashlarAlbedo,
    normalMap: bank.ashlarNormal,
    normalScale: 0.68,
    roughness: 0.86,
    shadowLift: 0.76,
    sunRim: 0.16,
    highlightGlow: 0.10,
    brushStrength: 0.84,
    microDetail: 0.58,
    albedoLift: 0.22,
  });
  ashlarMat.vertexColors = true;

  // 2) Fluted warm honey-walnut oak (#8D603A) pilasters, rafters & scroll corbels
  const oakMat = createPainterlyMaterial({
    color: '#F5E8D8',
    map: bank.carvedOakAlbedo,
    normalMap: bank.carvedOakNormal,
    normalScale: 0.72,
    roughness: 0.72,
    shadowLift: 0.78,
    sunRim: 0.18,
    highlightGlow: 0.08,
    brushStrength: 0.84,
    microDetail: 0.56,
    albedoLift: 0.18,
  });
  oakMat.vertexColors = true;

  // 3) Curved verdigris-patina copper arched canopies (#509682 / #3B6F63)
  const copperMat = createPainterlyMaterial({
    color: '#E0EFEA',
    map: bank.copperRoofAlbedo,
    normalMap: bank.copperRoofNormal,
    normalScale: 0.78,
    roughness: 0.60,
    metalness: 0.24,
    shadowLift: 0.76,
    sunRim: 0.20,
    highlightGlow: 0.10,
    brushStrength: 0.78,
    microDetail: 0.52,
    albedoLift: 0.10,
  });

  // 4) Unified vertex-colored satin-metal mesh: antique bronze inner architrave (#C49A52) + pierced charcoal wrought-iron (#2D3642)
  const satinMetalMat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.carvedReliefAlbedo,
    normalMap: bank.carvedReliefNormal,
    normalScale: 0.85,
    roughness: 0.46,
    metalness: 0.35,
    shadowLift: 0.72,
    sunRim: 0.32,
    highlightGlow: 0.14,
    brushStrength: 0.52,
    microDetail: 0.40,
  });
  satinMetalMat.vertexColors = true;

  // 5) Contact AO floor skirts beneath gateway plinths & threshold steps (1 DC)
  const exteriorFxMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
    },
    vertexShader: `
      attribute float aFxMode;
      attribute vec3 aFxCenter;
      attribute float aFxSize;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      void main() {
        vec2 d = (vUv - 0.5) * 2.0;
        float dist = length(d * vec2(0.95, 1.08));
        float a = (1.0 - smoothstep(0.24, 1.0, dist)) * 0.40;
        vec3 col = pow(vec3(0.24, 0.31, 0.44), vec3(2.2));
        gl_FragColor = vec4(col * a, a);
      }
    `,
  });

  matsToDispose.push(
    ashlarMat,
    oakMat,
    copperMat,
    satinMetalMat,
    exteriorFxMat
  );

  const staticBuckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const addBucket = (mat: THREE.Material, geo: THREE.BufferGeometry, worldMatrix: THREE.Matrix4) => {
    if (!staticBuckets.has(mat)) staticBuckets.set(mat, []);
    staticBuckets.get(mat)!.push(geo.applyMatrix4(worldMatrix));
  };

  // Surface-lying grain-aligned oil-paint dab painter (~2,600 dabs across limestone, oak, and verdigris copper)
  const dabPainter = createSurfaceDabPainter(
    {
      limestoneLight: { light: '#E4D8C1', mid: '#CCC0A4', shade: '#8A9AB0', streakBoost: 1.03 },
      limestoneMid: { light: '#DFD2B8', mid: '#C6BA9D', shade: '#8494AA', streakBoost: 1.03 },
      limestoneWarm: { light: '#D8CBB0', mid: '#BFB295', shade: '#7E8EA4', streakBoost: 1.03 },
      oakHoney: { light: '#AE7F52', mid: '#8D603A', shade: '#5C4334', streakBoost: 1.04 },
      oakDeep: { light: '#A27549', mid: '#835834', shade: '#543D2F', streakBoost: 1.04 },
      copperLight: { light: '#6CB29E', mid: '#509682', shade: '#3B6F63', streakBoost: 1.04 },
      copperPatina: { light: '#63A894', mid: '#488A77', shade: '#356458', streakBoost: 1.04 },
      copperBronzeEdge: { light: '#9E825A', mid: '#7E6544', shade: '#584630', streakBoost: 1.03 },
    },
    {
      seed: 88217,
      fogMult: 0.88,
      impastoScale: 0.34,
      linearGain: 0.72,
      minPx: [2.5, 4.8],
      maxPx: [145, 270],
      jitterAmt: 0.13,
      name: 'GatewaysOilDabs',
      order: RENDER_ORDER.EXTERIOR_OPAQUE,
    }
  );

  let dabSeed = 519231;
  const dabRand = () => {
    dabSeed = (dabSeed * 1664525 + 1013904223) >>> 0;
    return dabSeed / 4294967296;
  };
  const limePals = ['limestoneLight', 'limestoneMid', 'limestoneWarm'] as const;
  const pickLime = () => limePals[Math.floor(dabRand() * limePals.length)];

  const portals: GatewayInstance[] = [];
  const hoverMeshes: Array<{ mesh: THREE.Mesh; mat: THREE.ShaderMaterial }> = [];
  const hoverWeights = [0, 0, 0];
  let highlightedId: PortalId | null = null;

  const animatedLights: Array<{
    light: THREE.PointLight;
    baseIntensity: number;
    portalIdx: number;
    phase: number;
  }> = [];

  const dummyZero = new THREE.Vector3(0, 0, 0);
  const gPos = new THREE.Vector3();
  const gNrm = new THREE.Vector3();
  const gDir = new THREE.Vector3();
  const rootRotMat = new THREE.Matrix4();

  for (const cfg of GATEWAY_PLACEMENTS) {
    const spec = ATELIER_PORTAL_SPECS.find((s) => s.id === cfg.id)!;
    const root = new THREE.Group();
    root.name = `Gateway_${cfg.id}`;
    root.position.set(...cfg.pos);
    root.rotation.y = cfg.rotY;
    root.scale.setScalar(cfg.scale);
    root.updateMatrix();
    rootRotMat.makeRotationY(cfg.rotY);

    const pushLocalDab = (
      lx: number,
      ly: number,
      lz: number,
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
      height = 0.008
    ) => {
      gPos.set(lx, ly, lz).applyMatrix4(root.matrix);
      gNrm.set(nx, ny, nz).applyMatrix4(rootRotMat).normalize();
      gDir.set(dx, dy, dz).applyMatrix4(rootRotMat).normalize();
      dabPainter.addStroke(
        gPos,
        gNrm,
        gDir,
        across * cfg.scale,
        along * cfg.scale,
        pal,
        Math.min(0.86, tone),
        Math.min(0.009, height),
        false
      );
    };

    const paintBoxSurfaceDabs = (
      w: number,
      h: number,
      d: number,
      cx: number,
      cy: number,
      cz: number,
      grainAxis: 'horizontal' | 'vertical',
      palFn: () => string,
      counts: { front: number; back: number; left: number; right: number; top: number },
      acrossRange: [number, number],
      alongRange: [number, number]
    ) => {
      const faces: Array<{
        n: number;
        nrm: [number, number, number];
        uDir: [number, number, number];
        vDir: [number, number, number];
        uSpan: number;
        vSpan: number;
        offset: [number, number, number];
        grainDir: [number, number, number];
      }> = [
        {
          n: counts.front,
          nrm: [0, 0, 1],
          uDir: [1, 0, 0],
          vDir: [0, 1, 0],
          uSpan: w,
          vSpan: h,
          offset: [0, 0, d * 0.5],
          grainDir: grainAxis === 'vertical' ? [0, 1, 0] : [1, 0, 0],
        },
        {
          n: counts.back,
          nrm: [0, 0, -1],
          uDir: [1, 0, 0],
          vDir: [0, 1, 0],
          uSpan: w,
          vSpan: h,
          offset: [0, 0, -d * 0.5],
          grainDir: grainAxis === 'vertical' ? [0, 1, 0] : [1, 0, 0],
        },
        {
          n: counts.left,
          nrm: [-1, 0, 0],
          uDir: [0, 0, 1],
          vDir: [0, 1, 0],
          uSpan: d,
          vSpan: h,
          offset: [-w * 0.5, 0, 0],
          grainDir: grainAxis === 'vertical' ? [0, 1, 0] : [0, 0, 1],
        },
        {
          n: counts.right,
          nrm: [1, 0, 0],
          uDir: [0, 0, 1],
          vDir: [0, 1, 0],
          uSpan: d,
          vSpan: h,
          offset: [w * 0.5, 0, 0],
          grainDir: grainAxis === 'vertical' ? [0, 1, 0] : [0, 0, 1],
        },
        {
          n: counts.top,
          nrm: [0, 1, 0],
          uDir: [1, 0, 0],
          vDir: [0, 0, 1],
          uSpan: w,
          vSpan: d,
          offset: [0, h * 0.5, 0],
          grainDir: [1, 0, 0],
        },
      ];
      for (const f of faces) {
        for (let k = 0; k < f.n; k++) {
          const u = (dabRand() - 0.5) * f.uSpan * 0.84;
          const v = (dabRand() - 0.5) * f.vSpan * 0.84;
          pushLocalDab(
            cx + f.offset[0] + f.uDir[0] * u + f.vDir[0] * v,
            cy + f.offset[1] + f.uDir[1] * u + f.vDir[1] * v,
            cz + f.offset[2] + f.uDir[2] * u + f.vDir[2] * v,
            f.nrm[0],
            f.nrm[1],
            f.nrm[2],
            f.grainDir[0],
            f.grainDir[1],
            f.grainDir[2],
            THREE.MathUtils.lerp(acrossRange[0], acrossRange[1], dabRand()),
            THREE.MathUtils.lerp(alongRange[0], alongRange[1], dabRand()),
            palFn(),
            0.58 + dabRand() * 0.40,
            0.010
          );
        }
      }
    };

    const ashlarLocal: THREE.BufferGeometry[] = [];
    const oakLocal: THREE.BufferGeometry[] = [];
    const copperLocal: THREE.BufferGeometry[] = [];
    const metalLocal: THREE.BufferGeometry[] = [];
    const fxLocal: THREE.BufferGeometry[] = [];

    // -------------------------------------------------------------------------
    // 1) Equal-Height Grounded Stepped Limestone Threshold, Plinths & Contact AO
    // -------------------------------------------------------------------------
    const stepHalfW = cfg.innerHalfW + 0.46;
    ashlarLocal.push(makeWorldUVBox(stepHalfW * 2, 0.072, 0.58, 0, 0.0, 0.14, 0.65, '#EAE0CC'));
    ashlarLocal.push(makeWorldUVBox(stepHalfW * 2.05, 0.056, 0.16, 0, -0.008, 0.46, 0.65, '#DDD1BC'));

    // Threshold horizontal travertine strokes (36 per gateway)
    paintBoxSurfaceDabs(
      stepHalfW * 2,
      0.072,
      0.58,
      0,
      0.0,
      0.14,
      'horizontal',
      pickLime,
      { front: 4, back: 0, left: 0, right: 0, top: 24 },
      [0.09, 0.14],
      [0.24, 0.40]
    );
    paintBoxSurfaceDabs(
      stepHalfW * 2.05,
      0.056,
      0.16,
      0,
      -0.008,
      0.46,
      'horizontal',
      pickLime,
      { front: 8, back: 0, left: 0, right: 0, top: 0 },
      [0.04, 0.06],
      [0.22, 0.36]
    );

    const plinthCenterX = cfg.innerHalfW + 0.28;
    for (const side of [-1, 1] as const) {
      const px = side * plinthCenterX;
      ashlarLocal.push(makeWorldUVBox(0.46, 0.24, 0.70, px, 0.08, 0.08, 0.62, '#DDD1BC'));
      ashlarLocal.push(makeWorldUVBox(0.40, 0.18, 0.64, px, 0.29, 0.08, 0.62, '#D2C5AA'));
      ashlarLocal.push(makeWorldUVBox(0.45, 0.08, 0.68, px, 0.42, 0.08, 0.62, '#EAE0CC'));

      // Plinth horizontal limestone strokes (54 per side = 108 per gateway)
      paintBoxSurfaceDabs(
        0.46,
        0.24,
        0.70,
        px,
        0.08,
        0.08,
        'horizontal',
        pickLime,
        { front: 6, back: 4, left: 6, right: 6, top: 2 },
        [0.06, 0.10],
        [0.18, 0.30]
      );
      paintBoxSurfaceDabs(
        0.40,
        0.18,
        0.64,
        px,
        0.29,
        0.08,
        'horizontal',
        pickLime,
        { front: 5, back: 3, left: 6, right: 6, top: 2 },
        [0.055, 0.09],
        [0.18, 0.28]
      );
      paintBoxSurfaceDabs(
        0.45,
        0.08,
        0.68,
        px,
        0.42,
        0.08,
        'horizontal',
        () => 'limestoneLight',
        { front: 2, back: 0, left: 2, right: 2, top: 2 },
        [0.045, 0.065],
        [0.18, 0.28]
      );

      const aoY = 0.034 / cfg.scale;
      const aoPlinth = new THREE.PlaneGeometry(0.96, 1.32);
      aoPlinth.rotateX(-Math.PI * 0.5);
      aoPlinth.translate(px + side * 0.02, aoY, 0.14);
      fxLocal.push(addFxAttributes(aoPlinth, 0, dummyZero, 0));
    }
    const aoStep = new THREE.PlaneGeometry(stepHalfW * 2.05, 0.85);
    aoStep.rotateX(-Math.PI * 0.5);
    aoStep.translate(0, 0.034 / cfg.scale, 0.42);
    fxLocal.push(addFxAttributes(aoStep, 0, dummyZero, 0));

    // -------------------------------------------------------------------------
    // 2) Compound Fluted Honey-Walnut Oak & Dressed-Limestone Pilasters + Collars
    // -------------------------------------------------------------------------
    const archTopY = cfg.jambH + cfg.archRadius;
    const canopy: CanopySpec = {
      eaveHalfW: cfg.innerHalfW + 0.72,
      eaveY: cfg.jambH + 0.42,
      apexY: archTopY + 0.46,
    };

    const oakShaftH = cfg.jambH - 0.14;
    const oakCenterY = 0.46 + oakShaftH * 0.5;
    const oakX = cfg.innerHalfW + 0.240;
    const outerPierX = cfg.innerHalfW + 0.405;

    for (const side of [-1, 1] as const) {
      oakLocal.push(makeFlutedOakBox(0.21, oakShaftH, 0.48, side * oakX, oakCenterY, 0.08, 1.0, 'y', '#FFFFFF'));

      // Fluted oak pilaster vertical wood-grain strokes (110 per pilaster = 220 per gateway)
      paintBoxSurfaceDabs(
        0.21,
        oakShaftH,
        0.48,
        side * oakX,
        oakCenterY,
        0.08,
        'vertical',
        () => (dabRand() > 0.35 ? 'oakHoney' : 'oakDeep'),
        {
          front: 34,
          back: 20,
          left: side > 0 ? 34 : 22,
          right: side > 0 ? 22 : 34,
          top: 0,
        },
        [0.048, 0.080],
        [0.20, 0.38]
      );

      const lowerPierH = cfg.jambH * 0.52 - 0.46;
      const lowerPierY = 0.46 + lowerPierH * 0.5;
      ashlarLocal.push(makeWorldUVBox(0.18, lowerPierH, 0.40, side * outerPierX, lowerPierY, 0.06, 0.58, '#DDD1BC'));
      const upperPierH = cfg.jambH - cfg.jambH * 0.52 + 0.22;
      const upperPierY = cfg.jambH * 0.52 + upperPierH * 0.5;
      ashlarLocal.push(makeWorldUVBox(0.15, upperPierH, 0.36, side * (outerPierX - 0.01), upperPierY, 0.06, 0.58, '#E4D8C1'));

      // Outer limestone pier horizontal strokes (78 per side = 156 per gateway)
      paintBoxSurfaceDabs(
        0.18,
        lowerPierH,
        0.40,
        side * outerPierX,
        lowerPierY,
        0.06,
        'horizontal',
        pickLime,
        {
          front: 10,
          back: 8,
          left: side > 0 ? 0 : 12,
          right: side > 0 ? 12 : 0,
          top: 0,
        },
        [0.055, 0.09],
        [0.14, 0.24]
      );
      paintBoxSurfaceDabs(
        0.15,
        upperPierH,
        0.36,
        side * (outerPierX - 0.01),
        upperPierY,
        0.06,
        'horizontal',
        pickLime,
        {
          front: 12,
          back: 10,
          left: side > 0 ? 0 : 16,
          right: side > 0 ? 16 : 0,
          top: 0,
        },
        [0.055, 0.085],
        [0.14, 0.24]
      );

      for (const collarY of [0.50, cfg.jambH * 0.52, cfg.jambH - 0.02]) {
        metalLocal.push(prepFlatMetalPart(new THREE.BoxGeometry(0.25, 0.072, 0.53).translate(side * oakX, collarY, 0.08), BRONZE_SATIN_TINT));
        metalLocal.push(prepFlatMetalPart(new THREE.BoxGeometry(0.28, 0.030, 0.56).translate(side * oakX, collarY + 0.034, 0.08), BRONZE_SATIN_TINT));
      }
      oakLocal.push(makeFlutedOakBox(0.27, 0.15, 0.54, side * oakX, cfg.jambH + 0.09, 0.08, 1.0, 'x', '#FFFFFF'));
      paintBoxSurfaceDabs(
        0.27,
        0.15,
        0.54,
        side * oakX,
        cfg.jambH + 0.09,
        0.08,
        'horizontal',
        () => 'oakHoney',
        { front: 3, back: 1, left: 2, right: 2, top: 0 },
        [0.045, 0.065],
        [0.14, 0.22]
      );

      ashlarLocal.push(makeWorldUVBox(0.32, 0.13, 0.46, side * (outerPierX - 0.02), cfg.jambH + 0.24, 0.06, 0.60, '#EAE0CC'));
      paintBoxSurfaceDabs(
        0.32,
        0.13,
        0.46,
        side * (outerPierX - 0.02),
        cfg.jambH + 0.24,
        0.06,
        'horizontal',
        () => 'limestoneLight',
        { front: 4, back: 2, left: 2, right: 2, top: 0 },
        [0.05, 0.075],
        [0.16, 0.26]
      );

      const corbelXInner = cfg.innerHalfW + 0.25;
      const corbelXOuter = cfg.innerHalfW + 0.60;
      const corbelYBase = cfg.jambH - 0.24;
      const yTopInner = evalOgeeCanopy(corbelXInner / canopy.eaveHalfW, canopy).y - 0.08;
      const yTopOuter = evalOgeeCanopy(corbelXOuter / canopy.eaveHalfW, canopy).y - 0.085;
      oakLocal.push(makeSculptedTimberCorbel(side, corbelXInner, corbelYBase, corbelXOuter, yTopInner, yTopOuter, 0.14, 0.14));

      // Timber corbel grain-aligned oil strokes (12 per corbel = 24 per gateway)
      for (let c = 0; c < 12; c++) {
        const frac = (c % 6 + 0.5) / 6;
        const onFront = c < 6;
        const cx = side * THREE.MathUtils.lerp(corbelXInner + 0.04, corbelXOuter - 0.04, frac);
        const cy = THREE.MathUtils.lerp(corbelYBase + 0.12, yTopOuter - 0.08, frac);
        pushLocalDab(
          cx,
          cy,
          onFront ? 0.21 : 0.07,
          0,
          0,
          onFront ? 1 : -1,
          side * 0.72,
          0.69,
          0,
          0.045 + dabRand() * 0.025,
          0.14 + dabRand() * 0.08,
          c % 2 === 0 ? 'oakHoney' : 'oakDeep',
          0.62 + dabRand() * 0.34,
          0.010
        );
      }

      metalLocal.push(
        prepFlatMetalPart(
          new THREE.CylinderGeometry(0.032, 0.036, 0.17, 8)
            .rotateX(Math.PI * 0.5)
            .translate(side * (corbelXOuter - 0.02), yTopOuter - 0.11, 0.14),
          BRONZE_SATIN_TINT
        )
      );
    }

    // -------------------------------------------------------------------------
    // 3) Carved Scrollwork Antique Bronze Inner Architrave (#C49A52) & Keystone
    // -------------------------------------------------------------------------
    const rebateInnerR = cfg.innerHalfW - 0.004;
    const rebateOuterR = cfg.innerHalfW + 0.048;
    metalLocal.push(makeExtrudedArchBand(rebateInnerR, rebateOuterR, cfg.jambH, 0.30, 0.05, 0.008, 22, false));
    metalLocal.push(makeExtrudedArchBand(cfg.innerHalfW + 0.034, cfg.innerHalfW + 0.130, cfg.jambH, 0.19, 0.185, 0.013, 24, true));

    const beadPts: Array<[number, number, number]> = [];
    const rBead = cfg.innerHalfW + 0.124;
    beadPts.push([-rBead, 0.04, 0.285], [-rBead, cfg.jambH, 0.285]);
    for (let i = 1; i < 16; i++) {
      const a = Math.PI * (1 - i / 16);
      beadPts.push([Math.cos(a) * rBead, cfg.jambH + Math.sin(a) * rBead, 0.285]);
    }
    beadPts.push([rBead, cfg.jambH, 0.285], [rBead, 0.04, 0.285]);
    metalLocal.push(prepFlatMetalPart(makeTube(beadPts, 0.016, 24, 5), GOLD_RELIEF_TINT));

    metalLocal.push(prepFlatMetalPart(new THREE.BoxGeometry(0.24, 0.24, 0.16).translate(0, archTopY + 0.08, 0.21), GOLD_RELIEF_TINT));
    metalLocal.push(prepFlatMetalPart(new THREE.CylinderGeometry(0.11, 0.08, 0.19, 8).rotateX(Math.PI * 0.5).translate(0, archTopY + 0.10, 0.22), GOLD_RELIEF_TINT));
    metalLocal.push(prepFlatMetalPart(new THREE.SphereGeometry(0.062, 8, 6).scale(1.0, 1.35, 0.65).translate(0, archTopY + 0.10, 0.31), BRONZE_SATIN_TINT));

    // -------------------------------------------------------------------------
    // 4) Low-Hugging Cupola-Ogee Verdigris Copper Canopy, Tympanum Filigree & Finials
    // -------------------------------------------------------------------------
    buildOgeeCopperCanopyParts(canopy, copperLocal, metalLocal, oakLocal);
    buildSpandrelFiligree(cfg, canopy, metalLocal);
    const finialTopY = buildPortalFinial(cfg, canopy, metalLocal);

    // Curved verdigris-copper canopy patina brush strokes (~305 per gateway)
    for (let k = 0; k < 200; k++) {
      const uHalf = THREE.MathUtils.lerp(-0.985, 0.985, dabRand());
      const s0 = evalOgeeCanopy(uHalf - 0.012, canopy);
      const s1 = evalOgeeCanopy(uHalf + 0.012, canopy);
      const s = evalOgeeCanopy(uHalf, canopy);
      const tx = s1.x - s0.x;
      const ty = s1.y - s0.y;
      const tLen = Math.hypot(tx, ty) || 1;
      const nrmX = -ty / tLen;
      const nrmY = tx / tLen;
      const z = THREE.MathUtils.lerp(s.zBack + 0.04, s.zFront - 0.04, dabRand());
      const isBronzeStreak = dabRand() > 0.86;
      pushLocalDab(
        s.x,
        s.y + 0.004,
        z,
        nrmX,
        nrmY,
        0,
        tx / tLen,
        ty / tLen,
        (dabRand() - 0.5) * 0.2,
        0.075 + dabRand() * 0.055,
        0.22 + dabRand() * 0.16,
        isBronzeStreak ? 'copperBronzeEdge' : dabRand() > 0.45 ? 'copperLight' : 'copperPatina',
        0.60 + dabRand() * 0.38,
        0.011
      );
    }
    for (let k = 0; k < 60; k++) {
      const uHalf = THREE.MathUtils.lerp(-0.96, 0.96, dabRand());
      const s0 = evalOgeeCanopy(uHalf - 0.012, canopy);
      const s1 = evalOgeeCanopy(uHalf + 0.012, canopy);
      const s = evalOgeeCanopy(uHalf, canopy);
      const tx = s1.x - s0.x;
      const ty = s1.y - s0.y;
      const tLen = Math.hypot(tx, ty) || 1;
      const z = THREE.MathUtils.lerp(s.zBack + 0.06, s.zFront - 0.06, dabRand());
      pushLocalDab(
        s.x,
        s.y - 0.070,
        z,
        ty / tLen,
        -tx / tLen,
        0,
        tx / tLen,
        ty / tLen,
        0,
        0.08 + dabRand() * 0.05,
        0.20 + dabRand() * 0.12,
        'copperPatina',
        0.55 + dabRand() * 0.35,
        0.010
      );
    }
    for (let k = 0; k < 45; k++) {
      const uHalf = THREE.MathUtils.lerp(-0.96, 0.96, (k + 0.5) / 45);
      const s0 = evalOgeeCanopy(uHalf - 0.012, canopy);
      const s1 = evalOgeeCanopy(uHalf + 0.012, canopy);
      const s = evalOgeeCanopy(uHalf, canopy);
      const tx = s1.x - s0.x;
      const ty = s1.y - s0.y;
      const tLen = Math.hypot(tx, ty) || 1;
      const isFront = k % 3 !== 0;
      pushLocalDab(
        s.x,
        s.y - 0.034,
        isFront ? s.zFront + 0.002 : s.zBack - 0.002,
        0,
        0,
        isFront ? 1 : -1,
        tx / tLen,
        ty / tLen,
        0,
        0.042 + dabRand() * 0.022,
        0.15 + dabRand() * 0.08,
        k % 4 === 0 ? 'copperBronzeEdge' : 'copperLight',
        0.64 + dabRand() * 0.32,
        0.009
      );
    }

    for (const geo of ashlarLocal) addBucket(ashlarMat, geo, root.matrix);
    for (const geo of oakLocal) addBucket(oakMat, geo, root.matrix);
    for (const geo of copperLocal) addBucket(copperMat, geo, root.matrix);
    for (const geo of metalLocal) addBucket(satinMetalMat, geo, root.matrix);
    for (const geo of fxLocal) addBucket(exteriorFxMat, geo, root.matrix);

    if (cfg.id === 'left_tbd') {
      const jadeLight = new THREE.PointLight('#5AEAD6', 1.45, 3.0, 1.5);
      jadeLight.position.set(0.06, 1.45, 0.24);
      jadeLight.castShadow = false;
      root.add(jadeLight);
      animatedLights.push({ light: jadeLight, baseIntensity: 1.45, portalIdx: cfg.index, phase: 0.7 });
    }

    // -------------------------------------------------------------------------
    // 5) Stencil Aperture Mask, Hover Shimmer Rim, Hit Mesh & Anchors
    // -------------------------------------------------------------------------
    const apertureMaskGeo = buildApertureMaskGeometry(cfg.innerHalfW, cfg.jambH, cfg.archRadius);
    geosToDispose.push(apertureMaskGeo);
    const maskMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      depthTest: true,
      stencilWrite: true,
      stencilRef: cfg.stencilRef,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.ReplaceStencilOp,
      side: THREE.FrontSide,
    });
    matsToDispose.push(maskMat);

    const maskMesh = new THREE.Mesh(apertureMaskGeo, maskMat);
    maskMesh.position.set(0, 0, -0.04);
    maskMesh.renderOrder = RENDER_ORDER.PORTAL_MASK;
    root.add(maskMesh);

    const rimGlowGeo = buildArchGlowRimGeometry(cfg.innerHalfW - 0.015, cfg.innerHalfW + 0.065, cfg.jambH);
    geosToDispose.push(rimGlowGeo);
    const rimGlowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color('#FFE08A').lerp(new THREE.Color(spec.spillHex), 0.35) },
        uIntensity: { value: 0.0 },
        uTime: WORLD_ATMO_UNIFORMS.uTime,
      },
      vertexShader: `
        varying vec2 vPos;
        void main() {
          vPos = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uIntensity;
        uniform float uTime;
        varying vec2 vPos;
        void main() {
          float shimmer = 0.80 + 0.20 * sin(uTime * 3.0 + vPos.y * 2.6 + vPos.x * 2.1);
          vec3 hdr = pow(max(uColor, vec3(0.0)), vec3(2.2)) * 1.65;
          gl_FragColor = vec4(hdr, clamp(uIntensity * shimmer * 0.55, 0.0, 0.85));
        }
      `,
    });
    matsToDispose.push(rimGlowMat);

    const rimGlowMesh = new THREE.Mesh(rimGlowGeo, rimGlowMat);
    rimGlowMesh.position.set(0, 0, 0.283);
    rimGlowMesh.renderOrder = RENDER_ORDER.EXTERIOR_FX;
    rimGlowMesh.visible = false;
    root.add(rimGlowMesh);
    hoverMeshes.push({ mesh: rimGlowMesh, mat: rimGlowMat });

    const hitGeo = new THREE.BoxGeometry(canopy.eaveHalfW * 1.9, finialTopY + 0.25, 1.45);
    geosToDispose.push(hitGeo);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    matsToDispose.push(hitMat);
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.position.set(0, (finialTopY + 0.25) * 0.5, 0.14);
    hitMesh.userData.portalId = cfg.id;
    root.add(hitMesh);

    root.updateMatrixWorld(true);
    const worldCenter = new THREE.Vector3(0, cfg.jambH * 0.78 + 0.15, 0).applyMatrix4(root.matrixWorld);
    const lintelAnchor = new THREE.Vector3(0, finialTopY + 0.22, 0.15).applyMatrix4(root.matrixWorld);
    const entryPoint = new THREE.Vector3(0, 0.05, -0.35).applyMatrix4(root.matrixWorld);
    const approachPoint = new THREE.Vector3(0, 0.05, 2.25).applyMatrix4(root.matrixWorld);

    group.add(root);
    portals.push({
      id: cfg.id,
      index: cfg.index,
      spec,
      root,
      hitMesh,
      worldCenter,
      lintelAnchor,
      entryPoint,
      approachPoint,
    });
  }

  // Merge all static exterior parts across the 3 gateways into 5 draw calls + 1 GatewaysOilDabs DC
  for (const [material, parts] of staticBuckets) {
    if (parts.length === 0) continue;
    const mergedGeo = mergeSculptedParts(parts);
    geosToDispose.push(mergedGeo);
    const mesh = new THREE.Mesh(mergedGeo, material);
    const isShadowMesh = material !== exteriorFxMat;
    mesh.castShadow = isShadowMesh;
    mesh.receiveShadow = isShadowMesh;
    mesh.renderOrder = material === exteriorFxMat ? RENDER_ORDER.EXTERIOR_FX : RENDER_ORDER.EXTERIOR_OPAQUE;
    if (material === exteriorFxMat) {
      mesh.frustumCulled = false;
    }
    group.add(mesh);
  }

  const gatewaysOilDabs = dabPainter.build();
  // Round 7: elongated grain-aligned strokes only (no pale confetti on plinths/pilasters)
  ((gatewaysOilDabs.material as THREE.ShaderMaterial).uniforms.uCells.value as THREE.Vector2).set(0, 4);
  gatewaysOilDabs.castShadow = false;
  gatewaysOilDabs.receiveShadow = false;
  group.add(gatewaysOilDabs);
  geosToDispose.push(gatewaysOilDabs.geometry);
  matsToDispose.push(gatewaysOilDabs.material as THREE.Material);

  return {
    group,
    portals,
    setHighlightedPortal: (id: PortalId | null) => {
      highlightedId = id;
    },
    update: (dt: number, elapsed: number) => {
      const alpha = 1 - Math.exp(-Math.max(0.001, dt) * 7.5);
      for (let i = 0; i < portals.length; i++) {
        const target = highlightedId === portals[i].id ? 1 : 0;
        hoverWeights[i] = THREE.MathUtils.lerp(hoverWeights[i], target, alpha);
        const hm = hoverMeshes[i];
        const w = hoverWeights[i];
        if (w > 0.004) {
          hm.mesh.visible = true;
          hm.mat.uniforms.uIntensity.value = w;
        } else {
          hm.mesh.visible = false;
        }
      }

      for (const entry of animatedLights) {
        const hoverBoost = 1.0 + hoverWeights[entry.portalIdx] * 0.14;
        const pulse = 0.96 + 0.04 * Math.sin(elapsed * 2.8 + entry.phase);
        entry.light.intensity = entry.baseIntensity * pulse * hoverBoost;
      }
    },
    dispose: () => {
      for (const entry of animatedLights) {
        entry.light.dispose();
      }
      for (const geo of geosToDispose) geo.dispose();
      for (const mat of matsToDispose) mat.dispose();
    },
  };
}
