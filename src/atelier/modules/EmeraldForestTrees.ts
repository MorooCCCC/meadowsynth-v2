import * as THREE from 'three';
import {
  GATEWAY_PLACEMENTS,
  RENDER_ORDER,
  makeStencilShaderMat,
  mergeSculptedParts,
  type PocketWorldHandle,
} from './types';
import { createPainterlyMaterial, WORLD_ATMO_UNIFORMS } from '../../engine/PainterlyMaterial';
import { createOilDabMesh } from '../../engine/OilDabSystem';
import type { PainterlyTextureBank } from '../../engine/TextureBakery';
import {
  LOWER_CASCADE_SPECS,
  UPPER_CASCADE_SPECS,
  cliffAndBedY,
  evalCascadePoint,
  generateWetBoulderSpecs,
  streamCenterX,
  streamLeftX,
  streamRightX,
  streamSurfaceY,
} from './ForestStreamWater';

interface FoliageAnchor {
  pos: THREE.Vector3;
  scale: number;
  isBamboo: boolean;
  isDistant: boolean;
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
 * Computes sculpted mossy gorge bank height synced 1:1 with ForestStreamWater:
 * - Right bank (x >= 0, z > -6.76) stays LOW & stepped so ref0 sees both cascades & sparkling brook unobstructed!
 * - Left bank rises gently into framed canyon woodland for water_closeup while keeping ref0 edge clear.
 * - Behind cliff (z <= -6.76), grounds distant woodland trees on the upper mossy plateau.
 */
function bankHeightAt(x: number, z: number): number {
  if (z <= -6.76) {
    const backRise = THREE.MathUtils.smoothstep(-z, 7.10, 8.45) * 0.44;
    const undulation = Math.sin(x * 1.9 + z * 1.3) * 0.06;
    return 2.76 + backRise + undulation;
  }

  const base = streamSurfaceY(z);
  const shoreX = x < streamCenterX(z) ? streamLeftX(z) : streamRightX(z);
  const isRightBank = x >= streamCenterX(z);
  const edgeOffset = Math.max(0, isRightBank ? x - shoreX : shoreX - x);
  const thresholdFade = THREE.MathUtils.smoothstep(-z, 0.16, 0.90);
  const dipUnderWater = edgeOffset < 0.05 ? -0.13 : 0.0;
  const undulation =
    (Math.sin(x * 2.15 + z * 1.35) * 0.055 + Math.cos(z * 2.65 - x * 1.75) * 0.04) *
    THREE.MathUtils.smoothstep(edgeOffset, 0.04, 0.45);

  if (isRightBank) {
    // Keep right bank low & stepped across z > -6.76 so ref0 looks unobstructed onto cascades & brook!
    const lowLip = THREE.MathUtils.smoothstep(edgeOffset, 0.0, 0.28) * 0.10 * thresholdFade;
    const gentleTerrace = Math.min(0.22, edgeOffset * 0.10) * (0.40 + 0.60 * thresholdFade);
    const farFramingLift = THREE.MathUtils.smoothstep(-z, 5.95, 6.72) * Math.min(0.28, edgeOffset * 0.16);
    return base + dipUnderWater + lowLip + gentleTerrace + farFramingLift + undulation * 0.72;
  }

  const lipRise = THREE.MathUtils.smoothstep(edgeOffset, 0.0, 0.34) * 0.16 * thresholdFade;
  const slopeRise = Math.min(0.74, edgeOffset * 0.23) * (0.42 + 0.58 * thresholdFade);
  return base + dipUnderWater + lipRise + slopeRise + undulation;
}

/** Left-edge framing X line visible along the `ref0` sightline through Left Portal (`[-2.85, 0.04, -4.65], rotY: 0.28`). */
function ref0LeftFrameX(z: number): number {
  return -1.06 + Math.max(0, -z - 0.04) * 0.362;
}

/** Right-edge framing X line visible along the `ref0` sightline through Left Portal (`[-2.85, 0.04, -4.65], rotY: 0.28`). */
function ref0RightFrameX(z: number): number {
  return 1.06 + Math.max(0, -z - 0.04) * 0.505;
}

/** Extends PainterlyMaterial with vertex wind-sway driven by `aWindWeight` and `aPhase`. */
function applyPainterlyWindSway(
  mat: THREE.MeshStandardMaterial,
  cacheSuffix: string,
  swayAmp: number,
  swaySpeed: number,
  timeUniform: { value: number },
  boostUniform: { value: number }
): void {
  const baseCompile = mat.onBeforeCompile;
  mat.customProgramCacheKey = () => `meadow-painterly-std-v2-${cacheSuffix}`;
  mat.onBeforeCompile = (shader, renderer) => {
    baseCompile.call(mat, shader, renderer);
    shader.uniforms.uWindTime = timeUniform;
    shader.uniforms.uWindAmp = { value: swayAmp };
    shader.uniforms.uWindSpeed = { value: swaySpeed };
    shader.uniforms.uWindBoost = boostUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aPhase;
         attribute float aWindWeight;
         uniform float uWindTime;
         uniform float uWindAmp;
         uniform float uWindSpeed;
         uniform float uWindBoost;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float windT = uWindTime * uWindSpeed + aPhase;
         float windGain = uWindAmp * (1.0 + uWindBoost * 0.45);
         float swayX = (sin(windT) * 0.72 + cos(windT * 1.85 + 0.6) * 0.28) * windGain;
         float swayZ = (cos(windT * 0.92 + 0.4) * 0.65 + sin(windT * 2.15) * 0.35) * windGain * 0.55;
         transformed.x += swayX * aWindWeight;
         transformed.z += swayZ * aWindWeight;`
      );
  };
}

/** Draw Call 1: Layered Misty Emerald Forest Gorge Backdrop (`RENDER_ORDER.POCKET_BG`, z = -9.6). */
function createGorgeBackdrop(
  stencilRef: 1 | 2 | 3,
  uTime: { value: number },
  uBoost: { value: number },
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(24, 16);
  const mat = makeStencilShaderMat(stencilRef, {
    depthWrite: true,
    uniforms: {
      uTime,
      uBoost,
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
      varying vec2 vUv;

      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 4; i++) {
          v += vnoise(p) * a;
          p = p * 2.04 + vec2(3.7, 1.9);
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec3 deepGorge = vec3(0.080, 0.235, 0.190);
        vec3 midMist   = vec3(0.220, 0.500, 0.400);
        vec3 sunHaze   = vec3(0.720, 0.900, 0.720);

        vec3 col = mix(deepGorge, midMist, smoothstep(0.10, 0.46, vUv.y));
        col = mix(col, sunHaze, smoothstep(0.42, 0.84, vUv.y));

        // Luminous golden-green woodland clearing spanning BOTH water_closeup (u~0.50) & ref0 (u~0.65)
        float dOpening = length((vUv - vec2(0.57, 0.58)) * vec2(1.45, 1.75));
        float sunCore = exp(-dOpening * dOpening * 2.2);
        col = mix(col, vec3(0.84, 0.94, 0.72), sunCore * 0.56);

        // Far misty treeline & softly undulating distant canopy ridge
        float ridgeFar = 0.46 + (fbm(vec2(vUv.x * 16.0, 1.3)) - 0.5) * 0.14;
        float farCanopy = 1.0 - smoothstep(ridgeFar - 0.035, ridgeFar + 0.035, vUv.y);
        float farCrownDab = fbm(vec2(vUv.x * 42.0, vUv.y * 28.0));
        col = mix(col, mix(vec3(0.24, 0.52, 0.40), vec3(0.36, 0.65, 0.46), farCrownDab), farCanopy * 0.55);

        // Mid-distance layered woodland trunk pillars & dappled foliage crowns
        float drift = sin(uTime * 0.16 + vUv.y * 5.0) * 0.004;
        float xWarp = vUv.x + drift + (fbm(vec2(vUv.x * 12.0, vUv.y * 8.0)) - 0.5) * 0.014;
        float trunkField = sin(xWarp * 115.0 + sin(xWarp * 43.0) * 1.4) * 0.5 + 0.5;
        float trunkBreak = smoothstep(0.32, 0.78, fbm(vec2(xWarp * 36.0, 4.2)));
        float ridgeMid = 0.40 + (fbm(vec2(vUv.x * 22.0 + 5.1, 2.7)) - 0.5) * 0.11;
        float midTrees = smoothstep(0.72, 0.93, trunkField) * trunkBreak * (1.0 - smoothstep(ridgeMid + 0.02, ridgeMid + 0.16, vUv.y));
        float centerClearing =
          1.0 -
          0.52 * exp(-pow((vUv.x - 0.50) / 0.075, 2.0)) -
          0.46 * exp(-pow((vUv.x - 0.65) / 0.085, 2.0));
        centerClearing = clamp(centerClearing, 0.25, 1.0);
        col = mix(col, vec3(0.11, 0.30, 0.22), midTrees * centerClearing * 0.55);

        float midCrown = (1.0 - smoothstep(ridgeMid - 0.03, ridgeMid + 0.04, vUv.y)) * smoothstep(0.28, 0.65, fbm(vec2(vUv.x * 28.0, vUv.y * 24.0)));
        col = mix(col, vec3(0.16, 0.42, 0.31), midCrown * centerClearing * 0.40);

        // Diagonal golden-mint sunlit rays slanting into both west & hero-east clearings
        float rayCoord = (vUv.x - 0.48) * 1.8 + (vUv.y - 0.64) * 0.65;
        float rays = pow(max(0.0, sin(rayCoord * 28.0) * 0.5 + 0.5), 3.0) * smoothstep(0.22, 0.58, vUv.y) * (1.0 - smoothstep(0.60, 0.88, vUv.y));
        float rayEnv = exp(-pow((vUv.x - 0.57) / 0.22, 2.0));
        col += vec3(0.22, 0.26, 0.13) * rays * rayEnv * 0.68;

        float mistBand = fbm(vec2(vUv.x * 14.0 - uTime * 0.04, vUv.y * 10.0));
        col = mix(col, sunHaze, mistBand * 0.12 * smoothstep(0.26, 0.52, vUv.y) * (1.0 - smoothstep(0.55, 0.78, vUv.y)));

        col += vec3(0.08, 0.13, 0.10) * uBoost;
        vec3 linearCol = pow(max(col, vec3(0.0)), vec3(2.2));
        gl_FragColor = vec4(linearCol * (1.0 + sunCore * 0.18 + uBoost * 0.12), 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0.5, 4.0, -9.6);
  mesh.renderOrder = RENDER_ORDER.POCKET_BG;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  geos.push(geo);
  mats.push(mat);
  return mesh;
}

function buildBankSlabGeometry(
  side: -1 | 1,
  outerX: number,
  zMin: number,
  zMax: number,
  segX: number,
  segZ: number
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(1.0, 1.0, segX, segZ);
  geo.rotateX(-Math.PI * 0.5);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const windWeights = new Float32Array(count);
  const phases = new Float32Array(count);

  const cWetEarth = new THREE.Color('#132E1C');
  const cDeepMoss = new THREE.Color('#183F26');
  const cMidMoss = new THREE.Color('#2B5C32');
  const cSunMoss = new THREE.Color('#4A7632');
  const cMistFar = new THREE.Color('#244E3A');
  const tmp = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const ux = pos.getX(i) + 0.5;
    const uz = pos.getZ(i) + 0.5;
    const wz = THREE.MathUtils.lerp(zMin, zMax, uz);
    const baseShoreX = side < 0 ? streamLeftX(wz) : streamRightX(wz);
    // Irregular shoreline cove meander concealing any straight stream seam
    const coveRipple =
      Math.sin(wz * 2.4 + side * 1.1) * 0.08 + Math.cos(wz * 4.6 - side * 0.7) * 0.04;
    const shoreX = baseShoreX + (side < 0 ? 0.04 : -0.04) + coveRipple;
    const wx = THREE.MathUtils.lerp(shoreX, outerX, ux);
    const wy = bankHeightAt(wx, wz);
    pos.setXYZ(i, wx, wy, wz);

    const bankDist = Math.abs(wx - shoreX);
    const farFade = THREE.MathUtils.smoothstep(-wz, 4.8, 6.7);
    const moundLight =
      0.5 +
      0.5 *
        Math.sin(wx * 2.2 + wz * 1.5) *
        Math.cos(wz * 1.9 - wx * 1.3);
    const sunMix = THREE.MathUtils.clamp(
      THREE.MathUtils.smoothstep(bankDist, 0.22, 1.45) * 0.55 + moundLight * 0.35,
      0,
      1
    );

    tmp.copy(cWetEarth).lerp(cDeepMoss, THREE.MathUtils.smoothstep(bankDist, 0.0, 0.25));
    tmp.lerp(cMidMoss, THREE.MathUtils.smoothstep(bankDist, 0.18, 0.85));
    tmp.lerp(cSunMoss, sunMix * 0.45);
    tmp.lerp(cMistFar, farFade * 0.36);

    colors[i * 3 + 0] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
    windWeights[i] = 0.0;
    phases[i] = 0.0;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aWindWeight', new THREE.BufferAttribute(windWeights, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.computeVertexNormals();
  return geo;
}

/** Builds a low stepped mossy shoreline rock ledge breaking up straight brook margins. */
function buildSteppedMossRock(
  x: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
  yaw: number,
  seed: number
): THREE.BufferGeometry {
  const rng = makeRng(seed);
  const geo = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const windWeights = new Float32Array(count);
  const phases = new Float32Array(count);

  const cWetSlate = new THREE.Color('#192F2E');
  const cDeepMoss = new THREE.Color('#214E2D');
  const cTopMoss = new THREE.Color('#427434');
  const tmp = new THREE.Color();

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const groundY = Math.max(streamSurfaceY(z) - 0.04, bankHeightAt(x, z) - ry * 0.26);

  for (let i = 0; i < count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const strata = 0.82 + rng() * 0.28 + Math.sin(vx * 3.5 + vy * 4.2) * 0.10;
    const ny = vy < 0 ? vy * 0.38 : Math.min(0.85, vy * 0.78);
    const lx = vx * rx * strata;
    const lz = vz * rz * strata;
    const wx = x + lx * cosY - lz * sinY;
    const wz = z + lx * sinY + lz * cosY;
    const wy = groundY + ny * ry;
    pos.setXYZ(i, wx, wy, wz);

    const mossTop = THREE.MathUtils.smoothstep(ny, -0.05, 0.55);
    tmp.copy(cWetSlate).lerp(cDeepMoss, mossTop * 0.85).lerp(cTopMoss, mossTop * mossTop * 0.65);
    colors[i * 3 + 0] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
    windWeights[i] = 0.0;
    phases[i] = 0.0;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aWindWeight', new THREE.BufferAttribute(windWeights, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.computeVertexNormals();
  return geo;
}

/** Builds one sculpted 5-frond overhanging fern rosette pre-transformed at (wx, wy, wz) for bank merging. */
function buildFernInstancePart(
  wx: number,
  wy: number,
  wz: number,
  sc: number,
  yaw: number,
  tiltX: number,
  tiltZ: number,
  phaseVal: number,
  tintCol: THREE.Color
): THREE.BufferGeometry {
  const frondCount = 5;
  const segs = 4;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const windWeights: number[] = [];
  const phases: number[] = [];
  const indices: number[] = [];

  const cRoot = new THREE.Color('#163D22');
  const cMid = new THREE.Color('#2E6D37');
  const cTip = new THREE.Color('#5DA340');
  const tmp = new THREE.Color();

  let vertOffset = 0;
  for (let f = 0; f < frondCount; f++) {
    const fYaw = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.22;
    const cosY = Math.cos(fYaw);
    const sinY = Math.sin(fYaw);
    const len = 0.40 + (f % 3) * 0.075;
    const archPitch = 0.42 + (f % 2) * 0.16;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = t * len;
      const yArc = Math.sin(t * Math.PI * 0.80) * len * archPitch - t * t * len * 0.26;
      const pinnaWave = 0.78 + 0.22 * Math.sin(t * Math.PI * 7.0);
      const halfW = Math.sin(Math.pow(t, 0.70) * Math.PI) * 0.102 * pinnaWave * (1.0 - t * 0.30);

      tmp.copy(cRoot).lerp(cMid, THREE.MathUtils.smoothstep(t, 0.06, 0.55));
      tmp.lerp(cTip, THREE.MathUtils.smoothstep(t, 0.50, 0.98)).multiply(tintCol);

      const lx = -halfW;
      const rx = halfW;

      positions.push(lx * sinY + r * cosY, yArc, -lx * cosY + r * sinY);
      normals.push(0.28 * sinY, 0.95, -0.28 * cosY);
      uvs.push(0, t);
      colors.push(tmp.r, tmp.g, tmp.b);
      windWeights.push(t * t * 0.85);
      phases.push(phaseVal);

      positions.push(rx * sinY + r * cosY, yArc, -rx * cosY + r * sinY);
      normals.push(-0.28 * sinY, 0.95, 0.28 * cosY);
      uvs.push(1, t);
      colors.push(tmp.r, tmp.g, tmp.b);
      windWeights.push(t * t * 0.85);
      phases.push(phaseVal);
    }

    for (let s = 0; s < segs; s++) {
      const r0 = vertOffset + s * 2;
      const r1 = vertOffset + (s + 1) * 2;
      indices.push(r0, r1, r1 + 1);
      indices.push(r0, r1 + 1, r0 + 1);
    }
    vertOffset += (segs + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aWindWeight', new THREE.Float32BufferAttribute(windWeights, 1));
  geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1));
  geo.setIndex(indices);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, yaw, tiltZ));
  m.compose(new THREE.Vector3(wx, wy, wz), q, new THREE.Vector3(sc, sc * 0.92, sc));
  geo.applyMatrix4(m);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Draw Call 2: Low Stepped Mossy Gorge Banks, Shoreline Mossy Rocks & Overhanging Bank Ferns
 * (`RENDER_ORDER.POCKET_OPAQUE`, ~5.2k tris). Conceals straight brook seams and keeps ref0 open!
 */
function createMossyBanksAndFerns(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank,
  uTime: { value: number },
  uBoost: { value: number },
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [
    buildBankSlabGeometry(-1, -3.75, -6.76, -0.18, 12, 24),
    buildBankSlabGeometry(1, 5.45, -6.76, -0.18, 16, 24),
  ];

  // Low stepped mossy shoreline rocks breaking up straight channel margins on BOTH left & right shores
  const rng = makeRng(4419);
  for (let i = 0; i < 10; i++) {
    const z = -0.58 - (i / 9) * 5.65;
    const lx = streamLeftX(z) - 0.02 - (i % 3) * 0.09;
    parts.push(
      buildSteppedMossRock(
        lx,
        z,
        0.24 + rng() * 0.14,
        0.11 + rng() * 0.05,
        0.26 + rng() * 0.16,
        rng() * Math.PI,
        3200 + i * 37
      )
    );
  }
  for (let i = 0; i < 10; i++) {
    const z = -0.52 - (i / 9) * 5.72;
    const rx = streamRightX(z) + 0.02 + (i % 3) * 0.10;
    parts.push(
      buildSteppedMossRock(
        rx,
        z,
        0.24 + rng() * 0.15,
        0.10 + rng() * 0.05,
        0.26 + rng() * 0.16,
        rng() * Math.PI,
        3600 + i * 41
      )
    );
  }

  // Dense overhanging ferns draping gracefully right across BOTH stream shorelines + bank slopes
  const cFresh = new THREE.Color('#FFFFFF');
  const cDeep = new THREE.Color('#BAE0AC');
  const cMist = new THREE.Color('#6FA88C');
  const tmpTint = new THREE.Color();

  for (let i = 0; i < 36; i++) {
    const z = -0.44 - (i / 35) * 6.08;
    const isRim = i % 2 === 0;
    const x = isRim ? streamLeftX(z) - 0.03 - rng() * 0.16 : streamLeftX(z) - 0.24 - rng() * 1.10;
    const y = Math.max(streamSurfaceY(z) + 0.02, bankHeightAt(x, z)) - 0.02;
    const farFade = THREE.MathUtils.smoothstep(-z, 4.8, 6.7);
    tmpTint.copy(i % 3 === 0 ? cDeep : cFresh).lerp(cMist, farFade * 0.36);
    const overhangTiltZ = isRim ? -0.32 : (rng() - 0.5) * 0.16;
    parts.push(
      buildFernInstancePart(
        x,
        y,
        z,
        isRim ? 0.88 + rng() * 0.44 : 0.78 + rng() * 0.46,
        rng() * Math.PI * 2,
        (rng() - 0.5) * 0.14,
        overhangTiltZ,
        x * 1.3 + z * 0.9 + rng() * 2.0,
        tmpTint
      )
    );
  }
  for (let i = 0; i < 38; i++) {
    const z = -0.42 - (i / 37) * 6.14;
    const isRim = i % 2 === 0;
    const x = isRim ? streamRightX(z) + 0.03 + rng() * 0.16 : streamRightX(z) + 0.24 + rng() * 1.55;
    const y = Math.max(streamSurfaceY(z) + 0.02, bankHeightAt(x, z)) - 0.02;
    const farFade = THREE.MathUtils.smoothstep(-z, 4.8, 6.7);
    tmpTint.copy(i % 3 === 0 ? cDeep : cFresh).lerp(cMist, farFade * 0.36);
    const overhangTiltZ = isRim ? 0.32 : (rng() - 0.5) * 0.16;
    parts.push(
      buildFernInstancePart(
        x,
        y,
        z,
        isRim ? 0.86 + rng() * 0.42 : 0.76 + rng() * 0.46,
        rng() * Math.PI * 2,
        (rng() - 0.5) * 0.14,
        overhangTiltZ,
        x * 1.3 + z * 0.9 + rng() * 2.0,
        tmpTint
      )
    );
  }

  const mergedGeo = mergeSculptedParts(parts);
  const mat = createPainterlyMaterial({
    color: '#FFFFFF',
    normalMap: bank.impastoNormal,
    normalScale: 0.54,
    roughness: 0.88,
    shadowLift: 0.60,
    sunRim: 0.18,
    highlightGlow: 0.10,
    brushStrength: 1.12,
    microDetail: 0.78,
    side: THREE.DoubleSide,
    fogScale: 0,
    stencilRef,
  });
  mat.vertexColors = true;
  applyPainterlyWindSway(mat, 'bank-fern-sway', 0.042, 2.1, uTime, uBoost);

  const mesh = new THREE.Mesh(mergedGeo, mat);
  mesh.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  geos.push(mergedGeo);
  mats.push(mat);
  return mesh;
}

/** Sweeps a twist-free organic tapered branch with subtle gnarly bark contours & mossy ridge shading. */
function sweepBranchTube(
  curve: THREE.CatmullRomCurve3,
  rStart: number,
  rEnd: number,
  lenSegs: number,
  radSegs: number,
  rootButtress: number,
  gnarlSeed: number,
  baseCol: THREE.Color,
  tipCol: THREE.Color,
  mossCol: THREE.Color
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const points: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i <= lenSegs; i++) {
    const t = i / lenSegs;
    points.push(curve.getPointAt(t));
    tangents.push(curve.getTangentAt(t).normalize());
  }

  let normal = new THREE.Vector3(1, 0, 0);
  if (Math.abs(tangents[0].dot(normal)) > 0.9) {
    normal.set(0, 0, 1);
  }
  normal.crossVectors(tangents[0], normal).normalize();
  const binormal = new THREE.Vector3();
  const rotQ = new THREE.Quaternion();
  const tmpCol = new THREE.Color();

  for (let i = 0; i <= lenSegs; i++) {
    const t = i / lenSegs;
    if (i > 0) {
      rotQ.setFromUnitVectors(tangents[i - 1], tangents[i]);
      normal.applyQuaternion(rotQ).normalize();
    }
    binormal.crossVectors(tangents[i], normal).normalize();

    const flare = rootButtress > 0 ? Math.pow(Math.max(0, 1.0 - t * 3.8), 2.0) * rootButtress : 0;
    const baseR = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, 0.85));

    for (let j = 0; j <= radSegs; j++) {
      const u = j / radSegs;
      const theta = u * Math.PI * 2;
      const lobe = flare * (0.65 + 0.35 * Math.cos(theta * 4.0 + 0.6));
      const gnarl = Math.sin(t * 14.0 + theta * 2.0 + gnarlSeed) * 0.065;
      const radius = baseR * (1.0 + lobe + gnarl);

      const dirX = normal.x * Math.cos(theta) + binormal.x * Math.sin(theta);
      const dirY = normal.y * Math.cos(theta) + binormal.y * Math.sin(theta);
      const dirZ = normal.z * Math.cos(theta) + binormal.z * Math.sin(theta);

      positions.push(
        points[i].x + dirX * radius,
        points[i].y + dirY * radius,
        points[i].z + dirZ * radius
      );
      normals.push(dirX, dirY, dirZ);
      uvs.push(u * 2.0, t * 4.5);

      const mossMix = THREE.MathUtils.clamp(dirY * 0.52 + (1.0 - t) * 0.24, 0, 0.66);
      tmpCol.copy(baseCol).lerp(tipCol, t).lerp(mossCol, mossMix * 0.48);
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  const stride = radSegs + 1;
  for (let i = 0; i < lenSegs; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface TreePlacement {
  x: number;
  z: number;
  height: number;
  radius: number;
  inwardLean: number;
  seed: number;
  isDistant: boolean;
}

/**
 * Draw Call 3: Sculpted Textured Woodland Trees with Mossy Bark (`RENDER_ORDER.POCKET_OPAQUE`, ~4.3k tris).
 * Keeps `x ∈ [-0.75, +2.35]` clear for `z > -5.8` and frames behind `z < -5.8` + outer edges!
 */
function createWoodlandTrees(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): { mesh: THREE.Mesh; anchors: FoliageAnchor[] } {
  const treeSpecs: TreePlacement[] = [
    // Left flank woodland trees (frame water_closeup & left margin of ref0 while keeping waterfall corridor clear)
    { x: Math.min(streamLeftX(-1.35) - 0.30, ref0LeftFrameX(-1.35) + 0.04), z: -1.35, height: 3.90, radius: 0.155, inwardLean: 0.24, seed: 1101, isDistant: false },
    { x: streamLeftX(-3.00) - 0.44, z: -3.00, height: 4.25, radius: 0.175, inwardLean: 0.30, seed: 1102, isDistant: false },
    { x: streamLeftX(-4.70) - 0.42, z: -4.70, height: 4.15, radius: 0.165, inwardLean: 0.26, seed: 1103, isDistant: false },
    { x: streamLeftX(-6.15) - 0.48, z: -6.15, height: 4.35, radius: 0.180, inwardLean: 0.30, seed: 1104, isDistant: false },

    // Right outer framing trees strictly outside stream & along ref0RightFrameX(z)
    { x: Math.max(streamRightX(-1.25) + 0.34, ref0RightFrameX(-1.25) - 0.04), z: -1.25, height: 3.85, radius: 0.140, inwardLean: -0.22, seed: 1201, isDistant: false },
    { x: Math.max(streamRightX(-2.78) + 0.38, ref0RightFrameX(-2.78) - 0.04), z: -2.78, height: 4.15, radius: 0.160, inwardLean: -0.28, seed: 1202, isDistant: false },
    { x: Math.max(streamRightX(-4.48) + 0.38, ref0RightFrameX(-4.48) - 0.04), z: -4.48, height: 4.15, radius: 0.160, inwardLean: -0.28, seed: 1203, isDistant: false },
    { x: 4.02, z: -6.02, height: 4.25, radius: 0.172, inwardLean: -0.26, seed: 1204, isDistant: false },

    // Distant misty cliff-top woodland trunks (behind z = -6.8, framing west & hero-east waterfall gorges!)
    { x: -1.32, z: -7.45, height: 3.70, radius: 0.155, inwardLean: 0.18, seed: 1301, isDistant: true },
    { x: 1.36, z: -7.32, height: 3.60, radius: 0.132, inwardLean: -0.02, seed: 1302, isDistant: true },
    { x: 4.22, z: -7.48, height: 3.95, radius: 0.175, inwardLean: -0.24, seed: 1303, isDistant: true },
  ];

  const fgBase = new THREE.Color('#7C6954');
  const fgTip = new THREE.Color('#927D63');
  const fgMoss = new THREE.Color('#7B9B4B');
  const bgBase = new THREE.Color('#6F8C78');
  const bgTip = new THREE.Color('#83A38C');
  const bgMoss = new THREE.Color('#749B74');

  const parts: THREE.BufferGeometry[] = [];
  const anchors: FoliageAnchor[] = [];

  for (const spec of treeSpecs) {
    const rng = makeRng(spec.seed);
    const groundY = bankHeightAt(spec.x, spec.z) - 0.18;
    const baseCol = spec.isDistant ? bgBase : fgBase;
    const tipCol = spec.isDistant ? bgTip : fgTip;
    const mossCol = spec.isDistant ? bgMoss : fgMoss;

    const p0 = new THREE.Vector3(spec.x, groundY - 0.18, spec.z);
    const p1 = new THREE.Vector3(
      spec.x + spec.inwardLean * 0.16 + (rng() - 0.5) * 0.08,
      groundY + spec.height * 0.34,
      spec.z + (rng() - 0.5) * 0.10
    );
    const p2 = new THREE.Vector3(
      spec.x + spec.inwardLean * 0.58 + (rng() - 0.5) * 0.12,
      groundY + spec.height * 0.68,
      spec.z + (rng() - 0.5) * 0.14
    );
    const p3 = new THREE.Vector3(
      spec.x + spec.inwardLean * 1.05,
      groundY + spec.height,
      spec.z + (rng() - 0.5) * 0.16
    );
    const trunkCurve = new THREE.CatmullRomCurve3([p0, p1, p2, p3]);
    parts.push(
      sweepBranchTube(
        trunkCurve,
        spec.radius,
        spec.radius * 0.28,
        8,
        6,
        0.50,
        spec.seed * 0.13,
        baseCol,
        tipCol,
        mossCol
      )
    );

    const boughCount = 3;
    for (let b = 0; b < boughCount; b++) {
      const startT = 0.48 + b * 0.16 + rng() * 0.06;
      const origin = trunkCurve.getPointAt(Math.min(0.88, startT));
      const trunkR = THREE.MathUtils.lerp(spec.radius, spec.radius * 0.28, startT);

      const towardCenter = spec.x < 1.3 ? 1 : -1;
      const azimuth = b === 0 ? towardCenter * 0.25 : b === 1 ? -towardCenter * 0.45 : towardCenter * 0.55;
      const reach = (0.68 + rng() * 0.32) * (spec.isDistant ? 1.05 : 1.0);
      const rise = 0.72 + rng() * 0.44;

      const rawEndX = origin.x + (b === 1 ? -towardCenter : towardCenter) * reach * 0.78;
      // Keep central cascade/clearing corridors unobstructed below y = 3.05
      let clampedEndX = rawEndX;
      if (origin.y + rise < 3.05 && rawEndX > -0.45 && rawEndX < 3.72) {
        clampedEndX = spec.x < 1.3 ? -0.58 : 3.84;
      }

      const mid = new THREE.Vector3(
        THREE.MathUtils.lerp(origin.x, clampedEndX, 0.52) + (rng() - 0.5) * 0.12,
        origin.y + rise * 0.58,
        origin.z + Math.sin(azimuth) * reach * 0.42
      );
      const end = new THREE.Vector3(
        clampedEndX,
        origin.y + rise,
        origin.z + (rng() - 0.5) * 0.46
      );
      const boughCurve = new THREE.CatmullRomCurve3([origin, mid, end]);
      parts.push(
        sweepBranchTube(
          boughCurve,
          trunkR * 0.68,
          trunkR * 0.22,
          5,
          5,
          0,
          spec.seed * 0.19 + b,
          tipCol,
          tipCol,
          mossCol
        )
      );

      anchors.push({
        pos: end.clone(),
        scale: 0.92 + rng() * 0.26,
        isBamboo: false,
        isDistant: spec.isDistant,
      });

      for (let tw = 0; tw < 2; tw++) {
        const twOrigin = boughCurve.getPointAt(0.55 + tw * 0.28);
        const twSpread = tw === 0 ? 0.32 : -0.28;
        const twEnd = new THREE.Vector3(
          twOrigin.x + twSpread * 0.75 + towardCenter * 0.14,
          twOrigin.y + 0.34 + rng() * 0.24,
          twOrigin.z + (tw === 0 ? 0.24 : -0.22)
        );
        const twMid = new THREE.Vector3().lerpVectors(twOrigin, twEnd, 0.5);
        twMid.y += 0.08;
        const twigCurve = new THREE.CatmullRomCurve3([twOrigin, twMid, twEnd]);
        parts.push(
          sweepBranchTube(
            twigCurve,
            trunkR * 0.28,
            0.012,
            3,
            4,
            0,
            spec.seed * 0.27 + tw,
            tipCol,
            tipCol,
            mossCol
          )
        );
        anchors.push({
          pos: twEnd.clone(),
          scale: 0.80 + rng() * 0.24,
          isBamboo: false,
          isDistant: spec.isDistant,
        });
      }
    }

    anchors.push({
      pos: p3.clone(),
      scale: 1.02,
      isBamboo: false,
      isDistant: spec.isDistant,
    });
  }

  const mergedGeo = mergeSculptedParts(parts);
  const mat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.woodBarkAlbedo,
    normalMap: bank.impastoNormal,
    normalScale: 0.52,
    roughness: 0.88,
    shadowLift: 0.46,
    sunRim: 0.28,
    highlightGlow: 0.14,
    albedoLift: 0.56,
    fogScale: 0,
    stencilRef,
  });
  mat.vertexColors = true;

  const mesh = new THREE.Mesh(mergedGeo, mat);
  mesh.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  geos.push(mergedGeo);
  mats.push(mat);
  return { mesh, anchors };
}

/** Builds a lean segmented olive-jade bamboo culm with dark brown-olive internode rings (~226 tris). */
function buildSegmentedBambooCulmGeometry(): THREE.BufferGeometry {
  const internodes = 7;
  const totalHeight = 4.95;
  const radSegs = 5;
  const parts: THREE.BufferGeometry[] = [];

  const culmCurvePoints: THREE.Vector3[] = [];
  for (let i = 0; i <= internodes; i++) {
    const t = i / internodes;
    culmCurvePoints.push(
      new THREE.Vector3(Math.sin(t * Math.PI * 0.75) * 0.11, -0.08 + t * totalHeight, Math.cos(t * 1.4) * 0.04)
    );
  }
  const curve = new THREE.CatmullRomCurve3(culmCurvePoints);

  const ringProfile: Array<{ t: number; radMul: number; rgb: [number, number, number] }> = [];
  for (let n = 0; n < internodes; n++) {
    const t0 = n / internodes;
    const t1 = (n + 1) / internodes;
    const dt = t1 - t0;
    ringProfile.push({ t: t0 + dt * 0.04, radMul: 1.04, rgb: [0.98, 0.98, 0.84] });
    ringProfile.push({ t: t0 + dt * 0.88, radMul: 0.96, rgb: [0.92, 0.96, 0.86] });
    ringProfile.push({ t: t1, radMul: 1.22, rgb: [0.42, 0.36, 0.24] });
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const windWeights: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < ringProfile.length; i++) {
    const rp = ringProfile[i];
    const t = THREE.MathUtils.clamp(rp.t, 0, 1);
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t).normalize();
    const nrm = new THREE.Vector3(1, 0, 0).cross(tan);
    if (nrm.lengthSq() < 0.001) nrm.set(0, 0, 1);
    else nrm.normalize();
    const bin = new THREE.Vector3().crossVectors(tan, nrm).normalize();

    const baseR = THREE.MathUtils.lerp(0.040, 0.015, Math.pow(t, 0.82)) * rp.radMul;
    const wWeight = Math.pow(Math.max(0, p.y / totalHeight), 1.65);

    for (let j = 0; j <= radSegs; j++) {
      const u = j / radSegs;
      const a = u * Math.PI * 2;
      const dx = nrm.x * Math.cos(a) + bin.x * Math.sin(a);
      const dy = nrm.y * Math.cos(a) + bin.y * Math.sin(a);
      const dz = nrm.z * Math.cos(a) + bin.z * Math.sin(a);

      positions.push(p.x + dx * baseR, p.y + dy * baseR, p.z + dz * baseR);
      normals.push(dx, dy, dz);
      uvs.push(u, t * 7.0);
      colors.push(rp.rgb[0], rp.rgb[1], rp.rgb[2]);
      windWeights.push(wWeight);
    }
  }

  const stride = radSegs + 1;
  for (let i = 0; i < ringProfile.length - 1; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  const stalkGeo = new THREE.BufferGeometry();
  stalkGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  stalkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  stalkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  stalkGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  stalkGeo.setAttribute('aWindWeight', new THREE.Float32BufferAttribute(windWeights, 1));
  stalkGeo.setIndex(indices);
  stalkGeo.computeVertexNormals();
  parts.push(stalkGeo);

  for (let tw = 0; tw < 2; tw++) {
    const nt = 0.58 + tw * 0.16;
    const p = curve.getPointAt(nt);
    const side = tw === 0 ? 1 : -1;
    const twigGeo = new THREE.CylinderGeometry(0.004, 0.008, 0.40, 4, 1);
    twigGeo.translate(0, 0.20, 0);
    twigGeo.rotateZ(-side * (0.58 + tw * 0.10));
    twigGeo.rotateY(tw * 1.6);
    twigGeo.translate(p.x, p.y, p.z);

    const tPos = twigGeo.attributes.position as THREE.BufferAttribute;
    const tCols = new Float32Array(tPos.count * 3);
    const tWind = new Float32Array(tPos.count);
    for (let k = 0; k < tPos.count; k++) {
      tCols[k * 3 + 0] = 0.84;
      tCols[k * 3 + 1] = 0.92;
      tCols[k * 3 + 2] = 0.76;
      tWind[k] = Math.pow(Math.max(0, tPos.getY(k) / totalHeight), 1.65);
    }
    twigGeo.setAttribute('color', new THREE.BufferAttribute(tCols, 3));
    twigGeo.setAttribute('aWindWeight', new THREE.BufferAttribute(tWind, 1));
    parts.push(twigGeo);
  }

  return mergeSculptedParts(parts);
}

/**
 * Draw Call 4: Warm Olive-Jade Segmented Bamboo Groves (`InstancedMesh`, `RENDER_ORDER.POCKET_OPAQUE`, ~4.9k tris).
 * Frames left canyon, far clearing (`z < -6.8`) & `ref0RightFrameX` while keeping waterfall corridors clear!
 */
function createBambooGroves(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank,
  uTime: { value: number },
  uBoost: { value: number },
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): { inst: THREE.InstancedMesh; anchors: FoliageAnchor[] } {
  const geo = buildSegmentedBambooCulmGeometry();
  const mat = createPainterlyMaterial({
    color: '#FFFFFF',
    normalMap: bank.impastoNormal,
    normalScale: 0.26,
    roughness: 0.78,
    shadowLift: 0.52,
    sunRim: 0.16,
    highlightGlow: 0.10,
    fogScale: 0,
    stencilRef,
  });
  mat.vertexColors = true;
  applyPainterlyWindSway(mat, 'bamboo-sway', 0.075, 1.50, uTime, uBoost);

  // [x, z, leanZ, leanX, scaleY, isDistant]
  const culmSpecs: Array<[number, number, number, number, number, boolean]> = [
    // Left flank foreground & mid bamboo clumps (frames left border in BOTH ref0 and water_closeup!)
    [Math.min(streamLeftX(-1.12) - 0.18, ref0LeftFrameX(-1.12) - 0.02), -1.12, 0.05, 0.03, 0.96, false],
    [Math.min(streamLeftX(-1.42) - 0.28, ref0LeftFrameX(-1.42) - 0.06), -1.42, -0.04, 0.04, 1.04, false],
    [Math.min(streamLeftX(-1.82) - 0.36, ref0LeftFrameX(-1.82) - 0.08), -1.82, 0.07, -0.04, 0.98, false],
    [streamLeftX(-2.35) - 0.24, -2.35, 0.05, 0.04, 0.92, false],
    [streamLeftX(-2.85) - 0.44, -2.85, -0.06, 0.03, 1.06, false],
    [streamLeftX(-3.65) - 0.24, -3.65, 0.07, -0.02, 0.94, false],
    [streamLeftX(-4.35) - 0.42, -4.35, 0.04, 0.05, 1.02, false],
    [streamLeftX(-5.45) - 0.28, -5.45, 0.05, 0.03, 0.94, false],
    [streamLeftX(-6.05) - 0.52, -6.05, -0.05, 0.04, 1.00, false],

    // Right arch-edge bamboo strictly along `ref0RightFrameX(z)` & outside streamRightX!
    [Math.max(streamRightX(-1.15) + 0.18, ref0RightFrameX(-1.15) - 0.08), -1.15, -0.06, 0.02, 0.96, false],
    [Math.max(streamRightX(-1.42) + 0.24, ref0RightFrameX(-1.42) - 0.04), -1.42, -0.03, -0.03, 1.04, false],
    [Math.max(streamRightX(-1.90) + 0.26, ref0RightFrameX(-1.90) - 0.04), -1.90, 0.05, 0.03, 0.98, false],
    [Math.max(streamRightX(-2.45) + 0.26, ref0RightFrameX(-2.45) - 0.05), -2.45, -0.07, 0.02, 0.96, false],
    [Math.max(streamRightX(-2.95) + 0.30, ref0RightFrameX(-2.95) - 0.02), -2.95, -0.04, -0.03, 1.04, false],
    [Math.max(streamRightX(-3.75) + 0.26, ref0RightFrameX(-3.75) - 0.06), -3.75, -0.06, 0.04, 0.98, false],
    [Math.max(streamRightX(-4.55) + 0.28, ref0RightFrameX(-4.55) - 0.04), -4.55, 0.04, -0.02, 1.04, false],
    [3.88, -5.95, -0.05, 0.03, 1.02, false],
    [4.18, -6.20, -0.04, 0.04, 1.06, false],

    // Distant backlit cliff-top bamboo groves framing west & hero-east waterfall clearings (`z < -6.8`)
    [-1.08, -7.25, 0.04, 0.02, 0.84, true],
    [-1.65, -7.75, -0.03, 0.03, 0.88, true],
    [1.34, -7.24, -0.03, 0.02, 0.82, true],
    [4.04, -7.35, -0.05, -0.02, 0.88, true],
    [4.58, -7.80, -0.06, 0.02, 0.92, true],
  ];

  const inst = new THREE.InstancedMesh(geo, mat, culmSpecs.length);
  inst.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  inst.frustumCulled = false;
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.boundingSphere = new THREE.Sphere(new THREE.Vector3(1.1, 2.4, -4.4), 14);

  const phases = new Float32Array(culmSpecs.length);
  const bambooPal = ['#387644', '#508C4E', '#2E6438', '#467E44', '#5B9650'];
  const mistyColor = new THREE.Color('#477C5B');
  const tmpCol = new THREE.Color();
  const dummy = new THREE.Object3D();
  const anchors: FoliageAnchor[] = [];

  culmSpecs.forEach(([bx, bz, leanZ, leanX, scY, isDist], idx) => {
    const by = bankHeightAt(bx, bz) - 0.10;
    const scRad = 0.86 + (idx % 4) * 0.08;
    dummy.position.set(bx, by, bz);
    dummy.rotation.set(leanX, (idx * 1.15) % (Math.PI * 2), leanZ);
    dummy.scale.set(scRad, scY, scRad);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);

    tmpCol.set(bambooPal[idx % bambooPal.length]);
    if (isDist) tmpCol.lerp(mistyColor, 0.48);
    inst.setColorAt(idx, tmpCol);
    phases[idx] = bx * 1.1 + bz * 0.8 + idx * 0.43;

    for (let k = 0; k < 2; k++) {
      const hFrac = 0.45 + k * 0.16;
      const localPt = new THREE.Vector3(0.08, hFrac * 4.95, 0).applyMatrix4(dummy.matrix);
      anchors.push({
        pos: localPt,
        scale: isDist ? 0.86 : 0.78 + (k % 2) * 0.14,
        isBamboo: true,
        isDistant: isDist,
      });
    }
  });

  geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;

  geos.push(geo);
  mats.push(mat);
  return { inst, anchors };
}

/**
 * Builds a multi-tiered 5-card painterly foliage sprig (`20 tris/cluster`) with ALL vertex colors
 * clamped `<= 0.94` and upward-softened normals so cards NEVER wash out to flat chalk-white/grey.
 */
function buildLeafClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const subCards: Array<{
    ox: number;
    oy: number;
    oz: number;
    rx: number;
    ry: number;
    rz: number;
    w: number;
    h: number;
    shade: [number, number, number];
  }> = [
    { ox: 0.0, oy: 0.12, oz: 0.0, rx: -0.18, ry: 0.0, rz: 0.0, w: 0.56, h: 0.44, shade: [0.88, 0.95, 0.70] },
    { ox: -0.18, oy: -0.02, oz: 0.10, rx: 0.14, ry: 0.85, rz: 0.22, w: 0.52, h: 0.40, shade: [0.82, 0.90, 0.66] },
    { ox: 0.18, oy: 0.02, oz: -0.08, rx: 0.10, ry: -0.92, rz: -0.20, w: 0.52, h: 0.40, shade: [0.85, 0.92, 0.68] },
    { ox: 0.04, oy: -0.10, oz: -0.16, rx: 0.34, ry: 1.82, rz: 0.10, w: 0.48, h: 0.36, shade: [0.78, 0.88, 0.64] },
    { ox: -0.06, oy: 0.20, oz: 0.14, rx: -0.30, ry: -0.38, rz: -0.12, w: 0.44, h: 0.34, shade: [0.92, 0.97, 0.74] },
  ];

  const up = new THREE.Vector3(0, 1, 0);
  const tmpN = new THREE.Vector3();

  for (const c of subCards) {
    const p = new THREE.PlaneGeometry(c.w, c.h, 1, 1);
    const pos = p.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    const windW = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const py = pos.getY(i);
      const topMix = py > 0 ? 1.0 : 0.90;
      cols[i * 3 + 0] = Math.min(0.95, c.shade[0] * topMix);
      cols[i * 3 + 1] = Math.min(0.95, c.shade[1] * topMix);
      cols[i * 3 + 2] = Math.min(0.95, c.shade[2] * topMix);
      windW[i] = py > 0 ? 0.95 : 0.25;
    }
    p.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    p.setAttribute('aWindWeight', new THREE.BufferAttribute(windW, 1));
    p.rotateX(c.rx);
    p.rotateY(c.ry);
    p.rotateZ(c.rz);
    p.translate(c.ox, c.oy, c.oz);
    p.computeVertexNormals();

    // Soften card normals strongly upward so backlit canopy leaves never crush into flat dark cutouts
    const nrm = p.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < nrm.count; i++) {
      tmpN.fromBufferAttribute(nrm, i).lerp(up, 0.68).normalize();
      nrm.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
    }
    parts.push(p);
  }

  return mergeSculptedParts(parts);
}

/** Draw Call 5: Rich Saturated Emerald/Jade/Chartreuse Canopy Sprays (`InstancedMesh`, ~1.9k tris). */
function createCanopyLeafSprays(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank,
  uTime: { value: number },
  uBoost: { value: number },
  anchors: FoliageAnchor[],
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): { inst: THREE.InstancedMesh; sprayAnchors: FoliageAnchor[] } {
  const geo = buildLeafClusterGeometry();
  const mat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.leafDabAlpha,
    normalMap: bank.impastoNormal,
    normalScale: 0.22,
    alphaTest: 0.24,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.85,
    shadowLift: 0.72,
    sunRim: 0.14,
    highlightGlow: 0.10,
    emissive: '#225624',
    emissiveIntensity: 0.24,
    fogScale: 0,
    stencilRef,
  });
  mat.vertexColors = true;
  applyPainterlyWindSway(mat, 'canopy-sway', 0.070, 1.70, uTime, uBoost);

  const rng = makeRng(8842);
  const sprays: Array<{ pos: THREE.Vector3; rot: THREE.Euler; scale: number; color: string; isDistant: boolean; isBamboo: boolean }> = [];
  const treeColors = ['#3B8C45', '#4DA64C', '#62BA4E', '#74C452', '#82CC56'];
  const bambooColors = ['#459B48', '#5BB24E', '#6EC152', '#82CC56'];

  for (const a of anchors) {
    const count = a.isBamboo ? 1 : 2;
    for (let k = 0; k < count; k++) {
      const p = new THREE.Vector3(
        a.pos.x + (rng() - 0.5) * (a.isBamboo ? 0.30 : 0.42),
        THREE.MathUtils.clamp(a.pos.y + (rng() - 0.35) * 0.32, 2.25, 5.10),
        a.pos.z + (rng() - 0.5) * 0.32
      );

      // Keep both water_closeup & ref0 upper waterfall vistas open beneath y = 3.12!
      if (p.x > -0.35 && p.x < 3.68 && p.y < 3.12) {
        p.y = 3.16 + rng() * 0.40;
      }

      const pal = a.isBamboo ? bambooColors : treeColors;
      const nearSunOpening = p.y > 2.85 && p.x > -0.1 && p.x < 3.5;
      const color = nearSunOpening && rng() > 0.38 ? '#78C652' : pal[Math.floor(rng() * pal.length)];

      sprays.push({
        pos: p,
        rot: new THREE.Euler((rng() - 0.5) * 0.40, rng() * Math.PI * 2, (rng() - 0.5) * 0.40),
        scale: a.scale * (0.86 + rng() * 0.38),
        color,
        isDistant: a.isDistant,
        isBamboo: a.isBamboo,
      });
    }
  }

  const crownNodes: Array<[number, number, number, number]> = [
    [-0.95, 2.98, -1.55, 0.96],
    [-0.68, 3.26, -1.95, 0.90],
    [0.98, 2.98, -1.48, 0.96],
    [0.68, 3.26, -1.85, 0.90],
    [-0.86, 3.16, -3.75, 1.00],
    [2.15, 3.36, -3.45, 0.98],
    [3.10, 3.32, -4.65, 1.04],
    [3.72, 3.28, -6.05, 1.06],
  ];
  for (const [cx, cy, cz, cs] of crownNodes) {
    sprays.push({
      pos: new THREE.Vector3(cx, cy, cz),
      rot: new THREE.Euler((rng() - 0.5) * 0.28, rng() * Math.PI * 2, (rng() - 0.5) * 0.28),
      scale: cs,
      color: rng() > 0.35 ? '#78C652' : '#4DA64C',
      isDistant: cz < -5.8,
      isBamboo: false,
    });
  }

  const inst = new THREE.InstancedMesh(geo, mat, sprays.length);
  inst.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  inst.frustumCulled = false;
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.boundingSphere = new THREE.Sphere(new THREE.Vector3(1.1, 2.7, -4.4), 14);

  const phases = new Float32Array(sprays.length);
  const dummy = new THREE.Object3D();
  const cMist = new THREE.Color('#62B078');
  const tmpCol = new THREE.Color();
  const sprayAnchors: FoliageAnchor[] = [];

  sprays.forEach((s, idx) => {
    dummy.position.copy(s.pos);
    dummy.rotation.copy(s.rot);
    dummy.scale.setScalar(s.scale);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);

    tmpCol.set(s.color);
    if (s.isDistant) tmpCol.lerp(cMist, 0.40);
    inst.setColorAt(idx, tmpCol);
    phases[idx] = s.pos.x * 1.4 + s.pos.z * 0.9 + idx * 0.31;
    sprayAnchors.push({
      pos: s.pos.clone(),
      scale: s.scale,
      isBamboo: s.isBamboo,
      isDistant: s.isDistant,
    });
  });

  geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;

  geos.push(geo);
  mats.push(mat);
  return { inst, sprayAnchors };
}

/** Builds a 2-plane crossed tapered beam ribbon oriented along start -> end for one god-ray shaft. */
function buildSunbeamShaftGeometry(
  start: THREE.Vector3,
  end: THREE.Vector3,
  topWidth: number,
  botWidth: number,
  beamId: number
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = dir.length();
  dir.normalize();

  const refUp = new THREE.Vector3(0, 0, 1);
  const sideA = new THREE.Vector3().crossVectors(dir, refUp).normalize();
  const sideB = new THREE.Vector3().crossVectors(dir, sideA).normalize();

  const parts: THREE.BufferGeometry[] = [];
  for (const angle of [0, Math.PI * 0.48]) {
    const axis = new THREE.Vector3()
      .addScaledVector(sideA, Math.cos(angle))
      .addScaledVector(sideB, Math.sin(angle))
      .normalize();

    const p0 = new THREE.Vector3().copy(start).addScaledVector(axis, -topWidth * 0.5);
    const p1 = new THREE.Vector3().copy(start).addScaledVector(axis, topWidth * 0.5);
    const p2 = new THREE.Vector3().copy(end).addScaledVector(axis, -botWidth * 0.5);
    const p3 = new THREE.Vector3().copy(end).addScaledVector(axis, botWidth * 0.5);

    const g = new THREE.BufferGeometry();
    const verts = new Float32Array([
      p0.x, p0.y, p0.z,
      p1.x, p1.y, p1.z,
      p2.x, p2.y, p2.z,
      p3.x, p3.y, p3.z,
    ]);
    const uvs = new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]);
    const kindAttr = new Float32Array([1.0, 1.0, 1.0, 1.0]);
    const idAttr = new Float32Array([beamId, beamId, beamId, beamId]);
    const nrm = new THREE.Vector3().crossVectors(dir, axis).normalize();
    const norms = new Float32Array([
      nrm.x, nrm.y, nrm.z,
      nrm.x, nrm.y, nrm.z,
      nrm.x, nrm.y, nrm.z,
      nrm.x, nrm.y, nrm.z,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(norms, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setAttribute('aVfxKind', new THREE.BufferAttribute(kindAttr, 1));
    g.setAttribute('aVfxId', new THREE.BufferAttribute(idAttr, 1));
    g.setIndex([0, 2, 1, 1, 2, 3]);
    if (len > 0) parts.push(g);
  }

  return mergeSculptedParts(parts);
}

/**
 * Draw Call 6: Combined Gorge Depth Mist Veils (`z = -3.8, -6.2`) & 3 Diagonal Volumetric Sunbeams
 * (`RENDER_ORDER.POCKET_VFX`, premultiplied CustomBlending = 1 unified draw call!).
 */
function createMistAndSunbeams(
  stencilRef: 1 | 2 | 3,
  uTime: { value: number },
  uBoost: { value: number },
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];

  for (const cfg of [
    { z: -3.8, y: 2.2, id: 0.0 },
    { z: -6.2, y: 2.6, id: 1.0 },
  ]) {
    const p = new THREE.PlaneGeometry(18, 7.2);
    const count = p.attributes.position.count;
    const kindAttr = new Float32Array(count).fill(0.0);
    const idAttr = new Float32Array(count).fill(cfg.id);
    p.setAttribute('aVfxKind', new THREE.BufferAttribute(kindAttr, 1));
    p.setAttribute('aVfxId', new THREE.BufferAttribute(idAttr, 1));
    p.translate(1.2, cfg.y, cfg.z);
    parts.push(p);
  }

  const shafts: Array<[THREE.Vector3, THREE.Vector3, number, number, number]> = [
    [new THREE.Vector3(-0.48, 4.10, -5.65), new THREE.Vector3(0.48, 1.24, -6.65), 0.34, 0.78, 0.0],
    [new THREE.Vector3(0.08, 3.85, -3.45), new THREE.Vector3(1.12, 0.70, -4.25), 0.30, 0.68, 1.0],
    [new THREE.Vector3(1.45, 4.05, -5.15), new THREE.Vector3(2.58, 1.28, -6.45), 0.32, 0.74, 2.0],
  ];
  for (const [a, b, wTop, wBot, id] of shafts) {
    parts.push(buildSunbeamShaftGeometry(a, b, wTop, wBot, id));
  }

  const mergedGeo = mergeSculptedParts(parts);
  const mat = makeStencilShaderMat(stencilRef, {
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    uniforms: {
      uTime,
      uBoost,
    },
    vertexShader: `
      attribute float aVfxKind;
      attribute float aVfxId;
      varying vec2 vUv;
      varying float vKind;
      varying float vId;
      void main() {
        vUv = uv;
        vKind = aVfxKind;
        vId = aVfxId;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uBoost;
      varying vec2 vUv;
      varying float vKind;
      varying float vId;

      void main() {
        if (vKind < 0.5) {
          float dir = vId < 0.5 ? 1.0 : -1.0;
          float w1 = sin(vUv.x * 11.0 + uTime * 0.35 * dir + vId * 2.4) * 0.5 + 0.5;
          float w2 = cos(vUv.x * 23.0 - uTime * 0.48 * dir + vUv.y * 6.0) * 0.5 + 0.5;
          float wisp = 0.65 + 0.35 * (w1 * 0.6 + w2 * 0.4);

          float vertFade = smoothstep(0.06, 0.34, vUv.y) * (1.0 - smoothstep(0.42, 0.94, vUv.y));
          float edgeFade = smoothstep(0.02, 0.16, vUv.x) * smoothstep(0.98, 0.84, vUv.x);
          float baseAlpha = vId < 0.5 ? 0.085 : 0.135;
          float alpha = vertFade * edgeFade * wisp * (baseAlpha + uBoost * 0.04);

          vec3 nearTint = vec3(0.28, 0.62, 0.50);
          vec3 farTint  = vec3(0.44, 0.78, 0.66);
          vec3 col = mix(nearTint, farTint, vId);
          vec3 lin = pow(max(col, vec3(0.0)), vec3(2.2));
          gl_FragColor = vec4(lin * alpha, alpha);
        } else {
          float edgeMask = pow(max(0.0, sin(vUv.x * 3.14159265)), 2.2);
          float lenFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.22, vUv.y);
          float streak1 = 0.5 + 0.5 * sin(vUv.x * 19.0 + vId * 2.3 + sin(uTime * 0.65 + vId) * 1.1);
          float streak2 = 0.5 + 0.5 * cos(vUv.x * 31.0 - uTime * 0.45 + vId * 1.7);
          float filaments = 0.55 + 0.45 * pow(streak1 * 0.65 + streak2 * 0.35, 1.5);
          float pulse = 0.90 + 0.10 * sin(uTime * 1.35 + vId * 1.9);

          vec3 topGold = vec3(1.00, 0.94, 0.68);
          vec3 botMint = vec3(0.58, 0.92, 0.72);
          vec3 col = mix(botMint, topGold, smoothstep(0.15, 0.85, vUv.y));

          float intensity = (0.145 + uBoost * 0.09) * edgeMask * lenFade * filaments * pulse;
          vec3 lin = pow(max(col, vec3(0.0)), vec3(2.2)) * intensity * 1.45;
          gl_FragColor = vec4(lin, 0.0);
        }
      }
    `,
  });

  const mesh = new THREE.Mesh(mergedGeo, mat);
  mesh.renderOrder = RENDER_ORDER.POCKET_VFX;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  geos.push(mergedGeo);
  mats.push(mat);
  return mesh;
}

/**
 * Draw Call 7: Stencil-1 `LeftPortalOilDabs` (~2,200 world-pinned oil-paint brush dabs via `createOilDabMesh`).
 * Combines:
 *  - Sunlit impasto whitewater foam & splash flecks along upper/lower cascade lips & plunge pools
 *  - Rugged mossy granite rock & mossy shore oil dabs
 *  - Lush backlit emerald bamboo & woodland canopy oil-paint leaf strokes (zero chalk-white cutouts!)
 */
function createLeftPortalOilDabs(
  stencilRef: 1 | 2 | 3,
  bambooAnchors: FoliageAnchor[],
  treeAnchors: FoliageAnchor[],
  sprayAnchors: FoliageAnchor[],
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): THREE.Mesh {
  const cfg = GATEWAY_PLACEMENTS.find((g) => g.stencilRef === stencilRef) ?? GATEWAY_PLACEMENTS[0];
  const portalMat = new THREE.Matrix4().compose(
    new THREE.Vector3(...cfg.pos),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), cfg.rotY),
    new THREE.Vector3(cfg.scale, cfg.scale, cfg.scale)
  );
  const portalNrmMat = new THREE.Matrix3().getNormalMatrix(portalMat);
  const scale = cfg.scale;

  const posArr: number[] = [];
  const dirArr: number[] = [];
  const nrmArr: number[] = [];
  const dataArr: number[] = []; // [seed, across, along, kind]
  const metaArr: number[] = []; // [litBias, cellOverride, lieFlag, animParam]
  const mistArr: number[] = [];

  const rng = makeRng(202605);
  const vPos = new THREE.Vector3();
  const vDir = new THREE.Vector3();
  const vNrm = new THREE.Vector3();

  const pushDab = (
    lx: number,
    ly: number,
    lz: number,
    dx: number,
    dy: number,
    dz: number,
    nx: number,
    ny: number,
    nz: number,
    across: number,
    along: number,
    kind: 0 | 1 | 2,
    litBias: number,
    cellOverride: number,
    lieFlag: 0 | 1,
    animParam: number,
    mist: number
  ) => {
    const safeZ = kind === 0 ? Math.min(-3.72, lz) : Math.min(-0.18, lz);
    vPos.set(lx, ly, safeZ).applyMatrix4(portalMat);
    vDir.set(dx, dy, dz);
    if (vDir.lengthSq() < 1e-6) vDir.set(0, 1, 0);
    vDir.normalize().transformDirection(portalMat).normalize();

    vNrm.set(nx, ny, nz);
    if (vNrm.lengthSq() < 1e-6) vNrm.set(0, 1, 0);
    vNrm.normalize().applyMatrix3(portalNrmMat).normalize();

    posArr.push(vPos.x, vPos.y, vPos.z);
    dirArr.push(vDir.x, vDir.y, vDir.z);
    nrmArr.push(vNrm.x, vNrm.y, vNrm.z);
    dataArr.push(rng() * 1000, across * scale, along * scale, kind);
    metaArr.push(litBias, cellOverride, lieFlag, animParam);
    mistArr.push(THREE.MathUtils.clamp(mist, 0, 1));
  };

  // ---------------------------------------------------------------------------
  // 1) Crisp Sunlit Impasto Whitewater Foam & Splash Flecks (~640 dabs, kind = 0)
  // ---------------------------------------------------------------------------
  const foamCells = [4, 5, 3, 7];
  const streakCells = [0, 2, 3, 7];

  // Upper cascade crest pillows (7 * 20 = 140) & animated chute streaks (7 * 20 = 140)
  for (const spec of UPPER_CASCADE_SPECS) {
    for (let i = 0; i < 20; i++) {
      const uNorm = (rng() - 0.5) * 1.72;
      const t = 0.05 + rng() * 0.21;
      const pt = evalCascadePoint(spec, uNorm, t);
      const cell = foamCells[Math.floor(rng() * foamCells.length)];
      pushDab(
        pt.x,
        pt.y + 0.02 + rng() * 0.03,
        pt.z + 0.035,
        (rng() - 0.5) * 0.22,
        -0.85,
        0.52,
        0.08,
        0.48,
        0.87,
        0.075 + rng() * 0.048,
        0.13 + rng() * 0.08,
        0,
        0.18 + (1.0 - t) * 0.14,
        cell,
        0,
        -1.0,
        0.18
      );
    }
    for (let i = 0; i < 20; i++) {
      const uNorm = (rng() - 0.5) * 1.76;
      const t = 0.22 + rng() * 0.72;
      const pt = evalCascadePoint(spec, uNorm, t);
      const cell = streakCells[Math.floor(rng() * streakCells.length)];
      pushDab(
        pt.x,
        pt.y + 0.015,
        pt.z + 0.038,
        (rng() - 0.5) * 0.14,
        -0.92,
        0.38,
        0.05,
        0.35,
        0.93,
        0.046 + rng() * 0.034,
        0.14 + rng() * 0.11,
        0,
        0.05 + rng() * 0.25,
        cell,
        0,
        0.72 + rng() * 0.48,
        0.18
      );
    }
  }

  // Lower cascade crest & spillway join pillows (5 * 24 = 120) & animated chute streaks (5 * 20 = 100)
  for (const spec of LOWER_CASCADE_SPECS) {
    for (let i = 0; i < 24; i++) {
      const uNorm = (rng() - 0.5) * 1.76;
      const t = rng() * 0.26;
      const pt = evalCascadePoint(spec, uNorm, t);
      const cell = foamCells[Math.floor(rng() * foamCells.length)];
      pushDab(
        pt.x,
        pt.y + 0.022 + rng() * 0.025,
        pt.z + 0.035,
        (rng() - 0.5) * 0.20,
        -0.78,
        0.62,
        0.10,
        0.55,
        0.82,
        0.078 + rng() * 0.045,
        0.13 + rng() * 0.08,
        0,
        0.22 + rng() * 0.14,
        cell,
        0,
        -1.0,
        0.0
      );
    }
    for (let i = 0; i < 20; i++) {
      const uNorm = (rng() - 0.5) * 1.78;
      const t = 0.22 + rng() * 0.74;
      const pt = evalCascadePoint(spec, uNorm, t);
      const cell = streakCells[Math.floor(rng() * streakCells.length)];
      pushDab(
        pt.x,
        pt.y + 0.015,
        pt.z + 0.038,
        (rng() - 0.5) * 0.14,
        -0.88,
        0.46,
        0.06,
        0.42,
        0.90,
        0.045 + rng() * 0.032,
        0.12 + rng() * 0.10,
        0,
        0.08 + rng() * 0.22,
        cell,
        0,
        0.82 + rng() * 0.46,
        0.0
      );
    }
  }

  // Upper plunge froth (68) & lower plunge froth (72) — strictly confined to localZ <= -3.72 (ZERO stray foreground foam!)
  for (let i = 0; i < 68; i++) {
    const spec = UPPER_CASCADE_SPECS[i % UPPER_CASCADE_SPECS.length];
    const x = spec.cx + (rng() - 0.5) * spec.width * 1.15;
    const z = Math.min(-5.90, -6.28 + (rng() - 0.5) * 0.56);
    const y = streamSurfaceY(z) + 0.024 + rng() * 0.045;
    pushDab(
      x,
      y,
      z,
      (rng() - 0.5) * 0.65,
      0.16 + rng() * 0.25,
      0.75,
      0.1,
      0.95,
      0.25,
      0.065 + rng() * 0.045,
      0.12 + rng() * 0.08,
      0,
      0.14 + rng() * 0.20,
      -1.0,
      0,
      -1.0,
      0.16
    );
  }
  for (let i = 0; i < 72; i++) {
    const spec = LOWER_CASCADE_SPECS[i % LOWER_CASCADE_SPECS.length];
    const x = spec.cx + (rng() - 0.5) * spec.width * 1.18;
    const z = Math.min(-3.72, -3.92 + (rng() - 0.5) * 0.36);
    const y = streamSurfaceY(z) + 0.024 + rng() * 0.045;
    pushDab(
      x,
      y,
      z,
      (rng() - 0.5) * 0.60,
      0.15 + rng() * 0.22,
      0.78,
      0.1,
      0.95,
      0.25,
      0.065 + rng() * 0.045,
      0.12 + rng() * 0.08,
      0,
      0.16 + rng() * 0.20,
      -1.0,
      0,
      -1.0,
      0.0
    );
  }

  // ---------------------------------------------------------------------------
  // 2) Rugged Mossy Granite Rock & Mossy Shore Oil Dabs (~640 dabs, kind = 1)
  // ---------------------------------------------------------------------------
  const rockCells = [4, 5, 1, 6];

  // Upper cliff shoulders, center gorge divider (x ~ 1.38) & right gorge cliffs (200 dabs)
  for (let i = 0; i < 200; i++) {
    const zone = i % 5;
    let x: number;
    let z: number;
    if (zone === 0) {
      x = -1.65 + rng() * 1.25;
      z = -7.55 + rng() * 0.85;
    } else if (zone === 1) {
      x = 1.18 + rng() * 0.42;
      z = -7.15 + rng() * 0.55;
    } else if (zone === 2) {
      x = 3.72 + rng() * 1.15;
      z = -7.55 + rng() * 0.85;
    } else if (zone === 3) {
      x = -0.35 + rng() * 4.05;
      z = -7.85 + rng() * 0.72;
    } else {
      x = -0.50 + rng() * 4.20;
      z = -6.78 - rng() * 0.32;
    }
    const y = cliffAndBedY(x, z) + 0.04;
    const isCrest = y > 2.45;
    pushDab(
      x,
      y,
      z,
      (rng() - 0.5) * 0.9,
      isCrest ? 0.35 : 0.92,
      0.32,
      0.12,
      isCrest ? 0.86 : 0.38,
      0.88,
      0.13 + rng() * 0.09,
      0.20 + rng() * 0.14,
      1,
      isCrest ? 0.22 : -0.22,
      rockCells[i % rockCells.length],
      0,
      0.0,
      0.38
    );
  }

  // Exposed channel & shoreline wet boulders (20 * 11 = 220 dabs strictly above waterY!)
  const visibleBoulders = generateWetBoulderSpecs().filter((b) => b.sy >= 0.08);
  for (let bIdx = 0; bIdx < 220; bIdx++) {
    const b = visibleBoulders[bIdx % visibleBoulders.length];
    const wy = streamSurfaceY(b.z);
    const theta = rng() * Math.PI * 2;
    const elev = 0.25 + rng() * 0.72;
    const rad = Math.sqrt(Math.max(0.05, 1 - elev * elev));
    const lx = b.x + Math.cos(theta) * rad * b.sx * 0.86;
    const lz = b.z + Math.sin(theta) * rad * b.sz * 0.86;
    const ly = Math.max(wy + 0.025, b.y + elev * b.sy * 0.88);
    const isMossCap = elev > 0.52 && b.mossAmt > 0.35;
    pushDab(
      lx,
      ly,
      lz,
      Math.cos(theta + 0.8),
      0.35,
      Math.sin(theta + 0.8),
      Math.cos(theta) * rad * 0.65,
      0.65 + elev * 0.35,
      Math.sin(theta) * rad * 0.65 + 0.25,
      0.078 + rng() * 0.052,
      0.12 + rng() * 0.08,
      1,
      isMossCap ? 0.26 * b.mossAmt : -0.26,
      rockCells[bIdx % rockCells.length],
      0,
      0.0,
      THREE.MathUtils.smoothstep(-lz, 4.8, 6.7) * 0.28
    );
  }

  // Mossy left & right shoreline bank strokes (105 + 115 = 220 dabs)
  for (let i = 0; i < 105; i++) {
    const z = -0.26 - (i / 104) * 6.20;
    const offset = 0.04 + Math.pow(rng(), 1.3) * 0.95;
    const x = streamLeftX(z) - offset;
    const y = Math.max(streamSurfaceY(z) + 0.018, bankHeightAt(x, z));
    pushDab(
      x,
      y,
      z,
      0.35 + (rng() - 0.5) * 0.3,
      0.15,
      0.92,
      0.24,
      0.95,
      0.10,
      0.10 + rng() * 0.07,
      0.18 + rng() * 0.12,
      1,
      0.14 + (rng() - 0.5) * 0.24,
      rockCells[i % rockCells.length],
      1,
      0.0,
      THREE.MathUtils.smoothstep(-z, 4.8, 6.7) * 0.32
    );
  }
  for (let i = 0; i < 115; i++) {
    const z = -0.24 - (i / 114) * 6.24;
    const offset = 0.04 + Math.pow(rng(), 1.3) * 1.15;
    const x = streamRightX(z) + offset;
    const y = Math.max(streamSurfaceY(z) + 0.018, bankHeightAt(x, z));
    pushDab(
      x,
      y,
      z,
      -0.35 + (rng() - 0.5) * 0.3,
      0.10,
      0.92,
      -0.16,
      0.98,
      0.08,
      0.10 + rng() * 0.07,
      0.18 + rng() * 0.12,
      1,
      0.16 + (rng() - 0.5) * 0.24,
      rockCells[i % rockCells.length],
      1,
      0.0,
      THREE.MathUtils.smoothstep(-z, 4.8, 6.7) * 0.32
    );
  }

  // ---------------------------------------------------------------------------
  // 3) Lush Backlit Emerald Bamboo & Woodland Canopy Leaf Strokes (~920 dabs, kind = 2)
  // ---------------------------------------------------------------------------
  const leafCells = [0, 1, 2, 6, 3, 7];

  // Bamboo culm foliage sprays (280 dabs)
  for (let i = 0; i < 280; i++) {
    const a = bambooAnchors[i % bambooAnchors.length];
    const ang = rng() * Math.PI * 2;
    const rad = 0.08 + rng() * 0.34;
    const lx = a.pos.x + Math.cos(ang) * rad;
    let ly = THREE.MathUtils.clamp(a.pos.y + (rng() - 0.42) * 0.65, 1.85, 4.95);
    const lz = a.pos.z + Math.sin(ang) * rad;
    const rightCorridorMaxX = Math.min(3.68, ref0RightFrameX(lz) - 0.26);
    if (lx > -0.35 && lx < rightCorridorMaxX && ly < 3.05 && lz < -3.0) {
      ly = 3.08 + rng() * 0.42;
    }
    const nearSun = ly > 2.75 && lx > -0.3 && lx < 3.6;
    pushDab(
      lx,
      ly,
      lz,
      Math.cos(ang) * 0.82,
      -0.48 - rng() * 0.38,
      Math.sin(ang) * 0.65,
      Math.cos(ang) * 0.25,
      0.88,
      Math.sin(ang) * 0.25 + 0.20,
      0.058 + rng() * 0.042,
      0.18 + rng() * 0.13,
      2,
      nearSun ? 0.24 : -0.05 + rng() * 0.22,
      leafCells[i % leafCells.length],
      0,
      0.85,
      a.isDistant ? 0.42 : 0.08
    );
  }

  // Woodland tree canopy & overhead arch leaf strokes (460 dabs)
  const canopyPool = [...sprayAnchors, ...treeAnchors];
  for (let i = 0; i < 460; i++) {
    const a = canopyPool[i % canopyPool.length];
    const ang = rng() * Math.PI * 2;
    const rad = rng() * 0.42;
    const lx = a.pos.x + Math.cos(ang) * rad;
    let ly = THREE.MathUtils.clamp(a.pos.y + (rng() - 0.38) * 0.48, 2.35, 5.15);
    const lz = a.pos.z + Math.sin(ang) * rad;
    const rightCorridorMaxX = Math.min(3.72, ref0RightFrameX(lz) - 0.24);
    if (lx > -0.38 && lx < rightCorridorMaxX && ly < 3.10) {
      ly = 3.12 + rng() * 0.36;
    }
    const sunTop = ly > 3.15 ? 0.24 : -0.14;
    pushDab(
      lx,
      ly,
      lz,
      Math.cos(ang) * 0.85,
      (rng() - 0.5) * 0.55,
      Math.sin(ang) * 0.85,
      Math.cos(ang) * 0.2,
      0.92,
      0.30,
      0.095 + rng() * 0.075,
      0.17 + rng() * 0.14,
      2,
      sunTop + (rng() - 0.5) * 0.20,
      leafCells[i % leafCells.length],
      0,
      1.0,
      a.isDistant ? 0.42 : THREE.MathUtils.smoothstep(-lz, 5.0, 6.8) * 0.25
    );
  }

  // Overhanging shoreline fern-frond emerald strokes (fill up to exact 2,200 total dabs!)
  const remaining = Math.max(180, 2200 - posArr.length / 3);
  for (let i = 0; i < remaining; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = -0.34 - (i / Math.max(1, remaining - 1)) * 5.65;
    const shoreX = side < 0 ? streamLeftX(z) : streamRightX(z);
    const lx = shoreX + side * (0.04 + rng() * 0.55);
    const ly = Math.max(streamSurfaceY(z) + 0.05, bankHeightAt(lx, z)) + 0.06 + rng() * 0.14;
    pushDab(
      lx,
      ly,
      z,
      -side * 0.78,
      0.34 + rng() * 0.25,
      (rng() - 0.5) * 0.5,
      -side * 0.22,
      0.92,
      0.24,
      0.065 + rng() * 0.042,
      0.15 + rng() * 0.10,
      2,
      0.08 + rng() * 0.24,
      leafCells[i % leafCells.length],
      0,
      0.65,
      THREE.MathUtils.smoothstep(-z, 4.8, 6.7) * 0.30
    );
  }

  const count = posArr.length / 3;
  const mesh = createOilDabMesh(
    count,
    {
      aPos: [new Float32Array(posArr), 3],
      aDir: [new Float32Array(dirArr), 3],
      aNrm: [new Float32Array(nrmArr), 3],
      aData: [new Float32Array(dataArr), 4],
      aMeta: [new Float32Array(metaArr), 4],
      aMist: [new Float32Array(mistArr), 1],
    },
    {
      name: 'LeftPortalOilDabs',
      stencilRef,
      impastoScale: 0.50,
      linearGain: 0.98,
      order: RENDER_ORDER.POCKET_VFX,
      minPx: [2.6, 4.8],
      maxPx: [210, 390],
      cells: [4, 2],
      head: /* glsl */ `
        in vec3 aPos;
        in vec3 aDir;
        in vec3 aNrm;
        in vec4 aData;
        in vec4 aMeta;
        in float aMist;
      `,
      body: /* glsl */ `
        void makeDab(inout Dab d) {
          vec4 r = hash4(aData.x);
          int kind = clamp(int(aData.w + 0.5), 0, 2);
          vec3 Nn = normalize(aNrm);
          vec3 dirW = normalize(aDir);

          d.pos = aPos;
          d.dir = dirW;
          d.size = aData.yz;
          d.seed = aData.x;
          // Use soft rounded pressed oil dabs (uCells = [4, 2]) across foliage/moss/foam (zero boxy plank edges!)
          d.cell = kind == 0 && aMeta.w > 0.0 ? aMeta.y : -1.0;
          d.nrm = Nn;

          if (kind == 0) {
            // Crisp sunlit impasto whitewater foam & splash flecks (#FAFDFB / #D6F3EE / #7AD4CC)
            vec3 cL = vec3(0.980, 0.992, 0.984);
            vec3 cM = vec3(0.839, 0.953, 0.933);
            vec3 cS = vec3(0.478, 0.831, 0.800);
            float ndl = dot(Nn, uSunDir);
            float lit = clamp(ndl * 0.36 + 0.62 + aMeta.x, 0.0, 1.0);
            vec3 c = paint3(cL, cM, cS, lit, r.x);
            c = jitterPigment(c, r.yzw, 0.14);
            vec3 c2 = clamp(mix(c, cL, 0.42), vec3(0.0), vec3(1.02));
            d.c1 = mix(c, vec3(0.70, 0.91, 0.88), aMist * 0.20);
            d.c2 = mix(c2, vec3(0.84, 0.96, 0.94), aMist * 0.20);
            d.lie = 0.0;
            d.lift = 0.28;
            d.turnabout = 0.0;

            if (aMeta.w > 0.0) {
              float flow = fract(r.y + uTime * aMeta.w);
              d.pos += dirW * ((flow - 0.5) * 0.42);
              d.alive = sin(flow * 3.14159265);
            } else if (aMeta.w < 0.0) {
              d.pos.y += sin(uTime * 2.5 + aData.x) * 0.014;
              d.pos += dirW * sin(uTime * 1.8 + aData.x * 1.7) * 0.022;
            }
          } else if (kind == 1) {
            // Rugged mossy granite rock & mossy shore oil dabs (#5D8743 / #3C6234 / #2A3E3E)
            vec3 cL = vec3(0.365, 0.529, 0.263);
            vec3 cM = vec3(0.235, 0.384, 0.204);
            vec3 cS = vec3(0.165, 0.243, 0.243);
            float ndl = dot(Nn, uSunDir);
            float lit = clamp(ndl * 0.44 + 0.48 + aMeta.x, 0.0, 1.0);
            vec3 c = paint3(cL, cM, cS, lit, r.x);
            c = jitterPigment(c, r.yzw, 0.24);
            vec3 c2 = jitterPigment(c * 1.08, r.wxy, 0.28);
            vec3 gorgeFog = vec3(0.18, 0.40, 0.32);
            d.c1 = mix(c, gorgeFog, aMist * 0.32);
            d.c2 = mix(c2, gorgeFog, aMist * 0.32);
            if (aMeta.z > 0.5) {
              d.lie = 1.0;
              d.height = 0.014;
              if (dot(Nn, normalize(cameraPosition - aPos)) < -0.15) {
                d.alive = 0.0;
              }
            } else {
              d.lie = 0.0;
              d.lift = 0.14;
            }
          } else {
            // Lush backlit emerald bamboo & woodland canopy oil-paint leaf strokes (#2E7B42 -> #54AC4B -> #80C652)
            vec3 cL = vec3(0.502, 0.776, 0.322);
            vec3 cM = vec3(0.329, 0.675, 0.294);
            vec3 cS = vec3(0.180, 0.482, 0.259);
            float ndl = dot(Nn, uSunDir);
            float lit = clamp(ndl * 0.32 + 0.60 + aMeta.x, 0.0, 1.0);
            vec3 c = paint3(cL, cM, cS, lit, r.x);
            c = jitterPigment(c, r.yzw, 0.20);
            vec3 c2 = jitterPigment(mix(c, cL, 0.28) * 0.98, r.wxy, 0.22);
            c = min(c, vec3(0.84, 0.90, 0.56));
            c2 = min(c2, vec3(0.86, 0.92, 0.58));
            vec3 canopyMist = vec3(0.35, 0.66, 0.45);
            d.c1 = mix(c, canopyMist, aMist * 0.30);
            d.c2 = mix(c2, canopyMist, aMist * 0.30);
            d.lie = 0.0;
            d.lift = 0.22;
            d.turnabout = 0.0;
            float sway = sin(uTime * 1.65 + aPos.x * 1.3 + aPos.z * 0.9 + aData.x * 0.1) * 0.042;
            d.pos.x += sway * abs(aMeta.w);
            d.pos.z += cos(uTime * 1.45 + aPos.z * 1.2 + aData.x * 0.1) * 0.024 * abs(aMeta.w);
          }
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

/**
 * Builds the Emerald Woodland Trees, Bamboo Groves, Low Stepped Mossy Banks, Forest Sunbeams,
 * and Stencil-1 `LeftPortalOilDabs` inside Left Gateway (`stencilRef = 1`), rendered in 7 draw calls with `castShadow = false`.
 */
export function createEmeraldForestTrees(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank
): PocketWorldHandle {
  const group = new THREE.Group();
  group.name = 'EmeraldForestTrees';

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const uTime = { value: WORLD_ATMO_UNIFORMS.uTime.value };
  const uBoost = { value: 0 };

  const backdrop = createGorgeBackdrop(stencilRef, uTime, uBoost, geos, mats);
  group.add(backdrop);

  const banksAndFernsMesh = createMossyBanksAndFerns(stencilRef, bank, uTime, uBoost, geos, mats);
  group.add(banksAndFernsMesh);

  const { mesh: treesMesh, anchors: treeAnchors } = createWoodlandTrees(stencilRef, bank, geos, mats);
  group.add(treesMesh);

  const { inst: bambooInst, anchors: bambooAnchors } = createBambooGroves(
    stencilRef,
    bank,
    uTime,
    uBoost,
    geos,
    mats
  );
  group.add(bambooInst);

  const { inst: foliageInst, sprayAnchors } = createCanopyLeafSprays(
    stencilRef,
    bank,
    uTime,
    uBoost,
    [...treeAnchors, ...bambooAnchors],
    geos,
    mats
  );
  group.add(foliageInst);

  const vfxMesh = createMistAndSunbeams(stencilRef, uTime, uBoost, geos, mats);
  group.add(vfxMesh);

  const oilDabsMesh = createLeftPortalOilDabs(
    stencilRef,
    bambooAnchors,
    treeAnchors,
    sprayAnchors,
    geos,
    mats
  );
  group.add(oilDabsMesh);

  return {
    group,
    update: (_dt: number, elapsed: number, boost: number) => {
      uTime.value = elapsed;
      uBoost.value = boost;
    },
    dispose: () => {
      bambooInst.dispose();
      foliageInst.dispose();
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      group.clear();
    },
  };
}
