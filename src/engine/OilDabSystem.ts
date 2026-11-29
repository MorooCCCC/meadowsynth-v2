/**
 * World-Pinned Oil-Paint Impasto Dab Engine for MeadowSynth V2
 *
 * Adapted & extended from @blendi's MIT / CC0 1.0 "Oil Paint" Three.js engine
 * (https://patch.gg/blendi/oil-paint — Code MIT, Art CC0 1.0), extended for:
 * - Linear HDR + PainterlyPostPass integration (sRGB pigment math -> Linear HDR output)
 * - Portal Stencil masking (`stencilRef: 1 | 2 | 3`) so live pocket worlds also render real oil dabs
 * - Weak-iGPU area-preserving dynamic dab thinning (`uDabKeep`: keeps coverage constant via `1/sqrt(keep)`)
 * - Surface-lying grain-aligned architectural dab painter (`createSurfaceDabPainter`, kit.js pattern)
 * - Dynamic mesh-pinned dab overlay (`createDynamicDabOverlay`, pins.js pattern) for animated traveler cloak/hat
 */
import * as THREE from 'three';
import type { QualityProfile } from '../types/world';

export const BRUSH_COLS = 4;
export const BRUSH_ROWS = 2;
const CELL_W = 128;
const CELL_H = 256;

const hash1 = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const smooth01 = (t: number): number => t * t * (3 - 2 * t);

const noise1 = (x: number, seed: number): number => {
  const i = Math.floor(x);
  const f = smooth01(x - i);
  return hash1(i + seed * 57.3) * (1 - f) + hash1(i + 1 + seed * 57.3) * f;
};

const noise2 = (x: number, y: number, seed: number): number => {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = smooth01(x - i);
  const fy = smooth01(y - j);
  const h = (a: number, b: number) => hash1(a * 1.31 + b * 91.7 + seed * 13.9);
  return (
    (h(i, j) * (1 - fx) + h(i + 1, j) * fx) * (1 - fy) +
    (h(i, j + 1) * (1 - fx) + h(i + 1, j + 1) * fx) * fy
  );
};

const sstep = (a: number, b: number, x: number): number =>
  smooth01(Math.min(1, Math.max(0, (x - a) / (b - a))));

/**
 * Procedural 8-mark loaded bristle brush atlas (512x512 RGBA DataTexture):
 * - R: impasto paint thickness (bristle furrows + squeezed edge ridge + head paint load)
 * - G: paint coverage alpha (dry-brush broken bristle tail)
 * - B: unmixed secondary pigment streak along the bristles
 */
function paintBrushMark(u: number, v: number, seed: number, kind: number): [number, number, number] {
  const bend = kind === 2 ? (seed % 2 ? 0.34 : -0.34) : (hash1(seed * 3.1) - 0.5) * 0.12;
  const ub = u - bend * (4 * (v - 0.5) * (v - 0.5) - 0.5);
  const wob = (noise1(v * 5, seed + 3) - 0.5) * 0.1;
  const a = Math.abs(ub + wob);

  if (kind === 1) {
    // Soft puffy pressed oil dab: periodic angle wobble (zero atan2 seam) & continuous height padding
    const r = Math.hypot(ub / 0.72, (v - 0.5) / 0.46);
    const ang = Math.atan2(v - 0.5, ub);
    const angWob =
      Math.sin(ang * 2 + seed) * 0.5 +
      Math.cos(ang * 3 - seed * 1.7) * 0.35 +
      Math.sin(ang * 5 + seed * 2.3) * 0.15;
    const edge = 1 + angWob * 0.13;
    const inside = 1 - sstep(edge - 0.34, edge + 0.04, r);
    const bristle = noise1(ub * 11, seed + 11);
    const dry = sstep(0.52, 1.04, r) * 0.82;
    const bristleFade = sstep(dry * 0.68 - 0.18, dry * 0.68 + 0.18, bristle);
    const alpha = inside * (0.35 + 0.65 * bristleFade);
    const ridge = noise1(ub * 13 + noise1(v * 3, seed) * 1.5, seed + 31);
    const rawHeight =
      0.42 +
      0.22 * ridge * noise1(ub * 9, seed + 5) +
      0.22 * sstep(0.35, 0.88, r) * (1 - sstep(edge - 0.10, edge + 0.12, r)) +
      0.12 * noise2(ub * 4, v * 6, seed);
    // Pad height softly across alpha > 0.08 so perimeter finite differences never drop to zero!
    const hBlend = sstep(0.04, 0.52, alpha);
    const height = 0.40 * (1 - hBlend) + rawHeight * hBlend;
    return [Math.min(1, height), alpha, noise2(ub * 3.2, v * 1.3, seed + 20)];
  }

  // Long or curved flat-bristle stroke with soft feathered perimeter & broad soft sky/cloud option
  const broad = kind === 3;
  const half =
    (broad ? 0.68 : 0.60) *
    (0.82 + 0.18 * Math.sin(Math.PI * Math.min(1, v * 1.15))) *
    (1 + (noise1(v * 7, seed + 1) - 0.5) * 0.1);
  const start = 0.06 + 0.05 * noise1(ub * 5, seed + 2);
  const end = 0.94 - (broad ? 0.18 : 0.28) * noise1(ub * 4.5 + 2, seed + 4) - 0.05 * noise1(ub * 19, seed + 6);
  const side = 1 - sstep(half - (broad ? 0.24 : 0.15), half + 0.03, a);
  const head = sstep(start - 0.01, start + (broad ? 0.10 : 0.075), v);
  const tail = 1 - sstep(end - (broad ? 0.14 : 0.09), end + 0.03, v);
  const dryness = sstep(end - 0.22, end, v);
  const bristle = noise1(ub * 13, seed + 8) * 0.7 + noise1(ub * 31, seed + 9) * 0.3;
  const gap = 1 - sstep(dryness * 0.55 - 0.18, dryness * 0.55 + 0.12, bristle);
  const alpha = side * head * tail * gap;
  const furrow =
    noise1(ub * 12 + noise1(v * 2.5, seed + 12) * 1.2, seed + 33) * 0.7 +
    noise1(ub * 29, seed + 34) * 0.3;
  const load = 1 - 0.50 * sstep(0.1, 0.9, v);
  const squeezed = sstep(half - 0.32, half - 0.14, a) * (1 - sstep(half - 0.12, half + 0.02, a));
  const rawHeight =
    0.38 +
    ((broad ? 0.12 : 0.18) * furrow * (0.5 + 0.5 * noise1(ub * 11, seed + 13)) +
      (broad ? 0.14 : 0.22) * squeezed +
      0.18 * load * (1 - sstep(start, start + 0.25, v)) +
      0.08 * noise2(ub * 3, v * 7, seed + 14)) *
      side *
      head *
      tail;
  const hBlend = sstep(0.04, 0.56, alpha);
  const height = 0.38 * (1 - hBlend) + rawHeight * hBlend;
  return [Math.min(1, height), alpha, noise2(ub * 3.4, v * 1.1, seed + 20)];
}

function createBrushSheetTexture(): THREE.DataTexture {
  const W = CELL_W * BRUSH_COLS;
  const H = CELL_H * BRUSH_ROWS;
  const data = new Uint8Array(W * H * 4);
  const kinds = [0, 0, 3, 2, 1, 1, 3, 2];

  for (let cell = 0; cell < 8; cell++) {
    const cx = cell % BRUSH_COLS;
    const cy = Math.floor(cell / BRUSH_COLS);
    for (let y = 0; y < CELL_H; y++) {
      for (let x = 0; x < CELL_W; x++) {
        const u = ((x + 0.5) / CELL_W) * 2 - 1;
        const v = (y + 0.5) / CELL_H;
        const m = 0.9;
        const [h, a, s] =
          Math.abs(u) > m || v < 0.04 || v > 0.96
            ? [0.38, 0, 0.5]
            : paintBrushMark(u / m, (v - 0.04) / 0.92, cell * 7 + 1, kinds[cell]);
        const idx = (cx * CELL_W + x + (cy * CELL_H + y) * W) * 4;
        data[idx] = Math.round(h * 255);
        data[idx + 1] = Math.round(a * 255);
        data[idx + 2] = Math.round(s * 255);
        data[idx + 3] = 255;
      }
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createTilingNoiseTexture(size = 256, seed = 71): THREE.DataTexture {
  let s = seed >>> 0;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const data = new Uint8Array(size * size * 4);
  for (let ch = 0; ch < 4; ch++) {
    const field = new Float32Array(size * size);
    for (const [cells, amp] of [
      [8, 1],
      [16, 0.5],
      [32, 0.25],
      [64, 0.125],
    ] as const) {
      const lat = new Float32Array(cells * cells);
      for (let i = 0; i < lat.length; i++) lat[i] = rnd();
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const fx = (x / size) * cells;
          const fy = (y / size) * cells;
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          let tx = fx - x0;
          let ty = fy - y0;
          tx = tx * tx * (3 - 2 * tx);
          ty = ty * ty * (3 - 2 * ty);
          const a = lat[(x0 % cells) + (y0 % cells) * cells];
          const b = lat[((x0 + 1) % cells) + (y0 % cells) * cells];
          const c = lat[(x0 % cells) + ((y0 + 1) % cells) * cells];
          const d = lat[((x0 + 1) % cells) + ((y0 + 1) % cells) * cells];
          field[x + y * size] += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
        }
      }
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < field.length; i++) {
      if (field[i] < lo) lo = field[i];
      if (field[i] > hi) hi = field[i];
    }
    const inv = 1 / Math.max(0.0001, hi - lo);
    for (let i = 0; i < field.length; i++) {
      data[i * 4 + ch] = Math.round((field[i] - lo) * inv * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

let cachedBrushSheet: THREE.DataTexture | null = null;
let cachedNoiseSheet: THREE.DataTexture | null = null;

export function getOilBrushSheet(): THREE.DataTexture {
  if (!cachedBrushSheet) cachedBrushSheet = createBrushSheetTexture();
  return cachedBrushSheet;
}

export function getOilNoiseSheet(): THREE.DataTexture {
  if (!cachedNoiseSheet) cachedNoiseSheet = createTilingNoiseTexture();
  return cachedNoiseSheet;
}

export const OIL_DAB_SHARED = {
  uTime: { value: 0 },
  uPixel: { value: 0.0012 },
  uSunDir: { value: new THREE.Vector3(0.56, 0.62, 0.55).normalize() },
  uHaze: { value: new THREE.Color('#C4D9E8') },
  uHazeSun: { value: new THREE.Color('#FAF0DF') },
  uHazeDensity: { value: 0.0072 },
  uImpasto: { value: 1.05 },
  uDabKeep: { value: 0.92 },
  uLamp: { value: new THREE.Vector4(-3.65, 1.55, 7.15, 0.85) },
  uLampCol: { value: new THREE.Color('#FFB862') },
  uTravelerPos: { value: new THREE.Vector3(-4.55, 0.06, 7.85) },
  uLinearGain: { value: 1.08 },
  tBrush: { value: getOilBrushSheet() },
  tNoise: { value: getOilNoiseSheet() },
};

export function updateOilDabShared(
  camera: THREE.PerspectiveCamera,
  drawingBufferHeight: number,
  elapsed: number,
  quality: QualityProfile,
  isOffline = false
): void {
  OIL_DAB_SHARED.uTime.value = elapsed;
  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  OIL_DAB_SHARED.uPixel.value = (2 * Math.tan(fovRad * 0.5)) / Math.max(1, drawingBufferHeight);
  OIL_DAB_SHARED.uDabKeep.value = isOffline ? 1.0 : quality === 'igpu' ? 0.58 : 0.92;
  OIL_DAB_SHARED.uImpasto.value = isOffline ? 1.22 : quality === 'igpu' ? 0.95 : 1.12;
}

export const OIL_DAB_COMMON_GLSL = /* glsl */ `
precision highp float;
#define TAU 6.28318530718
uniform float uTime;
uniform float uPixel;
uniform vec3 uSunDir;
uniform vec3 uHaze;
uniform vec3 uHazeSun;
uniform float uHazeDensity;
uniform float uImpasto;
uniform float uDabKeep;
uniform vec4 uLamp;
uniform vec3 uLampCol;
uniform vec3 uTravelerPos;
uniform float uLinearGain;
uniform sampler2D tBrush;
uniform sampler2D tNoise;

vec4 hash4(float n) {
  vec4 q = fract(vec4(n) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}

vec4 hash4(vec2 p, float salt) {
  vec4 q = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099) + salt * 0.0713);
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}

// 3-mix pigment palette (light, half-tone, shade) with per-dab threshold jitter -> ragged whole-dab shadow edges!
vec3 paint3(vec3 cl, vec3 cm, vec3 cs, float x, float r) {
  float k = clamp(x + (r - 0.5) * 0.22, 0.0, 1.0);
  return k < 0.5 ? mix(cs, cm, k * 2.0) : mix(cm, cl, (k - 0.5) * 2.0);
}

// Impressionist broken color: Rodrigues hue twist around neutral axis + saturation + value variation
vec3 jitterPigment(vec3 c, vec3 r, float amount) {
  float ang = (r.x - 0.5) * 0.34 * amount;
  vec3 axis = vec3(0.57735);
  float cs = cos(ang);
  float sn = sin(ang);
  vec3 h = c * cs + cross(axis, c) * sn + axis * dot(axis, c) * (1.0 - cs);
  float lum = dot(h, vec3(0.299, 0.587, 0.114));
  h = mix(vec3(lum), h, 1.0 + (r.y - 0.5) * 0.26 * amount);
  h *= 1.0 + (r.z - 0.5) * 0.16 * amount;
  return clamp(h, vec3(0.0), vec3(1.25));
}

// Morning atmospheric perspective mist in sRGB pigment space
vec3 hazedPigment(vec3 c, vec3 worldPos, float fogMult) {
  vec3 d = worldPos - cameraPosition;
  float dist = length(d);
  vec3 ray = d / max(dist, 1e-4);
  float sunward = max(dot(ray, uSunDir), 0.0);
  vec3 mist = mix(uHaze, uHazeSun, pow(sunward, 1.8) * 0.72 + 0.16);
  float f = (1.0 - exp(-dist * uHazeDensity * fogMult)) * 0.78;
  return mix(c, mist, clamp(f, 0.0, 0.85));
}

// Carried lantern warm illumination
float lampAt(vec3 worldPos, vec3 nrm) {
  if (uLamp.w <= 0.001) return 0.0;
  vec3 toL = uLamp.xyz - worldPos;
  float d2 = dot(toL, toL);
  float d = sqrt(max(d2, 1e-4));
  float wrap = clamp(dot(nrm, toL / d) * 0.65 + 0.45, 0.0, 1.0);
  return uLamp.w * wrap / (1.0 + d2 * 0.34);
}
`;

export interface OilDabMaterialOptions {
  head?: string;
  body: string;
  uniforms?: Record<string, THREE.IUniform>;
  minPx?: [number, number];
  maxPx?: [number, number];
  cells?: [number, number];
  depthTest?: boolean;
  depthWrite?: boolean;
  alphaToCoverage?: boolean;
  blending?: THREE.Blending;
  transparent?: boolean;
  stencilRef?: 1 | 2 | 3;
  impastoScale?: number;
  linearGain?: number;
  allowThinning?: boolean;
}

const buildDabVertexShader = (head: string, body: string, allowThinning: boolean): string => /* glsl */ `
${OIL_DAB_COMMON_GLSL}
uniform vec2 uMinPx;
uniform vec2 uMaxPx;
uniform vec2 uCells;
out vec2 vUv;
out vec3 vC1;
out vec3 vC2;
out vec4 vAxis;
out float vGlazeAmt;

struct Dab {
  vec3 pos;       // world-pinned center (or foot when base = 1)
  vec3 dir;       // world-space stroke direction
  vec2 size;      // [across, along] in metres
  vec3 c1;        // primary sRGB pigment color
  vec3 c2;        // secondary unmixed bristle streak color (sRGB)
  float seed;
  float alive;    // 0 = culled, 1 = full
  float lift;     // pulls eye-facing card slightly toward camera
  float base;     // 1 = pinned at foot (grass/reeds/spray)
  float spin;     // extra canvas rotation (radians)
  float turnabout;// 1 = randomly flip head/tail
  float cell;     // explicit brush cell [0..7] or -1 auto
  float lie;      // 1 = surface-lying tangent patch; 0 = eye-facing card
  vec3 nrm;       // surface normal for surface-lying patches
  float height;   // normal offset in metres for deterministic layering
  float glaze;    // >0: soft dynamic shadow glaze factor around traveler
};

${head}
void makeDab(inout Dab d);
${body}

void main() {
  Dab d;
  d.pos = vec3(0.0);
  d.dir = vec3(0.0, 1.0, 0.0);
  d.size = vec2(0.14, 0.28);
  d.c1 = vec3(0.8);
  d.c2 = vec3(0.85);
  d.seed = float(gl_InstanceID);
  d.alive = 1.0;
  d.lift = 0.25;
  d.base = 0.0;
  d.spin = 0.0;
  d.turnabout = 1.0;
  d.cell = -1.0;
  d.lie = 0.0;
  d.nrm = vec3(0.0, 1.0, 0.0);
  d.height = 0.0;
  d.glaze = 0.0;

  makeDab(d);
  vec4 r = hash4(d.seed * 1.37 + 5.1);

  // Weak-iGPU area-preserving dynamic thinning: drop (1 - uDabKeep) dabs & grow survivors by 1/sqrt(keep)
  ${
    allowThinning
      ? `float keep = clamp(uDabKeep, 0.35, 1.0);
  if (fract(r.x * 13.71 + r.y * 7.31) > keep) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  d.size *= inversesqrt(keep);`
      : ''
  }

  vec2 across;
  vec2 along;
  vec4 vc;
  vGlazeAmt = 0.0;

  if (d.lie > 0.5) {
    vec3 Nn = normalize(d.nrm);
    vec3 A = d.dir - Nn * dot(d.dir, Nn);
    A = dot(A, A) > 1e-8 ? normalize(A) : normalize(cross(Nn, abs(Nn.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 B = cross(Nn, A);
    vec3 P = d.pos + Nn * d.height;
    vc = viewMatrix * vec4(P, 1.0);
    float dist = -vc.z;
    if (d.alive < 0.004 || dist < 0.12) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec2 half_ = d.size * 0.5 * d.alive;
    vec3 world = P + A * position.y * half_.y + B * position.x * half_.x;

    // Soft dynamic lavender-slate shadow glaze near the moving traveler's feet (never flickers!)
    if (d.glaze > 0.5) {
      vec2 toTr = world.xz - (uTravelerPos.xz - uSunDir.xz * 0.52);
      float trDist = length(toTr * vec2(1.0, 0.85));
      vGlazeAmt = (1.0 - smoothstep(0.28, 0.92, trDist)) * smoothstep(-0.35, 0.35, 0.25 - abs(world.y - uTravelerPos.y));
    }

    vec3 a = mat3(viewMatrix) * A * half_.y;
    vec3 b = mat3(viewMatrix) * B * half_.x;
    float la = length(a.xy);
    float lb = length(b.xy);
    float thin = abs(a.x * b.y - a.y * b.x) / max(max(la, lb), 1e-6);
    float need = uMinPx.x * 0.5 * dist * uPixel * d.alive;
    if (thin < need) {
      if (la > lb) {
        vec2 perp = vec2(-a.y, a.x) / max(la, 1e-6);
        b.xy += perp * (dot(b.xy, perp) < 0.0 ? -1.0 : 1.0) * (need - thin);
      } else {
        vec2 perp = vec2(-b.y, b.x) / max(lb, 1e-6);
        a.xy += perp * (dot(a.xy, perp) < 0.0 ? -1.0 : 1.0) * (need - thin);
      }
    }
    vc.xyz += a * position.y + b * position.x;
    along = normalize(a.xy + vec2(1e-6));
    across = normalize(b.xy + vec2(1e-6));
  } else {
    vc = viewMatrix * vec4(d.pos, 1.0);
    float dist = -vc.z;
    if (d.alive < 0.004 || dist < 0.12) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec3 vd = mat3(viewMatrix) * normalize(d.dir);
    float flatness = length(vd.xy);
    float a0 = r.x * TAU;
    along = flatness > 1e-4 ? vd.xy / flatness : vec2(0.0, 1.0);
    along = normalize(mix(vec2(cos(a0), sin(a0)), along, smoothstep(0.08, 0.4, flatness)));
    float cs = cos(d.spin);
    float sn = sin(d.spin);
    along = vec2(along.x * cs - along.y * sn, along.x * sn + along.y * cs);
    across = vec2(along.y, -along.x);
    float px = dist * uPixel;
    vec2 half_ = clamp(d.size, uMinPx * px, uMaxPx * px) * 0.5 * d.alive;
    float lift = d.lift * max(half_.x, half_.y) * (0.6 + 0.8 * r.y);
    vc.xyz *= 1.0 - min(lift / dist, 0.25);
    float t = mix(position.y, position.y + 1.0, d.base);
    vc.xy += across * position.x * half_.x + along * t * half_.y;
  }

  gl_Position = projectionMatrix * vc;
  float cell = d.cell >= 0.0 ? d.cell : uCells.x + floor(r.z * uCells.y * 0.999);
  float flip = r.w > 0.5 ? -1.0 : 1.0;
  float end_ = d.turnabout > 0.5 && fract(r.x * 7.13) > 0.5 ? -1.0 : 1.0;
  vec2 q = vec2(position.x * flip, position.y * end_) * 0.5 + 0.5;
  vUv = (vec2(mod(cell, ${BRUSH_COLS}.0), floor(cell / ${BRUSH_COLS}.0)) + q) / vec2(${BRUSH_COLS}.0, ${BRUSH_ROWS}.0);
  vC1 = d.c1;
  vC2 = d.c2;
  vAxis = vec4(across * flip, along * end_);
}
`;

const DAB_FRAG_SHADER = /* glsl */ `
${OIL_DAB_COMMON_GLSL}
uniform float uImpastoScale;
uniform float uMatLinearGain;
in vec2 vUv;
in vec3 vC1;
in vec3 vC2;
in vec4 vAxis;
in float vGlazeAmt;
layout(location = 0) out vec4 outC;

void main() {
  vec4 t = texture(tBrush, vUv);
  if (t.g < 0.24) discard;

  // Impasto height finite differences -> rotated into screen space -> directional studio raking light!
  vec2 e = vec2(1.5 / 512.0, 0.0);
  float hu = texture(tBrush, vUv + e.xy).r - texture(tBrush, vUv - e.xy).r;
  float hv = texture(tBrush, vUv + e.yx).r - texture(tBrush, vUv - e.yx).r;
  vec2 g = vAxis.xy * hu + vAxis.zw * hv;
  // Morning key light raking from upper-right across thick bristle ridges (suppressed near stroke border)
  float rake = -0.55 * g.x - 0.68 * g.y;
  float bodyMask = smoothstep(0.38, 0.78, t.g);

  // Dual-pigment unmixed streak along bristles
  vec3 col = mix(vC1, vC2, smoothstep(0.50, 0.78, t.b));

  // Soft cool lavender-slate glaze under the moving traveler
  if (vGlazeAmt > 0.005) {
    float gNoise = clamp(vGlazeAmt + (t.b - 0.5) * 0.08, 0.0, 1.0);
    vec3 glazed = col * vec3(0.62, 0.68, 0.80) + vec3(0.03, 0.04, 0.08);
    col = mix(col, glazed, gNoise * 0.62);
  }

  float imp = uImpasto * uImpastoScale;
  float rakeShade = clamp(1.0 + rake * 0.65 * imp * bodyMask, 0.80, 1.26);
  col *= mix(0.97, 1.03, t.r) * rakeShade;
  col += vec3(1.0, 0.98, 0.93) * pow(max(rake * bodyMask, 0.0), 2.0) * 0.50 * imp;

  // Convert sRGB pigment color -> Linear HDR for MeadowSynth V2 PainterlyPostPass
  vec3 lin = pow(max(col, vec3(0.0)), vec3(2.2)) * uLinearGain * uMatLinearGain;
  outC = vec4(lin, smoothstep(0.24, 0.62, t.g));
}
`;

export function createOilDabMaterial(opts: OilDabMaterialOptions): THREE.ShaderMaterial {
  const useA2C = opts.alphaToCoverage ?? (opts.transparent ? false : true);
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: buildDabVertexShader(opts.head ?? '', opts.body, opts.allowThinning ?? true),
    fragmentShader: DAB_FRAG_SHADER,
    uniforms: {
      ...OIL_DAB_SHARED,
      uMinPx: { value: new THREE.Vector2(...(opts.minPx ?? [4, 7])) },
      uMaxPx: { value: new THREE.Vector2(...(opts.maxPx ?? [380, 680])) },
      uCells: { value: new THREE.Vector2(...(opts.cells ?? [0, 8])) },
      uImpastoScale: { value: opts.impastoScale ?? 1.0 },
      uMatLinearGain: { value: opts.linearGain ?? 1.0 },
      ...(opts.uniforms ?? {}),
    },
    side: THREE.DoubleSide,
    alphaToCoverage: useA2C,
    transparent: opts.transparent ?? false,
    blending: opts.blending ?? THREE.NormalBlending,
    depthTest: opts.depthTest ?? true,
    depthWrite: opts.depthWrite ?? true,
  });

  if (opts.stencilRef !== undefined) {
    mat.stencilWrite = true;
    mat.stencilRef = opts.stencilRef;
    mat.stencilFunc = THREE.EqualStencilFunc;
    mat.stencilFail = THREE.KeepStencilOp;
    mat.stencilZFail = THREE.KeepStencilOp;
    mat.stencilZPass = THREE.KeepStencilOp;
  }

  return mat;
}

export function createOilDabGeometry(
  count: number,
  attributes: Record<string, [Float32Array, number]> = {},
  dynamic = false
): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)
  );
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  for (const [name, [array, itemSize]] of Object.entries(attributes)) {
    const attr = new THREE.InstancedBufferAttribute(array, itemSize);
    if (dynamic) attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, attr);
  }
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geo;
}

export function createOilDabMesh(
  count: number,
  attributes: Record<string, [Float32Array, number]>,
  opts: OilDabMaterialOptions & { order?: number; dynamic?: boolean; name?: string }
): THREE.Mesh {
  const geo = createOilDabGeometry(count, attributes, opts.dynamic ?? false);
  const mat = createOilDabMaterial(opts);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = opts.order ?? 0;
  if (opts.name) mesh.name = opts.name;
  return mesh;
}

export interface DabPigment3 {
  light: string;
  mid: string;
  shade: string;
  streakBoost?: number;
}

export interface SurfaceDabScatterOpts {
  grain?: THREE.Vector3 | 'x' | 'y' | 'z' | null;
  strokeSize?: [number, number];
  density?: number;
  height?: number;
  tone?: number;
  free?: boolean;
  glaze?: boolean;
  maxPerTri?: number;
}

/**
 * Architectural & Stone Surface-Lying Oil-Dab Painter (inspired by Blendi's kit.js):
 * Scatters surface-tangent (`d.lie = 1.0`) grain-aligned oil-paint strokes across any Three.js geometry
 * into 1 single instanced draw call. Existing meshes remain underneath as solid gap-free underpainting!
 */
export function createSurfaceDabPainter(
  palettes: Record<string, DabPigment3>,
  opts: {
    seed?: number;
    stencilRef?: 1 | 2 | 3;
    fogMult?: number;
    impastoScale?: number;
    linearGain?: number;
    minPx?: [number, number];
    maxPx?: [number, number];
    jitterAmt?: number;
    name?: string;
    order?: number;
  } = {}
) {
  let s = (opts.seed ?? 1337) >>> 0;
  const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);

  const palNames = Object.keys(palettes);
  const palIdx = (name: string): number => {
    const i = palNames.indexOf(name);
    if (i < 0) throw new Error(`Unknown oil dab palette: ${name}`);
    return i;
  };

  const posArr: number[] = [];
  const nrmArr: number[] = [];
  const dirArr: number[] = [];
  const dataArr: number[] = []; // [seed, across, along, palIndex]
  const moreArr: number[] = []; // [tone, height, glaze]

  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const e3 = new THREE.Vector3();
  const fn = new THREE.Vector3();
  const na = new THREE.Vector3();
  const nb = new THREE.Vector3();
  const nc = new THREE.Vector3();
  const nn = new THREE.Vector3();
  const pt = new THREE.Vector3();
  const gVec = new THREE.Vector3();
  const xVec = new THREE.Vector3();
  const dVec = new THREE.Vector3();
  const center = new THREE.Vector3();
  const nMat = new THREE.Matrix3();

  function addStroke(
    at: THREE.Vector3,
    normal: THREE.Vector3,
    run: THREE.Vector3,
    across: number,
    along: number,
    palName: string,
    tone = 1.0,
    height = 0.008,
    glaze = false
  ): void {
    posArr.push(at.x, at.y, at.z);
    nrmArr.push(normal.x, normal.y, normal.z);
    dirArr.push(run.x, run.y, run.z);
    dataArr.push(rand() * 1000, across, along, palIdx(palName));
    moreArr.push(tone, height, glaze ? 1.0 : 0.0);
  }

  function addGeometry(
    geometry: THREE.BufferGeometry,
    matrix: THREE.Matrix4,
    palName: string,
    sOpts: SurfaceDabScatterOpts = {}
  ): void {
    const posAttr = geometry.getAttribute('position');
    const nrmAttr = geometry.getAttribute('normal');
    if (!posAttr) return;
    const index = geometry.getIndex();
    const triCount = index ? index.count / 3 : posAttr.count / 3;
    const at = (i: number) => (index ? index.getX(i) : i);

    nMat.getNormalMatrix(matrix);
    const pIdx = palIdx(palName);
    const baseSize = sOpts.strokeSize ?? [0.16, 0.36];
    const density = sOpts.density ?? 1.0;
    const baseHeight = sOpts.height ?? 0.012;
    const baseTone = sOpts.tone ?? 1.0;
    const free = sOpts.free ?? false;
    const glaze = sOpts.glaze ?? false;
    const maxPerTri = sOpts.maxPerTri ?? 48;

    let worldGrain: THREE.Vector3 | null = null;
    if (sOpts.grain === 'x') worldGrain = new THREE.Vector3(1, 0, 0).transformDirection(matrix);
    else if (sOpts.grain === 'y') worldGrain = new THREE.Vector3(0, 1, 0).transformDirection(matrix);
    else if (sOpts.grain === 'z') worldGrain = new THREE.Vector3(0, 0, 1).transformDirection(matrix);
    else if (sOpts.grain instanceof THREE.Vector3) worldGrain = sOpts.grain.clone().normalize();

    for (let t = 0; t < triCount; t++) {
      const i0 = at(t * 3);
      const i1 = at(t * 3 + 1);
      const i2 = at(t * 3 + 2);
      va.fromBufferAttribute(posAttr, i0).applyMatrix4(matrix);
      vb.fromBufferAttribute(posAttr, i1).applyMatrix4(matrix);
      vc.fromBufferAttribute(posAttr, i2).applyMatrix4(matrix);

      e1.subVectors(vb, va);
      e2.subVectors(vc, va);
      fn.crossVectors(e1, e2);
      const area = fn.length() * 0.5;
      if (area < 1e-5) continue;
      fn.normalize();

      if (nrmAttr) {
        na.fromBufferAttribute(nrmAttr, i0).applyMatrix3(nMat).normalize();
        nb.fromBufferAttribute(nrmAttr, i1).applyMatrix3(nMat).normalize();
        nc.fromBufferAttribute(nrmAttr, i2).applyMatrix3(nMat).normalize();
      } else {
        na.copy(fn);
        nb.copy(fn);
        nc.copy(fn);
      }

      gVec.copy(worldGrain ?? e1);
      gVec.addScaledVector(fn, -gVec.dot(fn));
      if (gVec.lengthSq() < 1e-6) gVec.copy(e1);
      gVec.normalize();

      xVec.crossVectors(fn, gVec);
      e3.subVectors(e2, e1);
      const longSpan = Math.max(Math.abs(e1.dot(gVec)), Math.abs(e2.dot(gVec)), Math.abs(e3.dot(gVec)));
      const wideSpan = Math.max(Math.abs(e1.dot(xVec)), Math.abs(e2.dot(xVec)), Math.abs(e3.dot(xVec)));

      const across = free ? baseSize[0] : Math.max(0.035, Math.min(baseSize[0], wideSpan * 1.08));
      const along = free ? baseSize[1] : Math.max(0.06, Math.min(baseSize[1], longSpan * 1.08));

      center.copy(va).add(vb).add(vc).multiplyScalar(1 / 3);
      const pull = free
        ? 0
        : 0.55 * Math.min(1, Math.max(across / Math.max(wideSpan, 1e-4), along / Math.max(longSpan, 1e-4)));

      const want = (area / Math.max(0.0008, across * along)) * 1.85 * density;
      const count = Math.min(maxPerTri, Math.floor(want + rand()));

      for (let k = 0; k < count; k++) {
        let u = rand();
        let v = rand();
        if (u + v > 1) {
          u = 1 - u;
          v = 1 - v;
        }
        pt.copy(va).addScaledVector(e1, u).addScaledVector(e2, v).lerp(center, pull);
        nn.copy(na)
          .multiplyScalar(1 - u - v)
          .addScaledVector(nb, u)
          .addScaledVector(nc, v)
          .normalize();
        dVec.copy(worldGrain ?? e1);
        dVec.addScaledVector(nn, -dVec.dot(nn));
        if (dVec.lengthSq() < 1e-6) dVec.copy(e1);
        dVec.normalize();
        xVec.crossVectors(nn, dVec);
        dVec.addScaledVector(xVec, (rand() - 0.5) * 0.28).normalize();

        posArr.push(pt.x, pt.y, pt.z);
        nrmArr.push(nn.x, nn.y, nn.z);
        dirArr.push(dVec.x, dVec.y, dVec.z);
        dataArr.push(
          rand() * 1000,
          across * (0.82 + 0.38 * rand()),
          along * (0.78 + 0.46 * rand()),
          pIdx
        );
        moreArr.push(
          baseTone * (0.90 + 0.20 * rand()),
          baseHeight + (rand() * 0.008),
          glaze ? 1.0 : 0.0
        );
      }
    }
  }

  function build(): THREE.Mesh {
    const count = Math.max(1, posArr.length / 3);
    const toVec3 = (hex: string): string => {
      const c = new THREE.Color(hex);
      // Store sRGB [0..1] directly so paint3/jitter operate in perceptual pigment space
      const sr = Math.pow(c.r, 1 / 2.2);
      const sg = Math.pow(c.g, 1 / 2.2);
      const sb = Math.pow(c.b, 1 / 2.2);
      return `vec3(${sr.toFixed(3)}, ${sg.toFixed(3)}, ${sb.toFixed(3)})`;
    };

    const nPal = palNames.length;
    const listL = palNames.map((n) => toVec3(palettes[n].light)).join(', ');
    const listM = palNames.map((n) => toVec3(palettes[n].mid)).join(', ');
    const listS = palNames.map((n) => toVec3(palettes[n].shade)).join(', ');
    const listB = palNames.map((n) => (palettes[n].streakBoost ?? 1.08).toFixed(3)).join(', ');
    const fogMult = (opts.fogMult ?? 1.0).toFixed(3);
    const jitterAmt = (opts.jitterAmt ?? 0.36).toFixed(3);

    return createOilDabMesh(
      count,
      {
        aPos: [new Float32Array(posArr.length ? posArr : [0, -100, 0]), 3],
        aNrm: [new Float32Array(nrmArr.length ? nrmArr : [0, 1, 0]), 3],
        aDir: [new Float32Array(dirArr.length ? dirArr : [1, 0, 0]), 3],
        aData: [new Float32Array(dataArr.length ? dataArr : [1, 0.01, 0.01, 0]), 4],
        aMore: [new Float32Array(moreArr.length ? moreArr : [1, 0, 0]), 3],
      },
      {
        name: opts.name ?? 'OilSurfaceDabs',
        order: opts.order ?? 0,
        stencilRef: opts.stencilRef,
        impastoScale: opts.impastoScale ?? 1.05,
        linearGain: opts.linearGain ?? 1.0,
        minPx: opts.minPx ?? [3.5, 6.0],
        maxPx: opts.maxPx ?? [220, 420],
        cells: [0, 8],
        head: /* glsl */ `
          in vec3 aPos;
          in vec3 aNrm;
          in vec3 aDir;
          in vec4 aData;
          in vec3 aMore;
          const vec3 PAL_L[${nPal}] = vec3[${nPal}](${listL});
          const vec3 PAL_M[${nPal}] = vec3[${nPal}](${listM});
          const vec3 PAL_S[${nPal}] = vec3[${nPal}](${listS});
          const float PAL_B[${nPal}] = float[${nPal}](${listB});
        `,
        body: /* glsl */ `
          void makeDab(inout Dab d) {
            vec3 Nn = normalize(aNrm);
            // Backface cull outward-facing strokes gently so interior/far-side faces don't overdraw
            if (dot(Nn, normalize(cameraPosition - aPos)) < -0.12) {
              d.alive = 0.0;
              return;
            }
            vec4 r = hash4(aData.x);
            int k = clamp(int(aData.w + 0.5), 0, ${nPal - 1});
            float ndl = dot(Nn, uSunDir);
            float skyLift = max(Nn.y, 0.0) * 0.22;
            float lit = clamp(ndl * 0.62 + 0.42 + skyLift, 0.0, 1.0) * aMore.x;
            vec3 c = paint3(PAL_L[k], PAL_M[k], PAL_S[k], lit, r.x);
            // Warm lantern catchlight near the traveler's staff
            float lamp = lampAt(aPos, Nn);
            c += uLampCol * lamp * 0.42;
            c = jitterPigment(c, r.yzw, ${jitterAmt});
            vec3 c2 = jitterPigment(c * PAL_B[k], r.wxy, ${jitterAmt} * 1.15);
            d.pos = aPos;
            d.nrm = Nn;
            d.dir = aDir;
            d.size = aData.yz;
            d.c1 = hazedPigment(c, aPos, ${fogMult});
            d.c2 = hazedPigment(c2, aPos, ${fogMult});
            d.seed = aData.x;
            d.lie = 1.0;
            d.height = aMore.y;
            d.glaze = aMore.z;
          }
        `,
      }
    );
  }

  return {
    addStroke,
    addGeometry,
    build,
    get count() {
      return posArr.length / 3;
    },
  };
}
