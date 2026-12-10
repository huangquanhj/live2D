/**
 * WebGL2 drop-in fallback renderer matching the exact interface of webgpu_renderer.js.
 * Used automatically when WebGPU is unavailable (e.g., Firefox, older Safari, or software/headless GPUs).
 */

const VS_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUV;

uniform vec4 uView;

out vec2 vUV;
out vec2 vMaskScr;
out vec2 vTopDownScr;

void main() {
  vec2 p = vec2((aPos.x - uView.x) * uView.z, -(aPos.y - uView.y) * uView.w);
  gl_Position = vec4(p, 0.0, 1.0);
  vUV = aUV;
  // WebGL2 FBO textures have v=0 at bottom, v=1 at top
  vMaskScr = p * 0.5 + 0.5;
  // Screen-space Y with 0 at top, 1 at bottom (matching WebGPU convention for jawBand)
  vTopDownScr = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
}
`;

const FS_SRC = `#version 300 es
precision highp float;

uniform sampler2D uTex;
uniform sampler2D uMaskTex;
uniform vec4 uSel1;
uniform vec4 uSel2;
uniform vec4 uTintAlpha;
uniform vec4 uParams;

in vec2 vUV;
in vec2 vMaskScr;
in vec2 vTopDownScr;

out vec4 fragColor;

void main() {
  vec4 c = texture(uTex, vUV);
  float mode = uParams.x;
  float alpha = uTintAlpha.a;

  if (mode > 2.5) {
    vec2 uvS = clamp(vMaskScr, vec2(0.0), vec2(1.0));
    float jawBand = smoothstep(uSel1.z, uSel1.w, clamp(vTopDownScr.y, 0.0, 1.0));
    float c0 = textureLod(uMaskTex, uvS, 0.0).r;
    float dx = uSel1.x;
    float dy = uSel1.y;
    float d2 = 0.70710678;
    float m1 = max(
      max(textureLod(uMaskTex, clamp(uvS + vec2(dx, 0.0), vec2(0.0), vec2(1.0)), 0.0).r,
          textureLod(uMaskTex, clamp(uvS + vec2(-dx, 0.0), vec2(0.0), vec2(1.0)), 0.0).r),
      max(textureLod(uMaskTex, clamp(uvS + vec2(0.0, dy), vec2(0.0), vec2(1.0)), 0.0).r,
          textureLod(uMaskTex, clamp(uvS + vec2(0.0, -dy), vec2(0.0), vec2(1.0)), 0.0).r)
    );
    float m2 = max(
      max(textureLod(uMaskTex, clamp(uvS + vec2(dx * d2, dy * d2), vec2(0.0), vec2(1.0)), 0.0).r,
          textureLod(uMaskTex, clamp(uvS + vec2(-dx * d2, dy * d2), vec2(0.0), vec2(1.0)), 0.0).r),
      max(textureLod(uMaskTex, clamp(uvS + vec2(dx * d2, -dy * d2), vec2(0.0), vec2(1.0)), 0.0).r,
          textureLod(uMaskTex, clamp(uvS + vec2(-dx * d2, -dy * d2), vec2(0.0), vec2(1.0)), 0.0).r)
    );
    float mMax = max(m1, m2);
    float ring = smoothstep(0.08, 0.72, mMax) * (1.0 - smoothstep(0.32, 0.90, c0));
    float a = ring * jawBand * alpha;
    fragColor = vec4(uTintAlpha.rgb * a, a);
    return;
  }

  c = vec4(c.rgb * uTintAlpha.rgb, c.a);
  if (mode > 1.5) {
    float a = c.a * alpha;
    fragColor = vec4(a, a, a, a);
    return;
  }

  float f = 1.0;
  float s1 = dot(uSel1, vec4(1.0));
  float s2 = dot(uSel2, vec4(1.0));
  float invFace = uParams.y;
  if (s1 > 0.5 || s2 > 0.5 || invFace > 0.5) {
    vec4 m = texture(uMaskTex, clamp(vMaskScr, vec2(0.0), vec2(1.0)));
    if (s1 > 0.5) { f *= dot(m, uSel1); }
    if (s2 > 0.5) { f *= dot(m, uSel2); }
    if (invFace > 0.5) { f *= (1.0 - m.r); }
  }

  c *= alpha * f;
  if (mode > 0.5) {
    fragColor = vec4(vec3(1.0 - c.a) + c.rgb, 1.0);
    return;
  }
  fragColor = c;
}
`;

const ONE_TINT = [1, 1, 1];
const NONE_MASK = [0, 0, 0, 0];

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`WebGL2 shader compile failed: ${log}`);
  }
  return sh;
}

export async function createWebGL2Renderer(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
    preserveDrawingBuffer: false,
  });
  if (!gl) throw new Error('WebGL2 is not supported in this browser');

  const vs = compileShader(gl, gl.VERTEX_SHADER, VS_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`WebGL2 program link failed: ${log}`);
  }

  gl.useProgram(prog);
  const locView = gl.getUniformLocation(prog, 'uView');
  const locSel1 = gl.getUniformLocation(prog, 'uSel1');
  const locSel2 = gl.getUniformLocation(prog, 'uSel2');
  const locTintAlpha = gl.getUniformLocation(prog, 'uTintAlpha');
  const locParams = gl.getUniformLocation(prog, 'uParams');
  const locTex = gl.getUniformLocation(prog, 'uTex');
  const locMaskTex = gl.getUniformLocation(prog, 'uMaskTex');
  gl.uniform1i(locTex, 0);
  gl.uniform1i(locMaskTex, 1);

  const trackedTextures = [];
  const trackedBuffers = [];
  const trackedVaos = [];

  function createEmptyTex(w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  const dummyMaskTex = createEmptyTex(2, 2);
  let rtW = 2, rtH = 2;
  let maskTex = null, maskFbo = null;
  let layerTex = null, layerFbo = null;

  function resizeTargets(w, h) {
    const nw = Math.max(2, w | 0);
    const nh = Math.max(2, h | 0);
    if (maskTex && nw === rtW && nh === rtH) return;
    rtW = nw;
    rtH = nh;
    if (maskTex) gl.deleteTexture(maskTex);
    if (maskFbo) gl.deleteFramebuffer(maskFbo);
    if (layerTex) gl.deleteTexture(layerTex);
    if (layerFbo) gl.deleteFramebuffer(layerFbo);

    maskTex = createEmptyTex(rtW, rtH);
    maskFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, maskFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, maskTex, 0);

    layerTex = createEmptyTex(rtW, rtH);
    layerFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, layerFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, layerTex, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  resizeTargets(canvas.width || 2, canvas.height || 2);

  function makeTexture(source, mipmap = true) {
    const w = Math.max(1, source.naturalWidth || source.width || 2);
    const h = Math.max(1, source.naturalHeight || source.height || 2);
    const tex = gl.createTexture();
    trackedTextures.push(tex);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (mipmap) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { tex, w, h, mipmap };
  }

  function updateTexture(texObj, source) {
    gl.bindTexture(gl.TEXTURE_2D, texObj.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (texObj.mipmap) gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  function makeMesh(pos, uv, idx) {
    const vao = gl.createVertexArray();
    const posBuf = gl.createBuffer();
    const uvBuf = gl.createBuffer();
    const idxBuf = gl.createBuffer();
    trackedVaos.push(vao);
    trackedBuffers.push(posBuf, uvBuf, idxBuf);

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    return {
      pos,
      uv,
      idx,
      vao,
      posBuf,
      uvBuf,
      idxBuf,
      count: idx.length,
      nv: pos.length >> 1,
    };
  }

  function gridMesh(L, cell, maxDiv = 0) {
    const effCell = maxDiv > 0 ? Math.max(cell, Math.ceil(Math.max(L.w, L.h) / maxDiv)) : cell;
    const nx = Math.max(2, Math.ceil(L.w / effCell));
    const ny = Math.max(2, Math.ceil(L.h / effCell));
    const n = (nx + 1) * (ny + 1);
    const rest = new Float32Array(n * 2);
    const uv = new Float32Array(n * 2);
    const idx = [];
    for (let j = 0, k = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++, k++) {
        rest[k * 2] = L.x + (L.w * i) / nx;
        rest[k * 2 + 1] = L.y + (L.h * j) / ny;
        uv[k * 2] = i / nx;
        uv[k * 2 + 1] = j / ny;
        if (i < nx && j < ny) idx.push(k, k + 1, k + nx + 1, k + 1, k + nx + 2, k + nx + 1);
      }
    }
    const m = makeMesh(new Float32Array(n * 2), uv, new Uint16Array(idx));
    m.rest = rest;
    m.n = n;
    return m;
  }

  function stripMesh(maxVerts) {
    const m = makeMesh(new Float32Array(maxVerts * 2), new Float32Array(maxVerts * 2), new Uint16Array(maxVerts * 3));
    m.count = 0;
    return m;
  }

  function uploadPos(mesh) {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.pos);
  }

  function stagePos(mesh) {
    uploadPos(mesh);
    return 0;
  }

  function uploadAll(mesh, nv, ni) {
    mesh.count = ni;
    if (ni <= 0 || nv <= 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.pos.subarray(0, nv * 2));
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uvBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.uv.subarray(0, nv * 2));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.idxBuf);
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, mesh.idx.subarray(0, ni));
  }

  const whiteCanvas = document.createElement('canvas');
  whiteCanvas.width = 2;
  whiteCanvas.height = 2;
  const wctx = whiteCanvas.getContext('2d');
  wctx.fillStyle = '#ffffff';
  wctx.fillRect(0, 0, 2, 2);
  const WHITE = makeTexture(whiteCanvas, false);

  const glossCanvas = document.createElement('canvas');
  glossCanvas.width = 64;
  glossCanvas.height = 64;
  const gctx = glossCanvas.getContext('2d');
  const ggrad = gctx.createRadialGradient(32, 32, 3, 32, 32, 28);
  ggrad.addColorStop(0, 'rgba(255,255,255,1)');
  ggrad.addColorStop(0.68, 'rgba(255,255,255,0.95)');
  ggrad.addColorStop(1, 'rgba(255,255,255,0)');
  gctx.fillStyle = ggrad;
  gctx.fillRect(0, 0, 64, 64);
  const GLOSS_TEX = makeTexture(glossCanvas, false);

  // Fullscreen quad for sampling FBO textures (FBO v=1 is top where aPos.y=-1 maps to NDC y=+1)
  const layerQuad = makeMesh(
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]),
    new Uint16Array([0, 1, 2, 1, 3, 2]),
  );
  const outlineQuad = makeMesh(
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
    new Uint16Array([0, 1, 2, 1, 3, 2]),
  );

  let currentView = [0, 0, 1, 1];
  let mainCleared = false;
  let inLayerPass = false;

  function setNormalBlend() {
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.colorMask(true, true, true, true);
  }

  function setMultiplyBlend() {
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE);
    gl.colorMask(true, true, true, true);
  }

  function setLayerAddBlend() {
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.colorMask(true, true, true, true);
  }

  function ensureMainTarget() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, rtW, rtH);
    if (!mainCleared) {
      gl.colorMask(true, true, true, true);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      mainCleared = true;
    }
  }

  function beginFrame(view4) {
    resizeTargets(canvas.width, canvas.height);
    currentView = view4;
    mainCleared = false;
    inLayerPass = false;
    gl.useProgram(prog);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
  }

  function beginMaskPass() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, maskFbo);
    gl.viewport(0, 0, rtW, rtH);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
  }

  function drawMask(channel, mesh, texObj, alpha) {
    if (!mesh || mesh.count <= 0 || alpha <= 0.003) return;
    gl.colorMask(channel === 0, channel === 1, channel === 2, channel === 3);
    gl.uniform4f(locView, currentView[0], currentView[1], currentView[2], currentView[3]);
    gl.uniform4f(locSel1, 0, 0, 0, 0);
    gl.uniform4f(locSel2, 0, 0, 0, 0);
    gl.uniform4f(locTintAlpha, 1, 1, 1, alpha);
    gl.uniform4f(locParams, 2, 0, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texObj.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, dummyMaskTex);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
  }

  function endMaskPass() {
    gl.colorMask(true, true, true, true);
    gl.blendEquation(gl.FUNC_ADD);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function drawMesh(mesh, texObj, alpha, opts = {}) {
    if (!mesh || mesh.count <= 0 || alpha <= 0.003) return;
    const sel1 = opts.sel1 || NONE_MASK;
    const sel2 = opts.sel2 || NONE_MASK;
    const tint = opts.tint || ONE_TINT;
    const multiply = !!opts.multiply;
    const view4 = opts.view || currentView;
    const mode = multiply ? 1 : 0;

    if (inLayerPass) {
      setLayerAddBlend();
    } else {
      ensureMainTarget();
      if (multiply) setMultiplyBlend();
      else setNormalBlend();
    }

    const invFace = !inLayerPass && opts.excludeFace ? 1 : 0;
    gl.uniform4f(locView, view4[0], view4[1], view4[2], view4[3]);
    if (inLayerPass) {
      gl.uniform4f(locSel1, 0, 0, 0, 0);
      gl.uniform4f(locSel2, 0, 0, 0, 0);
    } else {
      gl.uniform4f(locSel1, sel1[0], sel1[1], sel1[2], sel1[3]);
      gl.uniform4f(locSel2, sel2[0], sel2[1], sel2[2], sel2[3]);
    }
    gl.uniform4f(locTintAlpha, tint[0], tint[1], tint[2], alpha);
    gl.uniform4f(locParams, mode, invFace, 0, 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texObj.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, inLayerPass ? dummyMaskTex : maskTex);

    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
  }

  function drawFaceOutline(inkRgb, alpha, strokePx, jawStartScrY, jawEndScrY, ndcBox = null) {
    if (alpha <= 0.004 || strokePx <= 0.1 || inLayerPass) return;
    ensureMainTarget();
    setNormalBlend();
    const stepX = strokePx / Math.max(2, rtW);
    const stepY = strokePx / Math.max(2, rtH);
    const rgb = inkRgb || [0.22, 0.18, 0.17];
    gl.uniform4f(locView, 0, 0, 1, 1);
    gl.uniform4f(locSel1, stepX, stepY, jawStartScrY, jawEndScrY);
    gl.uniform4f(locSel2, 0, 0, 0, 0);
    gl.uniform4f(locTintAlpha, rgb[0], rgb[1], rgb[2], alpha);
    gl.uniform4f(locParams, 3, 0, 0, 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, WHITE.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, maskTex);

    if (ndcBox) {
      const p = outlineQuad.pos;
      p[0] = ndcBox[0]; p[1] = ndcBox[1];
      p[2] = ndcBox[2]; p[3] = ndcBox[1];
      p[4] = ndcBox[0]; p[5] = ndcBox[3];
      p[6] = ndcBox[2]; p[7] = ndcBox[3];
      uploadPos(outlineQuad);
      gl.bindVertexArray(outlineQuad.vao);
      gl.drawElements(gl.TRIANGLES, outlineQuad.count, gl.UNSIGNED_SHORT, 0);
    } else {
      gl.bindVertexArray(layerQuad.vao);
      gl.drawElements(gl.TRIANGLES, layerQuad.count, gl.UNSIGNED_SHORT, 0);
    }
  }

  function makeLayer(drawFn, sel1, sel2, alpha = 1) {
    if (alpha <= 0.003) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, layerFbo);
    gl.viewport(0, 0, rtW, rtH);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    inLayerPass = true;
    drawFn();
    inLayerPass = false;

    ensureMainTarget();
    drawMesh(layerQuad, { tex: layerTex }, alpha, { sel1, sel2, view: [0, 0, 1, 1] });
  }

  function endFrame() {
    if (!mainCleared) ensureMainTarget();
    gl.bindVertexArray(null);
    gl.flush();
  }

  function dispose() {
    for (const t of trackedTextures) { try { gl.deleteTexture(t); } catch {} }
    trackedTextures.length = 0;
    for (const b of trackedBuffers) { try { gl.deleteBuffer(b); } catch {} }
    trackedBuffers.length = 0;
    for (const v of trackedVaos) { try { gl.deleteVertexArray(v); } catch {} }
    trackedVaos.length = 0;
    try { gl.deleteTexture(dummyMaskTex); } catch {}
    try { if (maskTex) gl.deleteTexture(maskTex); } catch {}
    try { if (maskFbo) gl.deleteFramebuffer(maskFbo); } catch {}
    try { if (layerTex) gl.deleteTexture(layerTex); } catch {}
    try { if (layerFbo) gl.deleteFramebuffer(layerFbo); } catch {}
    try { gl.deleteProgram(prog); } catch {}
  }

  return {
    backend: 'webgl2',
    WHITE,
    GLOSS_TEX,
    makeTexture,
    updateTexture,
    makeMesh,
    gridMesh,
    stripMesh,
    uploadPos,
    uploadAll,
    stagePos,
    beginFrame,
    beginMaskPass,
    drawMask,
    endMaskPass,
    drawMesh,
    drawFaceOutline,
    makeLayer,
    endFrame,
    resizeTargets,
    dispose,
  };
}
