import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const VALID_MODES = ['chase', 'action', 'cockpit', 'hangar', 'world-orbit'];
const FLIGHT_CYCLE_MODES = ['chase', 'action', 'cockpit'];

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const DEFAULT_WORLD_CENTER = new THREE.Vector3(0, 40, 0);

const _jetPos = new THREE.Vector3();
const _jetQuat = new THREE.Quaternion();
const _desiredPos = new THREE.Vector3();
const _desiredLook = new THREE.Vector3();
const _desiredUp = new THREE.Vector3();
const _jetUp = new THREE.Vector3();
const _localOffset = new THREE.Vector3();
const _shakeOffset = new THREE.Vector3();
const _targetCenter = new THREE.Vector3();
const _shotDir = new THREE.Vector3();
const _shotRight = new THREE.Vector3();
const _shotCamPos = new THREE.Vector3();
const _shotLookPos = new THREE.Vector3();

export class CameraRig {
  /**
   * @param {THREE.PerspectiveCamera} camera
   * @param {HTMLElement | null} [domElement]
   */
  constructor(camera, domElement = null) {
    this.camera = camera;
    this.domElement = domElement;
    this.mode = 'chase';
    this._elapsed = 0;
    this._needsSnap = true;
    this._customTarget = null;

    this._currentPos = new THREE.Vector3().copy(camera.position);
    this._currentLook = new THREE.Vector3(0, 0, -10);
    this._currentUp = new THREE.Vector3(0, 1, 0);

    // Perfect Shot cinematic cam & impact impulses
    this._perfectShot = null;
    this._blendBackTimer = 0;
    this._fovPunch = 0;
    this._impulseShake = 0;

    this.orbitControls = domElement ? new OrbitControls(camera, domElement) : null;
    if (this.orbitControls) {
      this.orbitControls.enableDamping = true;
      this.orbitControls.dampingFactor = 0.07;
      this.orbitControls.enablePan = false;
      this.orbitControls.enabled = false;
    }

    this.setMode('chase');
  }

  /**
   * Trigger a cinematic Perfect Shot camera moment or direct-hit camera punch.
   * @param {object} [options]
   * @param {THREE.Vector3 | { x: number, y: number, z: number } | null} [options.targetPos]
   * @param {THREE.Vector3 | { x: number, y: number, z: number } | null} [options.shooterPos]
   * @param {number} [options.duration=1.35]
   * @param {'kill' | 'direct'} [options.kind='kill']
   */
  triggerPerfectShotCam({ targetPos = null, shooterPos = null, duration = 1.35, kind = 'kill' } = {}) {
    if (this.mode === 'hangar' || this.mode === 'world-orbit') return false;

    if (kind === 'direct') {
      this._fovPunch = Math.max(this._fovPunch, 6.8);
      this._impulseShake = Math.max(this._impulseShake, 0.52);
      return true;
    }

    if (!targetPos) return false;

    const tPos = new THREE.Vector3(targetPos.x ?? 0, targetPos.y ?? 120, targetPos.z ?? 0);
    const sPos = shooterPos
      ? new THREE.Vector3(shooterPos.x ?? 0, shooterPos.y ?? 120, shooterPos.z ?? 0)
      : this._currentPos.clone();

    _shotDir.subVectors(sPos, tPos);
    _shotDir.y = 0;
    if (_shotDir.lengthSq() < 1e-3) {
      _shotDir.set(0.3, 0, 1);
    }
    _shotDir.normalize();

    const sideSign = Math.sin(this._elapsed * 13.7 + tPos.x * 0.05) >= 0 ? 1 : -1;
    const dur = Number.isFinite(duration) ? THREE.MathUtils.clamp(duration, 0.45, 2.5) : 1.35;

    this._perfectShot = {
      kind: 'kill',
      targetPos: tPos,
      shooterPos: sPos,
      baseDir: _shotDir.clone(),
      sideSign,
      elapsed: 0,
      duration: dur,
    };
    this._fovPunch = -6.0;
    this._impulseShake = Math.max(this._impulseShake, 0.45);
    return true;
  }

  /**
   * @returns {boolean}
   */
  isPerfectShotActive() {
    return Boolean(this._perfectShot);
  }

  /**
   * Immediately exit any active Perfect Shot camera override.
   * @param {boolean} [smoothBlend=true]
   */
  clearPerfectShot(smoothBlend = true) {
    if (this._perfectShot) {
      this._perfectShot = null;
      this._blendBackTimer = smoothBlend ? 0.55 : 0;
    }
  }

  /**
   * Switch camera rig mode ('chase', 'action', 'cockpit', 'hangar', 'world-orbit').
   * @param {string} mode
   * @param {THREE.Vector3 | { x: number, y: number, z: number } | null} [targetPosition]
   */
  setMode(mode, targetPosition = null) {
    if (!VALID_MODES.includes(mode)) return this.mode;

    // Exit Perfect Shot immediately if user switches camera mode
    if (this._perfectShot) {
      this._perfectShot = null;
      this._blendBackTimer = mode === 'chase' || mode === 'action' ? 0.35 : 0;
    }

    const prevMode = this.mode;
    this.mode = mode;
    this._customTarget = targetPosition
      ? new THREE.Vector3(targetPosition.x, targetPosition.y, targetPosition.z)
      : null;

    const isOrbit = mode === 'hangar' || mode === 'world-orbit';
    const wasOrbit = prevMode === 'hangar' || prevMode === 'world-orbit';

    if (this.orbitControls) {
      this.orbitControls.enabled = isOrbit;
      if (mode === 'hangar') {
        this.orbitControls.minDistance = 9;
        this.orbitControls.maxDistance = 68;
        this.orbitControls.minPolarAngle = 0.08;
        this.orbitControls.maxPolarAngle = Math.PI * 0.82;
        this.orbitControls.autoRotate = false;
      } else if (mode === 'world-orbit') {
        this.orbitControls.minDistance = 260;
        this.orbitControls.maxDistance = 4200;
        this.orbitControls.minPolarAngle = 0.12;
        this.orbitControls.maxPolarAngle = Math.PI * 0.46;
        this.orbitControls.autoRotate = true;
        this.orbitControls.autoRotateSpeed = 0.35;
      } else {
        this.orbitControls.autoRotate = false;
      }
    }

    if (isOrbit || wasOrbit || prevMode === mode) {
      this._needsSnap = true;
    }

    if (mode === 'world-orbit' && targetPosition) {
      this._snapOrbitCamera(targetPosition);
    } else if (mode === 'hangar' && targetPosition && this.orbitControls) {
      this.orbitControls.target.set(targetPosition.x, targetPosition.y, targetPosition.z);
    }

    return this.mode;
  }

  /**
   * @returns {string}
   */
  getMode() {
    return this.mode;
  }

  /**
   * Cycle active flight cameras: 'chase' -> 'action' -> 'cockpit' -> 'chase'.
   * Returns to 'chase' if currently in an orbit mode.
   * @returns {string}
   */
  cycleMode() {
    this.clearPerfectShot(true);
    const idx = FLIGHT_CYCLE_MODES.indexOf(this.mode);
    const nextMode =
      idx === -1 ? FLIGHT_CYCLE_MODES[0] : FLIGHT_CYCLE_MODES[(idx + 1) % FLIGHT_CYCLE_MODES.length];
    return this.setMode(nextMode);
  }

  _snapOrbitCamera(target) {
    if (this.mode === 'hangar') {
      this.camera.up.copy(WORLD_UP);
      this.camera.position.set(target.x + 16, target.y + 6.5, target.z - 19);
      if (this.orbitControls) {
        this.orbitControls.target.set(target.x, target.y, target.z);
        this.orbitControls.update();
      } else {
        this.camera.lookAt(target.x, target.y, target.z);
      }
    } else if (this.mode === 'world-orbit') {
      this.camera.up.copy(WORLD_UP);
      this.camera.position.set(
        target.x + 1350,
        Math.max(target.y + 860, 920),
        target.z + 1650
      );
      if (this.orbitControls) {
        this.orbitControls.target.set(target.x, target.y, target.z);
        this.orbitControls.update();
      } else {
        this.camera.lookAt(target.x, target.y, target.z);
      }
    }
    this._needsSnap = false;
  }

  _updateFov(targetFov, dt) {
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      const fovLerp = 1 - Math.exp(-7.5 * dt);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, fovLerp);
      this.camera.updateProjectionMatrix();
    }
  }

  _computeShakeOffset(baseShakeAmt) {
    const totalShake = baseShakeAmt + this._impulseShake;
    if (totalShake > 0.001) {
      const t = this._elapsed;
      _shakeOffset
        .set(
          Math.sin(t * 47) * 0.7 + Math.cos(t * 73) * 0.3,
          Math.cos(t * 53) * 0.7 + Math.sin(t * 89) * 0.3,
          Math.sin(t * 41) * 0.4
        )
        .multiplyScalar(totalShake);
    } else {
      _shakeOffset.set(0, 0, 0);
    }
    return _shakeOffset;
  }

  /**
   * Update camera transform and FOV each frame.
   * @param {number} dt
   * @param {object} flightState
   * @param {THREE.Object3D | null} [jetRoot]
   * @param {THREE.Vector3 | { x: number, y: number, z: number } | null} [worldCenter]
   */
  update(dt, flightState, jetRoot = null, worldCenter = null) {
    const stepDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.1) : 0.016;
    this._elapsed += stepDt;

    // Decay impulse FOV punch and camera shake impulse smoothly
    this._fovPunch *= Math.exp(-6.2 * stepDt);
    if (Math.abs(this._fovPunch) < 0.02) this._fovPunch = 0;
    this._impulseShake = Math.max(0, this._impulseShake - stepDt * 1.45);
    this._blendBackTimer = Math.max(0, this._blendBackTimer - stepDt);

    if (jetRoot) {
      _jetPos.copy(jetRoot.position);
      _jetQuat.copy(jetRoot.quaternion);
    } else if (flightState) {
      _jetPos.copy(flightState.position);
      _jetQuat.copy(flightState.quaternion);
    } else {
      _jetPos.set(0, 100, 620);
      _jetQuat.identity();
    }

    if (this.mode === 'hangar') {
      _targetCenter.copy(this._customTarget || _jetPos);
      if (this._needsSnap) {
        _localOffset.set(16, 6.5, -19).applyQuaternion(_jetQuat).add(_targetCenter);
        this.camera.up.copy(WORLD_UP);
        this.camera.position.copy(_localOffset);
        if (this.orbitControls) {
          this.orbitControls.target.copy(_targetCenter);
        }
        this._needsSnap = false;
      } else if (this.orbitControls) {
        this.orbitControls.target.lerp(_targetCenter, 1 - Math.exp(-12 * stepDt));
      }
      this.camera.up.copy(WORLD_UP);
      this._updateFov(50, stepDt);
      if (this.orbitControls) {
        this.orbitControls.update();
      } else {
        this.camera.lookAt(_targetCenter);
      }
      return;
    }

    if (this.mode === 'world-orbit') {
      const center = this._customTarget || worldCenter || DEFAULT_WORLD_CENTER;
      _targetCenter.set(center.x, center.y, center.z);
      if (this._needsSnap) {
        this._snapOrbitCamera(_targetCenter);
      } else if (this.orbitControls) {
        this.orbitControls.target.lerp(_targetCenter, 1 - Math.exp(-8 * stepDt));
      }
      this.camera.up.copy(WORLD_UP);
      this._updateFov(55, stepDt);
      if (this.orbitControls) {
        this.orbitControls.update();
      } else {
        this.camera.lookAt(_targetCenter);
      }
      return;
    }

    // Dramatic Kill-Shot Cinematic Camera Override
    if (this._perfectShot) {
      const shot = this._perfectShot;
      shot.elapsed += stepDt;
      const t = THREE.MathUtils.clamp(shot.elapsed / shot.duration, 0, 1);

      _shotRight.crossVectors(shot.baseDir, WORLD_UP);
      if (_shotRight.lengthSq() < 1e-4) _shotRight.set(1, 0, 0);
      _shotRight.normalize();

      const orbitRad = shot.sideSign * (0.58 + t * 0.48);
      const radius = THREE.MathUtils.lerp(42, 34, Math.sin(t * Math.PI * 0.5));
      const cosA = Math.cos(orbitRad);
      const sinA = Math.sin(orbitRad);

      _shotCamPos
        .copy(shot.targetPos)
        .addScaledVector(shot.baseDir, cosA * radius)
        .addScaledVector(_shotRight, sinA * radius);
      _shotCamPos.y = Math.max(14, shot.targetPos.y + THREE.MathUtils.lerp(-3.5, 7.5, t));

      _shotLookPos.copy(shot.targetPos).lerp(shot.shooterPos, 0.08);

      const snapFactor = shot.elapsed < 0.09 ? 1 - Math.exp(-26 * stepDt) : 1 - Math.exp(-11 * stepDt);
      this._currentPos.lerp(_shotCamPos, snapFactor);
      this._currentLook.lerp(_shotLookPos, 1 - Math.exp(-18 * stepDt));
      this._currentUp.lerp(WORLD_UP, 1 - Math.exp(-10 * stepDt)).normalize();

      this._updateFov(THREE.MathUtils.clamp(55 + this._fovPunch, 48, 78), stepDt);
      this._computeShakeOffset(0);

      this.camera.position.copy(this._currentPos).add(_shakeOffset);
      this.camera.up.copy(this._currentUp);
      this.camera.lookAt(this._currentLook);

      if (shot.elapsed >= shot.duration) {
        this.clearPerfectShot(true);
      }
      return;
    }

    const speed = flightState?.speed ?? 150;
    const mach = flightState?.mach ?? speed / 340;
    const afterburner = Boolean(flightState?.afterburner);
    const gForce = flightState?.gForce ?? 1;
    const crashed = Boolean(flightState?.crashed);

    const speedNorm = THREE.MathUtils.clamp((speed - 110) / 300, 0, 1);
    const targetFov = THREE.MathUtils.clamp(
      62 + speedNorm * 14 + (afterburner ? 6 : 0) + this._fovPunch,
      56,
      88
    );
    this._updateFov(targetFov, stepDt);

    if (this.mode === 'cockpit') {
      _localOffset.set(0, 1.48 + THREE.MathUtils.clamp(-(gForce - 1) * 0.025, -0.12, 0.08), -4.65)
        .applyQuaternion(_jetQuat)
        .add(_jetPos);
      if (this._blendBackTimer > 0) {
        const blend = 1 - Math.exp(-12 * stepDt);
        this._currentPos.lerp(_localOffset, blend);
        this.camera.position.copy(this._currentPos);
        this.camera.quaternion.slerp(_jetQuat, blend);
      } else {
        this.camera.position.copy(_localOffset);
        this.camera.quaternion.copy(_jetQuat);
        this.camera.up.set(0, 1, 0).applyQuaternion(_jetQuat).normalize();
        this._currentPos.copy(this.camera.position);
      }
      this._needsSnap = false;
      return;
    }

    // Chase or Action mode
    const isAction = this.mode === 'action';
    if (isAction) {
      _localOffset.set(3.4, 3.0, 13.2);
      _desiredLook.set(0, 0.9, -36);
    } else {
      _localOffset.set(0, 4.9, 17.5);
      _desiredLook.set(0, 1.4, -42);
    }

    _desiredPos.copy(_localOffset).applyQuaternion(_jetQuat).add(_jetPos);
    _desiredLook.applyQuaternion(_jetQuat).add(_jetPos);

    _jetUp.set(0, 1, 0).applyQuaternion(_jetQuat).normalize();
    const jetUpWeight = isAction ? 0.94 : 0.82;
    _desiredUp
      .copy(_jetUp)
      .multiplyScalar(jetUpWeight)
      .addScaledVector(WORLD_UP, 1 - jetUpWeight);
    if (_desiredUp.lengthSq() < 1e-4) {
      _desiredUp.copy(_jetUp);
    } else {
      _desiredUp.normalize();
    }

    if (this._needsSnap) {
      this._currentPos.copy(_desiredPos);
      this._currentLook.copy(_desiredLook);
      this._currentUp.copy(_desiredUp);
      this._needsSnap = false;
    } else {
      const blendScale = this._blendBackTimer > 0 ? 0.65 : 1.0;
      const posBlend = 1 - Math.exp(-(isAction ? 14 : 10) * blendScale * stepDt);
      const lookBlend = 1 - Math.exp(-(isAction ? 16 : 13) * blendScale * stepDt);
      const upBlend = 1 - Math.exp(-8 * blendScale * stepDt);
      this._currentPos.lerp(_desiredPos, posBlend);
      this._currentLook.lerp(_desiredLook, lookBlend);
      this._currentUp.lerp(_desiredUp, upBlend).normalize();
    }

    // Subtle high-G / supersonic / afterburner camera shake + impulse shake
    let shakeAmt = 0;
    if (crashed) {
      shakeAmt = 0.55;
    } else {
      const gShake = Math.max(0, Math.abs(gForce) - 3.2) * 0.032;
      const machShake = mach > 0.92 ? Math.min(0.15, (mach - 0.92) * 0.24) : 0;
      const abShake = afterburner ? 0.045 : 0;
      shakeAmt = Math.min(0.28, gShake + machShake + abShake);
    }

    this._computeShakeOffset(shakeAmt);

    this.camera.position.copy(this._currentPos).add(_shakeOffset);
    this.camera.up.copy(this._currentUp);
    this.camera.lookAt(this._currentLook);
  }

  /**
   * Clean up OrbitControls listeners.
   */
  dispose() {
    if (this.orbitControls) {
      this.orbitControls.dispose();
      this.orbitControls = null;
    }
  }
}
