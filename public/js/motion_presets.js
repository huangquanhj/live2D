/**
 * One-click looping motion templates (including viral "抖肩舞 / Shoulder Shimmy"),
 * expression overlays, optional Web Audio rhythm loop, and optional mic lip-sync.
 */

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

// Smooth punchy wave for snappy dance pops (0..1)
function snapWave(rad) {
  const s = Math.sin(rad);
  return Math.sign(s) * Math.pow(Math.abs(s), 0.68);
}

// Smooth pulse centered around phase u in [0, 1)
function beatPulse(u, sharpness = 3.2) {
  const x = Math.max(0, Math.sin(u * Math.PI));
  return Math.pow(x, sharpness);
}

export const MOTION_PRESETS = [
  {
    id: 'shoulder_shimmy',
    name: '抖肩舞',
    badge: '热门',
    subtitle: '左右肩交替律动',
    bpm: 124,
    pointerWeight: 0.25,
    physicsStyle: 'jelly',
    evaluate(t, ctx) {
      // 124 BPM -> beat frequency ~2.067 Hz
      const bpm = 124 * ctx.speed;
      const beats = (t * bpm) / 60;
      const beatFrac = beats % 1;
      const barPhase = (beats / 4) * TAU; // 4-beat phrase
      const twoBeatPhase = (beats / 2) * TAU; // left-right alternation per beat

      // Snappy alternating left/right shoulder lift:
      // Left pops UP on odd beats while right dips, then flips on even beats
      const alt = snapWave(beats * Math.PI);
      const doublePop = Math.sin(beats * TAU) * 0.22;
      const shL = clamp(alt * 1.18 + doublePop, -1.35, 1.35);
      const shR = clamp(-alt * 1.18 + doublePop, -1.35, 1.35);

      // Rhythmic vertical bounce on every beat
      const bounce = -0.35 + 1.15 * beatPulse(beatFrac, 2.2);

      // Torso shifts slightly into the rhythm + subtle counter-roll
      const bodyX = Math.sin(twoBeatPhase) * 6.8;
      const grooveRoll = -alt * 2.8;

      // Playful head groove: tilts opposite to shoulder lift, bobs with beat, turns across bars
      const yaw = Math.sin(barPhase) * 10.5 + alt * 2.2;
      const pitch = -3.2 + beatPulse(beatFrac, 2.0) * 6.2;
      const roll = -alt * 7.8 + Math.sin(barPhase) * 3.5;

      // Cheeky wink on beat 6..7 of every 8-beat cycle
      const eightBeat = beats % 8;
      const winkAmt = eightBeat > 6.1 && eightBeat < 7.0
        ? Math.sin(((eightBeat - 6.1) / 0.9) * Math.PI)
        : 0;

      // Subtle playful groove mouth / humming pulse
      const hum = beatPulse((beats * 0.5) % 1, 3.0) * 0.28;

      return {
        params: {
          ParamAngleX: yaw,
          ParamAngleY: pitch,
          ParamAngleZ: roll,
          ParamBodyAngleX: bodyX,
          ParamEyeLOpen: clamp(1.0 - winkAmt * 0.95, 0.05, 1),
          ParamEyeROpen: 1.0,
          ParamEyeLSmile: 0.48 + winkAmt * 0.45,
          ParamEyeRSmile: 0.48,
          ParamEyeBallX: -Math.sin(barPhase) * 0.32,
          ParamEyeBallY: 0.08 + beatPulse(beatFrac, 2.5) * 0.12,
          ParamBrowLY: 0.28 + beatPulse(beatFrac, 2.0) * 0.22,
          ParamBrowRY: 0.28 + beatPulse(beatFrac, 2.0) * 0.22,
          ParamCheek: 0.35,
          ParamMouthForm: 0.65,
          ParamMouthOpenY: hum,
          ParamA: hum * 0.8,
        },
        shoulderDrive: {
          left: shL,
          right: shR,
          bounce: bounce * 0.72,
          roll: grooveRoll,
        },
        limbDrive: {
          active: true,
          isJelly: true,
          bodyX: bodyX * 1.1,
          bodyZ: roll * 0.4,
          headTilt: roll * 0.5,
          jellySqVel: Math.cos(beats * TAU) * 0.24,
          jellyBend: alt * 0.18,
          handLX: alt * 0.65,
          handLY: Math.max(0, alt) * 0.55,
          handRX: alt * 0.65,
          handRY: Math.max(0, -alt) * 0.55,
          outYaw: yaw,
        },
        beatTrigger: beatFrac < 0.08,
        beatStrength: 0.55,
      };
    },
  },
  {
    id: 'groove_sway',
    name: '节拍摇摆',
    badge: '律动',
    subtitle: '轻松摇摆飘发',
    bpm: 102,
    pointerWeight: 0.35,
    physicsStyle: 'jelly',
    evaluate(t, ctx) {
      const beats = (t * 102 * ctx.speed) / 60;
      const sway = Math.sin(beats * Math.PI);
      const bob = Math.sin(beats * TAU);
      const yaw = sway * 11.5;
      const roll = sway * 9.5;
      const pitch = bob * 3.8;
      const bodyX = sway * 9.5;

      return {
        params: {
          ParamAngleX: yaw,
          ParamAngleY: pitch,
          ParamAngleZ: roll,
          ParamBodyAngleX: bodyX,
          ParamEyeLOpen: 1,
          ParamEyeROpen: 1,
          ParamEyeLSmile: 0.35,
          ParamEyeRSmile: 0.35,
          ParamEyeBallX: -sway * 0.25,
          ParamEyeBallY: 0.05,
          ParamBrowLY: 0.16,
          ParamBrowRY: 0.16,
          ParamCheek: 0.2,
          ParamMouthForm: 0.55,
          ParamMouthOpenY: Math.max(0, bob) * 0.14,
        },
        shoulderDrive: {
          left: sway * 0.45,
          right: -sway * 0.45,
          bounce: bob * 0.42,
          roll: sway * 2.2,
        },
        limbDrive: {
          active: true,
          isJelly: true,
          bodyX: bodyX * 1.15,
          bodyZ: roll * 0.45,
          headTilt: roll * 0.55,
          jellyBend: sway * 0.24,
          jellySqVel: bob * 0.16,
          handLX: sway * 0.5,
          handLY: Math.abs(sway) * 0.25,
          handRX: sway * 0.5,
          handRY: Math.abs(sway) * 0.25,
          outYaw: yaw,
        },
      };
    },
  },
  {
    id: 'happy_bounce',
    name: '开心蹦跳',
    badge: '元气',
    subtitle: '活力弹跳眯眼笑',
    bpm: 132,
    pointerWeight: 0.3,
    physicsStyle: 'jelly',
    evaluate(t, ctx) {
      const beats = (t * 132 * ctx.speed) / 60;
      const hopPhase = beats % 1;
      const hop = Math.sin(hopPhase * Math.PI);
      const side = Math.sin((beats * Math.PI) / 2);

      return {
        params: {
          ParamAngleX: side * 7.5,
          ParamAngleY: -2.0 + hop * 7.5,
          ParamAngleZ: side * 6.5,
          ParamBodyAngleX: side * 5.2,
          ParamEyeLOpen: 0.86,
          ParamEyeROpen: 0.86,
          ParamEyeLSmile: 0.82,
          ParamEyeRSmile: 0.82,
          ParamEyeBallX: side * 0.18,
          ParamEyeBallY: 0.15,
          ParamBrowLY: 0.42 + hop * 0.18,
          ParamBrowRY: 0.42 + hop * 0.18,
          ParamCheek: 0.55,
          ParamMouthForm: 0.9,
          ParamMouthOpenY: 0.32 + hop * 0.32,
          ParamA: 0.55,
        },
        shoulderDrive: {
          left: hop * 0.65,
          right: hop * 0.65,
          bounce: -0.25 + hop * 1.25,
          roll: side * 2.0,
        },
        limbDrive: {
          active: true,
          isJelly: true,
          bodyX: side * 6.0,
          bodyZ: side * 3.2,
          headTilt: side * 4.0,
          jellySqVel: Math.cos(hopPhase * Math.PI) * 0.32,
          jellyBend: side * 0.16,
          handLX: -0.35 * hop,
          handLY: 0.65 * hop,
          handRX: 0.35 * hop,
          handRY: 0.65 * hop,
        },
        beatTrigger: hopPhase < 0.08,
        beatStrength: 0.75,
      };
    },
  },
  {
    id: 'cute_tilt',
    name: '歪头卖萌',
    badge: '可爱',
    subtitle: '俏皮歪头眼神杀',
    bpm: 64,
    pointerWeight: 0.45,
    physicsStyle: 'normal',
    evaluate(t, ctx) {
      const cycle = (t * 0.28 * ctx.speed) % 1;
      // Smoothly hold right tilt, center, left tilt, center
      const wave = Math.sin(cycle * TAU);
      const shaped = Math.sign(wave) * Math.pow(Math.abs(wave), 0.72);
      const breath = Math.sin(t * 1.6 * ctx.speed);

      return {
        params: {
          ParamAngleX: shaped * 8.0,
          ParamAngleY: 2.5 + Math.abs(shaped) * 2.8 + breath * 1.2,
          ParamAngleZ: shaped * 14.5,
          ParamBodyAngleX: shaped * 4.2,
          ParamEyeLOpen: 1,
          ParamEyeROpen: 1,
          ParamEyeLSmile: 0.38 + Math.abs(shaped) * 0.22,
          ParamEyeRSmile: 0.38 + Math.abs(shaped) * 0.22,
          ParamEyeBallX: -shaped * 0.38,
          ParamEyeBallY: 0.16,
          ParamBrowLY: 0.24 + Math.abs(shaped) * 0.15,
          ParamBrowRY: 0.24 + Math.abs(shaped) * 0.15,
          ParamCheek: 0.45,
          ParamMouthForm: 0.68,
          ParamMouthOpenY: 0.08 + Math.abs(shaped) * 0.08,
        },
        shoulderDrive: {
          left: shaped > 0 ? shaped * 0.48 : 0,
          right: shaped < 0 ? -shaped * 0.48 : 0,
          bounce: breath * 0.15,
          roll: shaped * 1.6,
        },
        limbDrive: null,
      };
    },
  },
  {
    id: 'shy_nod',
    name: '害羞点头',
    badge: '萌系',
    subtitle: '微低头脸红轻点',
    bpm: 78,
    pointerWeight: 0.4,
    physicsStyle: 'normal',
    evaluate(t, ctx) {
      const p = t * 1.35 * ctx.speed;
      const nod = Math.sin(p * 2.0);
      const sway = Math.sin(p * 0.7);

      return {
        params: {
          ParamAngleX: sway * 6.5,
          ParamAngleY: -5.8 + nod * 4.2,
          ParamAngleZ: sway * 6.0,
          ParamBodyAngleX: sway * 3.0,
          ParamEyeLOpen: 0.94,
          ParamEyeROpen: 0.94,
          ParamEyeLSmile: 0.3,
          ParamEyeRSmile: 0.3,
          ParamEyeBallX: -sway * 0.3,
          ParamEyeBallY: 0.38 - nod * 0.12,
          ParamBrowLY: -0.05,
          ParamBrowRY: -0.05,
          ParamBrowLAngle: 0.35,
          ParamBrowRAngle: 0.35,
          ParamCheek: 0.85,
          ParamMouthForm: 0.4,
          ParamMouthOpenY: 0.06,
        },
        shoulderDrive: {
          left: 0.22 + Math.max(0, -nod) * 0.16,
          right: 0.22 + Math.max(0, -nod) * 0.16,
          bounce: -0.1 + nod * 0.18,
          roll: sway * 1.1,
        },
        limbDrive: null,
      };
    },
  },
  {
    id: 'talking',
    name: '元气聊天',
    badge: '口型',
    subtitle: '语音元音与麦同步',
    bpm: 110,
    pointerWeight: 0.6,
    physicsStyle: 'normal',
    evaluate(t, ctx) {
      const sp = t * ctx.speed;
      // Phrase gate: talk 2.6s, brief pause 0.65s
      const phraseU = (sp % 3.25) / 3.25;
      const talkingGate = phraseU < 0.8 ? 1 : 0;

      // Multi-frequency syllable envelope + vowel blend
      const syl = Math.max(
        0,
        Math.sin(sp * 11.5) * 0.55 + Math.sin(sp * 17.3 + 1.1) * 0.35 + Math.sin(sp * 6.2) * 0.25,
      );
      const synthOpen = clamp(syl * 0.95 * talkingGate, 0, 0.92);
      const mouthOpen = ctx.micActive ? ctx.micLevel : synthOpen;

      const vIdx = Math.floor(sp * 5.2) % 5;
      const vA = vIdx === 0 ? 1 : 0.15;
      const vI = vIdx === 1 ? 0.9 : 0;
      const vU = vIdx === 2 ? 0.85 : 0;
      const vE = vIdx === 3 ? 0.9 : 0;
      const vO = vIdx === 4 ? 0.9 : 0;

      const headNod = Math.sin(sp * 3.1) * (talkingGate ? 3.5 : 1.0);
      const headYaw = Math.sin(sp * 1.15) * 7.2;
      const headRoll = Math.sin(sp * 1.65) * 4.8;

      return {
        params: {
          ParamAngleX: headYaw,
          ParamAngleY: headNod,
          ParamAngleZ: headRoll,
          ParamBodyAngleX: Math.sin(sp * 1.15) * 3.6,
          ParamEyeLOpen: 1,
          ParamEyeROpen: 1,
          ParamEyeLSmile: 0.22 + mouthOpen * 0.18,
          ParamEyeRSmile: 0.22 + mouthOpen * 0.18,
          ParamEyeBallX: Math.sin(sp * 0.9) * 0.25,
          ParamEyeBallY: 0.06,
          ParamBrowLY: 0.15 + mouthOpen * 0.26,
          ParamBrowRY: 0.15 + mouthOpen * 0.26,
          ParamCheek: 0.2,
          ParamMouthForm: 0.35,
          ParamMouthOpenY: mouthOpen,
          ParamA: vA * mouthOpen,
          ParamI: vI * mouthOpen,
          ParamU: vU * mouthOpen,
          ParamE: vE * mouthOpen,
          ParamO: vO * mouthOpen,
        },
        shoulderDrive: {
          left: mouthOpen * 0.18,
          right: mouthOpen * 0.18,
          bounce: mouthOpen * 0.12,
          roll: headRoll * 0.2,
        },
        limbDrive: null,
      };
    },
  },
  {
    id: 'idle',
    name: '自然待机',
    badge: '默认',
    subtitle: '呼吸眨眼随鼠标',
    bpm: 0,
    pointerWeight: 1.0,
    physicsStyle: 'normal',
    evaluate(t, ctx) {
      const sp = t * ctx.speed;
      return {
        params: {
          ParamAngleX: Math.sin(sp * 0.55) * 2.2,
          ParamAngleY: Math.sin(sp * 0.85) * 1.4,
          ParamAngleZ: Math.sin(sp * 0.42) * 1.8,
          ParamBodyAngleX: Math.sin(sp * 0.55) * 1.2,
          ParamEyeLOpen: 1,
          ParamEyeROpen: 1,
          ParamEyeLSmile: 0,
          ParamEyeRSmile: 0,
          ParamEyeBallX: 0,
          ParamEyeBallY: 0,
          ParamBrowLY: 0,
          ParamBrowRY: 0,
          ParamCheek: 0,
          ParamMouthForm: 0.12,
          ParamMouthOpenY: 0,
        },
        shoulderDrive: null,
        limbDrive: null,
      };
    },
  },
];

export const EXPRESSION_PRESETS = [
  { id: 'neutral', name: '默认', overrides: {} },
  {
    id: 'happy',
    name: '开心',
    overrides: { ParamEyeLSmile: 0.85, ParamEyeRSmile: 0.85, ParamMouthForm: 0.9, ParamCheek: 0.45, ParamBrowLY: 0.3, ParamBrowRY: 0.3 },
  },
  {
    id: 'blush',
    name: '脸红',
    overrides: { ParamCheek: 0.95, ParamMouthForm: 0.35, ParamEyeLSmile: 0.25, ParamEyeRSmile: 0.25, ParamBrowLAngle: 0.28, ParamBrowRAngle: 0.28 },
  },
  {
    id: 'wink',
    name: 'Wink',
    overrides: { ParamEyeLOpen: 0.04, ParamEyeLSmile: 0.95, ParamEyeRSmile: 0.45, ParamMouthForm: 0.8, ParamCheek: 0.35 },
  },
  {
    id: 'surprised',
    name: '惊讶',
    overrides: { ParamBrowLY: 0.85, ParamBrowRY: 0.85, ParamMouthOpenY: 0.65, ParamO: 0.85, ParamMouthForm: -0.1 },
  },
  {
    id: 'sleepy',
    name: '慵懒',
    overrides: { ParamEyeLOpen: 0.48, ParamEyeROpen: 0.48, ParamBrowLY: -0.25, ParamBrowRY: -0.25, ParamMouthForm: 0.05 },
  },
];

/**
 * Lightweight zero-asset Web Audio beat synthesizer for dance templates (e.g. 抖肩舞).
 */
export class RhythmBeatSynth {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.timer = null;
    this.step = 0;
    this.bpm = 124;
  }

  setEnabled(on, bpm = 124) {
    this.enabled = Boolean(on);
    this.bpm = bpm || 124;
    this._stopTimer();
    if (!this.enabled || this.bpm <= 0) return;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});

    this.step = 0;
    const stepMs = (60 / this.bpm / 2) * 1000; // eighth notes
    this._tick();
    this.timer = setInterval(() => this._tick(), stepMs);
  }

  updateBpm(bpm) {
    if (this.enabled && bpm !== this.bpm) {
      this.setEnabled(true, bpm);
    } else {
      this.bpm = bpm;
    }
  }

  _stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  _tick() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const s = this.step % 8;
    this.step++;

    // Kick on 0, 4 (and syncopated 6)
    if (s === 0 || s === 4 || s === 6) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.11);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    }

    // Crisp hi-hat tick on off-beats
    if (s % 2 === 1) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1250, now);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    }

    // Snappy rim-pop on 2 and 6
    if (s === 2 || s === 6) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.05);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.07);
    }
  }

  dispose() {
    this._stopTimer();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

/**
 * Motion & Blink Controller that smoothly blends between presets, mouse tracking,
 * spontaneous blinks, expression overrides, and optional microphone lip-sync.
 */
export class MotionController {
  constructor() {
    this.presetId = 'shoulder_shimmy';
    this.expressionId = 'neutral';
    this.speed = 1.0;
    this.intensity = 1.0;
    this.mouseFollow = true;
    this.time = 0;

    // Smoothly interpolated mouse pointer (-1..1)
    this.pointerTarget = { x: 0, y: 0, active: false };
    this.pointerCur = { x: 0, y: 0 };

    // Natural spontaneous blink timer
    this._blinkTimer = 2.1;
    this._blinkPhase = -1;
    this._doubleBlink = false;

    // Beat bounce debounce
    this._beatArmed = true;

    // Smoothed parameter state for seamless transitions when switching motions
    this._smoothParams = {};
    this._smoothShoulder = { left: 0, right: 0, bounce: 0, roll: 0 };

    // Optional mic lip-sync
    this.micActive = false;
    this.micLevel = 0;
    this._micStream = null;
    this._micAnalyser = null;
    this._micData = null;
  }

  getPreset() {
    return MOTION_PRESETS.find((p) => p.id === this.presetId) || MOTION_PRESETS[0];
  }

  getExpression() {
    return EXPRESSION_PRESETS.find((e) => e.id === this.expressionId) || EXPRESSION_PRESETS[0];
  }

  setPreset(id) {
    if (MOTION_PRESETS.some((p) => p.id === id)) {
      this.presetId = id;
    }
  }

  setExpression(id) {
    if (EXPRESSION_PRESETS.some((e) => e.id === id)) {
      this.expressionId = id;
    }
  }

  setPointer(nx, ny, active = true) {
    this.pointerTarget.x = clamp(nx, -1, 1);
    this.pointerTarget.y = clamp(ny, -1, 1);
    this.pointerTarget.active = active;
  }

  async toggleMic(enable) {
    if (!enable) {
      this.micActive = false;
      this.micLevel = 0;
      if (this._micStream) {
        this._micStream.getTracks().forEach((t) => t.stop());
        this._micStream = null;
      }
      this._micAnalyser = null;
      return false;
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const actx = new AudioCtx();
    const src = actx.createMediaStreamSource(stream);
    const analyser = actx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    this._micStream = stream;
    this._micAnalyser = analyser;
    this._micData = new Uint8Array(analyser.frequencyBinCount);
    this.micActive = true;
    return true;
  }

  _updateMicLevel(dt) {
    if (!this.micActive || !this._micAnalyser) {
      this.micLevel = 0;
      return;
    }
    this._micAnalyser.getByteTimeDomainData(this._micData);
    let sum = 0;
    for (let i = 0; i < this._micData.length; i++) {
      const v = (this._micData[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / this._micData.length);
    const target = clamp((rms - 0.015) * 7.5, 0, 1);
    const a = 1 - Math.exp(-dt * 22);
    this.micLevel = lerp(this.micLevel, target, a);
  }

  _stepBlink(dt) {
    if (this._blinkPhase >= 0) {
      this._blinkPhase += dt / 0.18;
      if (this._blinkPhase >= 1) {
        if (this._doubleBlink) {
          this._doubleBlink = false;
          this._blinkPhase = 0;
        } else {
          this._blinkPhase = -1;
          this._blinkTimer = 1.9 + Math.random() * 3.4;
        }
        return 1;
      }
      // Fast close, slightly softer reopen
      const u = this._blinkPhase;
      const closed = u < 0.4 ? u / 0.4 : (1 - u) / 0.6;
      return clamp(1 - Math.pow(closed, 0.85), 0.04, 1);
    }

    this._blinkTimer -= dt;
    if (this._blinkTimer <= 0) {
      this._blinkPhase = 0;
      this._doubleBlink = Math.random() < 0.2;
    }
    return 1;
  }

  step(dt, player) {
    if (!player) return;
    const h = Math.min(Math.max(dt || 1 / 60, 0), 0.05);
    this.time += h;
    this._updateMicLevel(h);

    const preset = this.getPreset();
    const expr = this.getExpression();

    // Smooth pointer tracking
    const pAlpha = 1 - Math.exp(-h * 8.5);
    const tx = this.mouseFollow && this.pointerTarget.active ? this.pointerTarget.x : 0;
    const ty = this.mouseFollow && this.pointerTarget.active ? this.pointerTarget.y : 0;
    this.pointerCur.x = lerp(this.pointerCur.x, tx, pAlpha);
    this.pointerCur.y = lerp(this.pointerCur.y, ty, pAlpha);

    const evalOut = preset.evaluate(this.time, {
      speed: this.speed,
      intensity: this.intensity,
      micActive: this.micActive,
      micLevel: this.micLevel,
    });

    const blinkMul = this._stepBlink(h);
    const scale = this.intensity;
    const pw = this.mouseFollow ? preset.pointerWeight : 0;

    // Combine template params + mouse follow + expression overrides
    const targetParams = {
      ParamAngleX: (evalOut.params.ParamAngleX || 0) * scale + this.pointerCur.x * 16.5 * pw,
      ParamAngleY: (evalOut.params.ParamAngleY || 0) * scale + this.pointerCur.y * 12.0 * pw,
      ParamAngleZ: (evalOut.params.ParamAngleZ || 0) * scale + this.pointerCur.x * 5.0 * pw,
      ParamBodyAngleX: (evalOut.params.ParamBodyAngleX || 0) * scale + this.pointerCur.x * 6.5 * pw,
      ParamEyeLOpen: (evalOut.params.ParamEyeLOpen ?? 1) * blinkMul,
      ParamEyeROpen: (evalOut.params.ParamEyeROpen ?? 1) * blinkMul,
      ParamEyeLSmile: evalOut.params.ParamEyeLSmile || 0,
      ParamEyeRSmile: evalOut.params.ParamEyeRSmile || 0,
      ParamEyeBallX: clamp((evalOut.params.ParamEyeBallX || 0) + this.pointerCur.x * 0.72 * pw, -1, 1),
      ParamEyeBallY: clamp((evalOut.params.ParamEyeBallY || 0) + this.pointerCur.y * 0.58 * pw, -1, 1),
      ParamBrowLY: evalOut.params.ParamBrowLY || 0,
      ParamBrowRY: evalOut.params.ParamBrowRY || 0,
      ParamBrowLAngle: evalOut.params.ParamBrowLAngle || 0,
      ParamBrowRAngle: evalOut.params.ParamBrowRAngle || 0,
      ParamCheek: evalOut.params.ParamCheek || 0,
      ParamMouthForm: evalOut.params.ParamMouthForm ?? 0.1,
      ParamMouthOpenY: this.micActive ? Math.max(evalOut.params.ParamMouthOpenY || 0, this.micLevel) : (evalOut.params.ParamMouthOpenY || 0),
      ParamA: evalOut.params.ParamA || (this.micActive ? this.micLevel : 0),
      ParamI: evalOut.params.ParamI || 0,
      ParamU: evalOut.params.ParamU || 0,
      ParamE: evalOut.params.ParamE || 0,
      ParamO: evalOut.params.ParamO || 0,
    };

    for (const [k, v] of Object.entries(expr.overrides || {})) {
      if (k === 'ParamEyeLOpen' || k === 'ParamEyeROpen') {
        targetParams[k] = Math.min(targetParams[k], v * blinkMul);
      } else {
        targetParams[k] = v;
      }
    }

    // Smoothly interpolate parameters so preset switches never snap harshly
    const blend = 1 - Math.exp(-h * 14);
    for (const [k, v] of Object.entries(targetParams)) {
      const prev = typeof this._smoothParams[k] === 'number' ? this._smoothParams[k] : v;
      const next = lerp(prev, v, blend);
      this._smoothParams[k] = next;
      player.setParameter(k, next);
    }

    // Smooth shoulder drive
    const sd = evalOut.shoulderDrive || { left: 0, right: 0, bounce: 0, roll: 0 };
    const sBlend = 1 - Math.exp(-h * 18);
    this._smoothShoulder.left = lerp(this._smoothShoulder.left, (sd.left || 0) * scale, sBlend);
    this._smoothShoulder.right = lerp(this._smoothShoulder.right, (sd.right || 0) * scale, sBlend);
    this._smoothShoulder.bounce = lerp(this._smoothShoulder.bounce, (sd.bounce || 0) * scale, sBlend);
    this._smoothShoulder.roll = lerp(this._smoothShoulder.roll, (sd.roll || 0) * scale, sBlend);
    player.setShoulderDrive(this._smoothShoulder);

    // Limb drive + physics style
    player.setPhysicsStyle(preset.physicsStyle || 'normal');
    player.setLimbDrive(evalOut.limbDrive || null);
    player.setActingEnabled(preset.id === 'idle');

    // Periodic beat bounce trigger for spring hair/cloth physics
    if (evalOut.beatTrigger) {
      if (this._beatArmed) {
        this._beatArmed = false;
        player.triggerBounce((evalOut.beatStrength || 0.5) * scale);
      }
    } else {
      this._beatArmed = true;
    }

    player.update(h);
    player.draw();
  }
}
