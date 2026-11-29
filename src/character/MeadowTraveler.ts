import * as THREE from 'three';
import { RENDER_ORDER, mergeSculptedParts } from '../atelier/modules/types';
import { createOilDabMesh, OIL_DAB_SHARED } from '../engine/OilDabSystem';
import { createPainterlyMaterial, WORLD_ATMO_UNIFORMS } from '../engine/PainterlyMaterial';
import { getPainterlyTextureBank } from '../engine/TextureBakery';

export interface MeadowTraveler {
  root: THREE.Group;
  position: THREE.Vector3;
  walkTo: (target: THREE.Vector3, onArrived?: () => void) => void;
  setVelocityInput: (vx: number, vz: number) => void;
  setSprinting: (sprinting: boolean) => void;
  setCuriosityTarget: (target: THREE.Vector3 | null) => void;
  jump: () => void;
  facePoint: (target: THREE.Vector3) => void;
  getVelocity: () => THREE.Vector3;
  isMoving: () => boolean;
  update: (dt: number, elapsed: number, clampPos?: (pos: THREE.Vector3) => void) => void;
  dispose: () => void;
}

/**
 * Builds the Hero Straw-Hat Traveler & Hanging Lantern Shepherd's Crook Staff:
 * - Wide-brimmed braided sunlit straw hat (#EAD18A) with pale sky-blue hatband & bounce spring
 * - Matte sculpted chestnut hair locks & continuous 3-strand woven braid with trailing cream ribbon ties
 * - Deeply pleated flowing cream-ivory cloak (#FAF4E6 / #EFE4CE) with soft lavender-slate shadows (#8FA5C4) & twin powder-sky-blue hem bands (#6CA8D4)
 * - Soft periwinkle-blue skirt under-hem (#6EA5D2), relaxed mid-stride stance, and sculpted dark-brown leather boots
 * - Gnarled dark-walnut shepherd's crook staff with molten honey-amber hanging lantern & warm PointLight
 * - 1 single dynamic world-pinned oil-dab mesh (1,200 impasto dabs) synchronized to cloak wind & skeleton pose
 * Runs in 7 draw calls idle / 8 active.
 */
export function createMeadowTraveler(startPos: THREE.Vector3, initialYaw = 2.58): MeadowTraveler {
  const bank = getPainterlyTextureBank();
  const root = new THREE.Group();
  root.name = 'MeadowTraveler';
  root.position.copy(startPos);
  root.rotation.y = initialYaw;

  // Pivot for squash-and-stretch + hop elevation + playful waddle lean
  const motionRig = new THREE.Group();
  root.add(motionRig);

  const bodyRig = new THREE.Bone();
  bodyRig.name = 'BodyRig';
  motionRig.add(bodyRig);

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  // Matte painterly material with impasto normal relief (zero glossy dark-sphere sheen!)
  const paintMat = createPainterlyMaterial({
    normalMap: bank.impastoNormal,
    normalScale: 0.36,
    roughness: 0.92,
    shadowLift: 0.72,
    sunRim: 0.12,
    highlightGlow: 0.03,
    brushStrength: 1.20,
  });
  paintMat.vertexColors = true;

  const strawMat = createPainterlyMaterial({
    color: '#FFF9EC',
    map: bank.wovenStrawAlbedo,
    normalMap: bank.impastoNormal,
    normalScale: 0.54,
    roughness: 0.86,
    shadowLift: 0.72,
    sunRim: 0.24,
    highlightGlow: 0.12,
    brushStrength: 1.25,
    side: THREE.DoubleSide,
  });
  strawMat.vertexColors = true;

  const cloakMat = createPainterlyMaterial({
    color: '#FFFFFF',
    map: bank.cloakAlbedo,
    normalMap: bank.impastoNormal,
    normalScale: 0.48,
    roughness: 0.90,
    shadowLift: 0.90,
    sunRim: 0.18,
    highlightGlow: 0.09,
    brushStrength: 1.25,
    side: THREE.DoubleSide,
  });
  cloakMat.vertexColors = true;
  const baseCloakCompile = cloakMat.onBeforeCompile;
  const cloakSpeedUniform = { value: 0 };
  cloakMat.onBeforeCompile = function (shader, renderer) {
    baseCloakCompile.call(this, shader, renderer);
    shader.uniforms.uCloakTime = WORLD_ATMO_UNIFORMS.uTime;
    shader.uniforms.uCloakSpeed = cloakSpeedUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aFoldDepth;
         varying float vCloakFoldDepth;
         varying float vCloakHem;
         uniform float uCloakTime;
         uniform float uCloakSpeed;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vCloakFoldDepth = aFoldDepth;
         // bank.cloakAlbedo uses CanvasTexture flipY=true: uv.y=1 is collar top, uv.y=0 is hem edge
         float cloakHem = 1.0 - clamp(uv.y, 0.0, 1.0);
         vCloakHem = cloakHem;
         float cloakWeight = cloakHem * cloakHem;
         float cloakWavePhase = uv.x * 6.283185 - uCloakTime * (3.1 + uCloakSpeed * 3.3) + cloakHem * 2.6;
         float cloakWaveAmp = 0.022 + 0.032 * uCloakSpeed;
         transformed.y += cloakWeight * cloakWaveAmp * sin(cloakWavePhase);
         transformed.x += cloakWeight * (0.018 + 0.030 * uCloakSpeed) * cos(cloakWavePhase * 0.85);
         transformed.z += cloakWeight * (0.016 + 0.028 * uCloakSpeed) * sin(cloakWavePhase * 0.90 + 0.7)
                          - cloakWeight * 0.095 * uCloakSpeed;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vCloakFoldDepth;
         varying float vCloakHem;`
      )
      .replace(
        '#include <dithering_fragment>',
        `// Airy sunlit clean cream-ivory cloak (#FBF6EA / #EFE6D4) with soft powder-slate fold shadows (#A3B6CD)
         vec3 cloakNorm = normalize(gl_FrontFacing ? vPmWorldNorm : -vPmWorldNorm);
         float cloakSun = clamp(dot(cloakNorm, normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
         float cloakCreaseMask = clamp(-vCloakFoldDepth, 0.0, 1.0) * smoothstep(0.05, 0.35, vCloakHem);
         float cloakStripeSoften = 1.0 - smoothstep(0.82, 0.90, vCloakHem) * 0.62;
         float cloakSlateAmt = clamp(cloakCreaseMask * 0.44 * cloakStripeSoften + (1.0 - cloakSun) * 0.16, 0.0, 0.48);
         vec3 cloakPowderSlate = mix(gl_FragColor.rgb * vec3(0.82, 0.88, 1.02), vec3(0.366, 0.468, 0.610), 0.36);
         gl_FragColor.rgb = mix(gl_FragColor.rgb, cloakPowderSlate, cloakSlateAmt);

         // Twin crisp powder-sky-blue hem bands (#6CA8D4) softly lifted out of dark navy
         float blueBandMask = (smoothstep(0.846, 0.854, vCloakHem) * (1.0 - smoothstep(0.874, 0.880, vCloakHem))
                             + smoothstep(0.900, 0.908, vCloakHem) * (1.0 - smoothstep(0.954, 0.962, vCloakHem)));
         vec3 powderSkyBlue = vec3(0.151, 0.397, 0.665);
         gl_FragColor.rgb = mix(gl_FragColor.rgb, powderSkyBlue * (0.90 + 0.20 * cloakSun), clamp(blueBandMask, 0.0, 1.0) * 0.68);

         // Warm clean ivory sunlit crest & underside bounce
         float cloakUndersideWarm = (gl_FrontFacing ? 0.0 : 0.32) * smoothstep(0.55, 0.95, vCloakHem);
         float cloakRidgeWarm = clamp(vCloakFoldDepth, 0.0, 1.0) * cloakSun * 0.16;
         gl_FragColor.rgb *= mix(vec3(1.0), vec3(1.04, 1.01, 0.95), clamp(cloakUndersideWarm + cloakRidgeWarm, 0.0, 0.42));
         gl_FragColor.rgb = clamp(gl_FragColor.rgb, 0.0, 2.6);
         #include <dithering_fragment>`
      );
  };
  cloakMat.customProgramCacheKey = () => 'traveler-cloak-wind-v6';

  const woodMat = createPainterlyMaterial({
    color: '#7D5130',
    map: bank.woodBarkAlbedo,
    normalMap: bank.impastoNormal,
    normalScale: 0.58,
    roughness: 0.87,
    shadowLift: 0.68,
    sunRim: 0.24,
    highlightGlow: 0.10,
    brushStrength: 1.20,
  });

  mats.push(paintMat, strawMat, cloakMat, woodMat);

  // Deterministic RNG & world-pinned dynamic oil-dab accumulator (1,200 dabs total, inspired by Blendi pins.js)
  let dabSeedState = 20260501 >>> 0;
  const dabRand = () => {
    dabSeedState = (Math.imul(dabSeedState, 1664525) + 1013904223) >>> 0;
    return dabSeedState / 4294967296;
  };
  const srgbCache = new THREE.Color();
  const hexToSrgb3 = (hex: string): [number, number, number] => {
    srgbCache.set(hex);
    return [
      Math.pow(Math.max(0, srgbCache.r), 1 / 2.2),
      Math.pow(Math.max(0, srgbCache.g), 1 / 2.2),
      Math.pow(Math.max(0, srgbCache.b), 1 / 2.2),
    ];
  };

  interface PinnedDabSpec {
    part: 'cloak' | 'hat' | 'body' | 'leftArm' | 'rightArm';
    lx: number;
    ly: number;
    lz: number;
    nx: number;
    ny: number;
    nz: number;
    dx: number;
    dy: number;
    dz: number;
    uvX: number;
    tHem: number;
    across: number;
    along: number;
    height: number;
    seed: number;
    mode: number;
    c1: [number, number, number];
    c2: [number, number, number];
  }
  const pinnedDabs: PinnedDabSpec[] = [];

  const smpP00 = new THREE.Vector3();
  const smpP10 = new THREE.Vector3();
  const smpP01 = new THREE.Vector3();
  const smpP11 = new THREE.Vector3();
  const smpN00 = new THREE.Vector3();
  const smpN10 = new THREE.Vector3();
  const smpN01 = new THREE.Vector3();
  const smpN11 = new THREE.Vector3();
  const smpA = new THREE.Vector3();
  const smpB = new THREE.Vector3();

  function sampleGridSurface(
    posAttr: THREE.BufferAttribute,
    nrmAttr: THREE.BufferAttribute,
    uSegs: number,
    vSegs: number,
    uMajor: boolean,
    uFrac: number,
    vFrac: number,
    outPos: THREE.Vector3,
    outNrm: THREE.Vector3,
    outDu: THREE.Vector3,
    outDv: THREE.Vector3
  ): void {
    const fu = THREE.MathUtils.clamp(uFrac, 0.001, 0.999) * uSegs;
    const fv = THREE.MathUtils.clamp(vFrac, 0.001, 0.999) * vSegs;
    const i0 = Math.min(uSegs - 1, Math.floor(fu));
    const j0 = Math.min(vSegs - 1, Math.floor(fv));
    const i1 = i0 + 1;
    const j1 = j0 + 1;
    const tx = fu - i0;
    const ty = fv - j0;

    const idx = (u: number, v: number) => (uMajor ? u * (vSegs + 1) + v : v * (uSegs + 1) + u);
    const k00 = idx(i0, j0);
    const k10 = idx(i1, j0);
    const k01 = idx(i0, j1);
    const k11 = idx(i1, j1);

    smpP00.fromBufferAttribute(posAttr, k00);
    smpP10.fromBufferAttribute(posAttr, k10);
    smpP01.fromBufferAttribute(posAttr, k01);
    smpP11.fromBufferAttribute(posAttr, k11);

    smpA.lerpVectors(smpP00, smpP10, tx);
    smpB.lerpVectors(smpP01, smpP11, tx);
    outPos.lerpVectors(smpA, smpB, ty);

    outDu.lerpVectors(smpP10, smpP11, ty).sub(smpA.lerpVectors(smpP00, smpP01, ty));
    if (outDu.lengthSq() > 1e-8) outDu.normalize();
    else outDu.set(1, 0, 0);

    outDv.lerpVectors(smpP01, smpP11, tx).sub(smpA.lerpVectors(smpP00, smpP10, tx));
    if (outDv.lengthSq() > 1e-8) outDv.normalize();
    else outDv.set(0, 1, 0);

    smpN00.fromBufferAttribute(nrmAttr, k00);
    smpN10.fromBufferAttribute(nrmAttr, k10);
    smpN01.fromBufferAttribute(nrmAttr, k01);
    smpN11.fromBufferAttribute(nrmAttr, k11);
    smpA.lerpVectors(smpN00, smpN10, tx);
    smpB.lerpVectors(smpN01, smpN11, tx);
    outNrm.lerpVectors(smpA, smpB, ty);
    if (outNrm.lengthSq() > 1e-8) outNrm.normalize();
    else outNrm.set(0, 1, 0);
  }

  // ---------------------------------------------------------------------------
  // 1) RIGGING & SCULPTED VERTEX-COLORED FIGURE HELPERS (1 SkinnedMesh draw call!)
  // ---------------------------------------------------------------------------
  const bones: THREE.Bone[] = [bodyRig];
  const paintedParts: THREE.BufferGeometry[] = [];

  function joint(parent: THREE.Bone, name: string, x: number, y: number, z: number): THREE.Bone {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(x, y, z);
    parent.add(bone);
    bones.push(bone);
    return bone;
  }

  function computePoseRelativeToBody(bone: THREE.Bone): THREE.Matrix4 {
    const pose = new THREE.Matrix4();
    let node: THREE.Object3D | null = bone;
    while (node && node !== bodyRig) {
      node.updateMatrix();
      pose.premultiply(node.matrix);
      node = node.parent;
    }
    return pose;
  }

  function pigment(
    bone: THREE.Bone,
    geometry: THREE.BufferGeometry,
    colorOrFn: string | ((x: number, y: number, z: number, nx: number, ny: number, nz: number) => THREE.Color)
  ) {
    const pose = computePoseRelativeToBody(bone);
    const localGeo = geometry.index !== null ? geometry.toNonIndexed() : geometry;
    if (localGeo !== geometry) geometry.dispose();

    if (!localGeo.getAttribute('normal')) {
      localGeo.computeVertexNormals();
    }
    const posAttr = localGeo.getAttribute('position');
    const normAttr = localGeo.getAttribute('normal');
    const count = posAttr.count;
    const colors = new Float32Array(count * 3);
    const indices = new Uint16Array(count * 4);
    const weights = new Float32Array(count * 4);
    const boneIndex = bones.indexOf(bone);

    if (typeof colorOrFn === 'string') {
      const tint = new THREE.Color(colorOrFn);
      for (let v = 0; v < count; v++) {
        tint.toArray(colors, v * 3);
        indices[v * 4] = boneIndex;
        weights[v * 4] = 1;
      }
    } else {
      for (let v = 0; v < count; v++) {
        const c = colorOrFn(
          posAttr.getX(v),
          posAttr.getY(v),
          posAttr.getZ(v),
          normAttr.getX(v),
          normAttr.getY(v),
          normAttr.getZ(v)
        );
        c.toArray(colors, v * 3);
        indices[v * 4] = boneIndex;
        weights[v * 4] = 1;
      }
    }

    localGeo.applyMatrix4(pose);
    localGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    localGeo.setAttribute('skinIndex', new THREE.BufferAttribute(indices, 4));
    localGeo.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
    paintedParts.push(localGeo);
  }

  function addSolidMesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, material: THREE.Material) {
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    geos.push(geo);
    return mesh;
  }

  const oval = (x: number, y: number, z: number, rx: number, ry: number, rz: number, wSeg = 12, hSeg = 8) =>
    new THREE.SphereGeometry(1, wSeg, hSeg).scale(rx, ry, rz).translate(x, y, z);

  const lathe = (profile: number[][], segments = 26) =>
    new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);

  function tube(points: number[][], radius: number, segments = 14, radialSegments = 7) {
    const path = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    return new THREE.TubeGeometry(path, segments, radius, radialSegments, false);
  }

  // Master Reference Palette (calibrated to concept_atelier_v3 airy impasto morning)
  const skinCol = '#E4B58D';
  const tunicCol = '#EFE6D4';
  const skirtDeepShadowCol = new THREE.Color('#4B77A6');
  const skirtCreaseCol = new THREE.Color('#5888BA');
  const skirtMidCol = new THREE.Color('#6EA5D2');
  const skirtLightCol = new THREE.Color('#9EC5E6');
  const skirtUpperCreamCol = new THREE.Color('#E8EFF6');
  const sleeveCuffCol = '#6CA8D4';
  const bootLeatherCol = '#4A2C1A';
  const bootCuffCol = '#5E3821';
  const bootSoleCol = '#2E1A0E';
  const creamTieCol = '#FAF4E6';
  const hairDeepCol = '#5B3019';
  const hairMidCol = '#7A4326';
  const hairWarmCol = '#915533';
  const hatBandCol = '#75ADD6';
  const ironCol = '#2C353D';

  // ---------------------------------------------------------------------------
  // 2) LEGS & SCULPTED LEATHER BOOTS (Contoured calf/ankle + natural stance)
  // ---------------------------------------------------------------------------
  function buildLeg(side: number) {
    const hip = joint(bodyRig, side > 0 ? 'LeftHip' : 'RightHip', side * 0.092, 0.50, 0);
    const knee = joint(hip, side > 0 ? 'LeftKnee' : 'RightKnee', 0, -0.22, 0);

    // Upper leg tucked inside skirt
    pigment(hip, oval(0, -0.10, 0, 0.054, 0.13, 0.056), '#583A2C');
    // Sculpted boot shaft: tapered ankle (0.041) flaring smoothly up to calf (0.056)
    pigment(
      knee,
      lathe(
        [
          [0.044, -0.232],
          [0.041, -0.178],
          [0.046, -0.115],
          [0.055, -0.045],
          [0.053, -0.008],
        ],
        18
      ),
      bootLeatherCol
    );
    // Turned-down supple leather cuff collar
    pigment(
      knee,
      lathe(
        [
          [0.053, -0.032],
          [0.063, -0.015],
          [0.060, 0.014],
          [0.050, 0.022],
        ],
        18
      ),
      bootCuffCol
    );
    // Boot vamp + rounded toe box + distinct sculpted heel & forefoot sole at y = 0.000
    pigment(knee, oval(0, -0.236, 0.036, 0.052, 0.038, 0.092), bootLeatherCol);
    pigment(knee, oval(0, -0.264, 0.052, 0.052, 0.014, 0.072), bootSoleCol);
    pigment(knee, oval(0, -0.261, -0.024, 0.044, 0.018, 0.034), bootSoleCol);
    // Boot lacing accent
    for (let i = 0; i < 3; i++) {
      const ly = -0.082 - i * 0.036;
      pigment(
        knee,
        tube(
          [
            [-0.020, ly, 0.046],
            [0, ly - 0.004, 0.052],
            [0.020, ly, 0.046],
          ],
          0.0036,
          6,
          5
        ),
        '#6E442A'
      );
    }
    return { hip, knee };
  }

  const leftLeg = buildLeg(1);
  const rightLeg = buildLeg(-1);

  // ---------------------------------------------------------------------------
  // 3) PLEATED BURNT-TERRACOTTA TUNIC DRESS (#C25224 / #B5441A creases)
  // ---------------------------------------------------------------------------
  const skirtGeo = lathe(
    [
      [0.248, 0.275],
      [0.268, 0.295],
      [0.264, 0.35],
      [0.232, 0.48],
      [0.186, 0.64],
      [0.152, 0.78],
    ],
    96
  );
  const skirtPos = skirtGeo.getAttribute('position');
  for (let i = 0; i < skirtPos.count; i++) {
    const x = skirtPos.getX(i);
    const y = skirtPos.getY(i);
    const z = skirtPos.getZ(i);
    const angle = Math.atan2(x, z);
    const flareFrac = THREE.MathUtils.clamp((0.78 - y) / 0.505, 0, 1);
    const pleatWave = Math.sin(angle * 12.0 + flareFrac * 0.4) * 0.024 + Math.cos(angle * 6.0) * 0.008;
    const baseR = Math.hypot(x, z);
    const r = baseR + pleatWave * flareFrac;
    const windShiftX = flareFrac * flareFrac * 0.026;
    const windShiftZ = -flareFrac * flareFrac * 0.018;
    skirtPos.setXYZ(
      i,
      Math.sin(angle) * r + windShiftX,
      y + Math.cos(angle * 12.0) * 0.007 * flareFrac,
      Math.cos(angle) * r * 0.90 + windShiftZ
    );
  }
  skirtGeo.computeVertexNormals();

  // Pin 110 impasto oil dabs onto the visible soft periwinkle-blue skirt under-hem before pigment() disposes skirtGeo
  {
    const sPos = skirtGeo.getAttribute('position') as THREE.BufferAttribute;
    const sNrm = skirtGeo.getAttribute('normal') as THREE.BufferAttribute;
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const du = new THREE.Vector3();
    const dv = new THREE.Vector3();
    const skirtC1Hi = hexToSrgb3('#8ABBE4');
    const skirtC1Mid = hexToSrgb3('#6EA5D2');
    const skirtC2Shd = hexToSrgb3('#5181B2');
    for (let k = 0; k < 110; k++) {
      const uFrac = ((k + 0.15 + dabRand() * 0.7) / 110 + (k % 5) * 0.19) % 1.0;
      const vFrac = 0.08 + dabRand() * 0.46; // y = 0.29..0.54 (visible skirt peeking below cloak)
      sampleGridSurface(sPos, sNrm, 96, 5, true, uFrac, vFrac, p, n, du, dv);
      if (n.x * p.x + n.z * p.z < 0) n.negate();
      const angle = Math.atan2(p.x, p.z);
      const foldWave = Math.sin(angle * 12.0 + 0.2);
      pinnedDabs.push({
        part: 'body',
        lx: p.x,
        ly: p.y,
        lz: p.z,
        nx: n.x,
        ny: n.y,
        nz: n.z,
        dx: dv.x,
        dy: dv.y,
        dz: dv.z,
        uvX: 0,
        tHem: 0,
        across: 0.028 + dabRand() * 0.014,
        along: 0.068 + dabRand() * 0.042,
        height: 0.005 + dabRand() * 0.004,
        seed: dabRand() * 1000,
        mode: 0,
        c1: foldWave > 0.15 ? skirtC1Hi : skirtC1Mid,
        c2: skirtC2Shd,
      });
    }
  }

  const colorTmp = new THREE.Color();
  pigment(bodyRig, skirtGeo, (x, y, z) => {
    const angle = Math.atan2(x, z);
    const flareFrac = THREE.MathUtils.clamp((0.78 - y) / 0.505, 0, 1);
    const foldWave = Math.sin(angle * 12.0 + flareFrac * 0.4);
    const underHemFrac = THREE.MathUtils.smoothstep(y, 0.62, 0.36);
    colorTmp.copy(skirtUpperCreamCol).lerp(skirtMidCol, underHemFrac);
    if (foldWave < 0) {
      const creaseDepth = -foldWave * (0.32 + 0.68 * flareFrac);
      colorTmp.lerp(skirtCreaseCol, Math.min(1, creaseDepth * 0.95));
      if (creaseDepth > 0.45) {
        colorTmp.lerp(skirtDeepShadowCol, (creaseDepth - 0.45) * 0.92);
      }
    } else {
      colorTmp.lerp(skirtLightCol, foldWave * flareFrac * 0.52);
    }
    if (y > 0.56 && z < 0.06 && x > -0.10) {
      const hoodShade = THREE.MathUtils.clamp((y - 0.56) / 0.22, 0, 1) * 0.30;
      colorTmp.lerp(skirtCreaseCol, hoodShade);
    }
    return colorTmp.clone();
  });

  // Softly draped ivory-linen upper bodice + warm caramel belt
  pigment(
    bodyRig,
    lathe(
      [
        [0.150, 0.75],
        [0.162, 0.80],
        [0.156, 0.90],
        [0.172, 1.01],
        [0.155, 1.07],
        [0.105, 1.13],
      ],
      26
    ).scale(1, 1, 0.85),
    tunicCol
  );
  pigment(
    bodyRig,
    lathe(
      [
        [0.155, 0.755],
        [0.166, 0.780],
        [0.163, 0.812],
        [0.152, 0.822],
      ],
      26
    ).scale(1, 1, 0.86),
    '#7A5034'
  );

  // Softly draped warm cream-ivory cowl lip + powder-sky-blue shoulder collar trim above cloak neckline
  pigment(
    bodyRig,
    new THREE.TorusGeometry(0.132, 0.028, 8, 28).rotateX(Math.PI * 0.5).scale(1.04, 0.88, 0.92).translate(0, 1.154, -0.008),
    '#FAF4E6'
  );
  pigment(
    bodyRig,
    new THREE.TorusGeometry(0.162, 0.024, 8, 28).rotateX(Math.PI * 0.5).scale(1.06, 0.85, 0.92).translate(0, 1.116, -0.014),
    '#6CA8D4'
  );

  // Pin 40 impasto oil dabs onto the cream cowl lip & powder-sky-blue shoulder collar trim
  {
    const cowlC1 = hexToSrgb3('#FAF4E6');
    const cowlC2 = hexToSrgb3('#E6D9BE');
    const colC1 = hexToSrgb3('#6CA8D4');
    const colC2 = hexToSrgb3('#5087B8');
    for (let k = 0; k < 40; k++) {
      const a = (k / 40) * Math.PI * 2 + (dabRand() - 0.5) * 0.08;
      const isCollar = k % 2 === 1;
      const rx = isCollar ? 0.172 : 0.142;
      const rz = rx * 0.92;
      const py = isCollar ? 1.124 + (dabRand() - 0.5) * 0.012 : 1.158 + (dabRand() - 0.5) * 0.012;
      const px = Math.cos(a) * rx;
      const pz = Math.sin(a) * rz - (isCollar ? 0.014 : 0.008);
      const nx = Math.cos(a) * 0.85;
      const ny = 0.52;
      const nz = Math.sin(a) * 0.85;
      const nLen = Math.hypot(nx, ny, nz);
      pinnedDabs.push({
        part: 'body',
        lx: px,
        ly: py,
        lz: pz,
        nx: nx / nLen,
        ny: ny / nLen,
        nz: nz / nLen,
        dx: -Math.sin(a),
        dy: 0,
        dz: Math.cos(a),
        uvX: 0,
        tHem: 0,
        across: 0.020 + dabRand() * 0.010,
        along: 0.050 + dabRand() * 0.025,
        height: 0.005 + dabRand() * 0.003,
        seed: dabRand() * 1000,
        mode: 0,
        c1: isCollar ? colC1 : cowlC1,
        c2: isCollar ? colC2 : cowlC2,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 4) HEAD, MATTE CHESTNUT BRUSHWORK HAIR & CONTINUOUS 3-STRAND WOVEN BRAID
  // ---------------------------------------------------------------------------
  const headGroup = joint(bodyRig, 'Head', 0, 1.24, 0.01);
  pigment(headGroup, oval(0, -0.010, 0.010, 0.124, 0.138, 0.126, 16, 12), skinCol);

  // Tucked matte under-cap + layered swept chestnut hair tresses & nape locks softening collar edge
  pigment(headGroup, oval(0, 0.010, -0.010, 0.121, 0.120, 0.115, 14, 10), hairDeepCol);
  for (let lock = -5; lock <= 5; lock++) {
    const frac = lock / 5;
    const absF = Math.abs(frac);
    const lockPts = [
      [frac * 0.114, 0.064 - absF * 0.024, -0.018 - (1 - absF) * 0.088],
      [frac * 0.086, 0.004 - absF * 0.010, -0.092 - (1 - absF) * 0.032],
      [frac * 0.024, -0.050, -0.124],
    ];
    const lockGeo = tube(lockPts, 0.021 - absF * 0.004, 9, 6);
    pigment(headGroup, lockGeo, (x, y) => {
      const tint = new THREE.Color(Math.abs(lock) % 2 === 0 ? hairMidCol : hairWarmCol);
      if (y < -0.018) tint.lerp(new THREE.Color(hairDeepCol), 0.30);
      return tint;
    });
  }
  // Soft wispy nape baby-locks draping gently over the collar edge to break up the hard neckline transition
  for (const frac of [-0.55, -0.22, 0.22, 0.55]) {
    pigment(
      headGroup,
      tube(
        [
          [frac * 0.075, -0.036, -0.114],
          [frac * 0.068, -0.068, -0.126],
          [frac * 0.054, -0.094, -0.134],
        ],
        0.011,
        5,
        5
      ),
      hairWarmCol
    );
  }
  for (const s of [-1, 1]) {
    pigment(headGroup, oval(s * 0.112, -0.048, 0.034, 0.030, 0.066, 0.038), hairWarmCol);
    pigment(headGroup, oval(s * 0.120, -0.015, 0.002, 0.019, 0.026, 0.015), skinCol);
    pigment(headGroup, oval(s * 0.050, -0.015, 0.124, 0.010, 0.014, 0.007), '#3A2620');
    pigment(headGroup, oval(s * 0.072, -0.040, 0.110, 0.022, 0.011, 0.008), '#D8967B');
  }
  pigment(headGroup, oval(0, -0.034, 0.134, 0.016, 0.015, 0.014), skinCol);

  // Continuous 3-strand woven braided ponytail curving softly back-left with cream ribbon tie
  const braidPivot = joint(headGroup, 'BraidedPonytail', 0, -0.050, -0.122);
  pigment(
    braidPivot,
    new THREE.TorusGeometry(0.027, 0.008, 7, 16).rotateX(1.25).translate(0, -0.004, -0.010),
    creamTieCol
  );

  const evalBraidSpine = (t: number, out: THREE.Vector3) =>
    out.set(
      Math.pow(t, 1.35) * 0.052,
      -0.010 - t * 0.312,
      -0.016 - Math.sin(t * Math.PI * 0.65) * 0.066 - t * 0.135
    );

  const braidSegs = 28;
  const braidRadial = 6;
  const braidRingVerts = braidRadial + 1;
  const braidCenterTmp = new THREE.Vector3();
  const braidVertTmp = new THREE.Vector3();
  const braidColorDeep = new THREE.Color(hairDeepCol);
  const braidColorMid = new THREE.Color(hairMidCol);
  const braidColorWarm = new THREE.Color(hairWarmCol);

  for (let strand = 0; strand < 3; strand++) {
    const strandPts: THREE.Vector3[] = [];
    for (let s = 0; s <= 18; s++) {
      const t = s / 18;
      evalBraidSpine(t, braidCenterTmp);
      const w = THREE.MathUtils.lerp(1.0, 0.35, t);
      const phase = t * Math.PI * 2 * 4.2 + (strand * Math.PI * 2) / 3;
      strandPts.push(
        new THREE.Vector3(
          braidCenterTmp.x + Math.sin(phase) * 0.022 * w,
          braidCenterTmp.y,
          braidCenterTmp.z + Math.cos(phase) * 0.0115 * w
        )
      );
    }
    const strandCurve = new THREE.CatmullRomCurve3(strandPts);
    const strandGeo = new THREE.TubeGeometry(strandCurve, braidSegs, 0.0155, braidRadial, false);
    const sPos = strandGeo.getAttribute('position');
    for (let i = 0; i <= braidSegs; i++) {
      const u = i / braidSegs;
      strandCurve.getPointAt(u, braidCenterTmp);
      const wTaper = THREE.MathUtils.lerp(1.0, 0.38, u);
      for (let j = 0; j < braidRingVerts; j++) {
        const idx = i * braidRingVerts + j;
        braidVertTmp.fromBufferAttribute(sPos, idx).sub(braidCenterTmp);
        braidVertTmp.x *= wTaper;
        braidVertTmp.y *= wTaper;
        braidVertTmp.z *= wTaper * 0.86;
        braidVertTmp.add(braidCenterTmp);
        sPos.setXYZ(idx, braidVertTmp.x, braidVertTmp.y, braidVertTmp.z);
      }
    }
    strandGeo.computeVertexNormals();
    pigment(braidPivot, strandGeo, (_px, _py, _pz, nx, ny, nz) => {
      const outer = THREE.MathUtils.clamp(-nz * 0.5 + 0.5, 0, 1);
      const sunFacing = THREE.MathUtils.clamp(-nx * 0.35 + ny * 0.25 + 0.5, 0, 1);
      const col = braidColorDeep.clone().lerp(braidColorMid, outer * 0.85);
      return col.lerp(braidColorWarm, outer * sunFacing * 0.65);
    });
  }

  // Soft cream ribbon tie + trailing fluttering ribbon tails + tapered multi-lock tassel tip
  const tipPos = evalBraidSpine(1.0, new THREE.Vector3());
  const tipX = tipPos.x;
  const tipY = tipPos.y;
  const tipZ = tipPos.z;
  pigment(
    braidPivot,
    new THREE.TorusGeometry(0.015, 0.0055, 6, 14).rotateX(1.32).translate(tipX, tipY, tipZ),
    creamTieCol
  );
  for (const s of [-1, 1]) {
    pigment(
      braidPivot,
      tube(
        [
          [tipX, tipY, tipZ],
          [tipX + s * 0.022 + 0.015, tipY - 0.032, tipZ - 0.025],
          [tipX + s * 0.036 + 0.035, tipY - 0.072, tipZ - 0.042],
        ],
        0.0042,
        6,
        5
      ),
      creamTieCol
    );
  }
  for (let k = -1; k <= 1; k++) {
    pigment(
      braidPivot,
      lathe(
        [
          [0.0005, -0.095],
          [0.008, -0.052],
          [0.014, -0.018],
          [0.010, 0.000],
        ],
        10
      )
        .rotateZ(k * 0.14 + 0.12)
        .rotateX(0.22)
        .translate(tipX + k * 0.007, tipY, tipZ),
      k === 0 ? hairWarmCol : hairMidCol
    );
  }

  // ---------------------------------------------------------------------------
  // 5) WIDE-BRIMMED BRAIDED GOLDEN STRAW HAT (Expressive wave + warm impasto!)
  // ---------------------------------------------------------------------------
  const hatPivot = joint(headGroup, 'StrawHat', 0, 0.052, 0.006);
  hatPivot.rotation.set(0.14, 0.06, -0.08);

  const hatProfile = [
    new THREE.Vector2(0.000, 0.242),
    new THREE.Vector2(0.074, 0.238),
    new THREE.Vector2(0.134, 0.212),
    new THREE.Vector2(0.162, 0.166),
    new THREE.Vector2(0.170, 0.098),
    new THREE.Vector2(0.232, 0.092),
    new THREE.Vector2(0.305, 0.074),
    new THREE.Vector2(0.368, 0.052),
    new THREE.Vector2(0.412, 0.036),
    new THREE.Vector2(0.422, 0.028),
    new THREE.Vector2(0.405, 0.022),
  ];
  const hatGeo = new THREE.LatheGeometry(hatProfile, 48);
  const hatPos = hatGeo.attributes.position as THREE.BufferAttribute;
  const hatUv = hatGeo.attributes.uv as THREE.BufferAttribute;
  const hatColors = new Float32Array(hatPos.count * 3);
  const hatBrightCol = new THREE.Color('#F7E6AE');
  const hatMidCol = new THREE.Color('#EAD18A');
  const hatShadeCol = new THREE.Color('#C59B4E');
  const hatTmpCol = new THREE.Color();

  for (let i = 0; i < hatPos.count; i++) {
    const x = hatPos.getX(i);
    const y = hatPos.getY(i);
    const z = hatPos.getZ(i);
    const r = Math.hypot(x, z);
    const ang = Math.atan2(z, x);
    const brimFactor = THREE.MathUtils.clamp((r - 0.170) / 0.252, 0, 1);

    // Expressive organic pastoral brim wave + subtle woven edge wobble
    const wave =
      (Math.sin(ang * 2.0 + 0.55) * 0.042 +
        Math.cos(ang * 3.0 - 0.65) * 0.018 +
        Math.sin(ang * 5.0 + 1.1) * 0.005) *
      Math.pow(brimFactor, 1.38);
    const edgeWobble = 1.0 + Math.sin(ang * 5.0 + 0.3) * 0.018 * brimFactor;
    const nx = x * edgeWobble;
    const nz = z * edgeWobble;
    const ny = y + wave;

    hatPos.setXYZ(i, nx, ny, nz);
    hatUv.setXY(i, 0.5 + nx / 0.88, 0.5 + nz / 0.88);

    // Warm sunlit straw crest vs toasted amber crown-crease shadow
    const creaseDip = Math.exp(-Math.pow((r - 0.178) / 0.025, 2.0)) * 0.55;
    const waveSun = THREE.MathUtils.clamp((wave / 0.045) * 0.5 + 0.5, 0, 1);
    hatTmpCol.copy(hatMidCol).lerp(hatBrightCol, waveSun * 0.55 + (1 - brimFactor) * 0.25);
    hatTmpCol.lerp(hatShadeCol, creaseDip);
    hatTmpCol.toArray(hatColors, i * 3);
  }
  hatGeo.setAttribute('color', new THREE.BufferAttribute(hatColors, 3));
  hatGeo.computeVertexNormals();
  addSolidMesh(hatPivot, hatGeo, strawMat);

  // Pale sky-blue hatband (#75ADD6) + knot tail matching concept_atelier_v3
  pigment(
    hatPivot,
    new THREE.TorusGeometry(0.170, 0.016, 8, 36).rotateX(Math.PI * 0.5).translate(0, 0.102, 0),
    hatBandCol
  );
  pigment(hatPivot, oval(0.05, 0.102, -0.174, 0.022, 0.016, 0.012), hatBandCol);

  // Pin 240 flush tangential woven-straw oil strokes onto crown/brim (192) and pale-blue hatband (48)
  {
    const hPos = hatGeo.getAttribute('position') as THREE.BufferAttribute;
    const hNrm = hatGeo.getAttribute('normal') as THREE.BufferAttribute;
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const du = new THREE.Vector3();
    const dv = new THREE.Vector3();
    const strawHi = hexToSrgb3('#DFBE72');
    const strawMid = hexToSrgb3('#CCA758');
    const strawShd = hexToSrgb3('#B38E46');
    for (let k = 0; k < 192; k++) {
      const isCrown = k < 64;
      const uFrac = ((k + 0.25 + dabRand() * 0.5) / (isCrown ? 64 : 128) + (k % 7) * 0.13) % 1.0;
      const vFrac = isCrown ? 0.08 + dabRand() * 0.26 : 0.46 + dabRand() * 0.36;
      sampleGridSurface(hPos, hNrm, 48, 10, true, uFrac, vFrac, p, n, du, dv);
      if (n.y < -0.15) n.negate();
      const tx = du.x;
      const ty = du.y;
      const tz = du.z;
      const rDist = Math.hypot(p.x, p.z);
      const isCrease = Math.abs(rDist - 0.178) < 0.032;
      pinnedDabs.push({
        part: 'hat',
        lx: p.x,
        ly: p.y,
        lz: p.z,
        nx: n.x,
        ny: n.y,
        nz: n.z,
        dx: tx,
        dy: ty,
        dz: tz,
        uvX: 0,
        tHem: 0,
        across: isCrown ? 0.015 + dabRand() * 0.005 : 0.016 + dabRand() * 0.006,
        along: isCrown ? 0.044 + dabRand() * 0.020 : 0.052 + dabRand() * 0.026,
        height: 0.002,
        seed: dabRand() * 1000,
        mode: 0,
        c1: isCrease ? strawMid : p.y > 0.09 ? strawHi : strawMid,
        c2: strawShd,
      });
    }
    const bandHi = hexToSrgb3('#7BB2DA');
    const bandMid = hexToSrgb3('#6BA2CC');
    const bandShd = hexToSrgb3('#578BB6');
    for (let k = 0; k < 48; k++) {
      const a = (k / 48) * Math.PI * 2 + (dabRand() - 0.5) * 0.05;
      const r = 0.176;
      const py = 0.104 + (dabRand() - 0.5) * 0.008;
      const nx = Math.cos(a) * 0.96;
      const ny = 0.28;
      const nz = Math.sin(a) * 0.96;
      pinnedDabs.push({
        part: 'hat',
        lx: Math.cos(a) * r,
        ly: py,
        lz: Math.sin(a) * r,
        nx,
        ny,
        nz,
        dx: -Math.sin(a),
        dy: 0,
        dz: Math.cos(a),
        uvX: 0,
        tHem: 0,
        across: 0.013 + dabRand() * 0.004,
        along: 0.040 + dabRand() * 0.016,
        height: 0.002,
        seed: dabRand() * 1000,
        mode: 0,
        c1: k % 2 === 0 ? bandHi : bandMid,
        c2: bandShd,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 6) SCULPTED FLOWING CREAM-IVORY CLOAK (Deep drapery folds + double cerulean hem!)
  // ---------------------------------------------------------------------------
  const cloakUSegs = 64;
  const cloakVSegs = 32;
  const cloakCols = cloakUSegs + 1;
  const cloakVerts = cloakCols * (cloakVSegs + 1);
  const cloakPositions = new Float32Array(cloakVerts * 3);
  const cloakUvs = new Float32Array(cloakVerts * 2);
  const cloakColors = new Float32Array(cloakVerts * 3);
  const cloakFoldDepth = new Float32Array(cloakVerts);
  const cloakIndices: number[] = [];
  const cloakCrestCol = new THREE.Color('#FBF6EA');
  const cloakValleyCol = new THREE.Color('#A3B6CD');
  const cloakUnderGoldCol = new THREE.Color('#EFE6D4');
  const cloakTmpCol = new THREE.Color();

  // Wrap around shoulders from front-left (0.42 rad) around left (+x), back (-z) to back-right behind staff arm
  const thetaStart = 0.42;
  const thetaEnd = Math.PI * 1.46;

  for (let j = 0; j <= cloakVSegs; j++) {
    const t = j / cloakVSegs; // 0 = collar top, 1 = flaring lower hem
    for (let i = 0; i <= cloakUSegs; i++) {
      const uFrac = i / cloakUSegs;
      const theta = THREE.MathUtils.lerp(thetaStart, thetaEnd, uFrac);

      const frontLeftTaper = 1.0 - THREE.MathUtils.smoothstep(theta, thetaStart, 0.92);
      const backRightTaper = THREE.MathUtils.smoothstep(theta, Math.PI * 1.18, thetaEnd);
      const sideShorten = Math.max(frontLeftTaper * 0.25, backRightTaper * 0.48);

      const leftBackAlign = Math.max(0, Math.sin(theta - 0.35));
      const backAlign = Math.max(0, -Math.cos(theta));
      const wingWeight = Math.pow(leftBackAlign * 0.78 + backAlign * 0.38, 1.25);

      const collarR = 0.148 + (1.0 - Math.abs(Math.cos(theta))) * 0.022;
      const hemBaseR = THREE.MathUtils.lerp(0.41, 0.25, sideShorten);
      const flareR = THREE.MathUtils.lerp(collarR, hemBaseR, Math.pow(t, 0.72));

      const collarY = 1.116 - Math.cos(theta) * 0.012;
      const hemY = THREE.MathUtils.lerp(0.44, 0.72, sideShorten) + wingWeight * 0.095;
      const cowlDip = Math.sin(Math.min(1, t / 0.14) * Math.PI) * 0.014;
      const baseY = THREE.MathUtils.lerp(collarY, hemY, Math.pow(t, 0.90)) - cowlDip;

      // Sculpted deep asymmetrical cloth folds (crisp pinched valleys + broad pillowy sunlit ridges!)
      const rawWave = Math.sin(theta * 5.0 + t * 1.45) * 0.72 + Math.sin(theta * 11.0 - t * 0.9) * 0.28;
      const shapedFold = Math.sign(rawWave) * Math.pow(Math.abs(rawWave), 0.75);
      const pleatAmp = Math.pow(t, 0.95) * (0.056 * (1.0 - sideShorten * 0.45));
      const pleat = shapedFold * pleatAmp;

      // Sweeping wind-caught wing curve toward back-left (+x, -z) + upturned bottom curl
      const sweepCurve = Math.pow(t, 1.46) * wingWeight;
      const sweepX = sweepCurve * 0.38;
      const sweepZ = -sweepCurve * 0.22;
      const curlUp = t > 0.74 ? Math.pow((t - 0.74) / 0.26, 2.0) * wingWeight * 0.068 : 0;
      const curlOut = t > 0.76 ? Math.pow((t - 0.76) / 0.24, 2.0) * wingWeight * 0.055 : 0;

      const r = flareR + pleat + curlOut;
      const px = Math.sin(theta) * r + sweepX;
      const py = baseY + curlUp + shapedFold * 0.014 * t;
      const pz = Math.cos(theta) * r * 0.90 + sweepZ;

      const idx = j * cloakCols + i;
      cloakPositions[idx * 3 + 0] = px;
      cloakPositions[idx * 3 + 1] = py;
      cloakPositions[idx * 3 + 2] = pz;

      // uv.y = 1 at collar -> 0 at hem so bank.cloakAlbedo (flipY=true) traces double cerulean stripes along bottom hem!
      cloakUvs[idx * 2 + 0] = uFrac * 2.0;
      cloakUvs[idx * 2 + 1] = 1.0 - t;
      cloakFoldDepth[idx] = shapedFold;

      // Crisp cobalt-periwinkle valley shadows + subtle warm golden curl bounce (preserve cerulean hem bands)
      const stripePreserve = t > 0.82 ? 0.45 : 1.0;
      const foldShadow = THREE.MathUtils.clamp(-shapedFold, 0, 1) * Math.pow(t, 0.50) * 0.78 * stripePreserve;
      const collarShadow = Math.exp(-Math.pow((t - 0.06) / 0.05, 2.0)) * 0.32;
      cloakTmpCol.copy(cloakCrestCol).lerp(cloakValleyCol, Math.min(0.82, foldShadow + collarShadow));
      if (t > 0.78 && shapedFold > 0.1) {
        cloakTmpCol.lerp(cloakUnderGoldCol, (t - 0.78) * 1.4 * shapedFold * 0.45);
      }
      cloakTmpCol.toArray(cloakColors, idx * 3);
    }
  }

  for (let j = 0; j < cloakVSegs; j++) {
    for (let i = 0; i < cloakUSegs; i++) {
      const a = j * cloakCols + i;
      const b = a + 1;
      const c = a + cloakCols;
      const d = c + 1;
      cloakIndices.push(a, c, b, b, c, d);
    }
  }

  const cloakGeo = new THREE.BufferGeometry();
  cloakGeo.setAttribute('position', new THREE.BufferAttribute(cloakPositions, 3));
  cloakGeo.setAttribute('uv', new THREE.BufferAttribute(cloakUvs, 2));
  cloakGeo.setAttribute('color', new THREE.BufferAttribute(cloakColors, 3));
  cloakGeo.setAttribute('aFoldDepth', new THREE.BufferAttribute(cloakFoldDepth, 1));
  cloakGeo.setIndex(cloakIndices);
  cloakGeo.computeVertexNormals();
  addSolidMesh(bodyRig, cloakGeo, cloakMat);

  // Pin 780 dynamic wind-synced elongated drapery brushstrokes onto the cloak body (640) & twin powder-sky-blue hem bands (140)
  {
    const cPos = cloakGeo.getAttribute('position') as THREE.BufferAttribute;
    const cNrm = cloakGeo.getAttribute('normal') as THREE.BufferAttribute;
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const du = new THREE.Vector3();
    const dv = new THREE.Vector3();
    const cloakHi = hexToSrgb3('#FAF4E6');
    const cloakMid = hexToSrgb3('#EDE4CE');
    const cloakSlate = hexToSrgb3('#A8BAD0');
    const bandHi = hexToSrgb3('#78B2DC');
    const bandMid = hexToSrgb3('#6CA8D4');
    const bandShd = hexToSrgb3('#5E98C6');

    const uGrid = 40;
    const vGrid = 16;
    for (let g = 0; g < 640; g++) {
      const gu = g % uGrid;
      const gv = Math.floor(g / uGrid);
      const uFrac = THREE.MathUtils.clamp((gu + 0.18 + dabRand() * 0.64) / uGrid, 0.02, 0.98);
      const tHem = THREE.MathUtils.clamp(0.035 + ((gv + 0.15 + dabRand() * 0.70) / vGrid) * 0.805, 0.035, 0.842);
      sampleGridSurface(cPos, cNrm, cloakUSegs, cloakVSegs, false, uFrac, tHem, p, n, du, dv);
      const fi = uFrac * cloakUSegs;
      const fj = tHem * cloakVSegs;
      const i0 = Math.min(cloakUSegs - 1, Math.floor(fi));
      const j0 = Math.min(cloakVSegs - 1, Math.floor(fj));
      const foldVal = cloakFoldDepth[j0 * cloakCols + i0];
      const inValley = foldVal < -0.18;
      pinnedDabs.push({
        part: 'cloak',
        lx: p.x,
        ly: p.y,
        lz: p.z,
        nx: n.x,
        ny: n.y,
        nz: n.z,
        dx: dv.x + du.x * (dabRand() - 0.5) * 0.14,
        dy: dv.y + du.y * (dabRand() - 0.5) * 0.14,
        dz: dv.z + du.z * (dabRand() - 0.5) * 0.14,
        uvX: uFrac * 2.0,
        tHem,
        across: 0.030 + dabRand() * 0.014,
        along: 0.086 + dabRand() * 0.048,
        height: 0.0022 + dabRand() * 0.0010,
        seed: dabRand() * 1000,
        mode: 1,
        c1: inValley ? cloakMid : cloakHi,
        c2: inValley ? cloakSlate : cloakMid,
      });
    }

    // Twin crisp powder-sky-blue hem bands (55 upper, 25 ivory spacer, 60 lower = 140 dabs)
    for (let k = 0; k < 140; k++) {
      const uFrac = THREE.MathUtils.clamp((k + 0.2 + dabRand() * 0.6) / 140, 0.015, 0.985);
      let tHem: number;
      let isSpacer = false;
      if (k < 55) {
        tHem = 0.854 + dabRand() * 0.020;
      } else if (k < 80) {
        tHem = 0.880 + dabRand() * 0.016;
        isSpacer = true;
      } else {
        tHem = 0.905 + dabRand() * 0.047;
      }
      sampleGridSurface(cPos, cNrm, cloakUSegs, cloakVSegs, false, uFrac, tHem, p, n, du, dv);
      pinnedDabs.push({
        part: 'cloak',
        lx: p.x,
        ly: p.y,
        lz: p.z,
        nx: n.x,
        ny: n.y,
        nz: n.z,
        dx: du.x,
        dy: du.y,
        dz: du.z,
        uvX: uFrac * 2.0,
        tHem,
        across: isSpacer ? 0.014 + dabRand() * 0.004 : 0.017 + dabRand() * 0.005,
        along: 0.070 + dabRand() * 0.042,
        height: 0.0024 + dabRand() * 0.0010,
        seed: dabRand() * 1000,
        mode: 2,
        c1: isSpacer ? cloakHi : k % 2 === 0 ? bandHi : bandMid,
        c2: isSpacer ? cloakMid : bandShd,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 7) ARMS (Terracotta sleeves) + GNARLED SHEPHERD'S CROOK STAFF + HANGING LANTERN
  // ---------------------------------------------------------------------------
  function buildArm(side: number) {
    const shoulder = joint(bodyRig, side > 0 ? 'LeftArm' : 'RightArm', side * 0.156, 1.02, 0.015);
    if (side < 0) {
      shoulder.rotation.set(-0.36, 0, -0.18);
    }
    pigment(shoulder, oval(side * 0.034, -0.088, 0.008, 0.068, 0.112, 0.068), tunicCol);
    pigment(
      shoulder,
      tube(
        [
          [side * 0.048, -0.140, 0.012],
          [side * 0.076, -0.214, 0.028],
          [side * 0.102, -0.278, 0.044],
        ],
        0.046,
        10,
        7
      ),
      tunicCol
    );
    pigment(shoulder, oval(side * 0.104, -0.282, 0.045, 0.042, 0.022, 0.042), sleeveCuffCol);
    pigment(shoulder, oval(side * 0.108, -0.306, 0.050, 0.035, 0.042, 0.036), skinCol);
    return shoulder;
  }

  const leftArm = buildArm(1);
  const rightArm = buildArm(-1);

  // Pin 30 impasto oil dabs onto the sleeves & cuffs (24 right sleeve holding crook, 6 left sleeve)
  {
    const slvHi = hexToSrgb3('#FAF4E6');
    const slvMid = hexToSrgb3('#EFE6D4');
    const slvShd = hexToSrgb3('#B8CAE0');
    const cuffHi = hexToSrgb3('#7EB4DC');
    const cuffShd = hexToSrgb3('#5289B8');
    for (let k = 0; k < 30; k++) {
      const isRight = k < 24;
      const side = isRight ? -1 : 1;
      const isCuff = isRight && k >= 18;
      const a = (k / (isRight ? 18 : 6)) * Math.PI * 2 + dabRand() * 0.5;
      const t = isCuff ? 0.94 : dabRand() * 0.86;
      const r = THREE.MathUtils.lerp(0.064, 0.046, t);
      const px = side * (0.036 + t * 0.068) + Math.cos(a) * r;
      const py = -0.08 - t * 0.20;
      const pz = 0.010 + t * 0.035 + Math.sin(a) * r;
      pinnedDabs.push({
        part: isRight ? 'rightArm' : 'leftArm',
        lx: px,
        ly: py,
        lz: pz,
        nx: Math.cos(a),
        ny: 0.15,
        nz: Math.sin(a),
        dx: side * 0.28,
        dy: -0.95,
        dz: 0.12,
        uvX: 0,
        tHem: 0,
        across: isCuff ? 0.018 : 0.024 + dabRand() * 0.010,
        along: isCuff ? 0.044 : 0.056 + dabRand() * 0.028,
        height: 0.005 + dabRand() * 0.003,
        seed: dabRand() * 1000,
        mode: 0,
        c1: isCuff ? cuffHi : k % 2 === 0 ? slvHi : slvMid,
        c2: isCuff ? cuffShd : slvShd,
      });
    }
  }

  // Tall gnarled dark-walnut shepherd's crook staff held in the right hand!
  const staffBone = joint(rightArm, 'StaffGrip', -0.108, -0.306, 0.050);
  staffBone.rotation.set(0.44, -0.08, 0.28);

  const staffCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.000, -0.73, 0.000),
    new THREE.Vector3(-0.018, -0.44, 0.012),
    new THREE.Vector3(0.008, -0.16, -0.006),
    new THREE.Vector3(0.000, 0.00, 0.000),
    new THREE.Vector3(0.020, 0.28, 0.012),
    new THREE.Vector3(-0.010, 0.56, 0.018),
    new THREE.Vector3(-0.024, 0.76, 0.015),
    new THREE.Vector3(-0.095, 0.900, 0.006),
    new THREE.Vector3(-0.205, 0.892, 0.000),
    new THREE.Vector3(-0.268, 0.810, -0.006),
    new THREE.Vector3(-0.236, 0.738, -0.010),
  ]);

  const staffTubularSegs = 46;
  const staffRadialSegs = 9;
  const staffGeo = new THREE.TubeGeometry(staffCurve, staffTubularSegs, 0.029, staffRadialSegs, false);
  const stPos = staffGeo.getAttribute('position');
  const stUv = staffGeo.getAttribute('uv');
  const ringVerts = staffRadialSegs + 1;
  const ringCenter = new THREE.Vector3();
  const vertVec = new THREE.Vector3();

  for (let i = 0; i <= staffTubularSegs; i++) {
    const u = i / staffTubularSegs;
    staffCurve.getPointAt(u, ringCenter);
    // Substantial gnarled shaft swelling at knots & crook arch, sturdy rounded hook tip (no thin wire!)
    const taper =
      u > 0.82
        ? THREE.MathUtils.lerp(1.06, 0.78, (u - 0.82) / 0.18)
        : u > 0.68
        ? THREE.MathUtils.lerp(0.95, 1.14, (u - 0.68) / 0.14)
        : 1.08 - u * 0.14;
    const burl =
      1.0 +
      0.24 * Math.exp(-Math.pow((u - 0.56) * 14.0, 2.0)) +
      0.20 * Math.exp(-Math.pow((u - 0.73) * 16.0, 2.0)) +
      0.16 * Math.exp(-Math.pow((u - 0.22) * 12.0, 2.0));

    for (let j = 0; j < ringVerts; j++) {
      const idx = i * ringVerts + j;
      const vFrac = j / staffRadialSegs;
      const ang = vFrac * Math.PI * 2;
      vertVec.fromBufferAttribute(stPos, idx).sub(ringCenter);
      const gnarl = 1.0 + 0.18 * Math.sin(u * 23.0 + ang * 2.0) + 0.11 * Math.cos(u * 37.0 - ang * 3.0);
      vertVec.multiplyScalar(taper * burl * gnarl).add(ringCenter);
      stPos.setXYZ(idx, vertVec.x, vertVec.y, vertVec.z);
      stUv.setXY(idx, vFrac * 1.5, u * 4.5);
    }
  }
  staffGeo.computeVertexNormals();
  addSolidMesh(staffBone, staffGeo, woodMat);

  // Plumb-gravity hanging lantern bone suspended from the tip of the shepherd's crook hook!
  const lanternBone = joint(staffBone, 'HangingLantern', -0.236, 0.738, -0.010);
  const lanternParentQuat = new THREE.Quaternion();
  const lanternSwingQuat = new THREE.Quaternion();
  const lanternSwingEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  lanternParentQuat.copy(rightArm.quaternion).multiply(staffBone.quaternion);
  lanternBone.quaternion.copy(lanternParentQuat).invert();

  // Short dark-iron suspension chain (3 interlocking links) + faceted wrought-iron housing (#2C353D)
  for (let c = 0; c < 3; c++) {
    pigment(
      lanternBone,
      new THREE.TorusGeometry(0.011, 0.0032, 6, 12)
        .rotateY(c % 2 === 0 ? 0 : Math.PI * 0.5)
        .translate(0, -0.011 - c * 0.018, 0),
      ironCol
    );
  }
  pigment(
    lanternBone,
    lathe(
      [
        [0.012, -0.060],
        [0.022, -0.070],
        [0.050, -0.088],
        [0.072, -0.104],
        [0.062, -0.108],
      ],
      6
    ),
    ironCol
  );
  for (let s = 0; s < 6; s++) {
    const a = (s / 6) * Math.PI * 2;
    pigment(
      lanternBone,
      tube(
        [
          [Math.cos(a) * 0.061, -0.104, Math.sin(a) * 0.061],
          [Math.cos(a) * 0.064, -0.168, Math.sin(a) * 0.064],
          [Math.cos(a) * 0.047, -0.242, Math.sin(a) * 0.047],
        ],
        0.0052,
        4,
        5
      ),
      ironCol
    );
  }
  pigment(
    lanternBone,
    lathe(
      [
        [0.002, -0.296],
        [0.014, -0.272],
        [0.042, -0.252],
        [0.053, -0.240],
        [0.044, -0.236],
      ],
      6
    ),
    ironCol
  );

  // Merge skinned character + wrought-iron lantern frame into ONE SkinnedMesh draw call!
  const paintedGeo = mergeSculptedParts(paintedParts);
  geos.push(paintedGeo);
  const figure = new THREE.SkinnedMesh(paintedGeo, paintMat);
  figure.name = 'StrawHatTravelerFigure';
  bodyRig.add(figure);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  figure.bind(skeleton);
  figure.computeBoundingSphere();
  figure.castShadow = figure.receiveShadow = true;
  figure.frustumCulled = false;

  // Unified Lantern Glow Draw Call: additive halo + HDR honey-amber glass + hot flame core (Premultiplied CustomBlending = 1 DC!)
  const haloPartGeo = new THREE.PlaneGeometry(0.62, 0.62).toNonIndexed();
  const haloKind = new Float32Array(haloPartGeo.getAttribute('position').count);
  haloKind.fill(2.0);
  haloPartGeo.setAttribute('aKind', new THREE.BufferAttribute(haloKind, 1));

  const glassGeo = new THREE.CylinderGeometry(0.055, 0.041, 0.132, 6, 1, false)
    .translate(0, -0.172, 0)
    .toNonIndexed();
  const glassKind = new Float32Array(glassGeo.getAttribute('position').count);
  glassKind.fill(0.0);
  glassGeo.setAttribute('aKind', new THREE.BufferAttribute(glassKind, 1));

  const flameGeo = lathe(
    [
      [0.000, -0.028],
      [0.016, -0.015],
      [0.018, 0.004],
      [0.010, 0.025],
      [0.000, 0.046],
    ],
    12
  )
    .translate(0, -0.176, 0)
    .toNonIndexed();
  const flameKind = new Float32Array(flameGeo.getAttribute('position').count);
  flameKind.fill(1.0);
  flameGeo.setAttribute('aKind', new THREE.BufferAttribute(flameKind, 1));

  const lanternGlowGeo = mergeSculptedParts([haloPartGeo, glassGeo, flameGeo]);
  const lanternGlowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uTime: WORLD_ATMO_UNIFORMS.uTime,
      uGlassColor: { value: new THREE.Color(2.25, 0.72, 0.09) },
      uFlameColor: { value: new THREE.Color(2.85, 1.90, 0.55) },
    },
    vertexShader: `
      attribute float aKind;
      varying float vKind;
      varying vec2 vUv;
      varying vec3 vViewNorm;
      void main() {
        vKind = aKind;
        vUv = uv;
        vViewNorm = normalize(normalMatrix * normal);
        if (aKind > 1.5) {
          vec4 mv = modelViewMatrix * vec4(0.0, -0.174, 0.0, 1.0);
          mv.xy += position.xy;
          gl_Position = projectionMatrix * mv;
        } else {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uGlassColor;
      uniform vec3 uFlameColor;
      varying float vKind;
      varying vec2 vUv;
      varying vec3 vViewNorm;
      void main() {
        float flicker = 0.94 + 0.06 * sin(uTime * 11.2 + sin(uTime * 6.7));
        if (vKind > 1.5) {
          // Pure additive honey-amber radial glow (alpha = 0 with One, OneMinusSrcAlpha)
          float d = length(vUv - 0.5) * 2.0;
          float core = exp(-d * d * 6.5);
          float aura = 1.0 - smoothstep(0.05, 1.0, d);
          float pulse = 0.94 + 0.06 * sin(uTime * 8.4);
          vec3 warmGlow = (vec3(1.45, 0.44, 0.05) * core * 0.72 + vec3(1.15, 0.30, 0.03) * aura * aura * 0.52) * pulse;
          gl_FragColor = vec4(warmGlow, 0.0);
        } else if (vKind > 0.5) {
          gl_FragColor = vec4(uFlameColor * flicker, 1.0);
        } else {
          float fres = pow(1.0 - abs(vViewNorm.z), 1.4);
          float alpha = 0.84;
          vec3 col = mix(uGlassColor * 1.08, uGlassColor * 0.82, fres) * flicker;
          gl_FragColor = vec4(col * alpha, alpha);
        }
      }
    `,
  });
  geos.push(lanternGlowGeo);
  mats.push(lanternGlowMat);
  const lanternGlowMesh = new THREE.Mesh(lanternGlowGeo, lanternGlowMat);
  lanternGlowMesh.renderOrder = 7;
  lanternBone.add(lanternGlowMesh);

  // Gentle warm honey PointLight keeping bridge flagstones calm travertine
  const lanternLight = new THREE.PointLight('#FFD296', 1.85, 5.2, 1.55);
  lanternLight.position.set(0, -0.174, 0);
  lanternBone.add(lanternLight);

  // ---------------------------------------------------------------------------
  // 7B) DYNAMIC WORLD-PINNED OIL-DAB LAYER (1,200 impasto dabs, Blendi pins.js style!)
  // ---------------------------------------------------------------------------
  const dabCount = pinnedDabs.length; // exactly 1,200 dabs
  const dabPosArr = new Float32Array(dabCount * 3);
  const dabNrmArr = new Float32Array(dabCount * 3);
  const dabDirArr = new Float32Array(dabCount * 3);
  const dabDataArr = new Float32Array(dabCount * 4);
  const dabCol1Arr = new Float32Array(dabCount * 3);
  const dabCol2Arr = new Float32Array(dabCount * 3);
  const dabMoreArr = new Float32Array(dabCount * 2); // [height, mode]

  for (let i = 0; i < dabCount; i++) {
    const d = pinnedDabs[i];
    dabDataArr[i * 4 + 0] = d.seed;
    dabDataArr[i * 4 + 1] = d.across;
    dabDataArr[i * 4 + 2] = d.along;
    dabDataArr[i * 4 + 3] = d.mode;
    dabCol1Arr[i * 3 + 0] = d.c1[0];
    dabCol1Arr[i * 3 + 1] = d.c1[1];
    dabCol1Arr[i * 3 + 2] = d.c1[2];
    dabCol2Arr[i * 3 + 0] = d.c2[0];
    dabCol2Arr[i * 3 + 1] = d.c2[1];
    dabCol2Arr[i * 3 + 2] = d.c2[2];
    dabMoreArr[i * 2 + 0] = d.height;
    dabMoreArr[i * 2 + 1] = d.mode;
  }

  const travelerOilDabs = createOilDabMesh(
    dabCount,
    {
      aPos: [dabPosArr, 3],
      aNrm: [dabNrmArr, 3],
      aDir: [dabDirArr, 3],
      aData: [dabDataArr, 4],
      aCol1: [dabCol1Arr, 3],
      aCol2: [dabCol2Arr, 3],
      aMore: [dabMoreArr, 2],
    },
    {
      name: 'TravelerOilDabs',
      dynamic: true,
      allowThinning: false,
      impastoScale: 0.28,
      linearGain: 0.85,
      minPx: [2.0, 3.5],
      maxPx: [68, 120],
      cells: [0, 4],
      order: RENDER_ORDER.EXTERIOR_OPAQUE,
      head: /* glsl */ `
        in vec3 aPos;
        in vec3 aNrm;
        in vec3 aDir;
        in vec4 aData;
        in vec3 aCol1;
        in vec3 aCol2;
        in vec2 aMore;
      `,
      body: /* glsl */ `
        void makeDab(inout Dab d) {
          vec3 Nn = normalize(aNrm);
          vec3 viewVec = normalize(cameraPosition - aPos);
          float vDot = dot(Nn, viewVec);
          if (aMore.y < 0.5) {
            if (vDot < -0.10) {
              d.alive = 0.0;
              return;
            }
          } else if (vDot < 0.0) {
            Nn = -Nn;
          }
          vec4 r = hash4(aData.x);
          float ndl = dot(Nn, uSunDir);
          float skyLift = max(Nn.y, 0.0) * 0.16;
          float lit = clamp(ndl * 0.44 + 0.56 + skyLift, 0.0, 1.0);
          vec3 cHi = mix(aCol1, min(aCol1 * 1.02 + vec3(0.005), vec3(0.98)), 0.5);
          vec3 c = paint3(cHi, aCol1, aCol2, lit, r.x);
          float lamp = lampAt(aPos, Nn);
          c += uLampCol * lamp * 0.14;
          c = jitterPigment(c, r.yzw, 0.08);
          vec3 c2 = jitterPigment(mix(aCol1, aCol2, 0.22), r.wxy, 0.08);
          d.pos = aPos;
          d.nrm = Nn;
          d.dir = aDir;
          d.size = aData.yz;
          d.c1 = hazedPigment(c, aPos, 0.72);
          d.c2 = hazedPigment(c2, aPos, 0.72);
          d.seed = aData.x;
          d.lift = 0.02;
          d.lie = 1.0;
          d.height = aMore.x;
        }
      `,
    }
  );
  travelerOilDabs.castShadow = false;
  travelerOilDabs.receiveShadow = false;
  root.add(travelerOilDabs);
  geos.push(travelerOilDabs.geometry);
  mats.push(travelerOilDabs.material as THREE.Material);

  const dabPosAttr = travelerOilDabs.geometry.getAttribute('aPos') as THREE.InstancedBufferAttribute;
  const dabNrmAttr = travelerOilDabs.geometry.getAttribute('aNrm') as THREE.InstancedBufferAttribute;
  const dabDirAttr = travelerOilDabs.geometry.getAttribute('aDir') as THREE.InstancedBufferAttribute;
  const bodyNormMat3 = new THREE.Matrix3();
  const hatNormMat3 = new THREE.Matrix3();
  const leftArmNormMat3 = new THREE.Matrix3();
  const rightArmNormMat3 = new THREE.Matrix3();
  const lanternWorldPos = new THREE.Vector3();

  function syncPinnedDabsAndSharedUniforms(elapsedVal: number): void {
    root.updateMatrixWorld(true);
    bodyNormMat3.getNormalMatrix(bodyRig.matrixWorld);
    hatNormMat3.getNormalMatrix(hatPivot.matrixWorld);
    leftArmNormMat3.getNormalMatrix(leftArm.matrixWorld);
    rightArmNormMat3.getNormalMatrix(rightArm.matrixWorld);

    const bodyM = bodyRig.matrixWorld.elements;
    const hatM = hatPivot.matrixWorld.elements;
    const leftM = leftArm.matrixWorld.elements;
    const rightM = rightArm.matrixWorld.elements;

    const bodyN = bodyNormMat3.elements;
    const hatN = hatNormMat3.elements;
    const leftN = leftArmNormMat3.elements;
    const rightN = rightArmNormMat3.elements;

    const cSpeed = cloakSpeedUniform.value;
    const waveAmp = 0.022 + 0.032 * cSpeed;
    const waveFreqT = 3.1 + cSpeed * 3.3;

    for (let i = 0; i < dabCount; i++) {
      const d = pinnedDabs[i];
      let px = d.lx;
      let py = d.ly;
      let pz = d.lz;

      let wm = bodyM;
      let nm = bodyN;
      if (d.part === 'cloak') {
        const w = d.tHem * d.tHem;
        const phase = d.uvX * 6.283185 - elapsedVal * waveFreqT + d.tHem * 2.6;
        px += w * (0.018 + 0.030 * cSpeed) * Math.cos(phase * 0.85);
        py += w * waveAmp * Math.sin(phase);
        pz += w * (0.016 + 0.028 * cSpeed) * Math.sin(phase * 0.90 + 0.7) - w * 0.095 * cSpeed;
      } else if (d.part === 'hat') {
        wm = hatM;
        nm = hatN;
      } else if (d.part === 'leftArm') {
        wm = leftM;
        nm = leftN;
      } else if (d.part === 'rightArm') {
        wm = rightM;
        nm = rightN;
      }

      const i3 = i * 3;
      dabPosArr[i3 + 0] = wm[0] * px + wm[4] * py + wm[8] * pz + wm[12];
      dabPosArr[i3 + 1] = wm[1] * px + wm[5] * py + wm[9] * pz + wm[13];
      dabPosArr[i3 + 2] = wm[2] * px + wm[6] * py + wm[10] * pz + wm[14];

      const wnx = nm[0] * d.nx + nm[3] * d.ny + nm[6] * d.nz;
      const wny = nm[1] * d.nx + nm[4] * d.ny + nm[7] * d.nz;
      const wnz = nm[2] * d.nx + nm[5] * d.ny + nm[8] * d.nz;
      const nInv = 1 / Math.max(1e-6, Math.hypot(wnx, wny, wnz));
      dabNrmArr[i3 + 0] = wnx * nInv;
      dabNrmArr[i3 + 1] = wny * nInv;
      dabNrmArr[i3 + 2] = wnz * nInv;

      const wdx = wm[0] * d.dx + wm[4] * d.dy + wm[8] * d.dz;
      const wdy = wm[1] * d.dx + wm[5] * d.dy + wm[9] * d.dz;
      const wdz = wm[2] * d.dx + wm[6] * d.dy + wm[10] * d.dz;
      const dInv = 1 / Math.max(1e-6, Math.hypot(wdx, wdy, wdz));
      dabDirArr[i3 + 0] = wdx * dInv;
      dabDirArr[i3 + 1] = wdy * dInv;
      dabDirArr[i3 + 2] = wdz * dInv;
    }

    dabPosAttr.needsUpdate = true;
    dabNrmAttr.needsUpdate = true;
    dabDirAttr.needsUpdate = true;

    WORLD_ATMO_UNIFORMS.uTravelerPos.value.copy(root.position);
    OIL_DAB_SHARED.uTravelerPos.value.copy(root.position);
    lanternLight.getWorldPosition(lanternWorldPos);
    OIL_DAB_SHARED.uLamp.value.set(lanternWorldPos.x, lanternWorldPos.y, lanternWorldPos.z, 0.85);
  }

  // ---------------------------------------------------------------------------
  // 8) SOFT COOL-SLATE CONTACT AO SHADOW & FOOTSTEP CLOUD-DUST PUFFS
  // ---------------------------------------------------------------------------
  const footAoGeo = new THREE.PlaneGeometry(0.95, 0.95);
  footAoGeo.rotateX(-Math.PI * 0.5);
  const footAoMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uJumpFade: { value: 1.0 } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform float uJumpFade;
      varying vec2 vUv;
      void main() {
        float d = length((vUv - 0.5) * 2.0);
        float a = (1.0 - smoothstep(0.12, 1.0, d)) * 0.42 * uJumpFade;
        gl_FragColor = vec4(pow(max(vec3(0.20, 0.27, 0.40), vec3(0.0)), vec3(2.2)), a);
      }
    `,
  });
  geos.push(footAoGeo);
  mats.push(footAoMat);
  const footAo = new THREE.Mesh(footAoGeo, footAoMat);
  footAo.position.set(0, 0.025, 0.02);
  footAo.renderOrder = 2;
  root.add(footAo);

  const puffCount = 24;
  const puffGeo = new THREE.SphereGeometry(0.11, 8, 6);
  const puffMat = new THREE.MeshBasicMaterial({
    color: '#FFF5E0',
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  geos.push(puffGeo);
  mats.push(puffMat);

  const puffInst = new THREE.InstancedMesh(puffGeo, puffMat, puffCount);
  puffInst.frustumCulled = false;
  puffInst.renderOrder = 5;
  puffInst.visible = false;

  interface DustPuff {
    active: boolean;
    age: number;
    maxAge: number;
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    baseScale: number;
  }
  const puffs: DustPuff[] = Array.from({ length: puffCount }, () => ({
    active: false,
    age: 0,
    maxAge: 0.45,
    pos: new THREE.Vector3(0, -99, 0),
    vel: new THREE.Vector3(),
    baseScale: 0.6,
  }));
  let nextPuff = 0;
  const puffDummy = new THREE.Object3D();
  for (let i = 0; i < puffCount; i++) {
    puffDummy.position.set(0, -99, 0);
    puffDummy.scale.setScalar(0.001);
    puffDummy.updateMatrix();
    puffInst.setMatrixAt(i, puffDummy.matrix);
  }
  puffInst.instanceMatrix.needsUpdate = true;
  root.add(puffInst);

  const invRootMat = new THREE.Matrix4();
  const localPuffPos = new THREE.Vector3();

  const spawnDust = (worldX: number, worldY: number, worldZ: number, burst = 1, radius = 0.08) => {
    for (let k = 0; k < burst; k++) {
      const p = puffs[nextPuff];
      nextPuff = (nextPuff + 1) % puffCount;
      const a = Math.random() * Math.PI * 2;
      p.active = true;
      p.age = 0;
      p.maxAge = 0.36 + Math.random() * 0.22;
      p.pos.set(worldX + Math.cos(a) * radius, worldY + 0.05, worldZ + Math.sin(a) * radius);
      p.vel.set(
        Math.cos(a) * (0.45 + Math.random() * 0.45),
        0.55 + Math.random() * 0.45,
        Math.sin(a) * (0.45 + Math.random() * 0.45)
      );
      p.baseScale = 0.55 + Math.random() * 0.48;
    }
    puffInst.visible = true;
  };

  // ---------------------------------------------------------------------------
  // 9) LOCOMOTION & SECONDARY SPRING PHYSICS (Hat, Braid & Lantern Pendulum!)
  // ---------------------------------------------------------------------------
  let walkTarget: THREE.Vector3 | null = null;
  let arrivalCb: (() => void) | null = null;
  const manualVel = new THREE.Vector2(0, 0);
  let sprinting = false;
  let curiosityTarget: THREE.Vector3 | null = null;

  const velocity = new THREE.Vector3(0, 0, 0);
  let prevVx = 0;
  let prevVz = 0;
  let jumpY = 0;
  let jumpVy = 0;
  let isAirborne = false;
  let squashVal = 0;
  let squashVel = 0;

  let walkPhase = 0;
  let prevStepSign = 1;
  let speedNorm = 0;
  let bankRoll = 0;
  let headYawCurrent = 0;

  // Straw hat bounce spring
  let hatBounceY = 0;
  let hatBounceVy = 0;
  let hatPitch = 0.14;

  // Hanging lantern 2-axis pendulum spring
  let lanternSwingX = 0;
  let lanternSwingVx = 0;
  let lanternSwingZ = 0;
  let lanternSwingVz = 0;

  // Apply relaxed mid-stride pose on initial frame (matches Ref 0 & 05_traveler_bridge!)
  leftLeg.hip.rotation.set(-0.16, 0.10, 0.04);
  leftLeg.knee.rotation.set(0.14, 0, 0);
  rightLeg.hip.rotation.set(0.16, -0.08, -0.04);
  rightLeg.knee.rotation.set(0.22, 0, 0);
  syncPinnedDabsAndSharedUniforms(0);

  const baseWalkSpeed = 4.95;
  const sprintSpeed = 6.65;
  const tmpDir = new THREE.Vector3();

  return {
    root,
    position: root.position,
    walkTo: (target, onArrived) => {
      walkTarget = target.clone();
      walkTarget.y = 0.05;
      arrivalCb = onArrived ?? null;
    },
    setVelocityInput: (vx, vz) => {
      manualVel.set(vx, vz);
      if (Math.hypot(vx, vz) > 0.05) {
        walkTarget = null;
        arrivalCb = null;
      }
    },
    setSprinting: (flag) => {
      sprinting = flag;
    },
    setCuriosityTarget: (target) => {
      curiosityTarget = target ? target.clone() : null;
    },
    jump: () => {
      if (!isAirborne) {
        isAirborne = true;
        jumpVy = 5.15;
        squashVal = 0.22;
        hatBounceVy += 1.65;
        lanternSwingVx += 1.15;
        spawnDust(root.position.x, root.position.y, root.position.z, 5, 0.14);
      }
    },
    facePoint: (target) => {
      const dx = target.x - root.position.x;
      const dz = target.z - root.position.z;
      if (dx * dx + dz * dz > 0.01) {
        root.rotation.y = Math.atan2(dx, dz);
      }
    },
    getVelocity: () => velocity,
    isMoving: () => Math.hypot(velocity.x, velocity.z) > 0.25 || isAirborne,
    update: (dt, elapsed, clampPos) => {
      const safeDt = Math.min(Math.max(dt, 0.0001), 0.05);

      // A) Compute desired velocity
      let desiredVx = 0;
      let desiredVz = 0;
      const maxSpd = sprinting ? sprintSpeed : baseWalkSpeed;

      if (manualVel.lengthSq() > 0.01) {
        const rawLen = manualVel.length();
        const len = Math.min(1, rawLen);
        desiredVx = (manualVel.x / rawLen) * len * maxSpd;
        desiredVz = (manualVel.y / rawLen) * len * maxSpd;
      } else if (walkTarget) {
        tmpDir.subVectors(walkTarget, root.position);
        tmpDir.y = 0;
        const dist = tmpDir.length();
        if (dist < 0.24) {
          walkTarget = null;
          squashVel -= 2.2;
          lanternSwingVx -= 1.45;
          const cb = arrivalCb;
          arrivalCb = null;
          cb?.();
        } else {
          const targetSpd = dist > 4.2 ? sprintSpeed * 0.92 : Math.min(baseWalkSpeed, Math.max(2.1, dist * 3.8));
          tmpDir.normalize();
          desiredVx = tmpDir.x * targetSpd;
          desiredVz = tmpDir.z * targetSpd;
        }
      }

      const hasInput = Math.hypot(desiredVx, desiredVz) > 0.1;
      const accelRate = hasInput ? 26.0 : 20.0;
      const aVel = 1 - Math.exp(-safeDt * accelRate);
      velocity.x = THREE.MathUtils.lerp(velocity.x, desiredVx, aVel);
      velocity.z = THREE.MathUtils.lerp(velocity.z, desiredVz, aVel);

      // World horizontal acceleration for lantern pendulum inertia
      const worldAccX = (velocity.x - prevVx) / safeDt;
      const worldAccZ = (velocity.z - prevVz) / safeDt;
      prevVx = velocity.x;
      prevVz = velocity.z;

      const curSpeed = Math.hypot(velocity.x, velocity.z);
      speedNorm = THREE.MathUtils.clamp(curSpeed / baseWalkSpeed, 0, 1.35);

      // Horizontal locomotion + agile turning + banking lean
      let yawDelta = 0;
      if (curSpeed > 0.08) {
        root.position.x += velocity.x * safeDt;
        root.position.z += velocity.z * safeDt;
        clampPos?.(root.position);

        const desiredYaw = Math.atan2(velocity.x, velocity.z);
        let diff = desiredYaw - root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const turnStep = diff * (1 - Math.exp(-safeDt * 15.5));
        root.rotation.y += turnStep;
        yawDelta = turnStep / safeDt;
      }

      // B) Jump arc physics
      if (isAirborne) {
        jumpY += jumpVy * safeDt;
        jumpVy -= 15.8 * safeDt;
        if (jumpY <= 0) {
          jumpY = 0;
          jumpVy = 0;
          isAirborne = false;
          squashVal = -0.18;
          squashVel = 1.6;
          hatBounceVy -= 2.2;
          lanternSwingVx += 1.6;
          lanternSwingVz += 0.9;
          spawnDust(root.position.x, root.position.y, root.position.z, 6, 0.16);
        }
      }

      // C) Squash-and-stretch spring
      const squashForce = -110 * squashVal - 14 * squashVel;
      squashVel += squashForce * safeDt;
      squashVal += squashVel * safeDt;

      // D) Double-time pitter-patter gait + relaxed mid-stride idle stance
      const isStepping = speedNorm > 0.08 && !isAirborne;
      if (isStepping) {
        walkPhase += safeDt * (11.8 + speedNorm * 4.2);
        const stepSign = Math.sin(walkPhase) >= 0 ? 1 : -1;
        if (stepSign !== prevStepSign) {
          prevStepSign = stepSign;
          spawnDust(root.position.x, root.position.y, root.position.z, 1, 0.09);
          squashVel -= 0.75 * Math.min(1.1, speedNorm);
          hatBounceVy += 0.62 * Math.min(1.1, speedNorm);
          lanternSwingVz += stepSign * 0.42 * Math.min(1.1, speedNorm);
        }
      } else {
        walkPhase += safeDt * 2.2;
      }

      const strideSin = Math.sin(walkPhase);
      const strideCos = Math.cos(walkPhase);

      if (isAirborne) {
        leftLeg.hip.rotation.x = THREE.MathUtils.lerp(leftLeg.hip.rotation.x, -0.45, 1 - Math.exp(-safeDt * 12));
        rightLeg.hip.rotation.x = THREE.MathUtils.lerp(rightLeg.hip.rotation.x, 0.32, 1 - Math.exp(-safeDt * 12));
        leftLeg.knee.rotation.x = THREE.MathUtils.lerp(leftLeg.knee.rotation.x, 0.85, 1 - Math.exp(-safeDt * 12));
        rightLeg.knee.rotation.x = THREE.MathUtils.lerp(rightLeg.knee.rotation.x, 0.65, 1 - Math.exp(-safeDt * 12));
      } else {
        const moveAmp = Math.min(1.15, speedNorm);
        const idleBlend = 1 - Math.min(1, speedNorm * 4.0);
        // Relaxed mid-stride stance when standing still on the bridge
        const lHipTarget = strideSin * 0.78 * moveAmp - 0.16 * idleBlend;
        const rHipTarget = -strideSin * 0.78 * moveAmp + 0.16 * idleBlend;
        const lKneeTarget = Math.max(0, -strideCos) * 0.88 * moveAmp + 0.14 * idleBlend;
        const rKneeTarget = Math.max(0, strideCos) * 0.88 * moveAmp + 0.22 * idleBlend;

        const legLerp = 1 - Math.exp(-safeDt * 18);
        leftLeg.hip.rotation.x = THREE.MathUtils.lerp(leftLeg.hip.rotation.x, lHipTarget, legLerp);
        rightLeg.hip.rotation.x = THREE.MathUtils.lerp(rightLeg.hip.rotation.x, rHipTarget, legLerp);
        leftLeg.hip.rotation.y = THREE.MathUtils.lerp(leftLeg.hip.rotation.y, 0.10 * idleBlend, legLerp);
        rightLeg.hip.rotation.y = THREE.MathUtils.lerp(rightLeg.hip.rotation.y, -0.08 * idleBlend, legLerp);
        leftLeg.hip.rotation.z = THREE.MathUtils.lerp(leftLeg.hip.rotation.z, 0.04 * idleBlend, legLerp);
        rightLeg.hip.rotation.z = THREE.MathUtils.lerp(rightLeg.hip.rotation.z, -0.04 * idleBlend, legLerp);
        leftLeg.knee.rotation.x = THREE.MathUtils.lerp(leftLeg.knee.rotation.x, lKneeTarget, legLerp);
        rightLeg.knee.rotation.x = THREE.MathUtils.lerp(rightLeg.knee.rotation.x, rKneeTarget, legLerp);
      }

      const hopBob = isStepping
        ? Math.abs(strideSin) * 0.115 * Math.min(1.1, speedNorm)
        : Math.sin(elapsed * 2.5) * 0.010;
      const waddleRoll = isStepping
        ? strideCos * 0.082 * Math.min(1.0, speedNorm)
        : Math.sin(elapsed * 1.4) * 0.010;
      const targetBank = THREE.MathUtils.clamp(-yawDelta * 0.065 * speedNorm, -0.22, 0.22);
      bankRoll = THREE.MathUtils.lerp(bankRoll, targetBank, 1 - Math.exp(-safeDt * 10));

      motionRig.position.y = jumpY + hopBob;
      footAoMat.uniforms.uJumpFade.value = THREE.MathUtils.clamp(1.0 - jumpY * 0.55, 0.25, 1.0);
      footAo.scale.setScalar(1.0 + jumpY * 0.28);

      const sy = THREE.MathUtils.clamp(
        1.0 + squashVal + (isStepping ? Math.abs(strideSin) * 0.052 * speedNorm : 0),
        0.84,
        1.18
      );
      const sxz = 1.0 / Math.sqrt(sy);
      motionRig.scale.set(sxz, sy, sxz);

      const forwardLean = isAirborne ? 0.12 : speedNorm * 0.145;
      bodyRig.rotation.x = THREE.MathUtils.lerp(bodyRig.rotation.x, forwardLean, 1 - Math.exp(-safeDt * 12));
      bodyRig.rotation.z = waddleRoll + bankRoll;

      // E) Curious Head-Look + Hat Bounce + Braid Sway + Cloak Speed + Lantern Pendulum!
      let desiredHeadYaw = 0;
      if (curiosityTarget && speedNorm < 0.35) {
        const lookAngle = Math.atan2(curiosityTarget.x - root.position.x, curiosityTarget.z - root.position.z);
        let rel = lookAngle - root.rotation.y;
        while (rel > Math.PI) rel -= Math.PI * 2;
        while (rel < -Math.PI) rel += Math.PI * 2;
        desiredHeadYaw = THREE.MathUtils.clamp(rel, -0.58, 0.58);
      }
      headYawCurrent = THREE.MathUtils.lerp(headYawCurrent, desiredHeadYaw, 1 - Math.exp(-safeDt * 7.5));
      headGroup.rotation.y = headYawCurrent;
      headGroup.rotation.z = -waddleRoll * 0.55 + Math.sin(elapsed * 1.8) * 0.018;

      // Wide-brimmed straw hat spring bounce
      const hatForce = -135 * hatBounceY - 12.5 * hatBounceVy;
      hatBounceVy += hatForce * safeDt;
      hatBounceY += hatBounceVy * safeDt;
      hatPivot.position.y = 0.052 + THREE.MathUtils.clamp(hatBounceY * 0.055, -0.022, 0.062);
      hatPitch = THREE.MathUtils.lerp(
        hatPitch,
        0.14 - speedNorm * 0.08 + (isAirborne ? 0.12 : 0),
        1 - Math.exp(-safeDt * 10)
      );
      hatPivot.rotation.x = hatPitch;

      // Secondary gentle sway on natural tapered braided ponytail
      braidPivot.rotation.x = THREE.MathUtils.lerp(
        braidPivot.rotation.x,
        0.04 + speedNorm * 0.24 + (isAirborne ? 0.18 : 0),
        1 - Math.exp(-safeDt * 10)
      );
      braidPivot.rotation.z = -waddleRoll * 1.2 + Math.sin(elapsed * 2.2) * 0.032;

      // Arms: left swings freely, right carries the tall lantern staff gracefully forward-right
      const leftArmSwing = isAirborne ? -0.45 : strideSin * 0.50 * Math.min(1.0, speedNorm);
      leftArm.rotation.x = THREE.MathUtils.lerp(leftArm.rotation.x, leftArmSwing, 1 - Math.exp(-safeDt * 14));
      leftArm.rotation.z = Math.sin(elapsed * 2.1) * 0.02 + 0.06;

      const rightArmTargetX = isAirborne ? -0.52 : -0.36 - strideSin * 0.11 * Math.min(1.0, speedNorm);
      const rightArmTargetZ = isAirborne ? -0.26 : -0.18 + Math.sin(elapsed * 1.9) * 0.02;
      rightArm.rotation.x = THREE.MathUtils.lerp(rightArm.rotation.x, rightArmTargetX, 1 - Math.exp(-safeDt * 14));
      rightArm.rotation.z = THREE.MathUtils.lerp(rightArm.rotation.z, rightArmTargetZ, 1 - Math.exp(-safeDt * 14));
      staffBone.rotation.x = 0.44 + strideSin * 0.05 * Math.min(1.0, speedNorm);

      // Cloak live wind speed uniform
      cloakSpeedUniform.value = THREE.MathUtils.lerp(cloakSpeedUniform.value, speedNorm, 1 - Math.exp(-safeDt * 8));

      // Hanging Lantern 2-axis pendulum spring-inertia physics
      const cosY = Math.cos(root.rotation.y);
      const sinY = Math.sin(root.rotation.y);
      const localAccX = worldAccX * cosY - worldAccZ * sinY;
      const localAccZ = worldAccX * sinY + worldAccZ * cosY;
      const windFlutterZ = Math.sin(elapsed * 2.7) * 0.045 + Math.sin(elapsed * 4.9) * 0.018;
      const windFlutterX = Math.cos(elapsed * 2.3) * 0.035;

      const targetSwingX = THREE.MathUtils.clamp(speedNorm * 0.14 + windFlutterX, -0.45, 0.45);
      const targetSwingZ = THREE.MathUtils.clamp(-yawDelta * 0.075 * speedNorm + windFlutterZ, -0.45, 0.45);

      const springK = 36.0;
      const damping = 5.4;
      const accelForceX = THREE.MathUtils.clamp(localAccZ * 0.12, -8.5, 8.5);
      const accelForceZ = THREE.MathUtils.clamp(-localAccX * 0.12, -8.5, 8.5);

      lanternSwingVx += ((targetSwingX - lanternSwingX) * springK - lanternSwingVx * damping + accelForceX) * safeDt;
      lanternSwingVz += ((targetSwingZ - lanternSwingZ) * springK - lanternSwingVz * damping + accelForceZ) * safeDt;
      lanternSwingX = THREE.MathUtils.clamp(lanternSwingX + lanternSwingVx * safeDt, -0.58, 0.58);
      lanternSwingZ = THREE.MathUtils.clamp(lanternSwingZ + lanternSwingVz * safeDt, -0.58, 0.58);

      lanternParentQuat.copy(rightArm.quaternion).multiply(staffBone.quaternion);
      lanternSwingEuler.set(lanternSwingX, 0, lanternSwingZ);
      lanternSwingQuat.setFromEuler(lanternSwingEuler);
      lanternBone.quaternion.copy(lanternParentQuat).invert().multiply(lanternSwingQuat);

      // Gentle warm honey flame flicker on PointLight
      lanternLight.intensity = 1.85 + Math.sin(elapsed * 8.5) * 0.08 + Math.sin(elapsed * 13.7) * 0.04;

      // G) Update live world position, lantern uniform & 1,200 dynamic world-pinned oil dabs!
      syncPinnedDabsAndSharedUniforms(elapsed);

      // H) Update footstep cloud-dust puffs
      invRootMat.copy(root.matrixWorld).invert();
      let anyPuffChanged = false;
      let anyPuffActive = false;
      for (let i = 0; i < puffCount; i++) {
        const p = puffs[i];
        if (!p.active) continue;
        anyPuffChanged = true;
        p.age += safeDt;
        if (p.age >= p.maxAge) {
          p.active = false;
          puffDummy.position.set(0, -99, 0);
          puffDummy.scale.setScalar(0.001);
          puffDummy.updateMatrix();
          puffInst.setMatrixAt(i, puffDummy.matrix);
          continue;
        }
        anyPuffActive = true;
        p.pos.addScaledVector(p.vel, safeDt);
        p.vel.multiplyScalar(1 - safeDt * 2.4);
        const t = p.age / p.maxAge;
        const sc = p.baseScale * Math.sin(t * Math.PI) * (0.75 + t * 0.9);
        localPuffPos.copy(p.pos).applyMatrix4(invRootMat);
        puffDummy.position.copy(localPuffPos);
        puffDummy.scale.setScalar(Math.max(0.001, sc));
        puffDummy.updateMatrix();
        puffInst.setMatrixAt(i, puffDummy.matrix);
      }
      if (anyPuffChanged) {
        puffInst.instanceMatrix.needsUpdate = true;
      }
      puffInst.visible = anyPuffActive;
    },
    dispose: () => {
      skeleton.dispose();
      puffInst.dispose();
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}
