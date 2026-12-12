import * as THREE from 'three';

const SVG_NS = 'http://www.w3.org/2000/svg';
const CARDINALS = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
const LOCK_RING_CIRCUMFERENCE = 2 * Math.PI * 24;
const MAX_IFF_POOL = 24;

// Reusable scratch vectors for screen-space projection and radar headings
const _viewVec = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _leadVec = new THREE.Vector3();
const _fwdVec = new THREE.Vector3();

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function formatDistance(meters) {
  const d = Math.max(0, Number(meters) || 0);
  return d >= 1000 ? `${(d / 1000).toFixed(1)}km` : `${Math.round(d)}m`;
}

function getHeadingRadians(jet) {
  if (Number.isFinite(jet.headingDeg)) {
    return (jet.headingDeg * Math.PI) / 180;
  }
  if (jet.velocity) {
    const vx = jet.velocity.x ?? 0;
    const vz = jet.velocity.z ?? 0;
    if (vx * vx + vz * vz > 1) {
      return Math.atan2(vx, -vz);
    }
  }
  if (jet.quaternion && typeof jet.quaternion.x === 'number') {
    _fwdVec.set(0, 0, -1).applyQuaternion(jet.quaternion);
    return Math.atan2(_fwdVec.x, -_fwdVec.z);
  }
  return 0;
}

function extractCombatJets(combatState) {
  if (!combatState) return [];
  if (Array.isArray(combatState.jets)) return combatState.jets;
  if (Array.isArray(combatState.aiJets)) return combatState.aiJets;
  return [
    ...(Array.isArray(combatState.allies) ? combatState.allies : []),
    ...(Array.isArray(combatState.enemies) ? combatState.enemies : []),
  ];
}

export class HudController {
  constructor() {
    // Pre-Flight Loader Overlay Elements
    this.elLoaderOverlay = document.getElementById('game-loader-overlay');
    this.elLoaderProgressFill = document.getElementById('loader-progress-fill');
    this.elLoaderProgressPct = document.getElementById('loader-progress-pct');
    this.elLoaderStatusText = document.getElementById('loader-status-text');
    this.elBtnLaunchGame = document.getElementById('btn-launch-game');
    this.elBtnOpenHangarLoader = document.getElementById('btn-open-hangar-loader');
    this.elLoaderJetCards = Array.from(document.querySelectorAll('.loader-jet-card'));

    // Topbar & Flight Reticle Elements
    this.elCallsign = document.getElementById('hud-callsign');
    this.elStatusDot = document.getElementById('hud-status-dot');
    this.elCamLabel = document.getElementById('hud-camera-label');
    this.elHeadingTape = document.getElementById('hud-heading-tape');
    this.elHeadingVal = document.getElementById('hud-heading-val');
    this.elRingsScore = document.getElementById('hud-rings-score');
    this.elCenterReticle = document.querySelector('.hud-center-reticle');
    this.elPitchLadder = document.getElementById('hud-pitch-ladder');
    this.elRollPointer = document.getElementById('hud-roll-pointer');
    this.elFpv = document.getElementById('hud-fpv');
    this.elTerrainAlert = document.getElementById('hud-terrain-alert');
    this.elCrashAlert = document.getElementById('hud-crash-alert');
    this.elMissileAlert = document.getElementById('hud-missile-alert');
    this.elRespawnAlert = document.getElementById('hud-respawn-alert');
    this.elRespawnSec = document.getElementById('hud-respawn-sec');

    // Telemetry Elements
    this.elSpeed = document.getElementById('hud-speed');
    this.elMach = document.getElementById('hud-mach');
    this.elAbBadge = document.getElementById('hud-ab-badge');
    this.elBrkBadge = document.getElementById('hud-brk-badge');
    this.elThrottlePct = document.getElementById('hud-throttle-pct');
    this.elThrottleBar = document.getElementById('hud-throttle-bar');

    this.elAltAsl = document.getElementById('hud-alt-asl');
    this.elAltAgl = document.getElementById('hud-alt-agl');
    this.elPitch = document.getElementById('hud-pitch');
    this.elRoll = document.getElementById('hud-roll');
    this.elGforce = document.getElementById('hud-gforce');

    this.elMobileIas = document.getElementById('mobile-ias-val');
    this.elMobileMach = document.getElementById('mobile-mach-val');
    this.elMobileAlt = document.getElementById('mobile-alt-val');
    this.elMobileFlareBtn = document.getElementById('btn-mobile-flare');
    this.elMobileFlareBadge = document.getElementById('mobile-flare-badge');

    this.elFlagAutoLevel = document.getElementById('hud-flag-autolevel');
    this.elFlagMouse = document.getElementById('hud-flag-mouse');
    this.elFlagInvert = document.getElementById('hud-flag-invert');

    // Combat HUD Elements
    this.elScoreBlue = document.getElementById('hud-score-blue');
    this.elScoreRed = document.getElementById('hud-score-red');
    this.elMatchTimer = document.getElementById('hud-match-timer');
    this.elPlayerKills = document.getElementById('hud-player-kills');
    this.elPlayerDeaths = document.getElementById('hud-player-deaths');
    this.elKillFeed = document.getElementById('hud-kill-feed');

    this.elIffLayer = document.getElementById('hud-iff-layer');
    this.elOffscreenArrow = document.getElementById('hud-offscreen-arrow');
    this.elOffscreenChevron = document.getElementById('hud-offscreen-chevron');
    this.elOffscreenMeta = document.getElementById('hud-offscreen-meta');
    this.elHitmarker = document.getElementById('hud-hitmarker');
    this.elCombatBanner = document.getElementById('hud-combat-banner');
    this.elDamageFlash = document.getElementById('hud-damage-flash');

    this.elTargetBracket = document.getElementById('hud-target-bracket');
    this.elTargetLockRing = document.getElementById('hud-target-lock-ring');
    this.elTargetCallsign = document.getElementById('hud-target-callsign');
    this.elTargetDist = document.getElementById('hud-target-dist');
    this.elTargetHpBar = document.getElementById('hud-target-hp-bar');
    this.elTargetLockTag = document.getElementById('hud-target-lock-tag');
    this.elLeadPip = document.getElementById('hud-lead-pip');

    this.elHpHits = document.getElementById('hud-hp-hits');
    this.elHpPct = document.getElementById('hud-hp-pct');
    this.elHpSegments = document.getElementById('hud-hp-segments');
    this.elHpFills = this.elHpSegments
      ? Array.from(this.elHpSegments.querySelectorAll('.hp-segment-fill'))
      : [];

    this.elWeaponMissile = document.getElementById('hud-weapon-missile');
    this.elMissileCount = document.getElementById('hud-missile-count');
    this.elMissileReloadBar = document.getElementById('hud-missile-reload-bar');
    this.elMissileStatus = document.getElementById('hud-missile-status');

    this.elWeaponGun = document.getElementById('hud-weapon-gun');
    this.elGunStatus = document.getElementById('hud-gun-status');
    this.elGunHeatBar = document.getElementById('hud-gun-heat-bar');

    this.elWeaponFlare = document.getElementById('hud-weapon-flare');
    this.elFlareCount = document.getElementById('hud-flare-count');
    this.elFlareBar = document.getElementById('hud-flare-bar');
    this.elFlareStatus = document.getElementById('hud-flare-status');

    this.elMatchModal = document.getElementById('match-result-modal');
    this.elMatchWinnerTitle = document.getElementById('match-winner-title');
    this.elMatchFinalBlue = document.getElementById('match-final-blue');
    this.elMatchFinalRed = document.getElementById('match-final-red');
    this.elMatchPlayerKills = document.getElementById('match-player-kills');
    this.elMatchPlayerDeaths = document.getElementById('match-player-deaths');
    this.elMatchPlayerHits = document.getElementById('match-player-hits');
    this.elBtnRematch = document.getElementById('btn-rematch');

    this.elToast = document.getElementById('hud-toast');
    this.radarCanvas = document.getElementById('radar-canvas');
    this.radarCtx = this.radarCanvas ? this.radarCanvas.getContext('2d') : null;

    this._toastTimer = null;
    this._bannerTimer = null;
    this._hitmarkerTimer = null;
    this._damageFlashTimer = null;
    this._compassTicks = [];
    this._iffPool = [];
    this._cameraMode = 'chase';
    this._lastCombatState = null;
    this._lastRadarArgs = null;
    this._lastKillFeedSig = '';

    this._loaderReady = false;
    this._loaderSelectedJetId = 'f22-raptor';
    this._loaderProgress = 12;

    this._prevPlayerHitsLanded = 0;
    this._prevPlayerKills = 0;
    this._prevPlayerHp = 100;
    this._lastBannerSig = '';

    this._rematchCallbacks = new Set();
    this._launchCallbacks = new Set();
    this._loaderSelectJetCallbacks = new Set();
    this._loaderHangarCallbacks = new Set();

    this._bindInteractions();
    this._buildPitchLadder();
    this._buildCompassTicks();
  }

  _bindInteractions() {
    this.elBtnRematch?.addEventListener('click', () => {
      for (const cb of this._rematchCallbacks) {
        cb();
      }
    });

    this.elBtnLaunchGame?.addEventListener('click', () => {
      for (const cb of this._launchCallbacks) {
        cb(this._loaderSelectedJetId);
      }
    });

    this.elBtnOpenHangarLoader?.addEventListener('click', () => {
      if (this._loaderHangarCallbacks.size > 0) {
        for (const cb of this._loaderHangarCallbacks) {
          cb(this._loaderSelectedJetId);
        }
        return;
      }
      this.hideLoader();
      const studioPanel = document.getElementById('studio-panel');
      if (studioPanel?.classList.contains('collapsed')) {
        document.getElementById('btn-toggle-studio')?.click();
      }
      document.getElementById('tab-mode-hangar')?.click();
    });

    for (const card of this.elLoaderJetCards) {
      card.addEventListener('click', () => {
        const jetId = card.dataset.loaderJet;
        if (!jetId) return;
        this.setLoaderSelectedJet(jetId);
        for (const cb of this._loaderSelectJetCallbacks) {
          cb(jetId);
        }
      });
    }
  }

  // =========================================================================
  // Pre-Flight Game Loader & Squadron Selector APIs
  // =========================================================================

  /**
   * Update the animated loading progress bar and status readout.
   * @param {number} pct 0..100
   * @param {string} [text]
   */
  setLoaderProgress(pct, text) {
    const clamped = clamp(Number(pct) || 0, 0, 100);
    this._loaderProgress = clamped;
    if (this.elLoaderProgressFill) {
      this.elLoaderProgressFill.style.width = `${clamped.toFixed(0)}%`;
    }
    if (this.elLoaderProgressPct) {
      this.elLoaderProgressPct.textContent = `${Math.round(clamped)}%`;
    }
    if (typeof text === 'string' && text.length > 0 && this.elLoaderStatusText) {
      this.elLoaderStatusText.textContent = text;
    }
  }

  /**
   * Mark the game loader as ready to launch sortie.
   * @param {boolean} ready
   */
  setLoaderReady(ready) {
    this._loaderReady = Boolean(ready);
    this.elLoaderOverlay?.classList.toggle('is-ready', this._loaderReady);
    if (this._loaderReady) {
      if (this._loaderProgress < 100) {
        this.setLoaderProgress(100, 'SYSTEMS READY — SELECT JET & LAUNCH SORTIE');
      } else if (
        this.elLoaderStatusText &&
        /INITIALIZING|LOADING/i.test(this.elLoaderStatusText.textContent || '')
      ) {
        this.elLoaderStatusText.textContent = 'SYSTEMS READY — SELECT JET & LAUNCH SORTIE';
      }
    }
  }

  /**
   * Hide the full-screen game loader overlay.
   */
  hideLoader() {
    this.elLoaderOverlay?.classList.add('hidden');
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.remove('loader-open');
    }
  }

  /**
   * Show the full-screen game loader overlay.
   */
  showLoader() {
    this.elLoaderOverlay?.classList.remove('hidden');
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.add('loader-open');
    }
  }

  /**
   * @returns {boolean}
   */
  isLoaderVisible() {
    return Boolean(this.elLoaderOverlay && !this.elLoaderOverlay.classList.contains('hidden'));
  }

  /**
   * Highlight a jet card on the pre-flight loader screen.
   * @param {string} jetId
   */
  setLoaderSelectedJet(jetId) {
    if (!jetId) return;
    this._loaderSelectedJetId = jetId;
    for (const card of this.elLoaderJetCards) {
      card.classList.toggle('active', card.dataset.loaderJet === jetId);
    }
  }

  /**
   * Register callback when user clicks `#btn-launch-game`.
   * @param {(jetId: string) => void} callback
   * @returns {() => void}
   */
  onLaunchGame(callback) {
    if (typeof callback === 'function') {
      this._launchCallbacks.add(callback);
    }
    return () => {
      this._launchCallbacks.delete(callback);
    };
  }

  /**
   * Register callback when user clicks a squadron jet card on the loader.
   * @param {(jetId: string) => void} callback
   * @returns {() => void}
   */
  onLoaderSelectJet(callback) {
    if (typeof callback === 'function') {
      this._loaderSelectJetCallbacks.add(callback);
    }
    return () => {
      this._loaderSelectJetCallbacks.delete(callback);
    };
  }

  /**
   * Register callback when user clicks `#btn-open-hangar-loader` on the loader.
   * @param {(jetId: string) => void} callback
   * @returns {() => void}
   */
  onOpenHangarFromLoader(callback) {
    if (typeof callback === 'function') {
      this._loaderHangarCallbacks.add(callback);
    }
    return () => {
      this._loaderHangarCallbacks.delete(callback);
    };
  }

  /**
   * Sync body device mode class ('mobile' | 'desktop') if updated externally.
   * @param {'mobile' | 'desktop'} mode
   */
  setDeviceMode(mode) {
    if (typeof document === 'undefined' || !document.body) return;
    const isMobile = mode === 'mobile';
    document.body.classList.toggle('mode-mobile', isMobile);
    document.body.classList.toggle('mode-desktop', !isMobile);
  }

  /**
   * Register a callback invoked when the user clicks the Play Again (#btn-rematch) button.
   * @param {() => void} callback
   * @returns {() => void}
   */
  onRematch(callback) {
    if (typeof callback === 'function') {
      this._rematchCallbacks.add(callback);
    }
    return () => {
      this._rematchCallbacks.delete(callback);
    };
  }

  // =========================================================================
  // Instant Combat Feedback Triggers (Hitmarker, Action Banner, Damage Flash)
  // =========================================================================

  /**
   * Flash center hitmarker (`✕`) on player hit or kill.
   * @param {{ isKill?: boolean }} [options]
   */
  triggerHitmarker({ isKill = false } = {}) {
    if (!this.elHitmarker) return;
    this.elHitmarker.classList.remove('active', 'kill');
    // Force layout restart so rapid hits re-pop cleanly
    void this.elHitmarker.offsetWidth;
    this.elHitmarker.classList.add('active');
    if (isKill) {
      this.elHitmarker.classList.add('kill');
    }
    clearTimeout(this._hitmarkerTimer);
    this._hitmarkerTimer = setTimeout(() => {
      this.elHitmarker?.classList.remove('active', 'kill');
    }, isKill ? 420 : 250);
  }

  /**
   * Show clear combat action attribution banner ("DIRECT HIT -> CRIMSON-1 [4/5]", etc.).
   * @param {string} text
   * @param {'hit'|'kill'|'damaged'|'destroyed'|'flare'} [kind='hit']
   * @param {number} [durationMs=2100]
   */
  showCombatBanner(text, kind = 'hit', durationMs = 2100) {
    if (!this.elCombatBanner || !text) return;
    this.elCombatBanner.textContent = text;
    this.elCombatBanner.dataset.kind = kind || 'hit';
    this.elCombatBanner.classList.remove('hidden');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => {
      this.elCombatBanner?.classList.add('hidden');
    }, durationMs);
  }

  /**
   * Flash red edge vignette when player is damaged or hit.
   * @param {number | null} [angleRad=null]
   */
  triggerDamageFlash(angleRad = null) {
    if (!this.elDamageFlash) return;
    if (Number.isFinite(angleRad)) {
      const gx = clamp(50 + Math.sin(angleRad) * 42, 8, 92);
      const gy = clamp(50 - Math.cos(angleRad) * 42, 8, 92);
      this.elDamageFlash.style.background = `radial-gradient(circle at ${gx.toFixed(0)}% ${gy.toFixed(0)}%, transparent 38%, rgba(225, 29, 72, 0.58) 100%)`;
    } else {
      this.elDamageFlash.style.background = '';
    }
    this.elDamageFlash.classList.add('hit');
    clearTimeout(this._damageFlashTimer);
    this._damageFlashTimer = setTimeout(() => {
      this.elDamageFlash?.classList.remove('hit');
      if (this.elDamageFlash) {
        this.elDamageFlash.style.background = '';
      }
    }, 320);
  }

  // =========================================================================
  // Core Flight HUD Construction & Telemetry
  // =========================================================================

  _buildPitchLadder() {
    if (!this.elPitchLadder) return;
    this.elPitchLadder.innerHTML = '';

    for (let deg = -60; deg <= 60; deg += 10) {
      const y = -deg * 3.2;
      if (deg === 0) {
        const horizon = document.createElementNS(SVG_NS, 'line');
        horizon.setAttribute('x1', '-115');
        horizon.setAttribute('y1', '0');
        horizon.setAttribute('x2', '115');
        horizon.setAttribute('y2', '0');
        horizon.setAttribute('class', 'pitch-horizon');
        this.elPitchLadder.appendChild(horizon);
        continue;
      }

      const isNeg = deg < 0;
      const cls = isNeg ? 'pitch-rung-line negative' : 'pitch-rung-line';
      const innerX = 24;
      const outerX = 64;

      const leftLine = document.createElementNS(SVG_NS, 'line');
      leftLine.setAttribute('x1', String(-outerX));
      leftLine.setAttribute('y1', String(y));
      leftLine.setAttribute('x2', String(-innerX));
      leftLine.setAttribute('y2', String(y));
      leftLine.setAttribute('class', cls);

      const rightLine = document.createElementNS(SVG_NS, 'line');
      rightLine.setAttribute('x1', String(innerX));
      rightLine.setAttribute('y1', String(y));
      rightLine.setAttribute('x2', String(outerX));
      rightLine.setAttribute('y2', String(y));
      rightLine.setAttribute('class', cls);

      const tickDir = isNeg ? -6 : 6;
      const leftTip = document.createElementNS(SVG_NS, 'line');
      leftTip.setAttribute('x1', String(-outerX));
      leftTip.setAttribute('y1', String(y));
      leftTip.setAttribute('x2', String(-outerX));
      leftTip.setAttribute('y2', String(y + tickDir));
      leftTip.setAttribute('class', 'pitch-rung-line');

      const rightTip = document.createElementNS(SVG_NS, 'line');
      rightTip.setAttribute('x1', String(outerX));
      rightTip.setAttribute('y1', String(y));
      rightTip.setAttribute('x2', String(outerX));
      rightTip.setAttribute('y2', String(y + tickDir));
      rightTip.setAttribute('class', 'pitch-rung-line');

      const txtL = document.createElementNS(SVG_NS, 'text');
      txtL.setAttribute('x', String(-outerX - 22));
      txtL.setAttribute('y', String(y + 3));
      txtL.setAttribute('class', 'pitch-label');
      txtL.textContent = String(deg);

      const txtR = document.createElementNS(SVG_NS, 'text');
      txtR.setAttribute('x', String(outerX + 6));
      txtR.setAttribute('y', String(y + 3));
      txtR.setAttribute('class', 'pitch-label');
      txtR.textContent = String(deg);

      this.elPitchLadder.append(leftLine, rightLine, leftTip, rightTip, txtL, txtR);
    }
  }

  _buildCompassTicks() {
    if (!this.elHeadingTape) return;
    this.elHeadingTape.innerHTML = '';
    this._compassTicks = [];
    for (let deg = 0; deg < 360; deg += 15) {
      const el = document.createElement('div');
      el.className = deg % 45 === 0 ? 'compass-tick major' : 'compass-tick';
      const line = document.createElement('span');
      line.className = 'tick-line';
      const label = document.createElement('span');
      label.textContent = CARDINALS[deg] ?? String(deg).padStart(3, '0');
      el.append(line, label);
      this.elHeadingTape.appendChild(el);
      this._compassTicks.push({ deg, el });
    }
  }

  _ensureIffMarker(index) {
    if (!this.elIffLayer) return null;
    if (this._iffPool[index]) return this._iffPool[index];

    const root = document.createElement('div');
    root.className = 'iff-marker';
    root.style.display = 'none';

    const chevron = document.createElement('span');
    chevron.className = 'iff-chevron';

    const diamond = document.createElement('span');
    diamond.className = 'iff-diamond';

    const tag = document.createElement('span');
    tag.className = 'iff-tag';

    const pipsWrap = document.createElement('div');
    pipsWrap.className = 'iff-pips';
    const pips = [];
    for (let i = 0; i < 5; i += 1) {
      const pip = document.createElement('span');
      pip.className = 'iff-pip filled';
      pipsWrap.appendChild(pip);
      pips.push(pip);
    }

    const dist = document.createElement('span');
    dist.className = 'iff-dist';

    root.append(chevron, diamond, tag, pipsWrap, dist);
    this.elIffLayer.appendChild(root);

    const rec = { root, tag, pips, dist };
    this._iffPool[index] = rec;
    return rec;
  }

  setJetMeta(meta) {
    if (!meta) return;
    if (this.elCallsign) {
      this.elCallsign.textContent = `${meta.code} // ${meta.name.toUpperCase()}`;
    }
    if (this.elStatusDot && meta.accentColor) {
      this.elStatusDot.style.background = meta.accentColor;
      this.elStatusDot.style.boxShadow = `0 0 10px ${meta.accentColor}`;
    }
    if (meta.id) {
      this.setLoaderSelectedJet(meta.id);
    }
  }

  setCameraMode(mode) {
    this._cameraMode = mode || 'chase';
    if (this.elCamLabel) {
      this.elCamLabel.textContent = String(this._cameraMode).toUpperCase();
    }
    const orbitMode = this._cameraMode === 'hangar' || this._cameraMode === 'world-orbit';
    if (this.elCenterReticle) {
      this.elCenterReticle.classList.toggle('dimmed', orbitMode);
    }
    if (orbitMode) {
      this.elTargetBracket?.classList.add('hidden');
      this.elLeadPip?.classList.add('hidden');
      this.elOffscreenArrow?.classList.add('hidden');
      for (const item of this._iffPool) {
        item.root.style.display = 'none';
      }
    }
  }

  setAssistFlags({ autoLevel, mouseActive, invertPitch }) {
    if (this.elFlagAutoLevel) this.elFlagAutoLevel.classList.toggle('active', Boolean(autoLevel));
    if (this.elFlagMouse) this.elFlagMouse.classList.toggle('active', Boolean(mouseActive));
    if (this.elFlagInvert) this.elFlagInvert.classList.toggle('active', Boolean(invertPitch));
  }

  showToast(message, durationMs = 2400) {
    if (!this.elToast) return;
    this.elToast.textContent = message;
    this.elToast.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.elToast.classList.add('hidden');
    }, durationMs);
  }

  update(state, { skyRings = [], landmarks = [], worldRadius = 2400, combatState = null, camera = null } = {}) {
    if (!state) return;

    const knots = Math.round((state.speed ?? 0) * 1.94384);
    const machStr = (state.mach ?? 0).toFixed(2);
    const altAsl = Math.max(0, Math.round(state.altitudeASL ?? state.position?.y ?? 0));
    const altAgl = Math.max(0, Math.round(state.altitudeAGL ?? 0));

    if (this.elSpeed) this.elSpeed.textContent = String(knots).padStart(3, '0');
    if (this.elMach) this.elMach.textContent = machStr;
    if (this.elMobileIas) this.elMobileIas.textContent = String(knots).padStart(3, '0');
    if (this.elMobileMach) this.elMobileMach.textContent = machStr;
    if (this.elMobileAlt) this.elMobileAlt.textContent = String(altAsl);

    const thrPct = Math.round((state.throttle ?? 0) * 100);
    if (this.elThrottlePct) this.elThrottlePct.textContent = `${thrPct}%`;
    if (this.elThrottleBar) this.elThrottleBar.style.width = `${Math.max(4, Math.min(100, thrPct))}%`;

    if (this.elAbBadge) this.elAbBadge.classList.toggle('active', Boolean(state.afterburner));
    if (this.elBrkBadge) this.elBrkBadge.classList.toggle('active', Boolean(state.airbrake));

    if (this.elAltAsl) this.elAltAsl.textContent = String(altAsl).padStart(4, '0');
    if (this.elAltAgl) this.elAltAgl.textContent = String(altAgl);

    const pitchDeg = state.pitchDeg ?? 0;
    const rollDeg = state.rollDeg ?? 0;
    const headingDeg = ((state.headingDeg ?? 0) % 360 + 360) % 360;

    if (this.elPitch) this.elPitch.textContent = `${pitchDeg >= 0 ? '+' : ''}${pitchDeg.toFixed(1)}°`;
    if (this.elRoll) this.elRoll.textContent = `${rollDeg >= 0 ? '+' : ''}${rollDeg.toFixed(1)}°`;
    if (this.elGforce) this.elGforce.textContent = `${(state.gForce ?? 1).toFixed(1)}G`;
    if (this.elHeadingVal) this.elHeadingVal.textContent = `${String(Math.round(headingDeg) % 360).padStart(3, '0')}°`;

    // Compass tape positioning
    const tapeWidth = this.elHeadingTape?.clientWidth || 224;
    const pxPerDeg = 2.4;
    for (const item of this._compassTicks) {
      let diff = item.deg - headingDeg;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      const x = tapeWidth / 2 + diff * pxPerDeg;
      if (x < -30 || x > tapeWidth + 30) {
        item.el.style.display = 'none';
      } else {
        item.el.style.display = 'flex';
        item.el.style.left = `${x.toFixed(1)}px`;
      }
    }

    // Pitch ladder & roll pointer
    if (this.elPitchLadder) {
      const yOffset = pitchDeg * 3.2;
      this.elPitchLadder.setAttribute(
        'transform',
        `rotate(${(-rollDeg).toFixed(2)}) translate(0, ${yOffset.toFixed(2)})`
      );
    }
    if (this.elRollPointer) {
      this.elRollPointer.setAttribute('transform', `rotate(${(-rollDeg).toFixed(2)})`);
    }
    if (this.elFpv) {
      const fpvY = Math.max(-45, Math.min(45, -pitchDeg * 0.45));
      this.elFpv.setAttribute('transform', `translate(0, ${fpvY.toFixed(2)})`);
    }

    if (this.elTerrainAlert) {
      this.elTerrainAlert.classList.toggle('hidden', !state.terrainWarning || Boolean(state.crashed));
    }
    if (this.elCrashAlert) {
      this.elCrashAlert.classList.toggle('hidden', !state.crashed);
    }

    // Sky rings score
    if (this.elRingsScore) {
      const passedCount = skyRings.filter((r) => r.passed).length;
      this.elRingsScore.textContent = `${passedCount} / ${skyRings.length} RINGS`;
    }

    this._lastRadarArgs = { state, landmarks, skyRings, worldRadius };

    if (combatState) {
      this._renderCombatHud(combatState, camera);
    }

    this._drawRadar(state, landmarks, skyRings, worldRadius, this._lastCombatState);
  }

  /**
   * Update 10v10 combat scoreboard, 5-minute timer, 5-segment armor bar,
   * weapon/flare bars, IFF markers, offscreen arrow, hit/damage banners, kill feed, and match-over modal.
   * @param {object | null} combatState
   * @param {THREE.Camera | null} [camera]
   */
  updateCombat(combatState, camera = null) {
    this._lastCombatState = combatState || null;
    if (!combatState) {
      this.elTargetBracket?.classList.add('hidden');
      this.elLeadPip?.classList.add('hidden');
      this.elOffscreenArrow?.classList.add('hidden');
      this.elMissileAlert?.classList.add('hidden');
      this.elRespawnAlert?.classList.add('hidden');
      this.elMatchModal?.classList.add('hidden');
      this.elDamageFlash?.classList.remove('warning');
      for (const item of this._iffPool) {
        item.root.style.display = 'none';
      }
      return;
    }

    this._renderCombatHud(combatState, camera);

    if (this._lastRadarArgs) {
      const { state, landmarks, skyRings, worldRadius } = this._lastRadarArgs;
      this._drawRadar(state, landmarks, skyRings, worldRadius, combatState);
    }
  }

  _renderCombatHud(combatState, camera) {
    const isMobile = typeof document !== 'undefined' && document.body?.classList.contains('mode-mobile');

    // 1. Scoreboard & Match Timer (MM:SS)
    const timeRemaining = Math.max(0, Number(combatState.timeRemaining ?? 300));
    const displaySecs = Math.max(0, Math.ceil(timeRemaining));
    const mins = Math.floor(displaySecs / 60);
    const secs = displaySecs % 60;
    if (this.elMatchTimer) {
      this.elMatchTimer.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      this.elMatchTimer.classList.toggle('warning', timeRemaining > 15 && timeRemaining <= 60);
      this.elMatchTimer.classList.toggle('critical', timeRemaining > 0 && timeRemaining <= 15);
    }

    const blueScore = Math.max(0, Math.floor(combatState.blueScore ?? combatState.scores?.blue ?? 0));
    const redScore = Math.max(0, Math.floor(combatState.redScore ?? combatState.scores?.red ?? 0));
    if (this.elScoreBlue) this.elScoreBlue.textContent = String(blueScore).padStart(2, '0');
    if (this.elScoreRed) this.elScoreRed.textContent = String(redScore).padStart(2, '0');
    if (this.elPlayerKills) this.elPlayerKills.textContent = String(combatState.playerKills ?? 0);
    if (this.elPlayerDeaths) this.elPlayerDeaths.textContent = String(combatState.playerDeaths ?? 0);

    // 2. Player Armor / HP Bar (5 x 20% segments)
    const maxHp = Math.max(1, Number(combatState.playerMaxHp ?? 100));
    const playerHp = clamp(Number(combatState.playerHp ?? maxHp), 0, maxHp);
    const hpPct = Math.round((playerHp / maxHp) * 100);
    const hitsLeft = Math.ceil((playerHp / maxHp) * 5);

    if (this.elHpPct) {
      this.elHpPct.textContent = `${hpPct}%`;
      this.elHpPct.classList.toggle('tier-amber', hpPct > 20 && hpPct <= 60);
      this.elHpPct.classList.toggle('tier-red', hpPct <= 20);
    }
    if (this.elHpHits) {
      this.elHpHits.textContent = `${hitsLeft}/5`;
    }
    if (this.elHpSegments) {
      this.elHpSegments.dataset.tier = hpPct > 60 ? 'high' : hpPct > 20 ? 'mid' : 'low';
      const segSpan = maxHp / 5;
      for (let i = 0; i < this.elHpFills.length; i += 1) {
        const segFrac = clamp((playerHp - i * segSpan) / segSpan, 0, 1);
        this.elHpFills[i].style.width = `${Math.round(segFrac * 100)}%`;
      }
    }

    // 3. Weapon Status Bar (Missiles + 20mm Autocannon + Flares)
    const cooldown = Math.max(0, Number(combatState.missileCooldown ?? 0));
    const reloadRemaining = Math.max(0, Number(combatState.missileReloadTime ?? 0));
    const reloadDuration = Math.max(0.2, Number(combatState.missileReloadDuration ?? 1.8));
    const cycleDuration = Math.max(0.1, Number(combatState.missileCycleDuration ?? 0.55));
    const maxMissiles = combatState.playerMaxMissiles ?? combatState.maxMissiles ?? 6;
    const missilesReady = combatState.playerMissiles ?? combatState.missilesReady ?? combatState.missileAmmo;
    const hasAmmoCount = typeof missilesReady === 'number';
    const outOfMissiles = hasAmmoCount && missilesReady <= 0;
    const reloading = outOfMissiles || cooldown > 0.02;

    if (this.elMissileCount) {
      this.elMissileCount.textContent = hasAmmoCount
        ? `${Math.max(0, missilesReady)}/${maxMissiles}`
        : reloading
          ? '0/1'
          : 'READY';
    }
    if (this.elMissileReloadBar) {
      let pct = 100;
      if (outOfMissiles) {
        const rem = reloadRemaining > 0 ? reloadRemaining : cooldown;
        pct = clamp(1 - rem / reloadDuration, 0, 1) * 100;
      } else if (cooldown > 0.02) {
        pct = clamp(1 - cooldown / cycleDuration, 0, 1) * 100;
      } else if (hasAmmoCount && missilesReady < maxMissiles && reloadRemaining > 0.02) {
        pct = clamp(1 - reloadRemaining / reloadDuration, 0, 1) * 100;
      }
      this.elMissileReloadBar.style.width = `${Math.round(pct)}%`;
    }
    if (this.elMissileStatus) {
      if (outOfMissiles) {
        const rem = reloadRemaining > 0 ? reloadRemaining : cooldown;
        this.elMissileStatus.textContent = rem > 0.02 ? `RELOAD ${rem.toFixed(1)}s` : 'RELOAD';
      } else if (cooldown > 0.02) {
        this.elMissileStatus.textContent = `ARM ${cooldown.toFixed(1)}s`;
      } else if (hasAmmoCount && missilesReady < maxMissiles && reloadRemaining > 0.02) {
        this.elMissileStatus.textContent = `+1 (${reloadRemaining.toFixed(1)}s)`;
      } else {
        this.elMissileStatus.textContent = 'READY';
      }
    }
    this.elWeaponMissile?.classList.toggle('reloading', reloading);

    const gunHeat = clamp(Number(combatState.gunHeat ?? 0), 0, 1);
    const gunOverheated = Boolean(combatState.gunOverheated || gunHeat >= 0.98);
    const gunFiring = Boolean(combatState.gunFiring || combatState.firingGun);
    if (this.elGunHeatBar) {
      this.elGunHeatBar.style.width = `${Math.round(gunHeat * 100)}%`;
    }
    if (this.elGunStatus) {
      this.elGunStatus.textContent = gunOverheated ? 'OVERHEAT' : gunFiring ? 'FIRING' : 'READY';
    }
    this.elWeaponGun?.classList.toggle('overheat', gunOverheated);
    this.elWeaponGun?.classList.toggle('firing', !gunOverheated && gunFiring);

    // Flares Status
    const maxFlares = Math.max(1, Number(combatState.playerMaxFlares ?? combatState.maxFlares ?? 6));
    const flaresReady = clamp(Number(combatState.playerFlares ?? combatState.flaresReady ?? maxFlares), 0, maxFlares);
    const flareCd = Math.max(0, Number(combatState.flareCooldown ?? 0));
    const flareCdDur = Math.max(0.2, Number(combatState.flareCooldownDuration ?? 2.4));
    const flareReloadRem = Math.max(0, Number(combatState.flareReloadTime ?? 0));
    const flareReloadDur = Math.max(0.2, Number(combatState.flareReloadDuration ?? 6.5));
    const flareCooling = flareCd > 0.05;
    const flareEmpty = flaresReady <= 0;

    if (this.elFlareCount) {
      this.elFlareCount.textContent = `${flaresReady}/${maxFlares}`;
    }
    if (this.elFlareBar) {
      let pct = 100;
      if (flareEmpty) {
        const rem = flareReloadRem > 0 ? flareReloadRem : flareCd;
        pct = clamp(1 - rem / flareReloadDur, 0, 1) * 100;
      } else if (flareCooling) {
        pct = clamp(1 - flareCd / flareCdDur, 0, 1) * 100;
      } else if (flaresReady < maxFlares && flareReloadRem > 0.05) {
        pct = clamp(1 - flareReloadRem / flareReloadDur, 0, 1) * 100;
      }
      this.elFlareBar.style.width = `${Math.round(pct)}%`;
    }
    if (this.elFlareStatus) {
      this.elFlareStatus.textContent = flareEmpty
        ? flareReloadRem > 0.05
          ? `RELOAD ${flareReloadRem.toFixed(1)}s`
          : 'EMPTY'
        : flareCooling
          ? `COOL ${flareCd.toFixed(1)}s`
          : flaresReady < maxFlares && flareReloadRem > 0.05
            ? `+1 (${flareReloadRem.toFixed(1)}s)`
            : 'READY';
    }
    this.elWeaponFlare?.classList.toggle('reloading', flareCooling || flareEmpty);
    if (this.elMobileFlareBadge) {
      this.elMobileFlareBadge.textContent = flareCooling
        ? `${flareCd.toFixed(1)}s`
        : `${flaresReady}/${maxFlares}`;
    }
    this.elMobileFlareBtn?.classList.toggle('cooldown', flareCooling || flareEmpty);

    // 4. Hit / Kill / Damage Detection & Attribution Banner
    const hitsLanded = Number(combatState.playerHitsLanded ?? combatState.playerHits ?? 0);
    const playerKills = Number(combatState.playerKills ?? 0);
    if (hitsLanded > this._prevPlayerHitsLanded) {
      const isKill = playerKills > this._prevPlayerKills;
      this.triggerHitmarker({ isKill });
    }
    this._prevPlayerHitsLanded = hitsLanded;
    this._prevPlayerKills = playerKills;

    if (playerHp < this._prevPlayerHp && combatState.phase === 'active') {
      this.triggerDamageFlash(combatState.incomingAttacker?.angleRad ?? null);
    }
    this._prevPlayerHp = playerHp;

    const banner = combatState.lastHitBanner;
    if (banner && banner.text) {
      const sig = `${banner.id ?? ''}|${banner.timestamp ?? ''}|${banner.text}`;
      if (sig !== this._lastBannerSig) {
        this._lastBannerSig = sig;
        this.showCombatBanner(banner.text, banner.kind || 'hit');
        if (banner.kind === 'kill') {
          this.triggerHitmarker({ isKill: true });
        } else if (banner.kind === 'hit') {
          this.triggerHitmarker({ isKill: false });
        } else if (banner.kind === 'damaged' || banner.kind === 'destroyed') {
          this.triggerDamageFlash(combatState.incomingAttacker?.angleRad ?? null);
        }
      }
    }

    // 5. Incoming Missile & Attacker Name Alert + Warning Vignette
    const playerAlive = combatState.playerAlive !== false && playerHp > 0;
    const incoming = Boolean(
      combatState.incomingWarning ||
      combatState.incomingMissile ||
      (combatState.incomingCount ?? 0) > 0
    );
    const showIncoming = incoming && playerAlive && combatState.phase !== 'finished';
    if (this.elMissileAlert) {
      this.elMissileAlert.classList.toggle('hidden', !showIncoming);
      if (showIncoming) {
        const attacker = combatState.incomingAttacker;
        const attackerName =
          attacker?.callsign ||
          combatState.incomingAttackerCallsign ||
          null;
        const flareHint = isMobile ? 'TAP FLARE!' : 'PRESS [X] FLARES!';
        if (attackerName) {
          const prefix = attacker?.missileInbound ? 'MISSILE INBOUND' : 'MISSILE LOCK';
          const distStr = Number.isFinite(attacker?.distance)
            ? ` (${formatDistance(attacker.distance)})`
            : '';
          this.elMissileAlert.textContent = `${prefix}: ${attackerName}${distStr} — ${flareHint}`;
        } else {
          this.elMissileAlert.textContent = `WARNING // MISSILE INBOUND — ${flareHint}`;
        }
      }
    }
    this.elDamageFlash?.classList.toggle('warning', showIncoming);

    const showRespawn = !playerAlive && combatState.phase !== 'finished';
    if (this.elRespawnAlert) {
      this.elRespawnAlert.classList.toggle('hidden', !showRespawn);
      if (showRespawn && this.elRespawnSec) {
        const respawnSec = Math.max(0, Number(combatState.playerRespawnTimer ?? 0));
        this.elRespawnSec.textContent = respawnSec.toFixed(1);
      }
    }

    // 6. Screen-Space Target Lock Bracket, Gun Lead Pip, IFF Markers & Offscreen Target Arrow
    const bracketOnScreen = this._updateTargetReticle(combatState, camera, playerAlive);
    this._updateIffAndOffscreen(combatState, camera, playerAlive, bracketOnScreen);

    // 7. Compact Color-Coded Kill Feed
    this._updateKillFeed(combatState.killFeed);

    // 8. Match Result Modal
    this._updateMatchModal(combatState, blueScore, redScore);
  }

  _updateTargetReticle(combatState, camera, playerAlive) {
    const isOrbit = this._cameraMode === 'hangar' || this._cameraMode === 'world-orbit';
    const target = combatState.lockedTarget ?? combatState.target ?? null;

    if (
      !this.elTargetBracket ||
      isOrbit ||
      !playerAlive ||
      combatState.phase === 'finished' ||
      !target ||
      !target.position ||
      !camera
    ) {
      this.elTargetBracket?.classList.add('hidden');
      this.elLeadPip?.classList.add('hidden');
      return false;
    }

    camera.updateMatrixWorld?.();
    const tx = target.position.x ?? 0;
    const ty = target.position.y ?? 0;
    const tz = target.position.z ?? 0;
    _viewVec.set(tx, ty, tz).applyMatrix4(camera.matrixWorldInverse);

    if (_viewVec.z >= -1.0) {
      this.elTargetBracket.classList.add('hidden');
      this.elLeadPip?.classList.add('hidden');
      return false;
    }

    _projVec.set(tx, ty, tz).project(camera);
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    const rawX = (_projVec.x * 0.5 + 0.5) * w;
    const rawY = (-_projVec.y * 0.5 + 0.5) * h;

    if (rawX < -240 || rawX > w + 240 || rawY < -240 || rawY > h + 240) {
      this.elTargetBracket.classList.add('hidden');
      this.elLeadPip?.classList.add('hidden');
      return false;
    }

    const sx = clamp(rawX, 42, w - 42);
    const sy = clamp(rawY, 72, h - 84);
    const offscreen = sx !== rawX || sy !== rawY;

    this.elTargetBracket.classList.remove('hidden');
    this.elTargetBracket.classList.toggle('offscreen', offscreen);
    this.elTargetBracket.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;

    const lockProgress = clamp(Number(target.lockProgress ?? (target.locked ? 1 : 0)), 0, 1);
    const locked = Boolean(target.locked || lockProgress >= 0.99);
    this.elTargetBracket.classList.toggle('locked', locked);

    if (this.elTargetLockRing) {
      this.elTargetLockRing.style.strokeDashoffset = (
        LOCK_RING_CIRCUMFERENCE * (1 - lockProgress)
      ).toFixed(1);
    }

    if (this.elTargetCallsign) {
      this.elTargetCallsign.textContent = target.callsign || target.id || 'HOSTILE';
    }

    const dist = Number.isFinite(target.distance) ? target.distance : _viewVec.length();
    if (this.elTargetDist) {
      this.elTargetDist.textContent = formatDistance(dist);
    }

    if (this.elTargetHpBar) {
      const tMax = Math.max(1, Number(target.maxHp ?? 100));
      const tHp = clamp(Number(target.hp ?? tMax), 0, tMax);
      this.elTargetHpBar.style.width = `${Math.round((tHp / tMax) * 100)}%`;
    }

    if (this.elTargetLockTag) {
      this.elTargetLockTag.textContent = locked ? 'LOCK' : lockProgress > 0.05 ? 'LOCKING' : 'TRACK';
    }

    // Gun Lead Pip
    if (this.elLeadPip) {
      let showPip = false;
      if (!offscreen && dist <= 1500 && (target.leadPosition || target.velocity)) {
        if (target.leadPosition) {
          _leadVec.set(target.leadPosition.x, target.leadPosition.y, target.leadPosition.z);
        } else {
          const bulletSpeed = Math.max(250, Number(combatState.gunProjectileSpeed ?? 780));
          const leadTime = clamp(dist / bulletSpeed, 0.04, 1.4);
          _leadVec.set(
            tx + (target.velocity.x ?? 0) * leadTime,
            ty + (target.velocity.y ?? 0) * leadTime,
            tz + (target.velocity.z ?? 0) * leadTime
          );
        }

        _viewVec.copy(_leadVec).applyMatrix4(camera.matrixWorldInverse);
        if (_viewVec.z < -1.0) {
          _projVec.copy(_leadVec).project(camera);
          const lx = (_projVec.x * 0.5 + 0.5) * w;
          const ly = (-_projVec.y * 0.5 + 0.5) * h;
          if (lx >= 24 && lx <= w - 24 && ly >= 60 && ly <= h - 24) {
            this.elLeadPip.classList.remove('hidden');
            this.elLeadPip.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`;
            showPip = true;
          }
        }
      }
      if (!showPip) {
        this.elLeadPip.classList.add('hidden');
      }
    }

    return !offscreen;
  }

  _updateIffAndOffscreen(combatState, camera, playerAlive, bracketOnScreen) {
    const isOrbit = this._cameraMode === 'hangar' || this._cameraMode === 'world-orbit';
    const hideAll =
      isOrbit || !playerAlive || combatState.phase === 'finished' || !camera || this.isLoaderVisible();

    if (hideAll) {
      for (const item of this._iffPool) {
        item.root.style.display = 'none';
      }
      this.elOffscreenArrow?.classList.add('hidden');
      return;
    }

    camera.updateMatrixWorld?.();
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    const jets = extractCombatJets(combatState);
    const lockedTarget = combatState.lockedTarget ?? combatState.target ?? null;
    const lockedId = lockedTarget?.id ?? null;

    let markerIdx = 0;
    let nearestRed = null;
    let nearestRedDist = Infinity;

    for (let i = 0; i < jets.length; i += 1) {
      const jet = jets[i];
      if (!jet || jet.alive === false || (jet.hp !== undefined && jet.hp <= 0) || !jet.position) {
        continue;
      }
      if (jet.isPlayer || jet.id === 'player') continue;

      const tx = jet.position.x ?? 0;
      const ty = jet.position.y ?? 0;
      const tz = jet.position.z ?? 0;

      _viewVec.set(tx, ty, tz).applyMatrix4(camera.matrixWorldInverse);
      const camDist = _viewVec.length();

      if (jet.team === 'red' && camDist < nearestRedDist) {
        nearestRedDist = camDist;
        nearestRed = jet;
      }

      if (markerIdx >= MAX_IFF_POOL) continue;
      if (_viewVec.z >= -1.0) continue;

      // Avoid duplicate label directly over the active on-screen lock bracket
      if (bracketOnScreen && lockedId && jet.id === lockedId) continue;

      _projVec.set(tx, ty, tz).project(camera);
      const sx = (_projVec.x * 0.5 + 0.5) * w;
      const sy = (-_projVec.y * 0.5 + 0.5) * h;

      if (sx < -40 || sx > w + 40 || sy < 32 || sy > h - 32) continue;

      const rec = this._ensureIffMarker(markerIdx);
      if (!rec) continue;
      markerIdx += 1;

      const isBlue = jet.team === 'blue';
      rec.root.style.display = 'flex';
      rec.root.className = isBlue ? 'iff-marker iff-blue' : 'iff-marker iff-red';
      rec.root.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;

      if (isBlue) {
        rec.tag.textContent = 'ALLY';
      } else {
        rec.tag.textContent = jet.callsign || jet.id || 'BANDIT';
        rec.dist.textContent = formatDistance(camDist);
        const maxHp = Math.max(1, Number(jet.maxHp ?? 100));
        const hp = clamp(Number(jet.hp ?? maxHp), 0, maxHp);
        const filledPips = Math.ceil((hp / maxHp) * 5);
        for (let p = 0; p < 5; p += 1) {
          rec.pips[p].classList.toggle('filled', p < filledPips);
        }
      }
    }

    for (let i = markerIdx; i < this._iffPool.length; i += 1) {
      this._iffPool[i].root.style.display = 'none';
    }

    // Off-Screen Target Arrow pointing toward locked or nearest Red enemy
    if (!this.elOffscreenArrow) return;
    const priorityTarget =
      lockedTarget && lockedTarget.position && (lockedTarget.hp === undefined || lockedTarget.hp > 0)
        ? lockedTarget
        : nearestRed;

    if (!priorityTarget || !priorityTarget.position) {
      this.elOffscreenArrow.classList.add('hidden');
      return;
    }

    const px = priorityTarget.position.x ?? 0;
    const py = priorityTarget.position.y ?? 0;
    const pz = priorityTarget.position.z ?? 0;
    _viewVec.set(px, py, pz).applyMatrix4(camera.matrixWorldInverse);
    const targetDist = Number.isFinite(priorityTarget.distance)
      ? priorityTarget.distance
      : _viewVec.length();

    let isOnScreen = false;
    if (_viewVec.z < -1.0) {
      _projVec.set(px, py, pz).project(camera);
      const rx = (_projVec.x * 0.5 + 0.5) * w;
      const ry = (-_projVec.y * 0.5 + 0.5) * h;
      if (rx >= 52 && rx <= w - 52 && ry >= 72 && ry <= h - 96) {
        isOnScreen = true;
      }
    }

    if (isOnScreen) {
      this.elOffscreenArrow.classList.add('hidden');
      return;
    }

    let dx = _viewVec.x;
    let dy = -_viewVec.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) {
      dx = 0;
      dy = -1;
    } else {
      dx /= len;
      dy /= len;
    }

    const isMobile = typeof document !== 'undefined' && document.body?.classList.contains('mode-mobile');
    const studioShift = document.body?.classList.contains('studio-open') && w > 960 ? 182 : 0;
    const centerX = (w - studioShift * 2) * 0.5;
    const centerY = h * 0.5;
    const ringRx = Math.min(w * 0.34, 240);
    const ringRy = Math.min(h * 0.31, 185);
    const arrowX = clamp(centerX + dx * ringRx, 54, w - 54 - studioShift * 2);
    const minY = isMobile ? 210 : 118;
    const maxY = isMobile ? h - 190 : h - 130;
    const arrowY = clamp(centerY + dy * ringRy, minY, Math.max(minY + 10, maxY));

    this.elOffscreenArrow.classList.remove('hidden');
    this.elOffscreenArrow.style.transform = `translate3d(${arrowX.toFixed(1)}px, ${arrowY.toFixed(1)}px, 0)`;

    if (this.elOffscreenChevron) {
      const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      this.elOffscreenChevron.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    }
    if (this.elOffscreenMeta) {
      const label = priorityTarget.callsign || priorityTarget.id || 'HOSTILE';
      this.elOffscreenMeta.textContent = `${label} · ${formatDistance(targetDist)}`;
    }
  }

  _updateKillFeed(killFeed) {
    if (!this.elKillFeed) return;
    const list = Array.isArray(killFeed) ? killFeed.slice(-5) : [];
    const sig = list
      .map((item) =>
        typeof item === 'string'
          ? item
          : `${item.killerId ?? ''}|${item.killerCallsign ?? item.killer ?? ''}|${item.weapon ?? ''}|${item.victimCallsign ?? item.victim ?? ''}|${item.timestamp ?? ''}`
      )
      .join('~');

    if (sig === this._lastKillFeedSig) return;
    this._lastKillFeedSig = sig;
    this.elKillFeed.innerHTML = '';

    for (const entry of list) {
      const row = document.createElement('div');
      row.className = 'kill-feed-row';

      if (typeof entry === 'string') {
        row.textContent = entry;
      } else {
        const isPlayerKiller = entry.killerId === 'player';
        const killerSpan = document.createElement('span');
        killerSpan.className = isPlayerKiller
          ? 'kf-player'
          : entry.killerTeam === 'red'
            ? 'kf-team-red'
            : 'kf-team-blue';
        killerSpan.textContent = isPlayerKiller
          ? 'YOU'
          : entry.killerCallsign || entry.killer || 'PILOT';

        const arrowSpan = document.createElement('span');
        arrowSpan.className = 'kf-arrow';
        arrowSpan.textContent = '➔';

        const weaponSpan = document.createElement('span');
        weaponSpan.className = 'kf-weapon';
        weaponSpan.textContent = String(entry.weapon || 'MSL').toUpperCase();

        const isPlayerVictim = entry.victimId === 'player';
        const victimSpan = document.createElement('span');
        victimSpan.className = isPlayerVictim
          ? 'kf-player'
          : entry.victimTeam === 'blue'
            ? 'kf-team-blue'
            : 'kf-team-red';
        victimSpan.textContent = isPlayerVictim
          ? 'YOU'
          : entry.victimCallsign || entry.victim || 'HOSTILE';

        row.append(killerSpan, arrowSpan, weaponSpan, victimSpan);
      }

      this.elKillFeed.appendChild(row);
    }
  }

  _updateMatchModal(combatState, blueScore, redScore) {
    if (!this.elMatchModal) return;
    const finished = combatState.phase === 'finished';
    this.elMatchModal.classList.toggle('hidden', !finished);
    if (!finished) return;

    const winner =
      combatState.winner ||
      (blueScore > redScore ? 'blue' : redScore > blueScore ? 'red' : 'draw');

    if (this.elMatchWinnerTitle) {
      this.elMatchWinnerTitle.className = `match-winner-title ${winner}`;
      this.elMatchWinnerTitle.textContent =
        winner === 'blue'
          ? 'BLUE TEAM VICTORY'
          : winner === 'red'
            ? 'RED TEAM VICTORY'
            : 'MATCH DRAW';
    }

    if (this.elMatchFinalBlue) this.elMatchFinalBlue.textContent = String(blueScore).padStart(2, '0');
    if (this.elMatchFinalRed) this.elMatchFinalRed.textContent = String(redScore).padStart(2, '0');
    if (this.elMatchPlayerKills) this.elMatchPlayerKills.textContent = String(combatState.playerKills ?? 0);
    if (this.elMatchPlayerDeaths) this.elMatchPlayerDeaths.textContent = String(combatState.playerDeaths ?? 0);
    if (this.elMatchPlayerHits) {
      this.elMatchPlayerHits.textContent = String(combatState.playerHitsLanded ?? combatState.playerHits ?? 0);
    }
  }

  _drawRadar(state, landmarks, skyRings, worldRadius, combatState = null) {
    const ctx = this.radarCtx;
    if (!ctx || !state.position) return;

    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const r = cx - 6;

    ctx.clearRect(0, 0, w, h);

    // Circular radar background
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(6, 17, 29, 0.94)';
    ctx.fill();
    ctx.clip();

    // Range rings & crosshairs
    ctx.strokeStyle = 'rgba(56, 242, 167, 0.2)';
    ctx.lineWidth = 1;
    for (const frac of [0.33, 0.66, 1]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * frac, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    const toRadar = (wx, wz) => ({
      x: cx + (wx / worldRadius) * r,
      y: cy + (wz / worldRadius) * r,
    });

    // Sky rings (unpassed amber dots)
    for (const ring of skyRings) {
      if (ring.passed || !ring.position) continue;
      const p = toRadar(ring.position.x, ring.position.z);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.68)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Landmarks
    for (const lm of landmarks) {
      const p = toRadar(lm.x, lm.z);
      if (lm.type === 'airbase') {
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(p.x - 2.5, p.y - 4.5, 5, 9);
      } else if (lm.type === 'carrier') {
        ctx.fillStyle = '#f472b6';
        ctx.fillRect(p.x - 3.5, p.y - 1.8, 7, 3.6);
      } else {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 10v10 Combat Radar Contacts: Blue Allies (cyan chevrons), Red Enemies (crimson diamonds), Missiles (orange)
    if (combatState) {
      const lockedId = combatState.lockedTarget?.id ?? combatState.target?.id ?? null;
      const rawJets = extractCombatJets(combatState);

      for (const jet of rawJets) {
        if (!jet || jet.alive === false || (jet.hp !== undefined && jet.hp <= 0) || !jet.position) {
          continue;
        }
        if (jet.isPlayer || jet.id === 'player') continue;

        const p = toRadar(jet.position.x, jet.position.z);
        if (jet.team === 'blue') {
          const rad = getHeadingRadians(jet);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(rad);
          ctx.fillStyle = '#38bdf8';
          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(0, -4.4);
          ctx.lineTo(3.4, 3.2);
          ctx.lineTo(0, 1.4);
          ctx.lineTo(-3.4, 3.2);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        } else {
          // Sharp Red Enemy diamond
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.fillStyle = '#fb7185';
          ctx.strokeStyle = '#ffe4e6';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(0, -4.4);
          ctx.lineTo(4.0, 0);
          ctx.lineTo(0, 4.4);
          ctx.lineTo(-4.0, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          if (lockedId && jet.id === lockedId) {
            ctx.strokeStyle = '#fde047';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(0, 0, 6.8, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      const missiles = Array.isArray(combatState.missiles) ? combatState.missiles : [];
      for (const m of missiles) {
        if (!m || m.alive === false || !m.position) continue;
        const p = toRadar(m.position.x, m.position.z);
        ctx.fillStyle = 'rgba(249, 115, 22, 0.72)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Player Hero Gold/Cyan Arrow rotated to heading (heading 0 = North = -Z = up on radar)
    const jetPos = toRadar(state.position.x, state.position.z);
    const headingRad = ((state.headingDeg ?? 0) * Math.PI) / 180;

    ctx.save();
    ctx.translate(jetPos.x, jetPos.y);
    ctx.rotate(headingRad);

    // Sensor cone
    ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-11, -30);
    ctx.lineTo(11, -30);
    ctx.closePath();
    ctx.fill();

    // Hero Gold/Cyan Jet Arrow
    ctx.fillStyle = '#fde047';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(0, -6.8);
    ctx.lineTo(5.0, 5.4);
    ctx.lineTo(0, 2.6);
    ctx.lineTo(-5.0, 5.4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    // Outer border ring
    ctx.strokeStyle = 'rgba(56, 242, 167, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // N label
    ctx.fillStyle = 'rgba(56, 242, 167, 0.9)';
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, 14);
  }
}
