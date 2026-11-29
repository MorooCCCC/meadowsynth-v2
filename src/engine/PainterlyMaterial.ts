import * as THREE from 'three';

/**
 * Shared real-time atmospheric & oil-canvas uniforms calibrated to the Sorolla/Monet morning hub palette:
 * - Warm sunlit creamy morning key light from upper-right (0.56, 0.62, 0.55)
 * - Airy slate-periwinkle shadow tone (#6E85A8) contrasting against luminous cream highlights (#FFF5E0)
 * - Live Traveler world position so mossy meadow grass parts softly under footsteps!
 */
export const WORLD_ATMO_UNIFORMS = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.56, 0.62, 0.55).normalize() },
  uSunColor: { value: new THREE.Color('#FFF5E0') },
  uShadowTint: { value: new THREE.Color('#6E85A8') },
  uHorizonColor: { value: new THREE.Color('#E6F1F6') },
  uZenithColor: { value: new THREE.Color('#84BCD8') },
  uMistColor: { value: new THREE.Color('#FAF0E0') },
  uMistDensity: { value: 0.16 },
  uWarmGlow: { value: 0.18 },
  uNight: { value: 0.0 },
  uTravelerPos: { value: new THREE.Vector3(-4.72, 0.05, 7.62) },
};

export interface PainterlyMatOptions {
  color?: string | number;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  normalScale?: number;
  roughness?: number;
  metalness?: number;
  emissive?: string | number;
  emissiveIntensity?: number;
  shadowLift?: number;
  sunRim?: number;
  highlightGlow?: number;
  brushStrength?: number;
  fogScale?: number;
  albedoLift?: number;
  microDetail?: number;
  side?: THREE.Side;
  transparent?: boolean;
  alphaTest?: number;
  stencilRef?: number;
}

/**
 * Painterly Oil-Painting + Luminous Atmospheric Material (V2):
 * - Distance-aware directional bristle-perturbed tonal stepping (rich impasto strokes up close,
 *   razor-crisp silhouettes on distant landmarks without mushy noise)
 * - High-contrast warm buttercream sunlight vs rich velvety cobalt-indigo Impressionist shadows
 * - Subtle screen-space woven linen oil-canvas tooth + clean HDR headroom (0..2.6)
 * - Painterly crevice darkening + grazing warm golden rim light + shared customProgramCacheKey
 */
export function createPainterlyMaterial(opts: PainterlyMatOptions = {}): THREE.MeshStandardMaterial {
  const nScale = opts.normalScale ?? 0.45;
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color !== undefined ? new THREE.Color(opts.color) : new THREE.Color('#FFFFFF'),
    map: opts.map ?? null,
    normalMap: opts.normalMap ?? null,
    normalScale: new THREE.Vector2(nScale, nScale),
    roughness: opts.roughness ?? 0.86,
    metalness: opts.metalness ?? 0.02,
    emissive: opts.emissive !== undefined ? new THREE.Color(opts.emissive) : new THREE.Color('#000000'),
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    side: opts.side ?? THREE.FrontSide,
    transparent: opts.transparent ?? false,
    alphaTest: opts.alphaTest ?? 0,
  });

  if (opts.stencilRef !== undefined) {
    mat.stencilWrite = true;
    mat.stencilRef = opts.stencilRef;
    mat.stencilFunc = THREE.EqualStencilFunc;
    mat.stencilFail = THREE.KeepStencilOp;
    mat.stencilZFail = THREE.KeepStencilOp;
    mat.stencilZPass = THREE.KeepStencilOp;
  }

  const shadowLift = opts.shadowLift ?? 0.72;
  const sunRim = opts.sunRim ?? 0.28;
  const highlightGlow = opts.highlightGlow ?? 0.16;
  const brushStrength = opts.brushStrength ?? 1.0;
  const fogScale = opts.fogScale ?? 1.0;
  const albedoLift = opts.albedoLift ?? 0.0;
  const microDetail = opts.microDetail ?? 0.5;

  mat.customProgramCacheKey = () => 'meadow-painterly-std-v3';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = WORLD_ATMO_UNIFORMS.uSunDir;
    shader.uniforms.uSunColor = WORLD_ATMO_UNIFORMS.uSunColor;
    shader.uniforms.uShadowTint = WORLD_ATMO_UNIFORMS.uShadowTint;
    shader.uniforms.uHorizonColor = WORLD_ATMO_UNIFORMS.uHorizonColor;
    shader.uniforms.uMistColor = WORLD_ATMO_UNIFORMS.uMistColor;
    shader.uniforms.uMistDensity = WORLD_ATMO_UNIFORMS.uMistDensity;
    shader.uniforms.uShadowLift = { value: shadowLift };
    shader.uniforms.uSunRim = { value: sunRim };
    shader.uniforms.uHighlightGlow = { value: highlightGlow };
    shader.uniforms.uBrushStrength = { value: brushStrength };
    shader.uniforms.uFogScale = { value: fogScale };
    shader.uniforms.uAlbedoLift = { value: albedoLift };
    shader.uniforms.uMicroDetail = { value: microDetail };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vPmWorldPos;
         varying vec3 vPmWorldNorm;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vec4 pmLocalPos = vec4(transformed, 1.0);
         vec3 pmLocalNorm = objectNormal;
         #ifdef USE_INSTANCING
           pmLocalPos = instanceMatrix * pmLocalPos;
           pmLocalNorm = mat3(instanceMatrix) * pmLocalNorm;
         #endif
         vPmWorldPos = (modelMatrix * pmLocalPos).xyz;
         vPmWorldNorm = normalize(mat3(modelMatrix) * pmLocalNorm);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uSunDir;
         uniform vec3 uSunColor;
         uniform vec3 uShadowTint;
         uniform vec3 uHorizonColor;
         uniform vec3 uMistColor;
         uniform float uMistDensity;
         uniform float uShadowLift;
         uniform float uSunRim;
         uniform float uHighlightGlow;
         uniform float uBrushStrength;
         uniform float uFogScale;
         uniform float uAlbedoLift;
         uniform float uMicroDetail;
         varying vec3 vPmWorldPos;
         varying vec3 vPmWorldNorm;

         float pmHash(vec2 p) {
           return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
         }

         float pmNoise(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           f = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(pmHash(i), pmHash(i + vec2(1.0, 0.0)), f.x),
             mix(pmHash(i + vec2(0.0, 1.0)), pmHash(i + vec2(1.0, 1.0)), f.x),
             f.y
           );
         }

         // Multi-octave directional bristle oil stroke pattern in world space!
         float pmOilBrush(vec3 p) {
           vec2 uv1 = vec2(p.x * 2.8 + p.z * 1.9, p.y * 5.2 - p.x * 1.4);
           vec2 uv2 = vec2(p.z * 5.6 - p.x * 3.1, p.y * 2.9 + p.z * 4.2);
           float n1 = pmNoise(uv1 * vec2(1.0, 2.8));
           float n2 = pmNoise(uv2 * vec2(2.6, 1.0));
           return n1 * 0.62 + n2 * 0.38;
         }

         vec3 pm_hash33(vec3 pm_p3) {
           pm_p3 = fract(pm_p3 * vec3(0.1031, 0.1030, 0.0973));
           pm_p3 += dot(pm_p3, pm_p3.yxz + 33.33);
           return fract((pm_p3.xxy + pm_p3.yxx) * pm_p3.zyx);
         }

         // World-space stretched 3D Voronoi brush-dab field with bristle-feathered borders
         // Returns vec4(cellRand.xyz, edgeDist) — all locals prefixed pm_ for zero collisions
         vec4 pm_voronoiDab(vec3 pm_worldPos) {
           vec3 pm_bU = normalize(vec3(0.76, 0.42, 0.49));
           vec3 pm_bV = normalize(cross(vec3(0.0, 1.0, 0.0), pm_bU));
           vec3 pm_bW = cross(pm_bU, pm_bV);

           vec3 pm_q = vec3(
             dot(pm_worldPos, pm_bU) * 3.2,
             dot(pm_worldPos, pm_bV) * 7.6,
             dot(pm_worldPos, pm_bW) * 6.8
           );

           float pm_warp = pmOilBrush(pm_worldPos * 1.35) - 0.5;
           pm_q += vec3(pm_warp * 0.16, pm_warp * 0.34, -pm_warp * 0.26);

           vec3 pm_i = floor(pm_q);
           vec3 pm_f = fract(pm_q);

           float pm_minD1 = 8.0;
           float pm_minD2 = 8.0;
           vec3 pm_bestHash = vec3(0.5);

           for (int pm_z = -1; pm_z <= 1; pm_z++) {
             for (int pm_y = -1; pm_y <= 1; pm_y++) {
               for (int pm_x = -1; pm_x <= 1; pm_x++) {
                 vec3 pm_nbr = vec3(float(pm_x), float(pm_y), float(pm_z));
                 vec3 pm_cell = pm_i + pm_nbr;
                 vec3 pm_rnd = pm_hash33(pm_cell);
                 vec3 pm_pt = pm_nbr + 0.14 + 0.72 * pm_rnd - pm_f;
                 float pm_d = dot(pm_pt, pm_pt);
                 if (pm_d < pm_minD1) {
                   pm_minD2 = pm_minD1;
                   pm_minD1 = pm_d;
                   pm_bestHash = pm_rnd;
                 } else if (pm_d < pm_minD2) {
                   pm_minD2 = pm_d;
                 }
               }
             }
           }

           return vec4(pm_bestHash, sqrt(pm_minD2) - sqrt(pm_minD1));
         }`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
           vec4 sampledDiffuseColor = texture2D( map, vMapUv );
           if (uAlbedoLift > 0.001) {
             vec3 srgbTex = pow(max(sampledDiffuseColor.rgb, vec3(0.0001)), vec3(1.0 / 2.2));
             vec3 liftedSrgb = clamp(mix(vec3(0.90), pow(max(srgbTex, vec3(0.0001)), vec3(0.42)) * 1.16, 0.56), 0.50, 1.08);
             vec3 liftedLin = pow(max(liftedSrgb, vec3(0.0)), vec3(2.2));
             sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, liftedLin, uAlbedoLift);
           }
           diffuseColor *= sampledDiffuseColor;
         #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         float pm_dabDist = length(vPmWorldPos - cameraPosition);
         float pm_dabFade = (1.0 - smoothstep(14.0, 42.0, pm_dabDist)) * clamp(uBrushStrength, 0.0, 1.35);
         vec4 pm_dab = vec4(0.5, 0.5, 0.5, 1.0);
         if (pm_dabFade > 0.01) {
           pm_dab = pm_voronoiDab(vPmWorldPos);

           // Subtle per-dab hue / saturation / value jitter in Linear pigment space
           float pm_dabHue = (pm_dab.r - 0.5) * 0.14 * pm_dabFade;
           vec3 pm_dabAxis = vec3(0.57735);
           float pm_dabCs = cos(pm_dabHue);
           float pm_dabSn = sin(pm_dabHue);
           vec3 pm_dabCol = diffuseColor.rgb * pm_dabCs
             + cross(pm_dabAxis, diffuseColor.rgb) * pm_dabSn
             + pm_dabAxis * dot(pm_dabAxis, diffuseColor.rgb) * (1.0 - pm_dabCs);
           float pm_dabLum = dot(pm_dabCol, vec3(0.2126, 0.7152, 0.0722));
           pm_dabCol = mix(vec3(pm_dabLum), pm_dabCol, 1.0 + (pm_dab.b - 0.5) * 0.14 * pm_dabFade);
           pm_dabCol *= 1.0 + (pm_dab.g - 0.5) * 0.11 * pm_dabFade;
           diffuseColor.rgb = max(pm_dabCol, vec3(0.0));

           // Shadow-terminator brush-dab normal perturbation (breaks smooth shadow edges into flat brush dabs!)
           vec3 pm_sunWorld = normalize(uSunDir);
           vec3 pm_geomWorldN = normalize(gl_FrontFacing ? vPmWorldNorm : -vPmWorldNorm);
           float pm_ndl = dot(pm_geomWorldN, pm_sunWorld);
           float pm_termMask = 1.0 - smoothstep(0.0, 0.50, abs(pm_ndl));
           vec3 pm_randTilt = pm_dab.rgb - 0.5;
           vec3 pm_viewTilt = (viewMatrix * vec4(pm_randTilt, 0.0)).xyz;
           pm_viewTilt -= normal * dot(pm_viewTilt, normal);
           float pm_tiltAmp = (0.18 + 0.48 * pm_termMask) * pm_dabFade;
           normal = normalize(normal + pm_viewTilt * pm_tiltAmp);
         }`
      )
      .replace(
        '#include <dithering_fragment>',
        `// 1) Distance-aware Oil-Paint Bristle Texture & Soft Stepped Value Banding
         float pmDist = length(vPmWorldPos - cameraPosition);
         // Equivalent to smoothstep(55.0, 6.0, pmDist) while keeping edge0 < edge1 across all WebGL2 drivers
         float nearFactor = 1.0 - smoothstep(6.0, 55.0, pmDist);
         float midPreserve = smoothstep(0.0, 0.65, nearFactor);
         float effBrush = uBrushStrength * mix(0.24, 1.0, midPreserve);

         float rawBrush = pmOilBrush(vPmWorldPos) - 0.5;
         float microGrain = (pmNoise(vec2(vPmWorldPos.x * 11.5 + vPmWorldPos.z * 7.8, vPmWorldPos.y * 13.0)) - 0.5) * uMicroDetail;
         float oilStroke = rawBrush * mix(0.08, 1.0, midPreserve) + microGrain * nearFactor * 0.65;
         float pmLumaRaw = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));

         // Gently step luminance with bristle-perturbed edges (preserves HDR emissive intensity cleanly)
         float brushPerturbed = clamp(pmLumaRaw + oilStroke * 0.14 * effBrush, 0.0, 1.0);
         float bands = mix(7.0, 5.2, nearFactor);
         float stepped = (floor(brushPerturbed * bands) + smoothstep(0.18, 0.82, fract(brushPerturbed * bands))) / bands;
         float lumaRatio = (stepped + 0.015) / (pmLumaRaw + 0.015);
         float hdrPreserve = 1.0 - smoothstep(1.05, 1.85, pmLumaRaw);
         gl_FragColor.rgb *= mix(1.0, clamp(lumaRatio, 0.74, 1.28), mix(0.18, 0.42, midPreserve) * uBrushStrength * hdrPreserve);
         gl_FragColor.rgb *= (1.0 + oilStroke * (0.14 + 0.045 * uMicroDetail) * effBrush);

         // 2) Calm Sunlit Travertine Warmth vs Airy Cobalt-Periwinkle Shadows
         float pmLuma = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
         float pmShadow = 1.0 - smoothstep(0.035, 0.34, pmLuma + oilStroke * 0.035 + (pm_dab.r - 0.5) * 0.040 * pm_dabFade);
         vec3 ultraFloor = vec3(0.022, 0.056, 0.155) * (0.42 + 0.34 * uShadowLift);
         vec3 cobaltShadow = max(
           mix(gl_FragColor.rgb * vec3(0.70, 0.84, 1.14), uShadowTint * 0.66, 0.48),
           ultraFloor
         );
         gl_FragColor.rgb = mix(gl_FragColor.rgb, max(gl_FragColor.rgb * 0.62, cobaltShadow), pmShadow * (uShadowLift * 0.82));

         // Subtle painterly cool crevice depth on downward-facing surfaces
         vec3 pmN = normalize(vPmWorldNorm);
         float downShade = 1.0 - smoothstep(-0.85, 0.15, pmN.y);
         gl_FragColor.rgb *= mix(vec3(1.0), vec3(0.80, 0.86, 0.96), downShade * 0.24);

         // 3) Soft airy morning cream highlight glow on sunlit ridges (avoids orange stone hotspots)
         float pmHigh = smoothstep(0.42, 0.95, pmLuma) * (1.0 - smoothstep(1.05, 2.0, pmLuma));
         vec3 buttercreamSun = mix(uSunColor, vec3(1.0, 0.98, 0.94), 0.58);
         gl_FragColor.rgb += buttercreamSun * pmHigh * (uHighlightGlow * 0.62);

         // 4) Gentle grazing morning rim light along silhouettes (keeps low-angle bridge stone calm)
         vec3 pmView = normalize(cameraPosition - vPmWorldPos);
         float pmRim = pow(1.0 - max(dot(pmN, pmView), 0.0), 2.4);
         float pmSunFace = clamp(dot(pmN, normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
         gl_FragColor.rgb += buttercreamSun * pmRim * pmSunFace * (uSunRim * 0.60);

         // 5) Balanced painterly pigment saturation (prevents orange/yellow highlight & navy shadow overshoot)
         vec3 clamped = clamp(gl_FragColor.rgb, 0.0, 2.6);
         float g = dot(clamped, vec3(0.299, 0.587, 0.114));
         float satBoost = mix(1.06, 1.0, smoothstep(0.55, 1.35, g));
         gl_FragColor.rgb = max(vec3(0.0), mix(vec3(g), clamped, satBoost));

         // 6) Breathable aerial perspective melt (fogScale = 0 cleanly skips aerial fog inside pocket worlds)
         if (uFogScale > 0.0001) {
           float fogArg = max(pmDist * 0.0020 * uFogScale, 0.00001);
           float pmHaze = (1.0 - exp(-pow(fogArg, 1.4))) * uMistDensity;
           gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(uHorizonColor, uMistColor, 0.45), clamp(pmHaze, 0.0, 0.72));
         }

         #include <dithering_fragment>`
      );
  };

  return mat;
}
