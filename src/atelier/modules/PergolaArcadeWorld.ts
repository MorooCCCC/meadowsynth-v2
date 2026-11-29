import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  RENDER_ORDER,
  makeStencilShaderMat,
  mergeSculptedParts,
  type PocketWorldHandle,
} from './types';
import { createPainterlyMaterial, WORLD_ATMO_UNIFORMS } from '../../engine/PainterlyMaterial';
import { createOilDabMesh } from '../../engine/OilDabSystem';
import type { PainterlyTextureBank } from '../../engine/TextureBakery';

interface LanternSpec {
  pivot: [number, number, number];
  rodDrop: number;
  scale: number;
  mistFactor: number;
  phase: number;
}

/**
 * Right Hero Gateway Pocket World (`stencilRef = 3`):
 * Rustic stacked dry-stone garden wall, rough-hewn oak pergola, 5 jewel-like swinging
 * wrought-iron amber lanterns, dappled sunlit-to-misty flagstone alley, and a deep 5-bay
 * misty sapphire-blue receding stone colonnade.
 */
export function createPergolaArcadeWorld(
  stencilRef: 1 | 2 | 3,
  bank: PainterlyTextureBank
): PocketWorldHandle {
  const group = new THREE.Group();
  group.name = 'PergolaArcadeWorld';

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const instMeshes: THREE.InstancedMesh[] = [];
  const localTime = { value: 0 };

  // ---------------------------------------------------------------------------
  // 1) Misty Sapphire-Blue Arcade Vanishing Backdrop (POCKET_BG, z = -12.6)
  // ---------------------------------------------------------------------------
  const bgGeo = new THREE.PlaneGeometry(18, 14);
  bgGeo.translate(0, 4.4, -12.6);
  geos.push(bgGeo);

  const bgMat = makeStencilShaderMat(stencilRef, {
    depthWrite: true,
    uniforms: {
      uTime: localTime,
      uBoost: { value: 0 },
    },
    vertexShader: `
      varying vec2 vWorldXY;
      void main() {
        vWorldXY = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uBoost;
      varying vec2 vWorldXY;

      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        // Dreamy sunlit misty turquoise-cerulean arcade horizon (#4E96CE -> #82C8EC -> #B6E4F8)
        vec3 colTop = vec3(0.306, 0.588, 0.808);   // #4E96CE upper sunlit cerulean
        vec3 colMid = vec3(0.510, 0.784, 0.925);   // #82C8EC misty turquoise-cerulean
        vec3 colMist = vec3(0.714, 0.894, 0.973);  // #B6E4F8 radiant vanishing mist glow

        float yGrad = clamp((vWorldXY.y - 0.35) / 4.2, 0.0, 1.0);
        vec3 col = mix(colMid, colTop, smoothstep(0.30, 0.96, yGrad));

        // Subtle cool cerulean edge framing so center vanishing mist breathes
        float edgeVignette = smoothstep(1.15, 3.6, abs(vWorldXY.x)) * 0.35;
        col = mix(col, colTop * 0.88, edgeVignette);

        // Soft painterly horizontal mist bands drifting gently inside the arcade
        vec2 mistUv = vWorldXY * vec2(0.40, 0.85) + vec2(uTime * 0.032, -uTime * 0.012);
        float mistBrush = noise2(mistUv * 1.35) * 0.62 + noise2(mistUv * 2.9) * 0.38;
        col = mix(col, colMist, smoothstep(0.42, 0.86, mistBrush) * 0.26 * (1.0 - yGrad * 0.5));

        // Concentrated luminous turquoise-mist glow down the colonnade center
        vec2 dCore = vec2(vWorldXY.x * 0.82, (vWorldXY.y - 1.42) * 0.60);
        float centerGlow = exp(-dot(dCore, dCore) * 1.28);
        col = mix(col, colMist, centerGlow * (0.86 + uBoost * 0.10));

        // Subtle warm threshold bounce near tunnel floor
        float warmBounce = exp(-pow(vWorldXY.x * 0.95, 2.0)) * (1.0 - smoothstep(0.0, 1.5, vWorldXY.y));
        col += vec3(0.11, 0.07, 0.03) * warmBounce * (0.14 + uBoost * 0.42);

        float hdrGain = 1.0 + centerGlow * 0.04 + uBoost * 0.05;
        gl_FragColor = vec4(pow(max(col, vec3(0.0)), vec3(2.2)) * hdrGain, 1.0);
      }
    `,
  });
  mats.push(bgMat);

  const bgMesh = new THREE.Mesh(bgGeo, bgMat);
  bgMesh.renderOrder = RENDER_ORDER.POCKET_BG;
  group.add(bgMesh);

  // ---------------------------------------------------------------------------
  // 2) Flush Mossy Cobblestone & Dappled Flagstone Alley (POCKET_OPAQUE)
  // ---------------------------------------------------------------------------
  const floorGeo = new THREE.PlaneGeometry(9.0, 12.6);
  floorGeo.rotateX(-Math.PI * 0.5);
  floorGeo.translate(0, 0.032, -6.45);
  geos.push(floorGeo);

  const floorMat = makeStencilShaderMat(stencilRef, {
    uniforms: {
      uTime: localTime,
      uBoost: { value: 0 },
      uFlagstoneMap: { value: bank.flagstoneAlbedo },
      uFlagstoneNormal: { value: bank.flagstoneNormal },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uBoost;
      uniform sampler2D uFlagstoneMap;
      uniform sampler2D uFlagstoneNormal;
      varying vec3 vLocalPos;

      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise2(vec2 p) {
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
        return noise2(p) * 0.55 + noise2(p * 2.13 + 4.7) * 0.30 + noise2(p * 4.41 + 9.2) * 0.15;
      }

      void main() {
        vec2 xz = vLocalPos.xz;
        vec2 tileUv = xz * 0.52;

        // Hardware-decoded linear albedo -> perceptual sRGB texture variation
        vec3 texLin = texture2D(uFlagstoneMap, tileUv).rgb;
        vec3 texSrgb = pow(max(texLin, vec3(0.0001)), vec3(1.0 / 2.2));
        vec3 nMap = texture2D(uFlagstoneNormal, tileUv).xyz * 2.0 - 1.0;

        // Flush hand-laid garden cobblestones & staggered flagstones with mossy crevices
        float rowCoord = xz.y * 1.85 + (noise2(xz * 2.2) - 0.5) * 0.16;
        float rowIdx = floor(rowCoord);
        float rowFrac = fract(rowCoord);
        float colCoord = xz.x * 1.55 + mod(rowIdx, 2.0) * 0.48 + hash21(vec2(rowIdx, 3.1)) * 0.42;
        float colIdx = floor(colCoord);
        float colFrac = fract(colCoord);
        float stoneTint = (hash21(vec2(colIdx, rowIdx)) - 0.5) * 0.16;

        float edgeDist = min(min(rowFrac, 1.0 - rowFrac), min(colFrac, 1.0 - colFrac));
        float mortarMask = 1.0 - smoothstep(0.03, 0.085, edgeDist);
        float seamMoss = mortarMask * smoothstep(0.38, 0.72, fbm(xz * 2.8 + 3.1));
        float wallBaseMoss = smoothstep(-0.42, -0.72, xz.x) * smoothstep(-4.8, -0.5, xz.y) * smoothstep(0.30, 0.72, fbm(xz * 3.4));

        // Sunlit warm golden-ochre cobbles vs cool cobalt leafy pergola shadows
        vec3 warmOchre = vec3(0.84, 0.64, 0.36) + vec3(stoneTint * 0.75, stoneTint * 0.52, stoneTint * 0.25);
        vec3 shadowSlate = vec3(0.24, 0.34, 0.50) + vec3(stoneTint * 0.30);
        vec3 mortarCol = vec3(0.19, 0.25, 0.34);
        vec3 mossCol = vec3(0.24, 0.38, 0.16);

        // Leafy canopy shadow dapples + crossbeam shadow bands in foreground (z = -0.3..-4.8)
        vec2 swayUv = xz * vec2(1.55, 1.20) + vec2(sin(uTime * 0.65 + xz.y) * 0.055, cos(uTime * 0.55) * 0.035);
        float leafDapple = smoothstep(0.32, 0.66, fbm(swayUv * 1.9));
        float beamShadow1 = exp(-pow((xz.y + 1.48) * 2.2, 2.0)) * 0.32;
        float beamShadow2 = exp(-pow((xz.y + 3.10) * 2.2, 2.0)) * 0.34;
        float wallShadow = smoothstep(-0.08, -0.68, xz.x) * smoothstep(-4.8, -0.5, xz.y) * 0.50;
        float sunAmount = clamp(0.86 - leafDapple * 0.48 - beamShadow1 - beamShadow2 - wallShadow, 0.10, 1.0);

        float nShade = clamp(dot(normalize(vec3(nMap.x * 0.60, 1.0, nMap.y * 0.60)), normalize(vec3(-0.25, 0.85, 0.45))), 0.62, 1.16);

        vec3 fgStone = mix(shadowSlate, warmOchre, sunAmount) * nShade;
        fgStone = mix(fgStone, texSrgb * mix(vec3(0.68, 0.76, 0.88), vec3(1.04, 0.88, 0.62), sunAmount), 0.46);
        fgStone = mix(fgStone, mortarCol, mortarMask * 0.68);
        fgStone = mix(fgStone, mossCol, clamp(seamMoss * 0.72 + wallBaseMoss * 0.68, 0.0, 0.82));

        // Warm molten-orange lantern light pools cast directly beneath the 5 swinging amber lanterns
        float pool1 = exp(-dot(xz - vec2(-0.52, -1.25), xz - vec2(-0.52, -1.25)) * 1.30);
        float pool2 = exp(-dot(xz - vec2(0.56, -1.25), xz - vec2(0.56, -1.25)) * 1.10);
        float pool3 = exp(-dot(xz - vec2(0.22, -2.85), xz - vec2(0.22, -2.85)) * 1.00);
        float pool4 = exp(-dot(xz - vec2(-0.20, -4.45), xz - vec2(-0.20, -4.45)) * 0.90);
        float pool5 = exp(-dot(xz - vec2(0.04, -6.80), xz - vec2(0.04, -6.80)) * 0.85);
        float lanternPool = clamp(pool1 * 1.10 + pool2 * 0.78 + pool3 * 0.68 + pool4 * 0.55 + pool5 * 0.48, 0.0, 1.45);
        fgStone += vec3(0.62, 0.25, 0.03) * lanternPool * (0.64 + uBoost * 0.44);

        // Smooth warm-to-misty turquoise-cerulean floor fade down the colonnade (z = -3.6..-12.2)
        float depthT = smoothstep(-3.4, -12.0, xz.y);
        vec3 midTunnel = vec3(0.28, 0.54, 0.78);   // Soft cerulean-slate mid colonnade
        vec3 farTunnel = vec3(0.66, 0.86, 0.96);   // Luminous #A8DCF4 -> #B6E4F8 vanishing floor sheen
        vec3 mistFloor = mix(midTunnel, farTunnel, smoothstep(0.24, 1.0, depthT));

        // Damp center-alley specular sheen reflecting the glowing turquoise vanishing arch
        float centerPath = exp(-pow(xz.x * 1.25, 2.0));
        float wetSheen = centerPath * smoothstep(0.18, 0.95, depthT) * 0.24;
        mistFloor = mix(mistFloor, vec3(0.71, 0.89, 0.97), wetSheen);

        vec3 col = mix(fgStone, mistFloor, smoothstep(0.08, 0.96, depthT));
        // Carry warm lantern glow softly into mid-tunnel damp cobblestones
        col += vec3(0.32, 0.13, 0.02) * pool5 * depthT * (0.45 + uBoost * 0.35);
        col += vec3(0.07, 0.04, 0.015) * (1.0 - depthT) * uBoost;

        gl_FragColor = vec4(pow(max(col, vec3(0.0)), vec3(2.2)), 1.0);
      }
    `,
  });
  mats.push(floorMat);

  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  group.add(floorMesh);

  // ---------------------------------------------------------------------------
  // 3) Mossy Cool-Weathered Rustic Dry-Stone Garden Wall (merged into unified ArcadeArchMesh)
  //    Synced cleanly to equal-height Right Gateway (x ~ -0.53..-0.85, y = 0..1.25)
  // ---------------------------------------------------------------------------
  const wallTones = ['#7C7C72', '#6C6F66', '#8B897E', '#5E6866', '#74766B'];
  const wallParts: THREE.BufferGeometry[] = [];
  const leftWallSampleParts: THREE.BufferGeometry[] = [];
  const pushWallStone = (geo: THREE.BufferGeometry, hex: string, includeLeftWallSample = true) => {
    setVertexColorRgb(geo, hex);
    wallParts.push(geo);
    if (includeLeftWallSample) leftWallSampleParts.push(geo);
  };

  // Core wall spine (z = -0.68..-4.42, x = -1.02..-0.62, cool-weathered mossy fieldstone)
  pushWallStone(
    makeProportionalChiselBox(0.40, 1.04, 3.74, 1.05, 0.010).translate(-0.82, 0.52, -2.55),
    '#74766B'
  );
  // Flush grounded corner pier starting neatly behind doorway threshold (z = -0.74)
  pushWallStone(
    makeProportionalChiselBox(0.44, 1.04, 0.36, 1.0, 0.010).translate(-0.81, 0.52, -0.84),
    '#7C7C72'
  );

  // Protruding hand-cut weathered fieldstone & cobble blocks breaking the straight wall face (x ~ -0.53..-0.74)
  for (let i = 0; i < 24; i++) {
    const course = i % 4;
    const colIdx = Math.floor(i / 4);
    const seed = i * 19.37;
    const bw = 0.16 + ((i * 7) % 3) * 0.025;
    const bh = 0.20 + ((i * 5) % 3) * 0.020;
    const bd = 0.35 + ((i * 11) % 4) * 0.07;
    const bx = -0.63 + (course % 2) * 0.024 + Math.sin(seed) * 0.014;
    const by = 0.14 + course * 0.242 + Math.cos(seed * 1.3) * 0.010;
    const bz = -0.84 - colIdx * 0.59 - (course % 2) * 0.24;
    const block = makeProportionalChiselBox(bw, bh, bd, 0.85, 0.011);
    block.rotateY(Math.sin(seed * 2.1) * 0.045);
    block.rotateZ(Math.cos(seed * 1.7) * 0.025);
    block.translate(bx, by, bz);
    const toneHex = course === 0 ? '#5D6A62' : wallTones[(i * 3 + course) % wallTones.length];
    pushWallStone(block, toneHex);
  }

  // Level flush chiseled stone coping slabs crowning the wall (z = -0.66..-4.44, y = 1.095, top = 1.15)
  const copingCount = 6;
  for (let c = 0; c < copingCount; c++) {
    const segLen = 3.78 / copingCount;
    const cz = -0.66 - (c + 0.5) * segLen;
    const cw = 0.48 + (c % 2) * 0.03;
    const slab = makeProportionalChiselBox(cw, 0.11, segLen - 0.018, 0.95, 0.008);
    slab.translate(-0.79, 1.095, cz);
    pushWallStone(slab, wallTones[(c + 1) % wallTones.length]);
  }

  // Flush right-side stone border strip & low post pads tucked cleanly at x = +1.02
  pushWallStone(
    makeProportionalChiselBox(0.22, 0.04, 3.80, 1.0, 0.004).translate(1.06, 0.032, -2.75),
    '#6B7375',
    false
  );
  for (const pz of [-1.25, -2.85, -4.45]) {
    pushWallStone(
      makeProportionalChiselBox(0.22, 0.06, 0.22, 0.90, 0.005).translate(1.02, 0.045, pz),
      '#78786E',
      false
    );
  }

  const mergedWallGeo = mergeSculptedParts(wallParts);
  const leftWallMergedGeo = mergeSculptedParts(leftWallSampleParts);

  // ---------------------------------------------------------------------------
  // 4) Velvety Mossy Wall Cap (baked into unified ArcadeArchMesh, -1 DC)
  // ---------------------------------------------------------------------------
  const mossPadGeo = buildCurvedMossPadGeo(0.56, 0.62);
  const mossParts: THREE.BufferGeometry[] = [];
  const mossMat4 = new THREE.Matrix4();
  const mossEuler = new THREE.Euler();
  const mossQuat = new THREE.Quaternion();
  const mossPos = new THREE.Vector3();
  const mossScale = new THREE.Vector3();

  const pushMossPad = (
    px: number,
    py: number,
    pz: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number
  ) => {
    mossPos.set(px, py, pz);
    mossEuler.set(rx, ry, rz);
    mossQuat.setFromEuler(mossEuler);
    mossScale.set(sx, sy, sz);
    mossMat4.compose(mossPos, mossQuat, mossScale);
    const pad = mossPadGeo.clone();
    pad.applyMatrix4(mossMat4);
    setVertexColorRgb(pad, '#769538');
    mossParts.push(pad);
  };

  for (let m = 0; m < 15; m++) {
    const t = m / 14;
    const mz = -0.74 - t * 3.58;
    const mx = -0.74 + Math.sin(m * 2.1) * 0.035;
    const my = 1.150 + (m % 2) * 0.006;
    pushMossPad(
      mx,
      my,
      mz,
      0.04 * Math.sin(m),
      (m % 4) * 0.38 - 0.5,
      -0.06,
      0.92 + (m % 3) * 0.12,
      1.0,
      0.90 + ((m + 1) % 3) * 0.14
    );
  }
  for (let m = 0; m < 6; m++) {
    const mz = -0.82 - m * 0.72;
    pushMossPad(-0.57, 0.048, mz, 0.10, m * 0.7, -0.22, 0.42, 0.70, 0.52);
  }
  mossPadGeo.dispose();
  const mergedMossGeo = mergeSculptedParts(mossParts, true);

  // ---------------------------------------------------------------------------
  // 5) Equal-Height Synced Timber Pergola (crossbeams y = 2.98, rafters y = 3.08)
  //    Merged into unified ArcadeArchMesh (-1 DC)
  // ---------------------------------------------------------------------------
  const pergolaParts: THREE.BufferGeometry[] = [];
  const pergolaDabSources: Array<{ geo: THREE.BufferGeometry; grain: THREE.Vector3 }> = [];
  const pushPergola = (geo: THREE.BufferGeometry, grain: THREE.Vector3) => {
    setVertexColorRgb(geo, '#9C6842');
    pergolaParts.push(geo);
    pergolaDabSources.push({ geo, grain });
  };
  const pergolaZs = [-1.25, -2.85, -4.45];

  for (const pz of pergolaZs) {
    // Left oak post rising cleanly from the dry-stone wall coping (y = 1.14) up to y = 2.98
    pushPergola(makeOakBeamGeo(0.14, 1.84, 0.14, 'y').translate(-0.88, 2.06, pz), new THREE.Vector3(0, 1, 0));
    // Right oak post anchored flush on low stone post pad (y = 0.04) up to y = 2.98
    pushPergola(makeOakBeamGeo(0.14, 2.94, 0.14, 'y').translate(1.02, 1.51, pz), new THREE.Vector3(0, 1, 0));

    // Overhead crossbeam (y = 2.98, spanning harmoniously beneath arch crown y = 3.44)
    pushPergola(makeOakBeamGeo(2.26, 0.14, 0.14, 'x').translate(0.05, 2.98, pz), new THREE.Vector3(1, 0, 0));

    // Carved chamfered diagonal knee braces at left & right beam corners
    const leftBrace = makeOakBeamGeo(0.08, 0.40, 0.08, 'y');
    leftBrace.rotateZ(-Math.PI * 0.25);
    leftBrace.translate(-0.73, 2.77, pz);
    pushPergola(leftBrace, new THREE.Vector3(1, 1, 0).normalize());

    const rightBrace = makeOakBeamGeo(0.08, 0.40, 0.08, 'y');
    rightBrace.rotateZ(Math.PI * 0.25);
    rightBrace.translate(0.87, 2.77, pz);
    pushPergola(rightBrace, new THREE.Vector3(-1, 1, 0).normalize());
  }

  // 4 longitudinal overhead trellis rafters resting flush atop crossbeams (y = 3.08)
  for (const rx of [-0.78, -0.26, 0.26, 0.78]) {
    pushPergola(makeOakBeamGeo(0.085, 0.09, 3.84, 'z').translate(rx, 3.08, -2.82), new THREE.Vector3(0, 0, 1));
  }

  // Gnarled woody climbing stem twisting up from behind the left wall onto the y = 2.98 front beam
  const climberCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.76, 0.96, -1.58),
    new THREE.Vector3(-0.68, 1.66, -1.68),
    new THREE.Vector3(-0.87, 2.34, -1.42),
    new THREE.Vector3(-0.72, 2.94, -1.26),
    new THREE.Vector3(-0.16, 3.06, -1.20),
  ]);
  const climberGeo = new THREE.TubeGeometry(climberCurve, 20, 0.036, 7, false);
  pushPergola(climberGeo, new THREE.Vector3(0.3, 0.9, 0.3).normalize());

  const mergedPergolaGeo = mergeSculptedParts(pergolaParts);

  // ---------------------------------------------------------------------------
  // 6) Sculpted 5-Bay Misty Turquoise-Cerulean Stone Colonnade (z = -5.2..-11.6)
  //    Tapered fluted columns, bell capitals, molded arches & curved vault ribs
  // ---------------------------------------------------------------------------
  const colonnadeParts: THREE.BufferGeometry[] = [];
  interface ColonnadeDabSource {
    geo: THREE.BufferGeometry;
    mode: 'vertical' | 'archXY' | 'archYZ' | 'zRail';
    centerX: number;
    centerY: number;
    centerZ: number;
  }
  const colonnadeDabSources: ColonnadeDabSource[] = [];
  const pushColonnadePart = (
    geo: THREE.BufferGeometry,
    mode: ColonnadeDabSource['mode'],
    centerX = 0,
    centerY = 2.29,
    centerZ = 0
  ) => {
    colonnadeParts.push(geo);
    colonnadeDabSources.push({ geo, mode, centerX, centerY, centerZ });
  };
  const bayZs = [-5.2, -6.8, -8.4, -10.0, -11.6];

  for (let b = 0; b < bayZs.length; b++) {
    const bz = bayZs[b];
    // Paired classical tapered & fluted stone columns with Attic base & flared bell capital
    for (const side of [-1, 1]) {
      const px = side * 1.04;
      const colStart = colonnadeParts.length;
      pushSculptedColumnParts(colonnadeParts, px, bz);
      for (let gi = colStart; gi < colonnadeParts.length; gi++) {
        colonnadeDabSources.push({ geo: colonnadeParts[gi], mode: 'vertical', centerX: px, centerY: 1.1, centerZ: bz });
      }

      // Side-aisle companion columns & transverse arch ribs on Bays 0..1 for wide-orbit depth
      if (b < 2) {
        const fx = side * 2.04;
        const sideColStart = colonnadeParts.length;
        pushSculptedColumnParts(colonnadeParts, fx, bz);
        for (let gi = sideColStart; gi < colonnadeParts.length; gi++) {
          colonnadeDabSources.push({ geo: colonnadeParts[gi], mode: 'vertical', centerX: fx, centerY: 1.1, centerZ: bz });
        }
        pushColonnadePart(
          buildColonnadeArchGeo(0.38, 0.56, 0.24).translate(side * 1.54, 2.28, bz),
          'archXY',
          side * 1.54,
          2.28,
          bz
        );
      }
    }

    // Double-order semicircular molded stone arch (inner crown y = 3.19, outer crown y = 3.44)
    pushColonnadePart(buildColonnadeArchGeo(0.90, 1.15, 0.26).translate(0, 2.29, bz), 'archXY', 0, 2.29, bz);
    pushColonnadePart(buildColonnadeArchGeo(1.10, 1.20, 0.31).translate(0, 2.29, bz + 0.02), 'archXY', 0, 2.29, bz + 0.02);

    // Tapered sculptural arch keystone
    const keystone = new THREE.CylinderGeometry(0.13, 0.09, 0.32, 4);
    keystone.rotateY(Math.PI * 0.25);
    keystone.scale(1.0, 1.0, 1.2);
    keystone.translate(0, 3.33, bz + 0.02);
    pushColonnadePart(keystone, 'vertical', 0, 3.33, bz + 0.02);

    // Graceful longitudinal arcade arch ribs connecting consecutive bays
    if (b < bayZs.length - 1) {
      const midZ = (bz + bayZs[b + 1]) * 0.5;
      for (const side of [-1, 1]) {
        const sideArch = buildColonnadeArchGeo(0.64, 0.84, 0.24);
        sideArch.rotateY(Math.PI * 0.5);
        sideArch.translate(side * 1.04, 2.29, midZ);
        pushColonnadePart(sideArch, 'archYZ', side * 1.04, 2.29, midZ);

        // Slim rounded string-course cornice rail above longitudinal arches
        const cornice = new THREE.CylinderGeometry(0.085, 0.095, 1.62, 8);
        cornice.rotateX(Math.PI * 0.5);
        cornice.translate(side * 1.04, 3.16, midZ);
        pushColonnadePart(cornice, 'zRail', side * 1.04, 3.16, midZ);
      }
    }
  }

  for (const part of colonnadeParts) {
    setVertexColorRgb(part, '#FFFFFF');
  }
  const mergedColonnadeGeo = mergeSculptedParts(colonnadeParts);

  setFloatAttribute(mergedWallGeo, 'aZone', 0.0);
  setFloatAttribute(mergedPergolaGeo, 'aZone', 1.0);
  setFloatAttribute(mergedColonnadeGeo, 'aZone', 2.0);
  setFloatAttribute(mergedMossGeo, 'aZone', 3.0);

  const arcadeArchGeo = mergeGeometries(
    [mergedWallGeo, mergedPergolaGeo, mergedColonnadeGeo, mergedMossGeo],
    false
  );
  mergedWallGeo.dispose();
  mergedPergolaGeo.dispose();
  mergedColonnadeGeo.dispose();
  mergedMossGeo.dispose();
  if (!arcadeArchGeo) {
    throw new Error('PergolaArcadeWorld failed to merge unified arcade architecture geometry');
  }
  arcadeArchGeo.computeBoundingSphere();
  geos.push(arcadeArchGeo);

  // Unified 1-DC Arcade Architecture Material (Zone 0: dry-stone wall, 1: pergola oak, 2: colonnade, 3: moss pads)
  const arcadeArchMat = makeStencilShaderMat(stencilRef, {
    side: THREE.DoubleSide,
    uniforms: {
      uSunDir: WORLD_ATMO_UNIFORMS.uSunDir,
      uBoost: { value: 0 },
      uAshlarMap: { value: bank.ashlarAlbedo },
      uAshlarNormal: { value: bank.ashlarNormal },
      uOakMap: { value: bank.carvedOakAlbedo },
      uOakNormal: { value: bank.carvedOakNormal },
      uMossMap: { value: bank.mossPatchAlbedo },
    },
    vertexShader: `
      attribute vec3 color;
      attribute float aZone;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vZone;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;
      void main() {
        vUv = uv;
        vColor = color;
        vZone = aZone;
        vLocalPos = position;
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uBoost;
      uniform sampler2D uAshlarMap;
      uniform sampler2D uAshlarNormal;
      uniform sampler2D uOakMap;
      uniform sampler2D uOakNormal;
      uniform sampler2D uMossMap;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vZone;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;

      void main() {
        vec3 baseN = normalize(gl_FrontFacing ? vWorldNorm : -vWorldNorm);
        vec3 sunDir = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 vColSrgb = pow(max(vColor, vec3(0.0001)), vec3(1.0 / 2.2));
        vec3 col = vec3(0.5);

        if (vZone < 0.5) {
          // Zone 0: Cool-weathered mossy dry-stone garden wall
          vec3 texLin = texture2D(uAshlarMap, vUv).rgb;
          vec3 texSrgb = pow(max(texLin, vec3(0.0001)), vec3(1.0 / 2.2));
          vec3 nSample = texture2D(uAshlarNormal, vUv).xyz * 2.0 - 1.0;
          vec3 N = normalize(baseN + vec3(nSample.x * 0.24, nSample.y * 0.24, 0.0));
          float sunDot = dot(N, sunDir);
          float lightBand = smoothstep(-0.36, 0.72, sunDot);
          vec3 stoneTex = mix(vec3(0.88), texSrgb * 1.12, 0.62);
          col = vColSrgb * stoneTex * mix(vec3(0.56, 0.62, 0.76), vec3(1.06, 1.00, 0.90), lightBand);

          float dLanLeft = length(vLocalPos - vec3(-0.50, 1.72, -1.25));
          col += vec3(0.45, 0.20, 0.04) * exp(-dLanLeft * 0.92) * (0.24 + uBoost * 0.25);

          float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5);
          col += vec3(0.95, 0.90, 0.78) * rim * 0.12 * smoothstep(-0.2, 0.8, sunDot);
        } else if (vZone < 1.5) {
          // Zone 1: Weathered honey-walnut carved oak pergola
          vec3 texLin = texture2D(uOakMap, vUv).rgb;
          vec3 texSrgb = pow(max(texLin, vec3(0.0001)), vec3(1.0 / 2.2));
          vec3 nSample = texture2D(uOakNormal, vUv).xyz * 2.0 - 1.0;
          vec3 N = normalize(baseN + vec3(nSample.x * 0.20, nSample.y * 0.20, 0.0));
          float sunDot = dot(N, sunDir);
          float lightBand = smoothstep(-0.40, 0.75, sunDot);
          vec3 liftedOak = clamp(mix(vec3(0.88), pow(max(texSrgb, vec3(0.0001)), vec3(0.46)) * 1.15, 0.56), 0.45, 1.08);
          col = vColSrgb * mix(texSrgb, liftedOak, 0.44) * mix(vec3(0.62, 0.65, 0.78), vec3(1.12, 1.02, 0.86), lightBand);

          float dLan1 = length(vLocalPos - vec3(-0.50, 2.25, -1.25));
          float dLan2 = length(vLocalPos - vec3(0.54, 2.35, -1.25));
          float dLan3 = length(vLocalPos - vec3(0.20, 2.20, -2.85));
          float lanGlow = exp(-min(dLan1, min(dLan2, dLan3)) * 0.85);
          col += vec3(0.50, 0.22, 0.04) * lanGlow * (0.28 + uBoost * 0.24);

          float rim = pow(1.0 - max(dot(N, V), 0.0), 2.4);
          col += vec3(0.98, 0.90, 0.72) * rim * 0.14;
        } else if (vZone < 2.5) {
          // Zone 2: Misty receding 5-bay turquoise-cerulean stone colonnade
          vec3 texLin = texture2D(uAshlarMap, vUv).rgb;
          vec3 texSrgb = pow(max(texLin, vec3(0.0001)), vec3(1.0 / 2.2));
          vec3 nSample = texture2D(uAshlarNormal, vUv).xyz * 2.0 - 1.0;
          vec3 N = normalize(baseN + vec3(nSample.x * 0.16, nSample.y * 0.16, 0.0));
          float sunDot = dot(N, sunDir);
          float lightBand = smoothstep(-0.38, 0.74, sunDot);

          vec3 shadowCol = vec3(0.20, 0.37, 0.58);
          vec3 litCol = vec3(0.84, 0.78, 0.68);
          vec3 stoneCol = mix(shadowCol, litCol, lightBand) * mix(vec3(0.84), texSrgb * 1.05, 0.52);

          float dLantern5 = length(vLocalPos - vec3(0.04, 2.24, -6.80));
          float dLantern4 = length(vLocalPos - vec3(-0.18, 2.04, -4.45));
          float lanternWarm = exp(-dLantern5 * 0.82) * 0.44 + exp(-dLantern4 * 0.82) * 0.34;
          stoneCol += vec3(0.56, 0.24, 0.04) * lanternWarm * (1.0 + uBoost * 0.4);

          float bayT = clamp((-vLocalPos.z - 5.0) / 6.6, 0.0, 1.0);
          vec3 mistNear = vec3(0.392, 0.675, 0.878);
          vec3 mistMid = vec3(0.541, 0.816, 0.941);
          vec3 mistFar = vec3(0.714, 0.894, 0.973);
          vec3 mistCol = mix(mistNear, mistMid, smoothstep(0.0, 0.52, bayT));
          mistCol = mix(mistCol, mistFar, smoothstep(0.48, 1.0, bayT));

          col = mix(stoneCol, mistCol, mix(0.18, 0.78, pow(bayT, 0.84)));

          float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5);
          col += mistFar * rim * 0.16;
          col += vec3(0.05, 0.06, 0.07) * uBoost * (1.0 - bayT * 0.5);
        } else {
          // Zone 3: Velvety mossy dry-stone wall cap & crevice tufts
          vec4 mossSample = texture2D(uMossMap, vUv);
          if (mossSample.a < 0.16) discard;
          vec3 mossSrgb = pow(max(mossSample.rgb, vec3(0.0001)), vec3(1.0 / 2.2));
          float sunDot = dot(baseN, sunDir);
          float lightBand = smoothstep(-0.36, 0.72, sunDot);
          col = vColSrgb * mix(vec3(0.86), mossSrgb * 1.12, 0.64);
          col *= mix(vec3(0.60, 0.68, 0.74), vec3(1.12, 1.08, 0.88), lightBand);
          float rim = pow(1.0 - max(dot(baseN, V), 0.0), 2.4);
          col += vec3(0.86, 0.94, 0.66) * rim * 0.14;
        }

        gl_FragColor = vec4(pow(max(col, vec3(0.0)), vec3(2.2)), 1.0);
      }
    `,
  });
  mats.push(arcadeArchMat);

  const arcadeArchMesh = new THREE.Mesh(arcadeArchGeo, arcadeArchMat);
  arcadeArchMesh.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  arcadeArchMesh.castShadow = false;
  group.add(arcadeArchMesh);

  // ---------------------------------------------------------------------------
  // 7) 5 Jewel-Like Swinging Wrought-Iron Amber Lanterns (2 InstancedMeshes total: body+glass + halos!)
  //    Ordered back-to-front (z = -6.8 .. -1.25) and hung cleanly from y = 2.91 beam soffits
  // ---------------------------------------------------------------------------
  const lanternSpecs: LanternSpec[] = [
    // Distant misty lantern hanging under Colonnade Bay 1 arch crown (z = -6.8)
    { pivot: [0.04, 3.19, -6.80], rodDrop: 0.78, scale: 0.72, mistFactor: 0.42, phase: 2.8 },
    // Mid-far lantern on 3rd pergola crossbeam (y = 2.98 soffit -> 2.91, z = -4.45)
    { pivot: [-0.18, 2.91, -4.45], rodDrop: 0.66, scale: 0.84, mistFactor: 0.15, phase: 4.1 },
    // Mid-near lantern on 2nd pergola crossbeam (z = -2.85)
    { pivot: [0.20, 2.91, -2.85], rodDrop: 0.74, scale: 0.92, mistFactor: 0.05, phase: 1.9 },
    // Foreground right hero lantern on 1st pergola crossbeam (higher diagonal)
    { pivot: [0.54, 2.91, -1.25], rodDrop: 0.64, scale: 1.04, mistFactor: 0.0, phase: 0.8 },
    // Foreground left hero lantern on 1st pergola crossbeam (dropping warmly into view)
    { pivot: [-0.50, 2.91, -1.25], rodDrop: 0.92, scale: 1.12, mistFactor: 0.0, phase: 0.0 },
  ];

  // Merged forged-iron rod/cage + incandescent amber-flame glass (1 InstancedMesh, -1 DC!)
  const lanternBodyGeo = buildLanternMergedGeo();
  const aRodDrop = new Float32Array(lanternSpecs.length);
  const aMist = new Float32Array(lanternSpecs.length);
  lanternSpecs.forEach((spec, i) => {
    aRodDrop[i] = spec.rodDrop / spec.scale;
    aMist[i] = spec.mistFactor;
  });
  lanternBodyGeo.setAttribute('aRodDrop', new THREE.InstancedBufferAttribute(aRodDrop, 1));
  lanternBodyGeo.setAttribute('aMist', new THREE.InstancedBufferAttribute(aMist, 1));
  geos.push(lanternBodyGeo);

  const lanternMat = createPainterlyMaterial({
    color: '#2F2724',
    roughness: 0.46,
    metalness: 0.58,
    shadowLift: 0.40,
    sunRim: 0.36,
    highlightGlow: 0.14,
    fogScale: 0,
    stencilRef,
  });
  const baseLanternCompile = lanternMat.onBeforeCompile;
  lanternMat.customProgramCacheKey = () => 'meadow-painterly-iron-lantern-v4';
  lanternMat.onBeforeCompile = (shader, renderer) => {
    baseLanternCompile(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aIsGlass;
         attribute float aRodDrop;
         attribute float aMist;
         varying float vIsGlass;
         varying float vLanternMist;
         varying vec2 vLanternUv;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vIsGlass = aIsGlass;
         vLanternMist = aMist;
         vLanternUv = uv;
         if (transformed.y < -0.10) {
           transformed.y -= (aRodDrop - 0.50);
         }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vIsGlass;
         varying float vLanternMist;
         varying vec2 vLanternUv;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
         if (vIsGlass > 0.5) {
           diffuseColor.rgb = vec3(0.0);
           totalEmissiveRadiance = vec3(0.0);
         }`
      )
      .replace(
        '#include <dithering_fragment>',
        `if (vIsGlass > 0.5) {
           float f = 1.0 - vLanternMist * 0.24;
           vec3 mistTint = vec3(f, f * 0.98, f * (1.0 + vLanternMist * 0.18));
           float centerBand = exp(-pow((vLanternUv.y - 0.46) * 3.0, 2.0));
           float faceFacing = pow(abs(dot(normalize(vPmWorldNorm), normalize(cameraPosition - vPmWorldPos))), 1.35);
           float flameCore = smoothstep(0.16, 0.90, centerBand * (0.42 + 0.58 * faceFacing));
           gl_FragColor.rgb = mix(vec3(2.2, 0.82, 0.14), vec3(3.3, 2.3, 1.0), flameCore) * mistTint;
         }
         #include <dithering_fragment>`
      );
  };
  mats.push(lanternMat);

  const lanternBodyInst = new THREE.InstancedMesh(lanternBodyGeo, lanternMat, lanternSpecs.length);
  lanternBodyInst.renderOrder = RENDER_ORDER.POCKET_OPAQUE;
  lanternBodyInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  lanternBodyInst.castShadow = false;
  lanternBodyInst.frustumCulled = false;
  instMeshes.push(lanternBodyInst);
  group.add(lanternBodyInst);

  // Soft additive warm golden glow halo (billboarded in view space, POCKET_VFX)
  const haloGeo = new THREE.PlaneGeometry(1.12, 1.12);
  haloGeo.setAttribute('aMist', new THREE.InstancedBufferAttribute(aMist, 1));
  geos.push(haloGeo);

  const haloMat = makeStencilShaderMat(stencilRef, {
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: localTime,
      uBoost: { value: 0 },
    },
    vertexShader: `
      attribute float aMist;
      varying vec2 vUv;
      varying float vMist;
      void main() {
        vUv = uv;
        vMist = aMist;
        vec4 centerLocal = vec4(0.0, 0.0, 0.0, 1.0);
        float instScale = 1.0;
        #ifdef USE_INSTANCING
          centerLocal = instanceMatrix * centerLocal;
          instScale = length(instanceMatrix[0].xyz);
        #endif
        vec4 mvCenter = modelViewMatrix * centerLocal;
        mvCenter.xy += position.xy * instScale;
        mvCenter.z += 0.14 * instScale;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uBoost;
      varying vec2 vUv;
      varying float vMist;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float glow = exp(-d * d * 4.2) * (1.0 - smoothstep(0.65, 1.0, d));
        float pulse = 0.94 + 0.06 * sin(uTime * 3.1 + vMist * 9.0);
        vec3 moltenOrange = vec3(1.00, 0.48, 0.08);
        vec3 warmGold = vec3(0.98, 0.66, 0.22);
        vec3 col = mix(moltenOrange, warmGold, smoothstep(0.0, 0.45, 1.0 - d) * 0.45 + vMist * 0.35);
        float alpha = glow * (0.92 - vMist * 0.34 + uBoost * 0.30) * pulse;
        gl_FragColor = vec4(pow(max(col, vec3(0.0)), vec3(2.2)), alpha);
      }
    `,
  });
  mats.push(haloMat);

  const haloInst = new THREE.InstancedMesh(haloGeo, haloMat, lanternSpecs.length);
  haloInst.renderOrder = RENDER_ORDER.POCKET_VFX;
  haloInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  haloInst.frustumCulled = false;
  instMeshes.push(haloInst);
  group.add(haloInst);

  // Reusable math temporaries for zero-allocation lantern swing updates
  const pivotObj = new THREE.Object3D();
  const offsetMat = new THREE.Matrix4();
  const finalMat = new THREE.Matrix4();

  const updateLanternTransforms = (elapsed: number, boost: number) => {
    const swayBoost = 1.0 + boost * 0.55;
    for (let i = 0; i < lanternSpecs.length; i++) {
      const spec = lanternSpecs[i];
      const freq = 1.55 / Math.sqrt(spec.rodDrop + 0.35);
      const swingZ = Math.sin(elapsed * freq + spec.phase) * 0.044 * swayBoost;
      const swingX = Math.cos(elapsed * freq * 0.72 + spec.phase * 1.3) * 0.016 * swayBoost;

      pivotObj.position.set(...spec.pivot);
      pivotObj.rotation.set(swingX, 0, swingZ);
      pivotObj.scale.setScalar(spec.scale);
      pivotObj.updateMatrix();

      lanternBodyInst.setMatrixAt(i, pivotObj.matrix);

      const localGlassY = -(spec.rodDrop / spec.scale) - 0.232;
      offsetMat.makeTranslation(0, localGlassY, 0);
      finalMat.multiplyMatrices(pivotObj.matrix, offsetMat);
      haloInst.setMatrixAt(i, finalMat);
    }
    lanternBodyInst.instanceMatrix.needsUpdate = true;
    haloInst.instanceMatrix.needsUpdate = true;
  };

  updateLanternTransforms(0, 0);

  // Explicit castShadow = false on all pocket meshes (0 shadow DCs)
  bgMesh.castShadow = false;
  floorMesh.castShadow = false;
  haloInst.castShadow = false;

  // ---------------------------------------------------------------------------
  // 8) RIGHT PORTAL WORLD-PINNED OIL DABS (~1,800 dabs in 1 InstancedMesh) [DC 6]
  //    - Harmonized weathered fieldstone & olive moss strokes on dry-stone wall
  //    - Dappled sunlit ochre / cobalt shadow / amber lantern-pool flagstone strokes
  //    - Grain-aligned honey-walnut timber strokes on pergola posts, beams & rafters
  //    - Airy turquoise-cream brush strokes along receding colonnade arches & mist
  // ---------------------------------------------------------------------------
  const rightOilDabs = buildRightPortalOilDabs(
    stencilRef,
    leftWallMergedGeo,
    pergolaDabSources,
    colonnadeDabSources
  );
  leftWallMergedGeo.dispose();
  for (const g of wallParts) g.dispose();
  for (const g of pergolaParts) g.dispose();
  for (const g of colonnadeParts) g.dispose();
  rightOilDabs.castShadow = false;
  rightOilDabs.receiveShadow = false;
  group.add(rightOilDabs);
  geos.push(rightOilDabs.geometry);
  mats.push(rightOilDabs.material as THREE.Material);
  const oilDabMat = rightOilDabs.material as THREE.ShaderMaterial;

  return {
    group,
    update: (_dt: number, elapsed: number, boost: number) => {
      localTime.value = elapsed;
      bgMat.uniforms.uBoost.value = boost;
      floorMat.uniforms.uBoost.value = boost;
      arcadeArchMat.uniforms.uBoost.value = boost;
      haloMat.uniforms.uBoost.value = boost;
      oilDabMat.uniforms.uBoost.value = boost;
      updateLanternTransforms(elapsed, boost);
    },
    dispose: () => {
      for (const im of instMeshes) {
        im.dispose();
      }
      for (const g of geos) {
        g.dispose();
      }
      for (const m of mats) {
        m.dispose();
      }
      group.clear();
    },
  };
}

function srgbVec3(hex: string): THREE.Vector3 {
  const c = new THREE.Color(hex).convertLinearToSRGB();
  return new THREE.Vector3(c.r, c.g, c.b);
}

interface SampledTriangle {
  ax: number;
  ay: number;
  az: number;
  e1x: number;
  e1y: number;
  e1z: number;
  e2x: number;
  e2y: number;
  e2z: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Area-weighted random triangle surface sampler across heterogeneous BufferGeometries.
 */
function sampleAreaWeightedSurface<T extends { geo: THREE.BufferGeometry }>(
  sources: readonly T[],
  count: number,
  rng: () => number,
  acceptTri: (cx: number, cy: number, cz: number, nx: number, ny: number, nz: number, src: T) => boolean,
  onSample: (
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    src: T
  ) => void
): void {
  const tris: SampledTriangle[] = [];
  const triSrcs: T[] = [];
  const cumAreas: number[] = [];
  let totalArea = 0;

  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fn = new THREE.Vector3();

  for (const src of sources) {
    const posAttr = src.geo.getAttribute('position');
    if (!posAttr) continue;
    const index = src.geo.getIndex();
    const triCount = index ? index.count / 3 : posAttr.count / 3;
    const at = (i: number) => (index ? index.getX(i) : i);

    for (let t = 0; t < triCount; t++) {
      va.fromBufferAttribute(posAttr, at(t * 3));
      vb.fromBufferAttribute(posAttr, at(t * 3 + 1));
      vc.fromBufferAttribute(posAttr, at(t * 3 + 2));
      e1.subVectors(vb, va);
      e2.subVectors(vc, va);
      fn.crossVectors(e1, e2);
      const area = fn.length() * 0.5;
      if (area < 1e-6) continue;
      fn.normalize();

      const cx = (va.x + vb.x + vc.x) / 3;
      const cy = (va.y + vb.y + vc.y) / 3;
      const cz = (va.z + vb.z + vc.z) / 3;
      if (!acceptTri(cx, cy, cz, fn.x, fn.y, fn.z, src)) continue;

      totalArea += area;
      tris.push({
        ax: va.x,
        ay: va.y,
        az: va.z,
        e1x: e1.x,
        e1y: e1.y,
        e1z: e1.z,
        e2x: e2.x,
        e2y: e2.y,
        e2z: e2.z,
        nx: fn.x,
        ny: fn.y,
        nz: fn.z,
      });
      triSrcs.push(src);
      cumAreas.push(totalArea);
    }
  }

  if (tris.length === 0 || totalArea <= 0) return;

  for (let i = 0; i < count; i++) {
    const target = rng() * totalArea;
    let lo = 0;
    let hi = cumAreas.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumAreas[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    const tri = tris[lo];
    let u = rng();
    let v = rng();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const px = tri.ax + tri.e1x * u + tri.e2x * v;
    const py = tri.ay + tri.e1y * u + tri.e2y * v;
    const pz = tri.az + tri.e1z * u + tri.e2z * v;
    onSample(px, py, pz, tri.nx, tri.ny, tri.nz, triSrcs[lo]);
  }
}

/**
 * Builds the single stencil-3 instanced `RightPortalOilDabs` mesh (~1,800 world-pinned oil dabs)
 * painting tactile dry-stone wall & flagstone strokes, timber-grain pergola strokes, and airy
 * turquoise-cream strokes across the misty receding colonnade arches.
 */
function buildRightPortalOilDabs(
  stencilRef: 1 | 2 | 3,
  leftWallGeo: THREE.BufferGeometry,
  pergolaSources: ReadonlyArray<{ geo: THREE.BufferGeometry; grain: THREE.Vector3 }>,
  colonnadeSources: ReadonlyArray<{
    geo: THREE.BufferGeometry;
    mode: 'vertical' | 'archXY' | 'archYZ' | 'zRail';
    centerX: number;
    centerY: number;
    centerZ: number;
  }>
): THREE.Mesh {
  const WALL_COUNT = 480;
  const FLOOR_COUNT = 420;
  const PERGOLA_COUNT = 340;
  const COLONNADE_SURF_COUNT = 440;
  const MIST_STROKE_COUNT = 120;
  const TOTAL = WALL_COUNT + FLOOR_COUNT + PERGOLA_COUNT + COLONNADE_SURF_COUNT + MIST_STROKE_COUNT;

  const aPos = new Float32Array(TOTAL * 3);
  const aNrm = new Float32Array(TOTAL * 3);
  const aDir = new Float32Array(TOTAL * 3);
  const aSize = new Float32Array(TOTAL * 2);
  const aCol1 = new Float32Array(TOTAL * 3);
  const aCol2 = new Float32Array(TOTAL * 3);
  const aMeta = new Float32Array(TOTAL * 4); // [kind: 0 wall | 1 floor | 2 pergola | 3 colonnade | 4 mist, seed, extra, lie]

  let rngState = 553921;
  const rng = () => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  const wallStoneA = srgbVec3('#7A7A70');
  const wallStoneB = srgbVec3('#88867B');
  const wallStoneShade = srgbVec3('#626762');
  const wallMossA = srgbVec3('#658334');
  const wallMossB = srgbVec3('#4E6829');
  const wallMossLight = srgbVec3('#7A993E');

  const timberLight = srgbVec3('#B47E4C');
  const timberMid = srgbVec3('#96633D');
  const timberDark = srgbVec3('#6A4329');

  const mistAqua = srgbVec3('#7BC4EA');
  const mistPale = srgbVec3('#A6DCF5');
  const mistCream = srgbVec3('#CFEBF8');
  const mistWarmCream = srgbVec3('#DCEEF7');

  let idx = 0;
  const tmpTangent = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();
  const tmpCross = new THREE.Vector3();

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
    extra: number,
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
    aMeta[i4 + 2] = extra;
    aMeta[i4 + 3] = lie;
    idx++;
  };

  // 1) Tactile Dry-Stone Garden Wall & Moss Coping Strokes (480 dabs)
  sampleAreaWeightedSurface(
    [{ geo: leftWallGeo }],
    WALL_COUNT,
    rng,
    (cx, cy, _cz, nx, ny, _nz) => ny > -0.35 && !(cx < -0.84 && nx < -0.45) && cy > 0.03,
    (px, py, pz, nx, ny, nz) => {
      tmpNorm.set(nx, ny, nz);
      tmpTangent.set(0, 0, 1);
      if (ny > 0.65) {
        tmpTangent.set(0.28 + (rng() - 0.5) * 0.4, 0, 1).normalize();
      }
      tmpTangent.addScaledVector(tmpNorm, -tmpTangent.dot(tmpNorm));
      if (tmpTangent.lengthSq() < 1e-5) tmpTangent.set(1, 0, 0);
      tmpTangent.normalize();
      tmpCross.crossVectors(tmpNorm, tmpTangent);
      tmpTangent.addScaledVector(tmpCross, (rng() - 0.5) * 0.24).normalize();

      const isCopingTop = py > 1.05 && ny > 0.52;
      const isBaseMoss = py < 0.28 && rng() < 0.55;
      let c1: THREE.Vector3;
      let c2: THREE.Vector3;
      if ((isCopingTop && rng() < 0.68) || isBaseMoss) {
        c1 = rng() < 0.55 ? wallMossA : wallMossB;
        c2 = wallMossLight;
      } else if (ny > 0.45 || nx > 0.45) {
        c1 = rng() < 0.55 ? wallStoneB : wallStoneA;
        c2 = rng() < 0.5 ? wallStoneA : wallStoneB;
      } else {
        c1 = rng() < 0.55 ? wallStoneA : wallStoneShade;
        c2 = wallStoneShade;
      }

      const w = 0.085 + rng() * 0.055;
      const l = 0.16 + rng() * 0.14;
      pushDab(px, py, pz, nx, ny, nz, tmpTangent.x, tmpTangent.y, tmpTangent.z, w, l, c1, c2, 0, 0.012, 1);
    }
  );

  // 2) Dappled Flagstone & Mossy Cobblestone Alley Strokes (420 dabs)
  for (let i = 0; i < FLOOR_COUNT; i++) {
    const zRand = Math.pow(rng(), 0.78);
    const fz = THREE.MathUtils.lerp(-0.22, -10.2, zRand);
    const xMin = fz > -4.6 ? -0.52 : -0.88;
    const xMax = 0.96;
    const fx = THREE.MathUtils.lerp(xMin, xMax, rng());
    const fy = 0.032;

    const ang = (rng() - 0.5) * 0.42;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const w = 0.11 + rng() * 0.075;
    const l = 0.22 + rng() * 0.18;
    const stoneTint = (rng() - 0.5) * 0.09;
    const c1 = new THREE.Vector3(stoneTint, stoneTint * 0.85, 0);
    pushDab(fx, fy, fz, 0, 1, 0, dx, 0, dz, w, l, c1, c1, 1, 0.012, 1);
  }

  // 3) Timber Grain Strokes on Equal-Height Pergola Posts, Crossbeams & Rafters (340 dabs)
  sampleAreaWeightedSurface(
    pergolaSources,
    PERGOLA_COUNT,
    rng,
    (cx, cy, _cz, nx, ny, _nz) => !(cy < 2.2 && ny < -0.55) && !(cx < -0.92 && nx < -0.45),
    (px, py, pz, nx, ny, nz, src) => {
      tmpNorm.set(nx, ny, nz);
      tmpTangent.copy(src.grain);
      tmpTangent.addScaledVector(tmpNorm, -tmpTangent.dot(tmpNorm));
      if (tmpTangent.lengthSq() < 1e-5) tmpTangent.set(0, 0, 1);
      tmpTangent.normalize();
      tmpCross.crossVectors(tmpNorm, tmpTangent);
      tmpTangent.addScaledVector(tmpCross, (rng() - 0.5) * 0.18).normalize();

      const c1 = ny > 0.35 ? timberLight : nx < -0.35 ? timberDark : timberMid;
      const c2 = ny > 0.1 ? timberLight : timberDark;
      const w = 0.052 + rng() * 0.032;
      const l = 0.16 + rng() * 0.14;
      pushDab(px, py, pz, nx, ny, nz, tmpTangent.x, tmpTangent.y, tmpTangent.z, w, l, c1, c2, 2, 0.011, 1);
    }
  );

  // 4) Receding Stone Colonnade Arch & Column Strokes (440 dabs)
  sampleAreaWeightedSurface(
    colonnadeSources,
    COLONNADE_SURF_COUNT,
    rng,
    (cx, cy, _cz, _nx, ny, nz) => Math.abs(cx) <= 2.25 && cy > 0.05 && ny > -0.6 && nz > -0.65,
    (px, py, pz, nx, ny, nz, src) => {
      tmpNorm.set(nx, ny, nz);
      if (src.mode === 'vertical') {
        tmpTangent.set(0, 1, 0);
      } else if (src.mode === 'archXY') {
        tmpTangent.set(-(py - src.centerY), px - src.centerX, 0);
      } else if (src.mode === 'archYZ') {
        tmpTangent.set(0, pz - src.centerZ, -(py - src.centerY));
      } else {
        tmpTangent.set(0, 0, 1);
      }
      tmpTangent.addScaledVector(tmpNorm, -tmpTangent.dot(tmpNorm));
      if (tmpTangent.lengthSq() < 1e-5) tmpTangent.set(0, 1, 0);
      tmpTangent.normalize();

      const w = 0.085 + rng() * 0.055;
      const l = 0.19 + rng() * 0.16;
      pushDab(px, py, pz, nx, ny, nz, tmpTangent.x, tmpTangent.y, tmpTangent.z, w, l, mistPale, mistCream, 3, 0.012, 1);
    }
  );

  // 5) Airy Sunlit Turquoise-Cream Mist Strokes along Deep Colonnade Arches (120 dabs)
  let mistPlaced = 0;
  let mistAttempts = 0;
  while (mistPlaced < MIST_STROKE_COUNT && mistAttempts < MIST_STROKE_COUNT * 10) {
    mistAttempts++;
    const mz = -5.8 - rng() * 6.2;
    const mx = (rng() * 2 - 1) * 1.15;
    const my = 0.85 + Math.pow(rng(), 0.78) * 2.55;
    // Keep Bay 1 glowing amber lantern clear!
    if (mz > -7.5 && Math.hypot(mx - 0.04, my - 2.24) < 0.50) continue;

    const arcAng = Math.atan2(my - 2.29, mx) + Math.PI * 0.5 + (rng() - 0.5) * 0.35;
    const dx = my > 2.0 ? Math.cos(arcAng) : 0.92;
    const dy = my > 2.0 ? Math.sin(arcAng) : (rng() - 0.5) * 0.25;
    const roll = rng();
    const c1 = roll < 0.36 ? mistAqua : roll < 0.72 ? mistPale : mistCream;
    const c2 = roll < 0.55 ? mistCream : mistWarmCream;
    const w = 0.15 + rng() * 0.12;
    const l = 0.36 + rng() * 0.32;
    pushDab(mx, my, mz, 0, 0, 1, dx, dy, 0.08, w, l, c1, c2, 4, mz, 0);
    mistPlaced++;
  }
  while (mistPlaced < MIST_STROKE_COUNT) {
    const mz = -8.6 - rng() * 3.0;
    const mx = (rng() * 2 - 1) * 0.85;
    const my = 1.4 + rng() * 1.6;
    pushDab(mx, my, mz, 0, 0, 1, 0.85, 0.45, 0, 0.20, 0.46, mistPale, mistCream, 4, mz, 0);
    mistPlaced++;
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
      name: 'RightPortalOilDabs',
      stencilRef,
      order: RENDER_ORDER.POCKET_OPAQUE,
      impastoScale: 0.42,
      linearGain: 0.94,
      minPx: [3.2, 5.5],
      maxPx: [280, 480],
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
          vec3 localNrm = normalize(aNrm);
          vec3 localDir = aDir;
          float kind = aMeta.x;
          float seed = aMeta.y;
          float extra = aMeta.z;
          float lieFlag = aMeta.w;
          vec4 r = hash4(seed + 7.13);

          vec3 wPos = (modelMatrix * vec4(localPos, 1.0)).xyz;
          vec3 wNrm = normalize(mat3(modelMatrix) * localNrm);
          vec3 wDir = normalize(mat3(modelMatrix) * localDir);

          if (lieFlag > 0.5 && dot(wNrm, normalize(cameraPosition - wPos)) < -0.10) {
            d.alive = 0.0;
            return;
          }

          vec3 c1 = aCol1;
          vec3 c2 = aCol2;
          float sunLit = clamp(dot(wNrm, uSunDir) * 0.58 + 0.48, 0.0, 1.0);

          if (kind < 0.5) {
            // Dry-stone wall & coping moss strokes (harmonized, zero stark white speckles)
            vec3 shadowCool = vec3(0.80, 0.85, 0.94);
            vec3 sunWarm = vec3(1.03, 1.00, 0.94);
            vec3 shade = mix(shadowCool, sunWarm, sunLit);
            c1 *= shade;
            c2 *= shade;
            // Warm glow from foreground left hero lantern
            float dLan = length(localPos - vec3(-0.50, 1.72, -1.25));
            float warm = exp(-dLan * 0.95) * (0.22 + uBoost * 0.22);
            c1 += vec3(0.42, 0.20, 0.04) * warm;
            c2 += vec3(0.42, 0.20, 0.04) * warm;
          } else if (kind < 1.5) {
            // Flagstone alley synced to floorMat dappled canopy, lantern pools & colonnade mist
            vec2 xz = localPos.xz;
            float dapple = 0.5 + 0.5 * sin(xz.x * 3.1 + sin(xz.y * 2.4 + uTime * 0.5) * 1.4) * cos(xz.y * 2.7);
            float beam1 = exp(-pow((xz.y + 1.48) * 2.2, 2.0)) * 0.32;
            float beam2 = exp(-pow((xz.y + 3.10) * 2.2, 2.0)) * 0.34;
            float wallSh = smoothstep(-0.08, -0.68, xz.x) * smoothstep(-4.8, -0.5, xz.y) * 0.50;
            float sunAmt = clamp(0.86 - smoothstep(0.32, 0.72, dapple) * 0.48 - beam1 - beam2 - wallSh, 0.10, 1.0);

            vec3 warmOchre = vec3(0.84, 0.64, 0.36) + aCol1;
            vec3 shadowSlate = vec3(0.24, 0.35, 0.52) + aCol1 * 0.45;
            vec3 fgCol = mix(shadowSlate, warmOchre, sunAmt);

            float p1 = exp(-dot(xz - vec2(-0.52, -1.25), xz - vec2(-0.52, -1.25)) * 1.30);
            float p2 = exp(-dot(xz - vec2(0.56, -1.25), xz - vec2(0.56, -1.25)) * 1.10);
            float p3 = exp(-dot(xz - vec2(0.22, -2.85), xz - vec2(0.22, -2.85)) * 1.00);
            float p4 = exp(-dot(xz - vec2(-0.20, -4.45), xz - vec2(-0.20, -4.45)) * 0.90);
            float p5 = exp(-dot(xz - vec2(0.04, -6.80), xz - vec2(0.04, -6.80)) * 0.85);
            float pool = clamp(p1 * 1.1 + p2 * 0.78 + p3 * 0.68 + p4 * 0.55 + p5 * 0.48, 0.0, 1.40);
            fgCol += vec3(0.56, 0.24, 0.03) * pool * (0.60 + uBoost * 0.40);

            float depthT = smoothstep(-3.4, -12.0, xz.y);
            vec3 mistFloor = mix(vec3(0.28, 0.54, 0.78), vec3(0.66, 0.86, 0.96), smoothstep(0.24, 1.0, depthT));
            c1 = mix(fgCol, mistFloor, smoothstep(0.08, 0.96, depthT));
            c2 = mix(c1 * 0.95, c1 * 1.04, r.w);
          } else if (kind < 2.5) {
            // Pergola timber grain strokes
            vec3 shade = mix(vec3(0.78, 0.80, 0.88), vec3(1.04, 0.98, 0.88), sunLit);
            c1 *= shade;
            c2 *= shade;
            float dLan = min(
              length(localPos - vec3(-0.50, 2.25, -1.25)),
              length(localPos - vec3(0.54, 2.35, -1.25))
            );
            float warm = exp(-dLan * 0.85) * (0.24 + uBoost * 0.22);
            c1 += vec3(0.42, 0.20, 0.04) * warm;
            c2 += vec3(0.42, 0.20, 0.04) * warm;
          } else if (kind < 3.5) {
            // Receding stone colonnade surface strokes
            vec3 shadowCol = vec3(0.24, 0.41, 0.62);
            vec3 litCol = vec3(0.84, 0.78, 0.68);
            vec3 stoneCol = mix(shadowCol, litCol, sunLit);
            float dLan5 = length(localPos - vec3(0.04, 2.24, -6.80));
            float dLan4 = length(localPos - vec3(-0.18, 2.04, -4.45));
            stoneCol += vec3(0.52, 0.22, 0.04) * (exp(-dLan5 * 0.82) * 0.42 + exp(-dLan4 * 0.82) * 0.32);

            float bayT = clamp((-localPos.z - 5.0) / 6.6, 0.0, 1.0);
            vec3 mistCol = mix(vec3(0.392, 0.675, 0.878), vec3(0.541, 0.816, 0.941), smoothstep(0.0, 0.52, bayT));
            mistCol = mix(mistCol, vec3(0.714, 0.894, 0.973), smoothstep(0.48, 1.0, bayT));
            c1 = mix(stoneCol, mistCol, mix(0.22, 0.82, pow(bayT, 0.84)));
            c2 = mix(c1, mistCol * 1.04, 0.40);
          } else {
            // Airy drifting turquoise-cream mist brush strokes in deep colonnade
            wPos += wDir * sin(uTime * 0.38 + seed) * 0.03 * portalScale;
            c1 += vec3(0.04, 0.04, 0.03) * uBoost;
            c2 += vec3(0.04, 0.04, 0.03) * uBoost;
          }

          d.pos = wPos;
          d.nrm = wNrm;
          d.dir = wDir;
          d.size = aSize * portalScale;
          d.c1 = jitterPigment(c1, r.xyz, 0.20);
          d.c2 = jitterPigment(c2, r.yzx, 0.20);
          d.seed = seed;
          d.lie = lieFlag;
          d.height = lieFlag > 0.5 ? (extra + r.w * 0.008) * portalScale : 0.0;
          d.lift = kind > 3.5 ? 0.08 : 0.14;
          d.cell = kind > 3.5 ? (r.z > 0.5 ? 3.0 : 7.0) : -1.0;
        }
      `,
    }
  );
}

/**
 * Hand-chiseled masonry box with proportional world-space UVs and subtle organic edge weathering
 * (bottom seam kept level for grounded masonry contact).
 */
function makeProportionalChiselBox(
  w: number,
  h: number,
  d: number,
  tileSize = 1.1,
  chiselAmp = 0.010
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d, 2, 2, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const u = uv.getX(i);
    const v = uv.getY(i);

    if (nx > 0.6) {
      uv.setXY(i, (u * d) / tileSize, (v * h) / tileSize);
    } else if (ny > 0.6) {
      uv.setXY(i, (u * w) / tileSize, (v * d) / tileSize);
    } else {
      uv.setXY(i, (u * w) / tileSize, (v * h) / tileSize);
    }

    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const bottomLock = THREE.MathUtils.smoothstep(y, -h * 0.5, -h * 0.40);
    const chisel =
      (Math.sin(x * 13.7 + y * 9.3 - z * 11.1) * chiselAmp +
        Math.cos(y * 17.5 + z * 12.3) * chiselAmp * 0.65) *
      bottomLock;
    pos.setXYZ(i, x + chisel, y + chisel * 0.32, z - chisel * 0.85);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Rough-hewn oak beam with grain UVs oriented strictly along the beam's primary axis.
 */
function makeOakBeamGeo(w: number, h: number, d: number, axis: 'x' | 'y' | 'z'): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d, 2, 2, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    if (axis === 'x') {
      uv.setXY(i, (y + z) * 1.4, x * 0.45);
    } else if (axis === 'z') {
      uv.setXY(i, (x + y) * 1.4, z * 0.45);
    } else {
      uv.setXY(i, (x + z) * 1.4, y * 0.45);
    }

    const adze = Math.sin(x * 11.0 + y * 7.5 + z * 9.3) * 0.0045;
    pos.setXYZ(i, x + adze, y + adze * 0.6, z - adze * 0.7);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved pillowed moss cushion pad that drapes naturally over the stone coping lip.
 */
function buildCurvedMossPadGeo(w: number, d: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(w, d, 4, 4);
  geo.rotateX(-Math.PI * 0.5);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const nx = x / (w * 0.5);
    const nz = z / (d * 0.5);
    const dome = Math.max(0, 1 - nx * nx * 0.75 - nz * nz * 0.75) * 0.068;
    const innerDrape = nx > 0.25 ? -(nx - 0.25) * 0.07 : 0;
    pos.setY(i, dome + innerDrape);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Classical tapered & fluted stone column with Attic base, vertical shaft flutes,
 * flared bell capital, and chamfered impost abacus.
 */
function pushSculptedColumnParts(parts: THREE.BufferGeometry[], x: number, z: number): void {
  // Stepped octagonal plinth & Attic torus base
  parts.push(new THREE.CylinderGeometry(0.19, 0.22, 0.14, 10).translate(x, 0.08, z));
  parts.push(
    new THREE.TorusGeometry(0.165, 0.026, 6, 14)
      .rotateX(Math.PI * 0.5)
      .translate(x, 0.165, z)
  );

  // Tapered fluted column shaft (y = 0.17..2.05) with concave classical flutes
  const shaft = new THREE.CylinderGeometry(0.128, 0.156, 1.88, 16, 6, false);
  const pos = shaft.attributes.position as THREE.BufferAttribute;
  const uv = shaft.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    if (r > 0.04) {
      const ang = Math.atan2(pz, px);
      const yNorm = THREE.MathUtils.clamp((py + 0.94) / 1.88, 0, 1);
      const entasis = 1.0 + Math.sin(yNorm * Math.PI) * 0.045;
      const fluteMask = THREE.MathUtils.smoothstep(yNorm, 0.04, 0.12) * (1.0 - THREE.MathUtils.smoothstep(yNorm, 0.88, 0.96));
      const flute = Math.max(0, Math.cos(ang * 8.0)) * 0.011 * fluteMask;
      const scaleR = entasis - flute / r;
      pos.setX(i, px * scaleR);
      pos.setZ(i, pz * scaleR);
      uv.setXY(i, (ang / (Math.PI * 2) + 0.5) * 1.4, yNorm * 2.0);
    }
  }
  uv.needsUpdate = true;
  shaft.computeVertexNormals();
  parts.push(shaft.translate(x, 1.11, z));

  // Flared bell capital (y = 2.05..2.23) + chamfered abacus slab (y = 2.25)
  const capProfile = [
    new THREE.Vector2(0.132, 0.0),
    new THREE.Vector2(0.145, 0.03),
    new THREE.Vector2(0.140, 0.055),
    new THREE.Vector2(0.168, 0.11),
    new THREE.Vector2(0.210, 0.165),
    new THREE.Vector2(0.215, 0.18),
  ];
  parts.push(new THREE.LatheGeometry(capProfile, 12).translate(x, 2.05, z));

  const abacus = new THREE.CylinderGeometry(0.25, 0.22, 0.08, 4);
  abacus.rotateY(Math.PI * 0.25);
  parts.push(abacus.translate(x, 2.26, z));
}

/**
 * Sculpted semicircular colonnade stone arch with radial voussoir UVs.
 */
function buildColonnadeArchGeo(innerR: number, outerR: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI, false);
  shape.lineTo(-innerR, 0);
  shape.absarc(0, 0, innerR, Math.PI, 0, true);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: depth - 0.024,
    curveSegments: 22,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.010,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -(depth - 0.024) * 0.5);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r = Math.sqrt(x * x + y * y);
    const ang = Math.atan2(y, x);
    uv.setXY(i, (ang / Math.PI) * 2.1, THREE.MathUtils.clamp((r - innerR) / (outerR - innerR), 0, 1));
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Merged forged-iron lantern frame + incandescent amber glass cylinder (`aIsGlass` attribute).
 */
function buildLanternMergedGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Beam mounting ring + suspension rod (top fixed at y = 0.0, bottom at y = -0.50)
  parts.push(new THREE.TorusGeometry(0.024, 0.007, 6, 12).translate(0, -0.02, 0));
  parts.push(new THREE.CylinderGeometry(0.010, 0.010, 0.50, 6).translate(0, -0.25, 0));

  // Cap top loop + pitched hexagonal iron roof cap + stepped overhanging eaves
  parts.push(new THREE.TorusGeometry(0.022, 0.006, 6, 10).translate(0, -0.50, 0));
  parts.push(new THREE.ConeGeometry(0.145, 0.105, 6).translate(0, -0.555, 0));
  parts.push(new THREE.CylinderGeometry(0.152, 0.156, 0.022, 6).translate(0, -0.605, 0));

  // 6 slender faceted iron cage struts tapering gently from top rim (r=0.104) to base cup (r=0.082)
  const rTop = 0.104;
  const rBot = 0.082;
  const strutTilt = Math.atan2(rTop - rBot, 0.25);
  for (let s = 0; s < 6; s++) {
    const theta = (s / 6) * Math.PI * 2 + Math.PI / 6;
    const strut = new THREE.BoxGeometry(0.015, 0.265, 0.017);
    strut.rotateZ(-strutTilt);
    strut.translate((rTop + rBot) * 0.5, -0.73, 0);
    strut.rotateY(theta);
    parts.push(strut);
  }

  // Mid-cage horizontal iron band + hexagonal bottom dish + drop finial
  parts.push(new THREE.TorusGeometry(0.092, 0.0065, 5, 6).rotateX(Math.PI * 0.5).rotateY(Math.PI / 6).translate(0, -0.74, 0));
  parts.push(new THREE.CylinderGeometry(0.090, 0.096, 0.036, 6).translate(0, -0.865, 0));
  parts.push(new THREE.ConeGeometry(0.044, 0.068, 6).rotateX(Math.PI).translate(0, -0.915, 0));

  const ironGeo = mergeSculptedParts(parts, true);
  setFloatAttribute(ironGeo, 'aIsGlass', 0.0);

  const glassRaw = new THREE.CylinderGeometry(0.094, 0.073, 0.242, 6, 1, true).translate(0, -0.732, 0);
  const glassGeo = mergeSculptedParts([glassRaw], true);
  setFloatAttribute(glassGeo, 'aIsGlass', 1.0);

  const merged = mergeGeometries([ironGeo, glassGeo], false);
  ironGeo.dispose();
  glassGeo.dispose();
  if (!merged) {
    throw new Error('PergolaArcadeWorld failed to merge lantern iron + glass geometry');
  }
  merged.computeBoundingSphere();
  return merged;
}

function setFloatAttribute(geo: THREE.BufferGeometry, name: string, value: number): void {
  const count = geo.getAttribute('position').count;
  const arr = new Float32Array(count);
  arr.fill(value);
  geo.setAttribute(name, new THREE.BufferAttribute(arr, 1));
}

function setVertexColorRgb(geo: THREE.BufferGeometry, hex: string): void {
  const c = new THREE.Color(hex);
  const count = geo.getAttribute('position').count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const off = i * 3;
    data[off + 0] = c.r;
    data[off + 1] = c.g;
    data[off + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(data, 3));
}
