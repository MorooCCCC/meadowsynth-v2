export type QualityProfile = 'igpu' | 'high';

export type PortalId = 'left_tbd' | 'center_tbd' | 'right_map1';

export interface OfflineRenderOptions {
  width?: number;
  height?: number;
  samples?: number;
}

export type CameraPresetId =
  | 'ref0'
  | 'water_closeup'
  | 'gateways_closeup'
  | 'traveler_bridge'
  | 'castle_windmill'
  | 'overview';

export interface InstrumentBadge {
  icon: string;
  label: string;
}

/**
 * Pluggable World Map contract:
 * Map 1 (Coastal Farm Horseshoe Bay) implements this interface in Round 2;
 * Left & Center portals remain cleanly TBD for future independent worlds.
 */
export interface WorldMapSpec {
  id: PortalId;
  status: 'ready' | 'tbd';
  title: string;
  styleTag: string;
  bpm: number;
  moodSummary: string;
  accentHex: string;
  spillHex: string;
  instruments: InstrumentBadge[];
  actionHint: string;
}

export interface RenderTelemetry {
  fps: number;
  drawCalls: number;
  triangles: number;
  dpr: number;
}

export interface PortalHoverState {
  portalId: PortalId;
  spec: WorldMapSpec;
  screenX: number;
  screenY: number;
  source: 'hover' | 'proximity';
}

export const ATELIER_PORTAL_SPECS: WorldMapSpec[] = [
  {
    id: 'left_tbd',
    status: 'tbd',
    title: '翠竹飞瀑画境廊门（待定）',
    styleTag: '新艺术铜绿石拱 · 东方溪谷留白意境',
    bpm: 76,
    moodSummary: '晨雾竹影 · 悬泉飞瀑 · 独立新地图待定',
    accentHex: '#4FA89C',
    spillHex: '#7BE0D1',
    instruments: [
      { icon: '🎹', label: '毛毡钢琴' },
      { icon: '🎋', label: '东方竹笛' },
      { icon: '🎻', label: '抒情大提琴' },
      { icon: '💧', label: '溪水泛音' },
    ],
    actionHint: '翠竹飞瀑画境廊门 · 独立新地图敬请期待',
  },
  {
    id: 'center_tbd',
    status: 'tbd',
    title: '晴空风车麦浪廊门（待定）',
    styleTag: '花冠雕木云亭廊门 · 暖阳田园钢琴意境',
    bpm: 92,
    moodSummary: '晴空风车 · 金色麦浪 · 独立新地图待定',
    accentHex: '#D89A3C',
    spillHex: '#FFE08A',
    instruments: [
      { icon: '🎹', label: '清脆钢琴' },
      { icon: '🎸', label: '暖阳木吉他' },
      { icon: '🎻', label: '电影弦乐' },
      { icon: '🥁', label: '轻快律动' },
    ],
    actionHint: '晴空风车麦浪廊门 · 独立新地图敬请期待',
  },
  {
    id: 'right_map1',
    status: 'ready',
    title: '马蹄湾海岸农庄 · 微雨石墙花架廊门',
    styleTag: '藤蔓花架铜顶廊门 · 爵士钢琴 Chillhop',
    bpm: 88,
    moodSummary: '海湾微雨 · 暖灯石墙 · 6–15 分钟沉浸创作长卷',
    accentHex: '#D97C3A',
    spillHex: '#FFB76B',
    instruments: [
      { icon: '🎹', label: '温暖电钢' },
      { icon: '🎸', label: '爵士吉他' },
      { icon: '🥁', label: '摇摆轻鼓' },
      { icon: '🌧️', label: '细雨氛围' },
    ],
    actionHint: '点击步入画中（马蹄湾海岸农庄 · 地图 1 主打世界）',
  },
];
