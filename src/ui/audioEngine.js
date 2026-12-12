export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.compressor = null;
    this.masterGain = null;
    this.sfxGain = null;
    this.turbineOsc = null;
    this.turbineFilter = null;
    this.turbineGain = null;
    this.abOsc = null;
    this.abGain = null;
    this.noiseSource = null;
    this.noiseFilter = null;
    this.noiseGain = null;
    this._sfxNoiseBuffer = null;
    this.muted = false;
    this.started = false;

    this._lastGunAt = 0;
    this._lastHitAt = 0;
    this._lastLockAt = 0;
    this._wasLocked = false;
    this._lastWarningAt = 0;
    this._lastBoomAt = 0;
    this._lastFlareAt = 0;

    this._onFirstGesture = () => this._ensureStarted();
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this._onFirstGesture, { passive: true });
      window.addEventListener('keydown', this._onFirstGesture, { passive: true });
    }
  }

  _ensureStarted() {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended' && !this.muted) {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;
      compressor.connect(ctx.destination);
      this.compressor = compressor;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.14;
      master.connect(compressor);
      this.masterGain = master;

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = this.muted ? 0 : 0.46;
      sfxGain.connect(compressor);
      this.sfxGain = sfxGain;

      // Subtle turbine core hum
      const turbineOsc = ctx.createOscillator();
      turbineOsc.type = 'sawtooth';
      turbineOsc.frequency.value = 68;

      const turbineFilter = ctx.createBiquadFilter();
      turbineFilter.type = 'lowpass';
      turbineFilter.frequency.value = 260;

      const turbineGain = ctx.createGain();
      turbineGain.gain.value = 0.18;

      turbineOsc.connect(turbineFilter);
      turbineFilter.connect(turbineGain);
      turbineGain.connect(master);
      turbineOsc.start();

      // Sub-harmonic afterburner rumble
      const abOsc = ctx.createOscillator();
      abOsc.type = 'triangle';
      abOsc.frequency.value = 46;

      const abGain = ctx.createGain();
      abGain.gain.value = 0.0;
      abOsc.connect(abGain);
      abGain.connect(master);
      abOsc.start();

      // Airframe rush & jet exhaust noise (also reused for combat SFX)
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const channel = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        channel[i] = Math.random() * 2 - 1;
      }
      this._sfxNoiseBuffer = noiseBuffer;

      const noiseSource = ctx.createBufferSource();
      noiseSource.buffer = noiseBuffer;
      noiseSource.loop = true;

      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.value = 480;
      noiseFilter.Q.value = 0.7;

      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0.08;

      noiseSource.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(master);
      noiseSource.start();

      this.turbineOsc = turbineOsc;
      this.turbineFilter = turbineFilter;
      this.turbineGain = turbineGain;
      this.abOsc = abOsc;
      this.abGain = abGain;
      this.noiseSource = noiseSource;
      this.noiseFilter = noiseFilter;
      this.noiseGain = noiseGain;
      this.started = true;
    } catch {
      // AudioContext unavailable in restricted headless environments
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.ctx) {
      const now = this.ctx.currentTime;
      if (this.masterGain) {
        this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.14, now, 0.06);
      }
      if (this.sfxGain) {
        this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : 0.46, now, 0.06);
      }
    }
  }

  isMuted() {
    return this.muted;
  }

  toggleMute() {
    this._ensureStarted();
    this.setMuted(!this.muted);
    return this.muted;
  }

  update(flightState, isOrbitPreview = false) {
    if (!this.started || !this.ctx || !flightState) return;
    const now = this.ctx.currentTime;

    if (this.muted) {
      this.masterGain.gain.setTargetAtTime(0, now, 0.08);
      if (this.sfxGain) this.sfxGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const baseMaster = isOrbitPreview ? 0.04 : 0.14;
    this.masterGain.gain.setTargetAtTime(baseMaster, now, 0.12);
    if (this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(isOrbitPreview ? 0.2 : 0.46, now, 0.12);
    }

    const thr = Math.max(0, Math.min(1, flightState.throttle ?? 0.5));
    const speedNorm = Math.max(0, Math.min(1.5, (flightState.speed ?? 120) / 300));
    const ab = flightState.afterburner ? 1 : 0;

    this.turbineOsc.frequency.setTargetAtTime(56 + thr * 68 + ab * 24, now, 0.08);
    this.turbineFilter.frequency.setTargetAtTime(220 + thr * 420 + ab * 340, now, 0.08);
    this.turbineGain.gain.setTargetAtTime(0.14 + thr * 0.22, now, 0.08);

    this.abOsc.frequency.setTargetAtTime(42 + ab * 16, now, 0.08);
    this.abGain.gain.setTargetAtTime(ab * 0.34, now, 0.08);

    this.noiseFilter.frequency.setTargetAtTime(340 + speedNorm * 780 + ab * 400, now, 0.1);
    this.noiseGain.gain.setTargetAtTime(0.06 + speedNorm * 0.24 + ab * 0.22, now, 0.08);
  }

  /**
   * Dramatic sortie launch sweep + tactical turbine ignition chime.
   */
  playGameStart() {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;

    const now = this.ctx.currentTime;
    const dest = this.sfxGain || this.masterGain || this.ctx.destination;

    // Turbine spool-up sweep
    const sweepOsc = this.ctx.createOscillator();
    const sweepFilter = this.ctx.createBiquadFilter();
    const sweepGain = this.ctx.createGain();
    sweepOsc.type = 'sawtooth';
    sweepOsc.frequency.setValueAtTime(75, now);
    sweepOsc.frequency.exponentialRampToValueAtTime(310, now + 0.45);
    sweepFilter.type = 'lowpass';
    sweepFilter.frequency.setValueAtTime(260, now);
    sweepFilter.frequency.exponentialRampToValueAtTime(2200, now + 0.48);
    sweepGain.gain.setValueAtTime(0.001, now);
    sweepGain.gain.linearRampToValueAtTime(0.24, now + 0.12);
    sweepGain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    sweepOsc.connect(sweepFilter);
    sweepFilter.connect(sweepGain);
    sweepGain.connect(dest);
    sweepOsc.start(now);
    sweepOsc.stop(now + 0.65);

    if (this._sfxNoiseBuffer) {
      const rush = this.ctx.createBufferSource();
      rush.buffer = this._sfxNoiseBuffer;
      const rushFilter = this.ctx.createBiquadFilter();
      rushFilter.type = 'bandpass';
      rushFilter.Q.value = 0.85;
      rushFilter.frequency.setValueAtTime(320, now);
      rushFilter.frequency.exponentialRampToValueAtTime(1600, now + 0.42);
      const rushGain = this.ctx.createGain();
      rushGain.gain.setValueAtTime(0.001, now);
      rushGain.gain.linearRampToValueAtTime(0.28, now + 0.14);
      rushGain.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
      rush.connect(rushFilter);
      rushFilter.connect(rushGain);
      rushGain.connect(dest);
      rush.start(now);
      rush.stop(now + 0.6);
    }

    // Crisp tactical launch triad
    this._playTone(587.33, now + 0.04, 0.14, 0.13, 'triangle', dest);
    this._playTone(880.0, now + 0.11, 0.16, 0.15, 'triangle', dest);
    this._playTone(1174.66, now + 0.18, 0.28, 0.18, 'sine', dest);
  }

  /**
   * Supersonic Mach 1.0 N-wave double shockwave boom + atmospheric crack.
   */
  playSonicBoom() {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;

    const nowMs = performance.now();
    if (nowMs - this._lastBoomAt < 2000) return;
    this._lastBoomAt = nowMs;

    const now = this.ctx.currentTime;
    const dest = this.sfxGain || this.masterGain || this.ctx.destination;

    // Double N-wave pressure shock thumps (~50ms apart)
    for (const [offset, startFreq, vol] of [
      [0, 118, 0.68],
      [0.052, 92, 0.56],
    ]) {
      const t = now + offset;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startFreq, t);
      osc.frequency.exponentialRampToValueAtTime(24, t + 0.36);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(vol, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.45);
    }

    if (this._sfxNoiseBuffer) {
      const crack = this.ctx.createBufferSource();
      crack.buffer = this._sfxNoiseBuffer;
      const crackFilter = this.ctx.createBiquadFilter();
      crackFilter.type = 'bandpass';
      crackFilter.Q.value = 0.7;
      crackFilter.frequency.setValueAtTime(2400, now);
      crackFilter.frequency.exponentialRampToValueAtTime(220, now + 0.55);

      const crackGain = this.ctx.createGain();
      crackGain.gain.setValueAtTime(0.001, now);
      crackGain.gain.linearRampToValueAtTime(0.54, now + 0.01);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

      crack.connect(crackFilter);
      crackFilter.connect(crackGain);
      crackGain.connect(dest);
      crack.start(now);
      crack.stop(now + 0.66);
    }
  }

  /**
   * Countermeasure flare dispenser pop + magnesium decoy hiss.
   */
  playFlarePop() {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;

    const nowMs = performance.now();
    if (nowMs - this._lastFlareAt < 180) return;
    this._lastFlareAt = nowMs;

    const now = this.ctx.currentTime;
    const dest = this.sfxGain || this.masterGain || this.ctx.destination;

    // Cartridge pop
    const popOsc = this.ctx.createOscillator();
    const popGain = this.ctx.createGain();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime(320, now);
    popOsc.frequency.exponentialRampToValueAtTime(64, now + 0.085);
    popGain.gain.setValueAtTime(0.001, now);
    popGain.gain.linearRampToValueAtTime(0.36, now + 0.006);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    popOsc.connect(popGain);
    popGain.connect(dest);
    popOsc.start(now);
    popOsc.stop(now + 0.11);

    // Pyrotechnic magnesium hiss
    if (this._sfxNoiseBuffer) {
      const hiss = this.ctx.createBufferSource();
      hiss.buffer = this._sfxNoiseBuffer;
      const hissFilter = this.ctx.createBiquadFilter();
      hissFilter.type = 'bandpass';
      hissFilter.Q.value = 1.25;
      hissFilter.frequency.setValueAtTime(4200, now);
      hissFilter.frequency.exponentialRampToValueAtTime(1450, now + 0.42);

      const hissGain = this.ctx.createGain();
      hissGain.gain.setValueAtTime(0.001, now);
      hissGain.gain.linearRampToValueAtTime(0.42, now + 0.014);
      hissGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

      hiss.connect(hissFilter);
      hissFilter.connect(hissGain);
      hissGain.connect(dest);
      hiss.start(now);
      hiss.stop(now + 0.48);
    }
  }

  playRingPass() {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this._playTone(784, now, 0.09, 0.14, 'sine');
    this._playTone(1174.66, now + 0.07, 0.18, 0.16, 'triangle');
  }

  playExportSuccess() {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this._playTone(587.33, now, 0.08, 0.1, 'sine');
    this._playTone(880, now + 0.06, 0.14, 0.12, 'sine');
  }

  /**
   * Pressurized pylon release whoosh + rocket motor ignition roar.
   */
  playMissileLaunch() {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const dest = this.sfxGain || this.masterGain || this.ctx.destination;

    // Pneumatic rail launch thump
    const thumpOsc = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thumpOsc.type = 'triangle';
    thumpOsc.frequency.setValueAtTime(240, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(52, now + 0.16);
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.38, now + 0.01);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    thumpOsc.connect(thumpGain);
    thumpGain.connect(dest);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.2);

    // High-pressure whoosh sweep + rocket roar
    if (this._sfxNoiseBuffer) {
      const whooshSrc = this.ctx.createBufferSource();
      whooshSrc.buffer = this._sfxNoiseBuffer;
      const whooshFilter = this.ctx.createBiquadFilter();
      whooshFilter.type = 'bandpass';
      whooshFilter.Q.value = 1.1;
      whooshFilter.frequency.setValueAtTime(2100, now);
      whooshFilter.frequency.exponentialRampToValueAtTime(360, now + 0.55);

      const whooshGain = this.ctx.createGain();
      whooshGain.gain.setValueAtTime(0.001, now);
      whooshGain.gain.linearRampToValueAtTime(0.55, now + 0.03);
      whooshGain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

      whooshSrc.connect(whooshFilter);
      whooshFilter.connect(whooshGain);
      whooshGain.connect(dest);
      whooshSrc.start(now);
      whooshSrc.stop(now + 0.65);

      // Low rocket ignition rumble tail
      const roarSrc = this.ctx.createBufferSource();
      roarSrc.buffer = this._sfxNoiseBuffer;
      const roarFilter = this.ctx.createBiquadFilter();
      roarFilter.type = 'lowpass';
      roarFilter.frequency.setValueAtTime(980, now + 0.04);
      roarFilter.frequency.exponentialRampToValueAtTime(260, now + 0.72);

      const roarGain = this.ctx.createGain();
      roarGain.gain.setValueAtTime(0.001, now + 0.02);
      roarGain.gain.linearRampToValueAtTime(0.36, now + 0.08);
      roarGain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);

      roarSrc.connect(roarFilter);
      roarFilter.connect(roarGain);
      roarGain.connect(dest);
      roarSrc.start(now + 0.02);
      roarSrc.stop(now + 0.78);
    }
  }

  /**
   * Upgraded punchy 20mm M61 Vulcan rotary autocannon thump + metallic clack.
   */
  playGunShot() {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;

    const nowMs = performance.now();
    if (nowMs - this._lastGunAt < 42) return;
    this._lastGunAt = nowMs;

    const now = this.ctx.currentTime;
    const dest = this.sfxGain || this.masterGain || this.ctx.destination;

    // Rotary bass punch
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(195, now);
    osc.frequency.exponentialRampToValueAtTime(46, now + 0.058);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.34, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.066);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.072);

    // Metallic breech clack
    const clack = this.ctx.createOscillator();
    const clackGain = this.ctx.createGain();
    clack.type = 'square';
    clack.frequency.setValueAtTime(740, now);
    clack.frequency.exponentialRampToValueAtTime(220, now + 0.024);
    clackGain.gain.setValueAtTime(0.001, now);
    clackGain.gain.linearRampToValueAtTime(0.11, now + 0.002);
    clackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
    clack.connect(clackGain);
    clackGain.connect(dest);
    clack.start(now);
    clack.stop(now + 0.032);

    if (this._sfxNoiseBuffer) {
      const snap = this.ctx.createBufferSource();
      snap.buffer = this._sfxNoiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1580;
      filter.Q.value = 0.85;

      const snapGain = this.ctx.createGain();
      snapGain.gain.setValueAtTime(0.001, now);
      snapGain.gain.linearRampToValueAtTime(0.36, now + 0.003);
      snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

      snap.connect(filter);
      filter.connect(snapGain);
      snapGain.connect(dest);
      snap.start(now);
      snap.stop(now + 0.056);
    }
  }

  /**
   * Rich multi-band deep sub-bass BOOM + mid-punch + shrapnel crackle + shockwave tail.
   * @param {number} [intensity=1]
   */
  playExplosion(intensity = 1) {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;

    const scale = Math.max(0.2, Math.min(1.8, Number(intensity) || 1));
    const now = this.ctx.currentTime;
    const dest = this.sfxGain || this.masterGain || this.ctx.destination;

    // 1. Sub-bass chest BOOM
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(104, now);
    subOsc.frequency.exponentialRampToValueAtTime(22, now + 0.65 * scale);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.82 * Math.min(1.2, scale), now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72 * scale);
    subOsc.connect(subGain);
    subGain.connect(dest);
    subOsc.start(now);
    subOsc.stop(now + 0.76 * scale);

    // 2. Low-mid punch wave
    const midOsc = this.ctx.createOscillator();
    const midFilter = this.ctx.createBiquadFilter();
    const midGain = this.ctx.createGain();
    midOsc.type = 'sawtooth';
    midOsc.frequency.setValueAtTime(148, now);
    midOsc.frequency.exponentialRampToValueAtTime(30, now + 0.38 * scale);
    midFilter.type = 'lowpass';
    midFilter.frequency.setValueAtTime(520, now);
    midFilter.frequency.exponentialRampToValueAtTime(90, now + 0.38 * scale);
    midGain.gain.setValueAtTime(0.001, now);
    midGain.gain.linearRampToValueAtTime(0.42 * Math.min(1.2, scale), now + 0.009);
    midGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42 * scale);
    midOsc.connect(midFilter);
    midFilter.connect(midGain);
    midGain.connect(dest);
    midOsc.start(now);
    midOsc.stop(now + 0.46 * scale);

    // 3. Blast shockwave noise + shrapnel crackle + deep tail
    if (this._sfxNoiseBuffer) {
      const boomSrc = this.ctx.createBufferSource();
      boomSrc.buffer = this._sfxNoiseBuffer;
      const boomFilter = this.ctx.createBiquadFilter();
      boomFilter.type = 'lowpass';
      boomFilter.frequency.setValueAtTime(3200, now);
      boomFilter.frequency.exponentialRampToValueAtTime(160, now + 0.98 * scale);

      const boomGain = this.ctx.createGain();
      boomGain.gain.setValueAtTime(0.001, now);
      boomGain.gain.linearRampToValueAtTime(0.68 * Math.min(1.2, scale), now + 0.014);
      boomGain.gain.exponentialRampToValueAtTime(0.001, now + 1.05 * scale);

      boomSrc.connect(boomFilter);
      boomFilter.connect(boomGain);
      boomGain.connect(dest);
      boomSrc.start(now);
      boomSrc.stop(now + 1.1 * scale);

      const crackleSrc = this.ctx.createBufferSource();
      crackleSrc.buffer = this._sfxNoiseBuffer;
      const crackleFilter = this.ctx.createBiquadFilter();
      crackleFilter.type = 'bandpass';
      crackleFilter.frequency.value = 2250;
      crackleFilter.Q.value = 0.7;

      const crackleGain = this.ctx.createGain();
      crackleGain.gain.setValueAtTime(0.001, now);
      crackleGain.gain.linearRampToValueAtTime(0.34 * Math.min(1.2, scale), now + 0.008);
      crackleGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28 * scale);

      crackleSrc.connect(crackleFilter);
      crackleFilter.connect(crackleGain);
      crackleGain.connect(dest);
      crackleSrc.start(now);
      crackleSrc.stop(now + 0.32 * scale);
    }
  }

  /**
   * Crisp tactical impact confirmation ping (with extra triumphant chime on kill).
   * @param {boolean} [isKill=false]
   */
  playHitConfirm(isKill = false) {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;

    const nowMs = performance.now();
    if (!isKill && nowMs - this._lastHitAt < 40) return;
    this._lastHitAt = nowMs;

    const now = this.ctx.currentTime;
    const dest = this.sfxGain || this.masterGain || this.ctx.destination;
    this._playTone(1440, now, 0.075, 0.24, 'sine', dest);
    this._playTone(2160, now + 0.014, 0.095, 0.18, 'triangle', dest);
    if (isKill) {
      this._playTone(2880, now + 0.04, 0.18, 0.2, 'sine', dest);
    }
  }

  /**
   * Radar lock chirp: acquiring pulse (false) vs solid target lock chime (true).
   * @param {boolean} locked
   */
  playLockTone(locked) {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;

    const isLocked = Boolean(locked);
    const nowMs = performance.now();
    const minGap = isLocked ? 320 : 280;
    const justLocked = isLocked && !this._wasLocked;
    this._wasLocked = isLocked;

    if (!justLocked && nowMs - this._lastLockAt < minGap) return;
    this._lastLockAt = nowMs;

    const now = this.ctx.currentTime;
    const dest = this.sfxGain || this.masterGain || this.ctx.destination;
    if (isLocked) {
      this._playTone(1244.51, now, 0.065, 0.22, 'sine', dest);
      this._playTone(1661.22, now + 0.052, 0.11, 0.25, 'triangle', dest);
    } else {
      this._playTone(830.61, now, 0.042, 0.11, 'sine', dest);
    }
  }

  /**
   * Urgent cockpit RWR incoming missile warning double-beep.
   */
  playIncomingWarning() {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;

    const nowMs = performance.now();
    if (nowMs - this._lastWarningAt < 420) return;
    this._lastWarningAt = nowMs;

    const now = this.ctx.currentTime;
    const dest = this.sfxGain || this.masterGain || this.ctx.destination;
    this._playTone(987.77, now, 0.075, 0.2, 'square', dest);
    this._playTone(1318.51, now + 0.09, 0.085, 0.2, 'square', dest);
  }

  /**
   * Triumphant or dramatic end-of-match chord.
   * @param {boolean} playerWon
   */
  playMatchEnd(playerWon) {
    this._ensureStarted();
    if (!this.ctx || this.muted) return;

    const now = this.ctx.currentTime;
    const dest = this.sfxGain || this.masterGain || this.ctx.destination;
    if (playerWon) {
      const notes = [523.25, 659.25, 783.99, 987.77, 1174.66];
      notes.forEach((freq, idx) => {
        this._playTone(freq, now + idx * 0.055, 0.65, 0.18, 'triangle', dest);
      });
    } else {
      const notes = [440, 392, 329.63, 220];
      notes.forEach((freq, idx) => {
        this._playTone(freq, now + idx * 0.07, 0.72, 0.18, 'sawtooth', dest);
      });
    }
  }

  _playTone(freq, startTime, duration, volume, type = 'sine', destination = null) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(volume, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(gain);
    gain.connect(destination || this.masterGain || this.ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  dispose() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this._onFirstGesture);
      window.removeEventListener('keydown', this._onFirstGesture);
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
