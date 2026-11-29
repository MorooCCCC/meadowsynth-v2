import * as THREE from 'three';
import {
  BRIDGE_ANGLE,
  BRIDGE_LENGTH,
  BRIDGE_START_DIST,
  GATEWAY_PLACEMENTS,
  RENDER_ORDER,
  TERRACE_CENTER,
  TERRACE_RADIUS,
  type AtelierModuleHandle,
} from './types';
import { OIL_DAB_SHARED } from '../../engine/OilDabSystem';
import { WORLD_ATMO_UNIFORMS } from '../../engine/PainterlyMaterial';

export interface MagicParticlesHandle extends AtelierModuleHandle {
  setPortalBoost: (index: 0 | 1 | 2, boost: number) => void;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Returns true if a world XZ point lies outside the `03_water_closeup` camera corridor
 * (`[-1.45, 2.05, 0.65] -> [-3.35, 1.55, -8.10]`) so Left Portal stays 100% clear.
 */
function isClearOfWaterCloseup(wx: number, wz: number): boolean {
  return wz > 2.6 || wx > 1.75;
}

/**
 * Unified Airy Morning Pollen & Lantern Twinkle Motes (1 Points DC):
 * - 44 warm honey-gold twinkling motes drifting gently around the traveler's live lantern (`aMode = 0`)
 * - 140 ultra-subtle translucent sunlit morning pollen motes drifting across bridge & lower terrace air (`aMode = 1`)
 * - 48 delicate sunlit air-draft sparkles following an open breeze past the lantern (`aMode = 2`)
 * Zero thick ribbons, zero hard bar lines, and 100% clear of `03_water_closeup`.
 */
function buildMorningPollenAndLanternMotes(
  geosToDispose: THREE.BufferGeometry[],
  matsToDispose: THREE.Material[]
): THREE.Points {
  const rng = makeRng(202611);
  const lanternMoteCount = 44;
  const terracePollenCount = 140;
  const breezeMoteCount = 48;
  const totalCount = lanternMoteCount + terracePollenCount + breezeMoteCount;

  const positions = new Float32Array(totalCount * 3);
  const phases = new Float32Array(totalCount);
  const sizes = new Float32Array(totalCount);
  const params = new Float32Array(totalCount);
  const modes = new Float32Array(totalCount);

  // A) Delicate warm honey-amber twinkling motes orbiting softly around the traveler's lantern (offset in position)
  for (let i = 0; i < lanternMoteCount; i++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    const r = 0.14 + Math.pow(rng(), 0.72) * 0.64;
    positions[i * 3 + 0] = Math.sin(phi) * Math.cos(theta) * r;
    positions[i * 3 + 1] = Math.cos(phi) * r * 0.72 + 0.06;
    positions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    phases[i] = rng() * Math.PI * 2;
    sizes[i] = 24.0 + rng() * 20.0;
    params[i] = 0.75 + rng() * 0.85;
    modes[i] = 0.0;
  }

  // B) Ultra-subtle translucent sunlit morning pollen motes over bridge & lower terrace air
  const bDirX = Math.sin(BRIDGE_ANGLE);
  const bDirZ = Math.cos(BRIDGE_ANGLE);
  const bRightX = Math.cos(BRIDGE_ANGLE);
  const bRightZ = -Math.sin(BRIDGE_ANGLE);

  for (let j = 0; j < terracePollenCount; j++) {
    const idx = lanternMoteCount + j;
    let x = 0;
    let z = 0;
    if (j < 78) {
      let attempts = 0;
      do {
        const angle = rng() * Math.PI * 2;
        const radius = 0.9 + Math.sqrt(rng()) * (TERRACE_RADIUS - 0.8);
        x = TERRACE_CENTER.x + Math.cos(angle) * radius;
        z = TERRACE_CENTER.z + Math.sin(angle) * radius;
        attempts++;
      } while (!isClearOfWaterCloseup(x, z) && attempts < 16);
      if (!isClearOfWaterCloseup(x, z)) {
        x = 2.0 + rng() * 3.8;
        z = -1.6 + rng() * 4.4;
      }
    } else {
      const along = BRIDGE_START_DIST + rng() * (BRIDGE_LENGTH * 0.84);
      const lat = (rng() - 0.5) * 3.2;
      x = TERRACE_CENTER.x + bDirX * along + bRightX * lat;
      z = TERRACE_CENTER.z + bDirZ * along + bRightZ * lat;
    }

    positions[idx * 3 + 0] = x;
    positions[idx * 3 + 1] = 0.34 + rng() * 1.95;
    positions[idx * 3 + 2] = z;
    phases[idx] = rng() * Math.PI * 2;
    sizes[idx] = 18.0 + rng() * 14.0;
    params[idx] = 0.45 + rng() * 0.65;
    modes[idx] = 1.0;
  }

  // C) Subtle sunlit breeze sparkles drifting along open air behind water_closeup camera (z >= 1.9 or x > 1.5)
  const breezeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-9.6, 2.75, 2.8),
    new THREE.Vector3(-6.4, 2.05, 5.4),
    new THREE.Vector3(-3.8, 1.58, 7.1),
    new THREE.Vector3(-1.3, 1.42, 4.4),
    new THREE.Vector3(1.8, 1.52, 2.2),
  ]);
  const samplePt = new THREE.Vector3();
  for (let k = 0; k < breezeMoteCount; k++) {
    const idx = lanternMoteCount + terracePollenCount + k;
    const u = (k + rng() * 0.8) / breezeMoteCount;
    breezeCurve.getPointAt(THREE.MathUtils.clamp(u, 0.02, 0.98), samplePt);
    const wx = samplePt.x + (rng() - 0.5) * 0.72;
    const wy = samplePt.y + (rng() - 0.5) * 0.48;
    const wz = samplePt.z + (rng() - 0.5) * 0.64;

    positions[idx * 3 + 0] = isClearOfWaterCloseup(wx, wz) ? wx : 2.1 + rng() * 1.6;
    positions[idx * 3 + 1] = wy;
    positions[idx * 3 + 2] = wz;
    phases[idx] = rng() * Math.PI * 2;
    sizes[idx] = 22.0 + rng() * 18.0;
    params[idx] = 0.55 + rng() * 0.75;
    modes[idx] = 2.0;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aParam', new THREE.BufferAttribute(params, 1));
  geo.setAttribute('aMode', new THREE.BufferAttribute(modes, 1));
  geosToDispose.push(geo);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uLamp: OIL_DAB_SHARED.uLamp,
    },
    vertexShader: `
      attribute float aPhase;
      attribute float aSize;
      attribute float aParam;
      attribute float aMode;

      uniform float uTime;
      uniform vec4 uLamp;

      varying float vTwinkle;
      varying float vRot;
      varying float vMode;

      void main() {
        vMode = aMode;
        vec3 p = position;
        float spd = aParam;

        if (aMode < 0.5) {
          // Delicate golden motes drifting gently around the live traveler lantern
          float t = uTime * (0.52 + spd * 0.35) + aPhase * 2.0;
          vec3 orbit = vec3(
            sin(t * 0.9 + aPhase) * 0.14 + cos(t * 0.5) * 0.08,
            sin(t * 1.15 + aPhase * 1.7) * 0.12 + fract(uTime * 0.07 * spd + aPhase * 0.159) * 0.24 - 0.10,
            cos(t * 0.85 + aPhase * 1.3) * 0.14
          );
          p = uLamp.xyz + position + orbit;
          vRot = aPhase + uTime * 0.9;
          float tw = 0.5 + 0.5 * sin(uTime * (2.6 + spd * 2.2) + aPhase * 6.0);
          vTwinkle = 0.25 + 0.75 * pow(tw, 1.8);

          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((aSize * (0.82 + 0.30 * vTwinkle)) / max(1.0, -mv.z), 2.0, 7.6);
          gl_Position = projectionMatrix * mv;
        } else {
          // Ultra-subtle sunlit morning pollen & gentle breeze sparkles
          float t = uTime * spd + aPhase * 3.0;
          p.x += sin(t * 0.38 + aPhase) * 0.34 + cos(t * 0.21) * 0.14;
          p.z += cos(t * 0.32 + aPhase * 1.4) * 0.34;
          float riseLife = fract(uTime * 0.048 * spd + aPhase * 0.159);
          p.y += sin(riseLife * 3.14159265) * 0.38;

          float lifeFade = sin(riseLife * 3.14159265);
          float shimmer = 0.40 + 0.60 * pow(0.5 + 0.5 * sin(uTime * (1.8 + spd * 1.6) + aPhase * 7.0), 1.6);
          vTwinkle = lifeFade * shimmer;
          vRot = aPhase + uTime * (aMode > 1.5 ? 0.65 : 0.25);

          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float ptBoost = aMode > 1.5 ? 6.0 : 4.0;
          gl_PointSize = clamp((aSize + shimmer * ptBoost) / max(1.0, -mv.z), 1.6, 5.4);
          gl_Position = projectionMatrix * mv;
        }
      }
    `,
    fragmentShader: `
      varying float vTwinkle;
      varying float vRot;
      varying float vMode;

      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float r = length(p);
        if (r > 0.5) discard;

        if (vMode < 0.5) {
          float c = cos(vRot);
          float s = sin(vRot);
          vec2 rp = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
          float spikeH = exp(-abs(rp.y) * 22.0) * exp(-abs(rp.x) * 6.5);
          float spikeV = exp(-abs(rp.x) * 22.0) * exp(-abs(rp.y) * 6.5);
          float core = exp(-dot(p, p) * 32.0);
          float halo = exp(-dot(p, p) * 11.0) * 0.22;
          float edgeClip = 1.0 - smoothstep(0.34, 0.5, r);

          float star = clamp(core + (spikeH + spikeV) * 0.72 + halo, 0.0, 1.2) * edgeClip;
          vec3 col = mix(vec3(2.15, 1.42, 0.38), vec3(2.75, 2.15, 0.92), clamp(core, 0.0, 1.0));
          gl_FragColor = vec4(col, star * vTwinkle * 0.52);
        } else {
          float core = exp(-r * r * 30.0);
          float halo = exp(-r * r * 11.0) * 0.36;
          float edge = 1.0 - smoothstep(0.32, 0.5, r);
          float alphaMult = vMode > 1.5 ? 0.36 : 0.28;
          vec3 col = mix(vec3(1.75, 1.42, 0.72), vec3(2.35, 2.05, 1.18), core);
          gl_FragColor = vec4(col, (core + halo) * edge * vTwinkle * alphaMult);
        }
      }
    `,
  });
  matsToDispose.push(mat);

  const points = new THREE.Points(geo, mat);
  points.name = 'MorningPollenAndLanternMotes';
  points.renderOrder = RENDER_ORDER.MOTES;
  points.frustumCulled = false;
  return points;
}

/**
 * Unified Portal Spill Particle Streams (1 Points DC) synced dynamically from GATEWAY_PLACEMENTS:
 * - index 0 (Left Waterfall): delicate emerald-aqua sill mist, auto-cleared inside `03_water_closeup`
 * - index 1 (Center Wheat): soft sunlit golden pollen wisps
 * - index 2 (Right Pergola): gentle pulsing honey-amber fireflies
 */
function buildUnifiedPortalSpills(
  geosToDispose: THREE.BufferGeometry[],
  matsToDispose: THREE.Material[]
): {
  points: THREE.Points;
  uPortalBoost: { value: THREE.Vector3 };
  uPortalPos: { value: THREE.Vector3[] };
  uPortalTrig: { value: THREE.Vector3[] };
  baseBoosts: [number, number, number];
} {
  const rng = makeRng(77431);
  const themeConfigs = [
    { color: '#7BE0D1', count: 24, baseBoost: 0.16 },
    { color: '#FFE496', count: 32, baseBoost: 0.24 },
    { color: '#FFB862', count: 36, baseBoost: 0.30 },
  ] as const;

  const totalCount = themeConfigs.reduce((acc, t) => acc + t.count, 0);
  const pos = new Float32Array(totalCount * 3);
  const phase = new Float32Array(totalCount);
  const variant = new Float32Array(totalCount);
  const portalIdx = new Float32Array(totalCount);

  let cursor = 0;
  for (const cfg of GATEWAY_PLACEMENTS) {
    const theme = themeConfigs[cfg.index];
    for (let i = 0; i < theme.count; i++) {
      const idx = cursor++;
      if (cfg.index === 0) {
        // Keep Left Portal center sightline unobstructed: hug outer jambs or low sill mist
        const onEdge = i % 2 === 0;
        const side = i % 4 === 0 ? -1 : 1;
        pos[idx * 3 + 0] = onEdge
          ? side * cfg.innerHalfW * (0.76 + rng() * 0.16)
          : (rng() - 0.5) * cfg.innerHalfW * 1.4;
        pos[idx * 3 + 1] = onEdge ? 0.25 + rng() * (cfg.jambH * 0.72) : 0.14 + rng() * 0.28;
        pos[idx * 3 + 2] = 0.25 + rng() * 1.35;
      } else {
        pos[idx * 3 + 0] = (rng() - 0.5) * cfg.innerHalfW * 1.68;
        pos[idx * 3 + 1] = 0.28 + rng() * (cfg.jambH + cfg.archRadius * 0.58);
        pos[idx * 3 + 2] = -0.25 + rng() * 2.4;
      }
      phase[idx] = rng() * 12.0;
      variant[idx] = rng();
      portalIdx[idx] = cfg.index;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aPh', new THREE.BufferAttribute(phase, 1));
  geo.setAttribute('aVar', new THREE.BufferAttribute(variant, 1));
  geo.setAttribute('aPortalIdx', new THREE.BufferAttribute(portalIdx, 1));
  geosToDispose.push(geo);

  const baseBoosts: [number, number, number] = [
    themeConfigs[0].baseBoost,
    themeConfigs[1].baseBoost,
    themeConfigs[2].baseBoost,
  ];
  const uPortalBoost = { value: new THREE.Vector3(...baseBoosts) };
  const uPortalPos = {
    value: GATEWAY_PLACEMENTS.map((c) => new THREE.Vector3(c.pos[0], c.pos[1], c.pos[2])),
  };
  const uPortalTrig = {
    value: GATEWAY_PLACEMENTS.map((c) => new THREE.Vector3(Math.cos(c.rotY), Math.sin(c.rotY), c.scale)),
  };
  const portalColors = themeConfigs.map((t) => new THREE.Color(t.color));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uPortalBoost,
      uPortalPos,
      uPortalTrig,
      uPortalColors: { value: portalColors },
    },
    vertexShader: `
      attribute float aPh;
      attribute float aVar;
      attribute float aPortalIdx;

      uniform float uTime;
      uniform vec3 uPortalBoost;
      uniform vec3 uPortalPos[3];
      uniform vec3 uPortalTrig[3];
      uniform vec3 uPortalColors[3];

      varying float vAlpha;
      varying float vPh;
      varying float vVar;
      varying float vKind;
      varying vec3 vColor;

      void main() {
        vPh = aPh;
        vVar = aVar;
        vKind = aPortalIdx;

        float boost = uPortalBoost.x;
        vec3 basePos = uPortalPos[0];
        vec3 trig = uPortalTrig[0];
        vColor = uPortalColors[0];
        if (aPortalIdx > 0.5 && aPortalIdx < 1.5) {
          boost = uPortalBoost.y;
          basePos = uPortalPos[1];
          trig = uPortalTrig[1];
          vColor = uPortalColors[1];
        } else if (aPortalIdx >= 1.5) {
          boost = uPortalBoost.z;
          basePos = uPortalPos[2];
          trig = uPortalTrig[2];
          vColor = uPortalColors[2];
        }

        vec3 p = position;
        float speed = aPortalIdx > 1.5 ? 0.16 : (aPortalIdx > 0.5 ? 0.22 : 0.18);
        float life = fract(uTime * speed + aPh);

        if (aPortalIdx < 0.5) {
          p.z = mix(0.20, 1.65, life);
          p.x += sin(uTime * 1.15 + aPh * 5.2) * 0.14;
          p.y += sin(life * 3.14159265) * 0.22;
        } else if (aPortalIdx < 1.5) {
          p.z = mix(-0.15, 2.45, life);
          p.x += sin(uTime * 1.35 + aPh * 6.0) * (0.24 + boost * 0.08);
          p.y += sin(life * 3.14159265) * 0.32 + sin(uTime * 1.9 + aPh * 3.4) * 0.10;
        } else {
          p.z = mix(-0.35, 2.25, 0.35 + 0.65 * sin(life * 3.14159265));
          p.x += sin(uTime * 1.05 + aPh * 4.5) * (0.26 + boost * 0.08);
          p.y += sin(uTime * 1.65 + aPh * 3.7) * 0.22 + cos(uTime * 0.8 + aPh) * 0.10;
        }

        // Apply exact gateway scale, Y-rotation, and world translation
        p *= trig.z;
        float rx = p.x * trig.x + p.z * trig.y;
        float rz = -p.x * trig.y + p.z * trig.x;
        vec3 worldLocal = vec3(rx, p.y, rz) + basePos;

        // Keep 03_water_closeup 100% clear when camera approaches Left Portal
        float waterCamClear = aPortalIdx < 0.5
          ? smoothstep(6.8, 9.6, length(cameraPosition - basePos))
          : 1.0;

        float lifeFade = aPortalIdx > 1.5
          ? (0.55 + 0.45 * sin(uTime * (2.4 + aVar * 2.2) + aPh * 8.0))
          : sin(life * 3.14159265);
        vAlpha = lifeFade * boost * waterCamClear;

        vec4 mv = modelViewMatrix * vec4(worldLocal, 1.0);
        float baseSz = aPortalIdx < 0.5 ? 24.0 : (aPortalIdx < 1.5 ? 28.0 : 32.0);
        gl_PointSize = clamp((baseSz + boost * 10.0) / max(1.0, -mv.z), 2.0, 8.2);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uTime;

      varying float vAlpha;
      varying float vPh;
      varying float vVar;
      varying float vKind;
      varying vec3 vColor;

      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5 || vAlpha < 0.004) discard;

        float mask = 0.0;
        vec3 col = vColor * 1.25;

        if (vKind > 1.5) {
          float pulse = 0.58 + 0.42 * pow(0.5 + 0.5 * sin(uTime * 4.2 + vPh * 9.0), 1.8);
          float halo = exp(-d * d * 16.0) * 0.52;
          float core = exp(-d * d * 48.0);
          mask = (halo + core) * pulse * (1.0 - smoothstep(0.34, 0.5, d));
          col = mix(vColor * 1.35, vec3(2.45, 2.05, 1.05), core * 0.78);
        } else {
          float core = exp(-d * d * 28.0);
          float halo = exp(-d * d * 12.0) * 0.42;
          mask = (core + halo) * (1.0 - smoothstep(0.34, 0.5, d));
        }

        gl_FragColor = vec4(col, mask * vAlpha * 0.48);
      }
    `,
  });
  matsToDispose.push(mat);

  const points = new THREE.Points(geo, mat);
  points.name = 'UnifiedPortalSpills';
  points.renderOrder = RENDER_ORDER.MOTES;
  points.frustumCulled = false;

  return { points, uPortalBoost, uPortalPos, uPortalTrig, baseBoosts };
}

export function createMagicParticles(): MagicParticlesHandle {
  const group = new THREE.Group();
  group.name = 'AtelierMagicParticles';

  const geosToDispose: THREE.BufferGeometry[] = [];
  const matsToDispose: THREE.Material[] = [];

  // 1) Delicate Airy Morning Pollen & Lantern Twinkle Motes (1 Points DC, zero strips/bars)
  const pollenMotes = buildMorningPollenAndLanternMotes(geosToDispose, matsToDispose);
  group.add(pollenMotes);

  // 2) Unified 3 Themed Portal Spill Streams synced from GATEWAY_PLACEMENTS (1 Points DC)
  const portalSpills = buildUnifiedPortalSpills(geosToDispose, matsToDispose);
  group.add(portalSpills.points);

  const boostTargets: [number, number, number] = [0, 0, 0];
  const boostCurrents: [number, number, number] = [0, 0, 0];

  return {
    group,
    setPortalBoost: (index: 0 | 1 | 2, boost: number) => {
      boostTargets[index] = THREE.MathUtils.clamp(boost, 0, 2);
    },
    update: (dt: number, _elapsed: number) => {
      const lerpAlpha = 1 - Math.exp(-Math.max(0, dt) * 5.5);
      for (let i = 0; i < 3; i++) {
        boostCurrents[i] = THREE.MathUtils.lerp(boostCurrents[i], boostTargets[i], lerpAlpha);
      }
      portalSpills.uPortalBoost.value.set(
        portalSpills.baseBoosts[0] + boostCurrents[0] * 0.58,
        portalSpills.baseBoosts[1] + boostCurrents[1] * 0.58,
        portalSpills.baseBoosts[2] + boostCurrents[2] * 0.58
      );
      // Keep portal spill anchors synced dynamically with GATEWAY_PLACEMENTS
      for (let i = 0; i < GATEWAY_PLACEMENTS.length; i++) {
        const cfg = GATEWAY_PLACEMENTS[i];
        portalSpills.uPortalPos.value[i].set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
        portalSpills.uPortalTrig.value[i].set(
          Math.cos(cfg.rotY),
          Math.sin(cfg.rotY),
          cfg.scale
        );
      }
    },
    dispose: () => {
      for (const g of geosToDispose) g.dispose();
      for (const m of matsToDispose) m.dispose();
      group.clear();
    },
  };
}
