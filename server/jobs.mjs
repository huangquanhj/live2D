import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

const STAGE_DEFS = [
  { key: 'prep', label: '抠图预处理与立绘检查', pct: 12 },
  { key: 'decompose', label: 'Nano Banana 3 精细多层拆解', pct: 48 },
  { key: 'build', label: '自动骨骼 / 物理 / 口型绑定', pct: 80 },
  { key: 'verify', label: '完整性自动质检与打包', pct: 95 },
];

function inferStageFromLine(line, currentStage) {
  const s = line.toLowerCase();
  if (s.includes('verify') || s.includes('gate') || s.includes('critic') || s.includes('integrity')) {
    return { stage: 'verify', pct: 92 };
  }
  if (s.includes('build') || s.includes('.k2d') || s.includes('hair') || s.includes('pack') || s.includes('rig')) {
    return { stage: 'build', pct: 76 };
  }
  if (
    s.includes('decompose') ||
    s.includes('nb3') ||
    s.includes('stage0') ||
    s.includes('plan') ||
    s.includes('split') ||
    s.includes('assemble') ||
    s.includes('layer') ||
    s.includes('perception')
  ) {
    return { stage: 'decompose', pct: 45 };
  }
  if (s.includes('prep') || s.includes('cutout') || s.includes('matte') || s.includes('normalize')) {
    return { stage: 'prep', pct: 15 };
  }
  return { stage: currentStage, pct: null };
}

function sanitizeLogLine(line, secretKey) {
  let clean = String(line || '').replace(/\r/g, '').trimEnd();
  if (secretKey && secretKey.length > 6) {
    clean = clean.split(secretKey).join('***REDACTED***');
  }
  return clean;
}

export class JobManager {
  constructor({ rootDir, binPath, store, defaultVlm = 'auto', defaultNb3Model = 'gemini-nano-banana-3' }) {
    this.rootDir = rootDir;
    this.binPath = binPath;
    this.store = store;
    this.defaultVlm = defaultVlm;
    this.defaultNb3Model = defaultNb3Model;
    this.jobsDir = path.join(rootDir, 'data', 'jobs');
    fs.mkdirSync(this.jobsDir, { recursive: true });

    this.jobs = new Map();
    this.emitters = new Map();
    this.procs = new Map();
  }

  getJob(id) {
    return this.jobs.get(id) || null;
  }

  getEmitter(id) {
    return this.emitters.get(id) || null;
  }

  createJob({ imagePath, originalFilename, characterName, apiKey, vlmMode }) {
    const id = `job_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const workDir = path.join(this.jobsDir, id);
    fs.mkdirSync(workDir, { recursive: true });

    const ext = path.extname(originalFilename || '.png').toLowerCase() || '.png';
    const inputPath = path.join(workDir, `input${ext}`);
    fs.copyFileSync(imagePath, inputPath);

    const outK2dPath = path.join(workDir, 'avatar.k2d');
    const nb3WorkDir = path.join(workDir, 'forge_work');
    const resolvedVlm = vlmMode === 'off' ? 'off' : (vlmMode === 'auto' ? 'auto' : this.defaultVlm);

    const job = {
      id,
      name: (characterName || path.parse(originalFilename || 'character').name || '未命名角色').trim().slice(0, 60),
      status: 'running', // running | completed | failed | cancelled
      stage: 'prep',
      progress: 5,
      stages: STAGE_DEFS,
      logs: [],
      createdAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      model: null,
    };

    const emitter = new EventEmitter();
    this.jobs.set(id, job);
    this.emitters.set(id, emitter);

    const pushEvent = (type, payload) => {
      emitter.emit('event', { type, payload, job: this._publicJob(job) });
    };

    const appendLog = (rawLine, stream = 'stdout') => {
      const line = sanitizeLogLine(rawLine, apiKey);
      if (!line) return;
      job.logs.push({ ts: Date.now(), stream, text: line });
      if (job.logs.length > 250) job.logs.shift();

      const inferred = inferStageFromLine(line, job.stage);
      if (inferred.stage !== job.stage) {
        job.stage = inferred.stage;
      }
      if (inferred.pct !== null && inferred.pct > job.progress) {
        job.progress = inferred.pct;
      } else if (job.progress < 94) {
        // Gentle forward crawl within current stage so user sees live movement
        const cap = job.stage === 'prep' ? 24 : job.stage === 'decompose' ? 72 : job.stage === 'build' ? 90 : 96;
        if (job.progress < cap) job.progress = Math.min(cap, job.progress + 1);
      }
      pushEvent('log', { line, stream });
    };

    const args = [
      'run',
      inputPath,
      '-o',
      outK2dPath,
      '--backend',
      'nb3',
      '--work-dir',
      nb3WorkDir,
      '--vlm',
      resolvedVlm,
    ];

    appendLog(`启动 live2d-forge (Nano Banana 3 精细拆层模式, VLM 质检: ${resolvedVlm})`, 'system');

    const childEnv = {
      ...process.env,
      GEMINI_API_KEY: apiKey,
      NB3_MODEL: process.env.NB3_MODEL || this.defaultNb3Model,
    };

    const proc = spawn(this.binPath, args, {
      cwd: workDir,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.procs.set(id, proc);

    let outBuf = '';
    let errBuf = '';

    const handleChunk = (chunk, stream) => {
      const str = chunk.toString('utf8');
      if (stream === 'stdout') {
        outBuf += str;
        const lines = outBuf.split(/\r?\n/);
        outBuf = lines.pop() ?? '';
        for (const l of lines) appendLog(l, 'stdout');
      } else {
        errBuf += str;
        const lines = errBuf.split(/\r?\n/);
        errBuf = lines.pop() ?? '';
        for (const l of lines) appendLog(l, 'stderr');
      }
    };

    proc.stdout.on('data', (c) => handleChunk(c, 'stdout'));
    proc.stderr.on('data', (c) => handleChunk(c, 'stderr'));

    proc.on('error', (err) => {
      this.procs.delete(id);
      if (job.status === 'cancelled') return;
      job.status = 'failed';
      job.error = `无法启动 live2d-forge 二进制程序：${err.message}`;
      job.finishedAt = new Date().toISOString();
      pushEvent('error', { message: job.error });
    });

    proc.on('close', (code, signal) => {
      this.procs.delete(id);
      if (outBuf) appendLog(outBuf, 'stdout');
      if (errBuf) appendLog(errBuf, 'stderr');

      if (job.status === 'cancelled') {
        job.finishedAt = new Date().toISOString();
        pushEvent('cancelled', { message: '任务已取消' });
        return;
      }

      if (code === 0 && fs.existsSync(outK2dPath)) {
        try {
          const psdCandidate = this._findPsd(nb3WorkDir, workDir);
          const modelId = `char_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
          const savedModel = this.store.registerModel({
            id: modelId,
            name: job.name,
            k2dSrcPath: outK2dPath,
            psdSrcPath: psdCandidate,
            thumbSrcPath: inputPath,
          });
          job.status = 'completed';
          job.stage = 'verify';
          job.progress = 100;
          job.model = savedModel;
          job.finishedAt = new Date().toISOString();
          appendLog(`模型编译完成：${savedModel.name}（${savedModel.layers || '?'} 层，${(savedModel.sizeBytes / 1024 / 1024).toFixed(2)} MB）`, 'system');
          pushEvent('completed', { model: savedModel });
        } catch (err) {
          job.status = 'failed';
          job.error = `模型保存失败：${err.message}`;
          job.finishedAt = new Date().toISOString();
          pushEvent('error', { message: job.error });
        }
      } else {
        job.status = 'failed';
        const tailErr = job.logs
          .slice(-6)
          .map((l) => l.text)
          .join('\n');
        job.error = this._friendlyError(code, signal, tailErr);
        job.finishedAt = new Date().toISOString();
        pushEvent('error', { message: job.error });
      }
    });

    return this._publicJob(job);
  }

  _findPsd(nb3WorkDir, workDir) {
    for (const dir of [nb3WorkDir, workDir]) {
      if (!fs.existsSync(dir)) continue;
      const entries = fs.readdirSync(dir);
      const psd = entries.find((f) => f.toLowerCase().endsWith('.psd'));
      if (psd) return path.join(dir, psd);
    }
    return null;
  }

  _friendlyError(code, signal, tailErr) {
    const low = (tailErr || '').toLowerCase();
    if (low.includes('401') || low.includes('403') || low.includes('api_key_invalid') || low.includes('permission_denied')) {
      return 'Gemini API Key 无效或未开通 Nano Banana 3（gemini-nano-banana-3）付费层级权限，请检查 Key 后重试。';
    }
    if (low.includes('429') || low.includes('quota') || low.includes('resource_exhausted')) {
      return 'Gemini API 配额已达上限或触发限流（HTTP 429），请稍后再试。';
    }
    if (low.includes('reject') || low.includes('occlu') || low.includes('unriggable')) {
      return '立绘前置质检未通过（可能存在严重遮挡、非正面半身构图或背景粘连），建议换一张清晰正面立绘，或关闭 VLM 质检后重试。';
    }
    return `编译未完成（退出码 ${code ?? signal ?? 'unknown'}）。请展开日志查看详细输出。`;
  }

  cancelJob(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    const proc = this.procs.get(id);
    if (job.status === 'running') {
      job.status = 'cancelled';
      if (proc) {
        try { proc.kill('SIGTERM'); } catch {}
      }
      return true;
    }
    return false;
  }

  _publicJob(job) {
    return {
      id: job.id,
      name: job.name,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
      stages: job.stages,
      logs: job.logs,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      error: job.error,
      model: job.model,
    };
  }
}
