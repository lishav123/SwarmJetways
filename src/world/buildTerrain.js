import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  WORLD_SIZE,
  SEA_LEVEL,
  clamp,
  lerp,
  smoothstep,
  valueNoise,
  getTerrainHeight,
  getWaterDepth,
  getBiomeInfo,
  getCanyonCenterX,
  isAirbaseClearZone,
  isCityZone,
  isHarborZone,
  isLighthouseZone,
  isNavalClearZone
} from './terrainMath.js';

/**
 * Normalizes any Three.js BufferGeometry into a non-indexed geometry
 * with consistent `position`, `normal`, `uv`, and `color` attributes
 * so `mergeGeometries` always succeeds cleanly.
 */
export function prepGeometryForMerge(geometry, colorHex, shade = 1.0) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  const count = g.attributes.position.count;
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }

  const col = new THREE.Color(colorHex);
  const r = clamp(col.r * shade, 0, 1);
  const gr = clamp(col.g * shade, 0, 1);
  const b = clamp(col.b * shade, 0, 1);

  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const idx = i * 3;
    colors[idx] = r;
    colors[idx + 1] = gr;
    colors[idx + 2] = b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  // Remove any extraneous attributes (e.g. tangent) that might differ between primitives
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'color') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

/**
 * Merges prepped geometries into a single BufferGeometry safely.
 */
export function mergeColoredParts(parts) {
  const merged = mergeGeometries(parts, false);
  for (let i = 0; i < parts.length; i++) {
    parts[i].dispose();
  }
  return merged;
}

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function computeTerrainColor(x, y, z, normalY, biome, isIsland, outColor) {
  const n = valueNoise(x * 0.012, z * 0.012);
  const fine = valueNoise(x * 0.045, z * 0.045);

  if (biome === 'ocean') {
    const shallow = clamp((y + 18) / 18, 0, 1);
    outColor.setRGB(
      lerp(0.08, 0.34, shallow),
      lerp(0.18, 0.44, shallow),
      lerp(0.24, 0.36, shallow)
    );
    return;
  }

  if (biome === 'harbor') {
    const concrete = 0.88 + fine * 0.14;
    outColor.setRGB(0.38 * concrete, 0.42 * concrete, 0.47 * concrete);
    return;
  }

  if (biome === 'beach') {
    const wetFactor = smoothstep(0.4, 2.2, y);
    const sandMix = lerp(0.76, 0.94 + fine * 0.12, wetFactor);
    outColor.setRGB(
      clamp(0.88 * sandMix, 0, 1),
      clamp(0.80 * sandMix, 0, 1),
      clamp(0.58 * sandMix, 0, 1)
    );
    return;
  }

  if (biome === 'airbase') {
    const patch = 0.92 + n * 0.12;
    outColor.setRGB(0.28 * patch, 0.39 * patch, 0.25 * patch);
    return;
  }

  if (biome === 'desert') {
    // Red Canyon / Monument Valley horizontal sedimentary strata
    const strataWave = Math.sin(y * 0.26 + n * 2.2) * 0.5 + 0.5;
    const band = Math.sin(y * 0.65 + fine * 1.4) * 0.5 + 0.5;
    const distRiver = Math.abs(x - getCanyonCenterX(z));
    if (z < -220 && z > -1650 && y < 22 && distRiver < 24) {
      outColor.setRGB(0.27, 0.35, 0.34);
      return;
    }
    const cliffBoost = normalY < 0.78 ? 0.92 : 1.04;
    const r = lerp(0.56, 0.86, strataWave) * cliffBoost;
    const g = lerp(0.22, 0.48, strataWave * 0.7 + band * 0.3) * cliffBoost;
    const b = lerp(0.14, 0.29, band) * cliffBoost;
    outColor.setRGB(clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1));
    return;
  }

  if (biome === 'snow') {
    if (normalY > 0.64) {
      const snowTint = 0.92 + fine * 0.08;
      outColor.setRGB(0.92 * snowTint, 0.95 * snowTint, 0.99 * snowTint);
    } else {
      const rock = 0.36 + n * 0.14;
      outColor.setRGB(rock * 0.95, rock * 0.98, rock * 1.08);
    }
    return;
  }

  if (biome === 'alpine') {
    if (normalY < 0.72 || y > 225) {
      const rock = 0.35 + n * 0.18;
      outColor.setRGB(rock * 0.95, rock * 0.97, rock * 1.05);
    } else {
      const moss = 0.85 + fine * 0.2;
      outColor.setRGB(0.27 * moss, 0.38 * moss, 0.26 * moss);
    }
    return;
  }

  if (biome === 'tropical') {
    if (normalY < 0.68) {
      const basalt = 0.34 + fine * 0.14;
      outColor.setRGB(basalt * 1.04, basalt * 0.96, basalt * 0.88);
      return;
    }
    const lush = 0.88 + n * 0.22 + (fine - 0.5) * 0.08;
    outColor.setRGB(
      clamp(0.22 * lush, 0, 1),
      clamp(0.54 * lush, 0, 1),
      clamp(0.24 * lush, 0, 1)
    );
    return;
  }

  if (biome === 'forest') {
    if (isIsland && normalY < 0.7) {
      const basalt = 0.35 + fine * 0.14;
      outColor.setRGB(basalt, basalt * 0.94, basalt * 0.88);
      return;
    }
    const shade = 0.82 + n * 0.22 + (fine - 0.5) * 0.08;
    outColor.setRGB(0.18 * shade, 0.36 * shade, 0.19 * shade);
    return;
  }

  // Grassland with slope rock accents on coastal cliffs
  if (normalY < 0.68) {
    const cliff = 0.42 + fine * 0.14;
    outColor.setRGB(cliff * 1.02, cliff * 0.95, cliff * 0.85);
    return;
  }
  const grass = 0.84 + n * 0.24 + (fine - 0.5) * 0.08;
  outColor.setRGB(0.28 * grass, 0.47 * grass, 0.23 * grass);
}

function buildTerrainMesh() {
  const segments = 168;
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const biomeCache = new Array(pos.count);
  const islandFlagCache = new Uint8Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const info = getBiomeInfo(x, z);
    pos.setY(i, info.height);
    biomeCache[i] = info.biome;
    islandFlagCache[i] = info.isIsland ? 1 : 0;
  }

  geo.computeVertexNormals();
  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);
    computeTerrainColor(x, y, z, ny, biomeCache[i], islandFlagCache[i] === 1, tmpColor);
    const idx = i * 3;
    colors[idx] = tmpColor.r;
    colors[idx + 1] = tmpColor.g;
    colors[idx + 2] = tmpColor.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.03,
    envMapIntensity: 0.55
  });
  mat.name = 'World_Terrain_Mat';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'World_Terrain';
  mesh.receiveShadow = true;
  return mesh;
}

function buildOceanMesh() {
  const segments = 84;
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const baseColors = new Float32Array(count * 3);
  const baseX = new Float32Array(count);
  const baseZ = new Float32Array(count);
  const depthArr = new Float32Array(count);
  const ampScaleArr = new Float32Array(count);
  const coastalIdxList = [];

  // Richer coastal turquoise -> coral shelf -> cobalt -> deep navy gradient
  const cFoam = new THREE.Color('#cffafe');
  const cShallow = new THREE.Color('#22d3ee');
  const cReef = new THREE.Color('#0ea5e9');
  const cMid = new THREE.Color('#0284c7');
  const cDeep = new THREE.Color('#0b355e');
  const tmp = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, SEA_LEVEL);
    baseX[i] = x;
    baseZ[i] = z;

    const depth = getWaterDepth(x, z);
    depthArr[i] = depth;
    // Gently shoal wave amplitude near shorelines
    ampScaleArr[i] = 0.42 + 0.58 * smoothstep(0.2, 8.0, depth);

    if (depth < 1.1) {
      tmp.copy(cFoam).lerp(cShallow, clamp(depth / 1.1, 0, 1));
    } else if (depth < 4.2) {
      tmp.copy(cShallow).lerp(cReef, clamp((depth - 1.1) / 3.1, 0, 1));
    } else if (depth < 10.5) {
      tmp.copy(cReef).lerp(cMid, clamp((depth - 4.2) / 6.3, 0, 1));
    } else {
      tmp.copy(cMid).lerp(cDeep, clamp((depth - 10.5) / 11.5, 0, 1));
    }

    const idx = i * 3;
    colors[idx] = tmp.r;
    colors[idx + 1] = tmp.g;
    colors[idx + 2] = tmp.b;
    baseColors[idx] = tmp.r;
    baseColors[idx + 1] = tmp.g;
    baseColors[idx + 2] = tmp.b;

    if (depth < 6.5) {
      coastalIdxList.push(i);
    }
  }

  const coastalIndices = new Uint32Array(coastalIdxList);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.1,
    metalness: 0.34,
    clearcoat: 0.72,
    clearcoatRoughness: 0.08,
    ior: 1.333,
    reflectivity: 0.92,
    envMapIntensity: 1.5,
    transparent: true,
    opacity: 0.92
  });
  mat.name = 'World_Ocean_Mat';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'World_Ocean';
  mesh.receiveShadow = true;

  const posArray = geo.attributes.position.array;
  const normArray = geo.attributes.normal.array;
  const colorArray = geo.attributes.color.array;

  // Four-layer Gerstner-inspired directional wave spectrum with analytical normals
  const A1 = 0.19, KX1 = 0.014, KZ1 = 0.011, W1 = 1.25;
  const A2 = 0.13, KX2 = -0.019, KZ2 = 0.016, W2 = 1.65;
  const A3 = 0.07, KX3 = 0.034, KZ3 = -0.029, W3 = 2.35;
  const A4 = 0.035, KX4 = -0.052, KZ4 = -0.044, W4 = 3.10;
  const normalBoost = 2.8;

  const updateOcean = (elapsed) => {
    const t = Number.isFinite(elapsed) ? elapsed : 0;

    for (let i = 0; i < count; i++) {
      const vx = baseX[i];
      const vz = baseZ[i];
      const amp = ampScaleArr[i];

      const p1 = vx * KX1 + vz * KZ1 + t * W1;
      const p2 = vx * KX2 + vz * KZ2 + t * W2;
      const p3 = vx * KX3 + vz * KZ3 + t * W3;
      const p4 = vx * KX4 + vz * KZ4 + t * W4;

      const wave =
        amp * (
          A1 * Math.sin(p1) +
          A2 * Math.sin(p2) +
          A3 * Math.sin(p3) +
          A4 * Math.sin(p4)
        );

      const pIdx = i * 3;
      posArray[pIdx + 1] = SEA_LEVEL + wave;

      // Exact analytical partial derivatives for crisp dynamic sun/sky reflections
      const c1 = Math.cos(p1);
      const c2 = Math.cos(p2);
      const c3 = Math.cos(p3);
      const c4 = Math.cos(p4);

      const dhdx = amp * (A1 * KX1 * c1 + A2 * KX2 * c2 + A3 * KX3 * c3 + A4 * KX4 * c4);
      const dhdz = amp * (A1 * KZ1 * c1 + A2 * KZ2 * c2 + A3 * KZ3 * c3 + A4 * KZ4 * c4);

      const nx = -dhdx * normalBoost;
      const nz = -dhdz * normalBoost;
      const invLen = 1 / Math.sqrt(nx * nx + 1 + nz * nz);

      normArray[pIdx] = nx * invLen;
      normArray[pIdx + 1] = invLen;
      normArray[pIdx + 2] = nz * invLen;

      // Sunlit wave-crest shimmer & capillary glint across open water
      const sunSlope = Math.max(0, -dhdx * 0.54 + dhdz * 0.73);
      const crest = clamp((wave - 0.05) / 0.3, 0, 1);
      const shimmerWave = 0.5 + 0.5 * Math.sin(vx * 0.042 - t * 2.4 + vz * 0.036);
      const glint = clamp(crest * 0.11 + sunSlope * 1.15 * (0.55 + 0.45 * shimmerWave), 0, 0.24);
      colorArray[pIdx] = clamp(lerp(baseColors[pIdx], 0.72, glint), 0, 1);
      colorArray[pIdx + 1] = clamp(lerp(baseColors[pIdx + 1], 0.94, glint), 0, 1);
      colorArray[pIdx + 2] = clamp(lerp(baseColors[pIdx + 2], 1.0, glint), 0, 1);
    }

    // Subtle animated shoreline surf foam & turquoise coastal shimmer
    for (let k = 0; k < coastalIndices.length; k++) {
      const i = coastalIndices[k];
      const depth = depthArr[i];
      const vx = baseX[i];
      const vz = baseZ[i];

      const surfPhase = depth * 2.2 - t * 2.15 + Math.sin(vx * 0.03 + vz * 0.025) * 1.4;
      const surfCross = Math.sin(vx * 0.045 - vz * 0.04 + t * 1.7) * 0.5 + 0.5;
      const surfBand = (Math.sin(surfPhase) * 0.5 + 0.5) * (0.72 + 0.28 * surfCross);
      const shoreWeight = 1 - clamp(depth / 5.8, 0, 1);
      const edgeFoam = 1 - clamp(depth / 1.35, 0, 1);
      const foamAmt = clamp(
        edgeFoam * 0.45 + surfBand * shoreWeight * shoreWeight * 0.56,
        0,
        0.82
      );

      const cIdx = i * 3;
      colorArray[cIdx] = clamp(lerp(baseColors[cIdx], 0.93, foamAmt), 0, 1);
      colorArray[cIdx + 1] = clamp(lerp(baseColors[cIdx + 1], 0.98, foamAmt), 0, 1);
      colorArray[cIdx + 2] = clamp(lerp(baseColors[cIdx + 2], 1.0, foamAmt), 0, 1);
    }

    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
  };

  return { mesh, updateOcean };
}

function buildFoliageAndRocks() {
  const foliageGroup = new THREE.Group();
  foliageGroup.name = 'World_Foliage';

  const rand = seededRandom(20261210);
  const coniferTrunkParts = [];
  const coniferCanopyParts = [];
  const palmTrunkParts = [];
  const palmFrondParts = [];
  const broadleafCanopyParts = [];
  const canyonRockParts = [];
  const coastalRockParts = [];

  const baseTrunk = new THREE.CylinderGeometry(0.65, 1.15, 5.2, 5, 1, true);
  const baseConeLower = new THREE.ConeGeometry(4.4, 8.8, 6, 1, false);
  const baseConeUpper = new THREE.ConeGeometry(3.2, 7.2, 6, 1, false);

  const palmSegLower = new THREE.CylinderGeometry(0.42, 0.68, 5.4, 5, 1, true);
  const palmSegUpper = new THREE.CylinderGeometry(0.28, 0.42, 5.0, 5, 1, true);
  const palmFrondGeo = new THREE.ConeGeometry(0.95, 5.2, 3, 1, false);

  const broadleafCrownGeo = new THREE.IcosahedronGeometry(3.5, 0);
  const baseRock = new THREE.DodecahedronGeometry(1, 0);

  const coniferPalette = [0x245932, 0x2d6a3e, 0x1e4d2b, 0x356b38];
  const palmFrondPalette = [0x228b3b, 0x2ea043, 0x3fb950, 0x1e7a34];
  const broadleafPalette = [0x267339, 0x328a46, 0x1f6330, 0x3a924a];
  const canyonRockPalette = [0xa84828, 0x8f3920, 0xc26238, 0x7d3622];
  const coastalRockPalette = [0x475569, 0x525d6b, 0x3f4954, 0x646e78];

  const mat4 = new THREE.Matrix4();
  const posVec = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scaleVec = new THREE.Vector3();
  const euler = new THREE.Euler();

  // 1. Mainland & Alpine Conifers
  let conifersPlaced = 0;
  let attempts = 0;
  while (conifersPlaced < 300 && attempts < 3600) {
    attempts++;
    const x = (rand() - 0.5) * (WORLD_SIZE - 500);
    const z = (rand() - 0.5) * (WORLD_SIZE - 500);

    if (
      isAirbaseClearZone(x, z) ||
      isCityZone(x, z) ||
      isHarborZone(x, z) ||
      isLighthouseZone(x, z) ||
      isNavalClearZone(x, z)
    ) {
      continue;
    }

    const { height, biome, isIsland } = getBiomeInfo(x, z);
    if (isIsland && height < 48) continue;
    if (biome !== 'forest' && !(biome === 'alpine' && height < 195)) {
      continue;
    }
    if (height < 9 || height > 205) continue;

    const hDx = Math.abs(getTerrainHeight(x + 8, z) - height);
    const hDz = Math.abs(getTerrainHeight(x, z + 8) - height);
    if (hDx > 4.5 || hDz > 4.5) continue;

    const s = 0.8 + rand() * 0.75;
    const yaw = rand() * Math.PI * 2;
    const shade = 0.88 + rand() * 0.24;
    const treeColor = coniferPalette[conifersPlaced % coniferPalette.length];

    euler.set(0, yaw, 0);
    quat.setFromEuler(euler);
    posVec.set(x, height + 2.4 * s, z);
    scaleVec.set(s, s, s);
    mat4.compose(posVec, quat, scaleVec);
    const trunk = prepGeometryForMerge(baseTrunk, 0x5c3d28, shade);
    trunk.applyMatrix4(mat4);
    coniferTrunkParts.push(trunk);

    posVec.set(x, height + 7.2 * s, z);
    mat4.compose(posVec, quat, scaleVec);
    const lower = prepGeometryForMerge(baseConeLower, treeColor, shade);
    lower.applyMatrix4(mat4);
    coniferCanopyParts.push(lower);

    posVec.set(x, height + 11.4 * s, z);
    mat4.compose(posVec, quat, scaleVec);
    const upper = prepGeometryForMerge(baseConeUpper, treeColor, shade * 1.08);
    upper.applyMatrix4(mat4);
    coniferCanopyParts.push(upper);

    conifersPlaced++;
  }

  // 2. Tropical Coastal Palm Trees across Southern Archipelago Islands & Beaches
  let palmsPlaced = 0;
  let palmAttempts = 0;
  while (palmsPlaced < 150 && palmAttempts < 4200) {
    palmAttempts++;
    // Bias sampling toward southern archipelago & East Bay coastlines
    const x = -1950 + rand() * 3900;
    const z = 50 + rand() * 2150;

    if (
      isAirbaseClearZone(x, z) ||
      isCityZone(x, z) ||
      isHarborZone(x, z) ||
      isLighthouseZone(x, z) ||
      isNavalClearZone(x, z)
    ) {
      continue;
    }

    const { height, biome, isIsland } = getBiomeInfo(x, z);
    const validTropical =
      (isIsland && height >= 2.2 && height <= 34) ||
      (biome === 'beach' && height >= 2.0 && z > 650);
    if (!validTropical) continue;

    const hDx = Math.abs(getTerrainHeight(x + 6, z) - height);
    const hDz = Math.abs(getTerrainHeight(x, z + 6) - height);
    if (hDx > 3.6 || hDz > 3.6) continue;

    const s = 0.85 + rand() * 0.6;
    const leanYaw = rand() * Math.PI * 2;
    const leanTilt = 0.1 + rand() * 0.16;
    const shade = 0.9 + rand() * 0.18;
    const frondCol = palmFrondPalette[palmsPlaced % palmFrondPalette.length];

    const cosL = Math.cos(leanYaw);
    const sinL = Math.sin(leanYaw);

    // Lower curved trunk segment
    euler.set(sinL * leanTilt * 0.65, leanYaw, -cosL * leanTilt * 0.65);
    quat.setFromEuler(euler);
    posVec.set(
      x + cosL * 0.45 * s,
      height + 2.4 * s,
      z + sinL * 0.45 * s
    );
    scaleVec.set(s, s, s);
    mat4.compose(posVec, quat, scaleVec);
    const seg1 = prepGeometryForMerge(palmSegLower, 0x825b38, shade);
    seg1.applyMatrix4(mat4);
    palmTrunkParts.push(seg1);

    // Upper curved trunk segment
    euler.set(sinL * leanTilt * 1.45, leanYaw, -cosL * leanTilt * 1.45);
    quat.setFromEuler(euler);
    const crownX = x + cosL * 1.55 * s;
    const crownY = height + 9.4 * s;
    const crownZ = z + sinL * 1.55 * s;
    posVec.set(
      x + cosL * 1.05 * s,
      height + 7.1 * s,
      z + sinL * 1.05 * s
    );
    mat4.compose(posVec, quat, scaleVec);
    const seg2 = prepGeometryForMerge(palmSegUpper, 0x946a44, shade * 1.04);
    seg2.applyMatrix4(mat4);
    palmTrunkParts.push(seg2);

    // Crown of 5-6 radiating arched palm fronds
    const frondCount = 5 + (palmsPlaced % 2);
    for (let f = 0; f < frondCount; f++) {
      const fYaw = leanYaw + (f / frondCount) * Math.PI * 2 + (rand() - 0.5) * 0.25;
      const droop = Math.PI * (0.48 + rand() * 0.12);
      euler.set(droop, fYaw, 0, 'YXZ');
      quat.setFromEuler(euler);
      posVec.set(
        crownX + Math.sin(fYaw) * 2.1 * s,
        crownY - 0.15 * s,
        crownZ + Math.cos(fYaw) * 2.1 * s
      );
      scaleVec.set(1.15 * s, 1.0 * s, 0.24 * s);
      mat4.compose(posVec, quat, scaleVec);
      const frond = prepGeometryForMerge(palmFrondGeo, frondCol, shade * (0.94 + f * 0.03));
      frond.applyMatrix4(mat4);
      palmFrondParts.push(frond);
    }

    palmsPlaced++;
  }

  // 3. Coastal Broadleaf & Island Canopy Trees (mid island slopes)
  let broadleafPlaced = 0;
  let broadleafAttempts = 0;
  while (broadleafPlaced < 85 && broadleafAttempts < 2400) {
    broadleafAttempts++;
    const x = -1850 + rand() * 3700;
    const z = 80 + rand() * 2100;

    if (
      isAirbaseClearZone(x, z) ||
      isCityZone(x, z) ||
      isHarborZone(x, z) ||
      isLighthouseZone(x, z) ||
      isNavalClearZone(x, z)
    ) {
      continue;
    }

    const { height, biome, isIsland } = getBiomeInfo(x, z);
    if (!isIsland || (biome !== 'tropical' && biome !== 'forest')) continue;
    if (height < 6 || height > 58) continue;

    const hDx = Math.abs(getTerrainHeight(x + 7, z) - height);
    const hDz = Math.abs(getTerrainHeight(x, z + 7) - height);
    if (hDx > 4.2 || hDz > 4.2) continue;

    const s = 0.8 + rand() * 0.65;
    const yaw = rand() * Math.PI * 2;
    const shade = 0.88 + rand() * 0.22;
    const canopyCol = broadleafPalette[broadleafPlaced % broadleafPalette.length];

    euler.set(0, yaw, 0);
    quat.setFromEuler(euler);
    posVec.set(x, height + 2.2 * s, z);
    scaleVec.set(s * 0.85, s * 0.9, s * 0.85);
    mat4.compose(posVec, quat, scaleVec);
    const trunk = prepGeometryForMerge(baseTrunk, 0x6b4b30, shade);
    trunk.applyMatrix4(mat4);
    coniferTrunkParts.push(trunk);

    posVec.set(x, height + 6.4 * s, z);
    scaleVec.set(s * 1.15, s * 0.88, s * 1.15);
    mat4.compose(posVec, quat, scaleVec);
    const crown = prepGeometryForMerge(broadleafCrownGeo, canopyCol, shade);
    crown.applyMatrix4(mat4);
    broadleafCanopyParts.push(crown);

    broadleafPlaced++;
  }

  // 4. Red-rock canyon spires / desert boulders outside flight corridor
  let rocksPlaced = 0;
  let rockAttempts = 0;
  while (rocksPlaced < 68 && rockAttempts < 1200) {
    rockAttempts++;
    const x = 450 + rand() * 1350;
    const z = -1650 + rand() * 1400;
    const distCenter = Math.abs(x - getCanyonCenterX(z));
    if (distCenter < 52) continue;

    const { height, biome } = getBiomeInfo(x, z);
    if (biome !== 'desert' || height < 18) continue;

    const sx = 3.5 + rand() * 8.5;
    const sy = 4.0 + rand() * 14.0;
    const sz = 3.5 + rand() * 8.5;
    euler.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
    quat.setFromEuler(euler);
    posVec.set(x, height + sy * 0.35, z);
    scaleVec.set(sx, sy, sz);
    mat4.compose(posVec, quat, scaleVec);

    const rock = prepGeometryForMerge(
      baseRock,
      canyonRockPalette[rocksPlaced % canyonRockPalette.length],
      0.9 + rand() * 0.2
    );
    rock.applyMatrix4(mat4);
    canyonRockParts.push(rock);
    rocksPlaced++;
  }

  // 5. Coastal Rocky Outcrops & Reef Formations around islands & headlands
  let coastalPlaced = 0;
  let coastalAttempts = 0;
  while (coastalPlaced < 115 && coastalAttempts < 4800) {
    coastalAttempts++;
    const x = -1950 + rand() * 3900;
    const z = 50 + rand() * 2150;

    if (
      isAirbaseClearZone(x, z) ||
      isCityZone(x, z) ||
      isHarborZone(x, z) ||
      isLighthouseZone(x, z) ||
      isNavalClearZone(x, z)
    ) {
      continue;
    }

    const depth = getWaterDepth(x, z);
    const groundY = getTerrainHeight(x, z);

    // Place right along island shorelines, shallow coral reef shelves (depth 0.1..4.6m),
    // and rocky coastal ledges (height up to 8m)
    const isReefShelf = depth > 0.05 && depth < 4.6 && z > 100;
    const isRockyShore = groundY >= 0.3 && groundY < 8.5 && z > 720;
    if (!isReefShelf && !isRockyShore) continue;

    const sx = 3.2 + rand() * 7.2;
    const sy = 2.0 + rand() * 5.2;
    const sz = 3.2 + rand() * 7.2;
    const seatY = isRockyShore ? groundY + sy * 0.22 : -0.35 + sy * 0.28;

    euler.set((rand() - 0.5) * 0.32, rand() * Math.PI * 2, (rand() - 0.5) * 0.32);
    quat.setFromEuler(euler);
    posVec.set(x, seatY, z);
    scaleVec.set(sx, sy, sz);
    mat4.compose(posVec, quat, scaleVec);

    const outcrop = prepGeometryForMerge(
      baseRock,
      coastalRockPalette[coastalPlaced % coastalRockPalette.length],
      0.86 + rand() * 0.24
    );
    outcrop.applyMatrix4(mat4);
    coastalRockParts.push(outcrop);
    coastalPlaced++;
  }

  baseTrunk.dispose();
  baseConeLower.dispose();
  baseConeUpper.dispose();
  palmSegLower.dispose();
  palmSegUpper.dispose();
  palmFrondGeo.dispose();
  broadleafCrownGeo.dispose();
  baseRock.dispose();

  if (coniferTrunkParts.length > 0) {
    const trunksMesh = new THREE.Mesh(
      mergeColoredParts(coniferTrunkParts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.02 })
    );
    trunksMesh.name = 'Forest_Trunks';
    foliageGroup.add(trunksMesh);
  }

  if (coniferCanopyParts.length > 0) {
    const canopiesMesh = new THREE.Mesh(
      mergeColoredParts(coniferCanopyParts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.03 })
    );
    canopiesMesh.name = 'Forest_Canopies';
    foliageGroup.add(canopiesMesh);
  }

  if (palmTrunkParts.length > 0) {
    const palmTrunksMesh = new THREE.Mesh(
      mergeColoredParts(palmTrunkParts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.02 })
    );
    palmTrunksMesh.name = 'Palm_Trunks';
    foliageGroup.add(palmTrunksMesh);
  }

  if (palmFrondParts.length > 0) {
    const palmFrondsMesh = new THREE.Mesh(
      mergeColoredParts(palmFrondParts),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.04,
        side: THREE.DoubleSide
      })
    );
    palmFrondsMesh.name = 'Palm_Fronds';
    foliageGroup.add(palmFrondsMesh);
  }

  if (broadleafCanopyParts.length > 0) {
    const broadleafMesh = new THREE.Mesh(
      mergeColoredParts(broadleafCanopyParts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0.03 })
    );
    broadleafMesh.name = 'Island_Broadleaf_Canopies';
    foliageGroup.add(broadleafMesh);
  }

  if (canyonRockParts.length > 0) {
    const rocksMesh = new THREE.Mesh(
      mergeColoredParts(canyonRockParts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.02, flatShading: true })
    );
    rocksMesh.name = 'Canyon_Buttes_Rocks';
    foliageGroup.add(rocksMesh);
  }

  if (coastalRockParts.length > 0) {
    const coastalMesh = new THREE.Mesh(
      mergeColoredParts(coastalRockParts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.04, flatShading: true })
    );
    coastalMesh.name = 'Coastal_Rocks_Reefs';
    foliageGroup.add(coastalMesh);
  }

  return foliageGroup;
}

export function buildTerrainAndOcean() {
  const exportTerrainGroup = new THREE.Group();
  exportTerrainGroup.name = 'Export_Terrain_Group';

  const terrainMesh = buildTerrainMesh();
  const { mesh: oceanMesh, updateOcean } = buildOceanMesh();

  exportTerrainGroup.add(terrainMesh);
  exportTerrainGroup.add(oceanMesh);

  const exportFoliageGroup = buildFoliageAndRocks();

  return {
    exportTerrainGroup,
    exportFoliageGroup,
    terrainMesh,
    oceanMesh,
    updateOcean
  };
}
