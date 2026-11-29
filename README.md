# MeadowSynth V2

从 `meadowsynth-v2(1).rar` 整理的项目，方便浏览器、App 和 AI 工具直接阅读源码、文档和美术参考。

React 19 + TypeScript + Vite + Three.js 项目，包含云端画室、油画风格渲染、旅人角色、场景模块和音频预览。实际功能以 `src/` 为准；`docs/` 同时包含设计方案与后续开发计划。

## 给 AI 的阅读入口

- [源码合并版 AI_SOURCE.md](AI_SOURCE.md)：全部源码和项目配置，按原始路径分段，适合只能接收一个链接的 AI。
- [源码合并版直读链接（Raw）](https://raw.githubusercontent.com/MorooCCCC/meadowsynth-v2/main/AI_SOURCE.md)
- [设计与开发路线](docs/ROADMAP.md)
- [项目计划](docs/PLAN.md)
- [舞台与场景设计](docs/STAGE_DESIGN.md)
- [概念图和参考图](docs/concepts/)
- [完整原始压缩包](https://github.com/MorooCCCC/meadowsynth-v2/releases/tag/archive-original)

可把仓库地址或 Raw 链接发给支持联网读取的 AI；无法访问 GitHub 的工具可以使用下载后的文件。仓库公开并不代表所有 AI 产品都会自动读取，需要该产品具备联网或 GitHub 连接能力。

## 源码导航

| 路径 | 内容 |
| --- | --- |
| `src/App.tsx` | React 界面、画室初始化、相机与导出交互 |
| `src/engine/` | 渲染引擎、油画材质、笔触、后处理和氛围 |
| `src/atelier/CloudAtelierScene.ts` | 云端画室主场景 |
| `src/atelier/modules/` | 廊门、云海、植被、溪流、露台和独立世界模块 |
| `src/atelier/AtelierPreviewAudio.ts` | 音频预览 |
| `src/character/MeadowTraveler.ts` | 旅人角色 |
| `src/types/` | 世界与渲染类型 |
| `public/textures/cc0/` | 贴图资源 |
| `docs/` | 设计文档、路线和概念参考 |

## 本地运行

需要 Node.js 与 npm。

```sh
npm install
npm run dev
```

开发服务默认端口为 `5175`。生产构建和本地预览：

```sh
npm run build
npm run preview
```

## 归档说明

源码、配置、文档与图片保持压缩包中的内容。为避免重复上传可重新生成的文件，仓库不包含 `node_modules/`、`dist/` 和 `*.tsbuildinfo`；原始 RAR 另存于 Releases，保留这些内容。

`AI_SOURCE.md` 是阅读用副本，后续修改应以各原始文件为准。此次整理未改动应用逻辑，也未对构建和运行状态做验证。原压缩包未提供项目级许可证，本次整理未额外添加许可证。
