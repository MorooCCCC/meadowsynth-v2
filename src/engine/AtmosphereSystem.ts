import * as THREE from 'three';
import { RENDER_ORDER, SUN_DIR } from '../atelier/modules/types';
import type { QualityProfile } from '../types/world';
import { createOilDabMesh, OIL_DAB_SHARED } from './OilDabSystem';
import { WORLD_ATMO_UNIFORMS } from './PainterlyMaterial';

export interface AtelierAtmosphere {
  group: THREE.Group;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  skyFill: THREE.DirectionalLight;
  setQuality: (profile: QualityProfile) => void;
  setShadowResolution: (size: number) => void;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

/**
 * Convert a CSS hex color into sRGB components stored in a THREE.Color so
 * shaders perform perceptual pigment mixing in sRGB before final linear HDR output.
 */
function srgbColor(hex: string): THREE.Color {
  return new THREE.Color(hex).convertLinearToSRGB();
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Visual upper-right sky sun glow & god-ray origin aligned to ref0 vista & SUN_DIR azimuth
const SKY_SUN_RAY_DIR = new THREE.Vector3(0.74, 0.42, -0.52).normalize();

/**
 * Round 6 Airy Morning Atmosphere, Luminous Sky Dome, Harmonized Oil-Dab Wash & Gliding Sky-Birds:
 * 1. Morning upper-right key sun light (`SUN_DIR`, #FFF3DB @ 2.65) + airy hemisphere & sky fill
 * 2. Smooth airy powder-cerulean Sky Dome (#6FAED1 -> #A6D4EA -> #E6F2F6) with #FAF0DD upper-right
 *    sun glow and soft diagonal creamy sunlit god-ray bands pouring from upper-right (RENDER_ORDER.SKY_DOME)
 * 3. Single instanced SkyOilDabs mesh (3,600 wide, soft, tightly harmonized oil brushstrokes concentrated
 *    across az ∈ [-2.15, +2.15], elev ∈ [0.01, 0.64], impastoScale: 0.25, RENDER_ORDER.SKY_STROKES)
 * 4. 6 graceful painted white sky-birds gliding in the upper-left morning sky (1 DC)
 */
export function createAtelierAtmosphere(scene: THREE.Scene): AtelierAtmosphere {
  const group = new THREE.Group();
  group.name = 'AtelierAtmosphere';
  scene.add(group);

  // 1) Master Morning Key Sun Light calibrated to SUN_DIR (upper-right warm sunlight)
  WORLD_ATMO_UNIFORMS.uSunDir.value.copy(SUN_DIR);
  OIL_DAB_SHARED.uSunDir.value.copy(SUN_DIR);

  const sunLight = new THREE.DirectionalLight('#FFF3DB', 2.65);
  sunLight.position.copy(SUN_DIR).multiplyScalar(38);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 8;
  sunLight.shadow.camera.far = 72;
  const sBound = 16.0;
  sunLight.shadow.camera.left = -sBound;
  sunLight.shadow.camera.right = sBound;
  sunLight.shadow.camera.top = sBound;
  sunLight.shadow.camera.bottom = -sBound;
  sunLight.shadow.bias = -0.00032;
  sunLight.shadow.normalBias = 0.022;
  sunLight.target.position.set(0.4, 0.5, 0.6);
  group.add(sunLight);
  group.add(sunLight.target);

  // 2) Airy morning hemisphere bounce (powder-cerulean zenith + sunlit travertine-cream bounce)
  const hemiLight = new THREE.HemisphereLight('#B0DDF0', '#E6D5BE', 1.05);
  group.add(hemiLight);

  // 3) Luminous cerulean-sky fill illuminating left-facing shadowed stone & cloak folds
  const skyFill = new THREE.DirectionalLight('#92B8D8', 0.58);
  skyFill.position.set(-24, 13, -12);
  group.add(skyFill);

  // 4) Smooth Airy Morning Wash Sky Dome + Upper-Right God-Ray Bands (RENDER_ORDER.SKY_DOME = -10)
  const skyDome = buildMorningSkyDome();
  group.add(skyDome.mesh);

  // 5) 3,600 Wide Soft Harmonized Oil-Paint Sky Wash Strokes (RENDER_ORDER.SKY_STROKES = -9)
  const skyOilDabs = buildSkyOilDabs();
  group.add(skyOilDabs.mesh);

  // 6) 6 Graceful Painted White Sky-Birds gliding in the upper-left morning sky (1 DC)
  const skyBirds = buildGlidingSkyBirds();
  group.add(skyBirds.group);

  const setShadowResolution = (size: number) => {
    if (sunLight.shadow.mapSize.x === size && sunLight.shadow.mapSize.y === size) return;
    sunLight.shadow.map?.dispose();
    sunLight.shadow.mapSize.set(size, size);
    sunLight.shadow.map = null;
  };

  const setQuality = (profile: QualityProfile) => {
    setShadowResolution(profile === 'igpu' ? 1024 : 2048);
  };

  return {
    group,
    sunLight,
    hemiLight,
    skyFill,
    setQuality,
    setShadowResolution,
    update: (_dt: number, elapsed: number) => {
      WORLD_ATMO_UNIFORMS.uTime.value = elapsed;
      OIL_DAB_SHARED.uTime.value = elapsed;
      skyBirds.update(elapsed);
    },
    dispose: () => {
      skyDome.dispose();
      skyOilDabs.dispose();
      skyBirds.dispose();
      sunLight.shadow.map?.dispose();
      sunLight.shadow.map = null;
      sunLight.dispose();
      hemiLight.dispose();
      skyFill.dispose();
      scene.remove(group);
    },
  };
}

/**
 * Smooth airy powder-cerulean morning sky wash (`#6FAED1` zenith -> `#A6D4EA` mid -> `#E6F2F6` horizon)
 * with warm cream-apricot `#FAF0DD` upper-right sun glow and soft diagonal creamy sunlit god-ray bands
 * pouring down across the right/center sky behind the gateways.
 */
function buildMorningSkyDome() {
  const skyGeo = new THREE.SphereGeometry(280, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uSunDir: WORLD_ATMO_UNIFORMS.uSunDir,
      uSkySunDir: { value: SKY_SUN_RAY_DIR.clone() },
      uZenith: { value: srgbColor('#6FAED1') },
      uMidSky: { value: srgbColor('#A6D4EA') },
      uHorizon: { value: srgbColor('#E6F2F6') },
      uApricotGlow: { value: srgbColor('#FAF0DD') },
      uRayCream: { value: srgbColor('#FFF6E5') },
      uSoftAqua: { value: srgbColor('#BFE4F0') },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSkySunDir;
      uniform vec3 uZenith;
      uniform vec3 uMidSky;
      uniform vec3 uHorizon;
      uniform vec3 uApricotGlow;
      uniform vec3 uRayCream;
      uniform vec3 uSoftAqua;
      varying vec3 vDir;

      const float PI = 3.14159265;
      const float TWO_PI = 6.28318531;

      float skyHash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float skyNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), u.x),
          mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float skyFbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.84, -0.54, 0.54, 0.84);
        for (int i = 0; i < 3; i++) {
          v += a * skyNoise(p);
          p = rot * p * 2.04 + vec2(2.1, 4.7);
          a *= 0.5;
        }
        return v;
      }

      float wrapAz(float da) {
        return mod(da + PI, TWO_PI) - PI;
      }

      void main() {
        vec3 d = normalize(vDir);
        vec2 horiz = vec2(d.x, -d.z);
        float az = length(horiz) > 0.0001 ? atan(horiz.x, horiz.y) : 0.0;

        // Subtle soft painterly vertical wash variation (breathable morning air, zero harsh contrast)
        float washNoise = skyFbm(vec2(sin(az) * 2.2 + cos(az) * 1.4, d.y * 5.2 + uTime * 0.006));
        float h = clamp(d.y + (washNoise - 0.5) * 0.032, -0.35, 1.0);

        // Smooth airy powder-cerulean morning gradient: #E6F2F6 horizon -> #A6D4EA mid -> #6FAED1 zenith
        vec3 col = mix(uHorizon, uMidSky, smoothstep(-0.04, 0.22, h));
        col = mix(col, mix(uMidSky, uSoftAqua, 0.35), smoothstep(0.14, 0.30, h) * 0.35);
        col = mix(col, uZenith, smoothstep(0.24, 0.62, h));

        // Gentle soft sunlit warmth wrapping around upper-right sun direction (visible in ref0 + 360 orbit)
        float skySunCos = max(dot(d, normalize(uSkySunDir)), 0.0001);
        float worldSunCos = max(dot(d, normalize(uSunDir)), 0.0001);
        float sunWash = pow(skySunCos, 2.2) * 0.68 + pow(worldSunCos, 2.6) * 0.36;
        float horizonSun = exp(-pow((d.y - 0.14) / 0.22, 2.0)) * smoothstep(-0.20, 0.90, skySunCos);
        col = mix(col, uApricotGlow, clamp(sunWash * 0.56 + horizonSun * 0.22, 0.0, 0.72));

        // Soft diagonal creamy sunlit god-ray bands pouring from upper-right across the gateway sky
        float dAz = wrapAz(az - 1.08);
        float dY = d.y - 0.46;
        float rayCoord = dAz * 0.56 - dY * 0.83;
        float raySlope = dAz * 0.83 + dY * 0.56;
        vec2 fanVec = vec2(dAz - 0.14, dY - 0.08);
        float fanAngle = length(fanVec) > 0.001 ? atan(fanVec.y, fanVec.x) : -2.5;

        float shaftBroad = pow(max(0.5 + 0.5 * sin(fanAngle * 18.0 + 0.6 + skyNoise(vec2(fanAngle * 4.0, 1.2)) * 1.1), 0.0001), 1.6);
        float shaftFine = pow(max(0.5 + 0.5 * cos(rayCoord * 24.0 + 1.1 + uTime * 0.025), 0.0001), 2.1);
        float shaftDrift = skyFbm(vec2(rayCoord * 9.5 + uTime * 0.012, raySlope * 2.2));
        float raysPattern = (shaftBroad * 0.62 + shaftFine * 0.38) * smoothstep(0.24, 0.78, shaftDrift);

        float rayAzMask = smoothstep(-0.18, 0.34, az) * (1.0 - smoothstep(1.28, 2.05, az));
        float rayYMask = smoothstep(-0.02, 0.14, d.y) * (1.0 - smoothstep(0.55, 0.90, d.y));
        float rayReach = smoothstep(0.18, 0.88, skySunCos);
        float godRayAmt = raysPattern * rayAzMask * rayYMask * (0.45 + 0.55 * rayReach) * 0.50;

        col = mix(col, mix(uApricotGlow, uRayCream, 0.48), clamp(godRayAmt, 0.0, 0.52));

        // Subtle luminous sun-bloom lift near upper-right sun corner (zero harsh clipping)
        vec3 linCol = pow(max(col, vec3(0.0001)), vec3(2.2));
        vec3 creamLin = pow(uRayCream, vec3(2.2));
        linCol += creamLin * (pow(skySunCos, 6.0) * 0.12 + godRayAmt * 0.05);

        gl_FragColor = vec4(linCol, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.name = 'MorningWashSkyDome';
  mesh.renderOrder = RENDER_ORDER.SKY_DOME;
  mesh.frustumCulled = false;

  return {
    mesh,
    dispose: () => {
      skyGeo.dispose();
      skyMat.dispose();
    },
  };
}

/**
 * Single instanced mesh of 3,600 wide, soft, tightly harmonized oil-paint sky brushstrokes
 * (`createOilDabMesh`, `RENDER_ORDER.SKY_STROKES = -9`, `impastoScale: 0.25`) packed densely
 * across the camera-facing sky dome (`az ∈ [-2.15, +2.15], elev ∈ [0.01, 0.64]`) in harmonized
 * `#7AB8D7` / `#99CEE7` / `#C4E5F2` / `#FAF1E2` washes so the sky reads as a luminous Sorolla/Monet wash!
 */
function buildSkyOilDabs() {
  const DAB_COUNT = 3600;
  const rng = makeRng(20260506);

  // aSky0: [azimuthRad, elevY, layerType (0=base wash, 1=left swirl, 2=right sunbeam), seed]
  // aSky1: [acrossMeters, alongMeters, phase, speed]
  const aSky0 = new Float32Array(DAB_COUNT * 4);
  const aSky1 = new Float32Array(DAB_COUNT * 4);

  for (let i = 0; i < DAB_COUNT; i++) {
    let az = 0;
    let elev = 0.2;
    let layer = 0;
    let across = 6.8;
    let along = 26.0;

    if (i < 1750) {
      // 1) Dense broad base painterly wash across camera-facing sky dome (az ∈ [-2.15, +2.15], elev ∈ [0.01, 0.64])
      az = (rng() * 2 - 1) * 2.15;
      elev = 0.01 + Math.pow(rng(), 1.18) * 0.63;
      layer = 0;
      across = 6.2 + rng() * 4.8;
      along = 21.0 + rng() * 19.0;
    } else if (i < 2550) {
      // 2) Sweeping upper-left & center-sky currents wrapping gently around the cumulus cloud mountain
      az = -1.15 + rng() * 1.75;
      elev = 0.02 + Math.pow(rng(), 1.08) * 0.48;
      layer = 1;
      across = 5.4 + rng() * 4.4;
      along = 20.0 + rng() * 20.0;
    } else if (i < 3250) {
      // 3) Upper-right warm sunlit streaks & diagonal creamy god-ray washes
      az = 0.05 + rng() * 1.85;
      elev = 0.02 + rng() * 0.56;
      layer = 2;
      across = 5.8 + rng() * 4.6;
      along = 22.0 + rng() * 22.0;
    } else {
      // 4) Rear & high-zenith continuity strokes so 360° orbit stays softly brushed
      const rearSide = rng() < 0.5 ? -1 : 1;
      az = rearSide * (2.10 + rng() * (Math.PI - 2.10));
      elev = 0.02 + rng() * 0.78;
      if (rng() < 0.38) {
        az = (rng() * 2 - 1) * Math.PI;
        elev = 0.58 + rng() * 0.34;
      }
      layer = 0;
      across = 7.0 + rng() * 5.0;
      along = 22.0 + rng() * 18.0;
    }

    const off = i * 4;
    aSky0[off + 0] = az;
    aSky0[off + 1] = elev;
    aSky0[off + 2] = layer;
    aSky0[off + 3] = rng() * 1000.0;

    aSky1[off + 0] = across;
    aSky1[off + 1] = along;
    aSky1[off + 2] = rng() * Math.PI * 2;
    aSky1[off + 3] = 0.12 + rng() * 0.14;
  }

  const cWashDeep = srgbColor('#7AB8D7');
  const cWashMid = srgbColor('#99CEE7');
  const cWashAqua = srgbColor('#C4E5F2');
  const cWashHorizon = srgbColor('#E6F2F6');
  const cSunWarm = srgbColor('#FAF1E2');

  const mesh = createOilDabMesh(
    DAB_COUNT,
    {
      aSky0: [aSky0, 4],
      aSky1: [aSky1, 4],
    },
    {
      name: 'SkyOilDabs',
      order: RENDER_ORDER.SKY_STROKES,
      depthTest: false,
      depthWrite: false,
      transparent: false,
      alphaToCoverage: true,
      impastoScale: 0.25,
      linearGain: 0.98,
      minPx: [6.0, 14.0],
      maxPx: [280, 560],
      cells: [0, 8],
      uniforms: {
        uSkySunDir: { value: SKY_SUN_RAY_DIR.clone() },
        uWashDeep: { value: cWashDeep },
        uWashMid: { value: cWashMid },
        uWashAqua: { value: cWashAqua },
        uWashHorizon: { value: cWashHorizon },
        uSunWarm: { value: cSunWarm },
      },
      head: /* glsl */ `
        in vec4 aSky0;
        in vec4 aSky1;
        uniform vec3 uSkySunDir;
        uniform vec3 uWashDeep;
        uniform vec3 uWashMid;
        uniform vec3 uWashAqua;
        uniform vec3 uWashHorizon;
        uniform vec3 uSunWarm;

        float sky_wrapPi(float a) {
          return mod(a + 3.14159265, 6.28318531) - 3.14159265;
        }

        // Open swirling streamfunction framing upper-left cumulus cloud mountain & upper-right sunbeams
        float sky_psi(vec2 p) {
          float psi = 0.30 * sin(p.x) - 0.62 * p.y;
          psi += 0.028 * sin(2.2 * p.x - 2.0 * p.y);
          vec2 rCloud = vec2(sky_wrapPi(p.x + 0.22) * 0.85, (p.y - 0.22) * 1.18);
          psi += 0.135 * exp(-dot(rCloud, rCloud) / 0.11);
          vec2 rSun = vec2(sky_wrapPi(p.x - 0.95) * 0.65, (p.y - 0.38) * 1.15);
          psi -= 0.085 * exp(-dot(rSun, rSun) / 0.16);
          return psi;
        }

        vec2 sky_flow2(vec2 p) {
          float eps = 0.004;
          float dpx = sky_psi(p + vec2(eps, 0.0)) - sky_psi(p - vec2(eps, 0.0));
          float dpy = sky_psi(p + vec2(0.0, eps)) - sky_psi(p - vec2(0.0, eps));
          vec2 v = vec2(-dpy, dpx);
          float l = length(v);
          return l > 1e-5 ? v / l : vec2(0.84, 0.54);
        }
      `,
      body: /* glsl */ `
        void makeDab(inout Dab d) {
          float az = aSky0.x;
          float elev = aSky0.y;
          float layer = aSky0.z;
          float seed = aSky0.w;
          vec4 r = hash4(seed * 1.17 + 3.7);

          float sway = sin(uTime * aSky1.w + aSky1.z) * 0.015;
          vec2 skyP = vec2(az, elev);
          vec2 fl = sky_flow2(skyP);
          skyP += fl * sway;

          float cosE = cos(clamp(skyP.y * 1.35, -0.35, 1.48));
          float sinE = sin(clamp(skyP.y * 1.35, -0.35, 1.48));
          vec3 skyDir = normalize(vec3(sin(skyP.x) * cosE, sinE, -cos(skyP.x) * cosE));
          vec3 rightT = normalize(vec3(cos(skyP.x), 0.0, sin(skyP.x)));
          vec3 upT = normalize(cross(rightT, -skyDir));

          vec2 rayFlow = normalize(vec2(0.82, 0.57));
          vec2 finalFlow = layer > 1.5 ? normalize(mix(fl, rayFlow, 0.70)) : fl;
          vec3 strokeDir = normalize(rightT * finalFlow.x + upT * finalFlow.y);

          // Tightly harmonized sky pigment wash matching SkyDome gradient (ZERO stark white confetti bars!)
          float h = clamp(skyDir.y, 0.0, 1.0);
          float skySunCos = max(dot(skyDir, normalize(uSkySunDir)), 0.0001);
          float sunZone = pow(skySunCos, 1.85);

          vec3 baseSky = mix(uWashHorizon, uWashAqua, smoothstep(0.0, 0.16, h));
          baseSky = mix(baseSky, uWashMid, smoothstep(0.10, 0.34, h));
          baseSky = mix(baseSky, uWashDeep, smoothstep(0.30, 0.68, h));
          baseSky = mix(baseSky, uSunWarm, sunZone * 0.48);

          vec3 accent;
          vec3 streak;
          if (layer < 0.5) {
            accent = mix(uWashMid, uWashAqua, r.x * 0.65);
            streak = mix(uWashAqua, uSunWarm, sunZone * 0.50);
          } else if (layer < 1.5) {
            // Soft powder-cerulean & aqua wisps weaving through the upper-left sky
            accent = mix(uWashMid, uWashAqua, 0.40 + 0.50 * r.x);
            streak = mix(uWashAqua, uSunWarm, 0.20 + sunZone * 0.35);
          } else {
            // Warm upper-right sunlit wash harmonized gently into the cerulean-aqua sky
            accent = mix(uWashAqua, uSunWarm, 0.32 + 0.52 * sunZone);
            streak = mix(uWashAqua, uSunWarm, 0.45 + 0.50 * sunZone);
          }

          // Subtle tonal blend (22%..38% shift) + low jitter (0.14) -> seamless Sorolla/Monet sky wash
          vec3 c1 = jitterPigment(mix(baseSky, accent, 0.24 + 0.14 * r.y), r.yzw, 0.14);
          vec3 c2 = jitterPigment(mix(baseSky, streak, 0.28 + 0.16 * r.z), r.wxy, 0.14);

          // Broad soft rounded & curved brush marks (avoiding thin sharp sticks)
          float cellPick = r.z;
          float chosenCell = cellPick < 0.36 ? 4.0 : (cellPick < 0.64 ? 5.0 : (cellPick < 0.82 ? 3.0 : 7.0));

          d.pos = skyDir * 232.0;
          d.dir = strokeDir;
          d.size = vec2(aSky1.x, aSky1.y) * (0.90 + 0.28 * r.x);
          d.c1 = c1;
          d.c2 = c2;
          d.seed = seed;
          d.alive = skyDir.y > -0.05 ? 1.0 : 0.0;
          d.lift = 0.0;
          d.spin = (r.w - 0.5) * 0.18;
          d.cell = chosenCell;
          d.lie = 0.0;
        }
      `,
    }
  );

  return {
    mesh,
    dispose: () => {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    },
  };
}

/**
 * 6 graceful painted white sky-birds gliding in the upper-left morning sky (1 draw call).
 */
function buildGlidingSkyBirds() {
  const group = new THREE.Group();
  group.name = 'SkyBirds';

  const geo = new THREE.BufferGeometry();
  const verts = new Float32Array([
    // Left wing (inner + swept outer)
    0, 0.01, 0.12, -0.22, 0.075, 0.06, 0, 0.0, -0.13,
    -0.22, 0.075, 0.06, -0.22, 0.065, -0.04, 0, 0.0, -0.13,
    -0.22, 0.075, 0.06, -0.54, 0.025, -0.10, -0.22, 0.065, -0.04,
    // Right wing (inner + swept outer)
    0, 0.01, 0.12, 0, 0.0, -0.13, 0.22, 0.075, 0.06,
    0.22, 0.075, 0.06, 0, 0.0, -0.13, 0.22, 0.065, -0.04,
    0.22, 0.075, 0.06, 0.22, 0.065, -0.04, 0.54, 0.025, -0.10,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));

  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uWingLight: { value: srgbColor('#FFFDF7') },
      uWingShade: { value: srgbColor('#BCD4EC') },
    },
    vertexShader: `
      attribute float aPhase;
      uniform float uTime;
      varying float vSpan;
      void main() {
        vec3 p = position;
        float span = clamp(abs(p.x) / 0.54, 0.0, 1.0);
        vSpan = span;
        p.y += sin(uTime * 3.1 + aPhase) * smoothstep(0.08, 1.0, span) * 0.15;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uWingLight;
      uniform vec3 uWingShade;
      varying float vSpan;
      void main() {
        vec3 col = mix(uWingShade, uWingLight, smoothstep(0.10, 0.84, vSpan));
        gl_FragColor = vec4(pow(max(col, vec3(0.0001)), vec3(2.2)) * 1.15, 1.0);
      }
    `,
  });

  const birdSpecs = [
    { cx: -13.6, cy: 9.8, cz: -16.8, rx: 1.9, rz: 1.2, speed: 0.20, ph: 0.0, sc: 0.56 },
    { cx: -15.4, cy: 8.6, cz: -16.4, rx: 2.1, rz: 1.3, speed: 0.18, ph: 1.1, sc: 0.54 },
    { cx: -12.2, cy: 7.9, cz: -16.6, rx: 1.8, rz: 1.1, speed: 0.22, ph: 2.2, sc: 0.50 },
    { cx: -7.5, cy: 11.4, cz: -20.5, rx: 2.3, rz: 1.5, speed: 0.17, ph: 3.4, sc: 0.44 },
    { cx: -6.1, cy: 11.9, cz: -21.2, rx: 2.2, rz: 1.4, speed: 0.19, ph: 4.5, sc: 0.42 },
    { cx: -6.8, cy: 10.6, cz: -20.8, rx: 2.0, rz: 1.4, speed: 0.21, ph: 5.4, sc: 0.39 },
  ];

  const inst = new THREE.InstancedMesh(geo, mat, birdSpecs.length);
  inst.name = 'GlidingSkyBirds';
  inst.renderOrder = RENDER_ORDER.CLOUD_CASTLE + 1;
  inst.frustumCulled = false;

  const phases = new Float32Array(birdSpecs.map((b) => b.ph));
  inst.geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  group.add(inst);

  const dummy = new THREE.Object3D();

  const update = (elapsed: number) => {
    for (let i = 0; i < birdSpecs.length; i++) {
      const b = birdSpecs[i];
      const t = elapsed * b.speed + b.ph;
      const x = b.cx + Math.cos(t) * b.rx;
      const z = b.cz + Math.sin(t) * b.rz;
      const y = b.cy + Math.sin(t * 1.7) * 0.32;
      const vx = -Math.sin(t) * b.rx;
      const vz = Math.cos(t) * b.rz;
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, Math.atan2(vx, vz), Math.cos(t) * 0.18);
      dummy.scale.setScalar(b.sc);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  };

  update(0);

  return {
    group,
    update,
    dispose: () => {
      geo.dispose();
      mat.dispose();
      inst.dispose();
    },
  };
}
