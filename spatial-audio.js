/**
 * 3D Spatial Gymnasium Audio Engine (Web Audio API)
 * - Procedural Gymnasium Impulse Response (ConvolverNode)
 * - Surface-aware footsteps (Maple Court vs Wooden Bleachers) + sneaker squeaks
 * - 3D HRTF spatial ambient sources (HVAC ducts, scoreboard hum, window room tone)
 * - Interactive basketball bounce acoustic test
 */
export class GymSpatialAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.dryGain = null;
    this.wetGain = null;
    this.convolver = null;
    this.noiseBuffer = null;
    this.enabled = false;
    this.muted = false;
    this.volume = 0.85;
    this.stepToggle = 0;
    this.ambientNodes = [];
  }

  async init() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") {
        await this.ctx.resume();
      }
      this.enabled = true;
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.volume;
    this.masterGain.connect(this.ctx.destination);

    // Subtle bus compressor to keep echoes rich without clipping
    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 3.5;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.22;
    this.compressor.connect(this.masterGain);

    this.dryGain = this.ctx.createGain();
    this.dryGain.gain.value = 0.78;
    this.dryGain.connect(this.compressor);

    this.wetGain = this.ctx.createGain();
    this.wetGain.gain.value = 0.56;
    this.wetGain.connect(this.compressor);

    this.convolver = this.ctx.createConvolver();
    this.convolver.buffer = this._createGymImpulseResponse(2.35);
    this.convolver.connect(this.wetGain);

    this.noiseBuffer = this._createNoiseBuffer(2.0);
    this._startAmbientSources();
    this.enabled = true;
  }

  _createNoiseBuffer(seconds) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // Slight pink-ish tilt
      lastOut = (lastOut + 0.06 * white) / 1.06;
      data[i] = white * 0.65 + lastOut * 1.8;
    }
    return buf;
  }

  _createGymImpulseResponse(durationSec) {
    const sr = this.ctx.sampleRate;
    const length = Math.floor(sr * durationSec);
    const impulse = this.ctx.createBuffer(2, length, sr);

    // Distinct gymnasium early reflections (in seconds)
    const earlyTaps = [
      { t: 0.014, gL: 0.55, gR: 0.42 },
      { t: 0.029, gL: 0.36, gR: 0.48 },
      { t: 0.047, gL: 0.40, gR: 0.30 },
      { t: 0.068, gL: 0.25, gR: 0.34 },
      { t: 0.095, gL: 0.22, gR: 0.20 },
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (const tap of earlyTaps) {
        const idx = Math.floor(tap.t * sr);
        if (idx < length) {
          data[idx] += (ch === 0 ? tap.gL : tap.gR) * (0.9 + Math.random() * 0.2);
        }
      }
      // Diffuse gymnasium reverb tail with progressive high-frequency damping
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / sr;
        const env = Math.exp(-t * 2.55) * (1.0 - Math.exp(-t * 42.0));
        const white = Math.random() * 2 - 1;
        const damp = Math.max(0.12, 0.72 * Math.exp(-t * 0.9));
        lp = lp + damp * (white - lp);
        data[i] += lp * env * 0.48;
      }
    }
    return impulse;
  }

  _createSpatialPanner(x, y, z, refDist = 4.0, maxDist = 45.0, rolloff = 1.1) {
    const p = this.ctx.createPanner();
    p.panningModel = "HRTF";
    p.distanceModel = "inverse";
    p.refDistance = refDist;
    p.maxDistance = maxDist;
    p.rolloffFactor = rolloff;
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
    return p;
  }

  _startAmbientSources() {
    // 1. Two ceiling HVAC air ducts (3D spatialized overhead)
    for (const dx of [-5.6, 5.6]) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 165;
      bp.Q.value = 0.75;

      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 390;

      const gain = this.ctx.createGain();
      gain.gain.value = 0.045;

      const panner = this._createSpatialPanner(dx, 8.15, 0.0, 5.5, 36.0, 1.0);
      src.connect(bp);
      bp.connect(lp);
      lp.connect(gain);
      gain.connect(panner);
      panner.connect(this.dryGain);
      panner.connect(this.convolver);
      src.start(0, Math.random() * 1.5);
      this.ambientNodes.push(src);
    }

    // 2. Scoreboard subtle electrical hum on left wall (-18.4, 4.35, -2.1)
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = 120;
    const humFilter = this.ctx.createBiquadFilter();
    humFilter.type = "lowpass";
    humFilter.frequency.value = 260;
    const humGain = this.ctx.createGain();
    humGain.gain.value = 0.008;
    const sbPanner = this._createSpatialPanner(-18.3, 4.35, -2.1, 2.5, 22.0, 1.5);
    osc.connect(humFilter);
    humFilter.connect(humGain);
    humGain.connect(sbPanner);
    sbPanner.connect(this.dryGain);
    osc.start();
    this.ambientNodes.push(osc);

    // 3. Subtle indoor room tone near clerestory windows
    const airSrc = this.ctx.createBufferSource();
    airSrc.buffer = this.noiseBuffer;
    airSrc.loop = true;
    const airFilter = this.ctx.createBiquadFilter();
    airFilter.type = "bandpass";
    airFilter.frequency.value = 520;
    airFilter.Q.value = 0.4;
    const airGain = this.ctx.createGain();
    airGain.gain.value = 0.012;
    const airPanner = this._createSpatialPanner(12.0, 7.0, -6.0, 8.0, 45.0, 0.7);
    airSrc.connect(airFilter);
    airFilter.connect(airGain);
    airGain.connect(airPanner);
    airPanner.connect(this.dryGain);
    airSrc.start(0, 0.5);
    this.ambientNodes.push(airSrc);
  }

  updateListener(pos, forward, up) {
    if (!this.ctx || !this.enabled) return;
    const l = this.ctx.listener;
    const now = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setTargetAtTime(pos.x, now, 0.015);
      l.positionY.setTargetAtTime(pos.y, now, 0.015);
      l.positionZ.setTargetAtTime(pos.z, now, 0.015);
      l.forwardX.setTargetAtTime(forward.x, now, 0.015);
      l.forwardY.setTargetAtTime(forward.y, now, 0.015);
      l.forwardZ.setTargetAtTime(forward.z, now, 0.015);
      l.upX.setTargetAtTime(up.x, now, 0.015);
      l.upY.setTargetAtTime(up.y, now, 0.015);
      l.upZ.setTargetAtTime(up.z, now, 0.015);
    } else if (l.setPosition) {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
  }

  /**
   * Play a surface-aware footstep at (x, floorY, z)
   * @param {number} x
   * @param {number} floorY
   * @param {number} z
   * @param {object} opts { running: boolean, squeakChance: number, heavy: boolean }
   */
  playFootstep(x, floorY, z, opts = {}) {
    if (!this.ctx || !this.enabled || this.muted) return;
    const now = this.ctx.currentTime;
    const isBleacher = floorY > 0.14;
    const running = Boolean(opts.running);
    const heavy = Boolean(opts.heavy);

    // Alternate left/right foot offset relative to world X lightly
    this.stepToggle = 1 - this.stepToggle;
    const footOffset = (this.stepToggle === 0 ? -0.16 : 0.16);
    const panner = this._createSpatialPanner(x + footOffset, floorY + 0.05, z, 1.5, 30.0, 1.0);
    panner.connect(this.dryGain);
    panner.connect(this.convolver);

    const amp = heavy ? 0.55 : (running ? 0.36 : 0.24);
    const pitchJitter = 0.92 + Math.random() * 0.16;

    // 1. Hollow wooden floorboard thump
    const thump = this.ctx.createOscillator();
    thump.type = "sine";
    const baseFreq = isBleacher ? 148 * pitchJitter : 96 * pitchJitter;
    thump.frequency.setValueAtTime(baseFreq * 1.45, now);
    thump.frequency.exponentialRampToValueAtTime(baseFreq * 0.52, now + 0.075);

    const thumpGain = this.ctx.createGain();
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(amp, now + 0.005);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + (isBleacher ? 0.085 : 0.11));

    thump.connect(thumpGain);
    thumpGain.connect(panner);
    thump.start(now);
    thump.stop(now + 0.13);

    // 2. Sole contact click / scuff transient
    const scuff = this.ctx.createBufferSource();
    scuff.buffer = this.noiseBuffer;
    const scuffFilter = this.ctx.createBiquadFilter();
    scuffFilter.type = "bandpass";
    scuffFilter.frequency.value = (isBleacher ? 1550 : 1050) * pitchJitter;
    scuffFilter.Q.value = 1.6;

    const scuffGain = this.ctx.createGain();
    scuffGain.gain.setValueAtTime(0.001, now);
    scuffGain.gain.linearRampToValueAtTime(amp * 0.42, now + 0.003);
    scuffGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    scuff.connect(scuffFilter);
    scuffFilter.connect(scuffGain);
    scuffGain.connect(panner);
    scuff.start(now, Math.random() * 0.8, 0.06);

    // 3. Occasional rubber sneaker squeak on maple court
    const squeakProb = isBleacher ? 0.0 : (opts.squeakChance ?? (running ? 0.34 : 0.14));
    if (Math.random() < squeakProb) {
      this._playSneakerSqueak(panner, now + 0.008, running ? 0.095 : 0.055);
    }
  }

  _playSneakerSqueak(panner, startTime, peakGain) {
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    const f0 = 2150 + Math.random() * 750;
    const f1 = f0 * (0.82 + Math.random() * 0.38);
    const dur = 0.045 + Math.random() * 0.045;

    osc.frequency.setValueAtTime(f0, startTime);
    osc.frequency.exponentialRampToValueAtTime(f1, startTime + dur);

    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = (f0 + f1) * 0.5;
    bp.Q.value = 7.5;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.007);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc.connect(bp);
    bp.connect(gain);
    gain.connect(panner);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.01);
  }

  /**
   * Play a 3D basketball bounce at world position (x, y, z)
   */
  playBallBounce(x, y, z, strength = 1.0) {
    if (!this.ctx || !this.enabled || this.muted) return;
    const now = this.ctx.currentTime;
    const panner = this._createSpatialPanner(x, y + 0.12, z, 2.2, 40.0, 1.0);
    panner.connect(this.dryGain);
    panner.connect(this.convolver);

    // Basketball hollow rubber-bladder thump (~110Hz -> 62Hz) + slap transient
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.085);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.42 * strength, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(g);
    g.connect(panner);
    osc.start(now);
    osc.stop(now + 0.18);

    const slap = this.ctx.createBufferSource();
    slap.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 680;
    bp.Q.value = 1.4;
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.24 * strength, now + 0.002);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
    slap.connect(bp);
    bp.connect(sg);
    sg.connect(panner);
    slap.start(now, Math.random() * 0.5, 0.05);
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.masterGain && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setMuted(mute) {
    this.muted = Boolean(mute);
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }
}
