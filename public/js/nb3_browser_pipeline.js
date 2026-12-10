/**
 * Pure-browser direct Gemini API pipeline for GitHub Pages static deployment:
 * 1) Calls gemini-nano-banana-3 via /v1beta/interactions (CORS-enabled) to decompose a single portrait
 *    into 4 pixel-registered transparent RGBA character layers (+ inpainted hidden areas).
 * 2) Calls gemini-2.5-flash (structured JSON) to auto-detect facial & shoulder rig anchors (eyes, mouth,
 *    face center/radius, neck pivot) with zero manual rigging.
 * 3) Stores generated .l2d.json bundles in browser IndexedDB so characters persist across reloads.
 */

const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const VISION_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

const DB_NAME = 'live2d_studio_local_db';
const STORE_NAME = 'characters';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listBrowserModels() {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result || []).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')));
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveBrowserModel(bundle) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(bundle);
    tx.oncomplete = () => resolve(bundle);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteBrowserModel(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

function pickAspectRatio(w, h) {
  const r = w / Math.max(1, h);
  const candidates = [
    ['1:1', 1],
    ['3:4', 3 / 4],
    ['4:3', 4 / 3],
    ['2:3', 2 / 3],
    ['3:2', 3 / 2],
    ['9:16', 9 / 16],
    ['16:9', 16 / 9],
  ];
  let best = '3:4';
  let bestDiff = Infinity;
  for (const [label, ratio] of candidates) {
    const d = Math.abs(r - ratio);
    if (d < bestDiff) {
      bestDiff = d;
      best = label;
    }
  }
  return best;
}

async function normalizeInputImage(file) {
  const bitmap = await createImageBitmap(file);
  const maxDim = 1536;
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(64, Math.round(bitmap.width * scale));
  const h = Math.max(64, Math.round(bitmap.height * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const dataUrl = c.toDataURL('image/png');
  return {
    width: w,
    height: h,
    aspectRatio: pickAspectRatio(w, h),
    dataUrl,
    base64: dataUrl.split(',')[1],
  };
}

async function callNb3Decompose({ base64, aspectRatio, apiKey, signal }) {
  const body = {
    model: 'gemini-nano-banana-3',
    input: [
      { type: 'image', mime_type: 'image/png', data: base64 },
      {
        type: 'text',
        text:
          'Decompose this anime/character illustration into 5 separate full-canvas pixel-registered PNG layers for Live2D rigging. ' +
          'CRITICAL: Keep every part at its EXACT original pixel coordinates and scale (do NOT re-center, crop, zoom, or shift any layer), and cleanly inpaint hidden areas behind foreground parts: ' +
          '(1) Layer 0: clean background only with the character completely removed; ' +
          '(2) Layer 1: ONLY the back hair (long hair behind shoulders/neck) and any rear wings/tail/cape behind the torso, on a pure transparent background; ' +
          '(3) Layer 2: ONLY the torso, outfit, clothing, arms, hands, and lower neck with shoulders hidden by hair cleanly inpainted, on a pure transparent background (NO head, NO hair); ' +
          '(4) Layer 3: ONLY the head, face skin, ears, eyes, eyebrows, nose, mouth, and upper neck with forehead skin under the bangs cleanly inpainted, on a pure transparent background (NO front bangs, NO back hair, NO torso); ' +
          '(5) Layer 4: ONLY the front bangs, side hair locks framing the face, and front hair ornaments/ribbons/horns, on a pure transparent background.',
      },
    ],
    generation_config: { thinking_level: 'high' },
    response_format: {
      type: 'image',
      aspect_ratio: aspectRatio,
      mime_type: 'image/png',
      image_size: '1K',
    },
  };

  const resp = await fetch(INTERACTIONS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    if (resp.status === 401 || resp.status === 403) {
      throw new Error('Gemini API Key 无效或尚未开通 Nano Banana 3（付费层）权限。');
    }
    if (resp.status === 429) {
      throw new Error('Gemini API 配额已达上限或触发限流（HTTP 429），请稍后再试。');
    }
    throw new Error(`Nano Banana 3 接口报错 (HTTP ${resp.status}): ${errText.slice(0, 220)}`);
  }

  const json = await resp.json();
  const images = [];

  // Extract from v1beta/interactions response (steps[].content or outputs[])
  for (const step of json.steps || []) {
    if (step.type && step.type !== 'model_output') continue;
    for (const item of step.content || []) {
      if (item.type === 'image' && item.data) {
        images.push(`data:${item.mime_type || 'image/png'};base64,${item.data}`);
      }
    }
  }
  if (images.length === 0 && Array.isArray(json.outputs)) {
    for (const item of json.outputs) {
      if (item.type === 'image' && item.data) {
        images.push(`data:${item.mime_type || 'image/png'};base64,${item.data}`);
      }
    }
  }

  if (images.length < 2) {
    throw new Error(`Nano Banana 3 返回图层数量不足（仅收到 ${images.length} 张），请换一张清晰的正面立绘重试。`);
  }
  return images;
}

async function detectRigLandmarks({ base64, apiKey, signal }) {
  const defaultRig = {
    faceCenter: [0.5, 0.34],
    faceRadius: [0.14, 0.14],
    neckPivot: [0.5, 0.48],
    leftEye: [0.43, 0.34, 0.045, 0.032],
    rightEye: [0.57, 0.34, 0.045, 0.032],
    mouth: [0.5, 0.415, 0.042, 0.022],
  };

  try {
    const resp = await fetch(`${VISION_URL}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { inline_data: { mime_type: 'image/png', data: base64 } },
              {
                text:
                  'Locate the anime/character facial landmarks in normalized image coordinates (0.0 to 1.0, where (0,0) is top-left and (1,1) is bottom-right). ' +
                  'Return ONLY valid JSON with keys: ' +
                  '{"faceCenter":[cx,cy],"faceRadius":[rx,ry],"neckPivot":[nx,ny],"leftEye":[cx,cy,rx,ry],"rightEye":[cx,cy,rx,ry],"mouth":[cx,cy,rx,ry]}. ' +
                  'leftEye is the viewer-left eye, rightEye is the viewer-right eye.',
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
        },
      }),
    });
    if (!resp.ok) return defaultRig;
    const data = await resp.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(rawText);

    const validPair = (arr, def) =>
      Array.isArray(arr) && arr.length >= 2 && arr.every((n) => typeof n === 'number' && n > 0.01 && n < 0.99)
        ? [arr[0], arr[1]]
        : def;
    const validQuad = (arr, def) =>
      Array.isArray(arr) && arr.length >= 4 && arr.every((n) => typeof n === 'number' && n > 0.005 && n < 0.99)
        ? [arr[0], arr[1], Math.min(0.15, arr[2]), Math.min(0.12, arr[3])]
        : def;

    return {
      faceCenter: validPair(parsed.faceCenter, defaultRig.faceCenter),
      faceRadius: validPair(parsed.faceRadius, defaultRig.faceRadius),
      neckPivot: validPair(parsed.neckPivot, defaultRig.neckPivot),
      leftEye: validQuad(parsed.leftEye, defaultRig.leftEye),
      rightEye: validQuad(parsed.rightEye, defaultRig.rightEye),
      mouth: validQuad(parsed.mouth, defaultRig.mouth),
    };
  } catch {
    return defaultRig;
  }
}

export async function runBrowserNb3Pipeline({ file, characterName, apiKey, onProgress, signal }) {
  const emit = (stage, progress, log) => {
    if (onProgress) onProgress({ stage, progress, log });
  };

  emit('prep', 10, '正在预处理立绘分辨率与画幅比例…');
  const norm = await normalizeInputImage(file);
  emit('prep', 20, `立绘已归一化为 ${norm.width}×${norm.height}（目标比例 ${norm.aspectRatio}）`);

  emit('decompose', 32, '正在调用 Google Nano Banana 3 (gemini-nano-banana-3) 进行多图层像素对齐拆解（约 30~60 秒）…');
  const [images, rig] = await Promise.all([
    callNb3Decompose({ base64: norm.base64, aspectRatio: norm.aspectRatio, apiKey, signal }),
    detectRigLandmarks({ base64: norm.base64, apiKey, signal }),
  ]);

  emit('build', 78, `拆层完成（收到 ${images.length} 张图层）与五官关键点自动定位完成，正在构建骨骼网格…`);

  // Map returned layers: if 5 returned, index 0 is background, 1..4 are back_hair/body/face/front_hair
  let assigned;
  if (images.length >= 5) {
    assigned = [
      { role: 'back_hair', dataUrl: images[1] },
      { role: 'body', dataUrl: images[2] },
      { role: 'face', dataUrl: images[3] },
      { role: 'front_hair', dataUrl: images[4] },
    ];
  } else if (images.length === 4) {
    assigned = [
      { role: 'back_hair', dataUrl: images[0] },
      { role: 'body', dataUrl: images[1] },
      { role: 'face', dataUrl: images[2] },
      { role: 'front_hair', dataUrl: images[3] },
    ];
  } else {
    assigned = [
      { role: 'body', dataUrl: images[0] },
      { role: 'face', dataUrl: images[1] },
      ...(images[2] ? [{ role: 'front_hair', dataUrl: images[2] }] : []),
    ];
  }

  emit('verify', 94, '正在打包角色配置并保存至浏览器本地角色库（IndexedDB）…');
  const id = `nb3_web_${Date.now().toString(36)}`;
  const name = (characterName || file.name.replace(/\.[^.]+$/, '') || '未命名角色').trim().slice(0, 60);

  const bundle = {
    id,
    name,
    format: 'nb3-layered',
    createdAt: new Date().toISOString(),
    isDemo: false,
    width: norm.width,
    height: norm.height,
    resolution: `${norm.width}x${norm.height}`,
    layersCount: assigned.length,
    pipeline: 'nb3-browser',
    thumbUrl: norm.dataUrl,
    rig,
    layers: assigned,
  };

  await saveBrowserModel(bundle);
  emit('verify', 100, `角色「${name}」已生成并载入舞台！`);
  return bundle;
}
