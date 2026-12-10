/**
 * Pure-browser WebGL2 Deformable Mesh Live2D Player for Nano Banana 3 RGBA layers.
 * Implements the exact same runtime interface as K2DStagePlayer so all looping motion
 * templates (including 抖肩舞 / Shoulder Shimmy), expressions, mouse follow, bounce,
 * drag inertia, and mic lip-sync work identically on GitHub Pages without a backend.
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
};
const DEG = Math.PI / 180;

const VS_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUV;
uniform vec4 uView;
out vec2 vUV;
void main() {
  vec2 p = vec2((aPos.x - uView.x) * uView.z, -(aPos.y - uView.y) * uView.w);
  gl_Position = vec4(p, 0.0, 1.0);
  vUV = aUV;
}
`;

const FS_SRC = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uAlpha;
uniform float uBlush;
uniform vec4 uCheekL;
uniform vec4 uCheekR;
in vec2 vUV;
out vec4 fragColor;
void main() {
  vec4 c = texture(uTex, vUV);
  if (uBlush > 0.01 && c.a > 0.02) {
    vec2 dL = (vUV - uCheekL.xy) / max(uCheekL.zw, vec2(0.001));
    vec2 dR = (vUV - uCheekR.xy) / max(uCheekR.zw, vec2(0.001));
    float b = max(exp(-dot(dL, dL) * 2.2), exp(-dot(dR, dR) * 2.2)) * uBlush * 0.42;
    vec3 pink = vec3(0.96, 0.44, 0.48);
    c.rgb = mix(c.rgb, pink * c.a, b);
  }
  fragColor = c * uAlpha;
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(sh) || 'Shader compile error');
  }
  return sh;
}

function loadBitmap(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to decode layer image: ${src.slice(0, 64)}`));
    img.src = src;
  });
}

// Build an alpha-trimmed triangulated grid mesh in normalized canvas space [0..W, 0..H]
function buildLayerGrid(img, W, H, gridStep, fullQuad = false) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, W, H);

  if (fullQuad) {
    const rest = new Float32Array([0, 0, W, 0, 0, H, W, H]);
    const pos = new Float32Array(rest);
    const uv = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
    const idx = new Uint16Array([0, 1, 2, 1, 3, 2]);
    return {
      canvas: c,
      rest,
      pos,
      uv,
      idx,
      nv: 4,
      count: 6,
      bbox: { minX: 0, minY: 0, maxX: W, maxY: H },
    };
  }

  const data = ctx.getImageData(0, 0, W, H).data;

  // Clean stray low-alpha trace pixels (alpha < 12)
  let minX = W, minY = H, maxX = 0, maxY = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4 + 3;
      if (data[idx] < 12) {
        data[idx] = 0;
      } else {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) return null;

  // Write cleaned alpha back so textures have zero fringe halo
  ctx.putImageData(new ImageData(data, W, H), 0, 0);

  const pad = gridStep * 2;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(W, maxX + pad);
  maxY = Math.min(H, maxY + pad);

  const spanW = maxX - minX;
  const spanH = maxY - minY;
  let nx = Math.max(8, Math.ceil(spanW / gridStep));
  let ny = Math.max(8, Math.ceil(spanH / gridStep));
  while ((nx + 1) * (ny + 1) > 60000) {
    nx = Math.max(6, Math.floor(nx * 0.85));
    ny = Math.max(6, Math.floor(ny * 0.85));
  }

  const nv = (nx + 1) * (ny + 1);
  const rest = new Float32Array(nv * 2);
  const pos = new Float32Array(nv * 2);
  const uv = new Float32Array(nv * 2);
  const idx = [];

  for (let j = 0, k = 0; j <= ny; j++) {
    const y = minY + (spanH * j) / ny;
    for (let i = 0; i <= nx; i++, k++) {
      const x = minX + (spanW * i) / nx;
      rest[k * 2] = x;
      rest[k * 2 + 1] = y;
      pos[k * 2] = x;
      pos[k * 2 + 1] = y;
      uv[k * 2] = x / W;
      uv[k * 2 + 1] = y / H;
      if (i < nx && j < ny) {
        idx.push(k, k + 1, k + nx + 1, k + 1, k + nx + 2, k + nx + 1);
      }
    }
  }

  return {
    canvas: c,
    rest,
    pos,
    uv,
    idx: new Uint16Array(idx),
    nv,
    count: idx.length,
    bbox: { minX, minY, maxX, maxY },
  };
}

class Spring1D {
  constructor(k = 55, damp = 7.5) {
    this.x = 0;
    this.v = 0;
    this.k = k;
    this.damp = damp;
  }
  step(target, extForce, dt) {
    const h = Math.min(dt, 0.033);
    const a = this.k * (target - this.x) - this.damp * this.v + extForce;
    this.v += a * h;
    this.x += this.v * h;
    this.x = clamp(this.x, -1.8, 1.8);
    return this.x;
  }
  reset() {
    this.x = 0;
    this.v = 0;
  }
}

export class LayeredLive2DPlayer {
  constructor(canvas, bundle, gl, prog, locs, parts, opts = {}) {
    this.isLayered = true;
    this.backend = 'webgl2';
    this.canvas = canvas;
    this.bundle = bundle;
    this.gl = gl;
    this.prog = prog;
    this.locs = locs;
    this.parts = parts;
    this.width = bundle.width;
    this.height = bundle.height;
    this.rig = bundle.rig;
    this.hasBackground = parts.some((p) => p.role === 'background');
    this.baseOffsetY = typeof opts.baseOffsetY === 'number' ? opts.baseOffsetY : 0;
    this.view = { x: 0, y: this.baseOffsetY, zoom: opts.zoom || 1.04 };
    this.k2d = { model: { layers: parts } };

    this._params = {};
    this._shoulderDrive = null;
    this._limbDrive = null;
    this._pendingDt = 0;
    this._timeMs = 0;
    this._disposed = false;
    this._physicsScale = 1.0;

    // 2nd-order physics springs for hair, body bounce, and drag sway
    this._hairSpringX = new Spring1D(46, 5.4);
    this._hairSpringY = new Spring1D(58, 6.2);
    this._backHairSpring = new Spring1D(32, 4.2);
    this._bounceSpring = new Spring1D(135, 9.5);
    this._dragSpringX = new Spring1D(75, 7.0);
    this._dragSpringY = new Spring1D(75, 7.0);

    this._prevYaw = 0;
    this._prevRoll = 0;
  }

  static async fromBundle(canvas, bundle, opts = {}) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
    });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');

    const vs = compileShader(gl, gl.VERTEX_SHADER, VS_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Program link failed');
    }

    const locs = {
      uView: gl.getUniformLocation(prog, 'uView'),
      uTex: gl.getUniformLocation(prog, 'uTex'),
      uAlpha: gl.getUniformLocation(prog, 'uAlpha'),
      uBlush: gl.getUniformLocation(prog, 'uBlush'),
      uCheekL: gl.getUniformLocation(prog, 'uCheekL'),
      uCheekR: gl.getUniformLocation(prog, 'uCheekR'),
    };

    const W = bundle.width || 1024;
    const H = bundle.height || 1024;
    const order = ['background', 'back_hair', 'body', 'character', 'face', 'front_hair'];
    const parts = [];

    for (const role of order) {
      const layer = (bundle.layers || []).find((l) => l.role === role);
      const src = layer && (layer.dataUrl || layer.url);
      if (!src) continue;
      const img = await loadBitmap(src);
      const isBg = role === 'background';
      const step = role === 'face' || role === 'character'
        ? Math.max(9, Math.round(W / 84))
        : Math.max(14, Math.round(W / 54));
      const mesh = buildLayerGrid(img, W, H, step, isBg);
      if (!mesh) continue;

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mesh.canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const vao = gl.createVertexArray();
      const posBuf = gl.createBuffer();
      const uvBuf = gl.createBuffer();
      const idxBuf = gl.createBuffer();

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.pos, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.uv, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null);

      parts.push({ role, tex, vao, posBuf, uvBuf, idxBuf, mesh });
    }

    if (parts.length === 0) {
      throw new Error('拆层结果为空，请重试');
    }

    return new LayeredLive2DPlayer(canvas, bundle, gl, prog, locs, parts, opts);
  }

  setParameter(id, val) {
    this._params[id] = val;
  }

  setShoulderDrive(drive) {
    this._shoulderDrive = drive || null;
  }

  setLimbDrive(drive) {
    this._limbDrive = drive || null;
  }

  setPhysicsStyle(style) {
    this._physicsScale = style === 'jelly' ? 1.35 : 1.0;
  }

  setActingEnabled() {}

  triggerBounce(strength = 1.0) {
    this._bounceSpring.v += 4.2 * strength;
    this._hairSpringY.v -= 2.4 * strength;
    this._backHairSpring.v += (Math.random() - 0.5) * 3.0 * strength;
  }

  applyDrag(dxPx, dyPx, dtSec = 1 / 60) {
    const s = 0.045 / Math.max(0.01, dtSec * 60);
    this._dragSpringX.v += clamp(dxPx * s, -6, 6);
    this._dragSpringY.v += clamp(dyPx * s, -6, 6);
    this._hairSpringX.v -= clamp(dxPx * 0.02, -3, 3);
    this._backHairSpring.v -= clamp(dxPx * 0.03, -4, 4);
  }

  reset() {
    this._params = {};
    this._shoulderDrive = null;
    this._hairSpringX.reset();
    this._hairSpringY.reset();
    this._backHairSpring.reset();
    this._bounceSpring.reset();
    this._dragSpringX.reset();
    this._dragSpringY.reset();
  }

  update(dt) {
    if (this._disposed) return;
    const h = clamp(dt || 1 / 60, 0, 0.05);
    this._pendingDt += h;
    this._timeMs += h * 1000;
  }

  _deformAndUpload(dt) {
    const W = this.width;
    const H = this.height;
    const rig = this.rig;
    const p = this._params;
    const sd = this._shoulderDrive || { left: 0, right: 0, bounce: 0, roll: 0 };

    const yawDeg = clamp((p.ParamAngleX || 0) * 1.15, -24, 24);
    const pitchDeg = clamp((p.ParamAngleY || 0) * 1.15, -18, 18);
    const rollDeg = clamp((p.ParamAngleZ || 0) * 0.85, -20, 20);
    const bodyX = clamp((p.ParamBodyAngleX || 0) / 10, -1, 1);

    const eyeLOpen = clamp(p.ParamEyeLOpen ?? 1, 0.05, 1);
    const eyeROpen = clamp(p.ParamEyeROpen ?? 1, 0.05, 1);
    const eyeSmile = clamp(0.5 * ((p.ParamEyeLSmile || 0) + (p.ParamEyeRSmile || 0)), 0, 1);
    const gazeX = clamp(p.ParamEyeBallX || 0, -1, 1);
    const gazeY = clamp(p.ParamEyeBallY || 0, -1, 1);
    const mouthOpen = clamp(p.ParamMouthOpenY || 0, 0, 1);
    const mouthForm = clamp(p.ParamMouthForm || 0, -1, 1);

    const safeDt = Math.max(0.004, dt);
    const yawVel = clamp((yawDeg - this._prevYaw) / safeDt, -180, 180);
    const rollVel = clamp((rollDeg - this._prevRoll) / safeDt, -180, 180);
    this._prevYaw = yawDeg;
    this._prevRoll = rollDeg;

    const pScale = this._physicsScale;
    const bounce = this._bounceSpring.step(0, 0, safeDt);
    const dragX = this._dragSpringX.step(0, 0, safeDt);
    const dragY = this._dragSpringY.step(0, 0, safeDt);
    const hairSwayX = this._hairSpringX.step(-rollDeg * 0.025, (-yawVel * 0.028 - rollVel * 0.04) * pScale, safeDt);
    const hairSwayY = this._hairSpringY.step(0, (-bounce * 6.0) * pScale, safeDt);
    const backSwayX = this._backHairSpring.step(-rollDeg * 0.032 - bodyX * 0.35, (-yawVel * 0.04 - rollVel * 0.055) * pScale, safeDt);

    const breath = Math.sin(this._timeMs * 0.00175) * 0.5 + 0.5;
    const bodyBottom = H * 0.98;
    const faceCx = rig.faceCenter[0] * W;
    const faceCy = rig.faceCenter[1] * H;
    const faceRx = Math.max(W * 0.09, rig.faceRadius[0] * W);
    const faceRy = Math.max(H * 0.09, rig.faceRadius[1] * H);
    const neckX = rig.neckPivot[0] * W;
    const neckY = rig.neckPivot[1] * H;
    const bodySpan = Math.max(H * 0.25, bodyBottom - neckY);

    const sinY = Math.sin(yawDeg * DEG);
    const sinP = Math.sin(pitchDeg * DEG);
    const headRoll = rollDeg * DEG;
    const cosHR = Math.cos(headRoll);
    const sinHR = Math.sin(headRoll);
    const bodyRoll = (rollDeg * 0.14 + bodyX * 2.2 + (sd.roll || 0)) * DEG;
    const cosBR = Math.cos(bodyRoll);
    const sinBR = Math.sin(bodyRoll);

    const totalBouncePx = (bounce * 22 + (sd.bounce || 0) * 18) * (H / 1024);
    const breathPx = breath * 5.5 * (H / 1024);
    const swayPx = (bodyX * 26 + dragX * 28) * (W / 1024);
    const dragPxY = dragY * 18 * (H / 1024);

    // Helper: deform body point (with asymmetric shoulder shimmy shL / shR)
    const shL = clamp(sd.left || 0, -1.5, 1.5);
    const shR = clamp(sd.right || 0, -1.5, 1.5);
    const shWidth = Math.max(faceRx * 1.4, W * 0.16);
    const applyBody = (x, y) => {
      const k = clamp((bodyBottom - y) / bodySpan, 0, 1.25);
      const dx = x - neckX;
      const dy = y - bodyBottom;
      let ox = neckX + dx * cosBR - dy * sinBR + swayPx * Math.min(k, 1);
      let oy = bodyBottom + dx * sinBR + dy * cosBR - (breathPx + totalBouncePx) * Math.min(k, 1) + dragPxY * Math.min(k, 1);

      if (Math.abs(shL) > 1e-4 || Math.abs(shR) > 1e-4) {
        const sideU = clamp(Math.abs(dx) / shWidth, 0, 1);
        const sideW = sideU * sideU * (3 - 2 * sideU);
        const vertW = sstep(0.22, 0.78, k);
        const amp = dx < 0 ? shL : shR;
        oy -= amp * 28 * (H / 1024) * sideW * vertW;
        ox -= Math.sign(dx) * Math.max(0, amp) * 5 * (W / 1024) * sideW * vertW;
      }
      return [ox, oy];
    };

    const [neckShiftX, neckShiftY] = applyBody(neckX, neckY);
    const neckDx = neckShiftX - neckX;
    const neckDy = neckShiftY - neckY;

    const eL = rig.leftEye;
    const eR = rig.rightEye;
    const mth = rig.mouth;
    const eyeLPx = [eL[0] * W, eL[1] * H, Math.max(12, eL[2] * W), Math.max(8, eL[3] * H)];
    const eyeRPx = [eR[0] * W, eR[1] * H, Math.max(12, eR[2] * W), Math.max(8, eR[3] * H)];
    const mouthPx = [mth[0] * W, mth[1] * H, Math.max(12, mth[2] * W), Math.max(8, mth[3] * H)];

    const lockMouth = Boolean(rig.lockMouth);
    const gl = this.gl;

    for (const part of this.parts) {
      const { rest, pos, nv } = part.mesh;
      const role = part.role;

      if (role === 'background') {
        const bgScale = 1.07 + breath * 0.008;
        const bgShiftX = (-yawDeg * 0.75 - bodyX * 10 - dragX * 8) * (W / 1024);
        const bgShiftY = (pitchDeg * 0.55 + bounce * 5 - dragY * 5) * (H / 1024);
        const cx = W * 0.5;
        const cy = H * 0.5;
        for (let i = 0; i < nv; i++) {
          pos[i * 2] = cx + (rest[i * 2] - cx) * bgScale + bgShiftX;
          pos[i * 2 + 1] = cy + (rest[i * 2 + 1] - cy) * bgScale + bgShiftY;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, part.posBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
        continue;
      }

      for (let i = 0; i < nv; i++) {
        let x = rest[i * 2];
        let y = rest[i * 2 + 1];

        if (role === 'body') {
          const [bx, by] = applyBody(x, y);
          pos[i * 2] = bx;
          pos[i * 2 + 1] = by;
          continue;
        }

        if (role === 'face' || role === 'character') {
          const deformEye = (eye, openAmt) => {
            const dx = (x - eye[0]) / eye[2];
            const dy = (y - eye[1]) / eye[3];
            const r = Math.hypot(dx, dy);
            if (r < 1.55) {
              if (r < 0.82) {
                const gw = (1 - sstep(0.45, 0.82, r));
                x += gazeX * eye[2] * 0.24 * gw;
                y -= gazeY * eye[3] * 0.24 * gw;
              }
              const closeAmt = clamp(1 - openAmt + eyeSmile * 0.28, 0, 0.91);
              if (closeAmt > 0.005) {
                const w = 1 - sstep(0.88, 1.55, r);
                const lidY = eye[1] + eye[3] * (0.14 - eyeSmile * 0.16);
                y = lerp(y, lidY + (y - lidY) * (1 - closeAmt * 0.88), w);
              }
            }
          };
          deformEye(eyeLPx, eyeLOpen);
          deformEye(eyeRPx, eyeROpen);

          if (!lockMouth) {
            const mdx = (x - mouthPx[0]) / mouthPx[2];
            const mdy = (y - mouthPx[1]) / mouthPx[3];
            const mr = Math.hypot(mdx, mdy);
            if (mr < 1.45) {
              const mw = 1 - sstep(0.85, 1.45, mr);
              if (mouthOpen > 0.01) {
                const stretch = 1 + mouthOpen * 1.15;
                y = lerp(y, mouthPx[1] + (y - mouthPx[1]) * stretch + mouthOpen * mouthPx[3] * 0.25, mw);
                x = lerp(x, mouthPx[0] + (x - mouthPx[0]) * (1 - mouthOpen * 0.12), mw);
              }
              if (Math.abs(mouthForm) > 0.05) {
                const cornerW = clamp(Math.abs(mdx), 0, 1) * mw;
                y -= mouthForm * mouthPx[3] * 0.26 * cornerW;
              }
            }
          }
        }

        if (role === 'character') {
          const headW = 1 - sstep(neckY - faceRy * 0.22, neckY + faceRy * 0.38, y);

          if (headW > 0.002) {
            const ux = clamp((x - faceCx) / (faceRx * 1.55), -1, 1);
            const uy = clamp((y - faceCy) / (faceRy * 1.6), -1, 1);
            const r2 = ux * ux + uy * uy;
            const z = r2 < 1 ? Math.sqrt(1 - r2) : 0;
            x += faceRx * 0.44 * z * sinY * headW;
            y -= faceRy * 0.34 * z * sinP * headW;
          }

          const rFace = Math.hypot((x - faceCx) / (faceRx * 1.15), (y - faceCy) / (faceRy * 1.15));
          const outerW = sstep(0.95, 1.55, rFace) * (1 - sstep(H * 0.72, H * 0.92, y));
          if (outerW > 0.002) {
            const dropW = Math.pow(clamp((y - (faceCy - faceRy * 0.8)) / (H * 0.55), 0, 1), 1.25);
            x += hairSwayX * faceRx * 0.28 * outerW * dropW;
            y += hairSwayY * faceRy * 0.10 * outerW * dropW;
          }

          const [bx, by] = applyBody(x, y);
          if (headW > 0.002) {
            const rx = x - neckX;
            const ry = y - neckY;
            const hx = neckX + rx * cosHR - ry * sinHR + neckDx;
            const hy = neckY + rx * sinHR + ry * cosHR + neckDy;
            pos[i * 2] = lerp(bx, hx, headW);
            pos[i * 2 + 1] = lerp(by, hy, headW);
          } else {
            pos[i * 2] = bx;
            pos[i * 2 + 1] = by;
          }
          continue;
        }

        const ux = clamp((x - faceCx) / (faceRx * 1.45), -1, 1);
        const uy = clamp((y - faceCy) / (faceRy * 1.55), -1, 1);
        const r2 = ux * ux + uy * uy;
        const z = r2 < 1 ? Math.sqrt(1 - r2) : 0;
        const neckFade = 1 - sstep(neckY - faceRy * 0.15, neckY + faceRy * 0.45, y);

        if (role === 'face') {
          x += faceRx * 0.48 * z * sinY * neckFade;
          y -= faceRy * 0.36 * z * sinP * neckFade;
        } else if (role === 'front_hair') {
          const depthMul = 1.18;
          x += faceRx * 0.48 * depthMul * z * sinY;
          y -= faceRy * 0.36 * depthMul * z * sinP;
          const tipW = Math.pow(clamp((y - (faceCy - faceRy * 0.85)) / (faceRy * 2.2), 0, 1), 1.45);
          x += hairSwayX * faceRx * 0.36 * tipW;
          y += hairSwayY * faceRy * 0.12 * tipW;
        } else if (role === 'back_hair') {
          x -= faceRx * 0.24 * (0.4 + 0.6 * z) * sinY;
          y += faceRy * 0.16 * (0.4 + 0.6 * z) * sinP;
          const tipW = Math.pow(clamp((y - (faceCy - faceRy * 0.5)) / (H * 0.55), 0, 1), 1.35);
          x += backSwayX * faceRx * 0.62 * tipW;
          y += hairSwayY * faceRy * 0.14 * tipW;
        }

        const rx = x - neckX;
        const ry = y - neckY;
        const headFollow = role === 'back_hair' ? 0.65 : 1.0;
        const rotR = headRoll * headFollow + bodyRoll * (1 - headFollow);
        const cR = headFollow === 1 ? cosHR : Math.cos(rotR);
        const sR = headFollow === 1 ? sinHR : Math.sin(rotR);
        pos[i * 2] = neckX + rx * cR - ry * sR + neckDx;
        pos[i * 2 + 1] = neckY + rx * sR + ry * cR + neckDy;
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, part.posBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
    }
  }

  draw() {
    if (this._disposed) return;
    const dt = this._pendingDt;
    this._pendingDt = 0;

    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(2, rect.width || 800);
    const cssH = Math.max(2, rect.height || 600);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.max(2, Math.round(cssW * dpr));
    const bh = Math.max(2, Math.round(cssH * dpr));
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }

    this._deformAndUpload(dt);

    const gl = this.gl;
    gl.viewport(0, 0, bw, bh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.prog);

    const z = Math.max(0.45, this.view.zoom || 1.04);
    const halfY = (this.height * (this.hasBackground ? 0.50 : 0.53)) / z;
    const halfX = halfY * (cssW / cssH);
    const upp = (2 * halfY) / cssH;
    const cx = this.width * 0.5 - (this.view.x || 0) * upp;
    const cy = this.height * 0.5 - ((this.view.y || 0) - this.baseOffsetY) * upp;

    gl.uniform4f(this.locs.uView, cx, cy, 1 / halfX, 1 / halfY);
    gl.uniform1i(this.locs.uTex, 0);
    gl.uniform1f(this.locs.uAlpha, 1.0);

    const blush = clamp(this._params.ParamCheek || 0, 0, 1);
    const eL = this.rig.leftEye;
    const eR = this.rig.rightEye;
    gl.uniform4f(this.locs.uCheekL, eL[0], eL[1] + eL[3] * 1.45, eL[2] * 1.15, eL[3] * 0.85);
    gl.uniform4f(this.locs.uCheekR, eR[0], eR[1] + eR[3] * 1.45, eR[2] * 1.15, eR[3] * 0.85);

    for (const part of this.parts) {
      const allowBlush = part.role === 'face' || part.role === 'character';
      gl.uniform1f(this.locs.uBlush, allowBlush ? blush : 0.0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, part.tex);
      gl.bindVertexArray(part.vao);
      gl.drawElements(gl.TRIANGLES, part.mesh.count, gl.UNSIGNED_SHORT, 0);
    }
    gl.bindVertexArray(null);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    const gl = this.gl;
    for (const part of this.parts) {
      try { gl.deleteTexture(part.tex); } catch {}
      try { gl.deleteBuffer(part.posBuf); } catch {}
      try { gl.deleteBuffer(part.uvBuf); } catch {}
      try { gl.deleteBuffer(part.idxBuf); } catch {}
      try { gl.deleteVertexArray(part.vao); } catch {}
    }
    try { gl.deleteProgram(this.prog); } catch {}
  }
}
