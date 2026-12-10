import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export class ModelStore {
  constructor({ rootDir, binPath }) {
    this.rootDir = rootDir;
    this.binPath = binPath;
    this.dataDir = path.join(rootDir, 'data');
    this.modelsDir = path.join(this.dataDir, 'models');
    this.demoDir = path.join(rootDir, 'public', 'demo');
    this.indexPath = path.join(this.dataDir, 'models.json');

    fs.mkdirSync(this.modelsDir, { recursive: true });
    this._models = this._loadIndex();
  }

  _loadIndex() {
    try {
      if (fs.existsSync(this.indexPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.indexPath, 'utf8'));
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (err) {
      console.warn('[store] Failed to read models.json, resetting index:', err.message);
    }
    return [];
  }

  _saveIndex() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.indexPath, JSON.stringify(this._models, null, 2));
  }

  probeK2d(k2dPath) {
    const fallback = {
      layers: null,
      resolution: '2048x2048',
      pipeline: 'nb3',
      sizeBytes: fs.existsSync(k2dPath) ? fs.statSync(k2dPath).size : 0,
      p2lMouth: true,
    };
    if (!fs.existsSync(this.binPath) || !fs.existsSync(k2dPath)) return fallback;
    try {
      const out = execFileSync(this.binPath, ['probe', k2dPath], {
        encoding: 'utf8',
        timeout: 10000,
      }).trim();
      // Format: K2D <id> (2048x2048) pipeline=nb3 layers=53 physics=2 p2lMouth=true size=1.58MB sha=...
      const resMatch = out.match(/\((\d+x\d+)\)/);
      const layersMatch = out.match(/layers=(\d+)/);
      const pipeMatch = out.match(/pipeline=(\S+)/);
      const mouthMatch = out.match(/p2lMouth=(true|false)/);
      return {
        resolution: resMatch ? resMatch[1] : fallback.resolution,
        layers: layersMatch ? Number(layersMatch[1]) : null,
        pipeline: pipeMatch ? pipeMatch[1] : 'nb3',
        p2lMouth: mouthMatch ? mouthMatch[1] === 'true' : true,
        sizeBytes: fs.statSync(k2dPath).size,
        probeLine: out,
      };
    } catch {
      return fallback;
    }
  }

  _getDemoModels() {
    const manifestPath = path.join(this.rootDir, 'public', 'models', 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (Array.isArray(parsed.models) && parsed.models.length > 0) {
          return parsed.models;
        }
      } catch {}
    }
    const demos = [];
    const samplePath = path.join(this.demoDir, 'r1999_malachite_nb3.k2d');
    if (fs.existsSync(samplePath)) {
      const info = this.probeK2d(samplePath);
      demos.push({
        id: 'demo-malachite-nb3',
        name: '孔雀石 · 官方 NB3 53层',
        createdAt: '2026-12-09T00:00:00.000Z',
        isDemo: true,
        layers: info.layers ?? 53,
        resolution: info.resolution,
        pipeline: info.pipeline,
        sizeBytes: info.sizeBytes,
        hasPsd: false,
        hasThumb: false,
        k2dUrl: './demo/r1999_malachite_nb3.k2d',
        psdUrl: null,
        thumbUrl: null,
        zoom: 1.14,
        offsetY: 54,
      });
    }
    return demos;
  }

  list() {
    const liveUserModels = this._models
      .filter((m) => fs.existsSync(path.join(this.modelsDir, m.id, 'avatar.k2d')))
      .map((m) => this._serializeUserModel(m));
    return [...liveUserModels, ...this._getDemoModels()];
  }

  _serializeUserModel(m) {
    const dir = path.join(this.modelsDir, m.id);
    const hasPsd = fs.existsSync(path.join(dir, 'avatar.psd'));
    const hasThumb = fs.existsSync(path.join(dir, 'thumb.png')) || fs.existsSync(path.join(dir, 'thumb.jpg'));
    return {
      ...m,
      isDemo: false,
      hasPsd,
      hasThumb,
      k2dUrl: `/api/models/${encodeURIComponent(m.id)}/k2d`,
      psdUrl: hasPsd ? `/api/models/${encodeURIComponent(m.id)}/psd` : null,
      thumbUrl: hasThumb ? `/api/models/${encodeURIComponent(m.id)}/thumb` : null,
    };
  }

  getUserModelDir(id) {
    const safe = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safe || safe !== id) return null;
    const found = this._models.find((m) => m.id === safe);
    if (!found) return null;
    return { meta: found, dir: path.join(this.modelsDir, safe) };
  }

  registerModel({ id, name, k2dSrcPath, psdSrcPath = null, thumbSrcPath = null }) {
    const dir = path.join(this.modelsDir, id);
    fs.mkdirSync(dir, { recursive: true });

    const k2dDest = path.join(dir, 'avatar.k2d');
    fs.copyFileSync(k2dSrcPath, k2dDest);

    if (psdSrcPath && fs.existsSync(psdSrcPath)) {
      fs.copyFileSync(psdSrcPath, path.join(dir, 'avatar.psd'));
    }

    if (thumbSrcPath && fs.existsSync(thumbSrcPath)) {
      const ext = path.extname(thumbSrcPath).toLowerCase() === '.jpg' || path.extname(thumbSrcPath).toLowerCase() === '.jpeg'
        ? '.jpg'
        : '.png';
      fs.copyFileSync(thumbSrcPath, path.join(dir, `thumb${ext}`));
    }

    const info = this.probeK2d(k2dDest);
    const entry = {
      id,
      name: (name || '未命名角色').trim().slice(0, 60),
      createdAt: new Date().toISOString(),
      layers: info.layers,
      resolution: info.resolution,
      pipeline: info.pipeline,
      sizeBytes: info.sizeBytes,
      zoom: 1.08,
      offsetY: 36,
    };

    this._models = [entry, ...this._models.filter((m) => m.id !== id)];
    this._saveIndex();
    return this._serializeUserModel(entry);
  }

  deleteModel(id) {
    const found = this.getUserModelDir(id);
    if (!found) return false;
    this._models = this._models.filter((m) => m.id !== id);
    this._saveIndex();
    fs.rmSync(found.dir, { recursive: true, force: true });
    return true;
  }
}
