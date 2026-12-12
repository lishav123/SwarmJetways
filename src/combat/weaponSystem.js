import * as THREE from 'three';

export const MISSILE_DAMAGE = 20;
export const GUN_DAMAGE = 5;
export const FLARE_SPOOF_RANGE = 115;

const MAX_SMOKE_PUFFS = 320;
const MAX_SPARKS = 180;
const MAX_DEBRIS = 180;
const MAX_FLARES = 72;

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);
const LOCAL_RIGHT = new THREE.Vector3(1, 0, 0);

const _segVec = new THREE.Vector3();
const _ptVec = new THREE.Vector3();
const _closestPt = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _aimPoint = new THREE.Vector3();
const _desiredDir = new THREE.Vector3();
const _turnAxis = new THREE.Vector3();
const _rotQuat = new THREE.Quaternion();
const _nozzleWorld = new THREE.Vector3();
const _smokeVel = new THREE.Vector3();
const _zeroVec = new THREE.Vector3();
const _colorTemp = new THREE.Color();

/**
 * Recursively tags an Object3D subtree so Wavefront OBJ exporters skip transient combat VFX.
 * @param {THREE.Object3D} obj
 * @returns {THREE.Object3D}
 */
export function markExcludeFromObj(obj) {
  if (!obj) return obj;
  obj.userData.excludeFromObj = true;
  if (typeof obj.traverse === 'function') {
    obj.traverse((child) => {
      child.userData.excludeFromObj = true;
    });
  }
  return obj;
}

/**
 * Swept closest-point-on-segment distance squared between segment [a, b] and point p.
 */
function segmentPointClosest(a, b, p, outClosest) {
  _segVec.subVectors(b, a);
  const lenSq = _segVec.lengthSq();
  if (lenSq < 1e-6) {
    outClosest.copy(a);
    return a.distanceToSquared(p);
  }
  _ptVec.subVectors(p, a);
  const t = THREE.MathUtils.clamp(_ptVec.dot(_segVec) / lenSq, 0, 1);
  outClosest.copy(a).addScaledVector(_segVec, t);
  return outClosest.distanceToSquared(p);
}

/**
 * Manages air-to-air homing missiles, autocannon tracers, countermeasure flares,
 * volumetric smoke trails (with Nano Banana sprite texture support), and multi-stage BOOM explosions.
 */
export class WeaponSystem {
  /**
   * @param {THREE.Scene | null} scene
   * @param {object} [callbacks]
   * @param {THREE.Texture | null} [callbacks.smokeTexture]
   * @param {(info: { position: THREE.Vector3, scale: number }) => void} [callbacks.onExplosion]
   * @param {(info: object) => void} [callbacks.onHit]
   * @param {(info: object) => void} [callbacks.onMissileLaunch]
   * @param {(info: object) => void} [callbacks.onGunFire]
   * @param {(info: object) => void} [callbacks.onFlareDeploy]
   * @param {(info: object) => void} [callbacks.onMissileSpoofed]
   */
  constructor(
    scene,
    {
      smokeTexture = null,
      onExplosion,
      onHit,
      onMissileLaunch,
      onGunFire,
      onFlareDeploy,
      onMissileSpoofed,
    } = {}
  ) {
    this.scene = scene || null;
    this.smokeTexture = smokeTexture || null;
    this.onExplosion = typeof onExplosion === 'function' ? onExplosion : null;
    this.onHit = typeof onHit === 'function' ? onHit : null;
    this.onMissileLaunch = typeof onMissileLaunch === 'function' ? onMissileLaunch : null;
    this.onGunFire = typeof onGunFire === 'function' ? onGunFire : null;
    this.onFlareDeploy = typeof onFlareDeploy === 'function' ? onFlareDeploy : null;
    this.onMissileSpoofed = typeof onMissileSpoofed === 'function' ? onMissileSpoofed : null;

    this.root = new THREE.Group();
    this.root.name = 'Combat_WeaponSystem_Root';
    markExcludeFromObj(this.root);
    if (this.scene) {
      this.scene.add(this.root);
    }

    this._nextMissileSeq = 1;
    this._nextFlareSeq = 1;
    this.missiles = [];
    this.bullets = [];
    this.flares = [];
    this.smokePuffs = [];
    this.explosions = [];
    this.sparks = [];
    this.debris = [];
    this.muzzleFlashes = [];

    this._initSharedAssets();
  }

  /**
   * Attach or replace the volumetric smoke/fire sprite texture (e.g., Nano Banana smoke_fire_puff.png).
   * Pass null to fall back gracefully to smooth geometric puffs.
   * @param {THREE.Texture | null} tex
   */
  setSmokeTexture(tex) {
    this.smokeTexture = tex || null;
  }

  _initSharedAssets() {
    // Missile shared geometries & materials (nose -Z, tail +Z)
    this._missileNoseGeo = new THREE.ConeGeometry(0.16, 0.68, 12);
    this._missileNoseGeo.rotateX(-Math.PI / 2);
    this._missileNoseGeo.translate(0, 0, -1.78);

    this._missileBodyGeo = new THREE.CylinderGeometry(0.16, 0.16, 2.8, 12);
    this._missileBodyGeo.rotateX(Math.PI / 2);
    this._missileBodyGeo.translate(0, 0, -0.05);

    this._missileBandGeo = new THREE.CylinderGeometry(0.168, 0.168, 0.22, 12);
    this._missileBandGeo.rotateX(Math.PI / 2);

    this._missileCanardGeo = new THREE.BoxGeometry(0.76, 0.028, 0.34);
    this._missileTailFinGeo = new THREE.BoxGeometry(1.06, 0.032, 0.48);

    this._missileNozzleGeo = new THREE.CylinderGeometry(0.12, 0.16, 0.24, 10);
    this._missileNozzleGeo.rotateX(Math.PI / 2);
    this._missileNozzleGeo.translate(0, 0, 1.44);

    this._plumeOuterGeo = new THREE.ConeGeometry(0.36, 3.6, 10, 1, true);
    this._plumeOuterGeo.rotateX(Math.PI / 2);
    this._plumeOuterGeo.translate(0, 0, 1.8);

    this._plumeCoreGeo = new THREE.ConeGeometry(0.19, 2.0, 8, 1, true);
    this._plumeCoreGeo.rotateX(Math.PI / 2);
    this._plumeCoreGeo.translate(0, 0, 1.0);

    this._plumeHaloGeo = new THREE.SphereGeometry(0.48, 8, 6);

    this._missileBodyMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.32,
      roughness: 0.36,
    });
    this._missileSeekerMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.65,
      roughness: 0.25,
    });
    this._missileWarheadBandMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      metalness: 0.2,
      roughness: 0.4,
    });
    this._missileFinMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.45,
      roughness: 0.42,
    });
    this._missileBlueBandMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.65,
      metalness: 0.3,
      roughness: 0.3,
    });
    this._missileRedBandMat = new THREE.MeshStandardMaterial({
      color: 0xff4d2e,
      emissive: 0xdc2626,
      emissiveIntensity: 0.65,
      metalness: 0.3,
      roughness: 0.3,
    });

    // Tracer & VFX shared geometries
    this._tracerGeo = new THREE.CylinderGeometry(0.11, 0.11, 6.2, 6);
    this._tracerGeo.rotateX(Math.PI / 2);

    this._tracerBlueMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this._tracerRedMat = new THREE.MeshBasicMaterial({
      color: 0xff6b35,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this._muzzleGeo = new THREE.SphereGeometry(1, 10, 8);
    // Smooth high-segment fallback sphere when sprite smokeTexture is unavailable
    this._smokeGeo = new THREE.SphereGeometry(1, 14, 10);
    this._fireballGeo = new THREE.SphereGeometry(1, 14, 10);
    this._coreFlashGeo = new THREE.SphereGeometry(1, 14, 12);
    this._shockwaveGeo = new THREE.TorusGeometry(1, 0.085, 8, 32);
    this._debrisGeo = new THREE.BoxGeometry(0.46, 0.22, 1.45);
    this._debrisWingGeo = new THREE.BoxGeometry(0.92, 0.1, 1.15);
    this._sparkGeo = new THREE.BoxGeometry(0.16, 0.16, 1.1);
    this._flareCoreGeo = new THREE.SphereGeometry(0.48, 8, 6);
    this._flareHaloGeo = new THREE.SphereGeometry(1.55, 10, 8);
  }

  _createMissileMesh(team) {
    const group = new THREE.Group();
    group.name = `Missile_${team}_${this._nextMissileSeq}`;

    const body = new THREE.Mesh(this._missileBodyGeo, this._missileBodyMat);
    const nose = new THREE.Mesh(this._missileNoseGeo, this._missileSeekerMat);
    const nozzle = new THREE.Mesh(this._missileNozzleGeo, this._missileFinMat);

    const warheadBand = new THREE.Mesh(this._missileBandGeo, this._missileWarheadBandMat);
    warheadBand.position.set(0, 0, -0.95);

    const teamBandMat = team === 'red' ? this._missileRedBandMat : this._missileBlueBandMat;
    const teamBand = new THREE.Mesh(this._missileBandGeo, teamBandMat);
    teamBand.position.set(0, 0, 0.48);

    group.add(body, nose, nozzle, warheadBand, teamBand);

    for (const angle of [Math.PI * 0.25, -Math.PI * 0.25]) {
      const canard = new THREE.Mesh(this._missileCanardGeo, this._missileFinMat);
      canard.position.set(0, 0, -1.08);
      canard.rotation.z = angle;
      group.add(canard);
    }

    for (const angle of [Math.PI * 0.25, -Math.PI * 0.25]) {
      const fin = new THREE.Mesh(this._missileTailFinGeo, this._missileFinMat);
      fin.position.set(0, 0, 1.05);
      fin.rotation.z = angle;
      group.add(fin);
    }

    const plumeGroup = new THREE.Group();
    plumeGroup.position.set(0, 0, 1.52);

    const plumeOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff7b1c,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const plumeCoreMat = new THREE.MeshBasicMaterial({
      color: 0xfff7cc,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const plumeHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffaa33,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const plumeOuter = new THREE.Mesh(this._plumeOuterGeo, plumeOuterMat);
    const plumeCore = new THREE.Mesh(this._plumeCoreGeo, plumeCoreMat);
    const plumeHalo = new THREE.Mesh(this._plumeHaloGeo, plumeHaloMat);
    plumeGroup.add(plumeOuter, plumeCore, plumeHalo);
    group.add(plumeGroup);

    group.scale.setScalar(1.25);
    markExcludeFromObj(group);

    return {
      group,
      plumeGroup,
      plumeOuterMat,
      plumeCoreMat,
      plumeHaloMat,
    };
  }

  /**
   * Launch an air-to-air homing missile.
   * @param {object} options
   * @returns {{ id: string, shooterId: string, shooterCallsign: string, shooterTeam: string, team: string, targetId: string | null, wasLocked: boolean }}
   */
  fireMissile({
    shooterId = 'player',
    shooterCallsign = 'PLAYER',
    team = 'blue',
    shooterTeam = null,
    origin,
    quaternion,
    initialSpeed = 160,
    target = null,
    targetId = null,
    wasLocked = undefined,
    damage = MISSILE_DAMAGE,
  } = {}) {
    const resolvedTeam = shooterTeam || team || 'blue';
    const safeOrigin = origin
      ? new THREE.Vector3(origin.x, origin.y, origin.z)
      : new THREE.Vector3();
    const safeQuat = quaternion
      ? new THREE.Quaternion(quaternion.x, quaternion.y, quaternion.z, quaternion.w).normalize()
      : new THREE.Quaternion();

    _forward.copy(LOCAL_FORWARD).applyQuaternion(safeQuat).normalize();
    _up.copy(WORLD_UP).applyQuaternion(safeQuat).normalize();

    const speed = Math.max(85, Number.isFinite(initialSpeed) ? initialSpeed : 160);
    const velocity = _forward.clone().multiplyScalar(speed);
    velocity.addScaledVector(_up, -6.5); // initial pylon release drop impulse

    let targetRef = null;
    let resolvedTargetId = targetId;
    if (target) {
      if (target instanceof THREE.Vector3) {
        targetRef = { position: target.clone(), velocity: new THREE.Vector3(), alive: true };
      } else if (target.position) {
        targetRef = target;
        resolvedTargetId = resolvedTargetId ?? target.id ?? null;
      }
    }

    const isLockedShot = wasLocked !== undefined ? Boolean(wasLocked) : Boolean(targetRef);

    const missileId = `msl-${this._nextMissileSeq++}`;
    const visual = this._createMissileMesh(resolvedTeam);
    visual.group.position.copy(safeOrigin);
    visual.group.quaternion.copy(safeQuat);
    visual.plumeGroup.scale.set(0.4, 0.4, 0.25);
    this.root.add(visual.group);

    const missile = {
      id: missileId,
      shooterId,
      shooterCallsign,
      shooterTeam: resolvedTeam,
      team: resolvedTeam,
      target: targetRef,
      targetId: resolvedTargetId,
      wasLocked: isLockedShot,
      spoofed: false,
      spoofedTargetId: null,
      spoofedTeam: null,
      damage: Number.isFinite(damage) ? damage : MISSILE_DAMAGE,
      position: safeOrigin.clone(),
      prevPosition: safeOrigin.clone(),
      quaternion: safeQuat,
      velocity,
      speed,
      maxSpeed: 530,
      boostAccel: 430,
      maxTurnRate: 3.45,
      igniteDelay: 0.16,
      burnDuration: 7.4,
      maxLifetime: 9.0,
      age: 0,
      smokeAccum: 0,
      lostLock: false,
      alive: true,
      visual,
    };

    this.missiles.push(missile);

    this.onMissileLaunch?.({
      missileId,
      shooterId,
      shooterCallsign,
      shooterTeam: resolvedTeam,
      team: resolvedTeam,
      targetId: resolvedTargetId,
      wasLocked: isLockedShot,
      origin: safeOrigin.clone(),
    });

    return {
      id: missileId,
      shooterId,
      shooterCallsign,
      shooterTeam: resolvedTeam,
      team: resolvedTeam,
      targetId: resolvedTargetId,
      wasLocked: isLockedShot,
    };
  }

  /**
   * Fire an autocannon tracer round with brief muzzle flash.
   */
  fireBullet({
    shooterId = 'player',
    shooterCallsign = 'PLAYER',
    team = 'blue',
    shooterTeam = null,
    origin,
    direction,
    speed = 960,
    damage = GUN_DAMAGE,
    muzzleFlash = true,
  } = {}) {
    const resolvedTeam = shooterTeam || team || 'blue';
    const safeOrigin = origin
      ? new THREE.Vector3(origin.x, origin.y, origin.z)
      : new THREE.Vector3();
    const safeDir = direction
      ? new THREE.Vector3(direction.x, direction.y, direction.z).normalize()
      : new THREE.Vector3(0, 0, -1);

    const mat = resolvedTeam === 'red' ? this._tracerRedMat : this._tracerBlueMat;
    const mesh = new THREE.Mesh(this._tracerGeo, mat);
    mesh.name = `Tracer_${resolvedTeam}`;
    mesh.position.copy(safeOrigin);
    mesh.quaternion.setFromUnitVectors(LOCAL_FORWARD, safeDir);
    markExcludeFromObj(mesh);
    this.root.add(mesh);

    const bulletSpeed = Math.max(300, Number.isFinite(speed) ? speed : 960);
    const bullet = {
      shooterId,
      shooterCallsign,
      shooterTeam: resolvedTeam,
      team: resolvedTeam,
      damage: Number.isFinite(damage) ? damage : GUN_DAMAGE,
      position: safeOrigin.clone(),
      prevPosition: safeOrigin.clone(),
      velocity: safeDir.clone().multiplyScalar(bulletSpeed),
      age: 0,
      maxLifetime: 1.45,
      mesh,
    };
    this.bullets.push(bullet);

    if (muzzleFlash) {
      this._spawnMuzzleFlash(safeOrigin, resolvedTeam);
    }

    this.onGunFire?.({
      shooterId,
      shooterCallsign,
      shooterTeam: resolvedTeam,
      team: resolvedTeam,
      origin: safeOrigin.clone(),
      direction: safeDir.clone(),
    });
  }

  /**
   * Release 6 bright glowing countermeasure flare decoys with smoke trails that can spoof/divert
   * incoming homing missiles within ~115m.
   * @param {object} options
   * @returns {{ count: number, shooterId: string, team: string, flareIds: string[] }}
   */
  deployFlares({
    origin,
    velocity = null,
    quaternion = null,
    team = 'blue',
    shooterId = 'player',
    shooterCallsign = 'APEX-01',
    count = 6,
  } = {}) {
    const safeOrigin = origin
      ? new THREE.Vector3(origin.x, origin.y, origin.z)
      : new THREE.Vector3();

    const baseVel = velocity
      ? new THREE.Vector3(velocity.x, velocity.y, velocity.z)
      : new THREE.Vector3(0, 0, -120);

    if (quaternion) {
      _rotQuat.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w).normalize();
      _forward.copy(LOCAL_FORWARD).applyQuaternion(_rotQuat).normalize();
      _up.copy(WORLD_UP).applyQuaternion(_rotQuat).normalize();
      _right.copy(LOCAL_RIGHT).applyQuaternion(_rotQuat).normalize();
    } else if (baseVel.lengthSq() > 1) {
      _forward.copy(baseVel).normalize();
      _right.crossVectors(_forward, WORLD_UP);
      if (_right.lengthSq() < 1e-4) _right.set(1, 0, 0);
      else _right.normalize();
      _up.crossVectors(_right, _forward).normalize();
    } else {
      _forward.copy(LOCAL_FORWARD);
      _right.copy(LOCAL_RIGHT);
      _up.copy(WORLD_UP);
    }

    const total = Math.max(1, Math.min(12, Math.round(count)));
    const flareIds = [];

    for (let i = 0; i < total; i++) {
      if (this.flares.length >= MAX_FLARES) {
        this._removeFlare(0);
      }

      const side = i % 2 === 0 ? -1 : 1;
      const tier = Math.floor(i / 2);
      const flareId = `flare-${this._nextFlareSeq++}`;

      const flarePos = safeOrigin
        .clone()
        .addScaledVector(_right, side * (2.2 + tier * 0.45))
        .addScaledVector(_up, -1.1 - tier * 0.35)
        .addScaledVector(_forward, -2.8 - tier * 0.9);

      const flareVel = baseVel
        .clone()
        .multiplyScalar(0.72)
        .addScaledVector(_right, side * (26 + tier * 9 + (Math.random() - 0.5) * 6))
        .addScaledVector(_up, -15 - tier * 6 + (Math.random() - 0.5) * 5)
        .addScaledVector(_forward, -22 - tier * 7);

      const group = new THREE.Group();
      group.name = `Countermeasure_Flare_${team}_${flareId}`;
      group.position.copy(flarePos);

      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xfffbeb,
        transparent: true,
        opacity: 1.0,
      });
      const coreMesh = new THREE.Mesh(this._flareCoreGeo, coreMat);
      group.add(coreMesh);

      let haloNode;
      let haloMat;
      if (this.smokeTexture) {
        haloMat = new THREE.SpriteMaterial({
          map: this.smokeTexture,
          color: 0xffb703,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          rotation: Math.random() * Math.PI * 2,
        });
        haloNode = new THREE.Sprite(haloMat);
        haloNode.scale.setScalar(7.2);
      } else {
        haloMat = new THREE.MeshBasicMaterial({
          color: 0xffb703,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        haloNode = new THREE.Mesh(this._flareHaloGeo, haloMat);
        haloNode.scale.setScalar(1.35);
      }
      group.add(haloNode);

      markExcludeFromObj(group);
      this.root.add(group);

      const flare = {
        id: flareId,
        shooterId,
        shooterCallsign,
        team,
        position: flarePos,
        velocity: flareVel,
        alive: true,
        age: 0,
        burnDuration: 2.75 + Math.random() * 0.45,
        maxLifetime: 3.15,
        smokeAccum: 0,
        group,
        coreMat,
        haloNode,
        haloMat,
        isSpriteHalo: Boolean(this.smokeTexture),
      };

      this.flares.push(flare);
      flareIds.push(flareId);
    }

    this.onFlareDeploy?.({
      shooterId,
      shooterCallsign,
      team,
      origin: safeOrigin.clone(),
      count: total,
    });

    return {
      count: total,
      shooterId,
      team,
      flareIds,
    };
  }

  _removeFlare(index) {
    const flare = this.flares[index];
    if (!flare) return;
    flare.alive = false;
    this.root.remove(flare.group);
    flare.coreMat.dispose();
    flare.haloMat.dispose();
    this.flares.splice(index, 1);
  }

  _spawnMuzzleFlash(position, team) {
    const mat = new THREE.MeshBasicMaterial({
      color: team === 'red' ? 0xff8c42 : 0xfef08a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this._muzzleGeo, mat);
    mesh.position.copy(position);
    mesh.scale.setScalar(1.35);
    markExcludeFromObj(mesh);
    this.root.add(mesh);

    this.muzzleFlashes.push({
      mesh,
      mat,
      age: 0,
      duration: 0.065,
    });
  }

  _spawnHitSparks(position, team) {
    const count = 7;
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= MAX_SPARKS) {
        const oldest = this.sparks.shift();
        this.root.remove(oldest.mesh);
        oldest.mat.dispose();
      }
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xfff3b0 : team === 'red' ? 0xff6b35 : 0x38bdf8,
        transparent: true,
        opacity: 1.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this._sparkGeo, mat);
      mesh.position.copy(position);
      const dir = new THREE.Vector3(
        Math.random() * 2 - 1,
        Math.random() * 2 - 0.6,
        Math.random() * 2 - 1
      ).normalize();
      mesh.quaternion.setFromUnitVectors(LOCAL_FORWARD, dir);
      markExcludeFromObj(mesh);
      this.root.add(mesh);

      this.sparks.push({
        mesh,
        mat,
        velocity: dir.multiplyScalar(34 + Math.random() * 48),
        age: 0,
        duration: 0.25 + Math.random() * 0.2,
      });
    }
  }

  /**
   * Spawn a pooled volumetric smoke/fire puff.
   * Uses soft Nano Banana sprite texture when available, with smooth sphere mesh fallback.
   */
  spawnSmokePuff(
    position,
    velocity = null,
    {
      startScale = 0.85,
      endScale = 4.6,
      duration = 1.15,
      opacity = 0.48,
      color = 0xdbe2ea,
      endColor = 0x94a3b8,
      additive = false,
      spin = null,
    } = {}
  ) {
    if (this.smokePuffs.length >= MAX_SMOKE_PUFFS) {
      const oldest = this.smokePuffs.shift();
      this.root.remove(oldest.mesh);
      oldest.mat.dispose();
    }

    const useSprite = Boolean(this.smokeTexture);
    let node;
    let mat;

    if (useSprite) {
      mat = new THREE.SpriteMaterial({
        map: this.smokeTexture,
        color,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        rotation: Math.random() * Math.PI * 2,
      });
      node = new THREE.Sprite(mat);
      node.position.copy(position);
      node.scale.setScalar(startScale * 2.25);
    } else {
      mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      node = new THREE.Mesh(this._smokeGeo, mat);
      node.position.copy(position);
      node.scale.setScalar(startScale);
      node.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    }

    markExcludeFromObj(node);
    this.root.add(node);

    const vel = velocity
      ? new THREE.Vector3(velocity.x, velocity.y, velocity.z)
      : new THREE.Vector3(
          (Math.random() - 0.5) * 4,
          1.2 + Math.random() * 2.5,
          (Math.random() - 0.5) * 4
        );

    const scaleMultiplier = useSprite ? 2.25 : 1.0;

    this.smokePuffs.push({
      mesh: node,
      mat,
      isSprite: useSprite,
      spin: spin ?? (Math.random() - 0.5) * 1.4,
      velocity: vel,
      startScale: startScale * scaleMultiplier,
      endScale: endScale * scaleMultiplier,
      startOpacity: opacity,
      startColor: new THREE.Color(color),
      endColor: new THREE.Color(endColor),
      age: 0,
      duration,
    });
  }

  /**
   * Spawn a dramatic multi-stage BOOM explosion:
   * bright core flash + multi-layered volumetric fireball sprites/meshes +
   * expanding 3D shockwave rings + billowing smoke cloud + fiery spinning wreckage chunks.
   * @param {THREE.Vector3 | { x: number, y: number, z: number }} position
   * @param {number} [scale=1.0]
   * @param {{ silent?: boolean }} [options]
   */
  spawnExplosion(position, scale = 1.0, { silent = false } = {}) {
    const pos = new THREE.Vector3(position.x, position.y, position.z);
    const s = Math.max(0.4, Number.isFinite(scale) ? scale : 1.0);

    const group = new THREE.Group();
    group.name = 'Combat_Explosion_BOOM';
    group.position.copy(pos);

    // 1. Blinding white-orange core flash
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfffbe6,
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(this._coreFlashGeo, coreMat);
    coreMesh.scale.setScalar(2.6 * s);
    group.add(coreMesh);

    // 2. Multi-layered overlapping fireballs (sprite puffs when smokeTexture is loaded, smooth spheres fallback)
    const fireballs = [];
    const fireballColors = [0xffae2b, 0xff5a1f, 0xffc857, 0xef4444];
    const useSpriteFire = Boolean(this.smokeTexture);
    const fireballCount = useSpriteFire ? 4 : 3;

    for (let i = 0; i < fireballCount; i++) {
      let fNode;
      let fMat;
      const offset = new THREE.Vector3(
        (Math.random() - 0.5) * 3.0 * s,
        (Math.random() - 0.3) * 2.5 * s,
        (Math.random() - 0.5) * 3.0 * s
      );

      if (useSpriteFire) {
        fMat = new THREE.SpriteMaterial({
          map: this.smokeTexture,
          color: fireballColors[i % fireballColors.length],
          transparent: true,
          opacity: 0.94,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          rotation: Math.random() * Math.PI * 2,
        });
        fNode = new THREE.Sprite(fMat);
        fNode.position.copy(offset);
        const startR = (4.2 + i * 0.9) * s;
        fNode.scale.setScalar(startR);
        group.add(fNode);
        fireballs.push({
          mesh: fNode,
          mat: fMat,
          isSprite: true,
          spin: (i % 2 === 0 ? 1 : -1) * (0.9 + Math.random() * 0.8),
          drift: offset.clone().multiplyScalar(1.6),
          baseRadius: startR,
          maxRadius: (22 + i * 4.5) * s,
        });
      } else {
        fMat = new THREE.MeshBasicMaterial({
          color: fireballColors[i % fireballColors.length],
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        fNode = new THREE.Mesh(this._fireballGeo, fMat);
        fNode.position.copy(offset);
        fNode.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        fNode.scale.setScalar((1.6 + i * 0.35) * s);
        group.add(fNode);
        fireballs.push({
          mesh: fNode,
          mat: fMat,
          isSprite: false,
          spin: 0,
          drift: offset.clone().multiplyScalar(1.4),
          baseRadius: (1.6 + i * 0.35) * s,
          maxRadius: (9.5 + i * 2.2) * s,
        });
      }
    }

    // 3. Expanding 3D shockwave rings
    const shockwaves = [];
    const ringTilts = [
      new THREE.Euler(Math.PI / 2, 0, 0),
      new THREE.Euler(Math.PI * 0.32, 0.4, 0.35),
    ];
    for (let i = 0; i < ringTilts.length; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: i === 0 ? 0xffedd5 : 0xfdba74,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const rMesh = new THREE.Mesh(this._shockwaveGeo, rMat);
      rMesh.rotation.copy(ringTilts[i]);
      rMesh.scale.setScalar(1.9 * s);
      group.add(rMesh);
      shockwaves.push({
        mesh: rMesh,
        mat: rMat,
        maxRadius: (22 + i * 5) * s,
      });
    }

    // 4. Multi-layered billowing smoke + glowing ember puffs
    const smokeCount = 9;
    for (let i = 0; i < smokeCount; i++) {
      const isEmberCloud = i < 3;
      const smokePos = pos.clone().add(
        new THREE.Vector3(
          (Math.random() - 0.5) * 6 * s,
          (Math.random() - 0.3) * 5 * s,
          (Math.random() - 0.5) * 6 * s
        )
      );
      const smokeVel = new THREE.Vector3(
        (Math.random() - 0.5) * 16 * s,
        4.5 + Math.random() * 13 * s,
        (Math.random() - 0.5) * 16 * s
      );
      this.spawnSmokePuff(smokePos, smokeVel, {
        startScale: (isEmberCloud ? 2.4 : 2.6) * s,
        endScale: (isEmberCloud ? 10.5 : 13.5 + Math.random() * 4) * s,
        duration: (isEmberCloud ? 0.95 : 1.75) + Math.random() * 0.65,
        opacity: isEmberCloud ? 0.72 : 0.68,
        color: isEmberCloud ? 0xf97316 : 0x475569,
        endColor: isEmberCloud ? 0x334155 : 0x0f172a,
        additive: isEmberCloud,
      });
    }

    // 5. Fiery spinning wreckage / debris chunks
    const debrisCount = Math.min(14, Math.round(10 * Math.min(s, 1.5)));
    for (let i = 0; i < debrisCount; i++) {
      if (this.debris.length >= MAX_DEBRIS) {
        const oldest = this.debris.shift();
        this.root.remove(oldest.mesh);
        oldest.mat.dispose();
      }
      const isWreckagePlate = i % 3 === 0;
      const dMat = new THREE.MeshBasicMaterial({
        color: isWreckagePlate ? 0xfb923c : i % 2 === 0 ? 0xfef08a : 0xef4444,
        transparent: true,
        opacity: 1.0,
        blending: isWreckagePlate ? THREE.NormalBlending : THREE.AdditiveBlending,
        depthWrite: false,
      });
      const dMesh = new THREE.Mesh(
        isWreckagePlate ? this._debrisWingGeo : this._debrisGeo,
        dMat
      );
      dMesh.position.copy(pos);
      dMesh.scale.setScalar((0.8 + Math.random() * 0.75) * Math.min(s, 1.4));
      const dir = new THREE.Vector3(
        Math.random() * 2 - 1,
        Math.random() * 1.6 - 0.35,
        Math.random() * 2 - 1
      ).normalize();
      dMesh.quaternion.setFromUnitVectors(LOCAL_FORWARD, dir);
      markExcludeFromObj(dMesh);
      this.root.add(dMesh);

      this.debris.push({
        mesh: dMesh,
        mat: dMat,
        velocity: dir.multiplyScalar((30 + Math.random() * 54) * Math.min(s, 1.4)),
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 16,
          (Math.random() - 0.5) * 16,
          (Math.random() - 0.5) * 16
        ),
        trailTimer: s >= 1.2 ? 0.04 + Math.random() * 0.06 : 99,
        emitTrail: s >= 1.2 && i < 5,
        age: 0,
        duration: 0.95 + Math.random() * 0.55,
      });
    }

    markExcludeFromObj(group);
    this.root.add(group);

    this.explosions.push({
      group,
      coreMesh,
      coreMat,
      fireballs,
      shockwaves,
      scale: s,
      age: 0,
      duration: 1.2,
    });

    if (!silent) {
      this.onExplosion?.({
        position: pos.clone(),
        scale: s,
      });
    }
  }

  _removeMissile(index) {
    const missile = this.missiles[index];
    missile.alive = false;
    this.root.remove(missile.visual.group);
    missile.visual.plumeOuterMat.dispose();
    missile.visual.plumeCoreMat.dispose();
    missile.visual.plumeHaloMat.dispose();
    this.missiles.splice(index, 1);
  }

  _removeBullet(index) {
    const bullet = this.bullets[index];
    this.root.remove(bullet.mesh);
    this.bullets.splice(index, 1);
  }

  /**
   * Step missiles, bullets, countermeasure flares, smoke, fireballs, shockwaves, and debris.
   * @param {number} dt
   * @param {Array<object>} [targets] Active targets ({ id, team, position, velocity, alive, boundingRadius })
   * @param {((x: number, z: number) => number) | null} [getHeightAt]
   */
  update(dt, targets = [], getHeightAt = null) {
    const stepDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.1) : 0.016;
    if (stepDt <= 1e-6) return;

    this._updateFlares(stepDt, getHeightAt);
    this._updateMissiles(stepDt, targets, getHeightAt);
    this._updateBullets(stepDt, targets, getHeightAt);
    this._updateMuzzleFlashes(stepDt);
    this._updateSmokePuffs(stepDt);
    this._updateExplosions(stepDt);
    this._updateSparks(stepDt);
    this._updateDebris(stepDt);
  }

  _updateFlares(dt, getHeightAt) {
    for (let i = this.flares.length - 1; i >= 0; i--) {
      const f = this.flares[i];
      f.age += dt;
      if (f.age >= f.maxLifetime) {
        this._removeFlare(i);
        continue;
      }

      f.velocity.y -= 14.5 * dt;
      f.velocity.multiplyScalar(1 - Math.min(0.95, 1.35 * dt));
      f.position.addScaledVector(f.velocity, dt);
      f.group.position.copy(f.position);

      const burnFrac = THREE.MathUtils.clamp(1 - f.age / f.burnDuration, 0, 1);
      const flicker = 0.85 + Math.sin(f.age * 78 + i * 2.1) * 0.18;
      f.coreMat.opacity = burnFrac;
      f.haloMat.opacity = (f.isSpriteHalo ? 0.92 : 0.72) * burnFrac * flicker;
      const haloScale = (f.isSpriteHalo ? 7.2 : 1.35) * (0.55 + 0.55 * burnFrac) * flicker;
      f.haloNode.scale.setScalar(haloScale);
      if (f.isSpriteHalo) {
        f.haloMat.rotation += dt * 1.8;
      }

      if (burnFrac > 0.05) {
        f.smokeAccum += dt;
        if (f.smokeAccum >= 0.045) {
          f.smokeAccum %= 0.045;
          _smokeVel.set(
            (Math.random() - 0.5) * 4,
            1.8 + Math.random() * 2.5,
            (Math.random() - 0.5) * 4
          );
          this.spawnSmokePuff(f.position, _smokeVel, {
            startScale: 0.65,
            endScale: 3.1,
            duration: 0.9,
            opacity: 0.44 * burnFrac,
            color: 0xfef3c7,
            endColor: 0xcbd5e1,
          });
        }
      }

      if (typeof getHeightAt === 'function') {
        const groundY = getHeightAt(f.position.x, f.position.z);
        if (Number.isFinite(groundY) && f.position.y <= groundY + 0.5) {
          this._removeFlare(i);
        }
      }
    }
  }

  _trySpoofMissileWithFlares(m) {
    if (m.spoofed || m.age < 0.12 || this.flares.length === 0) return false;

    // Don't spoof if already inside terminal impact proximity (< 18m) of locked target
    if (m.target && m.target.alive !== false && m.target.position) {
      const targetDistSq = m.position.distanceToSquared(m.target.position);
      if (targetDistSq < 18 * 18) return false;
    }

    let bestFlare = null;
    let bestDistSq = FLARE_SPOOF_RANGE * FLARE_SPOOF_RANGE;

    for (let j = 0; j < this.flares.length; j++) {
      const flare = this.flares[j];
      if (!flare.alive || flare.age >= flare.burnDuration) continue;
      if (flare.team === m.team) continue;
      const dSq = m.position.distanceToSquared(flare.position);
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestFlare = flare;
      }
    }

    if (!bestFlare) return false;

    const origTargetId = m.targetId;
    m.spoofed = true;
    m.spoofedTargetId = origTargetId;
    m.spoofedTeam = bestFlare.team;
    m.target = bestFlare;
    m.targetId = bestFlare.id;
    m.maxTurnRate = 4.6;

    this.onMissileSpoofed?.({
      missileId: m.id,
      shooterId: m.shooterId,
      targetId: origTargetId,
      flareId: bestFlare.id,
      flareTeam: bestFlare.team,
      position: m.position.clone(),
    });
    return true;
  }

  _updateMissiles(dt, targets, getHeightAt) {
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.age += dt;
      m.prevPosition.copy(m.position);

      if (m.age >= m.maxLifetime) {
        this._removeMissile(i);
        continue;
      }

      if (m.age < m.igniteDelay) {
        // Pylon drop & clear phase before motor ignition
        m.velocity.y -= 9.81 * dt;
        m.position.addScaledVector(m.velocity, dt);
        m.visual.plumeGroup.visible = true;
        m.visual.plumeGroup.scale.set(0.35, 0.35, 0.2);
      } else {
        // Check countermeasure flare seduction
        this._trySpoofMissileWithFlares(m);

        // Homing guidance toward locked target or decoy flare
        if (m.target && m.target.alive !== false && m.target.position && !m.lostLock) {
          _toTarget.subVectors(m.target.position, m.position);
          const dist = _toTarget.length();
          if (dist > 1e-3) {
            _forward.copy(LOCAL_FORWARD).applyQuaternion(m.quaternion).normalize();
            const dotForward = _forward.dot(_toTarget) / dist;

            // Break lock if missile overshoots cleanly past target at medium-long age
            if (!m.spoofed && m.age > 2.2 && dist > 65 && dotForward < -0.45) {
              m.lostLock = true;
            } else {
              const closingSpeed = Math.max(m.speed, 260);
              const leadTime = THREE.MathUtils.clamp(dist / closingSpeed, 0, 2.2);
              const targetVel = m.target.velocity || _zeroVec;
              _aimPoint.copy(m.target.position).addScaledVector(targetVel, leadTime * 0.9);
              _desiredDir.subVectors(_aimPoint, m.position).normalize();

              const cosAng = THREE.MathUtils.clamp(_forward.dot(_desiredDir), -1, 1);
              const ang = Math.acos(cosAng);
              if (ang > 1e-4) {
                _turnAxis.crossVectors(_forward, _desiredDir);
                if (_turnAxis.lengthSq() > 1e-6) {
                  _turnAxis.normalize();
                  const stepAngle = Math.min(ang, m.maxTurnRate * dt);
                  _rotQuat.setFromAxisAngle(_turnAxis, stepAngle);
                  m.quaternion.premultiply(_rotQuat).normalize();
                }
              }
            }
          }
        } else if (m.spoofed) {
          m.lostLock = true;
        }

        // Rocket motor boost & sustain
        const burning = m.age <= m.burnDuration;
        if (burning) {
          m.speed = Math.min(m.maxSpeed, m.speed + m.boostAccel * dt);
          m.visual.plumeGroup.visible = true;
          const flicker = 0.88 + Math.sin(m.age * 92) * 0.16 + Math.cos(m.age * 149) * 0.12;
          const boostBoost = m.age < 1.0 ? 1.25 : 1.0;
          m.visual.plumeGroup.scale.set(
            0.95 * flicker,
            0.95 * flicker,
            1.15 * boostBoost * flicker
          );
          m.visual.plumeOuterMat.opacity = 0.72 + 0.18 * Math.sin(m.age * 70);

          // Emit billowing smoke trail puffs behind rocket nozzle
          m.smokeAccum += dt;
          if (m.smokeAccum >= 0.025) {
            m.smokeAccum %= 0.025;
            _forward.copy(LOCAL_FORWARD).applyQuaternion(m.quaternion).normalize();
            _nozzleWorld.copy(m.position).addScaledVector(_forward, -2.0);
            _smokeVel
              .copy(_forward)
              .multiplyScalar(-18)
              .add(
                _ptVec.set(
                  (Math.random() - 0.5) * 4.5,
                  (Math.random() - 0.5) * 4.5 + 1.2,
                  (Math.random() - 0.5) * 4.5
                )
              );
            this.spawnSmokePuff(_nozzleWorld, _smokeVel, {
              startScale: 0.78,
              endScale: 4.8,
              duration: 1.15,
              opacity: 0.46,
              color: 0xe2e8f0,
              endColor: 0x94a3b8,
            });
          }
        } else {
          m.speed = Math.max(240, m.speed - 38 * dt);
          m.visual.plumeGroup.visible = false;
        }

        _forward.copy(LOCAL_FORWARD).applyQuaternion(m.quaternion).normalize();
        m.velocity.copy(_forward).multiplyScalar(m.speed);
        m.position.addScaledVector(m.velocity, dt);
      }

      m.visual.group.position.copy(m.position);
      m.visual.group.quaternion.copy(m.quaternion);

      // If spoofed onto a flare, detonate harmlessly on the decoy flare
      if (m.spoofed && m.target && m.target.alive && m.target.position) {
        const distFlareSq = segmentPointClosest(m.prevPosition, m.position, m.target.position, _closestPt);
        if (distFlareSq <= 9.5 * 9.5) {
          this.spawnExplosion(_closestPt.clone(), 0.65);
          this._removeMissile(i);
          continue;
        }
      }

      // Proximity / impact check against enemy targets
      let detonated = false;
      for (let tIdx = 0; tIdx < targets.length; tIdx++) {
        const target = targets[tIdx];
        if (!target || target.alive === false || !target.position) continue;
        if (target.id === m.shooterId || target.team === m.team) continue;
        if (m.spoofed && (target.id === m.spoofedTargetId || target.team === m.spoofedTeam)) {
          continue;
        }

        const proxRadius = Math.max(8.5, Math.min(11.5, (target.boundingRadius || 10) * 0.88));
        const distSq = segmentPointClosest(m.prevPosition, m.position, target.position, _closestPt);
        if (distSq <= proxRadius * proxRadius) {
          const hitPos = _closestPt.clone();
          const impactDir =
            m.velocity.lengthSq() > 1e-4
              ? m.velocity.clone().normalize()
              : _forward.copy(LOCAL_FORWARD).applyQuaternion(m.quaternion).normalize().clone();

          this.spawnExplosion(hitPos, 1.15);
          this.onHit?.({
            type: 'missile',
            damage: m.damage,
            target,
            targetId: target.id,
            targetCallsign: target.callsign || target.id || 'TARGET',
            targetTeam: target.team || (m.team === 'blue' ? 'red' : 'blue'),
            shooterId: m.shooterId,
            shooterCallsign: m.shooterCallsign,
            shooterTeam: m.shooterTeam,
            team: m.team,
            position: hitPos,
            impactDir,
            wasLocked: Boolean(m.wasLocked),
          });
          this._removeMissile(i);
          detonated = true;
          break;
        }
      }
      if (detonated) continue;

      // Ground / ocean surface impact check
      if (typeof getHeightAt === 'function') {
        const groundY = getHeightAt(m.position.x, m.position.z);
        if (Number.isFinite(groundY) && m.position.y <= groundY + 0.6) {
          const impactPos = m.position.clone();
          impactPos.y = groundY + 0.6;
          this.spawnExplosion(impactPos, 0.95);
          this._removeMissile(i);
        }
      }
    }
  }

  _updateBullets(dt, targets, getHeightAt) {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.age += dt;
      if (b.age >= b.maxLifetime) {
        this._removeBullet(i);
        continue;
      }

      b.prevPosition.copy(b.position);
      b.position.addScaledVector(b.velocity, dt);
      b.mesh.position.copy(b.position);

      let hit = false;
      for (let tIdx = 0; tIdx < targets.length; tIdx++) {
        const target = targets[tIdx];
        if (!target || target.alive === false || !target.position) continue;
        if (target.id === b.shooterId || target.team === b.team) continue;

        const hitRadius = Math.max(6.4, Math.min(9.8, (target.boundingRadius || 10) * 0.7));
        const distSq = segmentPointClosest(b.prevPosition, b.position, target.position, _closestPt);
        if (distSq <= hitRadius * hitRadius) {
          const hitPos = _closestPt.clone();
          const impactDir = b.velocity.clone().normalize();
          this._spawnHitSparks(hitPos, b.team);
          this.onHit?.({
            type: 'gun',
            damage: b.damage,
            target,
            targetId: target.id,
            targetCallsign: target.callsign || target.id || 'TARGET',
            targetTeam: target.team || (b.team === 'blue' ? 'red' : 'blue'),
            shooterId: b.shooterId,
            shooterCallsign: b.shooterCallsign,
            shooterTeam: b.shooterTeam,
            team: b.team,
            position: hitPos,
            impactDir,
            wasLocked: false,
          });
          this._removeBullet(i);
          hit = true;
          break;
        }
      }
      if (hit) continue;

      if (typeof getHeightAt === 'function') {
        const groundY = getHeightAt(b.position.x, b.position.z);
        if (Number.isFinite(groundY) && b.position.y <= groundY + 0.4) {
          this._spawnHitSparks(b.position, b.team);
          this._removeBullet(i);
        }
      }
    }
  }

  _updateMuzzleFlashes(dt) {
    for (let i = this.muzzleFlashes.length - 1; i >= 0; i--) {
      const f = this.muzzleFlashes[i];
      f.age += dt;
      const t = f.age / f.duration;
      if (t >= 1) {
        this.root.remove(f.mesh);
        f.mat.dispose();
        this.muzzleFlashes.splice(i, 1);
        continue;
      }
      f.mesh.scale.setScalar(1.35 * (1 - t * 0.5));
      f.mat.opacity = 0.9 * (1 - t);
    }
  }

  _updateSmokePuffs(dt) {
    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const p = this.smokePuffs[i];
      p.age += dt;
      const t = p.age / p.duration;
      if (t >= 1) {
        this.root.remove(p.mesh);
        p.mat.dispose();
        this.smokePuffs.splice(i, 1);
        continue;
      }
      p.mesh.position.addScaledVector(p.velocity, dt);
      p.velocity.multiplyScalar(1 - Math.min(0.95, 1.8 * dt));
      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.pow(t, 0.72));
      p.mesh.scale.setScalar(scale);
      if (p.isSprite) {
        p.mat.rotation += p.spin * dt;
      }
      p.mat.opacity = p.startOpacity * Math.pow(1 - t, 1.35);
      _colorTemp.copy(p.startColor).lerp(p.endColor, t);
      p.mat.color.copy(_colorTemp);
    }
  }

  _updateExplosions(dt) {
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i];
      ex.age += dt;
      const t = ex.age / ex.duration;
      if (t >= 1) {
        this.root.remove(ex.group);
        ex.coreMat.dispose();
        for (const f of ex.fireballs) f.mat.dispose();
        for (const sw of ex.shockwaves) sw.mat.dispose();
        this.explosions.splice(i, 1);
        continue;
      }

      // Core white-orange flash
      const coreT = THREE.MathUtils.clamp(ex.age / 0.36, 0, 1);
      if (coreT < 1) {
        ex.coreMesh.visible = true;
        const coreScale = THREE.MathUtils.lerp(
          2.6 * ex.scale,
          8.6 * ex.scale,
          Math.sin(coreT * Math.PI * 0.65)
        );
        ex.coreMesh.scale.setScalar(coreScale);
        ex.coreMat.opacity = Math.pow(1 - coreT, 1.4);
        ex.coreMat.color.setHex(coreT < 0.35 ? 0xfffbe6 : 0xff9e2c);
      } else {
        ex.coreMesh.visible = false;
      }

      // Expanding fireballs
      for (let k = 0; k < ex.fireballs.length; k++) {
        const f = ex.fireballs[k];
        const ease = 1 - Math.pow(1 - t, 2.35);
        const radius = THREE.MathUtils.lerp(f.baseRadius, f.maxRadius, ease);
        f.mesh.scale.setScalar(radius);
        f.mesh.position.addScaledVector(f.drift, dt * 0.55);
        f.mesh.position.y += 4.8 * ex.scale * dt;
        if (f.isSprite) {
          f.mat.rotation += f.spin * dt;
        }
        f.mat.opacity = 0.94 * Math.pow(1 - t, 1.6);
      }

      // Expanding shockwave rings
      const swT = THREE.MathUtils.clamp(ex.age / 0.55, 0, 1);
      for (let k = 0; k < ex.shockwaves.length; k++) {
        const sw = ex.shockwaves[k];
        if (swT >= 1) {
          sw.mesh.visible = false;
          continue;
        }
        const swEase = 1 - Math.pow(1 - swT, 2.2);
        sw.mesh.scale.setScalar(THREE.MathUtils.lerp(1.9 * ex.scale, sw.maxRadius, swEase));
        sw.mat.opacity = 0.88 * Math.pow(1 - swT, 1.5);
      }
    }
  }

  _updateSparks(dt) {
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.age += dt;
      const t = sp.age / sp.duration;
      if (t >= 1) {
        this.root.remove(sp.mesh);
        sp.mat.dispose();
        this.sparks.splice(i, 1);
        continue;
      }
      sp.velocity.y -= 14 * dt;
      sp.mesh.position.addScaledVector(sp.velocity, dt);
      sp.mat.opacity = 1 - t;
    }
  }

  _updateDebris(dt) {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.age += dt;
      const t = d.age / d.duration;
      if (t >= 1) {
        this.root.remove(d.mesh);
        d.mat.dispose();
        this.debris.splice(i, 1);
        continue;
      }
      d.velocity.y -= 18 * dt;
      d.velocity.multiplyScalar(1 - Math.min(0.8, 0.9 * dt));
      d.mesh.position.addScaledVector(d.velocity, dt);
      d.mesh.rotation.x += d.spin.x * dt;
      d.mesh.rotation.y += d.spin.y * dt;
      d.mesh.rotation.z += d.spin.z * dt;
      d.mat.opacity = Math.pow(1 - t, 1.2);

      if (d.emitTrail && d.age < 0.65) {
        d.trailTimer -= dt;
        if (d.trailTimer <= 0) {
          d.trailTimer = 0.085;
          this.spawnSmokePuff(d.mesh.position, _zeroVec, {
            startScale: 0.7,
            endScale: 2.6,
            duration: 0.65,
            opacity: 0.38,
            color: 0xf97316,
            endColor: 0x334155,
          });
        }
      }
    }
  }

  /**
   * Snapshot active missiles for HUD radar and incoming missile alerts.
   */
  getActiveMissiles() {
    return this.missiles.map((m) => ({
      id: m.id,
      shooterId: m.shooterId,
      shooterCallsign: m.shooterCallsign,
      shooterTeam: m.shooterTeam,
      team: m.team,
      targetId: m.targetId,
      wasLocked: m.wasLocked,
      spoofed: m.spoofed,
      position: m.position,
      velocity: m.velocity,
      age: m.age,
      alive: m.alive,
    }));
  }

  /**
   * Snapshot active countermeasure flares.
   */
  getActiveFlares() {
    return this.flares.map((f) => ({
      id: f.id,
      shooterId: f.shooterId,
      team: f.team,
      position: f.position,
      velocity: f.velocity,
      age: f.age,
      alive: f.alive,
    }));
  }

  /**
   * Clear all active projectiles, flares, smoke, and explosion effects (used on match reset).
   */
  clear() {
    while (this.missiles.length > 0) this._removeMissile(this.missiles.length - 1);
    while (this.bullets.length > 0) this._removeBullet(this.bullets.length - 1);
    while (this.flares.length > 0) this._removeFlare(this.flares.length - 1);

    for (const f of this.muzzleFlashes) {
      this.root.remove(f.mesh);
      f.mat.dispose();
    }
    this.muzzleFlashes.length = 0;

    for (const p of this.smokePuffs) {
      this.root.remove(p.mesh);
      p.mat.dispose();
    }
    this.smokePuffs.length = 0;

    for (const ex of this.explosions) {
      this.root.remove(ex.group);
      ex.coreMat.dispose();
      for (const f of ex.fireballs) f.mat.dispose();
      for (const sw of ex.shockwaves) sw.mat.dispose();
    }
    this.explosions.length = 0;

    for (const sp of this.sparks) {
      this.root.remove(sp.mesh);
      sp.mat.dispose();
    }
    this.sparks.length = 0;

    for (const d of this.debris) {
      this.root.remove(d.mesh);
      d.mat.dispose();
    }
    this.debris.length = 0;
  }

  /**
   * Dispose shared geometries/materials and detach from scene.
   */
  dispose() {
    this.clear();
    if (this.scene) {
      this.scene.remove(this.root);
    }
    this._missileNoseGeo.dispose();
    this._missileBodyGeo.dispose();
    this._missileBandGeo.dispose();
    this._missileCanardGeo.dispose();
    this._missileTailFinGeo.dispose();
    this._missileNozzleGeo.dispose();
    this._plumeOuterGeo.dispose();
    this._plumeCoreGeo.dispose();
    this._plumeHaloGeo.dispose();
    this._missileBodyMat.dispose();
    this._missileSeekerMat.dispose();
    this._missileWarheadBandMat.dispose();
    this._missileFinMat.dispose();
    this._missileBlueBandMat.dispose();
    this._missileRedBandMat.dispose();
    this._tracerGeo.dispose();
    this._tracerBlueMat.dispose();
    this._tracerRedMat.dispose();
    this._muzzleGeo.dispose();
    this._smokeGeo.dispose();
    this._fireballGeo.dispose();
    this._coreFlashGeo.dispose();
    this._shockwaveGeo.dispose();
    this._debrisGeo.dispose();
    this._debrisWingGeo.dispose();
    this._sparkGeo.dispose();
    this._flareCoreGeo.dispose();
    this._flareHaloGeo.dispose();
  }
}
