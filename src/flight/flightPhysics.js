import * as THREE from 'three';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_X = new THREE.Vector3(1, 0, 0);
const LOCAL_Y = new THREE.Vector3(0, 1, 0);
const LOCAL_Z = new THREE.Vector3(0, 0, 1);

const DEFAULT_SPECS = {
  maxSpeed: 340,
  cruiseSpeed: 150,
  minSpeed: 42,
  acceleration: 95,
  pitchRate: 1.7,
  rollRate: 2.8,
  yawRate: 0.7,
  afterburnerMultiplier: 1.55,
};

// Reusable scratch vectors/quaternions to keep per-frame allocations at zero.
const _forward = new THREE.Vector3();
const _up = new THREE.Vector3();
const _prevVelocity = new THREE.Vector3();
const _worldUpOnPlane = new THREE.Vector3();
const _planeRight = new THREE.Vector3();
const _qYaw = new THREE.Quaternion();
const _qPitch = new THREE.Quaternion();
const _qRoll = new THREE.Quaternion();
const _qWorldTurn = new THREE.Quaternion();
const _qLevel = new THREE.Quaternion();
const _qTemp = new THREE.Quaternion();

function computeRollRadians(forward, up) {
  _worldUpOnPlane.copy(WORLD_UP).addScaledVector(forward, -forward.y);
  if (_worldUpOnPlane.lengthSq() < 1e-5) {
    return 0;
  }
  _worldUpOnPlane.normalize();
  _planeRight.crossVectors(forward, _worldUpOnPlane).normalize();
  const cosRoll = THREE.MathUtils.clamp(up.dot(_worldUpOnPlane), -1, 1);
  const sinRoll = THREE.MathUtils.clamp(up.dot(_planeRight), -1, 1);
  return Math.atan2(sinRoll, cosRoll);
}

export class FlightPhysics {
  /**
   * @param {{ getHeightAt?: (x: number, z: number) => number, worldRadius?: number }} [options]
   */
  constructor({ getHeightAt, worldRadius = 2350 } = {}) {
    this.getHeightAt = typeof getHeightAt === 'function' ? getHeightAt : () => 0;
    this.worldRadius = worldRadius;
    this.specs = { ...DEFAULT_SPECS };

    this.position = new THREE.Vector3(0, 100, 620);
    this.quaternion = new THREE.Quaternion();
    this.velocity = new THREE.Vector3(0, 0, -130);

    this.speed = 130;
    this.mach = 130 / 340;
    this.throttle = 0.55;
    this.afterburner = false;
    this.airbrake = false;
    this.gForce = 1;
    this.pitchDeg = 0;
    this.rollDeg = 0;
    this.headingDeg = 0;
    this.altitudeAGL = 100;
    this.altitudeASL = 100;
    this.terrainWarning = false;
    this.crashed = false;
    this.autoLevel = true;

    this.pitchVel = 0;
    this.rollVel = 0;
    this.yawVel = 0;
    this.crashTimer = 0;

    this._state = {
      position: this.position,
      quaternion: this.quaternion,
      velocity: this.velocity,
      speed: this.speed,
      mach: this.mach,
      throttle: this.throttle,
      afterburner: this.afterburner,
      airbrake: this.airbrake,
      gForce: this.gForce,
      pitchDeg: this.pitchDeg,
      rollDeg: this.rollDeg,
      headingDeg: this.headingDeg,
      altitudeAGL: this.altitudeAGL,
      altitudeASL: this.altitudeASL,
      terrainWarning: this.terrainWarning,
      crashed: this.crashed,
      autoLevel: this.autoLevel,
    };

    this.reset({ position: this.position, heading: 0, speed: 130 });
  }

  /**
   * Update aerodynamic specs for the active jet.
   * @param {Partial<typeof DEFAULT_SPECS>} specs
   */
  setSpecs(specs) {
    this.specs = { ...DEFAULT_SPECS, ...(specs || {}) };
    const maxAllowed = this.specs.maxSpeed * this.specs.afterburnerMultiplier;
    this.speed = THREE.MathUtils.clamp(this.speed, this.specs.minSpeed, maxAllowed);
    this.mach = this.speed / 340;
    this._syncState();
  }

  /**
   * Toggle automatic gentle wing-leveling when no roll input is pressed.
   * @returns {boolean}
   */
  toggleAutoLevel() {
    this.autoLevel = !this.autoLevel;
    this._state.autoLevel = this.autoLevel;
    return this.autoLevel;
  }

  /**
   * Explicitly enable or disable wing auto-leveling.
   * @param {boolean} enabled
   */
  setAutoLevel(enabled) {
    this.autoLevel = Boolean(enabled);
    this._state.autoLevel = this.autoLevel;
  }

  /**
   * Reset aircraft pose, speed, and telemetry. Heading 0 faces -Z.
   * @param {{ position?: THREE.Vector3 | { x: number, y: number, z: number }, heading?: number, speed?: number }} [options]
   */
  reset({ position, heading = 0, speed = 130 } = {}) {
    if (position) {
      this.position.set(position.x, position.y, position.z);
    } else {
      this.position.set(0, 100, 620);
    }

    const safeHeading = Number.isFinite(heading) ? heading : 0;
    this.quaternion.setFromAxisAngle(WORLD_UP, -safeHeading).normalize();

    const { minSpeed, cruiseSpeed, maxSpeed, afterburnerMultiplier } = this.specs;
    const safeSpeed = Number.isFinite(speed) ? speed : cruiseSpeed;
    this.speed = THREE.MathUtils.clamp(safeSpeed, minSpeed, maxSpeed * afterburnerMultiplier);
    this.mach = this.speed / 340;

    let computedThrottle = 0.5;
    if (this.speed <= cruiseSpeed) {
      const denom = Math.max(1, cruiseSpeed - minSpeed);
      computedThrottle = 0.5 * ((this.speed - minSpeed) / denom);
    } else {
      const denom = Math.max(1, maxSpeed - cruiseSpeed);
      computedThrottle = 0.5 + 0.5 * ((this.speed - cruiseSpeed) / denom);
    }
    this.throttle = THREE.MathUtils.clamp(Math.max(0.55, computedThrottle), 0, 1);

    this.afterburner = false;
    this.airbrake = false;
    this.gForce = 1;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.yawVel = 0;
    this.crashed = false;
    this.crashTimer = 0;
    this.terrainWarning = false;

    _forward.set(0, 0, -1).applyQuaternion(this.quaternion);
    this.velocity.copy(_forward).multiplyScalar(this.speed);

    const groundY = this._sampleGroundHeight(this.position.x, this.position.z);
    if (this.position.y < groundY + 2.5) {
      this.position.y = groundY + 2.5;
    }

    this._updateTelemetry(groundY);
    return this._syncState();
  }

  _sampleGroundHeight(x, z) {
    const h = this.getHeightAt(x, z);
    return Number.isFinite(h) ? h : 0;
  }

  _updateTelemetry(groundY) {
    _forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    _up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();

    const pitchRad = Math.asin(THREE.MathUtils.clamp(_forward.y, -1, 1));
    const rollRad = computeRollRadians(_forward, _up);
    const headingRad = Math.atan2(_forward.x, -_forward.z);

    this.pitchDeg = THREE.MathUtils.radToDeg(pitchRad);
    this.rollDeg = THREE.MathUtils.radToDeg(rollRad);
    this.headingDeg = (THREE.MathUtils.radToDeg(headingRad) + 360) % 360;

    this.altitudeASL = this.position.y;
    this.altitudeAGL = Math.max(0, this.position.y - groundY);

    const nearRunway =
      Math.abs(this.position.x) < 95 && this.position.z > 80 && this.position.z < 720;
    this.terrainWarning =
      this.altitudeAGL < 45 &&
      (this.velocity.y < -2.2 || (this.altitudeAGL < 24 && !nearRunway));
  }

  _syncState() {
    const s = this._state;
    s.speed = this.speed;
    s.mach = this.mach;
    s.throttle = this.throttle;
    s.afterburner = this.afterburner;
    s.airbrake = this.airbrake;
    s.gForce = this.gForce;
    s.pitchDeg = this.pitchDeg;
    s.rollDeg = this.rollDeg;
    s.headingDeg = this.headingDeg;
    s.altitudeAGL = this.altitudeAGL;
    s.altitudeASL = this.altitudeASL;
    s.terrainWarning = this.terrainWarning;
    s.crashed = this.crashed;
    s.autoLevel = this.autoLevel;
    return s;
  }

  /**
   * Step flight physics forward by dt seconds.
   * @param {number} dt
   * @param {{ pitch?: number, roll?: number, yaw?: number, throttleDelta?: number, afterburner?: boolean, airbrake?: boolean }} [controls]
   * @param {{ aileronL?: THREE.Object3D, aileronR?: THREE.Object3D, elevatorL?: THREE.Object3D, elevatorR?: THREE.Object3D, rudderL?: THREE.Object3D, rudderR?: THREE.Object3D } | null} [controlSurfaces]
   */
  update(dt, controls = {}, controlSurfaces = null) {
    const stepDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.05) : 0;
    if (stepDt <= 1e-6) {
      const groundY = this._sampleGroundHeight(this.position.x, this.position.z);
      this._updateTelemetry(groundY);
      return this._syncState();
    }

    if (this.crashTimer > 0) {
      this.crashTimer = Math.max(0, this.crashTimer - stepDt);
      if (this.crashTimer === 0) {
        this.crashed = false;
      }
    }

    const pitchIn = THREE.MathUtils.clamp(controls?.pitch || 0, -1, 1);
    const rollIn = THREE.MathUtils.clamp(controls?.roll || 0, -1, 1);
    const yawIn = THREE.MathUtils.clamp(controls?.yaw || 0, -1, 1);
    const throttleDelta = THREE.MathUtils.clamp(controls?.throttleDelta || 0, -1, 1);
    const afterburnerHeld = Boolean(controls?.afterburner);
    const airbrakeHeld = Boolean(controls?.airbrake);

    this.airbrake = airbrakeHeld;
    this.afterburner = afterburnerHeld && !airbrakeHeld;

    const {
      minSpeed,
      cruiseSpeed,
      maxSpeed,
      acceleration,
      pitchRate,
      rollRate,
      yawRate,
      afterburnerMultiplier,
    } = this.specs;

    _prevVelocity.copy(this.velocity);
    _forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    _up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();

    // Update throttle & target airspeed
    this.throttle = THREE.MathUtils.clamp(this.throttle + throttleDelta * 0.45 * stepDt, 0, 1);

    let targetSpeed;
    if (this.throttle <= 0.5) {
      targetSpeed = THREE.MathUtils.lerp(minSpeed, cruiseSpeed, this.throttle / 0.5);
    } else {
      targetSpeed = THREE.MathUtils.lerp(cruiseSpeed, maxSpeed, (this.throttle - 0.5) / 0.5);
    }
    if (this.afterburner) {
      targetSpeed = maxSpeed * afterburnerMultiplier;
    } else if (this.airbrake) {
      targetSpeed = Math.min(targetSpeed, minSpeed + (cruiseSpeed - minSpeed) * 0.35);
    }

    const accelRate = this.afterburner
      ? acceleration * 1.45
      : this.airbrake
        ? acceleration * 1.35
        : acceleration * 0.7;
    const speedDiff = targetSpeed - this.speed;
    const thrustDelta = THREE.MathUtils.clamp(
      speedDiff * 1.65 * stepDt,
      -accelRate * stepDt,
      accelRate * stepDt
    );
    this.speed += thrustDelta;

    // Gravity influence on dive/climb + turning induced drag
    this.speed += -_forward.y * 26.0 * stepDt;
    this.speed -= Math.abs(this.pitchVel) * 4.5 * stepDt;
    this.speed = THREE.MathUtils.clamp(
      this.speed,
      minSpeed,
      maxSpeed * afterburnerMultiplier * 1.08
    );
    this.mach = this.speed / 340;

    // Smooth angular response
    const angResponse = 1 - Math.exp(-9.5 * stepDt);
    this.pitchVel = THREE.MathUtils.lerp(this.pitchVel, pitchIn * pitchRate, angResponse);
    this.rollVel = THREE.MathUtils.lerp(this.rollVel, rollIn * rollRate, angResponse);
    this.yawVel = THREE.MathUtils.lerp(this.yawVel, yawIn * yawRate, angResponse);

    // Local aircraft rotations: +pitch around +X (nose up), +roll right around -Z, +yaw right around -Y
    _qYaw.setFromAxisAngle(LOCAL_Y, -this.yawVel * stepDt);
    _qPitch.setFromAxisAngle(LOCAL_X, this.pitchVel * stepDt);
    _qRoll.setFromAxisAngle(LOCAL_Z, -this.rollVel * stepDt);
    this.quaternion.multiply(_qYaw).multiply(_qPitch).multiply(_qRoll);

    // Bank-induced coordinated turn + gentle auto-leveling
    _forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    _up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();
    const rollRad = computeRollRadians(_forward, _up);
    const horizFactor = Math.max(0, 1 - Math.abs(_forward.y) * 0.85);

    const bankTurnRate = -Math.sin(rollRad) * 0.55 * horizFactor;
    if (Math.abs(bankTurnRate) > 1e-5) {
      _qWorldTurn.setFromAxisAngle(WORLD_UP, bankTurnRate * stepDt);
      this.quaternion.premultiply(_qWorldTurn);
    }

    if (this.autoLevel && Math.abs(rollIn) < 0.05 && Math.abs(rollRad) < 1.4) {
      const maxLevelStep = rollRate * 0.45 * stepDt;
      const levelAngle = THREE.MathUtils.clamp(
        rollRad * 1.35 * horizFactor * stepDt,
        -maxLevelStep,
        maxLevelStep
      );
      _qLevel.setFromAxisAngle(LOCAL_Z, levelAngle);
      this.quaternion.multiply(_qLevel);
    }

    // Integrate velocity & position
    _forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    this.velocity.copy(_forward).multiplyScalar(this.speed);
    this.position.addScaledVector(this.velocity, stepDt);

    // Soft world-boundary turnback & clamp at worldRadius
    const distXZ = Math.hypot(this.position.x, this.position.z);
    const softStart = Math.max(100, this.worldRadius - 180);
    if (distXZ > softStart) {
      const inwardX = -this.position.x / distXZ;
      const inwardZ = -this.position.z / distXZ;
      const fwdHorizLen = Math.hypot(_forward.x, _forward.z);
      if (fwdHorizLen > 0.05) {
        const fx = _forward.x / fwdHorizLen;
        const fz = _forward.z / fwdHorizLen;
        const dotInward = fx * inwardX + fz * inwardZ;
        if (dotInward < 0.88) {
          const crossY = fz * inwardX - fx * inwardZ;
          const turnSign = Math.abs(crossY) < 0.05 ? 1 : Math.sign(crossY);
          const strength = THREE.MathUtils.clamp((distXZ - softStart) / 180, 0, 1.5);
          _qWorldTurn.setFromAxisAngle(WORLD_UP, turnSign * 1.85 * strength * stepDt);
          this.quaternion.premultiply(_qWorldTurn);
        }
      }
      if (distXZ > this.worldRadius) {
        const clampScale = this.worldRadius / distXZ;
        this.position.x *= clampScale;
        this.position.z *= clampScale;
      }
    }

    // Gentle altitude ceiling
    if (this.position.y > 1350) {
      this.position.y = 1350;
      if (_forward.y > 0.05) {
        _qPitch.setFromAxisAngle(LOCAL_X, -0.6 * stepDt);
        this.quaternion.multiply(_qPitch);
      }
    }

    this.quaternion.normalize();
    _forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    this.velocity.copy(_forward).multiplyScalar(this.speed);

    // Terrain & water collision check
    const groundY = this._sampleGroundHeight(this.position.x, this.position.z);
    if (this.position.y < groundY + 2.2) {
      const verticalImpact = this.velocity.y;
      const steepImpact = verticalImpact < -28 || (_forward.y < -0.45 && this.speed > 100);
      const heading = Math.atan2(_forward.x, -_forward.z);

      if (steepImpact) {
        this.crashed = true;
        this.crashTimer = 1.5;
        this.position.y = groundY + 48;
        this.quaternion.setFromAxisAngle(WORLD_UP, -heading);
        _qTemp.setFromAxisAngle(LOCAL_X, 0.14);
        this.quaternion.multiply(_qTemp).normalize();
        this.pitchVel = 0;
        this.rollVel = 0;
        this.yawVel = 0;
        this.speed = Math.max(cruiseSpeed * 0.8, minSpeed + 25);
        this.mach = this.speed / 340;
      } else {
        // Gentle belly skim or runway touch-and-go
        this.position.y = groundY + 2.5;
        if (_forward.y < 0.04) {
          _qTemp.setFromAxisAngle(WORLD_UP, -heading);
          _qLevel.setFromAxisAngle(LOCAL_X, 0.06);
          _qTemp.multiply(_qLevel).normalize();
          this.quaternion.slerp(_qTemp, 0.45).normalize();
        }
        this.speed = Math.max(minSpeed, this.speed * 0.97);
        this.mach = this.speed / 340;
      }

      _forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
      this.velocity.copy(_forward).multiplyScalar(this.speed);
      if (!steepImpact && this.velocity.y < 0) {
        this.velocity.y = 0;
      }
    }

    // Compute smoothed G-force
    _up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();
    const accelX = (this.velocity.x - _prevVelocity.x) / stepDt;
    const accelY = (this.velocity.y - _prevVelocity.y) / stepDt + 9.81;
    const accelZ = (this.velocity.z - _prevVelocity.z) / stepDt;
    const rawG = (accelX * _up.x + accelY * _up.y + accelZ * _up.z) / 9.81;
    const clampedG = THREE.MathUtils.clamp(Number.isFinite(rawG) ? rawG : 1, -4, 11);
    this.gForce = THREE.MathUtils.lerp(this.gForce, clampedG, 1 - Math.exp(-8 * stepDt));

    // Animate control surfaces smoothly
    if (controlSurfaces) {
      const surfLerp = 1 - Math.exp(-12 * stepDt);
      const aileronDeflect = rollIn * 0.42;
      const elevDeflect = -pitchIn * 0.36;
      const elevRollMix = rollIn * 0.14;
      const rudderDeflect = yawIn * 0.38 + rollIn * 0.1;

      if (controlSurfaces.aileronL) {
        controlSurfaces.aileronL.rotation.x = THREE.MathUtils.lerp(
          controlSurfaces.aileronL.rotation.x,
          aileronDeflect,
          surfLerp
        );
      }
      if (controlSurfaces.aileronR) {
        controlSurfaces.aileronR.rotation.x = THREE.MathUtils.lerp(
          controlSurfaces.aileronR.rotation.x,
          -aileronDeflect,
          surfLerp
        );
      }
      if (controlSurfaces.elevatorL) {
        controlSurfaces.elevatorL.rotation.x = THREE.MathUtils.lerp(
          controlSurfaces.elevatorL.rotation.x,
          elevDeflect + elevRollMix,
          surfLerp
        );
      }
      if (controlSurfaces.elevatorR) {
        controlSurfaces.elevatorR.rotation.x = THREE.MathUtils.lerp(
          controlSurfaces.elevatorR.rotation.x,
          elevDeflect - elevRollMix,
          surfLerp
        );
      }
      if (controlSurfaces.rudderL) {
        controlSurfaces.rudderL.rotation.y = THREE.MathUtils.lerp(
          controlSurfaces.rudderL.rotation.y,
          rudderDeflect,
          surfLerp
        );
      }
      if (controlSurfaces.rudderR) {
        controlSurfaces.rudderR.rotation.y = THREE.MathUtils.lerp(
          controlSurfaces.rudderR.rotation.y,
          rudderDeflect,
          surfLerp
        );
      }
    }

    this._updateTelemetry(groundY);
    return this._syncState();
  }

  /**
   * Return current flight telemetry snapshot.
   */
  getState() {
    return this._syncState();
  }
}
