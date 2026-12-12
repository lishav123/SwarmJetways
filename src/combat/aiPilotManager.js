import * as THREE from 'three';
import { createJetModel } from '../jets/jetFactory.js';
import { getJetMeta } from '../jets/jetCatalog.js';
import { markExcludeFromObj } from './weaponSystem.js';

const JET_TYPES = ['f22-raptor', 'su57-strike', 'x02-valkyrie'];
const BLUE_CALLSIGNS = [
  'VIPER-1',
  'VIPER-2',
  'VIPER-3',
  'VIPER-4',
  'APEX-2',
  'APEX-3',
  'FALCON-1',
  'FALCON-2',
  'FALCON-3',
];
const RED_CALLSIGNS = [
  'CRIMSON-1',
  'CRIMSON-2',
  'CRIMSON-3',
  'CRIMSON-4',
  'BANDIT-1',
  'BANDIT-2',
  'BANDIT-3',
  'BANDIT-4',
  'REAPER-1',
  'REAPER-2',
];

const BLUE_AI_COUNT = 9; // + 1 Player on Team BLUE = 10
const RED_AI_COUNT = 10; // = 10 on Team RED
const AI_MAX_HP = 100;
const AI_RESPAWN_SECONDS = 3.5;
const AI_SEPARATION_MIN_DIST = 110;
const AI_SEPARATION_SOFT_DIST = 155;
const AI_FLARE_TRIGGER_DIST = 260;
const AI_FLARE_COOLDOWN = 14.0;
const AI_FLARE_CHARGES = 3;
const AI_TRAIL_POINTS = 10;
const AI_TRAIL_SAMPLE_INTERVAL = 0.045;
const AI_TRAIL_MAX_AGE = 0.55;

export const PLAYER_LOCK_CONE_DEG = 22; // >= 18 deg friendly lock cone
export const PLAYER_TRACK_CONE_DEG = 42;
export const PLAYER_LOCK_DURATION = 0.35;

// Distinct tactical sectors spread across the 4.8 km map so squadrons never clump
const BLUE_SECTORS = [
  { name: 'Airbase South', x: -40, y: 265, z: 980, radius: 420, heading: 0.08 },
  { name: 'Coastal City', x: 1280, y: 255, z: 430, radius: 380, heading: -0.52 },
  { name: 'Lighthouse Coast', x: -620, y: 245, z: 1080, radius: 400, heading: 0.36 },
];

const RED_SECTORS = [
  { name: 'Northern Alps', x: -1080, y: 540, z: -980, radius: 440, heading: Math.PI - 0.38 },
  { name: 'Red Canyon', x: 1080, y: 310, z: -940, radius: 410, heading: Math.PI + 0.34 },
  { name: 'Eastern Archipelago', x: 1320, y: 255, z: 1340, radius: 430, heading: -Math.PI * 0.65 },
];

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);
const LOCAL_RIGHT = new THREE.Vector3(1, 0, 0);

const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _aimPos = new THREE.Vector3();
const _desiredDir = new THREE.Vector3();
const _desiredUp = new THREE.Vector3();
const _sepVec = new THREE.Vector3();
const _lookAhead1 = new THREE.Vector3();
const _lookAhead2 = new THREE.Vector3();
const _targetBasis = new THREE.Matrix4();
const _targetQuat = new THREE.Quaternion();
const _tipL = new THREE.Vector3();
const _tipR = new THREE.Vector3();
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _originTmp = new THREE.Vector3();
const _gunDir = new THREE.Vector3();
const _smokePos = new THREE.Vector3();
const _smokeVel = new THREE.Vector3();
const _zeroVec = new THREE.Vector3();
const _teamColorTmp = new THREE.Color();
const _playerFwd = new THREE.Vector3();
const _playerRight = new THREE.Vector3();

let _activeAiManager = null;

function computeHeadingDegFromVelOrQuat(velocity, quaternion) {
  if (velocity) {
    const vx = velocity.x ?? 0;
    const vz = velocity.z ?? 0;
    if (vx * vx + vz * vz > 1) {
      return (THREE.MathUtils.radToDeg(Math.atan2(vx, -vz)) + 360) % 360;
    }
  }
  if (quaternion) {
    _v0.set(0, 0, -1).applyQuaternion(quaternion);
    return (THREE.MathUtils.radToDeg(Math.atan2(_v0.x, -_v0.z)) + 360) % 360;
  }
  return 0;
}

function createAiTrailRibbon(name, rgb) {
  const vertexCount = AI_TRAIL_POINTS * 2;
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const indices = [];

  for (let i = 0; i < AI_TRAIL_POINTS - 1; i++) {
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
    opacity: 0.54,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  markExcludeFromObj(mesh);

  const samples = Array.from({ length: AI_TRAIL_POINTS }, () => ({
    pos: new THREE.Vector3(),
    right: new THREE.Vector3(1, 0, 0),
    age: AI_TRAIL_MAX_AGE + 1,
  }));

  return { mesh, geometry, material, posAttr, colAttr, samples, rgb };
}

function clearAiTrailRibbon(ribbon) {
  for (let i = 0; i < ribbon.samples.length; i++) {
    ribbon.samples[i].pos.set(0, 0, 0);
    ribbon.samples[i].right.set(1, 0, 0);
    ribbon.samples[i].age = AI_TRAIL_MAX_AGE + 1;
  }
  ribbon.posAttr.array.fill(0);
  ribbon.colAttr.array.fill(0);
  ribbon.posAttr.needsUpdate = true;
  ribbon.colAttr.needsUpdate = true;
}

function updateAiTrailRibbon(ribbon, pos, right, dt, sampleNow) {
  const { samples, posAttr, colAttr, rgb } = ribbon;
  if (sampleNow) {
    for (let i = samples.length - 1; i >= 1; i--) {
      samples[i].pos.copy(samples[i - 1].pos);
      samples[i].right.copy(samples[i - 1].right);
      samples[i].age = samples[i - 1].age;
    }
    samples[0].pos.copy(pos);
    samples[0].right.copy(right);
    samples[0].age = 0;
  } else {
    samples[0].pos.copy(pos);
    samples[0].right.copy(right);
  }

  const posArr = posAttr.array;
  const colArr = colAttr.array;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (i > 0) s.age += dt;
    const life = THREE.MathUtils.clamp(1 - s.age / AI_TRAIL_MAX_AGE, 0, 1);
    const alpha = life * life;
    const halfWidth = 0.22 * alpha;

    _v0.copy(s.pos).addScaledVector(s.right, -halfWidth);
    _v1.copy(s.pos).addScaledVector(s.right, halfWidth);

    const pIdx = i * 6;
    posArr[pIdx] = _v0.x;
    posArr[pIdx + 1] = _v0.y;
    posArr[pIdx + 2] = _v0.z;
    posArr[pIdx + 3] = _v1.x;
    posArr[pIdx + 4] = _v1.y;
    posArr[pIdx + 5] = _v1.z;

    colArr[pIdx] = rgb[0] * alpha;
    colArr[pIdx + 1] = rgb[1] * alpha;
    colArr[pIdx + 2] = rgb[2] * alpha;
    colArr[pIdx + 3] = rgb[0] * alpha;
    colArr[pIdx + 4] = rgb[1] * alpha;
    colArr[pIdx + 5] = rgb[2] * alpha;
  }

  posAttr.needsUpdate = true;
  colAttr.needsUpdate = true;
}

/**
 * Pure helper to pick the best enemy target inside the player's forward lock cone.
 * @param {Array<object>} candidates
 * @param {THREE.Vector3 | { x: number, y: number, z: number }} playerPos
 * @param {THREE.Quaternion | { x: number, y: number, z: number, w: number }} playerQuat
 * @param {number} [maxRange=2200]
 * @param {{ preferredId?: string | null, maxConeDeg?: number }} [options]
 */
function selectBestTargetFromList(
  candidates,
  playerPos,
  playerQuat,
  maxRange = 2200,
  { preferredId = null, maxConeDeg = PLAYER_TRACK_CONE_DEG } = {}
) {
  if (!Array.isArray(candidates) || !playerPos || !playerQuat) return null;

  _originTmp.set(playerPos.x, playerPos.y, playerPos.z);
  _targetQuat.set(playerQuat.x, playerQuat.y, playerQuat.z, playerQuat.w).normalize();
  _fwd.copy(LOCAL_FORWARD).applyQuaternion(_targetQuat).normalize();

  let best = null;
  let bestScore = Infinity;
  let bestDist = 0;
  let bestAngleRad = 0;
  let bestAngleDeg = 0;

  for (let i = 0; i < candidates.length; i++) {
    const jet = candidates[i];
    if (!jet || !jet.alive || jet.team !== 'red' || !jet.position) continue;

    _toTarget.subVectors(jet.position, _originTmp);
    const dist = _toTarget.length();
    if (dist < 1 || dist > maxRange) continue;

    const dot = THREE.MathUtils.clamp(_fwd.dot(_toTarget) / dist, -1, 1);
    const angleRad = Math.acos(dot);
    const angleDeg = THREE.MathUtils.radToDeg(angleRad);
    if (angleDeg > maxConeDeg) continue;

    let score = angleDeg * 22 + dist * 0.13;
    if (preferredId && jet.id === preferredId) {
      score -= 130;
    }
    if (score < bestScore) {
      bestScore = score;
      best = jet;
      bestDist = dist;
      bestAngleRad = angleRad;
      bestAngleDeg = angleDeg;
    }
  }

  if (!best) return null;

  const bulletLeadTime = THREE.MathUtils.clamp(bestDist / 960, 0.03, 1.4);
  const vel = best.velocity || _zeroVec;
  const leadPosition = new THREE.Vector3(
    best.position.x + vel.x * bulletLeadTime,
    best.position.y + vel.y * bulletLeadTime,
    best.position.z + vel.z * bulletLeadTime
  );

  return {
    target: best,
    id: best.id,
    callsign: best.callsign,
    jetId: best.jetId,
    team: best.team,
    hp: best.hp,
    maxHp: best.maxHp,
    position: best.position,
    velocity: best.velocity,
    quaternion: best.quaternion,
    headingDeg: computeHeadingDegFromVelOrQuat(best.velocity, best.quaternion),
    leadPosition,
    distance: bestDist,
    angleRad: bestAngleRad,
    angleDeg: bestAngleDeg,
  };
}

/**
 * Find the best Red enemy target in front of the player within `maxRange`.
 * Works either against the active `AiPilotManager` or with an explicit jet list.
 * @param {THREE.Vector3 | Array<object>} playerPosOrTargets
 * @param {THREE.Quaternion | THREE.Vector3} playerQuatOrPos
 * @param {number | THREE.Quaternion} [maxRangeOrQuat=2200]
 * @param {number} [explicitRange=2200]
 */
export function findBestPlayerTarget(
  playerPosOrTargets,
  playerQuatOrPos,
  maxRangeOrQuat = 2200,
  explicitRange = 2200
) {
  if (Array.isArray(playerPosOrTargets)) {
    const res = selectBestTargetFromList(
      playerPosOrTargets,
      playerQuatOrPos,
      maxRangeOrQuat,
      explicitRange
    );
    if (!res) return null;
    const inCone = res.angleDeg <= PLAYER_LOCK_CONE_DEG;
    const lockProgress = inCone
      ? 1
      : THREE.MathUtils.clamp(
          1 - (res.angleDeg - PLAYER_LOCK_CONE_DEG) / Math.max(1, PLAYER_TRACK_CONE_DEG - PLAYER_LOCK_CONE_DEG),
          0,
          0.85
        );
    return {
      ...res,
      lockProgress,
      locked: lockProgress >= 1,
      inCone,
    };
  }

  if (_activeAiManager) {
    return _activeAiManager.findBestPlayerTarget(playerPosOrTargets, playerQuatOrPos, maxRangeOrQuat);
  }
  return null;
}

/**
 * Manages 19 AI fighter jets (9 Team BLUE allies + 10 Team RED enemies = 10v10 with Player).
 * Features sector-based spawning/patrols, 110m anti-clumping separation, realistic dogfighting
 * maneuvers, defensive countermeasures, control surface/afterburner animations, and rich IFF telemetry.
 */
export class AiPilotManager {
  /**
   * @param {THREE.Scene | null} scene
   * @param {object} [options]
   * @param {import('./weaponSystem.js').WeaponSystem | null} [options.weaponSystem]
   * @param {(x: number, z: number) => number} [options.getHeightAt]
   * @param {number} [options.worldRadius=2200]
   * @param {(info: object) => void} [options.onPlayerLocked]
   * @param {(info: object) => void} [options.onAiDestroyed]
   * @param {(info: object) => void} [options.onAiDamaged]
   */
  constructor(
    scene,
    {
      weaponSystem = null,
      getHeightAt,
      worldRadius = 2200,
      onPlayerLocked,
      onAiDestroyed,
      onAiDamaged,
    } = {}
  ) {
    this.scene = scene || null;
    this.weaponSystem = weaponSystem;
    this.getHeightAt = typeof getHeightAt === 'function' ? getHeightAt : () => 0;
    this.worldRadius = worldRadius;
    this.onPlayerLocked = typeof onPlayerLocked === 'function' ? onPlayerLocked : null;
    this.onAiDestroyed = typeof onAiDestroyed === 'function' ? onAiDestroyed : null;
    this.onAiDamaged = typeof onAiDamaged === 'function' ? onAiDamaged : null;

    this.root = new THREE.Group();
    this.root.name = 'Combat_AI_Squadrons';
    markExcludeFromObj(this.root);

    this.trailsRoot = new THREE.Group();
    this.trailsRoot.name = 'Combat_AI_Trails';
    markExcludeFromObj(this.trailsRoot);

    if (this.scene) {
      this.scene.add(this.root);
      this.scene.add(this.trailsRoot);
    }

    this.jets = [];
    this.jetsById = new Map();

    this._elapsed = 0;
    this._playerLockTargetId = null;
    this._playerLockProgress = 0;
    this._playerLockAlertCooldown = 0;
    this._incomingWarning = false;
    this._incomingCount = 0;
    this._incomingAttacker = null;

    this._beaconGeo = new THREE.SphereGeometry(0.62, 8, 6);
    this._beaconBlueMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this._beaconRedMat = new THREE.MeshBasicMaterial({
      color: 0xff4522,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this._spawnFleet();
    _activeAiManager = this;
  }

  /**
   * Bind or replace the WeaponSystem reference after construction.
   * @param {import('./weaponSystem.js').WeaponSystem} weaponSystem
   */
  setWeaponSystem(weaponSystem) {
    this.weaponSystem = weaponSystem || null;
  }

  _sampleGround(x, z) {
    const h = this.getHeightAt(x, z);
    return Number.isFinite(h) ? h : 0;
  }

  _prepareAiModel(model, team) {
    const isBlue = team === 'blue';
    const hasFactoryTeamStyle =
      model?.team === team || model?.root?.userData?.team === team || model?.userData?.team === team;

    if (model.exportGroup) {
      model.exportGroup.traverse((child) => {
        child.userData.excludeFromObj = true;
        if (!child.isMesh) return;

        // Avoid expensive shadow map passes across 19 AI jets
        child.castShadow = false;
        child.receiveShadow = false;

        // Fallback accent/hull tinting only if createJetModel didn't already apply team livery
        if (!hasFactoryTeamStyle && child.material) {
          const mat = child.material;
          const matName = String(mat.name || '');
          const accentHex = isBlue ? 0x38bdf8 : 0xff3b1f;
          const emissiveHex = isBlue ? 0x0284c7 : 0xdc2626;
          const hullTintHex = isBlue ? 0x2563eb : 0x991b1b;

          if (/Accent|Core|Ember|Livery|Crimson|Stripe|Band|HUD/i.test(matName)) {
            if (mat.color) mat.color.setHex(accentHex);
            if (mat.emissive) {
              mat.emissive.setHex(emissiveHex);
              mat.emissiveIntensity = 0.88;
            }
          } else if (/Airframe|Fuselage|Hull|Wing|Slate|Arctic|Obsidian|Gunmetal|Trim|RAM/i.test(matName)) {
            if (mat.color) {
              _teamColorTmp.setHex(hullTintHex);
              mat.color.lerp(_teamColorTmp, isBlue ? 0.16 : 0.24);
            }
          }
        }
      });
    }

    if (Array.isArray(model.afterburners)) {
      const abOuterHex = isBlue ? 0x38bdf8 : 0xff4500;
      const abCoreHex = isBlue ? 0xe0f2fe : 0xffedd5;
      for (let i = 0; i < model.afterburners.length; i++) {
        const ab = model.afterburners[i];
        ab.userData.excludeFromObj = true;
        if (!ab.userData._aiBaseScale) {
          ab.userData._aiBaseScale = ab.scale.clone();
        }
        if (!hasFactoryTeamStyle && ab.material) {
          const isCore = ab.name?.includes('core');
          ab.material.color.setHex(isCore ? abCoreHex : abOuterHex);
        }
      }
    }

    // Add glowing dorsal IFF transponder halo so teams read unmistakably at long range
    const beacon = new THREE.Mesh(
      this._beaconGeo,
      isBlue ? this._beaconBlueMat : this._beaconRedMat
    );
    beacon.name = `AI_Team_IFF_${team}`;
    beacon.position.set(0, 1.38, 0.25);
    markExcludeFromObj(beacon);
    model.root.add(beacon);

    markExcludeFromObj(model.root);
  }

  _assignSector(team, index) {
    const sectors = team === 'blue' ? BLUE_SECTORS : RED_SECTORS;
    const sector = sectors[index % sectors.length];
    return {
      name: sector.name,
      center: new THREE.Vector3(sector.x, sector.y, sector.z),
      radius: sector.radius,
      heading: sector.heading,
    };
  }

  _computeSpawnPose(jet) {
    const sector = jet.homeSector;
    const teamCount = jet.team === 'blue' ? BLUE_SECTORS.length : RED_SECTORS.length;
    const slotInSector = Math.floor(jet.indexInTeam / teamCount);
    const totalInSector = Math.max(1, Math.ceil(jet.totalInTeam / teamCount));

    // Spread jets inside their sector by >= 220m so they start in crisp tactical flights
    const angle =
      (slotInSector / totalInSector) * Math.PI * 2 +
      (jet.team === 'red' ? 0.65 : 0.2) +
      (jet.indexInTeam % 2) * 0.35;
    const ringRadius = 180 + (slotInSector % 3) * 95;

    const x = THREE.MathUtils.clamp(
      sector.center.x + Math.cos(angle) * ringRadius,
      -this.worldRadius + 280,
      this.worldRadius - 280
    );
    const z = THREE.MathUtils.clamp(
      sector.center.z + Math.sin(angle) * ringRadius,
      -this.worldRadius + 280,
      this.worldRadius - 280
    );
    const groundY = this._sampleGround(x, z);
    const y = Math.max(groundY + 135, sector.center.y + (slotInSector % 3) * 55);
    const heading = sector.heading + (slotInSector - 1) * 0.16;
    return { x, y, z, heading };
  }

  _spawnFleet() {
    const spawnSpecs = [];
    for (let i = 0; i < BLUE_AI_COUNT; i++) {
      spawnSpecs.push({
        id: `blue-${i + 1}`,
        callsign: BLUE_CALLSIGNS[i] || `VIPER-${i + 1}`,
        team: 'blue',
        jetId: JET_TYPES[i % JET_TYPES.length],
        index: i,
        total: BLUE_AI_COUNT,
      });
    }
    for (let i = 0; i < RED_AI_COUNT; i++) {
      spawnSpecs.push({
        id: `red-${i + 1}`,
        callsign: RED_CALLSIGNS[i] || `CRIMSON-${i + 1}`,
        team: 'red',
        jetId: JET_TYPES[(i + 1) % JET_TYPES.length],
        index: i,
        total: RED_AI_COUNT,
      });
    }

    for (let i = 0; i < spawnSpecs.length; i++) {
      const spec = spawnSpecs[i];
      const model = createJetModel(spec.jetId, {
        team: spec.team,
        excludeFromObj: true,
      });
      this._prepareAiModel(model, spec.team);
      this.root.add(model.root);

      const trailRgb = spec.team === 'blue' ? [0.22, 0.74, 0.97] : [1.0, 0.28, 0.16];
      const trailL = createAiTrailRibbon(`${spec.id}_trail_L`, trailRgb);
      const trailR = createAiTrailRibbon(`${spec.id}_trail_R`, trailRgb);
      this.trailsRoot.add(trailL.mesh, trailR.mesh);

      const meta = model.meta || getJetMeta(spec.jetId);
      const cruiseSpeed = meta?.specs?.cruiseSpeed ?? 160;
      const maxSpeed = meta?.specs?.maxSpeed ?? 350;
      const homeSector = this._assignSector(spec.team, spec.index);

      const jet = {
        id: spec.id,
        callsign: spec.callsign,
        team: spec.team,
        jetId: spec.jetId,
        indexInTeam: spec.index,
        totalInTeam: spec.total,
        homeSector,
        sector: homeSector.name,
        maneuver: 'patrol',
        headingDeg: 0,
        hp: AI_MAX_HP,
        maxHp: AI_MAX_HP,
        alive: true,
        respawnTimer: 0,
        spawnProtection: 2.5,
        position: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
        velocity: new THREE.Vector3(),
        speed: cruiseSpeed * 1.15,
        baseSpeed: cruiseSpeed * 1.15,
        maxSpeed: maxSpeed * 0.88,
        turnRate: spec.jetId === 'x02-valkyrie' ? 1.85 : spec.jetId === 'su57-strike' ? 1.7 : 1.56,
        missileCooldown: 2.4 + (i % 5) * 1.1 + Math.random() * 2.0,
        gunCooldown: 0.2 + Math.random() * 0.5,
        gunBurstRemaining: 0,
        flareCooldown: 0,
        flareCharges: AI_FLARE_CHARGES,
        smokeTimer: 0,
        targetId: null,
        retargetTimer: (i % 6) * 0.15,
        weavePhase: i * 1.37,
        maneuverState: 'patrol',
        maneuverTimer: 0,
        maneuverDir: i % 2 === 0 ? 1 : -1,
        rollPhase: i * 0.8,
        afterburnerActive: false,
        isLockingPlayer: false,
        animAileron: 0,
        animElevator: 0,
        animRudder: 0,
        boundingRadius: model.boundingRadius || 11,
        kills: 0,
        deaths: 0,
        trailSampleAccum: 0,
        model,
        trailL,
        trailR,
      };

      this._placeJetAtSpawn(jet);
      this.jets.push(jet);
      this.jetsById.set(jet.id, jet);
    }
  }

  _placeJetAtSpawn(jet) {
    const pose = this._computeSpawnPose(jet);
    jet.position.set(pose.x, pose.y, pose.z);
    jet.quaternion.setFromAxisAngle(WORLD_UP, -pose.heading).normalize();
    _fwd.copy(LOCAL_FORWARD).applyQuaternion(jet.quaternion).normalize();
    jet.speed = jet.baseSpeed;
    jet.velocity.copy(_fwd).multiplyScalar(jet.speed);
    jet.headingDeg = computeHeadingDegFromVelOrQuat(jet.velocity, jet.quaternion);
    jet.sector = jet.homeSector?.name || '';
    jet.maneuver = 'patrol';
    jet.hp = AI_MAX_HP;
    jet.alive = true;
    jet.respawnTimer = 0;
    jet.spawnProtection = 2.5;
    jet.missileCooldown = 2.5 + Math.random() * 3.5;
    jet.gunCooldown = 0.4;
    jet.gunBurstRemaining = 0;
    jet.flareCooldown = 0;
    jet.flareCharges = AI_FLARE_CHARGES;
    jet.smokeTimer = 0;
    jet.targetId = null;
    jet.maneuverState = 'patrol';
    jet.maneuverTimer = 0;
    jet.afterburnerActive = false;
    jet.isLockingPlayer = false;
    jet.animAileron = 0;
    jet.animElevator = 0;
    jet.animRudder = 0;

    jet.model.root.visible = true;
    jet.model.root.position.copy(jet.position);
    jet.model.root.quaternion.copy(jet.quaternion);
    jet.trailL.mesh.visible = true;
    jet.trailR.mesh.visible = true;
    clearAiTrailRibbon(jet.trailL);
    clearAiTrailRibbon(jet.trailR);
  }

  /**
   * Reset all 19 AI jets back to fresh 10v10 sector formations (100 HP, alive, 0 kills/deaths).
   */
  resetAll() {
    this._playerLockTargetId = null;
    this._playerLockProgress = 0;
    this._playerLockAlertCooldown = 0;
    this._incomingWarning = false;
    this._incomingCount = 0;
    this._incomingAttacker = null;

    for (let i = 0; i < this.jets.length; i++) {
      const jet = this.jets[i];
      jet.kills = 0;
      jet.deaths = 0;
      this._placeJetAtSpawn(jet);
    }
  }

  /**
   * Apply damage to an AI jet by ID. Returns hit outcome for MatchController scoring/kill feed.
   */
  applyDamage(targetId, damage, { shooterId = null, shooterCallsign = null, shooterTeam = null, weapon = 'missile' } = {}) {
    const jet = this.jetsById.get(targetId);
    if (!jet || !jet.alive) {
      return { damaged: false, destroyed: false, hp: 0, maxHp: AI_MAX_HP, victim: jet || null };
    }

    const dmg = Math.max(0, Number.isFinite(damage) ? damage : 0);
    jet.hp = Math.max(0, jet.hp - dmg);

    // Taking a hit triggers immediate defensive break turn / barrel roll if alive
    if (jet.hp > 0 && jet.maneuverTimer <= 0.2) {
      jet.maneuverState = jet.hp <= 40 ? 'barrel-roll' : 'break-turn';
      jet.maneuverTimer = 1.45;
      jet.maneuverDir = Math.random() < 0.5 ? -1 : 1;
      jet.afterburnerActive = true;
    }

    this.onAiDamaged?.({
      victim: jet,
      damage: dmg,
      hp: jet.hp,
      maxHp: jet.maxHp,
      shooterId,
      shooterTeam,
      weapon,
    });

    if (jet.hp <= 0) {
      jet.alive = false;
      jet.isLockingPlayer = false;
      jet.deaths += 1;
      jet.respawnTimer = AI_RESPAWN_SECONDS;
      jet.model.root.visible = false;
      jet.trailL.mesh.visible = false;
      jet.trailR.mesh.visible = false;

      if (shooterId && this.jetsById.has(shooterId)) {
        this.jetsById.get(shooterId).kills += 1;
      }

      if (this.weaponSystem) {
        this.weaponSystem.spawnExplosion(jet.position, 1.9);
      }

      const destroyInfo = {
        victim: jet,
        victimId: jet.id,
        victimCallsign: jet.callsign,
        victimTeam: jet.team,
        killerId: shooterId,
        killerCallsign: shooterCallsign || (shooterId === 'player' ? 'APEX-01' : shooterId),
        killerTeam: shooterTeam || (jet.team === 'red' ? 'blue' : 'red'),
        weapon,
      };
      this.onAiDestroyed?.(destroyInfo);

      return {
        damaged: true,
        destroyed: true,
        hp: 0,
        maxHp: jet.maxHp,
        ...destroyInfo,
      };
    }

    return {
      damaged: true,
      destroyed: false,
      hp: jet.hp,
      maxHp: jet.maxHp,
      victim: jet,
    };
  }

  /**
   * Find best Red target in front of the player within `maxRange` and update fast seeker lock-on (0.35s).
   * @param {THREE.Vector3 | { x: number, y: number, z: number }} playerPos
   * @param {THREE.Quaternion | { x: number, y: number, z: number, w: number }} playerQuat
   * @param {number} [maxRange=2200]
   * @param {number} [dt=0.016]
   */
  findBestPlayerTarget(playerPos, playerQuat, maxRange = 2200, dt = 0.016) {
    const candidate = selectBestTargetFromList(this.jets, playerPos, playerQuat, maxRange, {
      preferredId: this._playerLockTargetId,
      maxConeDeg: PLAYER_TRACK_CONE_DEG,
    });

    if (!candidate) {
      this._playerLockTargetId = null;
      this._playerLockProgress = 0;
      return null;
    }

    const inCone = candidate.angleDeg <= PLAYER_LOCK_CONE_DEG;
    const stepDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0.004), 0.1) : 0.016;

    if (inCone) {
      if (this._playerLockTargetId === candidate.id) {
        this._playerLockProgress = Math.min(
          1,
          this._playerLockProgress + stepDt / PLAYER_LOCK_DURATION
        );
      } else {
        this._playerLockTargetId = candidate.id;
        this._playerLockProgress = Math.min(1, 0.32 + stepDt / PLAYER_LOCK_DURATION);
      }
    } else {
      this._playerLockTargetId = candidate.id;
      this._playerLockProgress = Math.max(0, this._playerLockProgress - stepDt * 0.9);
    }

    return {
      ...candidate,
      lockProgress: this._playerLockProgress,
      locked: this._playerLockProgress >= 1,
      inCone,
    };
  }

  _pickEnemyTarget(jet, playerTarget, targetClaimCounts) {
    let bestTarget = null;
    let bestScore = Infinity;

    _fwd.copy(LOCAL_FORWARD).applyQuaternion(jet.quaternion).normalize();

    const evaluateCandidate = (cand) => {
      if (!cand || cand.alive === false || !cand.position || cand.team === jet.team) return;
      _toTarget.subVectors(cand.position, jet.position);
      const dist = _toTarget.length();
      if (dist < 1) return;

      const dot = THREE.MathUtils.clamp(_fwd.dot(_toTarget) / dist, -1, 1);
      const aspectPenalty = (1 - dot) * 320;
      const claims = targetClaimCounts.get(cand.id) || 0;
      // Strong crowd penalty spreads engagements into distributed duels instead of center furballs
      const crowdPenalty = claims >= 2 ? claims * 760 : claims * 420;
      const distFromSector = cand.position.distanceTo(jet.homeSector.center);
      const sectorPenalty = distFromSector > 1450 ? (distFromSector - 1450) * 0.45 : 0;
      const playerBias = cand.id === 'player' && dist < 1750 ? -120 : 0;

      const score = dist + aspectPenalty + crowdPenalty + sectorPenalty + playerBias;
      if (score < bestScore) {
        bestScore = score;
        bestTarget = cand;
      }
    };

    for (let i = 0; i < this.jets.length; i++) {
      evaluateCandidate(this.jets[i]);
    }
    if (jet.team === 'red' && playerTarget && playerTarget.alive !== false) {
      evaluateCandidate(playerTarget);
    }

    return bestTarget;
  }

  _hasClearLineOfFire(shooterJet, targetDist, playerTarget) {
    _fwd.copy(LOCAL_FORWARD).applyQuaternion(shooterJet.quaternion).normalize();
    const maxCheckDist = Math.min(targetDist * 0.92, 320);

    for (let k = 0; k < this.jets.length; k++) {
      const other = this.jets[k];
      if (!other.alive || other.id === shooterJet.id || other.team !== shooterJet.team) continue;
      _toTarget.subVectors(other.position, shooterJet.position);
      const d = _toTarget.length();
      if (d < 1 || d > maxCheckDist) continue;
      const dot = _fwd.dot(_toTarget) / d;
      if (dot > 0.965) return false;
    }

    if (shooterJet.team === 'blue' && playerTarget && playerTarget.alive !== false) {
      _toTarget.subVectors(playerTarget.position, shooterJet.position);
      const d = _toTarget.length();
      if (d >= 1 && d <= maxCheckDist && _fwd.dot(_toTarget) / d > 0.96) {
        return false;
      }
    }

    return true;
  }

  _computeIncomingAttacker(playerState, activeMissiles) {
    if (!playerState?.position) return null;

    const pPos = playerState.position;
    if (playerState.quaternion) {
      _playerFwd.copy(LOCAL_FORWARD).applyQuaternion(playerState.quaternion).normalize();
      _playerRight.copy(LOCAL_RIGHT).applyQuaternion(playerState.quaternion).normalize();
    } else {
      _playerFwd.set(0, 0, -1);
      _playerRight.set(1, 0, 0);
    }

    let bestThreat = null;
    let bestPriorityDist = Infinity;

    // 1. Prioritize active incoming Red missiles targeting player
    for (let i = 0; i < activeMissiles.length; i++) {
      const m = activeMissiles[i];
      if (!m || m.alive === false || m.team !== 'red' || m.targetId !== 'player' || m.spoofed) {
        continue;
      }
      const shooterJet = this.jetsById.get(m.shooterId);
      const dist = m.position.distanceTo(pPos);
      if (dist < bestPriorityDist) {
        bestPriorityDist = dist;
        _toTarget.subVectors(m.position, pPos);
        const angleRad = Math.atan2(_toTarget.dot(_playerRight), _toTarget.dot(_playerFwd));
        bestThreat = {
          id: m.shooterId,
          callsign: m.shooterCallsign || shooterJet?.callsign || 'BANDIT',
          distance: Math.round(dist),
          angleRad,
          missileInbound: true,
        };
      }
    }
    if (bestThreat) return bestThreat;

    // 2. Otherwise check Red AI jets actively locking onto player
    for (let i = 0; i < this.jets.length; i++) {
      const jet = this.jets[i];
      if (!jet.alive || jet.team !== 'red' || !jet.isLockingPlayer) continue;
      const dist = jet.position.distanceTo(pPos);
      if (dist < bestPriorityDist) {
        bestPriorityDist = dist;
        _toTarget.subVectors(jet.position, pPos);
        const angleRad = Math.atan2(_toTarget.dot(_playerRight), _toTarget.dot(_playerFwd));
        bestThreat = {
          id: jet.id,
          callsign: jet.callsign,
          distance: Math.round(dist),
          angleRad,
          missileInbound: false,
        };
      }
    }

    return bestThreat;
  }

  /**
   * Step all 19 AI jets, tactical maneuvers, defensive flares, control surface animations,
   * lead-pursuit gunnery, missile launches, and respawns.
   */
  update(
    dt,
    {
      playerState = null,
      playerAlive = true,
      playerCallsign = 'APEX-01',
      weaponSystem = null,
      combatActive = true,
    } = {}
  ) {
    const stepDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.08) : 0.016;
    if (stepDt <= 1e-6) {
      return this._buildStatusSnapshot();
    }

    if (weaponSystem && !this.weaponSystem) {
      this.weaponSystem = weaponSystem;
    }
    const activeWeaponSys = weaponSystem || this.weaponSystem;

    this._elapsed += stepDt;
    this._playerLockAlertCooldown = Math.max(0, this._playerLockAlertCooldown - stepDt);

    const playerTarget =
      playerState?.position && playerAlive
        ? {
            id: 'player',
            callsign: playerCallsign,
            team: 'blue',
            position: playerState.position,
            velocity: playerState.velocity || _zeroVec,
            alive: Boolean(playerAlive),
            boundingRadius: 11,
          }
        : null;

    const targetClaimCounts = new Map();
    for (let i = 0; i < this.jets.length; i++) {
      const j = this.jets[i];
      if (j.alive && j.targetId) {
        targetClaimCounts.set(j.targetId, (targetClaimCounts.get(j.targetId) || 0) + 1);
      }
    }

    const activeMissiles = activeWeaponSys ? activeWeaponSys.getActiveMissiles() : [];
    const activeMissileCount = activeMissiles.length;

    // Map closest incoming hostile missile per AI jet for defensive maneuvers & flares
    const incomingMissileByJetId = new Map();
    let incomingPlayerCount = 0;
    for (let i = 0; i < activeMissiles.length; i++) {
      const m = activeMissiles[i];
      if (!m || m.alive === false || m.spoofed) continue;
      if (m.targetId === 'player' && m.team === 'red') {
        incomingPlayerCount += 1;
      } else if (m.targetId && this.jetsById.has(m.targetId)) {
        const targetJet = this.jetsById.get(m.targetId);
        if (targetJet.alive && m.team !== targetJet.team) {
          const dist = m.position.distanceTo(targetJet.position);
          const existing = incomingMissileByJetId.get(m.targetId);
          if (!existing || dist < existing.dist) {
            incomingMissileByJetId.set(m.targetId, { missile: m, dist });
          }
        }
      }
    }

    let playerLockedNow = incomingPlayerCount > 0;

    for (let i = 0; i < this.jets.length; i++) {
      const jet = this.jets[i];

      if (!jet.alive) {
        jet.respawnTimer = Math.max(0, jet.respawnTimer - stepDt);
        if (jet.respawnTimer <= 0) {
          this._placeJetAtSpawn(jet);
        }
        continue;
      }

      jet.spawnProtection = Math.max(0, jet.spawnProtection - stepDt);
      jet.missileCooldown = Math.max(0, jet.missileCooldown - stepDt);
      jet.gunCooldown = Math.max(0, jet.gunCooldown - stepDt);
      jet.flareCooldown = Math.max(0, jet.flareCooldown - stepDt);
      jet.maneuverTimer = Math.max(0, jet.maneuverTimer - stepDt);
      jet.retargetTimer -= stepDt;
      jet.isLockingPlayer = false;

      // Resolve or acquire enemy target
      let target = null;
      if (jet.targetId === 'player') {
        target = playerTarget;
      } else if (jet.targetId) {
        const candidate = this.jetsById.get(jet.targetId);
        if (candidate && candidate.alive) target = candidate;
      }

      if (!target || jet.retargetTimer <= 0) {
        target = this._pickEnemyTarget(jet, playerTarget, targetClaimCounts);
        jet.targetId = target ? target.id : null;
        jet.retargetTimer = 0.7 + (i % 5) * 0.14;
      }

      _fwd.copy(LOCAL_FORWARD).applyQuaternion(jet.quaternion).normalize();
      _up.copy(WORLD_UP).applyQuaternion(jet.quaternion).normalize();
      _right.copy(LOCAL_RIGHT).applyQuaternion(jet.quaternion).normalize();

      // Check incoming missile threat & trigger AI defensive flares / break turns
      const incomingThreat = incomingMissileByJetId.get(jet.id);
      if (incomingThreat) {
        const { missile: incMissile, dist: mDist } = incomingThreat;
        if (
          combatActive &&
          activeWeaponSys &&
          mDist <= AI_FLARE_TRIGGER_DIST &&
          mDist >= 85 &&
          incMissile.age >= 0.9 &&
          jet.flareCooldown <= 0 &&
          jet.flareCharges > 0
        ) {
          activeWeaponSys.deployFlares({
            origin: jet.position,
            velocity: jet.velocity,
            quaternion: jet.quaternion,
            team: jet.team,
            shooterId: jet.id,
            shooterCallsign: jet.callsign,
            count: 6,
          });
          jet.flareCooldown = AI_FLARE_COOLDOWN;
          jet.flareCharges -= 1;
        }

        if (mDist <= 380 && jet.maneuverTimer <= 0.1) {
          jet.maneuverState = i % 2 === 0 ? 'break-turn' : 'barrel-roll';
          jet.maneuverTimer = 1.45;
          jet.maneuverDir = Math.random() < 0.5 ? -1 : 1;
        }
      }

      let targetDist = 9999;
      let dotToTarget = 0;
      let extraBankOffset = 0;
      jet.afterburnerActive = false;

      if (target && target.position) {
        _toTarget.subVectors(target.position, jet.position);
        targetDist = _toTarget.length();
        if (targetDist > 1e-3) {
          dotToTarget = THREE.MathUtils.clamp(_fwd.dot(_toTarget) / targetDist, -1, 1);
        }

        // Trigger tactical energy climb if slow or overshooting close pass
        if (jet.maneuverTimer <= 0) {
          if (jet.speed < jet.baseSpeed * 0.84 || (targetDist < 175 && dotToTarget < 0.2)) {
            jet.maneuverState = 'energy-climb';
            jet.maneuverTimer = 1.45;
            jet.maneuverDir = i % 2 === 0 ? 1 : -1;
          } else if (targetDist < 420 && dotToTarget < -0.55) {
            // Enemy is on our tail at close range -> high-G break or barrel roll!
            jet.maneuverState = i % 2 === 0 ? 'barrel-roll' : 'break-turn';
            jet.maneuverTimer = 1.35;
          }
        }
      }

      // 1. Compute desired 3D flight direction based on maneuver state
      if (jet.maneuverTimer > 0 && jet.maneuverState === 'break-turn') {
        jet.afterburnerActive = true;
        _desiredDir
          .copy(_right)
          .multiplyScalar(jet.maneuverDir * 0.95)
          .addScaledVector(_fwd, 0.25)
          .addScaledVector(WORLD_UP, 0.28)
          .normalize();
      } else if (jet.maneuverTimer > 0 && jet.maneuverState === 'barrel-roll') {
        jet.afterburnerActive = true;
        jet.rollPhase += stepDt * 6.8 * jet.maneuverDir;
        const c = Math.cos(jet.rollPhase);
        const s = Math.sin(jet.rollPhase);
        _desiredDir
          .copy(_fwd)
          .multiplyScalar(0.84)
          .addScaledVector(_right, c * 0.52)
          .addScaledVector(WORLD_UP, s * 0.42 + 0.14)
          .normalize();
        extraBankOffset = jet.maneuverDir * 1.15;
      } else if (jet.maneuverTimer > 0 && jet.maneuverState === 'energy-climb') {
        jet.afterburnerActive = true;
        _desiredDir
          .copy(_fwd)
          .multiplyScalar(0.82)
          .addScaledVector(WORLD_UP, 0.52)
          .addScaledVector(_right, jet.maneuverDir * 0.28)
          .normalize();
      } else if (target && target.position) {
        if (jet.position.y > target.position.y + 85 && targetDist > 420) {
          jet.maneuverState = 'dive-attack';
          jet.afterburnerActive = targetDist > 750;
        } else {
          jet.maneuverState = 'pursuit';
          jet.afterburnerActive = targetDist > 850 && dotToTarget > 0.65;
        }

        const closingSpeed = targetDist < 720 ? 960 : Math.max(jet.speed, 175);
        const leadTime = THREE.MathUtils.clamp(targetDist / closingSpeed, 0, 1.45);
        _aimPos
          .copy(target.position)
          .addScaledVector(target.velocity || _zeroVec, leadTime * 0.85);

        if (targetDist < 145) {
          _aimPos.addScaledVector(_right, jet.maneuverDir * 210);
          _aimPos.y += 55;
        }
        _desiredDir.subVectors(_aimPos, jet.position).normalize();
      } else {
        jet.maneuverState = 'patrol';
        const patrolAngle = this._elapsed * 0.24 + i * 0.75;
        const sec = jet.homeSector;
        _aimPos.set(
          sec.center.x + Math.cos(patrolAngle) * sec.radius,
          sec.center.y + Math.sin(this._elapsed * 0.4 + i) * 45,
          sec.center.z + Math.sin(patrolAngle) * sec.radius
        );
        _desiredDir.subVectors(_aimPos, jet.position).normalize();
      }

      // Subtle tactical weave when closing in
      const jinkStrength = jet.hp <= 40 ? 0.2 : 0.06;
      _desiredDir.addScaledVector(
        _right,
        Math.sin(this._elapsed * 1.45 + jet.weavePhase) * jinkStrength
      );

      // 2. Strong jet-to-jet separation (minDist = 110m) so AI squadrons spread cleanly across the sky
      _sepVec.set(0, 0, 0);
      for (let k = 0; k < this.jets.length; k++) {
        if (k === i || !this.jets[k].alive) continue;
        const dx = jet.position.x - this.jets[k].position.x;
        const dy = jet.position.y - this.jets[k].position.y;
        const dz = jet.position.z - this.jets[k].position.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > 1e-3 && dSq < AI_SEPARATION_SOFT_DIST * AI_SEPARATION_SOFT_DIST) {
          const d = Math.sqrt(dSq);
          const push =
            d < AI_SEPARATION_MIN_DIST
              ? 0.45 + ((AI_SEPARATION_MIN_DIST - d) / AI_SEPARATION_MIN_DIST) * 1.45
              : ((AI_SEPARATION_SOFT_DIST - d) / (AI_SEPARATION_SOFT_DIST - AI_SEPARATION_MIN_DIST)) * 0.4;
          _sepVec.x += (dx / d) * push;
          _sepVec.y += (dy / d) * push;
          _sepVec.z += (dz / d) * push;
        }
      }
      if (playerTarget?.position) {
        const dx = jet.position.x - playerTarget.position.x;
        const dy = jet.position.y - playerTarget.position.y;
        const dz = jet.position.z - playerTarget.position.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > 1e-3 && dSq < 95 * 95) {
          const d = Math.sqrt(dSq);
          const push = ((95 - d) / 95) * 1.1;
          _sepVec.x += (dx / d) * push;
          _sepVec.y += (dy / d) * push;
          _sepVec.z += (dz / d) * push;
        }
      }
      _desiredDir.addScaledVector(_sepVec, 1.15);

      // 3. World boundary turnback (worldRadius = 2200)
      const distXZ = Math.hypot(jet.position.x, jet.position.z);
      const boundaryStart = Math.max(600, this.worldRadius - 280);
      if (distXZ > boundaryStart) {
        const pullStrength = THREE.MathUtils.clamp((distXZ - boundaryStart) / 280, 0, 1.5);
        _aimPos
          .set(
            jet.homeSector.center.x - jet.position.x,
            jet.homeSector.center.y - jet.position.y,
            jet.homeSector.center.z - jet.position.z
          )
          .normalize();
        _desiredDir.lerp(_aimPos, Math.min(0.92, pullStrength * 0.78));
      }

      // 4. Altitude ceiling & terrain clearance (getHeightAt(x, z) + 45 + lookahead)
      if (jet.position.y > 780) {
        _desiredDir.y = Math.min(_desiredDir.y, -0.35);
      }

      const groundHere = this._sampleGround(jet.position.x, jet.position.z);
      _lookAhead1.copy(jet.position).addScaledVector(_fwd, 155);
      _lookAhead2.copy(jet.position).addScaledVector(_fwd, 320);
      const groundAhead1 = this._sampleGround(_lookAhead1.x, _lookAhead1.z);
      const groundAhead2 = this._sampleGround(_lookAhead2.x, _lookAhead2.z);
      const minSafeY = Math.max(groundHere + 45, groundAhead1 + 58, groundAhead2 + 65, 62);

      if (jet.position.y < minSafeY + 55) {
        const urgency = THREE.MathUtils.clamp((minSafeY + 55 - jet.position.y) / 70, 0, 1);
        _desiredDir.y = Math.max(_desiredDir.y, 0.35 + urgency * 0.85);
      }

      if (_desiredDir.lengthSq() < 1e-5) {
        _desiredDir.copy(_fwd);
      } else {
        _desiredDir.normalize();
      }

      // 5. Smooth banked turn orientation (roll wings dynamically into turns & barrel rolls)
      const turnLateral = _desiredDir.dot(_right);
      const pitchDelta = _desiredDir.dot(_up);
      const bankFactor = THREE.MathUtils.clamp(turnLateral * 2.35 + extraBankOffset, -1.55, 1.55);
      _desiredUp.copy(WORLD_UP).addScaledVector(_right, bankFactor).normalize();

      _aimPos.copy(jet.position).add(_desiredDir);
      _targetBasis.lookAt(jet.position, _aimPos, _desiredUp);
      _targetQuat.setFromRotationMatrix(_targetBasis);

      const rotStep = Math.min(1, jet.turnRate * stepDt * (jet.afterburnerActive ? 1.6 : 1.45));
      jet.quaternion.slerp(_targetQuat, rotStep).normalize();

      // Update airspeed dynamically (afterburner energy boost vs cornering bleed)
      const targetSpeed = jet.afterburnerActive
        ? jet.maxSpeed
        : jet.baseSpeed * (1.06 - Math.abs(turnLateral) * 0.18);
      jet.speed = THREE.MathUtils.lerp(jet.speed, targetSpeed, 1 - Math.exp(-1.7 * stepDt));

      _fwd.copy(LOCAL_FORWARD).applyQuaternion(jet.quaternion).normalize();
      jet.velocity.copy(_fwd).multiplyScalar(jet.speed);
      jet.position.addScaledVector(jet.velocity, stepDt);

      // Hard terrain & world radius floor clamp
      const finalGround = this._sampleGround(jet.position.x, jet.position.z);
      if (jet.position.y < finalGround + 45) {
        jet.position.y = finalGround + 45;
        if (jet.velocity.y < 0) jet.velocity.y = 0;
      }
      const postXZ = Math.hypot(jet.position.x, jet.position.z);
      if (postXZ > this.worldRadius) {
        const s = this.worldRadius / postXZ;
        jet.position.x *= s;
        jet.position.z *= s;
      }

      jet.model.root.position.copy(jet.position);
      jet.model.root.quaternion.copy(jet.quaternion);
      jet.headingDeg = computeHeadingDegFromVelOrQuat(jet.velocity, jet.quaternion);
      jet.maneuver = jet.maneuverState;

      // Animate all 6 control surfaces smoothly (ailerons, elevators, rudders) & afterburners
      const surfLerp = 1 - Math.exp(-10 * stepDt);
      const targetAileron = THREE.MathUtils.clamp(turnLateral * 0.55 + extraBankOffset * 0.25, -0.45, 0.45);
      const targetElevator = THREE.MathUtils.clamp(-pitchDelta * 0.48, -0.38, 0.38);
      const targetRudder = THREE.MathUtils.clamp(turnLateral * 0.34, -0.35, 0.35);

      jet.animAileron = THREE.MathUtils.lerp(jet.animAileron, targetAileron, surfLerp);
      jet.animElevator = THREE.MathUtils.lerp(jet.animElevator, targetElevator, surfLerp);
      jet.animRudder = THREE.MathUtils.lerp(jet.animRudder, targetRudder, surfLerp);

      const surf = jet.model.controlSurfaces;
      if (surf) {
        if (surf.aileronL) surf.aileronL.rotation.x = jet.animAileron;
        if (surf.aileronR) surf.aileronR.rotation.x = -jet.animAileron;
        if (surf.elevatorL) surf.elevatorL.rotation.x = jet.animElevator;
        if (surf.elevatorR) surf.elevatorR.rotation.x = jet.animElevator;
        if (surf.rudderL) surf.rudderL.rotation.y = jet.animRudder;
        if (surf.rudderR) surf.rudderR.rotation.y = jet.animRudder;
      }

      const abs = jet.model.afterburners;
      if (Array.isArray(abs)) {
        const speedRatio = THREE.MathUtils.clamp(jet.speed / Math.max(1, jet.maxSpeed), 0.3, 1.1);
        const flicker = Math.sin(this._elapsed * 48 + i * 1.7) * 0.12 + Math.cos(this._elapsed * 73 + i) * 0.06;
        const lenScale = (jet.afterburnerActive ? 1.35 : 0.72) + speedRatio * 0.55 + flicker;
        const radScale = (jet.afterburnerActive ? 1.14 : 0.86) + flicker * 0.25;
        for (let a = 0; a < abs.length; a++) {
          const ab = abs[a];
          const base = ab.userData._aiBaseScale;
          if (base) {
            ab.scale.set(base.x * radScale, base.y * radScale, base.z * lenScale);
          } else {
            ab.scale.set(radScale, radScale, lenScale);
          }
          if (ab.material && 'opacity' in ab.material) {
            ab.material.opacity = jet.afterburnerActive ? 0.88 : 0.54;
          }
        }
      }

      // Wingtip team contrail ribbons
      _right.copy(LOCAL_RIGHT).applyQuaternion(jet.quaternion).normalize();
      const offsets = jet.model.wingtipOffsets;
      if (Array.isArray(offsets) && offsets.length >= 2) {
        _tipL.copy(offsets[0]).applyQuaternion(jet.quaternion).add(jet.position);
        _tipR.copy(offsets[1]).applyQuaternion(jet.quaternion).add(jet.position);
      } else {
        _tipL.set(-6.9, 0, 3.6).applyQuaternion(jet.quaternion).add(jet.position);
        _tipR.set(6.9, 0, 3.6).applyQuaternion(jet.quaternion).add(jet.position);
      }
      jet.trailSampleAccum += stepDt;
      const sampleNow = jet.trailSampleAccum >= AI_TRAIL_SAMPLE_INTERVAL;
      if (sampleNow) jet.trailSampleAccum %= AI_TRAIL_SAMPLE_INTERVAL;
      updateAiTrailRibbon(jet.trailL, _tipL, _right, stepDt, sampleNow);
      updateAiTrailRibbon(jet.trailR, _tipR, _right, stepDt, sampleNow);

      // Damage smoke when hp <= 40
      if (jet.hp <= 40 && activeWeaponSys) {
        jet.smokeTimer -= stepDt;
        if (jet.smokeTimer <= 0) {
          jet.smokeTimer = 0.065;
          _smokePos.copy(jet.position).addScaledVector(_fwd, -7.5);
          _smokeVel.copy(_fwd).multiplyScalar(-15).add(
            _v0.set((Math.random() - 0.5) * 4, 2 + Math.random() * 3, (Math.random() - 0.5) * 4)
          );
          activeWeaponSys.spawnSmokePuff(_smokePos, _smokeVel, {
            startScale: 1.15,
            endScale: 5.8,
            duration: 1.35,
            opacity: 0.62,
            color: jet.hp <= 20 ? 0x1e293b : 0x475569,
            endColor: 0x0f172a,
          });
        }
      }

      // 6. Smart combat weapon firing (Clear LOF Missiles + Lead-Pursuit Autocannon)
      if (combatActive && activeWeaponSys && target && target.alive !== false && jet.spawnProtection <= 0) {
        if (target.id === 'player' && jet.team === 'red' && targetDist < 1850 && dotToTarget > 0.85) {
          jet.isLockingPlayer = true;
          playerLockedNow = true;
        }

        const clearLof = this._hasClearLineOfFire(jet, targetDist, playerTarget);

        // Launch homing missile inside firing envelope & clear LOF
        if (
          clearLof &&
          jet.missileCooldown <= 0 &&
          targetDist > 240 &&
          targetDist < 1850 &&
          dotToTarget > 0.85 &&
          activeMissileCount < 18
        ) {
          _originTmp.set(i % 2 === 0 ? -2.8 : 2.8, -0.5, 0.8).applyQuaternion(jet.quaternion).add(jet.position);
          activeWeaponSys.fireMissile({
            shooterId: jet.id,
            shooterCallsign: jet.callsign,
            team: jet.team,
            shooterTeam: jet.team,
            origin: _originTmp,
            quaternion: jet.quaternion,
            initialSpeed: jet.speed,
            target,
            targetId: target.id,
            wasLocked: true,
            damage: 20,
          });
          jet.missileCooldown = 6.2 + Math.random() * 3.8;

          if (target.id === 'player' && jet.team === 'red') {
            playerLockedNow = true;
            incomingPlayerCount += 1;
            if (this._playerLockAlertCooldown <= 0) {
              this._playerLockAlertCooldown = 1.4;
              this.onPlayerLocked?.({
                locked: true,
                incoming: true,
                attackerId: jet.id,
                attackerCallsign: jet.callsign,
                distance: targetDist,
                incomingCount: incomingPlayerCount,
              });
            }
          }
        }

        // Lead-pursuit autocannon burst
        if (clearLof && targetDist > 65 && targetDist < 720) {
          const bulletLeadT = targetDist / 960;
          _aimPos
            .copy(target.position)
            .addScaledVector(target.velocity || _zeroVec, bulletLeadT);
          _gunDir.subVectors(_aimPos, jet.position).normalize();
          const dotLead = _fwd.dot(_gunDir);

          if (dotLead > 0.975) {
            if (jet.gunBurstRemaining <= 0 && jet.gunCooldown <= 0) {
              jet.gunBurstRemaining = 6;
            }
            if (jet.gunBurstRemaining > 0 && jet.gunCooldown <= 0) {
              _originTmp.set(0, -0.15, -9.8).applyQuaternion(jet.quaternion).add(jet.position);
              _gunDir
                .add(
                  _v0.set(
                    (Math.random() - 0.5) * 0.018,
                    (Math.random() - 0.5) * 0.018,
                    (Math.random() - 0.5) * 0.018
                  )
                )
                .normalize();
              activeWeaponSys.fireBullet({
                shooterId: jet.id,
                shooterCallsign: jet.callsign,
                team: jet.team,
                shooterTeam: jet.team,
                origin: _originTmp,
                direction: _gunDir,
                speed: 960,
                damage: 5,
                muzzleFlash: false,
              });
              jet.gunBurstRemaining -= 1;
              jet.gunCooldown = jet.gunBurstRemaining > 0 ? 0.12 : 1.15;
            }
          }
        }
      }
    }

    if (playerLockedNow && !this._incomingWarning && this._playerLockAlertCooldown <= 0) {
      this._playerLockAlertCooldown = 1.8;
      this.onPlayerLocked?.({
        locked: true,
        incoming: incomingPlayerCount > 0,
        incomingCount: incomingPlayerCount,
      });
    }
    this._incomingWarning = playerLockedNow;
    this._incomingCount = incomingPlayerCount;
    this._incomingAttacker = this._computeIncomingAttacker(playerState, activeMissiles);

    return this._buildStatusSnapshot();
  }

  _buildStatusSnapshot() {
    return {
      jets: this.jets,
      incomingWarning: this._incomingWarning,
      incomingCount: this._incomingCount,
      incomingAttacker: this._incomingAttacker,
      teamCounts: this.getTeamCounts(),
    };
  }

  /**
   * Return the highest-priority hostile attacker locking or firing on the player.
   */
  getIncomingAttacker() {
    return this._incomingAttacker;
  }

  /**
   * @returns {{ blueAi: number, blueTotal: number, redAi: number, redTotal: number, totalAi: number }}
   */
  getTeamCounts() {
    let blueAi = 0;
    let redAi = 0;
    for (let i = 0; i < this.jets.length; i++) {
      if (this.jets[i].team === 'blue') blueAi += 1;
      else redAi += 1;
    }
    return {
      blueAi,
      blueTotal: blueAi + 1,
      redAi,
      redTotal: redAi,
      totalAi: this.jets.length,
    };
  }

  /**
   * Rich contact telemetry array for HUD IFF markers, off-screen arrow, and tactical radar.
   */
  getCombatContacts() {
    return this.jets.map((j) => ({
      id: j.id,
      callsign: j.callsign,
      team: j.team,
      jetId: j.jetId,
      position: j.position,
      velocity: j.velocity,
      quaternion: j.quaternion,
      headingDeg: computeHeadingDegFromVelOrQuat(j.velocity, j.quaternion),
      speed: j.speed,
      alive: j.alive,
      hp: j.hp,
      maxHp: j.maxHp,
      targetId: j.targetId,
      isLockingPlayer: j.isLockingPlayer,
      sector: j.homeSector?.name || '',
      maneuver: j.maneuverState,
    }));
  }

  /**
   * Lightweight jet telemetry array for HUD radar & combatState (aliases `getCombatContacts()`).
   */
  getRadarContacts() {
    return this.getCombatContacts();
  }

  /**
   * Clean up Three.js objects, geometries, and materials.
   */
  dispose() {
    if (_activeAiManager === this) {
      _activeAiManager = null;
    }
    for (let i = 0; i < this.jets.length; i++) {
      const jet = this.jets[i];
      jet.trailL.geometry.dispose();
      jet.trailL.material.dispose();
      jet.trailR.geometry.dispose();
      jet.trailR.material.dispose();
    }
    this._beaconGeo.dispose();
    this._beaconBlueMat.dispose();
    this._beaconRedMat.dispose();
    if (this.scene) {
      this.scene.remove(this.root);
      this.scene.remove(this.trailsRoot);
    }
    this.jets.length = 0;
    this.jetsById.clear();
  }
}
