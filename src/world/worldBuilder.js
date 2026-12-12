import * as THREE from 'three';
import {
  AIRBASE_ELEVATION,
  SEA_LEVEL,
  getTerrainHeight,
  getWaterDepth
} from './terrainMath.js';
import { buildTerrainAndOcean } from './buildTerrain.js';
import { buildLandmarksAndStructures } from './buildLandmarks.js';
import { buildSkyAndAtmosphere } from './buildSkyAndAtmosphere.js';

export function buildOpenWorld(options = {}) {
  const worldRoot = new THREE.Group();
  worldRoot.name = 'Open_World_Root';

  const exportAllGroup = new THREE.Group();
  exportAllGroup.name = 'Open_World_Export_All';

  const {
    exportTerrainGroup,
    exportFoliageGroup,
    terrainMesh,
    oceanMesh,
    updateOcean
  } = buildTerrainAndOcean();

  const {
    exportStructuresGroup,
    landmarks,
    ships,
    shipGroups,
    runwayMesh,
    taxiMesh,
    cityMesh,
    harbor,
    updateStructures
  } = buildLandmarksAndStructures();

  const {
    atmosphereRoot,
    skyRings,
    fog,
    updateAtmosphere
  } = buildSkyAndAtmosphere();

  // Keep exportTerrainGroup, exportStructuresGroup, and foliage as children of exportAllGroup
  // so every mesh has a single parent and all three export groups work cleanly without reparenting.
  exportAllGroup.add(exportTerrainGroup);
  exportAllGroup.add(exportStructuresGroup);
  exportAllGroup.add(exportFoliageGroup);

  worldRoot.add(exportAllGroup);
  worldRoot.add(atmosphereRoot);

  const getHeightAt = (x, z) => Math.max(getTerrainHeight(x, z), SEA_LEVEL);
  const getGroundHeightAt = (x, z) => getTerrainHeight(x, z);
  const getWaterDepthAt = (x, z) => getWaterDepth(x, z);

  const airbaseSpawn = {
    position: new THREE.Vector3(0, AIRBASE_ELEVATION + 6, 620),
    heading: 0
  };

  let waterUvUpdater = null;
  const setWaterUvUpdater = (updater) => {
    waterUvUpdater = typeof updater === 'function' ? updater : null;
  };

  const applyTexturePack = (texturePack, helpers = {}) => {
    if (
      typeof document === 'undefined' ||
      !texturePack ||
      texturePack.isNode ||
      texturePack.disposed
    ) {
      return { applied: false };
    }
    const {
      applyTerrainTextures,
      applyOceanTextures,
      applyShipTextures,
      applyRunwayTextures,
      applyCityTextures
    } = helpers;

    if (typeof applyTerrainTextures === 'function' && terrainMesh) {
      applyTerrainTextures(terrainMesh, texturePack);
    }

    if (typeof applyOceanTextures === 'function' && oceanMesh) {
      const res = applyOceanTextures(oceanMesh, texturePack);
      if (typeof res === 'function') {
        waterUvUpdater = res;
      } else if (typeof res?.updateWaterUV === 'function') {
        waterUvUpdater = res.updateWaterUV;
      } else if (typeof oceanMesh.userData?.updateWaterUV === 'function') {
        waterUvUpdater = oceanMesh.userData.updateWaterUV;
      }
    }

    if (typeof applyShipTextures === 'function') {
      if (Array.isArray(shipGroups)) {
        for (let i = 0; i < shipGroups.length; i++) {
          applyShipTextures(shipGroups[i], texturePack);
        }
      }
      if (harbor?.group) {
        applyShipTextures(harbor.group, texturePack);
      }
    }

    if (typeof applyRunwayTextures === 'function') {
      if (runwayMesh) applyRunwayTextures(runwayMesh, texturePack);
      if (taxiMesh) applyRunwayTextures(taxiMesh, texturePack);
      if (!runwayMesh && !taxiMesh && exportStructuresGroup) {
        applyRunwayTextures(exportStructuresGroup, texturePack);
      }
    }

    if (typeof applyCityTextures === 'function') {
      if (cityMesh) {
        applyCityTextures(cityMesh, texturePack);
      } else if (exportStructuresGroup) {
        applyCityTextures(exportStructuresGroup, texturePack);
      }
    }

    return { applied: true, hasWaterUvUpdater: Boolean(waterUvUpdater) };
  };

  if (options?.texturePack && typeof document !== 'undefined') {
    applyTexturePack(options.texturePack, options.textureHelpers || {});
  }

  let internalElapsed = 0;
  const update = (dt, elapsed) => {
    const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);
    const t = typeof elapsed === 'number' ? elapsed : (internalElapsed += safeDt);
    updateOcean(t);
    if (waterUvUpdater) {
      waterUvUpdater(t);
    }
    updateStructures(safeDt);
    updateAtmosphere(safeDt, t);
  };

  return {
    worldRoot,
    exportAllGroup,
    exportTerrainGroup,
    exportStructuresGroup,
    exportFoliageGroup,
    terrainMesh,
    oceanMesh,
    runwayMesh,
    taxiMesh,
    cityMesh,
    ships,
    shipGroups,
    harbor,
    getHeightAt,
    getGroundHeightAt,
    getWaterDepthAt,
    applyTexturePack,
    setWaterUvUpdater,
    landmarks,
    airbaseSpawn,
    skyRings,
    fog,
    update
  };
}
