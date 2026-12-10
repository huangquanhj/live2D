import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { ModelStore } from './store.mjs';
import { JobManager } from './jobs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 3080);
const BIN_PATH = process.env.LIVE2D_FORGE_BIN
  ? path.resolve(process.env.LIVE2D_FORGE_BIN)
  : path.join(ROOT_DIR, 'bin', 'live2d-forge');

const UPLOADS_DIR = path.join(ROOT_DIR, 'data', 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const store = new ModelStore({ rootDir: ROOT_DIR, binPath: BIN_PATH });
const jobManager = new JobManager({
  rootDir: ROOT_DIR,
  binPath: BIN_PATH,
  store,
  defaultVlm: process.env.LIVE2D_FORGE_VLM || 'auto',
  defaultNb3Model: process.env.NB3_MODEL || 'gemini-nano-banana-3',
});

const app = express();
app.use(express.json({ limit: '2mb' }));

const uploadImage = multer({
  dest: UPLOADS_DIR,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = /^image\/(png|jpeg|webp)$/i.test(file.mimetype) || /\.(png|jpe?g|webp)$/i.test(file.originalname || '');
    cb(ok ? null : new Error('仅支持 PNG / JPG / WebP 格式的立绘图片'), ok);
  },
});

const uploadK2d = multer({
  dest: UPLOADS_DIR,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = /\.k2d$/i.test(file.originalname || '');
    cb(ok ? null : new Error('仅支持 .k2d 格式的模型包'), ok);
  },
});

// Runtime status & capabilities (never exposes actual API key)
app.get('/api/config', (_req, res) => {
  res.json({
    hasServerKey: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
    binaryReady: fs.existsSync(BIN_PATH),
    nb3Model: process.env.NB3_MODEL || 'gemini-nano-banana-3',
    vlmMode: process.env.LIVE2D_FORGE_VLM || 'auto',
  });
});

// Model library
app.get('/api/models', (_req, res) => {
  res.json({ models: store.list() });
});

app.post('/api/models/import', uploadK2d.single('model'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '请上传 .k2d 模型文件' });
  }
  try {
    const id = `imp_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const rawName = req.body.name || path.parse(req.file.originalname || 'imported').name;
    const saved = store.registerModel({
      id,
      name: rawName,
      k2dSrcPath: req.file.path,
    });
    res.json({ model: saved });
  } catch (err) {
    res.status(500).json({ error: `导入失败：${err.message}` });
  } finally {
    fs.rmSync(req.file.path, { force: true });
  }
});

app.get('/api/models/:id/k2d', (req, res) => {
  const found = store.getUserModelDir(req.params.id);
  if (!found) return res.status(404).json({ error: '模型不存在' });
  const filePath = path.join(found.dir, 'avatar.k2d');
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: '模型文件缺失' });
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${found.meta.id}.k2d"`);
  res.sendFile(filePath);
});

app.get('/api/models/:id/psd', (req, res) => {
  const found = store.getUserModelDir(req.params.id);
  if (!found) return res.status(404).json({ error: '模型不存在' });
  const filePath = path.join(found.dir, 'avatar.psd');
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: '该模型没有分层 PSD 文件' });
  res.download(filePath, `${found.meta.name || found.meta.id}.psd`);
});

app.get('/api/models/:id/thumb', (req, res) => {
  const found = store.getUserModelDir(req.params.id);
  if (!found) return res.status(404).json({ error: '模型不存在' });
  const png = path.join(found.dir, 'thumb.png');
  const jpg = path.join(found.dir, 'thumb.jpg');
  if (fs.existsSync(png)) return res.sendFile(png);
  if (fs.existsSync(jpg)) return res.sendFile(jpg);
  return res.status(404).end();
});

app.delete('/api/models/:id', (req, res) => {
  const ok = store.deleteModel(req.params.id);
  if (!ok) return res.status(404).json({ error: '无法删除该模型' });
  res.json({ ok: true });
});

// Single-image -> Live2D job creation
app.post('/api/jobs', uploadImage.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '请先选择一张角色立绘图片（PNG / JPG / WebP）' });
  }
  const cleanup = () => fs.rmSync(req.file.path, { force: true });

  if (!fs.existsSync(BIN_PATH)) {
    cleanup();
    return res.status(503).json({
      error: '后端未找到 live2d-forge 编译引擎，请先在项目目录运行 npm run setup 安装二进制文件。',
    });
  }

  const headerKey = (req.headers['x-gemini-api-key'] || '').toString().trim();
  const bodyKey = (req.body.apiKey || '').toString().trim();
  const envKey = (process.env.GEMINI_API_KEY || '').trim();
  const apiKey = headerKey || bodyKey || envKey;

  if (!apiKey) {
    cleanup();
    return res.status(400).json({
      error: '缺少 Gemini API Key：请在页面右上角「API 设置」填写你的 Key，或在服务器 .env 中配置 GEMINI_API_KEY。',
    });
  }

  try {
    const job = jobManager.createJob({
      imagePath: req.file.path,
      originalFilename: req.file.originalname,
      characterName: req.body.name,
      apiKey,
      vlmMode: req.body.vlm || 'auto',
    });
    res.status(202).json({ job });
  } catch (err) {
    res.status(500).json({ error: `创建任务失败：${err.message}` });
  } finally {
    cleanup();
  }
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobManager.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: '任务不存在' });
  res.json({ job });
});

app.get('/api/jobs/:id/events', (req, res) => {
  const job = jobManager.getJob(req.params.id);
  const emitter = jobManager.getEmitter(req.params.id);
  if (!job || !emitter) return res.status(404).json({ error: '任务不存在' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (type, data) => {
    res.write(`event: ${type}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  send('snapshot', { job });

  if (job.status !== 'running') {
    res.end();
    return;
  }

  const onEvent = ({ type, payload, job: latestJob }) => {
    send(type, { ...payload, job: latestJob });
    if (type === 'completed' || type === 'error' || type === 'cancelled') {
      cleanup();
      res.end();
    }
  };

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  const cleanup = () => {
    clearInterval(keepAlive);
    emitter.off('event', onEvent);
  };

  emitter.on('event', onEvent);
  req.on('close', cleanup);
});

app.post('/api/jobs/:id/cancel', (req, res) => {
  const ok = jobManager.cancelJob(req.params.id);
  res.json({ ok });
});

// Serve static frontend
app.use(express.static(path.join(ROOT_DIR, 'public'), {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.k2d')) {
      res.setHeader('Content-Type', 'application/octet-stream');
    }
  },
}));

// Error handler for multer / JSON errors
app.use((err, _req, res, _next) => {
  const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
  res.status(status).json({ error: err.message || '请求处理失败' });
});

app.listen(PORT, '0.0.0.0', () => {
  const hasKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
  console.log(`\n  Live2D Studio (live2d-forge + NB3) running at http://localhost:${PORT}`);
  console.log(`  - Engine binary: ${fs.existsSync(BIN_PATH) ? BIN_PATH : 'MISSING (run npm run setup)'}`);
  console.log(`  - Server GEMINI_API_KEY: ${hasKey ? 'configured (.env)' : 'not set (BYOK enabled in Web UI)'}\n`);
});
