# Live2D Studio — 单图自动拆层与循环动作舞台

上传一张角色立绘（PNG / JPG / WebP），后端通过开源编译引擎 **[pengx17/live2d-forge](https://github.com/pengx17/live2d-forge)**（MIT）调用 **Google Nano Banana 3（`gemini-nano-banana-3`）** 全自动完成 **抠图 → 35~60 层像素对齐拆层 → 自动骨骼 / 发流物理 / 口型绑定 → 28 项完整性自动质检**，生成单文件 `.k2d` 模型包与分层 2K `.psd`，并在纯浏览器 **WebGPU**（自动兼容回退 **WebGL2**）中以 60fps 实时驱动——**全程无需手工拆层、无需本地显卡推理**。

## 核心功能

- **单图一键自动生成**：拖入立绘后实时流式展示 4 阶段编译进度（SSE）与编译日志，完成后自动载入舞台并可导出 `.k2d` / `.psd`。
- **内置一键循环动作模板（无需单部件调参）**：
  - **抖肩舞（Shoulder Shimmy）**：独立左右肩交替高频抬升变形 + 头部反相律动 + 节拍弹跳 + 发丝裙摆惯性物理 + 俏皮眨眼，支持开启轻量 Web Audio **节拍伴奏**。
  - **节拍摇摆** / **开心蹦跳** / **歪头卖萌** / **害羞点头** / **元气聊天（含麦克风实时口型）** / **自然待机**。
- **表情一键叠加 & 舞台交互**：默认 / 开心 / 脸红 / Wink / 惊讶 / 慵懒，支持鼠标视线跟随、点击弹跳、拖拽晃动、滚轮缩放与暖白 / 摄影灰 / 绿幕三种背景切换。
- **双模式 API Key 配置**：
  - 支持在服务器 `.env` 中配置默认 `GEMINI_API_KEY`；
  - 也支持在页面右上角「**API 设置**」临时填写个人 Key（BYOK，仅保存在浏览器 `sessionStorage`，通过请求头透传给本次任务进程，绝不落盘或打印到日志）。
- **开箱即用演示角色**：内置官方 NB3 53 层 `.k2d` 演示模型，未填写 API Key 时也能立即体验抖肩舞与全部交互效果。

## 线上部署（GitHub Pages 免费纯静态 + GitHub Actions）

本项目已内置双模式自适应与自动化工作流，可零成本部署到 **GitHub Pages**：

1. **纯前端直连模式（GitHub Pages 自动生效）**：
   - 推送到 `main` 后，[`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml) 会自动将 `public/` 发布至 `https://<你的用户名>.github.io/<仓库名>/`。
   - 内置 53 层演示角色开箱即玩；点击右上角「**API 设置**」填入自己的付费层 `GEMINI_API_KEY`，浏览器即可通过 CORS 直连 Google Nano Banana 3 完成单图自动拆层 + 五官自动定位并保存在本地 IndexedDB（Key 绝不经过任何第三方服务器）。
   - 同时支持直接拖入导入任意本地 `.k2d` 或 `.l2d.json` 模型包离线播放。
2. **GitHub Actions 免费离线编译 53 层 `.k2d`（可选）**：
   - 在仓库 `Settings → Secrets and variables → Actions` 添加 `GEMINI_API_KEY`，然后到 `Actions → Forge 53-Layer Live2D Model (.k2d)` 填入立绘 URL，即可用 GitHub 免费云端 Runner 跑完整版 `live2d-forge`，自动产出高精 `.k2d` 并更新线上角色库。

> **注意**：GitHub 免费账号开启 GitHub Pages 需要将仓库设为 **Public**（Pro/Team 账号可直接在 Private 仓库开启）。

## 本地运行（完整 Node + `live2d-forge` 后端）

```bash
# 1. 安装 Node 依赖（需要 Node.js >= 20）
npm install

# 2. 自动下载对应平台的 live2d-forge 预编译二进制到 ./bin/live2d-forge
npm run setup

# 3. （可选）配置服务端默认 Gemini API Key
cp .env.example .env
# 编辑 .env 填入 GEMINI_API_KEY=... （也可以留空，启动后在页面里填 BYOK）

# 4. 启动服务
npm start
```

打开浏览器访问 `http://localhost:3080` 即可使用。

> **说明**：`gemini-nano-banana-3` 为 Gemini API 付费层级模型（单张 2K 图层约 \$0.05），单次精细拆层生成约需 1~2 分钟。生成完成后，播放和录制完全在浏览器端运行，**零 API 消耗、零本地独显需求**。

## 目录结构

```text
├── bin/live2d-forge          # 预编译原生编译引擎（npm run setup 自动安装，不入库）
├── scripts/install-forge.mjs # 跨平台（Linux x64/arm64, macOS arm64）引擎下载脚本
├── server/
│   ├── index.mjs             # Express 服务、上传 API、SSE 进度推送与静态托管
│   ├── jobs.mjs              # live2d-forge 任务队列、阶段解析与日志脱敏
│   └── store.mjs             # 本地 .k2d / .psd 角色库持久化管理
└── public/
    ├── index.html            # 舞台与侧边栏工作台 UI
    ├── css/studio.css        # 样式系统
    └── js/
        ├── app.js            # 前端控制器（上传、BYOK、角色库、交互与渲染循环）
        ├── motion_presets.js # 循环动作模板（含抖肩舞）、表情叠加、节拍合成器与麦克风口型
        └── k2d/              # 基于 live2d-forge（MIT）的 WebGPU/WebGL2 播放器及独立抖肩变形扩展
```

## 开源致谢

- 后端拆层编译引擎与浏览器端 K2D 播放器核心来自 **[pengx17/live2d-forge](https://github.com/pengx17/live2d-forge)**（MIT License），其许可证保留于 `public/js/k2d/LICENSE.live2d-forge`。
- 本项目在其基础上补充了 WebGL2 自动回退渲染器、独立左右肩非对称抖肩变形通道、一键循环动作模板与全栈上传预览工作台。