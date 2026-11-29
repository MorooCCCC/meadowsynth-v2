import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {
  CameraPresetId,
  OfflineRenderOptions,
  PortalId,
  QualityProfile,
  RenderTelemetry,
} from '../../types/world';

export const TERRACE_CENTER = new THREE.Vector3(0.4, 0, 0.2);
export const TERRACE_RADIUS = 7.25;

export const BRIDGE_ANGLE = -0.56;
export const BRIDGE_START_DIST = 6.65;
export const BRIDGE_LENGTH = 9.8;
export const BRIDGE_WIDTH = 3.7;

export const DEFAULT_CAM_POS = new THREE.Vector3(-5.55, 2.52, 15.20);
export const DEFAULT_CAM_TARGET = new THREE.Vector3(0.15, 2.15, -3.40);
export const DEFAULT_CAM_FOV = 44;

export const TRAVELER_START = new THREE.Vector3(-4.55, 0.06, 7.85);
export const TRAVELER_START_YAW = 2.58;

/**
 * Calibrated to v3 Airy Impasto Morning Concept Art:
 * Warm creamy morning sunlight streaming diagonally from upper-right across the three equal gateways,
 * illuminating the upper-left cumulus cloud crowns and casting soft cool slate-blue shadows across the terrace.
 */
export const SUN_DIR = new THREE.Vector3(0.56, 0.62, 0.55).normalize();

export interface GatewayPlacement {
  id: PortalId;
  index: 0 | 1 | 2;
  stencilRef: 1 | 2 | 3;
  pos: [number, number, number];
  rotY: number;
  scale: number;
  innerHalfW: number;
  jambH: number;
  archRadius: number;
}

/**
 * Three EQUAL-HEIGHT, EQUAL-STATURE Art Nouveau Atelier Gateways arranged symmetrically along the far terrace arc.
 * Natural 3/4 camera perspective creates graceful compositional rhythm without artificially enlarging the right portal.
 */
export const GATEWAY_PLACEMENTS: GatewayPlacement[] = [
  { id: 'left_tbd', index: 0, stencilRef: 1, pos: [-2.85, 0.04, -4.65], rotY: 0.28, scale: 1.14, innerHalfW: 1.06, jambH: 2.38, archRadius: 1.06 },
  { id: 'center_tbd', index: 1, stencilRef: 2, pos: [1.20, 0.04, -5.25], rotY: -0.06, scale: 1.14, innerHalfW: 1.06, jambH: 2.38, archRadius: 1.06 },
  { id: 'right_map1', index: 2, stencilRef: 3, pos: [4.95, 0.04, -2.85], rotY: -0.46, scale: 1.14, innerHalfW: 1.06, jambH: 2.38, archRadius: 1.06 },
];

export interface AtelierModuleHandle {
  group: THREE.Group;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

export interface PocketWorldHandle {
  group: THREE.Group;
  update: (dt: number, elapsed: number, boost: number) => void;
  dispose: () => void;
}

export const RENDER_ORDER = {
  SKY_DOME: -10,
  SKY_STROKES: -9,
  CLOUD_CASTLE: -6,
  CLOUD_SEA: -3,
  EXTERIOR_OPAQUE: 0,
  PORTAL_MASK: 1,
  POCKET_BG: 2,
  POCKET_OPAQUE: 3,
  POCKET_VFX: 4,
  EXTERIOR_FX: 5,
  RIBBONS: 7,
  MOTES: 8,
} as const;

export const CAMERA_PRESETS: Record<
  CameraPresetId,
  { pos: [number, number, number]; target: [number, number, number]; fov?: number }
> = {
  ref0: { pos: [-5.55, 2.52, 15.20], target: [0.15, 2.15, -3.40], fov: 44 },
  water_closeup: { pos: [-1.45, 2.05, 0.65], target: [-3.35, 1.55, -8.10], fov: 40 },
  gateways_closeup: { pos: [0.10, 2.40, 5.40], target: [2.35, 2.25, -4.15], fov: 42 },
  traveler_bridge: { pos: [-7.20, 2.15, 11.40], target: [-3.20, 0.95, 5.60], fov: 42 },
  castle_windmill: { pos: [-1.60, 2.95, 10.60], target: [-5.20, 4.90, -15.50], fov: 42 },
  overview: { pos: [-11.50, 9.80, 18.50], target: [0.40, 1.50, -0.50], fov: 46 },
};

export interface MeadowStudioBridge {
  ready: boolean;
  setHudHidden: (hidden: boolean) => void;
  setQuality: (q: QualityProfile) => void;
  setCameraPreset: (preset: CameraPresetId) => void;
  renderOffline: (opts?: OfflineRenderOptions) => Promise<string>;
  getTelemetry: () => RenderTelemetry;
}

/** Configure stencil equality test so pocket-world meshes render exclusively inside their gateway mask. */
export function applyPortalStencil(mat: THREE.Material, stencilRef: 1 | 2 | 3): void {
  mat.stencilWrite = true;
  mat.stencilRef = stencilRef;
  mat.stencilFunc = THREE.EqualStencilFunc;
  mat.stencilFail = THREE.KeepStencilOp;
  mat.stencilZFail = THREE.KeepStencilOp;
  mat.stencilZPass = THREE.KeepStencilOp;
}

/** Create a ShaderMaterial preconfigured to render strictly inside the specified portal stencil. */
export function makeStencilShaderMat(
  stencilRef: 1 | 2 | 3,
  opts: THREE.ShaderMaterialParameters
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial(opts);
  applyPortalStencil(mat, stencilRef);
  return mat;
}

function normalizeColorAttribute(
  geo: THREE.BufferGeometry,
  vertexCount: number,
  targetSize: 3 | 4
): void {
  const existing = geo.getAttribute('color');
  if (!existing) {
    const data = new Float32Array(vertexCount * targetSize);
    data.fill(1);
    geo.setAttribute('color', new THREE.BufferAttribute(data, targetSize));
    return;
  }

  if (existing.itemSize === targetSize) {
    return;
  }

  const data = new Float32Array(vertexCount * targetSize);
  for (let i = 0; i < vertexCount; i++) {
    data[i * targetSize] = existing.getX(i);
    data[i * targetSize + 1] = existing.getY(i);
    data[i * targetSize + 2] = existing.getZ(i);
    if (targetSize === 4) {
      data[i * targetSize + 3] = existing.itemSize >= 4 ? existing.getW(i) : 1;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(data, targetSize));
}

function normalizeUvAttribute(geo: THREE.BufferGeometry, vertexCount: number): void {
  if (geo.getAttribute('uv')) return;
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vertexCount * 2), 2));
}

function normalizeNormalAttribute(geo: THREE.BufferGeometry, vertexCount: number): void {
  if (geo.getAttribute('normal')) return;
  geo.computeVertexNormals();
  if (!geo.getAttribute('normal')) {
    const data = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i++) {
      data[i * 3 + 1] = 1;
    }
    geo.setAttribute('normal', new THREE.BufferAttribute(data, 3));
  }
}

function normalizeVec4Attribute(
  geo: THREE.BufferGeometry,
  name: string,
  vertexCount: number,
  useUint16 = false
): void {
  const existing = geo.getAttribute(name);
  if (!existing) return;
  const needsConvert =
    existing.itemSize !== 4 ||
    (useUint16
      ? !(existing.array instanceof Uint16Array)
      : !(existing.array instanceof Float32Array));
  if (!needsConvert) return;

  const data = useUint16 ? new Uint16Array(vertexCount * 4) : new Float32Array(vertexCount * 4);
  for (let i = 0; i < vertexCount; i++) {
    data[i * 4] = existing.getX(i);
    data[i * 4 + 1] = existing.itemSize >= 2 ? existing.getY(i) : 0;
    data[i * 4 + 2] = existing.itemSize >= 3 ? existing.getZ(i) : 0;
    data[i * 4 + 3] = existing.itemSize >= 4 ? existing.getW(i) : 0;
  }
  geo.setAttribute(name, new THREE.BufferAttribute(data, 4));
}

/**
 * Safely merges heterogeneous sculpted BufferGeometries into a single draw call.
 * Converts to non-indexed, preserves skinIndex/skinWeight when present across all parts
 * (plus optional tangent), drops mismatched extra attributes, and ensures consistent attributes before merge.
 */
export function mergeSculptedParts(
  parts: readonly THREE.BufferGeometry[],
  disposeInputs = false
): THREE.BufferGeometry {
  if (parts.length === 0) {
    throw new Error('mergeSculptedParts requires at least one BufferGeometry');
  }

  let hasColor = false;
  let colorSize: 3 | 4 = 3;
  let hasSkin = true;
  let hasTangent = true;
  let skinIndexFloat = false;
  for (const src of parts) {
    const colorAttr = src.getAttribute('color');
    if (colorAttr) {
      hasColor = true;
      if (colorAttr.itemSize >= 4) colorSize = 4;
    }
    const skinIdx = src.getAttribute('skinIndex');
    const skinWgt = src.getAttribute('skinWeight');
    if (!skinIdx || !skinWgt) {
      hasSkin = false;
    } else if (skinIdx.array instanceof Float32Array) {
      skinIndexFloat = true;
    }
    if (!src.getAttribute('tangent')) {
      hasTangent = false;
    }
  }

  const normalized: THREE.BufferGeometry[] = [];
  for (const src of parts) {
    const geo = src.index ? src.toNonIndexed() : src.clone();
    const pos = geo.getAttribute('position');
    const vertexCount = pos ? pos.count : 0;

    for (const attrName of Object.keys(geo.attributes)) {
      const keep =
        attrName === 'position' ||
        attrName === 'normal' ||
        attrName === 'uv' ||
        attrName === 'color' ||
        (hasSkin && (attrName === 'skinIndex' || attrName === 'skinWeight')) ||
        (hasTangent && attrName === 'tangent');
      if (!keep) {
        geo.deleteAttribute(attrName);
      }
    }

    normalizeNormalAttribute(geo, vertexCount);
    normalizeUvAttribute(geo, vertexCount);
    if (hasColor) {
      normalizeColorAttribute(geo, vertexCount, colorSize);
    } else if (geo.getAttribute('color')) {
      geo.deleteAttribute('color');
    }
    if (hasSkin) {
      normalizeVec4Attribute(geo, 'skinIndex', vertexCount, !skinIndexFloat);
      normalizeVec4Attribute(geo, 'skinWeight', vertexCount, false);
    }
    if (hasTangent) {
      normalizeVec4Attribute(geo, 'tangent', vertexCount, false);
    }

    normalized.push(geo);
    if (disposeInputs) src.dispose();
  }

  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();

  if (!merged) {
    throw new Error('mergeSculptedParts failed to merge normalized geometries');
  }
  merged.computeBoundingSphere();
  return merged;
}

/** Smoothly converts an sRGB hex color to linear RGB for custom ShaderMaterials rendered into the HDR buffer. */
export function hexToLinearColor(hex: string | number): THREE.Color {
  return new THREE.Color(hex);
}
