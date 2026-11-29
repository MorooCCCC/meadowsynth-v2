import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Compass,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  CameraPresetId,
  OfflineRenderOptions,
  PortalHoverState,
  QualityProfile,
  RenderTelemetry,
  WorldMapSpec,
} from './types/world';
import type { MeadowStudioBridge } from './atelier/modules/types';
import { RenderEngine } from './engine/RenderEngine';
import { CloudAtelierScene } from './atelier/CloudAtelierScene';
import './styles.css';

declare global {
  interface Window {
    __MEADOW_STUDIO__?: MeadowStudioBridge;
  }
}

const CAMERA_PRESET_ITEMS: ReadonlyArray<{ id: CameraPresetId; label: string; title: string }> = [
  { id: 'ref0', label: '对标图0', title: '回到 1:1 对标图 0 主构图与草帽提灯旅人初始站位' },
  { id: 'water_closeup', label: '瀑布特写', title: '左门翠竹飞瀑与溪潭水花特写' },
  { id: 'gateways_closeup', label: '门廊细节', title: '新艺术铜顶门廊与藤蔓花架细节' },
  { id: 'traveler_bridge', label: '旅人桥拱', title: '石桥拱门与草帽提灯旅人特写' },
  { id: 'castle_windmill', label: '晨云风车', title: '晨光厚涂积云与麦浪风车远眺' },
];

export function App() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<RenderEngine | null>(null);
  const atelierRef = useRef<CloudAtelierScene | null>(null);

  const [quality, setQuality] = useState<QualityProfile>('high');
  const [activePreset, setActivePreset] = useState<CameraPresetId>('ref0');
  const [muted, setMuted] = useState(false);
  const [hudHidden, setHudHidden] = useState(false);
  const [captureClean, setCaptureClean] = useState(false);
  const [isOfflineRendering, setIsOfflineRendering] = useState(false);
  const [telemetry, setTelemetry] = useState<RenderTelemetry>({
    fps: 60,
    drawCalls: 0,
    triangles: 0,
    dpr: 1,
  });

  const telemetryRef = useRef<RenderTelemetry>(telemetry);
  const qualityRef = useRef<QualityProfile>(quality);

  const [titleFaded, setTitleFaded] = useState(false);
  const [showIntroWhisper, setShowIntroWhisper] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);

  const [portalFocus, setPortalFocus] = useState<PortalHoverState | null>(null);
  const [enteredSpec, setEnteredSpec] = useState<WorldMapSpec | null>(null);
  const [tbdNotice, setTbdNotice] = useState<string | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const engine = new RenderEngine(el, {
      quality: qualityRef.current,
      onTelemetry: (t) => {
        telemetryRef.current = t;
        setTelemetry(t);
      },
    });

    const atelier = new CloudAtelierScene(engine.renderer.domElement, {
      onPortalFocusChange: (state) => setPortalFocus(state),
      onPortalEnterRequested: (spec) => {
        if (spec.status === 'ready') {
          setEnteredSpec(spec);
        } else {
          setTbdNotice(
            `「${spec.title}」对应的独立地图仍在待定构思中，当前请步入右侧「马蹄湾海岸农庄 · 微雨石墙花架廊门」`
          );
        }
      },
      onUserInteracted: () => {
        setHasInteracted(true);
      },
    });

    engine.setModule(atelier);
    engineRef.current = engine;
    atelierRef.current = atelier;

    window.__MEADOW_STUDIO__ = {
      ready: true,
      setHudHidden: (hidden: boolean) => {
        setCaptureClean(hidden);
        setHudHidden(hidden);
      },
      setQuality: (q: QualityProfile) => {
        qualityRef.current = q;
        setQuality(q);
        engineRef.current?.setQuality(q);
      },
      setCameraPreset: (preset: CameraPresetId) => {
        setEnteredSpec(null);
        setActivePreset(preset);
        atelierRef.current?.setCameraPreset(preset);
      },
      renderOffline: async (opts?: OfflineRenderOptions) => {
        if (!engineRef.current) return '';
        return engineRef.current.renderOfflineSnapshot(opts);
      },
      getTelemetry: () => telemetryRef.current,
    };

    // Gentle poetic arrival choreography: fade title at 2.4s, whisper guidance at 1.8s if idle
    const tTitle = window.setTimeout(() => setTitleFaded(true), 2400);
    const tWhisper = window.setTimeout(() => setShowIntroWhisper(true), 1800);

    return () => {
      window.clearTimeout(tTitle);
      window.clearTimeout(tWhisper);
      delete window.__MEADOW_STUDIO__;
      engine.dispose();
      engineRef.current = null;
      atelierRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!tbdNotice) return;
    const t = window.setTimeout(() => setTbdNotice(null), 3800);
    return () => window.clearTimeout(t);
  }, [tbdNotice]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key.toLowerCase() === 'h') {
        setCaptureClean(false);
        setHudHidden((v) => !v);
      } else if (e.key === 'Escape' && enteredSpec) {
        setEnteredSpec(null);
        setActivePreset('ref0');
        atelierRef.current?.setCameraPreset('ref0');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enteredSpec]);

  const handleToggleQuality = () => {
    const next: QualityProfile = quality === 'high' ? 'igpu' : 'high';
    qualityRef.current = next;
    setQuality(next);
    engineRef.current?.setQuality(next);
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    atelierRef.current?.setMuted(next);
  };

  const handleSelectPreset = (preset: CameraPresetId) => {
    setEnteredSpec(null);
    setActivePreset(preset);
    atelierRef.current?.setCameraPreset(preset);
  };

  const handleReturnToTerrace = () => {
    handleSelectPreset('ref0');
  };

  const handleSnapshot = () => {
    const url = engineRef.current?.captureSnapshotDataURL();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = 'meadowsynth-cloud-atelier.png';
    a.click();
  };

  const handleOfflineRender = async () => {
    if (!engineRef.current || isOfflineRendering) return;
    setIsOfflineRendering(true);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    try {
      const url = await engineRef.current.renderOfflineSnapshot({
        width: 2560,
        height: 1440,
        samples: 4,
      });
      if (!url) return;
      const a = document.createElement('a');
      a.href = url;
      a.download = 'meadowsynth-cloud-atelier-2k-ssaa.png';
      a.click();
    } finally {
      setIsOfflineRendering(false);
    }
  };

  // Clamp lintel card cleanly BELOW the 62px top studio bar
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const clampedCardX = portalFocus ? Math.max(182, Math.min(vw - 182, portalFocus.screenX)) : 0;
  const clampedCardTop = portalFocus ? Math.max(66, Math.min(vh - 196, portalFocus.screenY - 172)) : 0;

  return (
    <div className="atelier-root">
      <div ref={hostRef} className="atelier-canvas-host" />

      {/* Opening Poetic Title (auto-fades after 2.4s to leave pure canvas!) */}
      {!captureClean && (
        <div className={`atelier-title-whisper ${titleFaded || hudHidden ? 'faded' : ''}`}>
          <h1>麦浪协奏曲</h1>
          <p>MEADOWSYNTH · CLOUD ATELIER</p>
        </div>
      )}

      {/* Minimal Top Studio Review Bar */}
      {!captureClean && (
        <header className={`atelier-topbar ${hudHidden ? 'hidden' : ''}`}>
        <div className="atelier-badge">
          <span className="atelier-round-pill">云端画室 · 厚涂晨光</span>
          <span className="atelier-telemetry">
            {telemetry.fps} FPS · {telemetry.drawCalls} DC · {(telemetry.triangles / 1000).toFixed(1)}k tris
          </span>
        </div>

        <div className="atelier-controls">
          <button
            type="button"
            className={`atelier-btn ${quality === 'igpu' ? 'active' : ''}`}
            onClick={handleToggleQuality}
            title="切换轻薄核显省电档 / 标准高画质档"
          >
            <Cpu size={13} />
            <span>{quality === 'igpu' ? '核显省电档' : '标准画质'}</span>
          </button>

          <button
            type="button"
            className="atelier-btn"
            onClick={handleToggleMute}
            title={muted ? '开启风声与廊门前奏试听' : '静音'}
          >
            {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            <span>{muted ? '已静音' : '窗前听风'}</span>
          </button>

          <button
            type="button"
            className="atelier-btn"
            onClick={handleSnapshot}
            title="保存当前画幅实时截图"
          >
            <Camera size={13} />
            <span>截屏</span>
          </button>

          <button
            type="button"
            className={`atelier-btn ${isOfflineRendering ? 'rendering' : ''}`}
            onClick={handleOfflineRender}
            disabled={isOfflineRendering}
            title="使用 4x Halton SSAA 与 4K 软阴影进行 2K 离线精渲并保存 PNG"
          >
            {isOfflineRendering ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
            <span>{isOfflineRendering ? '渲染中…' : '离线精渲 (2K)'}</span>
          </button>

          <button
            type="button"
            className="atelier-btn"
            onClick={() => {
              setCaptureClean(false);
              setHudHidden(true);
            }}
            title="纯画模式对比参考图 (快捷键 H)"
          >
            <EyeOff size={13} />
            <span>纯画 (H)</span>
          </button>
        </div>
      </header>
      )}

      {/* Compact Bottom-Left Camera Preset Bar (hidden in Pure Art mode!) */}
      {!captureClean && (
        <nav
          aria-label="相机机位预设"
          className={`atelier-preset-bar ${hudHidden ? 'hidden' : ''}`}
        >
          <span className="atelier-preset-label">
            <Compass size={12} />
            <span>机位</span>
          </span>
          {CAMERA_PRESET_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`atelier-preset-btn ${activePreset === item.id ? 'active' : ''}`}
              onClick={() => handleSelectPreset(item.id)}
              title={item.title}
            >
              {item.label}
            </button>
          ))}
        </nav>
      )}

      {/* Portal Lintel Floating Card — Appears softly below top bar above hovered/nearby gateway! */}
      {portalFocus && !hudHidden && !enteredSpec && (
        <div
          className="portal-lintel-card"
          style={{ left: clampedCardX, top: clampedCardTop }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="plc-head">
            <span className="plc-title">{portalFocus.spec.title}</span>
            <span className="plc-bpm">{portalFocus.spec.bpm} BPM</span>
          </div>
          <div className="plc-style" style={{ color: portalFocus.spec.accentHex }}>
            {portalFocus.spec.styleTag}
          </div>
          <div className="plc-instruments">
            {portalFocus.spec.instruments.map((inst) => (
              <span key={inst.label} className="plc-inst-chip">
                <span>{inst.icon}</span>
                <span>{inst.label}</span>
              </span>
            ))}
          </div>
          <div className="plc-foot">
            <span className="plc-mood">{portalFocus.spec.moodSummary}</span>
            <button
              type="button"
              className={`plc-enter-btn ${portalFocus.spec.status}`}
              onClick={() => atelierRef.current?.triggerEnterPortal(portalFocus.portalId)}
            >
              {portalFocus.spec.status === 'ready' ? '步入画中 →' : '地图待定'}
            </button>
          </div>
        </div>
      )}

      {/* Contextual Bottom Whisper */}
      {!captureClean && (
        <div
          className={`atelier-bottom-whisper ${
            hudHidden || enteredSpec || (!tbdNotice && (!showIntroWhisper || hasInteracted))
              ? 'hidden'
              : ''
          }`}
          role="status"
        >
          <Sparkles size={14} />
          <span>
            {tbdNotice ??
              '点地或 WASD 轻快小跑（Shift 雀跃快跑 · 空格小跳），镜头自动跟随 · 光标移向廊门倾听画境风声'}
          </span>
        </div>
      )}

      {/* Painterly Mist Portal Transition Preview (when stepping into Hero Map 1 Right Gateway!) */}
      {enteredSpec && (
        <div className="portal-mist-transition">
          <h2>正穿过「{enteredSpec.title}」颜料光雾</h2>
          <p>
            云端画室已筑就浮空云海、古石高架露台与三座新艺术铜顶花架廊门——分别映照翠竹飞瀑溪谷、晴空风车麦浪与微雨石墙花架拱廊，
            草帽旅人手提暖灯守候石桥之上。即将步入马蹄湾海岸农庄长卷世界！
          </p>
          <button type="button" className="atelier-btn active" onClick={handleReturnToTerrace}>
            <RotateCcw size={13} />
            <span>返回云端画室露台</span>
          </button>
        </div>
      )}

      {hudHidden && !captureClean && (
        <button
          type="button"
          className="atelier-restore-btn"
          onClick={() => {
            setCaptureClean(false);
            setHudHidden(false);
          }}
        >
          <Eye size={13} />
          <span>恢复界面 (H)</span>
        </button>
      )}
    </div>
  );
}

export default App;
