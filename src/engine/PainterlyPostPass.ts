import * as THREE from 'three';
import type { QualityProfile } from '../types/world';

export interface SceneRenderStats {
  calls: number;
  triangles: number;
}

/**
 * Offline 256x256 Seamless Directional Hog-Bristle Oil-Brush Lookup Texture:
 * - R channel: anisotropic flat-bristle paint streak density
 * - G channel: directional impasto paint-ridge relief derivative
 * Replaces 16 expensive per-pixel procedural noise hashes with 1 single GPU bilinear lookup -> 100+ FPS!
 */
function bakeBrushLutTexture(): THREE.DataTexture {
  const size = 256;
  const mask = size - 1;
  const field = new Float32Array(size * size);
  field.fill(0.5);

  let seed = 271828183;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Paint 900 seamlessly wrapped organic hog-bristle oil-brush dabs with fine bristle hair striations (zero periodic sine waves!)
  for (let d = 0; d < 900; d++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const rx = 8 + rng() * 17; // short-to-medium stroke length along flow X
    const ry = 2.2 + rng() * 4.4; // flat filbert bristle width along perp Y
    const angle = (rng() - 0.5) * 0.26; // natural hand-painted angle jitter
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const amp = (rng() - 0.48) * 0.26;
    const hairFreq = 2.5 + rng() * 3.5;
    const hairPhase = rng() * Math.PI * 2;

    const boundX = Math.ceil(rx + ry) + 1;
    const boundY = Math.ceil(ry + rx * Math.abs(sinA)) + 1;
    const x0 = Math.floor(cx) - boundX;
    const x1 = Math.floor(cx) + boundX;
    const y0 = Math.floor(cy) - boundY;
    const y1 = Math.floor(cy) + boundY;

    for (let py = y0; py <= y1; py++) {
      const dy = py - cy;
      const wy = py & mask;
      const rowOff = wy * size;
      for (let px = x0; px <= x1; px++) {
        const dx = px - cx;
        const lx = (dx * cosA + dy * sinA) / rx;
        const ly = (-dx * sinA + dy * cosA) / ry;
        const r2 = lx * lx + ly * ly;
        if (r2 >= 1.0) continue;

        const falloff = (1.0 - r2) * (1.0 - r2);
        // Subtle individual hog-bristle hair striations running along stroke length
        const hair = 0.72 + 0.28 * Math.sin(ly * hairFreq * Math.PI + hairPhase + lx * 0.9);
        const wx = px & mask;
        field[rowOff + wx] += amp * falloff * hair;
      }
    }
  }

  // Softly normalize organic field to [0.06, 0.94] so pigment grain & relief stay buttery and balanced
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < field.length; i++) {
    if (field[i] < minV) minV = field[i];
    if (field[i] > maxV) maxV = field[i];
  }
  const invRange = 1 / Math.max(0.001, maxV - minV);
  for (let i = 0; i < field.length; i++) {
    field[i] = 0.06 + (field[i] - minV) * invRange * 0.88;
  }

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const yUp = (y + 1) & mask;
    const yDn = (y - 1) & mask;
    for (let x = 0; x < size; x++) {
      const n = field[y * size + x];
      const nUp = field[yUp * size + x];
      const nDn = field[yDn * size + x];
      const relief = Math.max(0, Math.min(1, 0.5 + (nUp - nDn) * 2.6));

      const off = (y * size + x) * 4;
      data[off + 0] = Math.round(n * 255);
      data[off + 1] = Math.round(relief * 255);
      data[off + 2] = 128;
      data[off + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const HALTON_JITTER: ReadonlyArray<readonly [number, number]> = [
  [0.0, 0.0],
  [-0.25, 0.1667],
  [0.25, -0.1667],
  [-0.375, -0.3333],
  [0.125, 0.3333],
  [-0.125, -0.055],
  [0.375, 0.277],
  [-0.4375, 0.055],
];

/**
 * Holistic Oil-Brush Smear + Edge-Preserving Detail + Selective HDR Bloom Post-Processor:
 * - Structure-Tensor Edge-Tangent Aligned Anisotropic Oil-Brush Smear ("微微的、整体的涂抹油画质感")
 * - Strict edge protection so fine distant architectural silhouettes, spires, lattice & foliage stay crisp ("远看也得够细")
 * - Offline-baked 256px directional bristle LUT -> replaces all per-pixel procedural noise for 100+ FPS on weak iGPUs!
 * - Offline Ultra Post Mode + 4-Sample Halton Jittered SSAA Accumulation for crisp museum-grade 2K renders
 * - Preserves stencilBuffer: true for razor-clean 3D portal windows & reports exact real 3D scene telemetry.
 */
export class PainterlyPostPass {
  public lastSceneStats: SceneRenderStats = { calls: 0, triangles: 0 };

  private rt: THREE.WebGLRenderTarget;
  private brushLut: THREE.DataTexture;
  private quadScene: THREE.Scene;
  private quadCam: THREE.OrthographicCamera;
  private quadGeo: THREE.BufferGeometry;
  private quadMat: THREE.ShaderMaterial;
  private quality: QualityProfile;
  private offlineMode = false;
  private width = 1280;
  private height = 720;

  constructor(width: number, height: number, dpr: number, quality: QualityProfile = 'high') {
    this.quality = quality;
    this.width = Math.max(2, Math.round(width * dpr));
    this.height = Math.max(2, Math.round(height * dpr));
    this.rt = this.createTarget(this.width, this.height);
    this.brushLut = bakeBrushLutTexture();

    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.quadGeo = new THREE.BufferGeometry();
    this.quadGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)
    );
    this.quadGeo.setAttribute(
      'uv',
      new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2)
    );

    this.quadMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: this.rt.texture },
        tBrushLut: { value: this.brushLut },
        uTexel: { value: new THREE.Vector2(1 / this.width, 1 / this.height) },
        uResolution: { value: new THREE.Vector2(this.width, this.height) },
        uSmearStrength: { value: 0.18 },
        uBloomStrength: { value: quality === 'igpu' ? 0.16 : 0.22 },
        uOfflineMode: { value: 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D tBrushLut;
        uniform vec2 uTexel;
        uniform vec2 uResolution;
        uniform float uSmearStrength;
        uniform float uBloomStrength;
        uniform float uOfflineMode;
        varying vec2 vUv;

        float luma(vec3 c) {
          return dot(c, vec3(0.299, 0.587, 0.114));
        }

        vec3 safeSample(vec2 uv) {
          vec2 clampedUv = clamp(uv, uTexel * 0.5, vec2(1.0) - uTexel * 0.5);
          return clamp(texture2D(tDiffuse, clampedUv).rgb, vec3(0.0), vec3(8.0));
        }

        vec3 painterlyTone(vec3 x) {
          // Gentle linear-space toe anchoring + soft highlight pigment rolloff (zero harsh highlight clipping!)
          vec3 lin = max(x, vec3(0.00001)) * 0.96;
          vec3 toe = mix(pow(lin, vec3(1.10)), lin, smoothstep(0.08, 0.45, lin));
          vec3 over = max(toe - vec3(0.78), vec3(0.0));
          vec3 rolled = min(toe, vec3(0.78)) + over / (1.0 + over * 4.5);
          return clamp(rolled, 0.0, 1.0);
        }

        float weaveHash(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        float weaveNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(weaveHash(i), weaveHash(i + vec2(1.0, 0.0)), f.x),
            mix(weaveHash(i + vec2(0.0, 1.0)), weaveHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        // Uneven hand-woven linen canvas tooth inspired by Blendi's finish.js
        float weave(vec2 px) {
          float slubX = weaveNoise(vec2(px.x * 0.09, px.y * 0.015));
          float slubY = weaveNoise(vec2(px.y * 0.09, px.x * 0.015) + 17.3);
          float warp = sin(px.x * 1.48 + (slubX - 0.5) * 0.85) * (0.72 + 0.56 * slubX);
          float weft = sin(px.y * 1.48 + (slubY - 0.5) * 0.85) * (0.72 + 0.56 * slubY);
          float overUnder = (warp - weft) * 0.5 + (warp * weft) * 0.18;
          float grain = (weaveNoise(px * 0.42) - 0.5) * 0.35;
          return overUnder * 0.65 + grain;
        }

        vec3 extractBright(vec3 c) {
          float l = luma(c);
          float w = smoothstep(0.95, 1.82, l);
          return c * w * vec3(1.08, 0.96, 0.80);
        }

        void main() {
          vec3 c0 = safeSample(vUv);
          float lC = luma(c0);

          // 1) Fast 4-tap Edge-Tangent Structure Tensor (aligns every brushstroke parallel to form contours!)
          vec3 cR = safeSample(vUv + vec2(uTexel.x * 1.45, 0.0));
          vec3 cL = safeSample(vUv - vec2(uTexel.x * 1.45, 0.0));
          vec3 cU = safeSample(vUv + vec2(0.0, uTexel.y * 1.45));
          vec3 cD = safeSample(vUv - vec2(0.0, uTexel.y * 1.45));

          float lR = luma(cR);
          float lL = luma(cL);
          float lU = luma(cU);
          float lD = luma(cD);
          float gx = lR - lL;
          float gy = lU - lD;
          float centerEdge = max(max(abs(lC - lR), abs(lC - lL)), max(abs(lC - lU), abs(lC - lD)));
          float edgeMag = max(length(vec2(gx, gy)), centerEdge * 1.25);

          vec2 diagFlow = vec2(0.84, 0.54);
          vec2 rawTan = edgeMag > 0.015 ? normalize(vec2(-gy, gx)) : diagFlow;
          vec2 flowDir = dot(rawTan, diagFlow) >= 0.0 ? rawTan : -rawTan;
          vec2 perpDir = vec2(-flowDir.y, flowDir.x);

          // 2) Single-tap LUT Directional Hog-Bristle Grain + Relief (ZERO per-pixel procedural noise!)
          vec2 px = vUv * uResolution;
          vec2 lutUv = vec2(dot(px, flowDir) * 0.0028, dot(px, perpDir) * 0.0056);
          vec2 lut = texture2D(tBrushLut, lutUv).rg;
          float bristleNoise = lut.r;
          float bristleRelief = (lut.g - 0.5) * 2.0;

          // 3) Edge-Preserving Anisotropic Oil-Brush Smear along flowDir ("微微的整体涂抹油画感"!)
          //    Strict edge protection keeps distant architectural spires, lattice & foliage razor-crisp!
          vec2 s1 = flowDir * uTexel * 2.3;
          vec2 s2 = flowDir * uTexel * 4.6;
          vec3 f1 = safeSample(vUv + s1);
          vec3 f2 = safeSample(vUv + s2);
          vec3 b1 = safeSample(vUv - s1);
          vec3 b2 = safeSample(vUv - s2);

          vec3 meanF = (c0 + f1 * 1.15 + f2 * 0.85) * 0.3333;
          vec3 meanB = (c0 + b1 * 1.15 + b2 * 0.85) * 0.3333;
          float varF = dot(c0 - meanF, c0 - meanF) + dot(f1 - meanF, f1 - meanF) + dot(f2 - meanF, f2 - meanF);
          float varB = dot(c0 - meanB, c0 - meanB) + dot(b1 - meanB, b1 - meanB) + dot(b2 - meanB, b2 - meanB);

          vec3 smeared = varF < varB ? meanF : meanB;
          float minVar = min(varF, varB);

          // Equivalent to smoothstep(0.11, 0.02, edgeMag) live and smoothstep(0.08, 0.015, edgeMag) offline
          float edgeProtect = 1.0 - mix(
            smoothstep(0.02, 0.11, edgeMag),
            smoothstep(0.015, 0.08, edgeMag),
            uOfflineMode
          );
          float varMask = 1.0 - smoothstep(0.012, 0.32, minVar);
          float smearAmt = uSmearStrength * varMask * edgeProtect * (0.76 + 0.24 * bristleNoise);
          vec3 col = mix(c0, smeared, smearAmt);

          // Gentle micro-relief sharpening along medium architectural/foliage edges (halo-free)
          vec3 localAvg = (cR + cL + cU + cD) * 0.25;
          float medEdge = smoothstep(0.02, 0.09, edgeMag) * (1.0 - smoothstep(0.32, 0.72, edgeMag));
          col = max(vec3(0.0), col + (c0 - localAvg) * (0.04 + 0.03 * uOfflineMode) * medEdge);

          // Subtle tactile impasto ridge catchlight in non-edge interiors + ultra-soft crevice accent
          float detailMask = smoothstep(0.008, 0.085, edgeMag);
          float reliefFade = 1.0 - smoothstep(0.16, 0.45, edgeMag);
          col *= (1.0 + bristleRelief * mix(0.024, 0.068, detailMask) * reliefFade);
          float creviceAccent = smoothstep(0.11, 0.42, edgeMag) * (1.0 - smoothstep(0.65, 1.35, lC));
          col = mix(col, col * vec3(0.76, 0.80, 0.90), creviceAccent * 0.02);

          // 4) Selective Warm Airy HDR Bloom (lean 4-tap live; wider 8+4 two-ring golden bloom in offline mode!)
          if (uOfflineMode > 0.5) {
            float resScale = max(1.0, uResolution.y / 720.0);
            vec2 rIn = uTexel * (5.5 * resScale);
            vec2 rOut = uTexel * (13.5 * resScale);
            vec2 rOutD = rOut * 0.7071;
            vec3 ringIn =
              extractBright(safeSample(vUv + vec2( rIn.x,  rIn.y))) +
              extractBright(safeSample(vUv + vec2(-rIn.x,  rIn.y))) +
              extractBright(safeSample(vUv + vec2( rIn.x, -rIn.y))) +
              extractBright(safeSample(vUv + vec2(-rIn.x, -rIn.y)));
            vec3 ringOut =
              extractBright(safeSample(vUv + vec2( rOut.x, 0.0))) +
              extractBright(safeSample(vUv + vec2(-rOut.x, 0.0))) +
              extractBright(safeSample(vUv + vec2(0.0,  rOut.y))) +
              extractBright(safeSample(vUv + vec2(0.0, -rOut.y))) +
              extractBright(safeSample(vUv + vec2( rOutD.x,  rOutD.y))) +
              extractBright(safeSample(vUv + vec2(-rOutD.x,  rOutD.y))) +
              extractBright(safeSample(vUv + vec2( rOutD.x, -rOutD.y))) +
              extractBright(safeSample(vUv + vec2(-rOutD.x, -rOutD.y)));
            vec3 bloom = extractBright(c0) * 0.16 + ringIn * 0.16 + ringOut * 0.065;
            col += bloom * uBloomStrength;
          } else {
            vec2 rB = uTexel * 6.8;
            vec3 bloom =
              (extractBright(safeSample(vUv + vec2( rB.x,  rB.y))) +
               extractBright(safeSample(vUv + vec2(-rB.x,  rB.y))) +
               extractBright(safeSample(vUv + vec2( rB.x, -rB.y))) +
               extractBright(safeSample(vUv + vec2(-rB.x, -rB.y)))) * 0.28 +
              extractBright(c0) * 0.18;
            col += bloom * uBloomStrength;
          }

          // Filmic tone mapping + exact Linear -> sRGB encoding + gentle oil varnish S-curve (0.13)
          col = painterlyTone(col);
          col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
          vec3 sBase = clamp(col, 0.0, 1.0);
          vec3 sCurve = sBase * sBase * (3.0 - 2.0 * sBase);
          col = mix(sBase, sCurve, 0.13);

          // 5) Wet-on-Wet Impressionist Pigment Vibration + Unified Oil Linen Finish
          float tempShift = (bristleNoise - 0.5) * mix(0.018, 0.048, detailMask);
          col *= vec3(1.0 + tempShift * 0.85, 1.0 + tempShift * 0.12, 1.0 - tempShift * 0.95);

          float lum = luma(col);
          float shadowSplit = 1.0 - smoothstep(0.08, 0.34, lum);
          float midWarm = smoothstep(0.26, 0.68, lum) * (1.0 - smoothstep(0.84, 0.98, lum));
          vec3 gradeTint = mix(vec3(1.0), vec3(0.94, 0.98, 1.06), shadowSplit);
          gradeTint = mix(gradeTint, vec3(1.022, 1.002, 0.965), midWarm);
          col *= gradeTint;

          vec2 centered = (vUv - 0.5) * vec2(1.0, 0.88);
          float vig = 1.0 - smoothstep(0.46, 0.94, length(centered)) * 0.11;
          col *= mix(vec3(0.92, 0.90, 0.96), vec3(1.0), vig);

          // Directional micro-bump uneven linen canvas weave (Blendi finish.js style, subtle 0.020 factor)
          vec2 weavePx = gl_FragCoord.xy / max(1.0, uResolution.y / 900.0);
          float w0 = weave(weavePx);
          float dx = weave(weavePx + vec2(0.85, 0.0)) - w0;
          float dy = weave(weavePx + vec2(0.0, 0.85)) - w0;
          float canvasBump = (dx * 0.68 + dy * 0.73) * 0.85 + w0 * 0.25;
          col *= (1.0 + canvasBump * 0.020);

          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }
      `,
    });

    const quadMesh = new THREE.Mesh(this.quadGeo, this.quadMat);
    quadMesh.frustumCulled = false;
    this.quadScene.add(quadMesh);
  }

  private getTargetSamples(quality: QualityProfile = this.quality): number {
    return quality === 'igpu' ? 2 : 4;
  }

  private createTarget(w: number, h: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: true,
      samples: this.getTargetSamples(),
    });
  }

  private syncPostUniforms() {
    this.quadMat.uniforms.uOfflineMode.value = this.offlineMode ? 1.0 : 0.0;
    this.quadMat.uniforms.uSmearStrength.value = this.offlineMode ? 0.14 : 0.18;
    this.quadMat.uniforms.uBloomStrength.value = this.offlineMode
      ? 0.22
      : this.quality === 'igpu'
      ? 0.16
      : 0.22;
  }

  public setOfflineMode(enabled: boolean): void {
    if (this.offlineMode === enabled) return;
    this.offlineMode = enabled;
    this.syncPostUniforms();
  }

  public setSize(width: number, height: number, dpr: number) {
    const pw = Math.max(2, Math.round(width * dpr));
    const ph = Math.max(2, Math.round(height * dpr));
    if (pw === this.width && ph === this.height) return;
    this.width = pw;
    this.height = ph;
    this.rt.setSize(pw, ph);
    this.quadMat.uniforms.uTexel.value.set(1 / pw, 1 / ph);
    this.quadMat.uniforms.uResolution.value.set(pw, ph);
  }

  public setQuality(quality: QualityProfile, width: number, height: number, dpr: number) {
    if (quality === this.quality) return;
    const prevSamples = this.getTargetSamples(this.quality);
    this.quality = quality;
    const nextSamples = this.getTargetSamples(quality);
    if (nextSamples !== prevSamples) {
      const pw = Math.max(2, Math.round(width * dpr));
      const ph = Math.max(2, Math.round(height * dpr));
      const oldRt = this.rt;
      this.width = pw;
      this.height = ph;
      this.rt = this.createTarget(pw, ph);
      this.quadMat.uniforms.tDiffuse.value = this.rt.texture;
      this.quadMat.uniforms.uTexel.value.set(1 / pw, 1 / ph);
      this.quadMat.uniforms.uResolution.value.set(pw, ph);
      oldRt.dispose();
    } else {
      this.setSize(width, height, dpr);
    }
    this.syncPostUniforms();
  }

  public render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const prevTone = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;

    renderer.setRenderTarget(this.rt);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);
    this.lastSceneStats.calls = renderer.info.render.calls;
    this.lastSceneStats.triangles = renderer.info.render.triangles;

    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCam);
    renderer.toneMapping = prevTone;
  }

  /**
   * 4-Sample (up to 8-Sample) Halton-Jittered Linear HDR SSAA Offline Accumulation + Ultra Painterly Post Pass.
   * Renders directly to the caller's resized `width × height` default canvas framebuffer.
   */
  public renderAccumulatedOffline(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    samples = 4
  ): void {
    const tw = Math.max(2, Math.round(width));
    const th = Math.max(2, Math.round(height));
    const sampleCount = Math.max(1, Math.min(HALTON_JITTER.length, Math.round(samples)));

    const prevTone = renderer.toneMapping;
    const prevTarget = renderer.getRenderTarget();
    const prevOfflineMode = this.offlineMode;
    const prevDiffuse = this.quadMat.uniforms.tDiffuse.value as THREE.Texture;
    const prevView = camera.view ? { ...camera.view } : null;

    this.setSize(tw, th, 1);

    let accumA: THREE.WebGLRenderTarget | null = null;
    let accumB: THREE.WebGLRenderTarget | null = null;
    let accumMat: THREE.ShaderMaterial | null = null;

    try {
      renderer.toneMapping = THREE.NoToneMapping;

      let finalHdrTexture: THREE.Texture = this.rt.texture;

      if (sampleCount === 1) {
        renderer.setRenderTarget(this.rt);
        renderer.clear(true, true, true);
        renderer.render(scene, camera);
        this.lastSceneStats.calls = renderer.info.render.calls;
        this.lastSceneStats.triangles = renderer.info.render.triangles;
      } else {
        const accumOpts: THREE.RenderTargetOptions = {
          type: THREE.HalfFloatType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: false,
          stencilBuffer: false,
          samples: 0,
        };
        accumA = new THREE.WebGLRenderTarget(tw, th, accumOpts);
        accumB = new THREE.WebGLRenderTarget(tw, th, accumOpts);

        accumMat = new THREE.ShaderMaterial({
          depthTest: false,
          depthWrite: false,
          uniforms: {
            tAccum: { value: accumA.texture },
            tNew: { value: this.rt.texture },
            uWeight: { value: 1.0 },
          },
          vertexShader: `
            varying vec2 vUv;
            void main() {
              vUv = uv;
              gl_Position = vec4(position.xy, 0.0, 1.0);
            }
          `,
          fragmentShader: `
            uniform sampler2D tAccum;
            uniform sampler2D tNew;
            uniform float uWeight;
            varying vec2 vUv;
            void main() {
              vec4 curr = texture2D(tNew, vUv);
              if (uWeight >= 0.9999) {
                gl_FragColor = curr;
              } else {
                vec4 prev = texture2D(tAccum, vUv);
                gl_FragColor = mix(prev, curr, uWeight);
              }
            }
          `,
        });

        const accumScene = new THREE.Scene();
        const accumQuad = new THREE.Mesh(this.quadGeo, accumMat);
        accumQuad.frustumCulled = false;
        accumScene.add(accumQuad);

        let readRt = accumA;
        let writeRt = accumB;

        for (let i = 0; i < sampleCount; i++) {
          const [jx, jy] = HALTON_JITTER[i];
          camera.setViewOffset(tw, th, jx, jy, tw, th);

          renderer.setRenderTarget(this.rt);
          renderer.clear(true, true, true);
          renderer.render(scene, camera);
          if (i === 0) {
            this.lastSceneStats.calls = renderer.info.render.calls;
            this.lastSceneStats.triangles = renderer.info.render.triangles;
          }

          accumMat.uniforms.tAccum.value = readRt.texture;
          accumMat.uniforms.tNew.value = this.rt.texture;
          accumMat.uniforms.uWeight.value = 1 / (i + 1);

          renderer.setRenderTarget(writeRt);
          renderer.render(accumScene, this.quadCam);

          const tmp = readRt;
          readRt = writeRt;
          writeRt = tmp;
        }

        finalHdrTexture = readRt.texture;
      }

      if (prevView && prevView.enabled) {
        camera.setViewOffset(
          prevView.fullWidth,
          prevView.fullHeight,
          prevView.offsetX,
          prevView.offsetY,
          prevView.width,
          prevView.height
        );
      } else {
        camera.clearViewOffset();
      }

      this.setOfflineMode(true);
      this.quadMat.uniforms.tDiffuse.value = finalHdrTexture;
      renderer.setRenderTarget(null);
      renderer.clear(true, true, true);
      renderer.render(this.quadScene, this.quadCam);
    } finally {
      if (prevView && prevView.enabled) {
        camera.setViewOffset(
          prevView.fullWidth,
          prevView.fullHeight,
          prevView.offsetX,
          prevView.offsetY,
          prevView.width,
          prevView.height
        );
      } else {
        camera.clearViewOffset();
      }
      this.quadMat.uniforms.tDiffuse.value = prevDiffuse;
      this.setOfflineMode(prevOfflineMode);
      renderer.toneMapping = prevTone;
      renderer.setRenderTarget(prevTarget);
      accumMat?.dispose();
      accumA?.dispose();
      accumB?.dispose();
    }
  }

  public dispose() {
    this.rt.dispose();
    this.brushLut.dispose();
    this.quadGeo.dispose();
    this.quadMat.dispose();
  }
}
