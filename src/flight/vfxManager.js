import * as THREE from 'three';

const TRAIL_POINTS = 64;
const SAMPLE_INTERVAL = 0.022;
const TRAIL_MAX_AGE = 0.95;

const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _tipL = new THREE.Vector3();
const _tipR = new THREE.Vector3();
const _jetRight = new THREE.Vector3();
const _jetQuat = new THREE.Quaternion();
const _jetPos = new THREE.Vector3();
const _segVec = new THREE.Vector3();
const _ptVec = new THREE.Vector3();
const _closestPt = new THREE.Vector3();
const _colorFlash = new THREE.Color(0xa7f3d0);
const _colorCleared = new THREE.Color(0x10b981);

function segmentPointDistanceSq(a, b, p) {
  _segVec.subVectors(b, a);
  const lenSq = _segVec.lengthSq();
  if (lenSq < 1e-6) {
    return a.distanceToSquared(p);
  }
  _ptVec.subVectors(p, a);
  const t = THREE.MathUtils.clamp(_ptVec.dot(_segVec) / lenSq, 0, 1);
  _closestPt.copy(a).addScaledVector(_segVec, t);
  return _closestPt.distanceToSquared(p);
}

function detectExhaustAxis(mesh) {
  const geom = mesh?.geometry;
  if (geom) {
    if (!geom.boundingBox) geom.computeBoundingBox();
    const bb = geom.boundingBox;
    if (bb) {
      const sx = bb.max.x - bb.min.x;
      const sy = bb.max.y - bb.min.y;
      const sz = bb.max.z - bb.min.z;
      if (sz >= sy && sz >= sx) return 'z';
      if (sy >= sx && sy >= sz) return 'y';
      return 'x';
    }
  }
  return 'z';
}

function createContrailRibbon(name) {
  const vertexCount = TRAIL_POINTS * 2;
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);

  const indices = [];
  for (let i = 0; i < TRAIL_POINTS - 1; i += 1) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(colors, 3);
  colAttr.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('color', colAttr);
  geometry.setIndex(indices);

  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.userData.excludeFromObj = true;

  const samples = Array.from({ length: TRAIL_POINTS }, () => ({
    pos: new THREE.Vector3(),
    right: new THREE.Vector3(1, 0, 0),
    age: TRAIL_MAX_AGE + 1,
    strength: 0,
  }));

  return { mesh, geometry, material, posAttr, colAttr, samples };
}

export class VfxManager {
  /**
   * @param {THREE.Scene} scene
   */
  constructor(scene) {
    this.scene = scene;
    this._elapsed = 0;
    this._sampleAccum = 0;

    this._prevJetPos = new THREE.Vector3();
    this._prevJetPosValid = false;

    this._leftRibbon = createContrailRibbon('VFX_Wingtip_Contrail_L');
    this._rightRibbon = createContrailRibbon('VFX_Wingtip_Contrail_R');

    // Transonic Prandtl-Glauert vapor collar shown briefly around Mach 0.96 - 1.07
    const shockGeom = new THREE.ConeGeometry(4.6, 5.2, 24, 1, true);
    shockGeom.rotateX(-Math.PI / 2);
    const shockMat = new THREE.MeshBasicMaterial({
      color: 0xe6f4ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this._shockCone = new THREE.Mesh(shockGeom, shockMat);
    this._shockCone.name = 'VFX_Transonic_Vapor_Cone';
    this._shockCone.visible = false;
    this._shockCone.renderOrder = 5;
    this._shockCone.userData.excludeFromObj = true;

    if (this.scene) {
      this.scene.add(this._leftRibbon.mesh);
      this.scene.add(this._rightRibbon.mesh);
      this.scene.add(this._shockCone);
    }

    this._pulsingRings = [];
  }

  /**
   * Reset wingtip contrails and swept collision state (on jet switch, reset, or teleport).
   */
  resetTrails() {
    this._prevJetPosValid = false;
    this._sampleAccum = 0;
    this._clearRibbon(this._leftRibbon);
    this._clearRibbon(this._rightRibbon);
    this._shockCone.visible = false;
  }

  _clearRibbon(ribbon) {
    for (let i = 0; i < ribbon.samples.length; i += 1) {
      ribbon.samples[i].pos.set(0, 0, 0);
      ribbon.samples[i].right.set(1, 0, 0);
      ribbon.samples[i].age = TRAIL_MAX_AGE + 1;
      ribbon.samples[i].strength = 0;
    }
    ribbon.posAttr.array.fill(0);
    ribbon.colAttr.array.fill(0);
    ribbon.posAttr.needsUpdate = true;
    ribbon.colAttr.needsUpdate = true;
  }

  _updateAfterburners(jetModel, flightState) {
    const afterburners = jetModel?.afterburners;
    if (!Array.isArray(afterburners) || afterburners.length === 0) return;

    const throttle = flightState?.throttle ?? 0.5;
    const isAfterburner = Boolean(flightState?.afterburner);
    const isAirbrake = Boolean(flightState?.airbrake);

    const flicker =
      1 +
      Math.sin(this._elapsed * 58) * 0.1 +
      Math.cos(this._elapsed * 97) * 0.06;

    const power = isAirbrake
      ? 0.18
      : isAfterburner
        ? 1.55 * flicker
        : 0.2 + throttle * 0.72;

    const lengthMult = isAfterburner
      ? (1.55 + Math.sin(this._elapsed * 64) * 0.18)
      : isAirbrake
        ? 0.45
        : 0.55 + throttle * 0.65;
    const radiusMult = isAfterburner
      ? 1.18 + Math.cos(this._elapsed * 53) * 0.08
      : 0.72 + throttle * 0.28;

    for (let i = 0; i < afterburners.length; i += 1) {
      const ab = afterburners[i];
      if (!ab) continue;

      if (!ab.userData._vfxBaseScale) {
        ab.userData._vfxBaseScale = ab.scale.clone();
        ab.userData._vfxAxis = detectExhaustAxis(ab);
      }

      const baseScale = ab.userData._vfxBaseScale;
      const axis = ab.userData._vfxAxis;
      ab.visible = power > 0.1;

      if (axis === 'z') {
        ab.scale.set(
          baseScale.x * radiusMult,
          baseScale.y * radiusMult,
          baseScale.z * lengthMult
        );
      } else if (axis === 'y') {
        ab.scale.set(
          baseScale.x * radiusMult,
          baseScale.y * lengthMult,
          baseScale.z * radiusMult
        );
      } else {
        ab.scale.set(
          baseScale.x * lengthMult,
          baseScale.y * radiusMult,
          baseScale.z * radiusMult
        );
      }

      const opacityTarget = THREE.MathUtils.clamp(
        isAfterburner ? 0.88 * flicker : 0.25 + throttle * 0.48,
        0.08,
        0.95
      );
      const mats = Array.isArray(ab.material)
        ? ab.material
        : ab.material
          ? [ab.material]
          : [];
      for (let m = 0; m < mats.length; m += 1) {
        const mat = mats[m];
        if (!mat) continue;
        if ('opacity' in mat) {
          mat.opacity = opacityTarget;
        }
        if ('emissiveIntensity' in mat) {
          mat.emissiveIntensity = isAfterburner ? 2.4 * flicker : 0.8 + throttle * 0.9;
        }
      }
    }
  }

  _pushRibbonSample(ribbon, pos, right, strength) {
    const { samples } = ribbon;
    for (let i = samples.length - 1; i >= 1; i -= 1) {
      samples[i].pos.copy(samples[i - 1].pos);
      samples[i].right.copy(samples[i - 1].right);
      samples[i].age = samples[i - 1].age;
      samples[i].strength = samples[i - 1].strength;
    }
    samples[0].pos.copy(pos);
    samples[0].right.copy(right);
    samples[0].age = 0;
    samples[0].strength = strength;
  }

  _syncRibbonGeometry(ribbon, dt) {
    const { samples, posAttr, colAttr } = ribbon;
    const posArr = posAttr.array;
    const colArr = colAttr.array;

    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i];
      if (i > 0) {
        s.age += dt;
      }

      const life = THREE.MathUtils.clamp(1 - s.age / TRAIL_MAX_AGE, 0, 1);
      const alpha = life * life * s.strength;
      const halfWidth = 0.24 * alpha;

      _v0.copy(s.pos).addScaledVector(s.right, -halfWidth);
      _v1.copy(s.pos).addScaledVector(s.right, halfWidth);

      const pIdx = i * 6;
      posArr[pIdx] = _v0.x;
      posArr[pIdx + 1] = _v0.y;
      posArr[pIdx + 2] = _v0.z;
      posArr[pIdx + 3] = _v1.x;
      posArr[pIdx + 4] = _v1.y;
      posArr[pIdx + 5] = _v1.z;

      const r = 0.72 * alpha;
      const g = 0.86 * alpha;
      const b = 1.0 * alpha;
      colArr[pIdx] = r;
      colArr[pIdx + 1] = g;
      colArr[pIdx + 2] = b;
      colArr[pIdx + 3] = r;
      colArr[pIdx + 4] = g;
      colArr[pIdx + 5] = b;
    }

    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  _updateContrails(dt, flightState, jetModel) {
    if (!flightState?.position || !flightState?.quaternion) return;

    _jetPos.copy(flightState.position);
    _jetQuat.copy(flightState.quaternion);
    _jetRight.set(1, 0, 0).applyQuaternion(_jetQuat).normalize();

    const offsets = jetModel?.wingtipOffsets;
    if (Array.isArray(offsets) && offsets.length >= 2 && offsets[0] && offsets[1]) {
      _tipL.copy(offsets[0]).applyQuaternion(_jetQuat).add(_jetPos);
      _tipR.copy(offsets[1]).applyQuaternion(_jetQuat).add(_jetPos);
    } else {
      _tipL.set(-6.8, 0, 2.4).applyQuaternion(_jetQuat).add(_jetPos);
      _tipR.set(6.8, 0, 2.4).applyQuaternion(_jetQuat).add(_jetPos);
    }

    const gForce = flightState.gForce ?? 1;
    const speed = flightState.speed ?? 0;
    const afterburner = Boolean(flightState.afterburner);
    const crashed = Boolean(flightState.crashed);

    const gActivity = THREE.MathUtils.clamp((Math.abs(gForce - 1) - 0.45) / 2.8, 0, 1);
    const speedActivity = THREE.MathUtils.clamp((speed - 175) / 170, 0, 1);
    const abBoost = afterburner ? 0.45 : 0;
    const strength = crashed
      ? 0
      : THREE.MathUtils.clamp(gActivity * 0.85 + speedActivity * 0.45 + abBoost, 0, 1);

    // Keep head vertex anchored at live wingtips, and shift historical samples periodically.
    this._sampleAccum += dt;
    if (this._sampleAccum >= SAMPLE_INTERVAL) {
      this._sampleAccum %= SAMPLE_INTERVAL;
      this._pushRibbonSample(this._leftRibbon, _tipL, _jetRight, strength);
      this._pushRibbonSample(this._rightRibbon, _tipR, _jetRight, strength);
    } else {
      this._leftRibbon.samples[0].pos.copy(_tipL);
      this._leftRibbon.samples[0].right.copy(_jetRight);
      this._leftRibbon.samples[0].strength = strength;
      this._rightRibbon.samples[0].pos.copy(_tipR);
      this._rightRibbon.samples[0].right.copy(_jetRight);
      this._rightRibbon.samples[0].strength = strength;
    }

    this._syncRibbonGeometry(this._leftRibbon, dt);
    this._syncRibbonGeometry(this._rightRibbon, dt);

    // Transonic vapor collar near Mach 1
    const mach = flightState.mach ?? speed / 340;
    if (!crashed && mach >= 0.95 && mach <= 1.07) {
      const distFromMach1 = Math.abs(mach - 1.0) / 0.06;
      const coneAlpha = THREE.MathUtils.clamp(1 - distFromMach1, 0, 1) * 0.24;
      this._shockCone.visible = coneAlpha > 0.01;
      this._shockCone.material.opacity = coneAlpha;
      this._shockCone.position.copy(_jetPos);
      this._shockCone.quaternion.copy(_jetQuat);
    } else {
      this._shockCone.visible = false;
    }
  }

  _updateSkyRings(dt, flightState, skyRings) {
    let newlyPassedRing = null;

    if (flightState?.position && Array.isArray(skyRings)) {
      const currPos = flightState.position;
      for (let i = 0; i < skyRings.length; i += 1) {
        const ring = skyRings[i];
        if (!ring || ring.passed || !ring.position) continue;

        const passRadius = (ring.radius || 22) + 4.5;
        const distSq = this._prevJetPosValid
          ? segmentPointDistanceSq(this._prevJetPos, currPos, ring.position)
          : currPos.distanceToSquared(ring.position);

        if (distSq <= passRadius * passRadius) {
          ring.passed = true;
          newlyPassedRing = ring;

          if (ring.mesh) {
            if (!ring._vfxMatCloned && ring.mesh.material) {
              ring.mesh.material = ring.mesh.material.clone();
              ring._vfxMatCloned = true;
            }
            this._pulsingRings.push({
              ring,
              timer: 0,
              duration: 0.9,
              baseScale: ring.mesh.scale.clone(),
            });
          }
          break;
        }
      }

      this._prevJetPos.copy(currPos);
      this._prevJetPosValid = true;
    }

    // Animate visual pulse on newly passed rings
    for (let i = this._pulsingRings.length - 1; i >= 0; i -= 1) {
      const entry = this._pulsingRings[i];
      entry.timer += dt;
      const t = THREE.MathUtils.clamp(entry.timer / entry.duration, 0, 1);
      const mesh = entry.ring.mesh;

      if (mesh) {
        const pulseScale = 1 + Math.sin(t * Math.PI) * 0.36;
        mesh.scale.copy(entry.baseScale).multiplyScalar(pulseScale);

        const mat = mesh.material;
        if (mat) {
          if (mat.color) {
            mat.color.copy(_colorFlash).lerp(_colorCleared, t);
          }
          if (mat.emissive) {
            mat.emissive.copy(_colorFlash).lerp(_colorCleared, t);
          }
          if ('emissiveIntensity' in mat) {
            mat.emissiveIntensity = THREE.MathUtils.lerp(2.6, 0.55, t);
          }
          if ('opacity' in mat) {
            mat.transparent = true;
            mat.opacity = THREE.MathUtils.lerp(0.95, 0.38, t);
          }
        }
      }

      if (t >= 1) {
        this._pulsingRings.splice(i, 1);
      }
    }

    return newlyPassedRing;
  }

  /**
   * Update all flight VFX and check Sky Ring pass triggers.
   * @param {number} dt
   * @param {object} flightState
   * @param {object | null} jetModel
   * @param {Array} skyRings
   * @returns {{ newlyPassedRing: object | null }}
   */
  update(dt, flightState, jetModel = null, skyRings = []) {
    const stepDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.1) : 0.016;
    this._elapsed += stepDt;

    this._updateAfterburners(jetModel, flightState);
    this._updateContrails(stepDt, flightState, jetModel);
    const newlyPassedRing = this._updateSkyRings(stepDt, flightState, skyRings);

    return { newlyPassedRing };
  }

  /**
   * Dispose geometries and materials and detach from scene.
   */
  dispose() {
    if (this.scene) {
      this.scene.remove(this._leftRibbon.mesh);
      this.scene.remove(this._rightRibbon.mesh);
      this.scene.remove(this._shockCone);
    }
    this._leftRibbon.geometry.dispose();
    this._leftRibbon.material.dispose();
    this._rightRibbon.geometry.dispose();
    this._rightRibbon.material.dispose();
    this._shockCone.geometry.dispose();
    this._shockCone.material.dispose();
    this._pulsingRings.length = 0;
  }
}
