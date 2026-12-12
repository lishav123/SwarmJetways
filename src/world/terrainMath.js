export const WORLD_SIZE = 4800;
export const SEA_LEVEL = 0;
export const AIRBASE_CENTER = { x: 0, z: 400 };
export const AIRBASE_ELEVATION = 18;

const HALF_WORLD = WORLD_SIZE * 0.5;

const ISLANDS = [
  // Primary Southern Archipelago Islands
  { x: -780, z: 1480, radius: 265, peakHeight: 96, seed: 11.3, lobes: 3 },
  { x: 780, z: 1450, radius: 245, peakHeight: 74, seed: 22.7, lobes: 4 },
  { x: -360, z: 1880, radius: 205, peakHeight: 110, seed: 33.1, lobes: 3 },
  { x: 1180, z: 1800, radius: 225, peakHeight: 62, seed: 44.9, lobes: 4 },
  { x: -1380, z: 1620, radius: 230, peakHeight: 86, seed: 55.5, lobes: 3 },
  // Secondary Archipelago Cays, Reef Islets & Harbor Sentinel
  { x: 1760, z: 170, radius: 130, peakHeight: 42, seed: 66.4, lobes: 3 },
  { x: 540, z: 2020, radius: 145, peakHeight: 44, seed: 77.2, lobes: 3 },
  { x: -1680, z: 1240, radius: 140, peakHeight: 38, seed: 88.8, lobes: 4 },
  { x: -1020, z: 1960, radius: 130, peakHeight: 66, seed: 99.1, lobes: 2 },
  { x: 1620, z: 1520, radius: 135, peakHeight: 34, seed: 108.6, lobes: 3 }
];

// Keep naval fleet channels and harbor slips clear of accidental outcrops/reefs
const NAVAL_CLEAR_ZONES = [
  { x: 180, z: 1600, rx: 145, rz: 360, heading: 0.22 }, // USS Horizon Carrier + wake
  { x: -45, z: 1340, rx: 85, rz: 195, heading: 0.24 },  // Guided-Missile Destroyer 1
  { x: 420, z: 1680, rx: 85, rz: 195, heading: 0.18 },  // Guided-Missile Destroyer 2
  { x: 1920, z: 560, rx: 95, rz: 210, heading: -0.42 }  // Naval Supply Tanker
];

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function quintic(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function hash2(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function valueNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;

  const u = quintic(fx);
  const v = quintic(fz);

  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);

  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

export function fbm(x, z, octaves = 4, lacunarity = 2.03, gain = 0.5) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, z * freq);
    norm += amp;
    // Slight coordinate rotation per octave reduces grid alignment artifacts
    const nx = x * 0.8 - z * 0.6;
    const nz = x * 0.6 + z * 0.8;
    x = nx + 17.3;
    z = nz - 9.7;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

export function ridgedFbm(x, z, octaves = 4) {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let norm = 0;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise(x * freq, z * freq);
    let signal = 1 - Math.abs(2 * n - 1);
    signal = signal * signal * weight;
    weight = clamp(signal * 1.4, 0.25, 1.0);
    sum += signal * amp;
    norm += amp;
    const nx = x * 0.8 - z * 0.6;
    const nz = x * 0.6 + z * 0.8;
    x = nx - 13.1;
    z = nz + 21.7;
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum / norm;
}

export function getCanyonCenterX(z) {
  return 1100 + 120 * Math.sin((z + 950) * 0.0035);
}

export function getCanyonHeadingAt(z) {
  const slope = 120 * 0.0035 * Math.cos((z + 950) * 0.0035);
  return Math.atan2(slope, 1);
}

function getAirbaseBlend(x, z) {
  const dx = Math.max(0, Math.abs(x - AIRBASE_CENTER.x) - 180);
  const dz = Math.max(0, Math.abs(z - AIRBASE_CENTER.z) - 280);
  const distOutside = Math.hypot(dx, dz);
  return 1 - smoothstep(0, 165, distOutside);
}

function getCityPlateauBlend(x, z) {
  const dx = Math.max(0, Math.abs(x - 1350) - 165);
  const dz = Math.max(0, Math.abs(z - 450) - 165);
  const distOutside = Math.hypot(dx, dz);
  return 1 - smoothstep(0, 150, distOutside);
}

function getHarborQuayBlend(x, z) {
  const dx = Math.max(0, Math.abs(x - 1621.5) - 56.5);
  const dz = Math.max(0, Math.abs(z - 465) - 80);
  const distOutside = Math.hypot(dx, dz);
  const fade = x > 1678 ? 14 : 42;
  return 1 - smoothstep(0, fade, distOutside);
}

function getHarborBasinBlend(x, z) {
  const dx = Math.max(0, Math.abs(x - 1785) - 78);
  const dz = Math.max(0, Math.abs(z - 465) - 96);
  const distOutside = Math.hypot(dx, dz);
  return 1 - smoothstep(0, 18, distOutside);
}

function getAlpineContribution(x, z) {
  const dist = Math.hypot((x + 1100) / 860, (z + 1000) / 820);
  const mask = 1 - smoothstep(0.18, 1.05, dist);
  if (mask <= 0) return { elevation: 0, mask: 0 };

  const ridge = ridgedFbm((x + 2500) * 0.0022, (z + 2500) * 0.0022, 4);
  const detail = fbm(x * 0.0055, z * 0.0055, 3);

  // Sculpted main summit around (-1100, -1000) + dramatic surrounding massif peaks
  const mainPeakDist = Math.hypot(x + 1100, z + 1000);
  const mainPeak = 315 * Math.exp(-(mainPeakDist * mainPeakDist) / (2 * 250 * 250));

  const westPeakDist = Math.hypot(x + 1380, z + 820);
  const westPeak = 240 * Math.exp(-(westPeakDist * westPeakDist) / (2 * 220 * 220));

  const northPeakDist = Math.hypot(x + 920, z + 1320);
  const northPeak = 265 * Math.exp(-(northPeakDist * northPeakDist) / (2 * 230 * 230));

  const baseMass = mask * (95 + ridge * 210 + detail * 45);
  const rawAlpine = Math.max(baseMass, mask * (mainPeak + westPeak * 0.72 + northPeak * 0.72 + ridge * 115));

  // Small flat pad right at (-1100, -1000) so the Alpine Research Outpost sits solidly
  const outpostFlat = 1 - smoothstep(14, 48, mainPeakDist);
  const elevation = lerp(rawAlpine, 405, outpostFlat * 0.85);
  return { elevation, mask };
}

function getDesertCanyonContribution(x, z) {
  const dist = Math.hypot((x - 1100) / 820, (z + 950) / 800);
  const mask = 1 - smoothstep(0.22, 1.04, dist);
  if (mask <= 0) return { elevation: 0, mask: 0, canyonFactor: 0 };

  // Flat-topped terraced mesas
  const mesaNoise = fbm((x - 400) * 0.0024 + 5.2, (z + 1200) * 0.0024 + 2.8, 3);
  const scaled = mesaNoise * 3.2;
  const band = Math.floor(scaled);
  const frac = scaled - band;
  const terraced = (band + smoothstep(0.32, 0.68, frac)) / 3.2;
  const mesaBase = 70 + terraced * 145 + fbm(x * 0.012, z * 0.012, 2) * 8;

  // Sinuous flyable river canyon passing directly through (1100, -950)
  const cx = getCanyonCenterX(z);
  const slope = 120 * 0.0035 * Math.cos((z + 950) * 0.0035);
  const perpDist = Math.abs(x - cx) / Math.sqrt(1 + slope * slope);

  const canyonLengthMask =
    smoothstep(-1720, -1480, z) * (1 - smoothstep(-320, -140, z));
  const wallSlope = smoothstep(52, 128, perpDist);
  const canyonCarve = (1 - wallSlope) * canyonLengthMask;

  // Subtle river channel down center of canyon floor
  const riverCut = (1 - smoothstep(8, 28, perpDist)) * canyonLengthMask * 5.5;
  const canyonFloor = 21 - riverCut + fbm(x * 0.01, z * 0.01, 2) * 2.5;

  const elevation = lerp(mesaBase, canyonFloor, canyonCarve);
  return { elevation, mask, canyonFactor: canyonCarve };
}

function getIslandsContribution(x, z) {
  let islandHeight = -30;
  let reefHeight = -24;
  let onIsland = false;

  for (let i = 0; i < ISLANDS.length; i++) {
    const isl = ISLANDS[i];
    const dx = x - isl.x;
    const dz = z - isl.z;
    const maxReach = isl.radius * 1.65;
    if (Math.abs(dx) > maxReach || Math.abs(dz) > maxReach) continue;

    const d = Math.hypot(dx, dz);
    if (d > maxReach) continue;

    const ang = Math.atan2(dz, dx);
    const lobeWave =
      Math.sin(ang * isl.lobes + isl.seed) * 0.14 +
      Math.cos(ang * (isl.lobes + 2) - isl.seed * 0.7) * 0.08;
    const effectiveRadius = isl.radius * (1 + lobeWave);

    const warp = (fbm((x + isl.seed * 40) * 0.007, (z - isl.seed * 30) * 0.007, 3) - 0.5) * 52;
    const dEff = d + warp;

    // Submerged reef apron surrounding every island for rich turquoise lagoon colors
    const reefRadial = 1 - smoothstep(effectiveRadius * 0.72, effectiveRadius * 1.48, dEff);
    if (reefRadial > 0) {
      const reefNoise = valueNoise(x * 0.018 + isl.seed, z * 0.018 - isl.seed);
      const rH = lerp(-22, -1.1 - reefNoise * 2.4, reefRadial);
      if (rH > reefHeight) reefHeight = rH;
    }

    if (dEff > effectiveRadius * 1.05) continue;

    const radial = 1 - smoothstep(effectiveRadius * 0.08, effectiveRadius, dEff);
    const crag = ridgedFbm((x + isl.seed * 19) * 0.0065, (z + isl.seed * 23) * 0.0065, 3);

    // Coastal beach terrace (~2m..15m) rising to sculpted volcanic peaks
    const coastalShelf = smoothstep(0.02, 0.28, radial) * (11.5 + 4.5 * crag);
    const peakRise = Math.pow(smoothstep(0.22, 0.96, radial), 1.35) * isl.peakHeight * (0.58 + 0.48 * crag);
    const landProfile = coastalShelf + peakRise;
    const h = lerp(-20, landProfile, smoothstep(0.0, 0.14, radial));

    if (h > islandHeight) {
      islandHeight = h;
    }
    if (h > 0.8) {
      onIsland = true;
    }
  }

  return { islandHeight, reefHeight, onIsland };
}

function getContinentMask(x, z) {
  const coastWarp = (fbm(x * 0.0013 + 3.1, z * 0.0013 - 1.7, 3) - 0.5) * 0.2;
  const radial = Math.hypot(x / 1920, (z + 440) / 1540) + coastWarp;
  const outerDrop = 1 - smoothstep(0.76, 1.07, radial);

  // Southern coastline cliff drop for z > 900
  const southWarp = (fbm(x * 0.0022 + 9.4, z * 0.0022, 2) - 0.5) * 140;
  const southCut = 1 - smoothstep(820, 1050, z + southWarp);

  // Eastern Coastal City peninsula jutting smoothly into East Bay
  const penDist = Math.hypot((x - 1370) / 360, (z - 450) / 320);
  const peninsulaBoost = 1 - smoothstep(0.45, 1.08, penDist);

  // Southern Lighthouse rocky headland at (-460, 940)
  const capeDist = Math.hypot((x + 460) / 155, (z - 915) / 115);
  const capeBoost = 1 - smoothstep(0.35, 1.0, capeDist);

  return clamp(Math.max(outerDrop * southCut, peninsulaBoost * 0.92, capeBoost * 0.88), 0, 1);
}

function computeRawTerrainField(x, z) {
  const continent = getContinentMask(x, z);

  // Base rolling grassland & woodland hills across mainland
  const roll = fbm(x * 0.0014 + 11.2, z * 0.0014 - 4.6, 4);
  const detail = fbm(x * 0.0052 - 7.1, z * 0.0052 + 8.3, 3);
  let mainlandHeight = 14 + roll * 68 + (detail - 0.5) * 18;

  // Add NW Alpine Peaks
  const alpine = getAlpineContribution(x, z);
  mainlandHeight = lerp(mainlandHeight, Math.max(mainlandHeight, alpine.elevation), alpine.mask);

  // Add NE Red Canyon / Desert Mesas
  const desert = getDesertCanyonContribution(x, z);
  mainlandHeight = lerp(mainlandHeight, desert.elevation, desert.mask);

  // Sculpt Southern Coastal Cliffs near z ~ 760..950 and Lighthouse Promontory
  const cliffBand = smoothstep(660, 860, z) * (1 - smoothstep(940, 1060, z)) * (1 - smoothstep(250, 950, Math.abs(x + 460)));
  mainlandHeight += cliffBand * 22;

  const capeDist = Math.hypot(x + 460, z - 930);
  const capePad = 1 - smoothstep(18, 65, capeDist);
  mainlandHeight = lerp(mainlandHeight, 36, capePad);

  // Blend continent coastline cleanly into ocean seabed (-22m)
  let rawHeight = lerp(-22, mainlandHeight, smoothstep(0.06, 0.36, continent));

  // Merge Southern Archipelago & Harbor Sentinel Islands
  const isl = getIslandsContribution(x, z);
  if (isl.islandHeight > rawHeight) {
    rawHeight = isl.islandHeight;
  }

  // Smoothly flatten Coastal City Peninsula plateau at ~14m
  const cityBlend = getCityPlateauBlend(x, z);
  if (cityBlend > 0) {
    rawHeight = lerp(rawHeight, 14, cityBlend);
  }

  // Harbor waterfront quay terrace behind seawall (x in [1565..1678], z in [385..545])
  const harborQuay = getHarborQuayBlend(x, z);
  if (harborQuay > 0) {
    rawHeight = lerp(rawHeight, 4.2, harborQuay);
  }

  // Dredge harbor basin east of seawall so finger piers sit cleanly in deep water
  const harborBasin = getHarborBasinBlend(x, z);
  if (harborBasin > 0) {
    rawHeight = lerp(rawHeight, Math.min(rawHeight, -10.5), harborBasin);
  }

  // Keep northern runway departure corridor clear of high hills
  const runwayClearX = 1 - smoothstep(55, 160, Math.abs(x));
  const runwayClearZ = smoothstep(-220, -60, z) * (1 - smoothstep(100, 180, z));
  const departureBlend = runwayClearX * runwayClearZ;
  if (departureBlend > 0) {
    rawHeight = lerp(rawHeight, Math.min(rawHeight, 24), departureBlend * 0.85);
  }

  // Exact flat graded plateau around Central Airbase (x in [-180, 180], z in [120, 680])
  const airbaseBlend = getAirbaseBlend(x, z);
  if (airbaseBlend > 0) {
    rawHeight = lerp(rawHeight, AIRBASE_ELEVATION, airbaseBlend);
  }

  // Combine reef depth envelope (remains submerged for terrain, guides ocean color)
  const reefDepthEnvelope = Math.max(rawHeight, isl.reefHeight);

  return {
    rawHeight,
    reefDepthEnvelope,
    onIsland: isl.onIsland,
    airbaseBlend,
    cityBlend,
    harborQuay,
    desertMask: desert.mask
  };
}

function applySeabedPlunge(rawHeight) {
  let h = rawHeight;
  // Ensure submerged seabed drops cleanly below SEA_LEVEL - 3.6m to prevent ocean z-fighting
  if (h < 0.9) {
    const t = clamp((0.9 - h) / 1.0, 0, 1);
    const plunge = t * t * (3 - 2 * t);
    h = lerp(h, Math.min(h - 3.6, -3.6), plunge);
    if (h < -24) h = -24;
  }
  return Number.isFinite(h) ? h : SEA_LEVEL;
}

export function getTerrainHeight(x, z) {
  const { rawHeight } = computeRawTerrainField(x, z);
  return applySeabedPlunge(rawHeight);
}

/**
 * Returns smooth physical water depth in meters (0 at shoreline, 1..6m over
 * beaches/coral reefs/lagoons, 7..25m in deep ocean) without the seabed plunge step.
 */
export function getWaterDepth(x, z) {
  const { rawHeight, reefDepthEnvelope } = computeRawTerrainField(x, z);
  const renderedY = applySeabedPlunge(rawHeight);
  if (renderedY > 0.05) return 0;

  // Keep world boundary edges consistently deep ocean
  const edgeDist = Math.max(Math.abs(x), Math.abs(z));
  if (edgeDist > HALF_WORLD - 80) return 24;

  const effectiveLevel = Math.min(reefDepthEnvelope, 0.72);
  return clamp(0.85 - effectiveLevel, 0.05, 25);
}

export function getBiomeInfo(x, z) {
  const field = computeRawTerrainField(x, z);
  const height = applySeabedPlunge(field.rawHeight);

  if (field.airbaseBlend > 0.72) {
    return { height, biome: 'airbase', isIsland: false };
  }

  if (height <= SEA_LEVEL + 0.35) {
    return { height, biome: 'ocean', isIsland: field.onIsland };
  }

  if (field.harborQuay > 0.45) {
    return { height, biome: 'harbor', isIsland: false };
  }

  if (field.desertMask > 0.44) {
    return { height, biome: 'desert', isIsland: false };
  }

  const snowNoise = (valueNoise(x * 0.015, z * 0.015) - 0.5) * 32;
  if (height > 295 + snowNoise) {
    return { height, biome: 'snow', isIsland: false };
  }

  const alpineDist = Math.hypot((x + 1100) / 860, (z + 1000) / 820);
  if (height > 155 || (alpineDist < 0.78 && height > 95)) {
    return { height, biome: 'alpine', isIsland: false };
  }

  if (height <= 5.4) {
    return { height, biome: 'beach', isIsland: field.onIsland };
  }

  if (field.cityBlend > 0.45) {
    return { height, biome: 'grassland', isIsland: false };
  }

  if (field.onIsland) {
    const lushNoise = fbm(x * 0.006 + 5.1, z * 0.006 - 8.4, 3);
    if (height < 42 && lushNoise > 0.38) {
      return { height, biome: 'tropical', isIsland: true };
    }
    return { height, biome: height > 65 ? 'alpine' : 'forest', isIsland: true };
  }

  const forestNoise = fbm(x * 0.0032 + 19.4, z * 0.0032 - 12.8, 3);
  if (height > 16 && height < 145 && forestNoise > 0.49 && field.airbaseBlend < 0.1) {
    return { height, biome: 'forest', isIsland: false };
  }

  return { height, biome: 'grassland', isIsland: false };
}

export function isAirbaseClearZone(x, z) {
  return Math.abs(x) < 195 && z > 80 && z < 710;
}

export function isCityZone(x, z) {
  return Math.abs(x - 1350) < 210 && Math.abs(z - 450) < 210;
}

export function isHarborZone(x, z) {
  return x > 1535 && x < 1885 && z > 325 && z < 610;
}

export function isLighthouseZone(x, z) {
  return Math.hypot(x + 460, z - 930) < 70;
}

export function isNavalClearZone(x, z) {
  if (isHarborZone(x, z)) return true;
  for (let i = 0; i < NAVAL_CLEAR_ZONES.length; i++) {
    const nz = NAVAL_CLEAR_ZONES[i];
    const dx = x - nz.x;
    const dz = z - nz.z;
    const c = Math.cos(nz.heading);
    const s = Math.sin(nz.heading);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    if (Math.abs(lx) < nz.rx && Math.abs(lz) < nz.rz) {
      return true;
    }
  }
  return false;
}

export function isIslandZone(x, z) {
  for (let i = 0; i < ISLANDS.length; i++) {
    const isl = ISLANDS[i];
    if (Math.hypot(x - isl.x, z - isl.z) < isl.radius * 1.3) {
      return true;
    }
  }
  return false;
}
