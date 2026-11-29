import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  CameraPresetId,
  PortalHoverState,
  PortalId,
  QualityProfile,
  WorldMapSpec,
} from '../types/world';
import { createAtelierAtmosphere } from '../engine/AtmosphereSystem';
import { OIL_DAB_SHARED } from '../engine/OilDabSystem';
import { WORLD_ATMO_UNIFORMS } from '../engine/PainterlyMaterial';
import type { SceneModule } from '../engine/RenderEngine';
import { getPainterlyTextureBank } from '../engine/TextureBakery';
import { createMeadowTraveler } from '../character/MeadowTraveler';
import { AtelierPreviewAudio } from './AtelierPreviewAudio';
import { createAtelierGateways } from './modules/AtelierGateways';
import { createBotanicalBorders } from './modules/BotanicalBorders';
import { createCloudCastle } from './modules/CloudCastle';
import { createCloudSea } from './modules/CloudSea';
import { createEmeraldForestTrees } from './modules/EmeraldForestTrees';
import { createForestStreamWater } from './modules/ForestStreamWater';
import { createMagicParticles } from './modules/MagicParticles';
import { createPergolaArcadeWorld } from './modules/PergolaArcadeWorld';
import { createTerraceDeck } from './modules/TerraceDeck';
import {
  BRIDGE_ANGLE,
  BRIDGE_LENGTH,
  BRIDGE_START_DIST,
  BRIDGE_WIDTH,
  CAMERA_PRESETS,
  DEFAULT_CAM_FOV,
  DEFAULT_CAM_POS,
  DEFAULT_CAM_TARGET,
  GATEWAY_PLACEMENTS,
  TERRACE_CENTER,
  TERRACE_RADIUS,
  TRAVELER_START,
  TRAVELER_START_YAW,
  type PocketWorldHandle,
} from './modules/types';
import { createViaductFoundation } from './modules/ViaductFoundation';
import { createWheatWindmillWorld } from './modules/WheatWindmillWorld';

export interface CloudAtelierCallbacks {
  onPortalFocusChange: (state: PortalHoverState | null) => void;
  onPortalEnterRequested: (spec: WorldMapSpec) => void;
  onUserInteracted: () => void;
}

/**
 * Cloud Atelier Hero Scene — Stage 0 Conservatory Terrace & Three Equal-Height Living Stencil Gateways
 * - Airy morning Van Gogh impasto sky, towering upper-left cumulus cloud mountain, sculpted cloud sea, stone viaduct & deck
 * - Three equal-stature Art Nouveau copper-canopy gateways (`scale: 1.14`) framing live 3D oil-dab stencil pocket worlds
 * - Straw-hat lantern traveler with WASD / click-to-walk / Shift sprint / Space hop
 * - Elastic follow camera + deterministic camera presets for art inspection & 2K SSAA capture
 */
export class CloudAtelierScene implements SceneModule {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private domElement: HTMLElement;
  private controls: OrbitControls;
  private atmosphere: ReturnType<typeof createAtelierAtmosphere>;
  private cloudCastle: ReturnType<typeof createCloudCastle>;
  private cloudSea: ReturnType<typeof createCloudSea>;
  private terraceDeck: ReturnType<typeof createTerraceDeck>;
  private viaduct: ReturnType<typeof createViaductFoundation>;
  private gateways: ReturnType<typeof createAtelierGateways>;
  private botanicalBorders: ReturnType<typeof createBotanicalBorders>;
  private traveler: ReturnType<typeof createMeadowTraveler>;
  private magicParticles: ReturnType<typeof createMagicParticles>;

  private emeraldTrees: PocketWorldHandle;
  private forestWater: PocketWorldHandle;
  private wheatWindmill: PocketWorldHandle;
  private pergolaArcade: PocketWorldHandle;
  private pocketWorldSlots: Array<{ portalIndex: 0 | 1 | 2; handle: PocketWorldHandle }>;

  private audio: AtelierPreviewAudio;
  private callbacks: CloudAtelierCallbacks;

  // Click-to-walk golden brushstroke ripple marker on the terrace flagstones
  private clickRipple: THREE.Mesh;
  private clickRippleMat: THREE.ShaderMaterial;
  private clickRippleAge = 99;

  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2(0, 0);
  private pointerParallax = new THREE.Vector2(0, 0);
  private downX = 0;
  private downY = 0;
  private pointerDragged = false;

  private hoveredPortalId: PortalId | null = null;
  private activeFocusId: PortalId | null = null;
  private portalBoosts: [number, number, number] = [0, 0, 0];
  private presetLocked = false;
  private userHasOrbited = false;
  private resettingCamera = false;
  private enteringPortal: PortalId | null = null;
  private enterElapsed = 0;

  private pressedKeys = new Set<string>();
  private prevTravelerPos = TRAVELER_START.clone();
  private smoothedDelta = new THREE.Vector3();
  private tmpVec = new THREE.Vector3();
  private tmpLook = new THREE.Vector3();
  private tmpFwd = new THREE.Vector3();
  private tmpRight = new THREE.Vector3();
  private tmpStepDelta = new THREE.Vector3();
  private tmpApproach = new THREE.Vector3();
  private tmpProj = new THREE.Vector3();
  private lastFocusId: PortalId | null = null;
  private lastScreenX = -999;
  private lastScreenY = -999;
  private lastFocusSource: 'hover' | 'proximity' = 'hover';

  private readonly bridgeDir = new THREE.Vector2(Math.sin(BRIDGE_ANGLE), Math.cos(BRIDGE_ANGLE));
  private readonly bridgeRight = new THREE.Vector2(Math.cos(BRIDGE_ANGLE), -Math.sin(BRIDGE_ANGLE));

  constructor(domElement: HTMLElement, callbacks: CloudAtelierCallbacks) {
    this.domElement = domElement;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    const w = domElement.clientWidth || window.innerWidth;
    const h = domElement.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(DEFAULT_CAM_FOV, w / Math.max(1, h), 0.25, 420);
    this.camera.position.copy(DEFAULT_CAM_POS);

    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.copy(DEFAULT_CAM_TARGET);
    this.controls.minDistance = 3.2;
    this.controls.maxDistance = 36;
    this.controls.maxPolarAngle = Math.PI * 0.56;
    this.controls.update();

    this.controls.addEventListener('start', this.onControlsStart);

    // 1) Atmosphere, sky dome, lighting & exterior world modules
    this.atmosphere = createAtelierAtmosphere(this.scene);

    this.cloudCastle = createCloudCastle();
    this.scene.add(this.cloudCastle.group);

    this.cloudSea = createCloudSea();
    this.scene.add(this.cloudSea.group);

    this.terraceDeck = createTerraceDeck();
    this.scene.add(this.terraceDeck.group);

    this.viaduct = createViaductFoundation();
    this.scene.add(this.viaduct.group);

    this.gateways = createAtelierGateways();
    this.scene.add(this.gateways.group);

    const leftCfg = GATEWAY_PLACEMENTS[0];
    const centerCfg = GATEWAY_PLACEMENTS[1];
    const rightCfg = GATEWAY_PLACEMENTS[2];

    this.botanicalBorders = createBotanicalBorders(rightCfg.stencilRef);
    this.scene.add(this.botanicalBorders.group);

    WORLD_ATMO_UNIFORMS.uTravelerPos.value.copy(TRAVELER_START);
    OIL_DAB_SHARED.uTravelerPos.value.copy(TRAVELER_START);
    this.traveler = createMeadowTraveler(TRAVELER_START, TRAVELER_START_YAW);
    this.scene.add(this.traveler.root);

    this.magicParticles = createMagicParticles();
    this.scene.add(this.magicParticles.group);

    // 2) Mount the 3 living stencil pocket worlds directly inside their gateway local roots
    const bank = getPainterlyTextureBank();
    const portalById = (id: PortalId) => this.gateways.portals.find((p) => p.id === id)!;
    const leftPortal = portalById(leftCfg.id);
    const centerPortal = portalById(centerCfg.id);
    const rightPortal = portalById(rightCfg.id);

    this.emeraldTrees = createEmeraldForestTrees(leftCfg.stencilRef, bank);
    this.forestWater = createForestStreamWater(leftCfg.stencilRef, bank);
    leftPortal.root.add(this.emeraldTrees.group, this.forestWater.group);

    this.wheatWindmill = createWheatWindmillWorld(centerCfg.stencilRef, bank);
    centerPortal.root.add(this.wheatWindmill.group);

    this.pergolaArcade = createPergolaArcadeWorld(rightCfg.stencilRef, bank);
    rightPortal.root.add(
      this.pergolaArcade.group,
      this.botanicalBorders.pergolaInteriorVines
    );

    this.pocketWorldSlots = [
      { portalIndex: leftPortal.index, handle: this.emeraldTrees },
      { portalIndex: leftPortal.index, handle: this.forestWater },
      { portalIndex: centerPortal.index, handle: this.wheatWindmill },
      { portalIndex: rightPortal.index, handle: this.pergolaArcade },
    ];

    // 3) Click-to-walk golden brushstroke ripple marker on flagstones
    const rippleGeo = new THREE.PlaneGeometry(1.3, 1.3);
    rippleGeo.rotateX(-Math.PI * 0.5);
    this.clickRippleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uProgress: { value: 1.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: `
        uniform float uProgress;
        varying vec2 vUv;
        void main() {
          if (uProgress >= 1.0) discard;
          float d = length(vUv - 0.5) * 2.0;
          float r = mix(0.15, 0.92, uProgress);
          float ring = smoothstep(0.16, 0.0, abs(d - r));
          float fade = (1.0 - uProgress) * (1.0 - uProgress);
          gl_FragColor = vec4(1.0, 0.88, 0.52, ring * fade * 0.85);
        }
      `,
    });
    this.clickRipple = new THREE.Mesh(rippleGeo, this.clickRippleMat);
    this.clickRipple.position.set(0, 0.085, 0);
    this.clickRipple.renderOrder = 6;
    this.clickRipple.visible = false;
    this.scene.add(this.clickRipple);

    this.audio = new AtelierPreviewAudio();

    domElement.addEventListener('pointermove', this.onPointerMove);
    domElement.addEventListener('pointerleave', this.onPointerLeave);
    domElement.addEventListener('pointerdown', this.onPointerDown);
    domElement.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  public setQuality(profile: QualityProfile) {
    this.atmosphere.setQuality(profile);
    OIL_DAB_SHARED.uDabKeep.value = profile === 'igpu' ? 0.58 : 0.92;
    OIL_DAB_SHARED.uImpasto.value = profile === 'igpu' ? 0.95 : 1.12;
  }

  public setShadowResolution(size: number) {
    this.atmosphere.setShadowResolution(size);
  }

  public setMuted(muted: boolean) {
    this.audio.setMuted(muted);
  }

  public setCameraPreset(preset: CameraPresetId) {
    const p = CAMERA_PRESETS[preset];
    if (!p) return;

    this.hoveredPortalId = null;
    this.traveler.setCuriosityTarget(null);
    this.pointerParallax.set(0, 0);

    if (preset === 'ref0') {
      this.presetLocked = false;
      this.userHasOrbited = false;
      this.resettingCamera = false;
      this.enteringPortal = null;
      // Clear any active walkTo / velocity cleanly without triggering arrival squash
      this.traveler.setVelocityInput(0.1, 0);
      this.traveler.setVelocityInput(0, 0);
      this.traveler.root.position.copy(TRAVELER_START);
      this.traveler.root.rotation.y = TRAVELER_START_YAW;
      this.prevTravelerPos.copy(TRAVELER_START);
      this.smoothedDelta.set(0, 0, 0);
      WORLD_ATMO_UNIFORMS.uTravelerPos.value.copy(TRAVELER_START);
      OIL_DAB_SHARED.uTravelerPos.value.copy(TRAVELER_START);
    } else {
      this.presetLocked = true;
      this.userHasOrbited = true;
      this.resettingCamera = false;
      this.enteringPortal = null;
    }

    const prevDamping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.camera.position.set(p.pos[0], p.pos[1], p.pos[2]);
    this.controls.target.set(p.target[0], p.target[1], p.target[2]);
    this.camera.fov = p.fov ?? DEFAULT_CAM_FOV;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.controls.enableDamping = prevDamping;
  }

  public resetToRef0View() {
    this.setCameraPreset('ref0');
  }

  public focusPortalFromUI(id: PortalId) {
    this.audio.unlock();
    this.callbacks.onUserInteracted();
    const portal = this.gateways.portals.find((p) => p.id === id);
    if (!portal) return;

    this.presetLocked = false;
    this.traveler.walkTo(portal.approachPoint, () => {
      this.traveler.facePoint(portal.worldCenter);
    });
  }

  public triggerEnterPortal(id: PortalId) {
    const portal = this.gateways.portals.find((p) => p.id === id);
    if (!portal) return;
    this.audio.unlock();
    this.callbacks.onUserInteracted();
    this.presetLocked = false;

    if (portal.spec.status !== 'ready') {
      this.traveler.walkTo(portal.approachPoint, () => {
        this.traveler.facePoint(portal.worldCenter);
      });
      this.callbacks.onPortalEnterRequested(portal.spec);
      return;
    }

    this.enteringPortal = id;
    this.enterElapsed = 0;
    this.traveler.walkTo(portal.entryPoint, () => {
      this.callbacks.onPortalEnterRequested(portal.spec);
    });
  }

  public onResize(width: number, height: number) {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  private onControlsStart = () => {
    this.presetLocked = false;
    if (!this.resettingCamera) {
      this.userHasOrbited = true;
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.domElement.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    this.pointerNdc.set(nx, ny);
    this.pointerParallax.set(nx, ny);

    if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 6) {
      this.pointerDragged = true;
    }

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hitTargets = this.gateways.portals.map((p) => p.hitMesh);
    const hits = this.raycaster.intersectObjects(hitTargets, false);
    const nextHover = (hits[0]?.object.userData.portalId as PortalId | undefined) ?? null;
    if (nextHover !== this.hoveredPortalId) {
      this.hoveredPortalId = nextHover;
      this.domElement.style.cursor = nextHover ? 'pointer' : 'grab';
      const hoveredPortal = nextHover
        ? this.gateways.portals.find((p) => p.id === nextHover)
        : null;
      this.traveler.setCuriosityTarget(hoveredPortal ? hoveredPortal.worldCenter : null);
      if (nextHover) {
        this.callbacks.onUserInteracted();
      }
    }
  };

  private onPointerLeave = () => {
    if (this.hoveredPortalId !== null) {
      this.hoveredPortalId = null;
      this.domElement.style.cursor = 'grab';
      this.traveler.setCuriosityTarget(null);
    }
  };

  private onPointerDown = (e: PointerEvent) => {
    this.audio.unlock();
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.pointerDragged = false;
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.button !== 0 || this.pointerDragged || this.enteringPortal) return;
    this.callbacks.onUserInteracted();

    const rect = this.domElement.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);

    // 1) Clicking a gateway directly initiates walk-in / entry preview
    const portalHits = this.raycaster.intersectObjects(
      this.gateways.portals.map((p) => p.hitMesh),
      false
    );
    if (portalHits.length > 0) {
      const pid = portalHits[0].object.userData.portalId as PortalId;
      this.triggerEnterPortal(pid);
      return;
    }

    // 2) Clicking anywhere on the terrace or approach bridge sends Traveler walking there
    const floorHits = this.raycaster.intersectObject(this.terraceDeck.walkableMesh, false);
    if (floorHits.length > 0) {
      const pt = floorHits[0].point;
      this.presetLocked = false;
      this.traveler.walkTo(pt);
      this.clickRipple.position.set(pt.x, 0.085, pt.z);
      this.clickRipple.visible = true;
      this.clickRippleAge = 0;
    }
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      this.pressedKeys.add(k);
      this.presetLocked = false;
      this.audio.unlock();
      this.callbacks.onUserInteracted();
    } else if (k === 'shift') {
      this.traveler.setSprinting(true);
    } else if (e.code === 'Space' && !this.enteringPortal) {
      e.preventDefault();
      this.presetLocked = false;
      this.audio.unlock();
      this.callbacks.onUserInteracted();
      this.traveler.jump();
    } else if (k === 'enter' && this.activeFocusId) {
      this.triggerEnterPortal(this.activeFocusId);
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    this.pressedKeys.delete(k);
    if (k === 'shift') {
      this.traveler.setSprinting(false);
    }
  };

  /** Keeps Traveler safely on the circular stone terrace + approach bridge deck */
  private clampWalkablePosition = (pos: THREE.Vector3) => {
    const dx = pos.x - TERRACE_CENTER.x;
    const dz = pos.z - TERRACE_CENTER.z;
    const dist = Math.hypot(dx, dz);

    const maxCircleR = TERRACE_RADIUS - 0.65;
    if (dist <= maxCircleR) {
      pos.y = TRAVELER_START.y;
      return;
    }

    const bridgeMinAlong = BRIDGE_START_DIST - 0.85;
    const bridgeMaxAlong = BRIDGE_START_DIST + BRIDGE_LENGTH - 0.55;
    const bridgeMaxLateral = Math.max(0.6, BRIDGE_WIDTH * 0.5 - 0.58);

    const along = dx * this.bridgeDir.x + dz * this.bridgeDir.y;
    const lateral = dx * this.bridgeRight.x + dz * this.bridgeRight.y;

    if (
      along >= bridgeMinAlong &&
      along <= bridgeMaxAlong &&
      Math.abs(lateral) <= bridgeMaxLateral
    ) {
      pos.y = TRAVELER_START.y;
      return;
    }

    if (along > bridgeMinAlong && Math.abs(lateral) < BRIDGE_WIDTH) {
      const clampedAlong = THREE.MathUtils.clamp(along, bridgeMinAlong, bridgeMaxAlong);
      const clampedLat = THREE.MathUtils.clamp(lateral, -bridgeMaxLateral, bridgeMaxLateral);
      pos.x = TERRACE_CENTER.x + this.bridgeDir.x * clampedAlong + this.bridgeRight.x * clampedLat;
      pos.z = TERRACE_CENTER.z + this.bridgeDir.y * clampedAlong + this.bridgeRight.y * clampedLat;
    } else {
      const inv = maxCircleR / Math.max(0.001, dist);
      pos.x = TERRACE_CENTER.x + dx * inv;
      pos.z = TERRACE_CENTER.z + dz * inv;
    }
    pos.y = TRAVELER_START.y;
  };

  public update(dt: number, elapsed: number) {
    // 1) Process WASD / Arrow movement relative to current camera facing
    let inF = 0;
    let inR = 0;
    if (this.pressedKeys.has('w') || this.pressedKeys.has('arrowup')) inF += 1;
    if (this.pressedKeys.has('s') || this.pressedKeys.has('arrowdown')) inF -= 1;
    if (this.pressedKeys.has('d') || this.pressedKeys.has('arrowright')) inR += 1;
    if (this.pressedKeys.has('a') || this.pressedKeys.has('arrowleft')) inR -= 1;

    if ((inF !== 0 || inR !== 0) && !this.enteringPortal) {
      this.presetLocked = false;
      this.camera.getWorldDirection(this.tmpFwd);
      this.tmpFwd.y = 0;
      if (this.tmpFwd.lengthSq() > 1e-6) {
        this.tmpFwd.normalize();
      } else {
        this.tmpFwd.set(0, 0, -1);
      }
      this.tmpRight.set(-this.tmpFwd.z, 0, this.tmpFwd.x);
      this.traveler.setVelocityInput(
        this.tmpFwd.x * inF + this.tmpRight.x * inR,
        this.tmpFwd.z * inF + this.tmpRight.z * inR
      );
    } else {
      this.traveler.setVelocityInput(0, 0);
    }

    this.traveler.update(dt, elapsed, this.clampWalkablePosition);

    // Update click-to-walk golden brush ripple animation
    if (this.clickRippleAge < 0.72) {
      this.clickRippleAge += dt;
      const p = Math.min(1, this.clickRippleAge / 0.72);
      this.clickRippleMat.uniforms.uProgress.value = p;
      if (p >= 1) this.clickRipple.visible = false;
    }

    // 2) Proximity + Hover portal focus detection
    let proximityId: PortalId | null = null;
    let bestDist = 4.6;
    for (const p of this.gateways.portals) {
      const d = Math.hypot(
        this.traveler.position.x - p.worldCenter.x,
        this.traveler.position.z - p.worldCenter.z
      );
      if (d < bestDist) {
        bestDist = d;
        proximityId = p.id;
      }
    }

    const focusId: PortalId | null = this.hoveredPortalId ?? proximityId;
    const focusSource: 'hover' | 'proximity' = this.hoveredPortalId ? 'hover' : 'proximity';

    if (focusId !== this.activeFocusId) {
      this.activeFocusId = focusId;
      this.gateways.setHighlightedPortal(focusId);
      this.audio.previewPortal(focusId);
    }

    // Smoothly lerp portal boosts [0..1] and push to terrace floor spills, magic particles & pocket worlds
    const boostAlpha = 1 - Math.exp(-Math.max(0.001, dt) * 6.5);
    for (const p of this.gateways.portals) {
      const targetBoost = focusId === p.id ? 1 : 0;
      this.portalBoosts[p.index] = THREE.MathUtils.lerp(
        this.portalBoosts[p.index],
        targetBoost,
        boostAlpha
      );
      this.terraceDeck.setPortalSpillBoost(p.index, this.portalBoosts[p.index]);
      this.magicParticles.setPortalBoost(p.index, this.portalBoosts[p.index]);
    }

    // 3) Camera choreography (Preset Lock / Portal Entry / Elastic Follow / Orbit Follow)
    const followAlpha = 1 - Math.exp(-dt * 4.8);
    this.tmpStepDelta.subVectors(this.traveler.position, this.prevTravelerPos);
    this.tmpStepDelta.y = 0;
    this.prevTravelerPos.copy(this.traveler.position);

    if (this.enteringPortal) {
      this.enterElapsed += dt;
      const p = this.gateways.portals.find((it) => it.id === this.enteringPortal)!;
      this.tmpApproach.copy(p.approachPoint).add(this.tmpVec.set(-0.6, 2.0, 2.1));
      this.camera.position.lerp(this.tmpApproach, 1 - Math.exp(-dt * 2.8));
      this.controls.target.lerp(p.worldCenter, 1 - Math.exp(-dt * 3.6));
      this.controls.update();
    } else if (this.presetLocked) {
      // Deterministic preset hold: only apply OrbitControls update, never pull toward traveler
      this.controls.update();
    } else if (this.resettingCamera) {
      this.camera.position.lerp(DEFAULT_CAM_POS, 1 - Math.exp(-dt * 5.6));
      this.controls.target.lerp(DEFAULT_CAM_TARGET, 1 - Math.exp(-dt * 5.6));
      this.controls.update();
      if (this.camera.position.distanceTo(DEFAULT_CAM_POS) < 0.05) {
        this.resettingCamera = false;
      }
    } else if (!this.userHasOrbited) {
      const rawDeltaX = this.traveler.position.x - TRAVELER_START.x;
      const rawDeltaZ = this.traveler.position.z - TRAVELER_START.z;
      this.smoothedDelta.x = THREE.MathUtils.lerp(
        this.smoothedDelta.x,
        rawDeltaX,
        1 - Math.exp(-dt * 5.5)
      );
      this.smoothedDelta.z = THREE.MathUtils.lerp(
        this.smoothedDelta.z,
        rawDeltaZ,
        1 - Math.exp(-dt * 5.5)
      );

      const depthProgress = THREE.MathUtils.clamp(-this.smoothedDelta.z / 12.0, 0, 1);
      const tVel = this.traveler.getVelocity();

      this.tmpVec.set(
        DEFAULT_CAM_POS.x + this.smoothedDelta.x * 0.86 + this.pointerParallax.x * 0.34,
        DEFAULT_CAM_POS.y + depthProgress * 0.38 + this.pointerParallax.y * 0.18,
        DEFAULT_CAM_POS.z + this.smoothedDelta.z * 0.80
      );

      this.tmpLook.set(
        DEFAULT_CAM_TARGET.x + this.smoothedDelta.x * 0.82 + tVel.x * 0.28,
        DEFAULT_CAM_TARGET.y - depthProgress * 0.18,
        DEFAULT_CAM_TARGET.z + this.smoothedDelta.z * 0.72 + tVel.z * 0.24
      );

      if (focusId) {
        const fp = this.gateways.portals.find((it) => it.id === focusId);
        if (fp) {
          const leanAmt = focusSource === 'proximity' ? 0.22 : 0.12;
          this.tmpLook.lerp(fp.worldCenter, leanAmt);
          this.tmpApproach.copy(fp.approachPoint).setY(2.45);
          this.tmpVec.lerp(
            this.tmpApproach,
            focusSource === 'proximity' ? 0.14 : 0.05
          );
        }
      }

      this.camera.position.lerp(this.tmpVec, followAlpha);
      this.controls.target.lerp(this.tmpLook, followAlpha);
      this.controls.update();
    } else {
      if (this.tmpStepDelta.lengthSq() > 0.000001) {
        this.camera.position.add(this.tmpStepDelta);
        this.controls.target.add(this.tmpStepDelta);
      }
      this.controls.update();
    }

    // 4) Update atmosphere, exterior modules & stencil pocket worlds
    this.atmosphere.update(dt, elapsed);
    this.cloudCastle.update(dt, elapsed);
    this.cloudSea.update(dt, elapsed);
    this.terraceDeck.update(dt, elapsed);
    this.viaduct.update(dt, elapsed);
    this.gateways.update(dt, elapsed);
    this.botanicalBorders.update(dt, elapsed);
    this.magicParticles.update(dt, elapsed);

    for (const slot of this.pocketWorldSlots) {
      slot.handle.update(dt, elapsed, this.portalBoosts[slot.portalIndex]);
    }

    // 5) Project focused gateway lintel anchor into 2D screen coords for floating info card
    if (focusId && !this.enteringPortal) {
      const fp = this.gateways.portals.find((it) => it.id === focusId)!;
      this.tmpProj.copy(fp.lintelAnchor).project(this.camera);
      if (this.tmpProj.z >= -1 && this.tmpProj.z <= 1) {
        const w = this.domElement.clientWidth || window.innerWidth;
        const h = this.domElement.clientHeight || window.innerHeight;
        const sx = Math.round((this.tmpProj.x * 0.5 + 0.5) * w);
        const sy = Math.round((-this.tmpProj.y * 0.5 + 0.5) * h);

        if (
          fp.id !== this.lastFocusId ||
          Math.abs(sx - this.lastScreenX) > 2 ||
          Math.abs(sy - this.lastScreenY) > 2 ||
          focusSource !== this.lastFocusSource
        ) {
          this.lastFocusId = fp.id;
          this.lastScreenX = sx;
          this.lastScreenY = sy;
          this.lastFocusSource = focusSource;
          this.callbacks.onPortalFocusChange({
            portalId: fp.id,
            spec: fp.spec,
            screenX: sx,
            screenY: sy,
            source: focusSource,
          });
        }
      } else if (this.lastScreenX !== -999 || this.lastFocusId !== null) {
        this.lastFocusId = null;
        this.lastScreenX = -999;
        this.lastScreenY = -999;
        this.callbacks.onPortalFocusChange(null);
      }
    } else if (this.lastScreenX !== -999 || this.lastFocusId !== null) {
      this.lastFocusId = null;
      this.lastScreenX = -999;
      this.lastScreenY = -999;
      this.callbacks.onPortalFocusChange(null);
    }
  }

  public dispose() {
    this.controls.removeEventListener('start', this.onControlsStart);
    this.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.domElement.removeEventListener('pointerleave', this.onPointerLeave);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.domElement.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);

    this.clickRipple.geometry.dispose();
    this.clickRippleMat.dispose();
    this.controls.dispose();
    this.audio.dispose();

    this.traveler.dispose();
    for (const slot of this.pocketWorldSlots) {
      slot.handle.dispose();
    }
    this.magicParticles.dispose();
    this.botanicalBorders.dispose();
    this.gateways.dispose();
    this.viaduct.dispose();
    this.terraceDeck.dispose();
    this.cloudSea.dispose();
    this.cloudCastle.dispose();
    this.atmosphere.dispose();
    getPainterlyTextureBank().dispose();
  }
}
