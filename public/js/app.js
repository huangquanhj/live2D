import { K2DStagePlayer } from './k2d/k2d_stage_player.js';
import { LayeredLive2DPlayer } from './layered_player.js';
import {
  runBrowserNb3Pipeline,
  listBrowserModels,
  saveBrowserModel,
  deleteBrowserModel,
} from './nb3_browser_pipeline.js';
import {
  MOTION_PRESETS,
  EXPRESSION_PRESETS,
  MotionController,
  RhythmBeatSynth,
} from './motion_presets.js';

const KEY_STORAGE = 'live2d_studio_gemini_key';

const state = {
  runtimeMode: 'pages', // 'server' (local Node + live2d-forge) | 'pages' (GitHub Pages static + direct browser NB3)
  config: { hasServerKey: false, binaryReady: false, nb3Model: 'gemini-nano-banana-3' },
  models: [],
  activeModelId: null,
  player: null,
  selectedFile: null,
  activeJobId: null,
  activeEventSource: null,
  activeAbortCtrl: null,
  jobTimer: null,
  downloadBlobUrl: null,
};

const motion = new MotionController();
const beatSynth = new RhythmBeatSynth();

// DOM references
const el = {
  stageSurface: document.getElementById('stageSurface'),
  canvas: document.getElementById('stageCanvas'),
  stageOverlay: document.getElementById('stageOverlay'),
  stageOverlayText: document.getElementById('stageOverlayText'),
  rendererBadge: document.getElementById('rendererBadge'),
  activeCharName: document.getElementById('activeCharName'),
  activeCharStats: document.getElementById('activeCharStats'),
  btnResetView: document.getElementById('btnResetView'),
  btnDownloadK2d: document.getElementById('btnDownloadK2d'),
  btnDownloadPsd: document.getElementById('btnDownloadPsd'),
  motionPresetList: document.getElementById('motionPresetList'),
  expressionList: document.getElementById('expressionList'),
  btnBeatAudio: document.getElementById('btnBeatAudio'),
  btnMouseFollow: document.getElementById('btnMouseFollow'),
  btnMicSync: document.getElementById('btnMicSync'),
  // Upload & job
  uploadForm: document.getElementById('uploadForm'),
  dropZone: document.getElementById('dropZone'),
  inputPortrait: document.getElementById('inputPortrait'),
  dropPlaceholder: document.getElementById('dropPlaceholder'),
  dropPreview: document.getElementById('dropPreview'),
  previewImg: document.getElementById('previewImg'),
  previewFilename: document.getElementById('previewFilename'),
  btnClearFile: document.getElementById('btnClearFile'),
  inputCharName: document.getElementById('inputCharName'),
  chkVlmAudit: document.getElementById('chkVlmAudit'),
  btnGenerate: document.getElementById('btnGenerate'),
  uploadHint: document.getElementById('uploadHint'),
  jobPanel: document.getElementById('jobPanel'),
  jobTitle: document.getElementById('jobTitle'),
  jobElapsed: document.getElementById('jobElapsed'),
  btnCancelJob: document.getElementById('btnCancelJob'),
  jobProgressBar: document.getElementById('jobProgressBar'),
  jobSteps: document.getElementById('jobSteps'),
  jobErrorBox: document.getElementById('jobErrorBox'),
  jobLogOutput: document.getElementById('jobLogOutput'),
  // Library
  modelList: document.getElementById('modelList'),
  modelCount: document.getElementById('modelCount'),
  // Import & API Key modal
  btnImportK2d: document.getElementById('btnImportK2d'),
  inputImportK2d: document.getElementById('inputImportK2d'),
  btnOpenKeyModal: document.getElementById('btnOpenKeyModal'),
  keyStatusDot: document.getElementById('keyStatusDot'),
  keyModal: document.getElementById('keyModal'),
  btnCloseKeyModal: document.getElementById('btnCloseKeyModal'),
  serverKeyNotice: document.getElementById('serverKeyNotice'),
  inputApiKey: document.getElementById('inputApiKey'),
  btnClearKey: document.getElementById('btnClearKey'),
  btnSaveKey: document.getElementById('btnSaveKey'),
  toast: document.getElementById('toast'),
};

let toastTimer = null;
function showToast(msg, duration = 3200) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.add('hidden'), duration);
}

function getByokKey() {
  try {
    return (sessionStorage.getItem(KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

function setByokKey(val) {
  try {
    const clean = (val || '').trim();
    if (clean) sessionStorage.setItem(KEY_STORAGE, clean);
    else sessionStorage.removeItem(KEY_STORAGE);
  } catch {}
  updateKeyIndicator();
}

function hasAnyKey() {
  return Boolean(getByokKey() || (state.runtimeMode === 'server' && state.config.hasServerKey));
}

function updateKeyIndicator() {
  const byok = getByokKey();
  const ready = hasAnyKey();
  el.keyStatusDot.classList.toggle('ready', ready);

  if (state.runtimeMode === 'pages') {
    if (byok) {
      el.serverKeyNotice.className = 'info-banner ok';
      el.serverKeyNotice.textContent = '当前为 GitHub Pages 纯静态线上模式：已配置浏览器会话 Key，上传立绘将直接从浏览器调用 Google Nano Banana 3 API 拆层并绑定（Key 绝不经过任何第三方服务器）。';
    } else {
      el.serverKeyNotice.className = 'info-banner';
      el.serverKeyNotice.textContent = '当前为 GitHub Pages 纯静态线上模式：在下方填入你自己的付费层 GEMINI_API_KEY，即可直接在浏览器上传立绘并调用 Nano Banana 3 实时拆层与播放。';
    }
    if (el.uploadHint) {
      el.uploadHint.textContent =
        '线上直连模式：浏览器直接调用 Google Nano Banana 3 拆层并自动定位五官骨骼（约 30~60 秒），结果保存在本机浏览器角色库；如需 53 层 live2d-forge 离线高精版，也可在仓库 Actions 中免费运行编译。';
    }
    return;
  }

  if (byok) {
    el.serverKeyNotice.className = 'info-banner ok';
    el.serverKeyNotice.textContent = '已使用你在当前浏览器中填写的个人 GEMINI_API_KEY（优先级高于服务端配置）。';
  } else if (state.config.hasServerKey) {
    el.serverKeyNotice.className = 'info-banner ok';
    el.serverKeyNotice.textContent = '服务器 .env 已配置默认 GEMINI_API_KEY，可以直接上传立绘生成；如需临时切换自己的 Key 可在下方覆盖。';
  } else {
    el.serverKeyNotice.className = 'info-banner';
    el.serverKeyNotice.textContent = '服务器未配置默认 GEMINI_API_KEY。请在下方填写你的付费层 Gemini API Key（BYOK），或在服务器 .env 中配置后重启。';
  }
}

function formatSize(bytes) {
  if (!bytes) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

// Render motion preset buttons
function renderMotionPresets() {
  el.motionPresetList.innerHTML = '';
  for (const preset of MOTION_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `motion-btn${motion.presetId === preset.id ? ' active' : ''}`;
    btn.dataset.presetId = preset.id;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(motion.presetId === preset.id));
    btn.innerHTML = `
      <span class="motion-btn-top">
        <span class="motion-btn-name">${preset.name}</span>
        <span class="motion-btn-badge">${preset.badge}</span>
      </span>
      <span class="motion-btn-sub">${preset.subtitle}</span>
    `;
    btn.addEventListener('click', () => {
      motion.setPreset(preset.id);
      renderMotionPresets();
      if (beatSynth.enabled) {
        beatSynth.updateBpm(preset.bpm > 0 ? preset.bpm * motion.speed : 0);
      }
    });
    el.motionPresetList.appendChild(btn);
  }
}

// Render expression chips
function renderExpressionPresets() {
  el.expressionList.innerHTML = '';
  for (const expr of EXPRESSION_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `expr-chip${motion.expressionId === expr.id ? ' active' : ''}`;
    btn.textContent = expr.name;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(motion.expressionId === expr.id));
    btn.addEventListener('click', () => {
      motion.setExpression(expr.id);
      renderExpressionPresets();
    });
    el.expressionList.appendChild(btn);
  }
}

// Render character library
function renderModelList() {
  el.modelCount.textContent = `${state.models.length} 个角色`;
  el.modelList.innerHTML = '';

  for (const m of state.models) {
    const li = document.createElement('li');
    li.className = `model-item${m.id === state.activeModelId ? ' active' : ''}`;

    const thumbHtml = m.thumbUrl
      ? `<div class="model-thumb"><img src="${m.thumbUrl}" alt="${m.name}" /></div>`
      : `<div class="model-thumb">${m.isDemo ? '演示' : 'K2D'}</div>`;

    const layerNum = m.layersCount || (typeof m.layers === 'number' ? m.layers : null);
    const stats = [
      layerNum ? `${layerNum} 层` : null,
      formatSize(m.sizeBytes),
      m.isDemo ? '内置示例' : m.format === 'nb3-layered' ? '浏览器生成' : '自建模型',
    ].filter(Boolean).join(' · ');

    const canDelete = !m.isDemo && (state.runtimeMode === 'server' || m._localOnly || m.format === 'nb3-layered');

    li.innerHTML = `
      ${thumbHtml}
      <div class="model-info">
        <div class="model-name" title="${m.name}">${m.name}</div>
        <div class="model-sub">${stats}</div>
      </div>
      ${canDelete ? '<button class="model-del" type="button" title="删除角色">&times;</button>' : ''}
    `;

    li.addEventListener('click', (ev) => {
      if (ev.target.closest('.model-del')) return;
      loadModel(m);
    });

    const delBtn = li.querySelector('.model-del');
    if (delBtn) {
      delBtn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (!confirm(`确定删除角色「${m.name}」吗？`)) return;
        if (m.format === 'nb3-layered' || m._localOnly) {
          await deleteBrowserModel(m.id);
          state.models = state.models.filter((item) => item.id !== m.id);
          renderModelList();
        } else if (state.runtimeMode === 'server') {
          const resp = await fetch(`./api/models/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
          if (!resp.ok) return;
          await refreshModels();
        }
        showToast(`已删除「${m.name}」`);
        if (state.activeModelId === m.id && state.models.length > 0) {
          await loadModel(state.models[0]);
        }
      });
    }

    el.modelList.appendChild(li);
  }
}

function revokeDownloadUrl() {
  if (state.downloadBlobUrl) {
    URL.revokeObjectURL(state.downloadBlobUrl);
    state.downloadBlobUrl = null;
  }
}

// Load a .k2d or browser-layered model onto the stage
async function loadModel(model) {
  if (!model) return;
  state.activeModelId = model.id;
  renderModelList();

  el.stageOverlayText.textContent = `正在加载「${model.name}」…`;
  el.stageOverlay.classList.remove('hidden');

  try {
    if (state.player) {
      state.player.dispose();
      state.player = null;
    }
    revokeDownloadUrl();

    let player;
    if (model.format === 'nb3-layered' || model.format === 'portrait-25d') {
      player = await LayeredLive2DPlayer.fromBundle(el.canvas, model, {
        baseOffsetY: typeof model.offsetY === 'number' ? model.offsetY : 0,
        zoom: typeof model.zoom === 'number' ? model.zoom : 1.04,
      });
      player.view.zoom = typeof model.zoom === 'number' ? model.zoom : 1.04;
      player.view.x = 0;
      player.view.y = player.baseOffsetY;

      if (model.format === 'portrait-25d' && model.sourceUrl) {
        el.btnDownloadK2d.href = model.sourceUrl;
        el.btnDownloadK2d.download = `${model.name}.png`;
        el.btnDownloadK2d.textContent = '下载原图';
      } else {
        const blob = new Blob([JSON.stringify(model)], { type: 'application/json' });
        state.downloadBlobUrl = URL.createObjectURL(blob);
        el.btnDownloadK2d.href = state.downloadBlobUrl;
        el.btnDownloadK2d.download = `${model.name}.l2d.json`;
        el.btnDownloadK2d.textContent = '导出模型';
      }
      el.btnDownloadPsd.classList.add('hidden');
    } else {
      let bytes;
      if (model._bytes) {
        bytes = model._bytes;
        const blob = new Blob([bytes], { type: 'application/octet-stream' });
        state.downloadBlobUrl = URL.createObjectURL(blob);
        el.btnDownloadK2d.href = state.downloadBlobUrl;
      } else {
        const resp = await fetch(model.k2dUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        bytes = new Uint8Array(await resp.arrayBuffer());
        el.btnDownloadK2d.href = model.k2dUrl;
      }

      player = await K2DStagePlayer.fromBytes(el.canvas, bytes, {
        baseOffsetY: typeof model.offsetY === 'number' ? model.offsetY : 40,
        maxDpr: 2,
      });
      player.view.zoom = typeof model.zoom === 'number' ? model.zoom : 1.1;
      player.view.x = 0;
      player.view.y = player.baseOffsetY;

      el.btnDownloadK2d.download = `${model.name}.k2d`;
      el.btnDownloadK2d.textContent = '导出 .k2d';

      if (model.psdUrl) {
        el.btnDownloadPsd.href = model.psdUrl;
        el.btnDownloadPsd.download = `${model.name}.psd`;
        el.btnDownloadPsd.classList.remove('hidden');
      } else {
        el.btnDownloadPsd.classList.add('hidden');
      }
    }

    state.player = player;

    const isGpu = player.backend === 'webgpu';
    el.rendererBadge.textContent = isGpu ? 'WebGPU 实时渲染' : 'WebGL2 兼容渲染';
    el.rendererBadge.classList.toggle('is-webgpu', isGpu);

    el.activeCharName.textContent = model.name;
    const layerCount = model.layersCount || (typeof model.layers === 'number' ? model.layers : player.k2d?.model?.layers?.length);
    const parts = [
      layerCount ? `${layerCount} 层` : null,
      model.resolution || `${player.width}×${player.height}`,
      formatSize(model.sizeBytes),
    ].filter(Boolean);
    el.activeCharStats.textContent = parts.join(' · ');

    el.stageOverlay.classList.add('hidden');
  } catch (err) {
    console.error('[stage] loadModel failed:', err);
    el.stageOverlayText.textContent = `模型加载失败：${err.message}`;
  }
}

// Stage pointer / drag / zoom interaction
function setupStageInteractions() {
  let dragging = false;
  let moved = false;
  let lastX = 0;
  let lastY = 0;
  let lastMoveTs = 0;

  el.canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    moved = false;
    lastX = e.clientX;
    lastY = e.clientY;
    lastMoveTs = performance.now();
    el.canvas.setPointerCapture(e.pointerId);
  });

  el.canvas.addEventListener('pointermove', (e) => {
    const rect = el.canvas.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    motion.setPointer(nx, ny, true);

    if (!dragging || !state.player) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
    const now = performance.now();
    const dtSec = Math.max(0.008, (now - lastMoveTs) / 1000);
    lastX = e.clientX;
    lastY = e.clientY;
    lastMoveTs = now;

    if (e.buttons === 2 || e.shiftKey) {
      state.player.view.x += dx;
      state.player.view.y += dy;
    } else {
      state.player.applyDrag(dx, dy, dtSec);
    }
  });

  const endDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    try { el.canvas.releasePointerCapture(e.pointerId); } catch {}
    if (!moved && state.player) {
      state.player.triggerBounce(1.1);
    }
  };
  el.canvas.addEventListener('pointerup', endDrag);
  el.canvas.addEventListener('pointercancel', endDrag);

  el.canvas.addEventListener('pointerleave', () => {
    motion.setPointer(0, 0, false);
  });

  el.canvas.addEventListener('wheel', (e) => {
    if (!state.player) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.08 : 0.92;
    state.player.view.zoom = Math.max(0.55, Math.min(2.6, state.player.view.zoom * factor));
  }, { passive: false });

  el.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  el.btnResetView.addEventListener('click', () => {
    if (!state.player) return;
    const activeModel = state.models.find((m) => m.id === state.activeModelId);
    state.player.view.zoom = (activeModel && activeModel.zoom) || 1.1;
    state.player.view.x = 0;
    state.player.view.y = state.player.baseOffsetY;
  });

  document.querySelectorAll('.bg-dot').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.bg-dot').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      el.stageSurface.classList.remove('bg-paper', 'bg-slate', 'bg-chroma');
      el.stageSurface.classList.add(btn.dataset.bg);
    });
  });
}

// Secondary dock toggles
function setupControls() {
  el.btnBeatAudio.addEventListener('click', () => {
    const next = !beatSynth.enabled;
    const preset = motion.getPreset();
    beatSynth.setEnabled(next, preset.bpm > 0 ? preset.bpm * motion.speed : 124);
    el.btnBeatAudio.classList.toggle('active', next);
    el.btnBeatAudio.setAttribute('aria-pressed', String(next));
  });

  el.btnMouseFollow.addEventListener('click', () => {
    motion.mouseFollow = !motion.mouseFollow;
    el.btnMouseFollow.classList.toggle('active', motion.mouseFollow);
    el.btnMouseFollow.setAttribute('aria-pressed', String(motion.mouseFollow));
  });

  el.btnMicSync.addEventListener('click', async () => {
    const want = !motion.micActive;
    try {
      const ok = await motion.toggleMic(want);
      el.btnMicSync.classList.toggle('active', ok);
      el.btnMicSync.setAttribute('aria-pressed', String(ok));
      showToast(ok ? '麦克风口型驱动已开启，说话即可同步张嘴' : '已关闭麦克风口型驱动');
    } catch (err) {
      showToast(`无法开启麦克风：${err.message}`);
    }
  });

  document.querySelectorAll('.speed-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.speed-pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      motion.speed = Number(pill.dataset.speed) || 1;
      const preset = motion.getPreset();
      if (beatSynth.enabled && preset.bpm > 0) {
        beatSynth.updateBpm(preset.bpm * motion.speed);
      }
    });
  });
}

// Upload & Job execution
function setSelectedFile(file) {
  state.selectedFile = file || null;
  if (!file) {
    el.dropPlaceholder.classList.remove('hidden');
    el.dropPreview.classList.add('hidden');
    el.btnGenerate.disabled = true;
    el.inputPortrait.value = '';
    return;
  }
  el.previewImg.src = URL.createObjectURL(file);
  el.previewFilename.textContent = `${file.name} (${formatSize(file.size)})`;
  el.dropPlaceholder.classList.add('hidden');
  el.dropPreview.classList.remove('hidden');
  el.btnGenerate.disabled = false;
  if (!el.inputCharName.value.trim()) {
    el.inputCharName.value = file.name.replace(/\.[^.]+$/, '');
  }
}

function updateJobUI(job) {
  el.jobPanel.classList.remove('hidden');
  el.jobTitle.textContent = job.status === 'completed'
    ? `已完成：${job.name}`
    : job.status === 'failed'
      ? `编译失败：${job.name}`
      : job.status === 'cancelled'
        ? `已取消：${job.name}`
        : `正在处理：${job.name}`;

  el.jobProgressBar.style.width = `${Math.max(4, Math.min(100, job.progress || 5))}%`;
  el.btnCancelJob.classList.toggle('hidden', job.status !== 'running');

  const stageOrder = ['prep', 'decompose', 'build', 'verify'];
  const curIdx = stageOrder.indexOf(job.stage);
  el.jobSteps.querySelectorAll('li').forEach((li) => {
    const idx = stageOrder.indexOf(li.dataset.stage);
    li.classList.remove('active', 'done');
    if (job.status === 'completed' || idx < curIdx) li.classList.add('done');
    else if (idx === curIdx && job.status === 'running') li.classList.add('active');
  });

  if (job.error) {
    el.jobErrorBox.textContent = job.error;
    el.jobErrorBox.classList.remove('hidden');
  } else {
    el.jobErrorBox.classList.add('hidden');
  }

  if (Array.isArray(job.logs)) {
    el.jobLogOutput.textContent = job.logs.map((l) => l.text).join('\n');
    el.jobLogOutput.scrollTop = el.jobLogOutput.scrollHeight;
  }
}

function stopJobWatchers() {
  if (state.activeEventSource) {
    state.activeEventSource.close();
    state.activeEventSource = null;
  }
  if (state.jobTimer) {
    clearInterval(state.jobTimer);
    state.jobTimer = null;
  }
}

function startElapsedTimer(startedMs) {
  clearInterval(state.jobTimer);
  const tick = () => {
    const sec = Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    el.jobElapsed.textContent = `${mm}:${ss}`;
  };
  tick();
  state.jobTimer = setInterval(tick, 1000);
}

function subscribeServerJobEvents(jobId) {
  stopJobWatchers();
  state.activeJobId = jobId;
  startElapsedTimer(Date.now());

  const es = new EventSource(`./api/jobs/${encodeURIComponent(jobId)}/events`);
  state.activeEventSource = es;

  const onUpdate = (ev) => {
    const data = JSON.parse(ev.data);
    if (data.job) updateJobUI(data.job);
  };

  es.addEventListener('snapshot', onUpdate);
  es.addEventListener('log', onUpdate);

  es.addEventListener('completed', async (ev) => {
    const data = JSON.parse(ev.data);
    if (data.job) updateJobUI(data.job);
    stopJobWatchers();
    el.btnGenerate.disabled = !state.selectedFile;
    showToast(`「${data.model?.name || '角色'}」拆层与绑定完成，已载入舞台！`, 4500);
    await refreshModels();
    if (data.model) {
      motion.setPreset('shoulder_shimmy');
      renderMotionPresets();
      await loadModel(data.model);
    }
  });

  es.addEventListener('error', (ev) => {
    if (ev.data) {
      const data = JSON.parse(ev.data);
      if (data.job) updateJobUI(data.job);
    }
    stopJobWatchers();
    el.btnGenerate.disabled = !state.selectedFile;
  });

  es.addEventListener('cancelled', (ev) => {
    const data = JSON.parse(ev.data);
    if (data.job) updateJobUI(data.job);
    stopJobWatchers();
    el.btnGenerate.disabled = !state.selectedFile;
    showToast('已取消当前任务');
  });
}

async function runDirectBrowserJob() {
  const apiKey = getByokKey();
  const charName = el.inputCharName.value.trim() || state.selectedFile.name.replace(/\.[^.]+$/, '');
  const localJob = {
    name: charName,
    status: 'running',
    stage: 'prep',
    progress: 6,
    logs: [],
    error: null,
  };

  state.activeAbortCtrl = new AbortController();
  startElapsedTimer(Date.now());
  updateJobUI(localJob);

  try {
    const bundle = await runBrowserNb3Pipeline({
      file: state.selectedFile,
      characterName: charName,
      apiKey,
      signal: state.activeAbortCtrl.signal,
      onProgress: ({ stage, progress, log }) => {
        localJob.stage = stage;
        localJob.progress = progress;
        if (log) localJob.logs.push({ text: log });
        updateJobUI(localJob);
      },
    });
    localJob.status = 'completed';
    localJob.progress = 100;
    updateJobUI(localJob);
    stopJobWatchers();
    el.btnGenerate.disabled = !state.selectedFile;

    await refreshModels();
    motion.setPreset('shoulder_shimmy');
    renderMotionPresets();
    await loadModel(bundle);
    showToast(`「${bundle.name}」已在浏览器自动拆层绑定完成！`, 4500);
  } catch (err) {
    stopJobWatchers();
    el.btnGenerate.disabled = !state.selectedFile;
    if (err.name === 'AbortError') {
      localJob.status = 'cancelled';
      localJob.logs.push({ text: '任务已取消' });
    } else {
      localJob.status = 'failed';
      localJob.error = err.message;
      localJob.logs.push({ text: `错误: ${err.message}` });
    }
    updateJobUI(localJob);
  } finally {
    state.activeAbortCtrl = null;
  }
}

function setupUploadAndModals() {
  const openKeyModal = () => {
    el.inputApiKey.value = getByokKey();
    updateKeyIndicator();
    el.keyModal.classList.remove('hidden');
  };
  const closeKeyModal = () => el.keyModal.classList.add('hidden');

  el.inputPortrait.addEventListener('change', () => {
    if (el.inputPortrait.files?.[0]) setSelectedFile(el.inputPortrait.files[0]);
  });

  el.btnClearFile.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedFile(null);
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    el.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropZone.classList.add('dragover');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    el.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropZone.classList.remove('dragover');
    });
  });

  el.dropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) setSelectedFile(file);
  });

  el.uploadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.selectedFile) return;

    if (!hasAnyKey()) {
      openKeyModal();
      showToast('请先填写 Gemini API Key（Nano Banana 3）');
      return;
    }

    el.btnGenerate.disabled = true;

    const useBrowserPipeline = state.runtimeMode === 'pages' || !state.config.binaryReady;
    if (useBrowserPipeline) {
      if (!getByokKey()) {
        el.btnGenerate.disabled = false;
        openKeyModal();
        showToast('当前未安装本地 live2d-forge 引擎，请在「API 设置」填写 Key 使用浏览器直连拆层');
        return;
      }
      await runDirectBrowserJob();
      return;
    }

    const fd = new FormData();
    fd.append('image', state.selectedFile);
    fd.append('name', el.inputCharName.value.trim());
    fd.append('vlm', el.chkVlmAudit.checked ? 'auto' : 'off');

    const headers = {};
    const byok = getByokKey();
    if (byok) headers['x-gemini-api-key'] = byok;

    try {
      const resp = await fetch('./api/jobs', { method: 'POST', headers, body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      updateJobUI(data.job);
      subscribeServerJobEvents(data.job.id);
    } catch (err) {
      el.btnGenerate.disabled = false;
      showToast(err.message, 4500);
    }
  });

  el.btnCancelJob.addEventListener('click', async () => {
    if (state.activeAbortCtrl) {
      state.activeAbortCtrl.abort();
      return;
    }
    if (!state.activeJobId) return;
    await fetch(`./api/jobs/${encodeURIComponent(state.activeJobId)}/cancel`, { method: 'POST' });
  });

  // Import existing .k2d or .l2d.json
  el.btnImportK2d.addEventListener('click', () => el.inputImportK2d.click());
  el.inputImportK2d.addEventListener('change', async () => {
    const file = el.inputImportK2d.files?.[0];
    if (!file) return;
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(await file.text());
        if (parsed.format !== 'nb3-layered' || !Array.isArray(parsed.layers)) {
          throw new Error('无效的 .l2d.json 模型文件');
        }
        parsed.id = `imp_web_${Date.now().toString(36)}`;
        await saveBrowserModel(parsed);
        await refreshModels();
        await loadModel(parsed);
        showToast(`已导入模型「${parsed.name}」`);
      } else if (state.runtimeMode === 'server') {
        const fd = new FormData();
        fd.append('model', file);
        const resp = await fetch('./api/models/import', { method: 'POST', body: fd });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        await refreshModels();
        await loadModel(data.model);
        showToast(`已导入模型「${data.model.name}」`);
      } else {
        // Pure browser .k2d import (works offline on GitHub Pages!)
        const bytes = new Uint8Array(await file.arrayBuffer());
        const localModel = {
          id: `imp_k2d_${Date.now().toString(36)}`,
          name: file.name.replace(/\.k2d$/i, ''),
          format: 'k2d',
          isDemo: false,
          _localOnly: true,
          _bytes: bytes,
          sizeBytes: bytes.byteLength,
          zoom: 1.1,
          offsetY: 40,
        };
        state.models = [localModel, ...state.models];
        renderModelList();
        await loadModel(localModel);
        showToast(`已载入本地 .k2d 模型「${localModel.name}」`);
      }
    } catch (err) {
      showToast(err.message, 4000);
    } finally {
      el.inputImportK2d.value = '';
    }
  });

  el.btnOpenKeyModal.addEventListener('click', openKeyModal);
  el.btnCloseKeyModal.addEventListener('click', closeKeyModal);
  el.keyModal.addEventListener('click', (e) => {
    if (e.target === el.keyModal) closeKeyModal();
  });
  el.btnSaveKey.addEventListener('click', () => {
    setByokKey(el.inputApiKey.value);
    closeKeyModal();
    showToast(getByokKey() ? '已保存浏览器会话 API Key' : '已清除浏览器会话 API Key');
  });
  el.btnClearKey.addEventListener('click', () => {
    el.inputApiKey.value = '';
    setByokKey('');
    showToast('已清除浏览器会话 API Key');
  });
}

// Detect whether local Node backend exists or we are on static GitHub Pages
async function detectRuntimeAndConfig() {
  try {
    const resp = await fetch('./api/config', { cache: 'no-store' });
    const ct = resp.headers.get('content-type') || '';
    if (resp.ok && ct.includes('application/json')) {
      state.runtimeMode = 'server';
      state.config = await resp.json();
    } else {
      state.runtimeMode = 'pages';
    }
  } catch {
    state.runtimeMode = 'pages';
  }
  if (state.runtimeMode === 'pages' && el.chkVlmAudit) {
    el.chkVlmAudit.closest('.form-options')?.classList.add('hidden');
  }
  updateKeyIndicator();
}

async function refreshModels() {
  const browserSaved = await listBrowserModels();
  if (state.runtimeMode === 'server') {
    const resp = await fetch('./api/models');
    const data = await resp.json();
    const serverModels = (data.models || []).map((m) => ({
      ...m,
      k2dUrl: m.k2dUrl?.startsWith('/') ? `.${m.k2dUrl}` : m.k2dUrl,
      psdUrl: m.psdUrl?.startsWith('/') ? `.${m.psdUrl}` : m.psdUrl,
      thumbUrl: m.thumbUrl?.startsWith('/') ? `.${m.thumbUrl}` : m.thumbUrl,
    }));
    state.models = [...browserSaved, ...serverModels];
  } else {
    let staticModels = [];
    try {
      const resp = await fetch('./models/manifest.json', { cache: 'no-store' });
      if (resp.ok) {
        const data = await resp.json();
        staticModels = data.models || [];
      }
    } catch {}
    const localInMem = state.models.filter((m) => m._localOnly);
    state.models = [...localInMem, ...browserSaved, ...staticModels];
  }
  renderModelList();
}

// 60fps main animation loop
let lastFrameTime = performance.now();
function frameLoop(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
  lastFrameTime = now;
  if (state.player) {
    motion.step(dt, state.player);
  }
  requestAnimationFrame(frameLoop);
}

// Bootstrap
async function boot() {
  renderMotionPresets();
  renderExpressionPresets();
  setupStageInteractions();
  setupControls();
  setupUploadAndModals();

  await detectRuntimeAndConfig();
  await refreshModels();

  if (state.models.length > 0) {
    await loadModel(state.models[0]);
  } else {
    el.stageOverlayText.textContent = '上传一张角色立绘开始生成你的第一个 Live2D 模型';
  }
  requestAnimationFrame(frameLoop);
}

boot();
