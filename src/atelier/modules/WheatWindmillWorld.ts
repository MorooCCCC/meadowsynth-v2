import * as THREE from 'three';
import {
  RENDER_ORDER,
  applyPortalStencil,
  makeStencilShaderMat,
  mergeSculptedParts,
  type PocketWorldHandle,
} from './types';
import { createPainterlyMaterial, WORLD_ATMO_UNIFORMS } from '../../engine/PainterlyMaterial';
import { createOilDabMesh } from '../../engine/OilDabSystem';
import { type PainterlyTextureBank } from '../../engine/TextureBakery';

function srgbVec3(hex: string): THREE.Vector3 {
  const c = new THREE.Color(hex).convertLinearToSRGB();
  return new THREE.Vector3(c.r, c.g, c.b);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Shared winding country footpath centerline X(z) used consistently by terrain shader,
 * terrain depression sculpting, and 1,200 wheat tufts so the sandy track leads cleanly to the windmill doorstep.
 */
function samplePathX(z: number): number {
  const t = THREE.MathUtils.clamp((-z - 0.2) / 5.2, 0, 1.25);
  return 0.5 + 0.22 * t * t - Math.sin(t * Math.PI) * 0.4;
}

function samplePathHalfW(z: number): number {
  const t = THREE.MathUtils.clamp((-z - 0.2) / 5.2, 0, 1.0);
  return THREE.MathUtils.lerp(0.31, 0.22, t);
}

/**
 * Lowered organic rolling meadow hillside elevation profile (~25% lower crest):
 * - Meets the portal threshold cleanly at y = 0.032, z = -0.18
 * - Rises gently across undulating swells to a crest at y ~ 0.98, z ~ -5.55
 *   so golden wheat occupies the lower 45-50% of the portal while the full whitewashed windmill
 *   stands tall and unobstructed in the upper cerulean half!
 */
function sampleHillHeight(x: number, z: number): number {
  const frontSlope = smoothstep(-0.18, -5.55, z);
  const backDrop = smoothstep(-5.55, -8.8, z);
  const farRidge = smoothstep(-8.0, -9.85, z);

  let y = 0.032 + 0.96 * frontSlope - 0.46 * backDrop + 0.18 * farRidge;

  // Asymmetric countryside swells (breaks spherical symmetry)
  const swellL = Math.exp(-(((x + 1.25) * (x + 1.25)) / 2.9 + ((z + 4.85) * (z + 4.85)) / 2.5));
  const swellR = Math.exp(-(((x - 2.45) * (x - 2.45)) / 3.1 + ((z + 5.15) * (z + 5.15)) / 2.4));
  const swellFg = Math.exp(-(((x - 1.32) * (x - 1.32)) / 1.35 + ((z + 2.25) * (z + 2.25)) / 1.5));
  const undulation = 0.026 * Math.sin(x * 0.92 + z * 0.58) * smoothstep(-0.35, -2.0, z);
  y += (swellL * 0.11 + swellR * 0.1 + swellFg * 0.04 + undulation) * smoothstep(-0.25, -1.6, z);

  // Level knoll pad anchoring the hilltop windmill plinth at (0.76, -5.65)
  const dxMill = x - 0.76;
  const dzMill = z + 5.65;
  const millPad = Math.exp(-(dxMill * dxMill + dzMill * dzMill) / 0.62);
  y = THREE.MathUtils.lerp(y, 0.985, millPad * 0.88);

  // Subtle sunken dirt footpath trough with twin wheel/foot rut relief
  const pathFade = smoothstep(-0.12, -0.45, z) * smoothstep(-5.52, -4.9, z);
  if (pathFade > 0.001) {
    const d = x - samplePathX(z);
    const hw = samplePathHalfW(z);
    const trackDip = Math.exp(-((d / hw) * (d / hw)) * 2.1);
    const rutPos = (Math.abs(d) - 0.38 * hw) / (0.18 * hw);
    const ruts = Math.exp(-rutPos * rutPos * 2.4);
    y -= (trackDip * 0.022 + ruts * 0.01) * pathFade;
  }

  return y;
}

/** Paint linear vertex color + shared shader tag attributes (`aWinGlow`, `aUsePlaster`) for single-DC static merging. */
function tagStaticPart(
  geo: THREE.BufferGeometry,
  hex: string,
  usePlaster: number,
  winGlow = 0
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const count = pos.count;
  const col = new THREE.Color(hex);
  const colors = new Float32Array(count * 3);
  const plasterArr = new Float32Array(count);
  const glowArr = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    colors[i * 3 + 0] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
    plasterArr[i] = usePlaster;
    glowArr[i] = winGlow;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aUsePlaster', new THREE.BufferAttribute(plasterArr, 1));
  geo.setAttribute('aWinGlow', new THREE.BufferAttribute(glowArr, 1));
  return geo;
}

/** Paint linear vertex color across a BufferGeometry (used for merged rotor mesh). */
function tintPart(geo: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const count = pos.count;
  const col = new THREE.Color(hex);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3 + 0] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Build a silky botanical wheat stalk (stem 2..3 segs, leaf 2 segs, ear 2 segs). */
function appendWheatStalk(
  parts: THREE.BufferGeometry[],
  offsetX: number,
  offsetZ: number,
  heightScale: number,
  leanX: number,
  leanZ: number,
  stemSegs: number,
  includeLeaf: boolean,
  earAngles: number[]
): void {
  const stemH = 0.6 * heightScale;
  const earStart = 0.52 * heightScale;
  const earLen = 0.42 * heightScale;
  const totalH = earStart + earLen;
  const tipBendZ = 0.075 * heightScale;

  // 1) Tapered curved stem
  const stem = new THREE.PlaneGeometry(0.026, stemH, 1, stemSegs);
  stem.translate(0, stemH * 0.5, 0);
  const stPos = stem.getAttribute('position') as THREE.BufferAttribute;
  const stUv = stem.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < stPos.count; i++) {
    const x = stPos.getX(i);
    const y = stPos.getY(i);
    const t = THREE.MathUtils.clamp(y / stemH, 0, 1);
    const w = 1.0 - t * 0.45;
    const hNorm = THREE.MathUtils.clamp(y / totalH, 0, 1);
    stPos.setXYZ(
      i,
      offsetX + x * w + t * leanX * 0.55,
      y * (1.0 - t * t * 0.04),
      offsetZ + t * t * tipBendZ + t * leanZ * 0.55
    );
    stUv.setXY(i, 0.12, hNorm);
  }
  stem.computeVertexNormals();
  parts.push(stem);

  // 2) Slender arching wheat leaf blade (2 vertical segs)
  if (includeLeaf) {
    const leafLen = 0.34 * heightScale;
    const leaf = new THREE.PlaneGeometry(0.032, leafLen, 1, 2);
    leaf.translate(0, leafLen * 0.5, 0);
    const lPos = leaf.getAttribute('position') as THREE.BufferAttribute;
    const lUv = leaf.getAttribute('uv') as THREE.BufferAttribute;
    const startY = 0.22 * heightScale;
    for (let i = 0; i < lPos.count; i++) {
      const lx = lPos.getX(i);
      const ly = lPos.getY(i);
      const t = THREE.MathUtils.clamp(ly / leafLen, 0, 1);
      const taper = Math.sin(t * Math.PI * 0.85 + 0.15) * (1.0 - t * 0.55);
      const archX = offsetX - (t * 0.125 + t * t * 0.045) + 0.35 * leanX;
      const archY = startY + ly * (1.0 - t * 0.46);
      const archZ = offsetZ + t * 0.055 + 0.35 * leanZ;
      lPos.setXYZ(i, lx * taper + archX, archY, archZ);
      lUv.setXY(i, 0.3, THREE.MathUtils.clamp(archY / totalH, 0.1, 0.72));
    }
    leaf.computeVertexNormals();
    parts.push(leaf);
  }

  // 3) Fuller golden wheat-ear head (2 vertical segs per crossed ear plane)
  const stemTopX = offsetX + leanX * 0.55;
  const stemTopZ = offsetZ + tipBendZ + leanZ * 0.55;
  for (const ang of earAngles) {
    const ear = new THREE.PlaneGeometry(0.072, earLen, 1, 2);
    ear.translate(0, earLen * 0.5, 0);
    ear.rotateY(ang);
    const ePos = ear.getAttribute('position') as THREE.BufferAttribute;
    const eUv = ear.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < ePos.count; i++) {
      const ex = ePos.getX(i);
      const ey = ePos.getY(i);
      const ez = ePos.getZ(i);
      const t = THREE.MathUtils.clamp(ey / earLen, 0, 1);
      const profile = t < 0.5 ? 0.55 + t * 0.9 : Math.max(0.14, (1.0 - t) * 2.0);
      const worldY = earStart + ey * (1.0 - t * t * 0.04);
      const hNorm = THREE.MathUtils.clamp(worldY / totalH, 0.52, 1.0);
      ePos.setXYZ(
        i,
        stemTopX + ex * profile + t * leanX * 0.45,
        worldY,
        stemTopZ + ez * profile + t * t * 0.095 * heightScale + t * leanZ * 0.45
      );
      eUv.setXY(i, 0.85, hNorm);
    }
    ear.computeVertexNormals();
    parts.push(ear);
  }
}

/**
 * Build a fuller twin-stalk wheat tuft prototype:
 * 26 triangles/tuft * 1,200 tufts = 31,200 triangles total in 1 InstancedMesh draw call!
 */
function buildWheatTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  appendWheatStalk(parts, -0.018, -0.01, 1.0, 0.0, 0.0, 3, true, [0.22, 0.22 + Math.PI * 0.48]);
  appendWheatStalk(parts, 0.03, 0.018, 0.85, 0.065, 0.03, 2, false, [0.22 + Math.PI * 0.25]);
  return mergeSculptedParts(parts);
}

/** Build the sculpted rolling meadow hill geometry (42x36 grid for weak-iGPU triangle efficiency). */
function buildTerrainGeometry(): THREE.BufferGeometry {
  const width = 10.0;
  const depth = 9.8;
  const geo = new THREE.PlaneGeometry(width, depth, 42, 36);
  geo.rotateX(-Math.PI * 0.5);
  geo.translate(0.6, 0, -4.98);

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, sampleHillHeight(x, z));
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Center Gateway Pocket World (stencilRef = 2):
 * Vivid Provençal cerulean-to-warm-horizon summer sky, lowered rolling golden wheat hill & winding footpath
 * across the lower 45-52% of the portal, 1,200 swaying honey-gold wheat tufts (~31.2k tris), and
 * unobstructed whitewashed hillside windmill with 4 rotating wooden-lattice sails (5 draw calls total).
 */
export function createWheatWindmillWorld(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank
): PocketWorldHandle {
  const group = new THREE.Group();
  group.name = 'WheatWindmillWorld';

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const instancedMeshes: THREE.InstancedMesh[] = [];

  // -------------------------------------------------------------------------
  // 1) VIVID PROVENCAL SUMMER SKY BACKDROP (renderOrder = POCKET_BG, z = -10.8) [DC 1]
  //    Calibrated to portal sightlines so vUv.y in [0.28..0.76] covers hill crest -> arch crown
  //    with deep cerulean upper sky, turquoise mid sky, warm horizon, and sculpted breeze clouds!
  // -------------------------------------------------------------------------
  const bgGeo = new THREE.PlaneGeometry(24, 8.0);
  const bgMat = makeStencilShaderMat(stencilRef, {
    depthWrite: true,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uBoost: { value: 0 },
      uZenith: { value: srgbVec3('#286FC0') },
      uCerulean: { value: srgbVec3('#4694D8') },
      uMidSky: { value: srgbVec3('#7AC4EA') },
      uHorizon: { value: srgbVec3('#FBF1D4') },
      uApricot: { value: srgbVec3('#FBE4BE') },
      uCloudSun: { value: srgbVec3('#FFFBF0') },
      uCloudShade: { value: srgbVec3('#9BC4E6') },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uBoost;
      uniform vec3 uZenith;
      uniform vec3 uCerulean;
      uniform vec3 uMidSky;
      uniform vec3 uHorizon;
      uniform vec3 uApricot;
      uniform vec3 uCloudSun;
      uniform vec3 uCloudShade;
      varying vec2 vUv;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = mat2(0.82, -0.57, 0.57, 0.82) * p * 2.05;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        float drift = uTime * 0.015;
        float strokeWarp = (fbm(vec2(vUv.x * 8.5 + drift, vUv.y * 12.0)) - 0.5) * 0.032;
        float h = clamp(vUv.y + strokeWarp, 0.0, 1.0);

        // Rich Provençal horizon cream-apricot -> turquoise mid-sky -> vivid cerulean -> cobalt zenith
        vec3 warmHorizon = mix(uApricot, uHorizon, smoothstep(0.18, 0.30, h));
        vec3 col = mix(warmHorizon, uMidSky, smoothstep(0.25, 0.42, h));
        col = mix(col, uCerulean, smoothstep(0.39, 0.58, h));
        col = mix(col, uZenith, smoothstep(0.56, 0.82, h));

        // Rhythmic Van Gogh diagonal sky brushstroke ribbons
        float brushFibers = fbm(vec2(vUv.x * 19.0 - vUv.y * 6.0 + drift * 1.4, vUv.y * 22.0));
        float strokeRib = sin((vUv.x * 16.0 - vUv.y * 7.5 + brushFibers * 2.6) * 3.14159) * 0.5 + 0.5;
        col = mix(col, mix(uCerulean, uMidSky, 0.5), smoothstep(0.45, 0.88, brushFibers) * strokeRib * 0.24 * smoothstep(0.30, 0.50, h));

        // Soft sunlit Provençal cumulus breeze puffs floating along the lower-mid horizon flanks
        vec2 cloudUv = vec2(vUv.x * 5.2 + drift * 0.75, vUv.y * 6.5);
        float cBase = fbm(cloudUv + vec2(fbm(cloudUv * 1.7) * 0.42, 0.0));
        float cumulusBand = smoothstep(0.26, 0.34, vUv.y) * (1.0 - smoothstep(0.44, 0.58, vUv.y));
        float cloudMass = smoothstep(0.52, 0.76, cBase) * cumulusBand;

        float wispBand = smoothstep(0.48, 0.56, vUv.y) * (1.0 - smoothstep(0.68, 0.84, vUv.y));
        float wispNoise = fbm(vec2(vUv.x * 7.0 - vUv.y * 3.2 + drift * 1.1, vUv.y * 11.0));
        float wisps = smoothstep(0.60, 0.82, wispNoise) * wispBand * 0.42;

        float cloudTopLight = smoothstep(0.31, 0.45, vUv.y + (cBase - 0.5) * 0.14);
        vec3 cloudCol = mix(uCloudShade, uCloudSun, cloudTopLight);
        col = mix(col, cloudCol, clamp(cloudMass * 0.76 + wisps * 0.42, 0.0, 0.78));

        // Warm horizon glow behind the distant ridge + gentle hover radiance
        float horizonGlow = exp(-pow((vUv.y - 0.27) / 0.08, 2.0)) * 0.10;
        col += vec3(0.98, 0.90, 0.70) * (horizonGlow + 0.07 * uBoost);

        gl_FragColor = vec4(pow(max(col, vec3(0.0)), vec3(2.2)), 1.0);
      }
    `,
  });
  const bgMesh = new THREE.Mesh(bgGeo, bgMat);
  bgMesh.position.set(1.2, 2.7, -10.8);
  bgMesh.renderOrder = RENDER_ORDER.POCKET_BG;
  group.add(bgMesh);
  geos.push(bgGeo);
  mats.push(bgMat);

  // -------------------------------------------------------------------------
  // 2) ROLLING GOLDEN MEADOW HILL & WINDING SANDY FOOTPATH [DC 2]
  // -------------------------------------------------------------------------
  const terrainGeo = buildTerrainGeometry();
  const terrainMat = makeStencilShaderMat(stencilRef, {
    side: THREE.FrontSide,
    uniforms: {
      uSunDir: WORLD_ATMO_UNIFORMS.uSunDir,
      uBoost: { value: 0 },
      uSandCore: { value: srgbVec3('#DFBC76') },
      uSandBright: { value: srgbVec3('#EED194') },
      uRutDark: { value: srgbVec3('#A87A3E') },
      uSoilAmber: { value: srgbVec3('#7A4810') },
      uSoilGold: { value: srgbVec3('#C48828') },
      uMeadowOlive: { value: srgbVec3('#9EA43A') },
      uMeadowGold: { value: srgbVec3('#D6B844') },
      uShadowCool: { value: srgbVec3('#4E607A') },
      uSunWarm: { value: srgbVec3('#FCECC0') },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;
      void main() {
        vLocalPos = position;
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uBoost;
      uniform vec3 uSandCore;
      uniform vec3 uSandBright;
      uniform vec3 uRutDark;
      uniform vec3 uSoilAmber;
      uniform vec3 uSoilGold;
      uniform vec3 uMeadowOlive;
      uniform vec3 uMeadowGold;
      uniform vec3 uShadowCool;
      uniform vec3 uSunWarm;

      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p *= 2.07;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 pXZ = vLocalPos.xz;
        float brush = fbm(vec2(pXZ.x * 3.2 + pXZ.y * 1.4, pXZ.y * 6.4 - pXZ.x * 1.8));
        float fineGrain = noise(pXZ * 22.0);
        float pebble = smoothstep(0.76, 0.92, noise(pXZ * 38.0));

        // Exact winding sandy footpath alignment matching JS samplePathX(z)
        float pathT = clamp((-pXZ.y - 0.2) / 5.2, 0.0, 1.25);
        float pathCenter = 0.50 + 0.22 * pathT * pathT - sin(pathT * 3.14159265) * 0.40;
        float pathHalfW = mix(0.31, 0.22, clamp(pathT, 0.0, 1.0));

        float edgeWobble = (brush - 0.5) * 0.16;
        float signedD = (pXZ.x - pathCenter) / pathHalfW;
        float pathFade = smoothstep(-5.55, -4.98, pXZ.y);
        float pathMask = (1.0 - smoothstep(0.76, 1.10, abs(signedD) + edgeWobble)) * pathFade;

        // Twin wheel/foot ruts + sunlit sandy crown
        float rutBand = exp(-pow((abs(signedD) - 0.38) / 0.18, 2.0));
        float crownBand = 1.0 - smoothstep(0.0, 0.30, abs(signedD));
        vec3 pathCol = mix(uSandCore, uSandBright, crownBand * 0.62 + fineGrain * 0.20);
        pathCol = mix(pathCol, uRutDark, rutBand * (0.72 + 0.26 * brush));
        pathCol = mix(pathCol, uRutDark * 0.84, pebble * 0.36);

        // Deep toasted-amber soil under wheat blending into sunlit olive-gold hillside crest
        float crestBlend = smoothstep(-3.4, -6.0, pXZ.y) * 0.72 + smoothstep(0.68, 1.04, vLocalPos.y) * 0.38;
        vec3 wheatGround = mix(uSoilAmber, uSoilGold, smoothstep(0.25, 0.80, brush));
        vec3 crestMeadow = mix(uMeadowOlive, uMeadowGold, smoothstep(0.32, 0.78, brush + fineGrain * 0.18));
        vec3 hillCol = mix(wheatGround, crestMeadow, clamp(crestBlend, 0.0, 0.92));

        // Grassy verge softly framing the dirt track
        float vergeRing = smoothstep(0.68, 0.96, abs(signedD)) * (1.0 - smoothstep(0.98, 1.32, abs(signedD))) * pathFade;
        hillCol = mix(hillCol, mix(uMeadowOlive, uSoilGold, 0.45), vergeRing * 0.55);

        vec3 albedo = mix(hillCol, pathCol, pathMask);

        // Contact AO ring grounding the whitewashed windmill stone plinth
        float dMill = length(pXZ - vec2(0.76, -5.65));
        float millAO = 1.0 - smoothstep(0.34, 0.86, dMill);
        albedo = mix(albedo, albedo * vec3(0.56, 0.58, 0.66), millAO * 0.58);

        // Calibrated directional sunlight + cool Impressionist shadow shading (non-clipping!)
        vec3 N = normalize(vWorldNorm);
        float ndl = dot(N, normalize(uSunDir));
        float sunLit = smoothstep(-0.22, 0.68, ndl + (brush - 0.5) * 0.12);

        vec3 litTint = mix(uShadowCool, uSunWarm, sunLit);
        vec3 shaded = albedo * mix(vec3(0.66, 0.72, 0.84), vec3(1.06, 1.03, 0.96), sunLit);
        shaded = mix(shaded, shaded * litTint * 1.05, 0.20);
        shaded *= (1.0 + 0.05 * uBoost);

        gl_FragColor = vec4(pow(max(shaded, vec3(0.0)), vec3(2.2)), 1.0);
      }
    `,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  group.add(terrainMesh);
  geos.push(terrainGeo);
  mats.push(terrainMat);

  // -------------------------------------------------------------------------
  // 3) 1,200 SWAYING HONEY-GOLD WHEAT TUFTS (~31.2k TRIS IN 1 DRAW CALL) [DC 3]
  //    Lowered height profile so wheat waves sit across the lower ~45-50% of the
  //    portal, shaded from #7A420C burnt-ochre roots -> toasted honey-gold & cream-gold
  //    wind crests (NO clipped neon yellow!).
  // -------------------------------------------------------------------------
  const wheatGeo = buildWheatTuftGeometry();
  const wheatMat = makeStencilShaderMat(stencilRef, {
    side: THREE.DoubleSide,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uSunDir: WORLD_ATMO_UNIFORMS.uSunDir,
      uBoost: { value: 0 },
      uRootCol: { value: srgbVec3('#7A420C') },
      uStemCol: { value: srgbVec3('#B46D16') },
      uCrestCol: { value: srgbVec3('#F7E39A') },
    },
    vertexShader: `
      attribute float aPh;
      attribute vec3 aCol;
      uniform float uTime;
      uniform float uBoost;
      varying float vY;
      varying float vPart;
      varying vec3 vCol;
      varying float vWave;
      varying vec3 vWorldNorm;

      void main() {
        vY = clamp(uv.y, 0.0, 1.0);
        vPart = uv.x;
        vCol = aCol;

        vec2 instXZ = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        float speed = 2.15 + uBoost * 0.45;
        float gust1 = sin(dot(instXZ, vec2(0.84, 0.54)) * 1.55 - uTime * speed + aPh * 0.18);
        float gust2 = cos(dot(instXZ, vec2(-0.45, 0.89)) * 2.45 - uTime * 3.15 + aPh * 0.42);
        float gust = (gust1 * 0.135 + gust2 * 0.038) * (1.0 + uBoost * 0.35);

        vWave = clamp(gust1 * 0.5 + 0.5, 0.0, 1.0);
        vWorldNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);

        float bend = vY * vY;
        vec3 p = position;
        p.x += gust * bend;
        p.z += gust * 0.42 * bend;
        p.y -= abs(gust) * 0.15 * bend;

        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform vec3 uRootCol;
      uniform vec3 uStemCol;
      uniform vec3 uCrestCol;
      varying float vY;
      varying float vPart;
      varying vec3 vCol;
      varying float vWave;
      varying vec3 vWorldNorm;

      void main() {
        // Burnt-ochre shadow roots (#7A420C) -> toasted amber stem -> painterly honey-gold ears
        vec3 col = mix(uRootCol, uStemCol, smoothstep(0.05, 0.44, vY));
        col = mix(col, vCol, smoothstep(0.28, 0.72, vY));

        if (vPart < 0.45) {
          col *= mix(vec3(0.80, 0.74, 0.56), vec3(0.98, 0.94, 0.82), vY);
        } else {
          float kernels = sin(vY * 82.0) * 0.5 + 0.5;
          col *= (0.90 + 0.16 * kernels);
        }

        // Warm sunlit honey vs deep amber shadow modulation (calibrated below HDR neon bloom)
        vec3 N = normalize(vWorldNorm) * (gl_FrontFacing ? 1.0 : -1.0);
        float sunFace = dot(N, normalize(uSunDir)) * 0.5 + 0.5;
        col *= mix(vec3(0.72, 0.52, 0.32), vec3(1.03, 0.98, 0.88), sunFace);

        // Warm sunlit cream-gold crest shimmer along undulating wind waves
        float tipLight = pow(max(0.0, vY), 1.65) * (0.28 + 0.72 * vWave);
        col = mix(col, uCrestCol, clamp(tipLight * 0.42, 0.0, 0.45));

        gl_FragColor = vec4(pow(max(col, vec3(0.0)), vec3(2.2)), 1.0);
      }
    `,
  });

  const wheatCount = 1200;
  const wheatInst = new THREE.InstancedMesh(wheatGeo, wheatMat, wheatCount);
  wheatInst.renderOrder = RENDER_ORDER.POCKET_OPAQUE;

  const wPh = new Float32Array(wheatCount);
  const wCol = new Float32Array(wheatCount * 3);
  const wheatPalette = ['#E8B84B', '#D69830', '#F7DC7E', '#DFAC3A'].map(srgbVec3);

  const dummy = new THREE.Object3D();
  let rngState = 48271;
  const rng = () => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  let placed = 0;
  let attempts = 0;
  while (placed < wheatCount && attempts < wheatCount * 10) {
    attempts++;
    const zRand = Math.pow(rng(), 0.84);
    const wz = -0.22 - zRand * 6.35;
    const xSpan = THREE.MathUtils.lerp(1.4, 2.95, zRand);
    const centerBias = THREE.MathUtils.lerp(0.18, 0.8, zRand);
    const wx = centerBias + (rng() * 2 - 1) * xSpan;

    const pathCenter = samplePathX(wz);
    const pathHW = samplePathHalfW(wz);
    const distFromPath = Math.abs(wx - pathCenter);

    // Keep the winding sandy footpath cleanly clear up to the windmill doorstep
    if (wz > -5.38 && distFromPath < pathHW + 0.085) {
      continue;
    }

    // Keep the windmill stone plinth collar and front doorway approach clear!
    const distMill = Math.hypot(wx - 0.76, wz + 5.65);
    if (distMill < 0.72) {
      continue;
    }
    if (wz < -4.4 && wz > -5.5 && Math.abs(wx - 0.68) < 0.36) {
      continue;
    }

    const wy = sampleHillHeight(wx, wz) - 0.02;
    dummy.position.set(wx, wy, wz);

    // Cohesive Van Gogh swirling field lean
    const windAngle = -0.26 + Math.sin(wx * 0.85 + wz * 0.62) * 0.14 + (rng() - 0.5) * 0.22;
    dummy.rotation.set(0.12 + rng() * 0.15, rng() * Math.PI * 2, windAngle);

    // Lowered wheat height (~25% reduction) + gentle crest trim so the full windmill shines!
    const crestTrim = 1.0 - 0.32 * smoothstep(-3.6, -5.6, wz);
    const pathEdgeBoost = distFromPath < pathHW + 0.25 ? 0.9 : 1.0;
    const scXZ = (0.78 + rng() * 0.34) * pathEdgeBoost;
    const scY = (0.58 + rng() * 0.28) * crestTrim;
    dummy.scale.set(scXZ, scY, scXZ);
    dummy.updateMatrix();
    wheatInst.setMatrixAt(placed, dummy.matrix);

    wPh[placed] = wx * 0.75 + wz * 0.55 + rng() * 1.4;
    const c = wheatPalette[Math.floor(rng() * wheatPalette.length)];
    wCol[placed * 3 + 0] = c.x;
    wCol[placed * 3 + 1] = c.y;
    wCol[placed * 3 + 2] = c.z;
    placed++;
  }
  wheatInst.count = placed;
  wheatInst.instanceMatrix.needsUpdate = true;
  wheatInst.computeBoundingSphere();
  wheatGeo.setAttribute('aPh', new THREE.InstancedBufferAttribute(wPh, 1));
  wheatGeo.setAttribute('aCol', new THREE.InstancedBufferAttribute(wCol, 3));

  group.add(wheatInst);
  instancedMeshes.push(wheatInst);
  geos.push(wheatGeo);
  mats.push(wheatMat);

  // -------------------------------------------------------------------------
  // 4) CRISP ARCHITECTURAL WHITEWASHED STONE WINDMILL [DC 4, 5]
  //    Seated proudly on the lowered crest at (0.76, 0.98, -5.65), scale 0.94,
  //    merging tower + static architectural details into 1 draw call (-1 DC)!
  // -------------------------------------------------------------------------
  const millGroup = new THREE.Group();
  millGroup.name = 'HilltopWindmill';
  millGroup.position.set(0.76, 0.98, -5.65);
  millGroup.rotation.y = -0.22;
  millGroup.scale.setScalar(0.94);
  group.add(millGroup);

  // 4A) Merged Static Windmill (Whitewashed Plaster Tower + Stone Plinth + Door + Windows + Roof + Tail-Pole) [DC 4]
  const staticParts: THREE.BufferGeometry[] = [];
  const pushTower = (geo: THREE.BufferGeometry) => {
    staticParts.push(tagStaticPart(geo, '#FAF2E2', 1, 0));
  };
  const pushDetail = (geo: THREE.BufferGeometry, hex: string, winGlow = 0) => {
    staticParts.push(tagStaticPart(geo, hex, 0, winGlow));
  };

  // Tapered whitewashed plaster/stone tower drum (uses bank.cc0.plasterAlbedo/Normal via aUsePlaster = 1)
  const towerProfile = [
    new THREE.Vector2(0.45, 0.16),
    new THREE.Vector2(0.425, 0.45),
    new THREE.Vector2(0.365, 0.92),
    new THREE.Vector2(0.302, 1.36),
    new THREE.Vector2(0.318, 1.42),
    new THREE.Vector2(0.292, 1.45),
  ];
  pushTower(new THREE.LatheGeometry(towerProfile, 20));

  // Dressed stone base plinth ring (extended cleanly into hilltop crest) + collar + doorstep
  pushDetail(new THREE.CylinderGeometry(0.462, 0.55, 0.42, 16).translate(0, -0.01, 0), '#9E9079');
  pushDetail(new THREE.CylinderGeometry(0.454, 0.488, 0.048, 16).translate(0, 0.21, 0), '#BDB098');
  pushDetail(new THREE.BoxGeometry(0.36, 0.14, 0.24).translate(0, 0.02, 0.47), '#B5A68C');

  // Recessed dark timber arched doorway + stone/oak surround + iron strap hinges
  pushDetail(new THREE.BoxGeometry(0.058, 0.26, 0.08).translate(-0.115, 0.31, 0.425), '#68503B');
  pushDetail(new THREE.BoxGeometry(0.058, 0.26, 0.08).translate(0.115, 0.31, 0.425), '#68503B');
  pushDetail(new THREE.TorusGeometry(0.115, 0.028, 7, 16, Math.PI).translate(0, 0.44, 0.425), '#68503B');
  pushDetail(new THREE.BoxGeometry(0.19, 0.26, 0.06).translate(0, 0.31, 0.398), '#3A2315');
  pushDetail(
    new THREE.CylinderGeometry(0.095, 0.095, 0.055, 12, 1, false, 0, Math.PI)
      .rotateZ(Math.PI * 0.5)
      .rotateY(Math.PI * 0.5)
      .translate(0, 0.44, 0.398),
    '#3A2315'
  );
  pushDetail(new THREE.BoxGeometry(0.16, 0.02, 0.014).translate(0, 0.26, 0.432), '#262C33');
  pushDetail(new THREE.BoxGeometry(0.16, 0.02, 0.014).translate(0, 0.38, 0.432), '#262C33');

  // Glowing warm upper loft window (front wall at y = 0.90) with crisp dark walnut mullions
  const frontWinTilt = new THREE.Matrix4()
    .makeTranslation(0, 0.9, 0.352)
    .multiply(new THREE.Matrix4().makeRotationX(-0.12));
  const addFrontWin = (g: THREE.BufferGeometry, hex: string, glow = 0) => {
    pushDetail(g.applyMatrix4(frontWinTilt), hex, glow);
  };
  addFrontWin(new THREE.BoxGeometry(0.165, 0.03, 0.055).translate(0, -0.092, 0.008), '#462B1A');
  addFrontWin(new THREE.BoxGeometry(0.165, 0.026, 0.048).translate(0, 0.092, 0.005), '#462B1A');
  addFrontWin(new THREE.BoxGeometry(0.028, 0.195, 0.048).translate(-0.072, 0, 0.005), '#462B1A');
  addFrontWin(new THREE.BoxGeometry(0.028, 0.195, 0.048).translate(0.072, 0, 0.005), '#462B1A');
  addFrontWin(new THREE.BoxGeometry(0.018, 0.165, 0.024).translate(0, 0, 0.016), '#462B1A');
  addFrontWin(new THREE.BoxGeometry(0.128, 0.018, 0.024).translate(0, 0.005, 0.016), '#462B1A');
  addFrontWin(new THREE.BoxGeometry(0.12, 0.16, 0.02), '#FFE08A', 1);

  // Small warm left-flank loft window (reads sharply in 3/4 Ref-0 silhouette)
  const sideWinMat = new THREE.Matrix4()
    .makeTranslation(-0.352, 0.86, 0.04)
    .multiply(new THREE.Matrix4().makeRotationY(-Math.PI * 0.48))
    .multiply(new THREE.Matrix4().makeRotationX(-0.12));
  const addSideWin = (g: THREE.BufferGeometry, hex: string, glow = 0) => {
    pushDetail(g.applyMatrix4(sideWinMat), hex, glow);
  };
  addSideWin(new THREE.BoxGeometry(0.115, 0.024, 0.042).translate(0, -0.07, 0.006), '#462B1A');
  addSideWin(new THREE.BoxGeometry(0.115, 0.022, 0.04).translate(0, 0.07, 0.004), '#462B1A');
  addSideWin(new THREE.BoxGeometry(0.024, 0.15, 0.04).translate(-0.048, 0, 0.004), '#462B1A');
  addSideWin(new THREE.BoxGeometry(0.024, 0.15, 0.04).translate(0.048, 0, 0.004), '#462B1A');
  addSideWin(new THREE.BoxGeometry(0.08, 0.125, 0.018), '#FFE08A', 1);

  // Dark terracotta/slate 3-tier conical shingle roof cap + stepped eave shadow collars + finial spire
  pushDetail(new THREE.CylinderGeometry(0.362, 0.362, 0.032, 18).translate(0, 1.435, 0), '#4B2D1F');
  pushDetail(new THREE.ConeGeometry(0.384, 0.23, 18).translate(0, 1.545, 0), '#714331');
  pushDetail(new THREE.CylinderGeometry(0.275, 0.275, 0.022, 18).translate(0, 1.57, 0), '#4D2E20');
  pushDetail(new THREE.ConeGeometry(0.288, 0.22, 18).translate(0, 1.675, 0), '#7B4A36');
  pushDetail(new THREE.CylinderGeometry(0.165, 0.165, 0.022, 18).translate(0, 1.71, 0), '#4D2E20');
  pushDetail(new THREE.ConeGeometry(0.175, 0.24, 18).translate(0, 1.825, 0), '#86523C');
  pushDetail(new THREE.CylinderGeometry(0.02, 0.034, 0.09, 10).translate(0, 1.945, 0), '#3B2D24');
  pushDetail(new THREE.SphereGeometry(0.03, 8, 6).translate(0, 1.99, 0), '#3B2D24');

  // Front pitched dormer hood + heavy wooden windshaft beam & iron bearing collar
  pushDetail(new THREE.BoxGeometry(0.15, 0.14, 0.18).translate(0, 1.38, 0.29), '#583724');
  pushDetail(
    new THREE.ConeGeometry(0.115, 0.11, 4).rotateY(Math.PI * 0.25).translate(0, 1.495, 0.305),
    '#7B4A36'
  );
  pushDetail(new THREE.BoxGeometry(0.068, 0.068, 0.22).translate(0, 1.38, 0.35), '#462B1A');
  pushDetail(
    new THREE.CylinderGeometry(0.048, 0.048, 0.034, 10).rotateX(Math.PI * 0.5).translate(0, 1.38, 0.42),
    '#2B3139'
  );

  // Rear wooden tail-pole brace + twin diagonal brace struts anchoring the rotating cap
  const tailStart = new THREE.Vector3(0, 1.44, -0.22);
  const tailEnd = new THREE.Vector3(0, 0.02, -0.86);
  const tailMid = tailStart.clone().lerp(tailEnd, 0.5);
  const tailLen = tailStart.distanceTo(tailEnd);
  const tailQuat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    tailEnd.clone().sub(tailStart).normalize()
  );
  pushDetail(
    new THREE.BoxGeometry(0.048, tailLen, 0.048)
      .applyQuaternion(tailQuat)
      .translate(tailMid.x, tailMid.y, tailMid.z),
    '#462B1A'
  );

  for (const side of [-1, 1]) {
    const braceStart = new THREE.Vector3(side * 0.21, 1.36, -0.17);
    const braceEnd = new THREE.Vector3(0, 0.5, -0.64);
    const braceMid = braceStart.clone().lerp(braceEnd, 0.5);
    const braceLen = braceStart.distanceTo(braceEnd);
    const braceQuat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      braceEnd.clone().sub(braceStart).normalize()
    );
    pushDetail(
      new THREE.BoxGeometry(0.032, braceLen, 0.032)
        .applyQuaternion(braceQuat)
        .translate(braceMid.x, braceMid.y, braceMid.z),
      '#462B1A'
    );
  }

  const staticGeo = mergeSculptedParts(staticParts);
  const staticMat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.cc0.plasterAlbedo,
    normalMap: bank.cc0.plasterNormal,
    normalScale: 0.48,
    roughness: 0.85,
    shadowLift: 0.56,
    sunRim: 0.28,
    highlightGlow: 0.14,
    albedoLift: 0.84,
    fogScale: 0,
    stencilRef,
  });
  staticMat.vertexColors = true;
  applyPortalStencil(staticMat, stencilRef);

  const prevCompile = staticMat.onBeforeCompile;
  staticMat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(staticMat, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aUsePlaster;
         attribute float aWinGlow;
         varying float vUsePlaster;
         varying float vWinGlow;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vUsePlaster = aUsePlaster;
         vWinGlow = aWinGlow;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vUsePlaster;
         varying float vWinGlow;`
      )
      .replace(
        'diffuseColor *= sampledDiffuseColor;',
        'diffuseColor *= mix(vec4(1.0), sampledDiffuseColor, vUsePlaster);'
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
         if (vWinGlow > 0.5) {
           diffuseColor.rgb = vec3(0.16, 0.09, 0.02);
           totalEmissiveRadiance += vec3(1.90, 1.20, 0.36);
         }`
      );
  };
  staticMat.customProgramCacheKey = () => 'meadow-painterly-std-v2-mill-merged';

  const windmillStaticMesh = new THREE.Mesh(staticGeo, staticMat);
  windmillStaticMesh.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  millGroup.add(windmillStaticMesh);
  geos.push(staticGeo);
  mats.push(staticMat);

  // 4B) 4 Razor-Crisp Rotating Wooden-Lattice Canvas Sails (merged into 1 draw call!) [DC 5]
  const rotorParts: THREE.BufferGeometry[] = [];
  const pushRotor = (geo: THREE.BufferGeometry, hex: string) => {
    rotorParts.push(tintPart(geo, hex));
  };

  // Center walnut-oak windshaft hub boss + iron hub bolt plate
  pushRotor(
    new THREE.CylinderGeometry(0.056, 0.064, 0.085, 10).rotateX(Math.PI * 0.5),
    '#462B1A'
  );
  pushRotor(
    new THREE.CylinderGeometry(0.032, 0.032, 0.026, 8).rotateX(Math.PI * 0.5).translate(0, 0, 0.046),
    '#293038'
  );

  // 4 symmetrical lattice sail arms with proud walnut cross-bars & stringers over warm ivory canvas
  const rungPositions = [0.16, 0.26, 0.36, 0.46, 0.56];
  for (let i = 0; i < 4; i++) {
    const armRot = (i * Math.PI) / 2 + 0.42;
    const armMat = new THREE.Matrix4().makeRotationZ(armRot);
    const addArm = (g: THREE.BufferGeometry, hex: string) => {
      pushRotor(g.applyMatrix4(armMat), hex);
    };

    // Bold tapered central walnut-oak sail stock
    const stock = new THREE.BoxGeometry(0.042, 0.57, 0.028, 1, 3, 1);
    stock.translate(0, 0.315, 0);
    const sp = stock.getAttribute('position') as THREE.BufferAttribute;
    for (let k = 0; k < sp.count; k++) {
      const t = THREE.MathUtils.clamp((sp.getY(k) - 0.03) / 0.57, 0, 1);
      sp.setX(k, sp.getX(k) * (1.0 - t * 0.28));
    }
    stock.computeVertexNormals();
    addArm(stock, '#462B1A');

    // Leading-edge trim bar + 2 longitudinal lattice stringers (proud in +Z so grid reads crisply from afar)
    addArm(new THREE.BoxGeometry(0.022, 0.43, 0.018).translate(-0.046, 0.365, 0.008), '#523320');
    addArm(new THREE.BoxGeometry(0.022, 0.42, 0.018).translate(0.088, 0.365, 0.013), '#462B1A');
    addArm(new THREE.BoxGeometry(0.024, 0.42, 0.018).translate(0.194, 0.365, 0.01), '#462B1A');

    // 5 crisp perpendicular wooden cross-bars cutting cleanly across the canvas face
    for (const ry of rungPositions) {
      addArm(new THREE.BoxGeometry(0.258, 0.026, 0.018).translate(0.075, ry, 0.012), '#462B1A');
    }

    // Warm sunlit ivory-cream canvas sailcloth with slight aerodynamic camber behind the wood grid
    const canvasGeo = new THREE.PlaneGeometry(0.166, 0.32, 2, 3);
    canvasGeo.translate(0.106, 0.41, -0.002);
    const cp = canvasGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let k = 0; k < cp.count; k++) {
      const u = THREE.MathUtils.clamp((cp.getX(k) - 0.023) / 0.166, 0, 1);
      cp.setZ(k, -0.002 - Math.sin(u * Math.PI) * 0.012);
    }
    canvasGeo.computeVertexNormals();
    addArm(canvasGeo, '#FDF4DC');
  }

  const rotorGeo = mergeSculptedParts(rotorParts);
  const rotorMat = createPainterlyMaterial({
    color: '#FFFFFF',
    normalMap: bank.impastoNormal,
    normalScale: 0.34,
    roughness: 0.78,
    shadowLift: 0.48,
    sunRim: 0.3,
    highlightGlow: 0.2,
    side: THREE.DoubleSide,
    fogScale: 0,
    stencilRef,
  });
  rotorMat.vertexColors = true;
  applyPortalStencil(rotorMat, stencilRef);

  const rotorMesh = new THREE.Mesh(rotorGeo, rotorMat);
  rotorMesh.position.set(0, 1.38, 0.455);
  rotorMesh.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  rotorMesh.castShadow = false;
  millGroup.add(rotorMesh);
  geos.push(rotorGeo);
  mats.push(rotorMat);

  // Explicit castShadow = false on all pocket meshes (0 shadow DCs)
  bgMesh.castShadow = false;
  terrainMesh.castShadow = false;
  wheatInst.castShadow = false;
  windmillStaticMesh.castShadow = false;

  // -------------------------------------------------------------------------
  // 5) CENTER PORTAL WORLD-PINNED OIL DABS (~2,400 dabs in 1 InstancedMesh) [DC 6]
  //    - Swirling Van Gogh/Sorolla cerulean & cream dabs in the sky behind windmill
  //    - Animated honey-gold & toasted-amber wind-swept oil strokes over wheat slopes
  //    - Warm sunlit ochre brush strokes along the winding earthen country path
  // -------------------------------------------------------------------------
  const centerOilDabs = buildCenterPortalOilDabs(stencilRef);
  centerOilDabs.castShadow = false;
  centerOilDabs.receiveShadow = false;
  group.add(centerOilDabs);
  geos.push(centerOilDabs.geometry);
  mats.push(centerOilDabs.material as THREE.Material);
  const oilDabMat = centerOilDabs.material as THREE.ShaderMaterial;

  return {
    group,
    update: (dt: number, _elapsed: number, boost: number) => {
      bgMat.uniforms.uBoost.value = boost;
      terrainMat.uniforms.uBoost.value = boost;
      wheatMat.uniforms.uBoost.value = boost;
      oilDabMat.uniforms.uBoost.value = boost;
      rotorMesh.rotation.z -= dt * (0.54 + boost * 0.42);
    },
    dispose: () => {
      for (const inst of instancedMeshes) inst.dispose();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      instancedMeshes.length = 0;
      geos.length = 0;
      mats.length = 0;
    },
  };
}

function sampleHillNormal(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  const eps = 0.04;
  const hx0 = sampleHillHeight(x - eps, z);
  const hx1 = sampleHillHeight(x + eps, z);
  const hz0 = sampleHillHeight(x, z - eps);
  const hz1 = sampleHillHeight(x, z + eps);
  return out.set(hx0 - hx1, 2 * eps, hz0 - hz1).normalize();
}

/**
 * Builds the single stencil-2 instanced `CenterPortalOilDabs` mesh (~2,400 world-pinned dabs)
 * covering swirling Van Gogh/Sorolla cerulean-and-cream sky strokes, wind-swept honey-gold
 * wheat strokes, and warm ochre winding path strokes.
 */
function buildCenterPortalOilDabs(stencilRef: 1 | 2 | 3): THREE.Mesh {
  const SKY_COUNT = 950;
  const WHEAT_COUNT = 1100;
  const PATH_COUNT = 350;
  const TOTAL = SKY_COUNT + WHEAT_COUNT + PATH_COUNT;

  const aPos = new Float32Array(TOTAL * 3);
  const aNrm = new Float32Array(TOTAL * 3);
  const aDir = new Float32Array(TOTAL * 3);
  const aSize = new Float32Array(TOTAL * 2);
  const aCol1 = new Float32Array(TOTAL * 3);
  const aCol2 = new Float32Array(TOTAL * 3);
  const aMeta = new Float32Array(TOTAL * 4); // [kind: 0 sky | 1 wheat | 2 path, seed, phase, lie]

  let rngState = 918273;
  const rng = () => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  const skyCerulean = srgbVec3('#5CA6DC');
  const skyDeep = srgbVec3('#3F8FD1');
  const skySoft = srgbVec3('#99CBE8');
  const skyCream = srgbVec3('#FBF5E6');
  const skyApricot = srgbVec3('#FAEAD0');

  const wheatGold = srgbVec3('#E8B84B');
  const wheatAmber = srgbVec3('#D69830');
  const wheatSun = srgbVec3('#F7DC7E');
  const wheatRoot = srgbVec3('#B5731D');

  const pathSand = srgbVec3('#E7C67E');
  const pathCream = srgbVec3('#F4DFAA');
  const pathRut = srgbVec3('#B98440');
  const pathVerge = srgbVec3('#C79B46');

  let idx = 0;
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
    w: number,
    l: number,
    c1: THREE.Vector3,
    c2: THREE.Vector3,
    kind: number,
    phase: number,
    lie: number
  ) => {
    const i3 = idx * 3;
    const i2 = idx * 2;
    const i4 = idx * 4;
    aPos[i3] = px;
    aPos[i3 + 1] = py;
    aPos[i3 + 2] = pz;
    aNrm[i3] = nx;
    aNrm[i3 + 1] = ny;
    aNrm[i3 + 2] = nz;
    aDir[i3] = dx;
    aDir[i3 + 1] = dy;
    aDir[i3 + 2] = dz;
    aSize[i2] = w;
    aSize[i2 + 1] = l;
    aCol1[i3] = c1.x;
    aCol1[i3 + 1] = c1.y;
    aCol1[i3 + 2] = c1.z;
    aCol2[i3] = c2.x;
    aCol2[i3 + 1] = c2.y;
    aCol2[i3 + 2] = c2.z;
    aMeta[i4] = kind;
    aMeta[i4 + 1] = rng() * 1000;
    aMeta[i4 + 2] = phase;
    aMeta[i4 + 3] = lie;
    idx++;
  };

  // 1) Swirling Van Gogh / Sorolla Sky Oil Brush Dabs (behind windmill z = -8.7..-10.25)
  for (let i = 0; i < SKY_COUNT; i++) {
    const inCore = rng() < 0.82;
    const sx = inCore ? -1.8 + rng() * 6.2 : -4.6 + rng() * 11.2;
    const sy = inCore ? 0.96 + Math.pow(rng(), 0.85) * 3.55 : 0.94 + rng() * 4.45;
    const sz = -8.70 - rng() * 1.55;

    // Cohesive swirling wind currents arcing over the windmill crown & cumulus wisps
    const vortexAng =
      0.24 * Math.sin(sx * 0.62 + sy * 0.48) +
      0.42 * Math.cos((sx - 0.8) * 0.45 - (sy - 2.35) * 0.56) +
      (rng() - 0.5) * 0.24;
    const dirLen = Math.hypot(Math.cos(vortexAng), Math.sin(vortexAng)) || 1;
    const dx = Math.cos(vortexAng) / dirLen;
    const dy = Math.sin(vortexAng) / dirLen;
    const dz = (rng() - 0.5) * 0.12;

    const hBand = THREE.MathUtils.clamp((sy - 0.95) / 3.4, 0, 1);
    const cloudCurl =
      Math.sin(sx * 0.92 + sy * 1.15) * 0.5 +
      Math.cos(sx * 1.55 - sy * 0.85) * 0.5;
    const isCreamWisp =
      (sy > 1.25 && sy < 3.85 && cloudCurl > 0.14 && rng() < 0.62) ||
      (sy < 1.55 && rng() < 0.48);

    let c1: THREE.Vector3;
    let c2: THREE.Vector3;
    if (isCreamWisp) {
      c1 = sy < 1.6 ? skyApricot : skyCream;
      c2 = rng() < 0.6 ? skySoft : skyCream;
    } else if (hBand > 0.58) {
      c1 = rng() < 0.45 ? skyDeep : skyCerulean;
      c2 = rng() < 0.55 ? skySoft : skyCerulean;
    } else {
      c1 = rng() < 0.52 ? skyCerulean : skySoft;
      c2 = rng() < 0.48 ? skyCream : skySoft;
    }

    const w = 0.18 + rng() * 0.14;
    const l = 0.48 + rng() * 0.44;
    pushDab(sx, sy, sz, 0, 0, 1, dx, dy, dz, w, l, c1, c2, 0, sx * 0.5 + sy * 0.7, 0);
  }

  // 2) Honey-Gold & Toasted-Amber Wind-Swept Wheat Oil Dabs
  const tmpNorm = new THREE.Vector3();
  let wheatPlaced = 0;
  let wheatAttempts = 0;
  while (wheatPlaced < WHEAT_COUNT && wheatAttempts < WHEAT_COUNT * 12) {
    wheatAttempts++;
    const zRand = Math.pow(rng(), 0.84);
    const wz = -0.24 - zRand * 6.25;
    const xSpan = THREE.MathUtils.lerp(1.4, 2.95, zRand);
    const centerBias = THREE.MathUtils.lerp(0.18, 0.8, zRand);
    const wx = centerBias + (rng() * 2 - 1) * xSpan;

    const pathCenter = samplePathX(wz);
    const pathHW = samplePathHalfW(wz);
    const distFromPath = Math.abs(wx - pathCenter);
    if (wz > -5.38 && distFromPath < pathHW + 0.068) continue;

    const distMill = Math.hypot(wx - 0.76, wz + 5.65);
    if (distMill < 0.74) continue;
    if (wz < -4.4 && wz > -5.5 && Math.abs(wx - 0.68) < 0.36) continue;

    const crestTrim = 1.0 - 0.32 * smoothstep(-3.6, -5.6, wz);
    const isUnder = rng() < 0.35;
    const yOff = (isUnder ? 0.06 + rng() * 0.12 : 0.17 + rng() * 0.25) * crestTrim;
    const wy = sampleHillHeight(wx, wz) + yOff;
    sampleHillNormal(wx, wz, tmpNorm);

    const windAngle = -0.26 + Math.sin(wx * 0.85 + wz * 0.62) * 0.14 + (rng() - 0.5) * 0.22;
    const dir = new THREE.Vector3(
      Math.sin(windAngle) + 0.28,
      isUnder ? 0.45 + rng() * 0.35 : 0.65 + rng() * 0.40,
      0.22 + (rng() - 0.5) * 0.32
    ).normalize();

    let c1: THREE.Vector3;
    let c2: THREE.Vector3;
    if (isUnder) {
      c1 = rng() < 0.55 ? wheatAmber : wheatRoot;
      c2 = wheatGold;
    } else {
      const roll = rng();
      c1 = roll < 0.48 ? wheatGold : roll < 0.80 ? wheatSun : wheatAmber;
      c2 = roll < 0.55 ? wheatSun : wheatGold;
    }

    const w = (0.095 + rng() * 0.065) * (0.88 + 0.18 * crestTrim);
    const l = (0.26 + rng() * 0.22) * (0.85 + 0.20 * crestTrim);
    const phase = wx * 0.75 + wz * 0.55 + rng() * 1.4;
    pushDab(wx, wy, wz, tmpNorm.x, tmpNorm.y, tmpNorm.z, dir.x, dir.y, dir.z, w, l, c1, c2, 1, phase, 0);
    wheatPlaced++;
  }
  while (wheatPlaced < WHEAT_COUNT) {
    // Fallback padding strictly inside valid field patch if rejection finishes early
    const wz = -1.2 - rng() * 2.5;
    const wx = samplePathX(wz) + (rng() < 0.5 ? -0.65 : 0.65);
    const wy = sampleHillHeight(wx, wz) + 0.18;
    pushDab(wx, wy, wz, 0, 1, 0, 0.2, 0.9, 0.2, 0.12, 0.32, wheatGold, wheatSun, 1, wx + wz, 0);
    wheatPlaced++;
  }

  // 3) Winding Earthen Country Footpath Surface-Lying Oil Dabs
  const pathDir = new THREE.Vector3();
  for (let i = 0; i < PATH_COUNT; i++) {
    const t = Math.pow(rng(), 0.90);
    const pz = THREE.MathUtils.lerp(-0.24, -5.36, t);
    const hw = samplePathHalfW(pz);
    const latNorm = rng() * 2 - 1;
    const px = samplePathX(pz) + latNorm * hw * 0.96;
    const py = sampleHillHeight(px, pz);
    sampleHillNormal(px, pz, tmpNorm);

    const dxPath = samplePathX(pz - 0.08) - samplePathX(pz + 0.08);
    const dyPath = sampleHillHeight(px, pz - 0.08) - sampleHillHeight(px, pz + 0.08);
    pathDir.set(dxPath, dyPath, -0.16).normalize();

    const absLat = Math.abs(latNorm);
    let c1: THREE.Vector3;
    let c2: THREE.Vector3;
    if (absLat < 0.34) {
      c1 = rng() < 0.55 ? pathCream : pathSand;
      c2 = pathSand;
    } else if (Math.abs(absLat - 0.42) < 0.22) {
      c1 = pathRut;
      c2 = pathSand;
    } else {
      c1 = rng() < 0.5 ? pathVerge : pathSand;
      c2 = wheatAmber;
    }

    const w = 0.10 + rng() * 0.065;
    const l = 0.24 + rng() * 0.18;
    pushDab(px, py, pz, tmpNorm.x, tmpNorm.y, tmpNorm.z, pathDir.x, pathDir.y, pathDir.z, w, l, c1, c2, 2, t, 1);
  }

  return createOilDabMesh(
    idx,
    {
      aPos: [aPos, 3],
      aNrm: [aNrm, 3],
      aDir: [aDir, 3],
      aSize: [aSize, 2],
      aCol1: [aCol1, 3],
      aCol2: [aCol2, 3],
      aMeta: [aMeta, 4],
    },
    {
      name: 'CenterPortalOilDabs',
      stencilRef,
      order: RENDER_ORDER.POCKET_OPAQUE,
      impastoScale: 0.72,
      linearGain: 0.94,
      minPx: [3.2, 5.5],
      maxPx: [320, 560],
      cells: [0, 8],
      uniforms: {
        uBoost: { value: 0 },
      },
      head: /* glsl */ `
        in vec3 aPos;
        in vec3 aNrm;
        in vec3 aDir;
        in vec2 aSize;
        in vec3 aCol1;
        in vec3 aCol2;
        in vec4 aMeta;
        uniform float uBoost;
      `,
      body: /* glsl */ `
        void makeDab(inout Dab d) {
          float portalScale = max(0.001, length(modelMatrix[0].xyz));
          vec3 localPos = aPos;
          vec3 localDir = aDir;
          vec3 localNrm = normalize(aNrm);
          float kind = aMeta.x;
          float seed = aMeta.y;
          float phase = aMeta.z;
          float lieFlag = aMeta.w;
          vec4 r = hash4(seed + 3.17);

          vec3 c1 = aCol1;
          vec3 c2 = aCol2;

          if (kind < 0.5) {
            float drift = sin(uTime * 0.42 + phase) * 0.045;
            localPos += localDir * drift;
            c1 += vec3(0.035, 0.028, 0.018) * uBoost;
            c2 += vec3(0.035, 0.028, 0.018) * uBoost;
          } else if (kind < 1.5) {
            float speed = 2.15 + uBoost * 0.45;
            float gust1 = sin(dot(localPos.xz, vec2(0.84, 0.54)) * 1.55 - uTime * speed + phase * 0.18);
            float gust2 = cos(dot(localPos.xz, vec2(-0.45, 0.89)) * 2.45 - uTime * 3.15 + phase * 0.42);
            float gust = (gust1 * 0.095 + gust2 * 0.026) * (1.0 + uBoost * 0.35);
            localPos.x += gust;
            localPos.z += gust * 0.42;
            localPos.y -= abs(gust) * 0.12;
            localDir = normalize(localDir + vec3(gust * 1.6, 0.0, gust * 0.65));
            float wave = clamp(gust1 * 0.5 + 0.5, 0.0, 1.0);
            c1 = mix(c1, vec3(0.969, 0.863, 0.494), wave * 0.22);
            c2 = mix(c2, vec3(0.985, 0.915, 0.640), wave * 0.25);
          } else {
            c1 *= (1.0 + 0.04 * uBoost);
            c2 *= (1.0 + 0.04 * uBoost);
          }

          vec3 wPos = (modelMatrix * vec4(localPos, 1.0)).xyz;
          vec3 wNrm = normalize(mat3(modelMatrix) * localNrm);
          vec3 wDir = normalize(mat3(modelMatrix) * localDir);

          if (lieFlag > 0.5 && dot(wNrm, normalize(cameraPosition - wPos)) < -0.10) {
            d.alive = 0.0;
            return;
          }

          d.pos = wPos;
          d.nrm = wNrm;
          d.dir = wDir;
          d.size = aSize * portalScale;
          d.c1 = jitterPigment(c1, r.xyz, 0.28);
          d.c2 = jitterPigment(c2, r.yzx, 0.32);
          d.seed = seed;
          d.lie = lieFlag;
          d.height = lieFlag > 0.5 ? (0.014 + r.w * 0.010) * portalScale : 0.0;
          d.lift = kind < 0.5 ? 0.10 : 0.16;
          d.base = kind > 0.5 && kind < 1.5 ? 0.25 : 0.0;
          d.cell = kind < 0.5 ? (r.w > 0.45 ? (r.z > 0.5 ? 3.0 : 7.0) : (r.z > 0.5 ? 0.0 : 2.0)) : -1.0;
        }
      `,
    }
  );
}
