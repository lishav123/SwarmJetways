import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { JET_CATALOG, getJetMeta } from '../src/jets/jetCatalog.js';
import { createJetModel, createJetExportGroup } from '../src/jets/jetFactory.js';
import { buildOpenWorld } from '../src/world/worldBuilder.js';
import {
  TEXTURE_PATHS,
  isBrowserTextureEnvironment,
  loadGameTextures,
  applyTerrainTextures,
  applyOceanTextures,
  applyShipTextures,
  applyRunwayTextures,
  applyCityTextures,
  applyJetTextures,
  getSmokeFireTexture,
  createSkyEnvironmentMap,
  disposeTextures,
} from '../src/world/textureManager.js';
import { FlightPhysics } from '../src/flight/flightPhysics.js';
import { WeaponSystem, MISSILE_DAMAGE } from '../src/combat/weaponSystem.js';
import { AiPilotManager } from '../src/combat/aiPilotManager.js';
import {
  MatchController,
  MATCH_DURATION_SECONDS,
  PLAYER_MAX_MISSILES,
  PLAYER_MAX_FLARES,
} from '../src/combat/matchController.js';
import {
  inspectExportGroup,
  generateObjText,
  formatBytes,
  formatNumber,
} from '../src/export/objExporterService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function parseObjSummary(objText) {
  let objectCount = 0;
  let vertexCount = 0;
  let normalCount = 0;
  let texCoordCount = 0;
  let faceCount = 0;
  let maxVertexIndex = 0;
  let maxNormalIndex = 0;
  let invalidFaceIndex = false;
  const objectNames = [];

  const lines = objText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('o ')) {
      objectCount += 1;
      objectNames.push(line.slice(2).trim());
    } else if (line.startsWith('v ')) {
      vertexCount += 1;
    } else if (line.startsWith('vn ')) {
      normalCount += 1;
    } else if (line.startsWith('vt ')) {
      texCoordCount += 1;
    } else if (line.startsWith('f ')) {
      faceCount += 1;
      const tokens = line.slice(2).trim().split(/\s+/);
      for (let t = 0; t < tokens.length; t++) {
        const parts = tokens[t].split('/');
        const vIdx = Number(parts[0]);
        if (!Number.isInteger(vIdx) || vIdx < 1) invalidFaceIndex = true;
        else if (vIdx > maxVertexIndex) maxVertexIndex = vIdx;
        if (parts[2]) {
          const nIdx = Number(parts[2]);
          if (!Number.isInteger(nIdx) || nIdx < 1) invalidFaceIndex = true;
          else if (nIdx > maxNormalIndex) maxNormalIndex = nIdx;
        }
      }
    }
  }

  return {
    objectCount,
    objectNames,
    vertexCount,
    normalCount,
    texCoordCount,
    faceCount,
    maxVertexIndex,
    maxNormalIndex,
    invalidFaceIndex,
    hasNaNText: /\b(NaN|Infinity|-Infinity)\b/i.test(objText),
  };
}

function assertValidObjOutput(label, group, options, constraints = {}) {
  const inspected = inspectExportGroup(group);
  assert.equal(inspected.hasInstancedMesh, false, `${label}: must contain zero InstancedMesh`);
  assert.equal(inspected.hasNaN, false, `${label}: geometry inspection reported NaN/Infinity`);
  assert.ok(inspected.meshCount > 0, `${label}: must contain at least 1 mesh`);

  const { objText, stats } = generateObjText(group, options);
  assert.equal(typeof objText, 'string', `${label}: objText must be a string`);
  assert.ok(objText.length > 0, `${label}: objText must be non-empty`);
  assert.equal(stats.hasInstancedMesh, false, `${label}: stats.hasInstancedMesh must be false`);
  assert.equal(stats.hasNaN, false, `${label}: stats.hasNaN must be false`);

  const parsed = parseObjSummary(objText);
  assert.equal(parsed.hasNaNText, false, `${label}: OBJ text contains NaN/Infinity`);
  assert.equal(parsed.invalidFaceIndex, false, `${label}: OBJ contains invalid face index`);
  assert.ok(parsed.maxVertexIndex <= parsed.vertexCount, `${label}: face vertex index (${parsed.maxVertexIndex}) > vertexCount (${parsed.vertexCount})`);
  assert.ok(parsed.maxNormalIndex <= parsed.normalCount, `${label}: face normal index (${parsed.maxNormalIndex}) > normalCount (${parsed.normalCount})`);
  assert.ok(parsed.objectCount >= (constraints.minObjects ?? 1), `${label}: expected >= ${constraints.minObjects ?? 1} 'o ' records, got ${parsed.objectCount}`);
  assert.ok(parsed.vertexCount > 0, `${label}: expected 'v ' records`);
  assert.ok(parsed.normalCount > 0, `${label}: expected 'vn ' records`);
  assert.ok(parsed.faceCount > (constraints.minTriangles ?? 0), `${label}: expected > ${constraints.minTriangles ?? 0} 'f ' faces, got ${parsed.faceCount}`);

  if (constraints.maxTriangles !== undefined) {
    assert.ok(
      stats.triangleCount <= constraints.maxTriangles,
      `${label}: triangleCount (${stats.triangleCount}) exceeds cap ${constraints.maxTriangles}`
    );
  }

  if (Array.isArray(constraints.requiredObjectPrefixes)) {
    for (const prefix of constraints.requiredObjectPrefixes) {
      const matched = parsed.objectNames.some((name) => name === prefix || name.startsWith(prefix));
      assert.ok(
        matched,
        `${label}: expected an 'o ' object matching "${prefix}" in [${parsed.objectNames.slice(0, 15).join(', ')}...]`
      );
    }
  }

  return { inspected, stats, parsed, objText };
}

function assertFiniteFlightState(state, stepLabel) {
  const nums = [
    state.position.x,
    state.position.y,
    state.position.z,
    state.quaternion.x,
    state.quaternion.y,
    state.quaternion.z,
    state.quaternion.w,
    state.velocity.x,
    state.velocity.y,
    state.velocity.z,
    state.speed,
    state.mach,
    state.throttle,
    state.gForce,
    state.pitchDeg,
    state.rollDeg,
    state.headingDeg,
    state.altitudeAGL,
    state.altitudeASL,
  ];
  for (let i = 0; i < nums.length; i++) {
    assert.ok(Number.isFinite(nums[i]), `${stepLabel}: non-finite telemetry value at index ${i}`);
  }
  const qLen = state.quaternion.length();
  assert.ok(Math.abs(qLen - 1) < 1e-2, `${stepLabel}: quaternion drift (len=${qLen})`);
}

function run() {
  console.log('=== Fighter Jet Open World — Node Export & Physics Verification ===\n');

  // 1. Verify all 3 jets
  const expectedJetIds = ['f22-raptor', 'su57-strike', 'x02-valkyrie'];
  assert.deepEqual(
    JET_CATALOG.map((j) => j.id),
    expectedJetIds,
    'JET_CATALOG IDs mismatch'
  );

  const jetResults = [];
  for (const jetId of expectedJetIds) {
    const meta = getJetMeta(jetId);
    assert.equal(meta.id, jetId);

    const exportGroup = createJetExportGroup(jetId);
    const res = assertValidObjOutput(
      `JetExportGroup(${jetId})`,
      exportGroup,
      {
        modelName: meta.filename.replace(/\.obj$/i, ''),
        centerAtOrigin: true,
        resetRootTransform: true,
      },
      { minObjects: 5, minTriangles: 100 }
    );

    // Also verify createJetModel() excludes VFX (afterburners, navLights) from exportGroup
    // and keeps exportGroup non-mutated even when root is posed in flight.
    const model = createJetModel(jetId);
    assert.ok(model.root instanceof THREE.Group, `${jetId}: missing root`);
    assert.ok(model.exportGroup instanceof THREE.Group, `${jetId}: missing exportGroup`);
    assert.ok(Array.isArray(model.afterburners) && model.afterburners.length > 0, `${jetId}: missing afterburners`);
    assert.ok(Array.isArray(model.navLights) && model.navLights.length > 0, `${jetId}: missing navLights`);
    assert.equal(model.wingtipOffsets?.length, 2, `${jetId}: wingtipOffsets must have 2 vectors`);
    assert.ok(Number.isFinite(model.boundingRadius) && model.boundingRadius > 3, `${jetId}: invalid boundingRadius`);
    for (const key of ['aileronL', 'aileronR', 'elevatorL', 'elevatorR', 'rudderL', 'rudderR']) {
      assert.ok(model.controlSurfaces?.[key], `${jetId}: missing controlSurface.${key}`);
    }

    // Pose root far away and rotated, then export model.exportGroup
    model.root.position.set(420, 310, -880);
    model.root.rotation.set(0.35, 1.2, -0.45);
    model.root.updateMatrixWorld(true);
    const modelExportRes = assertValidObjOutput(
      `JetModel.exportGroup(${jetId})`,
      model.exportGroup,
      {
        modelName: `${jetId}_posed`,
        centerAtOrigin: true,
        resetRootTransform: true,
      },
      { minObjects: 5, minTriangles: 100 }
    );
    assert.equal(
      modelExportRes.stats.triangleCount,
      res.stats.triangleCount,
      `${jetId}: createJetModel().exportGroup triangle count differs from createJetExportGroup()`
    );
    assert.ok(
      Math.abs(model.root.position.x - 420) < 1e-6,
      `${jetId}: generateObjText mutated source root position`
    );

    // Verify team tinting (blue vs red vs player), excludeFromObj, and Node-safe applyTexturePack
    const teamBlueModel = createJetModel(jetId, { team: 'blue', excludeFromObj: true });
    const teamPlayerModel = createJetModel(jetId, { team: 'blue', isPlayer: true });
    const teamRedModel = createJetModel(jetId, { team: 'red', excludeFromObj: true });

    const collectColors = (grp) => {
      const hexSet = new Set();
      grp.traverse((child) => {
        if (child.isMesh && child.material?.color) {
          hexSet.add(child.material.color.getHex());
        }
      });
      return hexSet;
    };
    const blueColors = collectColors(teamBlueModel.exportGroup);
    const redColors = collectColors(teamRedModel.exportGroup);
    const playerColors = collectColors(teamPlayerModel.exportGroup);
    assert.notDeepEqual(
      Array.from(blueColors).sort(),
      Array.from(redColors).sort(),
      `${jetId}: blue and red team liveries must have distinct colors`
    );
    assert.notDeepEqual(
      Array.from(playerColors).sort(),
      Array.from(redColors).sort(),
      `${jetId}: player and red team liveries must have distinct colors`
    );
    assert.equal(teamRedModel.root.userData.excludeFromObj, true, `${jetId}: red model root missing excludeFromObj`);
    assert.equal(
      teamRedModel.exportGroup.userData.excludeFromObj,
      true,
      `${jetId}: red model exportGroup missing excludeFromObj`
    );

    const nodePack = loadGameTextures();
    assert.equal(nodePack.isNode, true, 'loadGameTextures() must report isNode=true in Node');
    assert.equal(isBrowserTextureEnvironment(), false, 'isBrowserTextureEnvironment() must be false in Node');
    assert.equal(teamRedModel.applyTexturePack(nodePack), false, 'applyTexturePack must safely no-op in Node');
    assert.equal(applyJetTextures(teamRedModel.exportGroup, nodePack), false, 'applyJetTextures must safely no-op in Node');
    assert.equal(getSmokeFireTexture(nodePack), null, 'getSmokeFireTexture must return null in Node');
    assert.equal(createSkyEnvironmentMap(null, null), null, 'createSkyEnvironmentMap must return null in Node');
    const cleanAfterTeamRes = assertValidObjOutput(
      `JetExportGroupAfterTeam(${jetId})`,
      createJetExportGroup(jetId),
      {
        modelName: `${jetId}_clean`,
        centerAtOrigin: true,
        resetRootTransform: true,
      },
      { minObjects: 5, minTriangles: 100 }
    );
    assert.equal(
      cleanAfterTeamRes.stats.triangleCount,
      res.stats.triangleCount,
      `${jetId}: team-tinted createJetModel affected createJetExportGroup()`
    );

    jetResults.push({
      id: jetId,
      name: meta.name,
      meshes: res.stats.meshCount,
      objects: res.parsed.objectCount,
      vertices: res.stats.vertexCount,
      triangles: res.stats.triangleCount,
      bytes: res.stats.byteSize,
      durationMs: res.stats.durationMs,
    });
  }

  console.log('1) Fighter Jets OBJ Verification: PASS');
  for (const r of jetResults) {
    console.log(
      `   - ${r.id} (${r.name}): ${r.objects} OBJ objects, ${r.meshes} meshes, ${formatNumber(r.vertices)} verts, ${formatNumber(r.triangles)} tris, ${formatBytes(r.bytes)} (${r.durationMs} ms)`
    );
  }

  // 2. Verify Open World build & 3 export groups
  const world = buildOpenWorld();
  assert.ok(world.worldRoot instanceof THREE.Group, 'worldRoot missing');
  assert.ok(world.exportAllGroup instanceof THREE.Group, 'exportAllGroup missing');
  assert.ok(world.exportTerrainGroup instanceof THREE.Group, 'exportTerrainGroup missing');
  assert.ok(world.exportStructuresGroup instanceof THREE.Group, 'exportStructuresGroup missing');
  assert.equal(typeof world.getHeightAt, 'function');
  assert.equal(typeof world.getGroundHeightAt, 'function');
  assert.ok(Array.isArray(world.landmarks) && world.landmarks.length >= 6, 'expected >= 6 landmarks');
  assert.ok(Array.isArray(world.skyRings) && world.skyRings.length >= 10, 'expected >= 10 skyRings');
  assert.ok(Array.isArray(world.ships) && world.ships.length === 4, 'expected 4 naval ships');
  assert.ok(world.harbor?.group instanceof THREE.Group, 'harbor.group missing');
  assert.ok(world.terrainMesh?.isMesh && world.oceanMesh?.isMesh, 'terrainMesh/oceanMesh missing');
  assert.ok(world.runwayMesh?.isMesh && world.cityMesh?.isMesh, 'runwayMesh/cityMesh missing');
  assert.ok(world.airbaseSpawn?.position instanceof THREE.Vector3, 'airbaseSpawn.position missing');

  const texEntries = Object.entries(TEXTURE_PATHS);
  assert.equal(texEntries.length, 9, `Expected 9 TEXTURE_PATHS, got ${texEntries.length}`);
  for (const [key, relUrl] of texEntries) {
    assert.ok(relUrl.startsWith('./textures/'), `TEXTURE_PATHS.${key} must use relative ./textures/ path, got ${relUrl}`);
    const diskPath = path.join(PROJECT_ROOT, 'public', relUrl.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(diskPath), `Missing texture PNG on disk for ${key}: ${diskPath}`);
  }

  const nodeTexPack = loadGameTextures();
  assert.equal(applyTerrainTextures(world.terrainMesh, nodeTexPack), false);
  assert.equal(applyOceanTextures(world.oceanMesh, nodeTexPack).applied, false);
  assert.equal(applyShipTextures(world.exportStructuresGroup, nodeTexPack), false);
  assert.equal(applyRunwayTextures(world.exportStructuresGroup, nodeTexPack), false);
  assert.equal(applyCityTextures(world.exportStructuresGroup, nodeTexPack), false);
  assert.equal(
    world.applyTexturePack(nodeTexPack, {
      applyTerrainTextures,
      applyOceanTextures,
      applyShipTextures,
      applyRunwayTextures,
      applyCityTextures,
    }).applied,
    false
  );
  disposeTextures(nodeTexPack);
  world.update(0.016, 1.5);

  const worldAll = assertValidObjOutput(
    'world.exportAllGroup',
    world.exportAllGroup,
    { modelName: 'open_world', centerAtOrigin: false, resetRootTransform: true },
    {
      minObjects: 10,
      minTriangles: 1000,
      maxTriangles: 250000,
      requiredObjectPrefixes: [
        'World_Terrain',
        'World_Ocean',
        'Palm_Trunks',
        'Palm_Fronds',
        'Coastal_Rocks_Reefs',
        'Airbase_Runway',
        'Aircraft_Carrier',
        'Naval_Destroyer_1_',
        'Naval_Destroyer_2_',
        'Naval_Supply_Tanker_',
        'Solstice_Harbor_',
      ],
    }
  );

  const worldTerrain = assertValidObjOutput(
    'world.exportTerrainGroup',
    world.exportTerrainGroup,
    { modelName: 'open_world_terrain', centerAtOrigin: false, resetRootTransform: true },
    {
      minObjects: 2,
      minTriangles: 1000,
      maxTriangles: 250000,
      requiredObjectPrefixes: ['World_Terrain', 'World_Ocean'],
    }
  );

  const worldStructures = assertValidObjOutput(
    'world.exportStructuresGroup',
    world.exportStructuresGroup,
    { modelName: 'open_world_structures', centerAtOrigin: false, resetRootTransform: true },
    {
      minObjects: 5,
      minTriangles: 500,
      maxTriangles: 250000,
      requiredObjectPrefixes: [
        'Airbase_Runway',
        'Aircraft_Carrier',
        'Naval_Destroyer_1_',
        'Naval_Destroyer_2_',
        'Naval_Supply_Tanker_',
        'Solstice_Harbor_',
        'Canyon_Arch',
        'Coastal_City',
        'Coastal_Lighthouse',
      ],
    }
  );

  console.log('\n2) Open World OBJ Verification: PASS');
  for (const [label, res] of [
    ['exportAllGroup', worldAll],
    ['exportTerrainGroup', worldTerrain],
    ['exportStructuresGroup', worldStructures],
  ]) {
    console.log(
      `   - ${label}: ${res.parsed.objectCount} OBJ objects, ${res.stats.meshCount} meshes, ${formatNumber(res.stats.vertexCount)} verts, ${formatNumber(res.stats.triangleCount)} tris, ${formatBytes(res.stats.byteSize)} (${res.stats.durationMs} ms)`
    );
  }
  console.log(`   - Landmarks: ${world.landmarks.map((l) => l.name).join(', ')}`);
  console.log(`   - Sky Rings: ${world.skyRings.length}`);

  // 3. Verify FlightPhysics 600+ simulation steps
  const physics = new FlightPhysics({
    getHeightAt: world.getHeightAt,
    worldRadius: 2350,
  });
  const activeModel = createJetModel('x02-valkyrie');
  physics.setSpecs(activeModel.meta.specs);
  physics.reset({
    position: world.airbaseSpawn.position.clone(),
    heading: world.airbaseSpawn.heading,
    speed: 145,
  });

  let maxSpeedObserved = 0;
  let minAglObserved = Infinity;
  let terrainWarningTriggered = false;
  let crashedOrSkimmed = false;
  const dt = 1 / 60;

  for (let step = 0; step < 660; step++) {
    let controls;
    if (step < 120) {
      // Takeoff climb + afterburner
      controls = { pitch: 0.35, roll: 0, yaw: 0, throttleDelta: 1, afterburner: true, airbrake: false };
    } else if (step < 240) {
      // Banked turn + afterburner
      controls = { pitch: 0.25, roll: 0.75, yaw: 0.15, throttleDelta: 1, afterburner: true, airbrake: false };
    } else if (step < 340) {
      // Level + airbrake deceleration
      controls = { pitch: 0.05, roll: -0.3, yaw: 0, throttleDelta: -0.8, afterburner: false, airbrake: true };
    } else if (step < 500) {
      // Dive near terrain: position over coastal/ocean sector at low altitude to verify warning + bounce/recovery
      if (step === 340) {
        physics.reset({
          position: new THREE.Vector3(0, 95, 1350),
          heading: Math.PI,
          speed: 170,
        });
      }
      controls = { pitch: -0.65, roll: 0, yaw: 0, throttleDelta: 0.4, afterburner: false, airbrake: false };
    } else {
      // Boundary turnback test: teleport once at step 500 near world boundary heading outward
      if (step === 500) {
        physics.reset({
          position: new THREE.Vector3(2310, 260, 0),
          heading: Math.PI / 2, // +X outward toward boundary
          speed: 260,
        });
      }
      controls = { pitch: 0.0, roll: 0.0, yaw: 0, throttleDelta: 1, afterburner: true, airbrake: false };
    }

    const state = physics.update(dt, controls, activeModel.controlSurfaces);
    assertFiniteFlightState(state, `FlightPhysics step ${step}`);

    if (state.speed > maxSpeedObserved) maxSpeedObserved = state.speed;
    if (state.altitudeAGL < minAglObserved) minAglObserved = state.altitudeAGL;
    if (state.terrainWarning) terrainWarningTriggered = true;
    const groundY = world.getHeightAt(state.position.x, state.position.z);
    if (state.crashed || state.altitudeAGL < 5) crashedOrSkimmed = true;
    assert.ok(
      state.position.y >= groundY - 0.5,
      `step ${step}: aircraft penetrated below terrain (y=${state.position.y.toFixed(2)}, ground=${groundY.toFixed(2)})`
    );
    assert.ok(
      Number.isFinite(activeModel.controlSurfaces.aileronL.rotation.x) &&
        Number.isFinite(activeModel.controlSurfaces.elevatorL.rotation.x) &&
        Number.isFinite(activeModel.controlSurfaces.rudderL.rotation.y),
      `step ${step}: non-finite controlSurface rotation`
    );

    if (step === 659) {
      const radialDist = Math.hypot(state.position.x, state.position.z);
      assert.ok(
        radialDist <= 2450,
        `boundary turnback failed: radialDist=${radialDist.toFixed(1)}m exceeds safe cap`
      );
    }
  }

  assert.equal(terrainWarningTriggered, true, 'expected terrainWarning to trigger during low-altitude dive');
  assert.equal(crashedOrSkimmed, true, 'expected terrain collision/recovery clamp to engage during dive');

  // Quick spec check for remaining 2 jets
  for (const jetId of ['f22-raptor', 'su57-strike']) {
    const m = createJetModel(jetId);
    physics.setSpecs(m.meta.specs);
    physics.reset({ position: new THREE.Vector3(0, 200, 0), heading: 0, speed: m.meta.specs.cruiseSpeed });
    for (let i = 0; i < 60; i++) {
      const st = physics.update(dt, { pitch: 0.2, roll: 0.5, yaw: 0.1, throttleDelta: 0.5, afterburner: true, airbrake: false }, m.controlSurfaces);
      assertFiniteFlightState(st, `${jetId} step ${i}`);
    }
  }

  console.log('\n3) FlightPhysics 660-Step Simulation Verification: PASS');
  console.log(
    `   - Max speed: ${maxSpeedObserved.toFixed(1)} kts | Min AGL: ${minAglObserved.toFixed(2)} m | Terrain warning triggered: ${terrainWarningTriggered} | Ground clamp/recovery active: ${crashedOrSkimmed}`
  );

  // 4. Verify 10v10 Combat Subsystems (Node-safe + OBJ exclusion + 5-missile-hit destruction & match reset)
  const combatScene = new THREE.Scene();
  let explosionCount = 0;
  const weaponSystem = new WeaponSystem(combatScene, {
    onExplosion: () => {
      explosionCount += 1;
    },
  });
  const aiPilotManager = new AiPilotManager(combatScene, {
    weaponSystem,
    getHeightAt: world.getHeightAt,
    worldRadius: 2200,
  });
  const matchController = new MatchController({
    durationSeconds: MATCH_DURATION_SECONDS,
    aiPilotManager,
  });

  const counts = aiPilotManager.getTeamCounts();
  assert.deepEqual(counts, { blueAi: 9, blueTotal: 10, redAi: 10, redTotal: 10, totalAi: 19 });
  assert.equal(MISSILE_DAMAGE, 20);
  assert.equal(MATCH_DURATION_SECONDS, 300);
  assert.equal(PLAYER_MAX_MISSILES, 6);
  assert.equal(PLAYER_MAX_FLARES, 6);

  // Verify 10v10 AI squadrons start spread across sectors (not clumped at origin)
  const sectors = new Set(aiPilotManager.jets.map((j) => j.sector).filter(Boolean));
  assert.ok(sectors.size >= 4, `Expected AI spread across >= 4 tactical sectors, got ${sectors.size}`);
  let minPairDist = Infinity;
  let maxOriginDist = 0;
  for (let i = 0; i < aiPilotManager.jets.length; i++) {
    const a = aiPilotManager.jets[i].position;
    maxOriginDist = Math.max(maxOriginDist, Math.hypot(a.x, a.z));
    for (let k = i + 1; k < aiPilotManager.jets.length; k++) {
      const b = aiPilotManager.jets[k].position;
      minPairDist = Math.min(minPairDist, a.distanceTo(b));
    }
  }
  assert.ok(maxOriginDist >= 900, `Expected AI spread across map (>= 900m), got ${maxOriginDist.toFixed(1)}m`);
  assert.ok(minPairDist >= 80, `Expected AI minimum pairwise separation >= 80m, got ${minPairDist.toFixed(1)}m`);

  // Fire missile, bullet, flares, and explosion and verify every combat mesh has excludeFromObj === true
  const redTarget = aiPilotManager.jets.find((j) => j.team === 'red');
  assert.ok(redTarget, 'missing red AI target');
  weaponSystem.fireMissile({
    shooterId: 'player',
    shooterCallsign: 'APEX-01',
    team: 'blue',
    shooterTeam: 'blue',
    origin: new THREE.Vector3(0, 220, 400),
    quaternion: new THREE.Quaternion(),
    initialSpeed: 180,
    target: redTarget,
    targetId: redTarget.id,
    wasLocked: true,
    damage: MISSILE_DAMAGE,
  });
  weaponSystem.fireBullet({
    shooterId: 'player',
    team: 'blue',
    origin: new THREE.Vector3(0, 220, 400),
    direction: new THREE.Vector3(0, 0, -1),
  });
  const flareRes = weaponSystem.deployFlares({
    origin: new THREE.Vector3(0, 220, 400),
    velocity: new THREE.Vector3(0, 0, -160),
    quaternion: new THREE.Quaternion(),
    team: 'blue',
    shooterId: 'player',
    shooterCallsign: 'APEX-01',
  });
  assert.equal(flareRes.count, 6);
  weaponSystem.spawnExplosion(new THREE.Vector3(10, 220, 350), 1.0);

  for (const grp of [aiPilotManager.root, aiPilotManager.trailsRoot, weaponSystem.root]) {
    assert.equal(grp.userData.excludeFromObj, true, `${grp.name} missing excludeFromObj`);
    grp.traverse((child) => {
      assert.equal(child.userData.excludeFromObj, true, `combat child ${child.name} missing excludeFromObj`);
    });
  }

  // Verify 5 locked missile hits = 100% damage -> lastHitBanner + perfectShotEvent + score + respawn
  for (let hit = 1; hit <= 5; hit++) {
    const res = matchController.handleWeaponHit({
      type: 'missile',
      damage: MISSILE_DAMAGE,
      target: redTarget,
      targetId: redTarget.id,
      shooterId: 'player',
      shooterCallsign: 'APEX-01',
      team: 'blue',
      shooterTeam: 'blue',
      wasLocked: true,
      position: redTarget.position.clone(),
    });
    assert.equal(res.damaged, true);
    assert.equal(res.destroyed, hit === 5);
    assert.equal(redTarget.hp, Math.max(0, 100 - hit * 20));
  }
  const combatSnap = matchController.getCombatState({
    jets: aiPilotManager.getCombatContacts(),
    missiles: weaponSystem.getActiveMissiles(),
  });
  assert.ok(combatSnap.lastHitBanner?.text, 'expected lastHitBanner after player kill');
  assert.equal(combatSnap.perfectShotEvent?.type, 'kill', 'expected perfectShotEvent kill trigger');
  assert.equal(redTarget.alive, false);
  assert.equal(matchController.blueScore, 1);
  assert.equal(matchController.playerKills, 1);
  assert.ok(explosionCount >= 2, 'expected explosion callback on destruction');

  // Step 4s to confirm AI jet respawns at 100 HP
  for (let i = 0; i < 80; i++) {
    aiPilotManager.update(0.05, {
      playerState: physics.getState(),
      playerAlive: true,
      weaponSystem,
      combatActive: true,
    });
    weaponSystem.update(0.05, aiPilotManager.jets, world.getHeightAt);
    matchController.update(0.05);
  }
  assert.equal(redTarget.alive, true, 'destroyed AI jet did not respawn');
  assert.equal(redTarget.hp, 100, 'respawned AI jet should have 100 HP');

  matchController.finishMatch();
  assert.equal(matchController.phase, 'finished');
  assert.equal(matchController.winner, 'blue');
  matchController.resetMatch();
  aiPilotManager.resetAll();
  weaponSystem.clear();
  assert.equal(matchController.phase, 'active');
  assert.equal(matchController.timeRemaining, 300);
  assert.equal(matchController.blueScore, 0);
  assert.equal(matchController.redScore, 0);

  aiPilotManager.dispose();
  weaponSystem.dispose();

  console.log('\n4) 10v10 Combat Subsystems & OBJ Exclusion Verification: PASS');
  console.log(`   - Fleet: ${counts.blueAi} Blue AI + Player vs ${counts.redAi} Red AI (20 jets) | Ships: ${world.ships.length} | 5-hit destruction/respawn & match reset verified`);
  console.log('\nALL NODE VERIFICATION CHECKS PASSED.');
}

run();
