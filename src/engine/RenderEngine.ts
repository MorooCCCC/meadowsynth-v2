import * as THREE from 'three';
import type { OfflineRenderOptions, QualityProfile, RenderTelemetry } from '../types/world';
import { updateOilDabShared } from './OilDabSystem';
import { PainterlyPostPass } from './PainterlyPostPass';
import { setTextureBankAnisotropy } from './TextureBakery';

export interface SceneModule {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  onResize: (width: number, height: number) => void;
  update: (dt: number, elapsed: number) => void;
  setQuality?: (profile: QualityProfile) => void;
  setShadowResolution?: (size: number) => void;
  dispose: () => void;
}

/**
 * Weak-iGPU-friendly core WebGL2 RenderEngine for MeadowSynth V2.
 * - Stencil buffer enabled for zero-extra-pass 3D portal windows
 * - Adaptive DPR & shadow map budget so thin-and-light integrated GPUs stay smooth
 * - Offline 2K+ Halton-jittered SSAA snapshot pipeline with 4K shadow upgrade
 */
export class RenderEngine {
  public readonly renderer: THREE.WebGLRenderer;
  private postPass: PainterlyPostPass;
  private container: HTMLElement;
  private activeModule: SceneModule | null = null;
  private quality: QualityProfile = 'high';

  private rafId = 0;
  private lastNow = performance.now();
  private elapsed = 0;
  private isCapturingOffline = false;
  private disposed = false;
  private resizeObserver: ResizeObserver;

  // Lightweight rolling FPS & draw-call telemetry
  private frameCounter = 0;
  private fpsAccum = 0;
  private onTelemetry?: (t: RenderTelemetry) => void;
  private readonly drawingBufferSize = new THREE.Vector2();

  constructor(
    container: HTMLElement,
    opts: { quality?: QualityProfile; onTelemetry?: (t: RenderTelemetry) => void } = {}
  ) {
    this.container = container;
    this.quality = opts.quality ?? 'high';
    this.onTelemetry = opts.onTelemetry;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      stencil: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.07;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    setTextureBankAnisotropy(Math.min(16, this.renderer.capabilities.getMaxAnisotropy()));
    this.applyQualityProfile(this.quality);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    container.appendChild(this.renderer.domElement);

    this.postPass = new PainterlyPostPass(w, h, this.renderer.getPixelRatio(), this.quality);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    window.addEventListener('resize', this.handleResize);

    this.lastNow = performance.now();
    this.tick();
  }

  public setModule(module: SceneModule) {
    if (this.activeModule) {
      this.activeModule.dispose();
    }
    this.activeModule = module;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    module.setQuality?.(this.quality);
    module.onResize(w, h);
  }

  public setQuality(profile: QualityProfile) {
    this.quality = profile;
    this.applyQualityProfile(profile);
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.postPass.setQuality(profile, w, h, this.renderer.getPixelRatio());
    this.activeModule?.setQuality?.(profile);
    this.handleResize();
  }

  public getQuality(): QualityProfile {
    return this.quality;
  }

  /** Live-resolution PNG snapshot capture (automatically includes Painterly Brush + Sky Bloom post-pass!) */
  public captureSnapshotDataURL(): string {
    if (this.activeModule) {
      this.renderer.getDrawingBufferSize(this.drawingBufferSize);
      updateOilDabShared(
        this.activeModule.camera,
        this.drawingBufferSize.y,
        this.elapsed,
        this.quality,
        false
      );
      this.postPass.render(this.renderer, this.activeModule.scene, this.activeModule.camera);
    }
    return this.renderer.domElement.toDataURL('image/png');
  }

  /**
   * Offline Ultra 2K+ Halton-Jittered SSAA PNG Capture:
   * - Temporarily pauses live RAF loop and boosts shadow map resolution to 4096
   * - Resizes renderer internally without altering CSS layout (`updateStyle = false`)
   * - Accumulates jittered linear HDR frames via PainterlyPostPass, renders crisp painterly post, and restores live view
   */
  public async renderOfflineSnapshot(opts: OfflineRenderOptions = {}): Promise<string> {
    if (!this.activeModule || this.disposed || this.isCapturingOffline) {
      return '';
    }

    this.isCapturingOffline = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }

    const moduleRef = this.activeModule;
    const cam = moduleRef.camera;
    const maxTex = this.renderer.capabilities.maxTextureSize || 4096;

    let width = Math.max(2, Math.round(opts.width ?? 2560));
    let height = Math.max(2, Math.round(opts.height ?? 1440));
    if (width > maxTex || height > maxTex) {
      const scale = Math.min(maxTex / width, maxTex / height);
      width = Math.max(2, Math.floor(width * scale));
      height = Math.max(2, Math.floor(height * scale));
    }
    const samples = Math.max(1, Math.min(8, Math.round(opts.samples ?? 4)));

    const currentSize = new THREE.Vector2();
    this.renderer.getSize(currentSize);
    const prevW = currentSize.x > 0 ? currentSize.x : this.container.clientWidth || window.innerWidth;
    const prevH = currentSize.y > 0 ? currentSize.y : this.container.clientHeight || window.innerHeight;
    const prevDpr = this.renderer.getPixelRatio();
    const prevQuality = this.quality;
    const prevAspect = cam.aspect;

    try {
      moduleRef.setShadowResolution?.(Math.min(4096, maxTex));
      cam.aspect = width / height;
      cam.updateProjectionMatrix();

      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width, height, false);

      updateOilDabShared(cam, height, this.elapsed, this.quality, true);

      this.postPass.renderAccumulatedOffline(
        this.renderer,
        moduleRef.scene,
        cam,
        width,
        height,
        samples
      );

      return this.renderer.domElement.toDataURL('image/png');
    } finally {
      moduleRef.setShadowResolution?.(prevQuality === 'igpu' ? 1024 : 2048);
      cam.aspect = prevAspect;
      cam.updateProjectionMatrix();

      this.renderer.setPixelRatio(prevDpr);
      this.renderer.setSize(prevW, prevH, false);
      this.postPass.setSize(prevW, prevH, prevDpr);
      this.renderer.getDrawingBufferSize(this.drawingBufferSize);
      updateOilDabShared(cam, this.drawingBufferSize.y, this.elapsed, prevQuality, false);
      this.postPass.render(this.renderer, moduleRef.scene, cam);

      this.isCapturingOffline = false;
      if (!this.disposed) {
        this.lastNow = performance.now();
        this.rafId = requestAnimationFrame(this.tick);
      }
    }
  }

  private applyQualityProfile(profile: QualityProfile) {
    const rawDpr = window.devicePixelRatio || 1;
    // Weak iGPU mode caps DPR cleanly at 1.15; High mode caps at 1.75 (never wasteful 3x fillrate!)
    const cap = profile === 'igpu' ? 1.15 : 1.75;
    this.renderer.setPixelRatio(Math.min(rawDpr, cap));
  }

  private handleResize = () => {
    if (this.isCapturingOffline || this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.postPass.setSize(w, h, this.renderer.getPixelRatio());
    this.activeModule?.onResize(w, h);
  };

  private tick = () => {
    if (this.disposed || this.isCapturingOffline) return;
    this.rafId = requestAnimationFrame(this.tick);
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastNow) / 1000));
    this.lastNow = now;
    this.elapsed += dt;

    if (this.activeModule) {
      this.activeModule.update(dt, this.elapsed);
      this.renderer.getDrawingBufferSize(this.drawingBufferSize);
      updateOilDabShared(
        this.activeModule.camera,
        this.drawingBufferSize.y,
        this.elapsed,
        this.quality,
        false
      );
      this.postPass.render(this.renderer, this.activeModule.scene, this.activeModule.camera);
    }

    this.frameCounter++;
    this.fpsAccum += dt;
    if (this.fpsAccum >= 0.45) {
      const fps = Math.round(this.frameCounter / this.fpsAccum);
      const stats = this.postPass.lastSceneStats;
      this.onTelemetry?.({
        fps,
        drawCalls: stats.calls + 1,
        triangles: stats.triangles,
        dpr: Number(this.renderer.getPixelRatio().toFixed(2)),
      });
      this.frameCounter = 0;
      this.fpsAccum = 0;
    }
  };

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.handleResize);
    this.activeModule?.dispose();
    this.activeModule = null;
    this.postPass.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
