/**
 * Keyboard, optional mouse-aim, and mobile virtual-touch flight input controller.
 */

const ACTION_BY_CODE = {
  KeyC: 'cycleCamera',
  KeyH: 'toggleHangar',
  KeyO: 'toggleWorldOrbit',
  KeyR: 'reset',
  KeyL: 'toggleAutoLevel',
  Digit1: 'selectJet1',
  Numpad1: 'selectJet1',
  Digit2: 'selectJet2',
  Numpad2: 'selectJet2',
  Digit3: 'selectJet3',
  Numpad3: 'selectJet3',
  KeyM: 'toggleMouseFlight',
  KeyV: 'toggleInvertPitch',
  KeyF: 'fireMissile',
  Enter: 'fireMissile',
  NumpadEnter: 'fireMissile',
  KeyX: 'deployFlare',
  KeyN: 'resetMatch',
};

const PREVENT_DEFAULT_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

const KEYBOARD_FLIGHT_CODES = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'Space',
]);

const UI_CONTAINER_SELECTOR =
  'button, a, input, select, textarea, #studio-panel, #match-result-modal, #game-loader-overlay, #mobile-controls, .hud-chip, .controls-strip, .radar-card';

function applyDeadzone(value, deadzone = 0.06) {
  const abs = Math.abs(value);
  if (abs <= deadzone) return 0;
  const scaled = (abs - deadzone) / (1 - deadzone);
  return Math.sign(value) * Math.min(1, scaled);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function isEditableTarget(target) {
  if (!target || typeof target.tagName !== 'string') return false;
  const tag = target.tagName.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable === true;
}

function isModalOrPanelControl(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(
    target.closest(
      '#studio-panel button, #studio-panel a, #match-result-modal button, #match-result-modal a, #game-loader-overlay button, #game-loader-overlay a'
    )
  );
}

/**
 * Detect whether the current viewport / pointer environment is a touch/mobile device.
 * Checks coarse pointer media queries, maxTouchPoints, touch APIs, and narrow viewports
 * without misclassifying desktop touchscreen laptops on wide monitors.
 * @returns {boolean}
 */
export function detectTouchDevice() {
  if (typeof window === 'undefined') return false;
  const coarse = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
  const anyCoarse = Boolean(window.matchMedia?.('(any-pointer: coarse)')?.matches);
  const hasTouchPoints = typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0;
  const hasTouchApi = 'ontouchstart' in window;
  const narrowViewport = window.innerWidth <= 960;

  if (coarse) return true;
  if ((hasTouchPoints || hasTouchApi || anyCoarse) && narrowViewport) return true;
  if (hasTouchApi && !window.matchMedia?.('(pointer: fine)')?.matches) return true;
  return false;
}

export class InputController {
  /**
   * @param {HTMLElement | null} [domElement]
   */
  constructor(domElement = null) {
    this.domElement = domElement;
    this.keys = new Set();
    this.actionListeners = new Set();
    this.deviceModeListeners = new Set();

    this.mouseActive = false;
    this.invertPitch = false;
    this.orbitMode = false;
    this.mouseNormX = 0;
    this.mouseNormY = 0;
    this.pointerInside = false;
    this._mouseLeftDown = false;
    this._mouseRightDown = false;

    // Mobile virtual control states
    this._stickPointerId = null;
    this._stickNormX = 0;
    this._stickNormY = 0;
    this._mobileMissileDown = false;
    this._mobileGunDown = false;
    this._mobileFlareDown = false;
    this._mobileAbDown = false;
    this._thrPointerId = null;
    this._mobileThrottleTarget = null;
    this._observedThrottle = 0.65;
    this._lastSampleMs = typeof performance !== 'undefined' ? performance.now() : 0;

    this._deviceModePreference = 'auto';
    this.isTouchDevice = detectTouchDevice();
    this.deviceMode = this.isTouchDevice ? 'mobile' : 'desktop';

    this._mobileRefs = null;
    this._mobileBound = false;

    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onKeyUp = this._handleKeyUp.bind(this);
    this._onBlur = this._handleBlur.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerLeave = this._handlePointerLeave.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onContextMenu = this._handleContextMenu.bind(this);
    this._onResizeOrMedia = this._handleDeviceEnvChange.bind(this);
    this._onTouchStartGlobal = this._handleGlobalTouchStart.bind(this);

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
      window.addEventListener('blur', this._onBlur);
      window.addEventListener('pointerup', this._onPointerUp);
      window.addEventListener('pointercancel', this._onPointerUp);
      window.addEventListener('resize', this._onResizeOrMedia);
      window.addEventListener('touchstart', this._onTouchStartGlobal, { passive: true });
      this._coarseMediaQuery = window.matchMedia?.('(pointer: coarse)') || null;
      this._coarseMediaQuery?.addEventListener?.('change', this._onResizeOrMedia);
    }

    const pointerTarget = this.domElement || (typeof window !== 'undefined' ? window : null);
    if (pointerTarget) {
      pointerTarget.addEventListener('pointermove', this._onPointerMove);
      pointerTarget.addEventListener('pointerleave', this._onPointerLeave);
      pointerTarget.addEventListener('pointerdown', this._onPointerDown);
      pointerTarget.addEventListener('contextmenu', this._onContextMenu);
      if (typeof window === 'undefined') {
        pointerTarget.addEventListener('pointerup', this._onPointerUp);
      }
    }
    this._pointerTarget = pointerTarget;

    this._applyDeviceModeClass();
    this.bindMobileControls();
  }

  /**
   * Subscribe to discrete action triggers ('cycleCamera', 'deployFlare', 'fireMissile', etc.).
   * @param {(action: string) => void} callback
   * @returns {() => void} Unsubscribe function
   */
  onAction(callback) {
    if (typeof callback === 'function') {
      this.actionListeners.add(callback);
    }
    return () => {
      this.actionListeners.delete(callback);
    };
  }

  /**
   * Subscribe to device mode changes ('mobile' | 'desktop').
   * @param {(mode: 'mobile' | 'desktop') => void} callback
   * @returns {() => void}
   */
  onDeviceModeChange(callback) {
    if (typeof callback === 'function') {
      this.deviceModeListeners.add(callback);
    }
    return () => {
      this.deviceModeListeners.delete(callback);
    };
  }

  /**
   * @returns {'mobile' | 'desktop'}
   */
  getDeviceMode() {
    return this.deviceMode;
  }

  /**
   * Override or auto-detect device control mode ('mobile', 'desktop', or 'auto').
   * @param {'mobile' | 'desktop' | 'auto'} mode
   * @returns {'mobile' | 'desktop'}
   */
  setDeviceMode(mode = 'auto') {
    if (mode === 'mobile' || mode === 'desktop') {
      this._deviceModePreference = mode;
      this._setResolvedDeviceMode(mode);
    } else {
      this._deviceModePreference = 'auto';
      this.isTouchDevice = detectTouchDevice();
      this._setResolvedDeviceMode(this.isTouchDevice ? 'mobile' : 'desktop');
    }
    return this.deviceMode;
  }

  _setResolvedDeviceMode(nextMode) {
    const resolved = nextMode === 'mobile' ? 'mobile' : 'desktop';
    const changed = this.deviceMode !== resolved;
    this.deviceMode = resolved;
    this.isTouchDevice = resolved === 'mobile';
    this._applyDeviceModeClass();
    if (changed) {
      for (const cb of this.deviceModeListeners) {
        cb(resolved);
      }
    }
  }

  _applyDeviceModeClass() {
    if (typeof document === 'undefined' || !document.body) return;
    document.body.classList.toggle('mode-mobile', this.deviceMode === 'mobile');
    document.body.classList.toggle('mode-desktop', this.deviceMode === 'desktop');
  }

  _handleDeviceEnvChange() {
    if (this._deviceModePreference !== 'auto') return;
    const isTouch = detectTouchDevice();
    this._setResolvedDeviceMode(isTouch ? 'mobile' : 'desktop');
  }

  _handleGlobalTouchStart(event) {
    if (this._deviceModePreference !== 'auto') return;
    const inMobileControls = event?.target?.closest?.('#mobile-controls');
    if (inMobileControls || detectTouchDevice()) {
      this._setResolvedDeviceMode('mobile');
    }
  }

  /**
   * Sync real aircraft throttle from FlightPhysics state so mobile throttle slider matches.
   * @param {{ throttle?: number } | null} flightState
   */
  syncFlightState(flightState) {
    if (!flightState || !Number.isFinite(flightState.throttle)) return;
    this._observedThrottle = clamp(flightState.throttle, 0, 1);
    if (this._thrPointerId === null) {
      this._renderMobileThrottleVisual(this._observedThrottle);
    }
  }

  /**
   * Bind virtual thumbstick, throttle slider, and combat buttons in `#mobile-controls`.
   */
  bindMobileControls() {
    if (typeof document === 'undefined' || this._mobileBound) return;

    const root = document.getElementById('mobile-controls');
    if (!root) return;

    const refs = {
      root,
      stickZone: document.getElementById('mobile-stick-zone'),
      stickBase: document.getElementById('mobile-stick-base'),
      stickKnob: document.getElementById('mobile-stick-knob'),
      btnMissile: document.getElementById('btn-mobile-missile'),
      btnGun: document.getElementById('btn-mobile-gun'),
      btnFlare: document.getElementById('btn-mobile-flare'),
      btnAb: document.getElementById('btn-mobile-ab'),
      thrTrack: document.getElementById('mobile-thr-track'),
      thrFill: document.getElementById('mobile-thr-fill'),
      thrThumb: document.getElementById('mobile-thr-thumb'),
      thrVal: document.getElementById('mobile-thr-val'),
    };
    this._mobileRefs = refs;
    this._mobileBound = true;
    this._mobileCleanup = [];

    const listen = (el, type, fn, opts) => {
      if (!el) return;
      el.addEventListener(type, fn, opts);
      this._mobileCleanup.push(() => el.removeEventListener(type, fn, opts));
    };

    const promoteToMobile = () => {
      if (this._deviceModePreference === 'auto') {
        this._setResolvedDeviceMode('mobile');
      }
    };

    // Virtual Analog Thumbstick (Pitch & Roll)
    const updateStickFromPointer = (event) => {
      const base = refs.stickBase || refs.stickZone;
      if (!base) return;
      const rect = base.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxRadius = Math.max(24, rect.width * 0.4);
      let dx = event.clientX - cx;
      let dy = event.clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius && dist > 1e-4) {
        const s = maxRadius / dist;
        dx *= s;
        dy *= s;
      }
      this._stickNormX = clamp(dx / maxRadius, -1, 1);
      this._stickNormY = clamp(dy / maxRadius, -1, 1);
      if (refs.stickKnob) {
        refs.stickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      }
    };

    const resetStick = () => {
      this._stickPointerId = null;
      this._stickNormX = 0;
      this._stickNormY = 0;
      refs.stickZone?.classList.remove('active');
      if (refs.stickKnob) {
        refs.stickKnob.style.transform = 'translate3d(0px, 0px, 0)';
      }
    };

    listen(refs.stickZone, 'pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      promoteToMobile();
      this._stickPointerId = e.pointerId;
      try {
        refs.stickZone?.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore NotFoundError for synthetic PointerEvents in tests
      }
      refs.stickZone?.classList.add('active');
      updateStickFromPointer(e);
    });

    listen(refs.stickZone, 'pointermove', (e) => {
      if (this._stickPointerId !== e.pointerId) return;
      e.preventDefault();
      updateStickFromPointer(e);
    });

    const onStickUp = (e) => {
      if (this._stickPointerId !== e.pointerId) return;
      resetStick();
    };
    listen(refs.stickZone, 'pointerup', onStickUp);
    listen(refs.stickZone, 'pointercancel', onStickUp);

    // Holdable Tactile Combat Buttons
    const bindHoldButton = (btn, keyProp, discreteAction = null) => {
      if (!btn) return;
      let activePointerId = null;
      const press = (e) => {
        e.preventDefault();
        e.stopPropagation();
        promoteToMobile();
        activePointerId = e.pointerId;
        try {
          btn.setPointerCapture?.(e.pointerId);
        } catch {
          // Ignore NotFoundError for synthetic PointerEvents in tests
        }
        btn.classList.add('pressed');
        this[keyProp] = true;
        if (discreteAction && !this.orbitMode) {
          this._emitAction(discreteAction);
        }
      };
      const release = (e) => {
        if (activePointerId !== null && e.pointerId !== activePointerId) return;
        activePointerId = null;
        btn.classList.remove('pressed');
        this[keyProp] = false;
      };
      listen(btn, 'pointerdown', press);
      listen(btn, 'pointerup', release);
      listen(btn, 'pointercancel', release);
      listen(btn, 'lostpointercapture', release);
    };

    bindHoldButton(refs.btnMissile, '_mobileMissileDown', 'fireMissile');
    bindHoldButton(refs.btnGun, '_mobileGunDown', null);
    bindHoldButton(refs.btnFlare, '_mobileFlareDown', 'deployFlare');
    bindHoldButton(refs.btnAb, '_mobileAbDown', null);

    // Compact Vertical Throttle Slider (0% bottom .. 100% top)
    const updateThrFromPointer = (e) => {
      const track = refs.thrTrack;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      const frac = clamp(1 - (e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      this._mobileThrottleTarget = frac;
      this._renderMobileThrottleVisual(frac);
    };

    listen(refs.thrTrack, 'pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      promoteToMobile();
      this._thrPointerId = e.pointerId;
      try {
        refs.thrTrack?.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore NotFoundError for synthetic PointerEvents in tests
      }
      refs.thrTrack?.classList.add('active');
      updateThrFromPointer(e);
    });

    listen(refs.thrTrack, 'pointermove', (e) => {
      if (this._thrPointerId !== e.pointerId) return;
      e.preventDefault();
      updateThrFromPointer(e);
    });

    const onThrUp = (e) => {
      if (this._thrPointerId !== e.pointerId) return;
      this._thrPointerId = null;
      refs.thrTrack?.classList.remove('active');
    };
    listen(refs.thrTrack, 'pointerup', onThrUp);
    listen(refs.thrTrack, 'pointercancel', onThrUp);

    this._renderMobileThrottleVisual(this._observedThrottle);
  }

  _renderMobileThrottleVisual(frac) {
    const refs = this._mobileRefs;
    if (!refs) return;
    const pct = Math.round(clamp(frac, 0, 1) * 100);
    if (refs.thrFill) refs.thrFill.style.height = `${pct}%`;
    if (refs.thrThumb) refs.thrThumb.style.bottom = `${pct}%`;
    if (refs.thrVal) refs.thrVal.textContent = `${pct}%`;
  }

  /**
   * Enable or disable mouse-aim flight mode.
   * @param {boolean} enabled
   */
  setMouseFlight(enabled) {
    this.mouseActive = Boolean(enabled);
    if (!this.mouseActive) {
      this.mouseNormX = 0;
      this.mouseNormY = 0;
    }
  }

  /**
   * Toggle mouse-aim flight mode.
   * @returns {boolean}
   */
  toggleMouseFlight() {
    this.setMouseFlight(!this.mouseActive);
    return this.mouseActive;
  }

  /**
   * Enable or disable pitch inversion.
   * @param {boolean} inverted
   */
  setInvertPitch(inverted) {
    this.invertPitch = Boolean(inverted);
  }

  /**
   * Toggle pitch inversion.
   * @returns {boolean}
   */
  toggleInvertPitch() {
    this.setInvertPitch(!this.invertPitch);
    return this.invertPitch;
  }

  /**
   * Notify controller whether camera is currently in an orbit inspection mode
   * (disables weapon firing via canvas clicks & combat keys during inspection).
   * @param {boolean} enabled
   */
  setOrbitMode(enabled) {
    this.orbitMode = Boolean(enabled);
    if (this.orbitMode) {
      this._mouseLeftDown = false;
      this._mouseRightDown = false;
      this._mobileMissileDown = false;
      this._mobileGunDown = false;
      this._mobileFlareDown = false;
    }
  }

  /**
   * Programmatically trigger a match reset action (e.g. from UI rematch button).
   */
  triggerResetMatch() {
    this._emitAction('resetMatch');
  }

  _emitAction(action) {
    for (const listener of this.actionListeners) {
      listener(action);
    }
  }

  _isCanvasCombatPointer(event) {
    if (this.orbitMode || !event) return false;
    const target = event.target;
    if (this.domElement && target !== this.domElement) {
      return false;
    }
    if (target && typeof target.closest === 'function' && target.closest(UI_CONTAINER_SELECTOR)) {
      return false;
    }
    return true;
  }

  _handleKeyDown(event) {
    if (isEditableTarget(event.target)) return;

    const { code } = event;
    const isEnter = code === 'Enter' || code === 'NumpadEnter';
    if (isEnter && isModalOrPanelControl(event.target)) {
      return;
    }

    if (PREVENT_DEFAULT_CODES.has(code) || (isEnter && !this.orbitMode)) {
      event.preventDefault();
    }

    // Only auto-switch back to desktop on real keyboard flight input when not a touch-emulated mobile viewport
    if (
      this._deviceModePreference === 'auto' &&
      event.isTrusted !== false &&
      KEYBOARD_FLIGHT_CODES.has(code) &&
      !detectTouchDevice()
    ) {
      this._setResolvedDeviceMode('desktop');
    }

    this.keys.add(code);

    if (event.repeat) return;

    // Preserve browser shortcuts like Ctrl+R / Cmd+R, while still letting raw Ctrl act as throttle down.
    if (event.metaKey || event.altKey || (event.ctrlKey && code !== 'ControlLeft' && code !== 'ControlRight')) {
      return;
    }

    const action = ACTION_BY_CODE[code];
    if (!action) return;

    if ((action === 'fireMissile' || action === 'deployFlare') && this.orbitMode) {
      return;
    }

    if (action === 'toggleMouseFlight') {
      this.setMouseFlight(!this.mouseActive);
    } else if (action === 'toggleInvertPitch') {
      this.setInvertPitch(!this.invertPitch);
    }

    this._emitAction(action);
  }

  _handleKeyUp(event) {
    this.keys.delete(event.code);
  }

  _handleBlur() {
    this.keys.clear();
    this.mouseNormX = 0;
    this.mouseNormY = 0;
    this.pointerInside = false;
    this._mouseLeftDown = false;
    this._mouseRightDown = false;
    this._stickPointerId = null;
    this._stickNormX = 0;
    this._stickNormY = 0;
    this._mobileMissileDown = false;
    this._mobileGunDown = false;
    this._mobileFlareDown = false;
    this._mobileAbDown = false;
    this._thrPointerId = null;
    this._mobileThrottleTarget = null;
    this._mobileRefs?.stickZone?.classList.remove('active');
    if (this._mobileRefs?.stickKnob) {
      this._mobileRefs.stickKnob.style.transform = 'translate3d(0px, 0px, 0)';
    }
  }

  _handlePointerDown(event) {
    if (!this._isCanvasCombatPointer(event)) return;
    if (event.pointerType === 'touch') {
      if (this._deviceModePreference === 'auto') {
        this._setResolvedDeviceMode('mobile');
      }
      return;
    }
    if (event.button === 0) {
      this._mouseLeftDown = true;
      this._emitAction('fireMissile');
    } else if (event.button === 2) {
      this._mouseRightDown = true;
    }
  }

  _handlePointerUp(event) {
    if (event.button === 0) {
      this._mouseLeftDown = false;
    } else if (event.button === 2) {
      this._mouseRightDown = false;
    }
    if (typeof event.buttons === 'number') {
      if ((event.buttons & 1) === 0) this._mouseLeftDown = false;
      if ((event.buttons & 2) === 0) this._mouseRightDown = false;
    }
  }

  _handleContextMenu(event) {
    if (!this.orbitMode && (!this.domElement || event.target === this.domElement)) {
      event.preventDefault();
    }
  }

  _handlePointerMove(event) {
    if (event.pointerType === 'touch') return;
    this.pointerInside = true;
    let width = 1;
    let height = 1;
    let left = 0;
    let top = 0;

    if (this.domElement && typeof this.domElement.getBoundingClientRect === 'function') {
      const rect = this.domElement.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      left = rect.left;
      top = rect.top;
    } else if (typeof window !== 'undefined') {
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
    }

    const nx = ((event.clientX - left) / width) * 2 - 1;
    const ny = ((event.clientY - top) / height) * 2 - 1;
    this.mouseNormX = clamp(nx, -1, 1);
    this.mouseNormY = clamp(ny, -1, 1);
  }

  _handlePointerLeave() {
    this.pointerInside = false;
    this.mouseNormX = 0;
    this.mouseNormY = 0;
  }

  _isAnyDown(codes) {
    for (let i = 0; i < codes.length; i += 1) {
      if (this.keys.has(codes[i])) return true;
    }
    return false;
  }

  /**
   * Sample current continuous flight controls (keyboard, optional mouse aim, and mobile virtual controls).
   */
  getControls() {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    const dtEst = this._lastSampleMs > 0 ? clamp((nowMs - this._lastSampleMs) / 1000, 0.001, 0.08) : 0.016;
    this._lastSampleMs = nowMs;

    const pitchForwardKey = this._isAnyDown(['KeyW', 'ArrowUp']);
    const pitchBackKey = this._isAnyDown(['KeyS', 'ArrowDown']);
    let keyPitch = (pitchBackKey ? 1 : 0) - (pitchForwardKey ? 1 : 0);
    if (this.invertPitch) {
      keyPitch = -keyPitch;
    }

    const rollLeftKey = this._isAnyDown(['KeyA', 'ArrowLeft']);
    const rollRightKey = this._isAnyDown(['KeyD', 'ArrowRight']);
    const keyRoll = (rollRightKey ? 1 : 0) - (rollLeftKey ? 1 : 0);

    const yawLeftKey = this._isAnyDown(['KeyQ']);
    const yawRightKey = this._isAnyDown(['KeyE']);
    const keyYaw = (yawRightKey ? 1 : 0) - (yawLeftKey ? 1 : 0);

    const throttleUp = this._isAnyDown(['ShiftLeft', 'ShiftRight', 'Equal', 'NumpadAdd']);
    const throttleDown = this._isAnyDown(['ControlLeft', 'ControlRight', 'Minus', 'NumpadSubtract']);
    let throttleDelta = (throttleUp ? 1 : 0) - (throttleDown ? 1 : 0);

    if (throttleDelta === 0 && this._mobileThrottleTarget !== null) {
      const diff = this._mobileThrottleTarget - this._observedThrottle;
      if (Math.abs(diff) > 0.015) {
        throttleDelta = clamp(diff * 10, -1, 1);
        this._observedThrottle = clamp(this._observedThrottle + throttleDelta * 0.45 * dtEst, 0, 1);
      } else if (this._thrPointerId === null) {
        this._mobileThrottleTarget = null;
      }
    }

    const afterburner = this.keys.has('Space') || this._mobileAbDown;
    const airbrake = this.keys.has('KeyB');
    const combatAllowed = !this.orbitMode;
    const fireMissile =
      combatAllowed &&
      (this._isAnyDown(['KeyF', 'Enter', 'NumpadEnter']) || this._mouseLeftDown || this._mobileMissileDown);
    const fireGun = combatAllowed && (this.keys.has('KeyG') || this._mouseRightDown || this._mobileGunDown);
    const flare = combatAllowed && (this.keys.has('KeyX') || this._mobileFlareDown);

    let pitch = keyPitch;
    let roll = keyRoll;
    let yaw = keyYaw;

    // Virtual mobile thumbstick overrides when active
    const stickRoll = applyDeadzone(this._stickNormX, 0.08);
    const rawStickPitch = applyDeadzone(this._stickNormY, 0.08);
    const stickPitch = this.invertPitch ? -rawStickPitch : rawStickPitch;

    if (Math.abs(stickPitch) > 0 && keyPitch === 0) {
      pitch = stickPitch;
    }
    if (Math.abs(stickRoll) > 0 && keyRoll === 0) {
      roll = stickRoll;
      if (keyYaw === 0) {
        yaw = stickRoll * 0.22;
      }
    }

    if (this.mouseActive && this.pointerInside && this.deviceMode === 'desktop') {
      const mouseRoll = applyDeadzone(this.mouseNormX, 0.06);
      // Moving pointer toward top of screen pulls nose up unless inverted.
      const rawMousePitch = applyDeadzone(-this.mouseNormY, 0.06);
      const mousePitch = this.invertPitch ? -rawMousePitch : rawMousePitch;

      if (pitch === 0) {
        pitch = mousePitch;
      }
      if (roll === 0) {
        roll = mouseRoll;
      }
      if (yaw === 0) {
        yaw = mouseRoll * 0.2;
      }
    }

    return {
      pitch,
      roll,
      yaw,
      throttleDelta,
      afterburner,
      airbrake,
      fireMissile,
      fireGun,
      flare,
      mouseActive: this.mouseActive,
      invertPitch: this.invertPitch,
      deviceMode: this.deviceMode,
      isTouchDevice: this.isTouchDevice,
    };
  }

  /**
   * Remove all DOM event listeners.
   */
  dispose() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      window.removeEventListener('blur', this._onBlur);
      window.removeEventListener('pointerup', this._onPointerUp);
      window.removeEventListener('pointercancel', this._onPointerUp);
      window.removeEventListener('resize', this._onResizeOrMedia);
      window.removeEventListener('touchstart', this._onTouchStartGlobal);
      this._coarseMediaQuery?.removeEventListener?.('change', this._onResizeOrMedia);
    }
    if (this._pointerTarget) {
      this._pointerTarget.removeEventListener('pointermove', this._onPointerMove);
      this._pointerTarget.removeEventListener('pointerleave', this._onPointerLeave);
      this._pointerTarget.removeEventListener('pointerdown', this._onPointerDown);
      this._pointerTarget.removeEventListener('contextmenu', this._onContextMenu);
      this._pointerTarget.removeEventListener('pointerup', this._onPointerUp);
      this._pointerTarget = null;
    }
    if (Array.isArray(this._mobileCleanup)) {
      for (const cleanup of this._mobileCleanup) {
        cleanup();
      }
      this._mobileCleanup = [];
    }
    this.keys.clear();
    this.actionListeners.clear();
    this.deviceModeListeners.clear();
  }
}
