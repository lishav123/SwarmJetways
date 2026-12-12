import * as THREE from 'three';
import {
  AIRBASE_CENTER,
  AIRBASE_ELEVATION,
  getTerrainHeight,
  getCanyonHeadingAt,
  lerp
} from './terrainMath.js';
import { prepGeometryForMerge, mergeColoredParts } from './buildTerrain.js';

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();

function pushPart(parts, baseGeo, colorHex, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, shade = 1) {
  _euler.set(rx, ry, rz);
  _quat.setFromEuler(_euler);
  _pos.set(x, y, z);
  _scale.set(sx, sy, sz);
  _mat4.compose(_pos, _quat, _scale);

  const g = prepGeometryForMerge(baseGeo, colorHex, shade);
  g.applyMatrix4(_mat4);
  parts.push(g);
}

function buildBoxPart(parts, w, h, d, colorHex, x, y, z, ry = 0, shade = 1, rx = 0, rz = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  pushPart(parts, geo, colorHex, x, y, z, rx, ry, rz, 1, 1, 1, shade);
  geo.dispose();
}

function buildAirbase(group, animated) {
  const baseY = AIRBASE_ELEVATION;
  const cx = AIRBASE_CENTER.x;
  const cz = AIRBASE_CENTER.z;

  // 1. Main Runway (540m long along Z, 48m wide along X) + Blast Overruns & Military Markings
  const runwayParts = [];
  // Paved asphalt runway slab & lighter concrete/macadam shoulders
  buildBoxPart(runwayParts, 48, 0.32, 540, 0x323846, cx, baseY + 0.04, cz);
  buildBoxPart(runwayParts, 54, 0.24, 592, 0x525d6e, cx, baseY + 0.01, cz);
  // Overrun / blast pads at both ends
  buildBoxPart(runwayParts, 48, 0.28, 28, 0x262b36, cx, baseY + 0.03, cz - 284);
  buildBoxPart(runwayParts, 48, 0.28, 28, 0x262b36, cx, baseY + 0.03, cz + 284);

  // Subtle dark rubber touchdown tire wear strips near both thresholds
  for (const tdZ of [cz - 188, cz + 188]) {
    buildBoxPart(runwayParts, 4.4, 0.04, 68, 0x1c2029, cx - 7.2, baseY + 0.205, tdZ);
    buildBoxPart(runwayParts, 4.4, 0.04, 68, 0x1c2029, cx + 7.2, baseY + 0.205, tdZ);
  }

  // Centerline dashed stripes & crisp white edge stripes
  for (let z = cz - 210; z <= cz + 210; z += 24) {
    buildBoxPart(runwayParts, 1.3, 0.06, 12, 0xf8fafc, cx, baseY + 0.22, z);
  }
  buildBoxPart(runwayParts, 0.9, 0.06, 530, 0xe2e8f0, cx - 21.5, baseY + 0.22, cz);
  buildBoxPart(runwayParts, 0.9, 0.06, 530, 0xe2e8f0, cx + 21.5, baseY + 0.22, cz);

  // Threshold piano keys
  for (const endZ of [cz - 256, cz + 256]) {
    for (let ox = -18; ox <= 18; ox += 4.5) {
      if (Math.abs(ox) < 2) continue;
      buildBoxPart(runwayParts, 2.2, 0.06, 16, 0xf8fafc, cx + ox, baseY + 0.22, endZ);
    }
  }

  // Aiming point blocks (1000-ft markers) & Touchdown Zone (TDZ) bars
  for (const tz of [cz - 195, cz + 195]) {
    buildBoxPart(runwayParts, 4.5, 0.06, 14, 0xfbbf24, cx - 10, baseY + 0.22, tz);
    buildBoxPart(runwayParts, 4.5, 0.06, 14, 0xfbbf24, cx + 10, baseY + 0.22, tz);
  }
  for (const dir of [-1, 1]) {
    // 3-bar TDZ
    for (const ox of [7.5, 10.5, 13.5]) {
      buildBoxPart(runwayParts, 1.6, 0.06, 10, 0xf8fafc, cx - ox, baseY + 0.22, cz + dir * 165);
      buildBoxPart(runwayParts, 1.6, 0.06, 10, 0xf8fafc, cx + ox, baseY + 0.22, cz + dir * 165);
    }
    // 2-bar TDZ
    for (const ox of [8.2, 11.4]) {
      buildBoxPart(runwayParts, 1.6, 0.06, 10, 0xf8fafc, cx - ox, baseY + 0.22, cz + dir * 135);
      buildBoxPart(runwayParts, 1.6, 0.06, 10, 0xf8fafc, cx + ox, baseY + 0.22, cz + dir * 135);
    }
    // 1-bar TDZ
    buildBoxPart(runwayParts, 2.2, 0.06, 10, 0xf8fafc, cx - 9.5, baseY + 0.22, cz + dir * 105);
    buildBoxPart(runwayParts, 2.2, 0.06, 10, 0xf8fafc, cx + 9.5, baseY + 0.22, cz + dir * 105);
  }

  // Runway designation numbers: "36" at South end (facing -Z) and "18" at North end (facing +Z)
  const addBarDigit = (digit, dx, dz, flipZ = 1) => {
    const col = 0xf8fafc;
    const h = 0.06;
    const y = baseY + 0.225;
    const seg = (ox, oz, w, d) => buildBoxPart(runwayParts, w, h, d, col, dx + ox, y, dz + oz * flipZ);
    if (digit === '3') {
      seg(0, -4.5, 5.2, 1.2);
      seg(0, 0, 4.8, 1.2);
      seg(0, 4.5, 5.2, 1.2);
      seg(2.0 * flipZ, 0, 1.3, 10.2);
    } else if (digit === '6') {
      seg(0, -4.5, 5.2, 1.2);
      seg(0, 0, 5.2, 1.2);
      seg(0, 4.5, 5.2, 1.2);
      seg(-2.0 * flipZ, 0, 1.3, 10.2);
      seg(2.0 * flipZ, 2.25, 1.3, 5.6);
    } else if (digit === '1') {
      seg(0, 0, 1.4, 10.2);
    } else if (digit === '8') {
      seg(0, -4.5, 5.2, 1.2);
      seg(0, 0, 5.2, 1.2);
      seg(0, 4.5, 5.2, 1.2);
      seg(-2.0 * flipZ, 0, 1.3, 10.2);
      seg(2.0 * flipZ, 0, 1.3, 10.2);
    }
  };
  addBarDigit('3', cx - 4.2, cz + 232, 1);
  addBarDigit('6', cx + 4.2, cz + 232, 1);
  addBarDigit('1', cx + 4.2, cz - 232, -1);
  addBarDigit('8', cx - 4.2, cz - 232, -1);

  // Blast-pad yellow chevrons & threshold/edge lighting pods
  for (const dir of [-1, 1]) {
    for (const czOff of [276, 288]) {
      buildBoxPart(runwayParts, 1.2, 0.06, 13, 0xfacc15, cx - 7.5, baseY + 0.21, cz + dir * czOff, dir * 0.72);
      buildBoxPart(runwayParts, 1.2, 0.06, 13, 0xfacc15, cx + 7.5, baseY + 0.21, cz + dir * czOff, -dir * 0.72);
    }
    // Threshold green/red edge bar lights
    for (let lx = -20; lx <= 20; lx += 8) {
      buildBoxPart(runwayParts, 0.8, 0.35, 0.8, dir > 0 ? 0x22c55e : 0xef4444, cx + lx, baseY + 0.32, cz + dir * 269);
    }
  }
  for (let z = cz - 245; z <= cz + 245; z += 49) {
    const edgeCol = Math.abs(z - cz) > 170 ? 0xfbbf24 : 0xf8fafc;
    buildBoxPart(runwayParts, 0.65, 0.34, 0.65, edgeCol, cx - 23.6, baseY + 0.3, z);
    buildBoxPart(runwayParts, 0.65, 0.34, 0.65, edgeCol, cx + 23.6, baseY + 0.3, z);
  }

  const runwayMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.08,
    envMapIntensity: 0.75
  });
  runwayMat.name = 'Airbase_Runway_Mat';
  const runwayMesh = new THREE.Mesh(mergeColoredParts(runwayParts), runwayMat);
  runwayMesh.name = 'Airbase_Runway';
  runwayMesh.receiveShadow = true;
  group.add(runwayMesh);

  // 2. Parallel Taxiway, Connectors, Hold-Short Bars & Apron Parking Bays (East side of runway)
  const taxiParts = [];
  buildBoxPart(taxiParts, 20, 0.28, 490, 0x3b4351, cx + 82, baseY + 0.03, cz);
  for (const tz of [cz - 210, cz, cz + 210]) {
    buildBoxPart(taxiParts, 62, 0.28, 18, 0x3b4351, cx + 52, baseY + 0.03, tz);
    // Yellow taxiway lead-in centerline
    buildBoxPart(taxiParts, 58, 0.05, 0.65, 0xfacc15, cx + 53, baseY + 0.19, tz);
    // Double yellow hold-short line before entering runway
    buildBoxPart(taxiParts, 0.55, 0.06, 16.5, 0xfacc15, cx + 33.2, baseY + 0.195, tz);
    buildBoxPart(taxiParts, 0.55, 0.06, 16.5, 0xfacc15, cx + 34.4, baseY + 0.195, tz);
  }
  buildBoxPart(taxiParts, 65, 0.26, 420, 0x454e5d, cx + 122, baseY + 0.02, cz);
  buildBoxPart(taxiParts, 0.7, 0.05, 480, 0xfacc15, cx + 82, baseY + 0.19, cz);

  // Apron yellow parking T-bars & taxiway blue edge markers
  for (const pz of [cz - 115, cz - 65, cz - 15, cz + 35, cz + 95, cz + 145]) {
    buildBoxPart(taxiParts, 14, 0.05, 0.55, 0xfacc15, cx + 114, baseY + 0.18, pz);
    buildBoxPart(taxiParts, 0.55, 0.05, 7.5, 0xfacc15, cx + 107.2, baseY + 0.18, pz);
    // Concrete pad expansion border
    buildBoxPart(taxiParts, 26, 0.03, 30, 0x4d5768, cx + 116, baseY + 0.145, pz);
  }
  for (let z = cz - 230; z <= cz + 230; z += 46) {
    buildBoxPart(taxiParts, 0.5, 0.28, 0.5, 0x38bdf8, cx + 92.2, baseY + 0.26, z);
  }
  // Two parked airbase alert jets on East apron (clear of runway & hangars)
  appendParkedDeckJet(taxiParts, cx + 116, baseY + 0.18, cz - 115, Math.PI * 0.5, 0x64748b);
  appendParkedDeckJet(taxiParts, cx + 116, baseY + 0.18, cz + 95, Math.PI * 0.5, 0x475569);

  const taxiMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.07,
    envMapIntensity: 0.7
  });
  taxiMat.name = 'Airbase_Taxiways_Mat';
  const taxiMesh = new THREE.Mesh(mergeColoredParts(taxiParts), taxiMat);
  taxiMesh.name = 'Airbase_Taxiways';
  taxiMesh.receiveShadow = true;
  group.add(taxiMesh);

  // 3. Control Tower (x: 118, z: 350)
  const tx = cx + 118;
  const tz = cz - 50;
  const towerParts = [];
  const cylBase = new THREE.CylinderGeometry(7, 8.5, 5, 8);
  const cylShaft = new THREE.CylinderGeometry(3.8, 5.2, 26, 8);
  const cylCab = new THREE.CylinderGeometry(7.2, 4.8, 5.5, 8);
  const cylRoof = new THREE.CylinderGeometry(7.8, 7.6, 1.4, 8);
  const cylMast = new THREE.CylinderGeometry(0.35, 0.55, 8, 6);

  pushPart(towerParts, cylBase, 0x94a3b8, tx, baseY + 2.5, tz);
  pushPart(towerParts, cylShaft, 0xcbd5e1, tx, baseY + 18, tz);
  pushPart(towerParts, cylCab, 0x0ea5e9, tx, baseY + 33.5, tz, 0, Math.PI / 8, 0, 1, 1, 1, 0.78);
  pushPart(towerParts, cylRoof, 0x334155, tx, baseY + 36.8, tz);
  pushPart(towerParts, cylMast, 0xe2e8f0, tx + 3.2, baseY + 41.5, tz - 2.2);

  cylBase.dispose();
  cylShaft.dispose();
  cylCab.dispose();
  cylRoof.dispose();
  cylMast.dispose();

  const towerMesh = new THREE.Mesh(
    mergeColoredParts(towerParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.32 })
  );
  towerMesh.name = 'Airbase_Control_Tower';
  group.add(towerMesh);

  // Rotating Radar Dish atop Control Tower
  const radarParts = [];
  buildBoxPart(radarParts, 6.2, 1.6, 0.9, 0xf8fafc, 0, 1.4, 0);
  buildBoxPart(radarParts, 1.2, 1.8, 1.2, 0x475569, 0, 0.4, 0);
  const radarMesh = new THREE.Mesh(
    mergeColoredParts(radarParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.65 })
  );
  radarMesh.name = 'Airbase_Radar_Dish';
  radarMesh.position.set(tx, baseY + 37.5, tz);
  group.add(radarMesh);
  animated.radars.push(radarMesh);

  // 4. Three Military Aircraft Hangars along East Apron
  const hangarZs = [cz - 155, cz + 55, cz + 150];
  hangarZs.forEach((hz, idx) => {
    const hx = cx + 148;
    const hangarParts = [];
    buildBoxPart(hangarParts, 38, 1.0, 44, 0x64748b, hx, baseY + 0.5, hz);
    buildBoxPart(hangarParts, 36, 9, 2.2, 0x475569, hx, baseY + 5, hz - 20.5);
    buildBoxPart(hangarParts, 36, 9, 2.2, 0x475569, hx, baseY + 5, hz + 20.5);
    buildBoxPart(hangarParts, 2.2, 9, 42, 0x475569, hx + 17.5, baseY + 5, hz);

    const archGeo = new THREE.CylinderGeometry(21.5, 21.5, 38, 12, 1, false, 0, Math.PI);
    pushPart(hangarParts, archGeo, 0x64748b, hx, baseY + 9.5, hz, 0, 0, -Math.PI / 2, 0.72, 1, 1, 1.06);
    archGeo.dispose();

    buildBoxPart(hangarParts, 1.2, 1.6, 40, 0xf59e0b, hx - 18.2, baseY + 9.2, hz);
    buildBoxPart(hangarParts, 1.5, 8.2, 34, 0x0f172a, hx - 16.5, baseY + 4.4, hz);

    const hangarMesh = new THREE.Mesh(
      mergeColoredParts(hangarParts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.35 })
    );
    hangarMesh.name = `Airbase_Hangar_${idx + 1}`;
    group.add(hangarMesh);
  });

  // 5. Fuel Depot & Radar Station (West side of airbase, clear of runway)
  const depotParts = [];
  const tankGeo = new THREE.CylinderGeometry(5.2, 5.2, 11, 12);
  for (let i = 0; i < 3; i++) {
    pushPart(depotParts, tankGeo, 0xe2e8f0, cx - 110, baseY + 5.5, cz + 60 + i * 18);
  }
  buildBoxPart(depotParts, 24, 1.5, 58, 0x475569, cx - 110, baseY + 0.75, cz + 78);
  tankGeo.dispose();

  const depotMesh = new THREE.Mesh(
    mergeColoredParts(depotParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 })
  );
  depotMesh.name = 'Airbase_Fuel_Depot';
  group.add(depotMesh);

  return { runwayMesh, taxiMesh };
}

/**
 * Adds a stylized parked fighter jet silhouette onto a carrier/deck surface.
 */
function appendParkedDeckJet(parts, x, y, z, yaw, bodyColor = 0x94a3b8) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const place = (lx, ly, lz, w, h, d, col, extraYaw = 0, rx = 0, rz = 0) => {
    const wx = x + lx * c + lz * s;
    const wz = z - lx * s + lz * c;
    buildBoxPart(parts, w, h, d, col, wx, y + ly, wz, yaw + extraYaw, 1, rx, rz);
  };
  // Fuselage + nose cone
  place(0, 1.25, 0, 2.2, 1.35, 13.5, bodyColor);
  place(0, 1.15, -7.8, 1.1, 0.85, 3.6, 0x475569);
  // Tinted canopy
  place(0, 2.05, -3.2, 1.05, 0.72, 3.6, 0x38bdf8);
  // Swept folded delta wings
  place(-3.4, 1.22, 1.2, 5.2, 0.28, 4.4, bodyColor, 0.25);
  place(3.4, 1.22, 1.2, 5.2, 0.28, 4.4, bodyColor, -0.25);
  // Twin canted vertical stabilizers
  place(-1.2, 2.55, 5.2, 0.24, 2.1, 2.2, 0x64748b, 0, 0, 0.22);
  place(1.2, 2.55, 5.2, 0.24, 2.1, 2.2, 0x64748b, 0, 0, -0.22);
  // Landing gear struts
  place(0, 0.45, -4.4, 0.25, 0.85, 0.25, 0x1e293b);
  place(-1.3, 0.45, 2.0, 0.25, 0.85, 0.25, 0x1e293b);
  place(1.3, 0.45, 2.0, 0.25, 0.85, 0.25, 0x1e293b);
}

/**
 * Builds crisp Kelvin bow & stern wake foam geometry at water surface.
 */
function buildShipWakeMesh(name, halfBeam, halfLength, wakeLength, yBase = 0.48) {
  const wakeParts = [];
  const bowZ = -halfLength;
  const sternZ = halfLength;

  // Bow Kelvin diverging V-arms
  const armCount = 5;
  for (let i = 0; i < armCount; i++) {
    const t = i / (armCount - 1);
    const zPos = lerp(bowZ + 12, sternZ + wakeLength * 0.55, t);
    const xSpread = halfBeam * 0.82 + t * (halfBeam * 2.1 + 14);
    const segLen = (sternZ + wakeLength * 0.55 - bowZ) / armCount + 6;
    const width = lerp(2.2, 5.2, t);
    const col = i < 2 ? 0xf8fafc : i < 4 ? 0xdbeafe : 0x7dd3fc;
    const shade = lerp(1.0, 0.88, t);

    buildBoxPart(wakeParts, width, 0.14, segLen, col, -xSpread, yBase - t * 0.12, zPos, -0.24, shade);
    buildBoxPart(wakeParts, width, 0.14, segLen, col, xSpread, yBase - t * 0.12, zPos, 0.24, shade);
  }

  // Turbulent stern propeller wash trail
  const sternBars = 7;
  for (let i = 0; i < sternBars; i++) {
    const t = i / (sternBars - 1);
    const zPos = sternZ + 8 + t * wakeLength;
    const barW = halfBeam * (0.78 + t * 0.85);
    const segLen = wakeLength / sternBars + 4;
    const col = i < 2 ? 0xf8fafc : i < 5 ? 0xbae6fd : 0x38bdf8;
    buildBoxPart(wakeParts, barW, 0.14, segLen, col, 0, yBase - t * 0.14, zPos, 0, lerp(1.0, 0.85, t));
  }

  const wakeMesh = new THREE.Mesh(
    mergeColoredParts(wakeParts),
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.45,
      metalness: 0.05,
      transparent: true,
      opacity: 0.82
    })
  );
  wakeMesh.name = name;
  wakeMesh.userData.isWakeFoam = true;
  wakeMesh.userData.skipShipTexture = true;
  return wakeMesh;
}

function buildAircraftCarrier(group, animated) {
  const carrierPos = new THREE.Vector3(180, 0, 1600);
  const carrierHeading = 0.22; // angled NNW toward mainland

  const carrierGroup = new THREE.Group();
  carrierGroup.name = 'Aircraft_Carrier_Group';
  carrierGroup.position.copy(carrierPos);
  carrierGroup.rotation.y = carrierHeading;

  // 1. Armored Hull (310m length along Z, 48m beam)
  const hullParts = [];
  buildBoxPart(hullParts, 44, 18, 225, 0x64748b, 0, 9.5, 0);
  const bowGeo = new THREE.CylinderGeometry(16, 22, 18, 4);
  pushPart(hullParts, bowGeo, 0x64748b, 0, 9.5, -135, 0, Math.PI / 4, 0, 1.35, 1, 2.2);
  bowGeo.dispose();
  // Red lower anti-fouling hull band & dark waterline boot-top
  buildBoxPart(hullParts, 43.2, 6, 258, 0x9f1239, 0, -1.5, -10);
  buildBoxPart(hullParts, 43.8, 1.4, 256, 0x1e293b, 0, 2.0, -10);
  // Sponson overhang supports & transom stern gallery
  buildBoxPart(hullParts, 64, 5, 195, 0x475569, -2, 16.5, 8);
  buildBoxPart(hullParts, 48, 8, 26, 0x475569, 0, 12.0, 126);

  // Port & Starboard Aircraft Deck Elevators (protruding sponson lifts)
  buildBoxPart(hullParts, 13, 1.8, 28, 0x334155, 36.5, 19.6, -34);
  buildBoxPart(hullParts, 13, 1.8, 28, 0x334155, 36.5, 19.6, 72);
  buildBoxPart(hullParts, 12, 1.8, 26, 0x334155, -36.5, 19.6, 78, 0.14);
  // Elevator yellow perimeter safety trim
  buildBoxPart(hullParts, 0.7, 0.25, 28, 0xfacc15, 42.6, 20.6, -34);
  buildBoxPart(hullParts, 0.7, 0.25, 28, 0xfacc15, 42.6, 20.6, 72);

  // Catwalks / safety coaming along deck sides
  buildBoxPart(hullParts, 1.4, 1.2, 260, 0x475569, 32.5, 19.8, -5);
  buildBoxPart(hullParts, 1.4, 1.2, 185, 0x475569, -32.8, 19.8, 25, 0.14);

  const hullMesh = new THREE.Mesh(
    mergeColoredParts(hullParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.56, metalness: 0.42 })
  );
  hullMesh.name = 'Aircraft_Carrier_Hull';
  carrierGroup.add(hullMesh);

  // 2. Angled Flight Deck & Markings
  const deckParts = [];
  buildBoxPart(deckParts, 64, 1.8, 305, 0x2b3545, 0, 19.8, -5);
  buildBoxPart(deckParts, 34, 1.75, 220, 0x283242, -15, 19.75, 28, 0.14);
  buildBoxPart(deckParts, 42, 1.8, 72, 0x2b3545, 2, 19.8, -148);

  // Flight deck lines (white angled landing centerline, yellow foul borders, red danger line)
  buildBoxPart(deckParts, 1.2, 0.12, 195, 0xf8fafc, -16, 20.75, 25, 0.14);
  buildBoxPart(deckParts, 0.9, 0.12, 195, 0xfacc15, -31, 20.75, 25, 0.14);
  buildBoxPart(deckParts, 0.9, 0.12, 260, 0xfacc15, 28, 20.75, -5);
  buildBoxPart(deckParts, 0.55, 0.12, 195, 0xef4444, 0.5, 20.75, 22, 0.14);

  // Catapult tracks (2 bow + 1 waist)
  buildBoxPart(deckParts, 0.75, 0.12, 95, 0xf59e0b, 6, 20.75, -108);
  buildBoxPart(deckParts, 0.75, 0.12, 95, 0xf59e0b, 16, 20.75, -102);
  buildBoxPart(deckParts, 0.75, 0.12, 82, 0xf59e0b, -12, 20.75, -24, 0.14);

  // Arresting wires
  for (let i = 0; i < 4; i++) {
    buildBoxPart(deckParts, 26, 0.16, 0.38, 0xcbd5e1, -22 + i * 1.4, 20.78, 75 + i * 9, 0.14);
  }

  // Bow Hull Number "78" deck markings (clean bar strokes at z ~ -164)
  // '7'
  buildBoxPart(deckParts, 5.2, 0.12, 1.2, 0xf8fafc, 5.5, 20.76, -169);
  buildBoxPart(deckParts, 1.2, 0.12, 7.6, 0xf8fafc, 7.3, 20.76, -165, 0.25);
  // '8'
  buildBoxPart(deckParts, 4.8, 0.12, 1.1, 0xf8fafc, 13.5, 20.76, -169);
  buildBoxPart(deckParts, 4.8, 0.12, 1.1, 0xf8fafc, 13.5, 20.76, -165.4);
  buildBoxPart(deckParts, 4.8, 0.12, 1.1, 0xf8fafc, 13.5, 20.76, -161.8);
  buildBoxPart(deckParts, 1.1, 0.12, 8.2, 0xf8fafc, 11.4, 20.76, -165.4);
  buildBoxPart(deckParts, 1.1, 0.12, 8.2, 0xf8fafc, 15.6, 20.76, -165.4);

  const deckMesh = new THREE.Mesh(
    mergeColoredParts(deckParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.74, metalness: 0.2 })
  );
  deckMesh.name = 'Aircraft_Carrier_Deck';
  deckMesh.receiveShadow = true;
  carrierGroup.add(deckMesh);

  // 3. Flight Deck Props, Jet Blast Deflectors, FLOLS & Parked Jets
  const propParts = [];
  // Raised Jet Blast Deflectors (JBDs) behind bow catapults
  buildBoxPart(propParts, 7.5, 2.8, 0.65, 0x475569, 6, 21.8, -56, 0, 1, -0.52);
  buildBoxPart(propParts, 7.5, 0.45, 0.7, 0xfacc15, 6, 22.8, -55.4, 0, 1, -0.52);
  buildBoxPart(propParts, 7.5, 2.8, 0.65, 0x475569, 16, 21.8, -50, 0, 1, -0.52);
  buildBoxPart(propParts, 7.5, 0.45, 0.7, 0xfacc15, 16, 22.8, -49.4, 0, 1, -0.52);

  // Port Sponson Optical Landing System (FLOLS "Meatball" frame)
  buildBoxPart(propParts, 3.8, 2.2, 1.6, 0x1e293b, -32.2, 22.2, 62, 0.14);
  buildBoxPart(propParts, 2.8, 0.5, 0.4, 0x22c55e, -32.2, 22.2, 62.7, 0.14);
  buildBoxPart(propParts, 0.8, 0.8, 0.5, 0xf59e0b, -32.2, 22.2, 62.8, 0.14);

  // Parked carrier deck jets on starboard & aft aprons (clear of angled landing strip)
  appendParkedDeckJet(propParts, 23.5, 20.72, -12, -0.42, 0x94a3b8);
  appendParkedDeckJet(propParts, 22.0, 20.72, 108, -0.65, 0x64748b);
  appendParkedDeckJet(propParts, 8.5, 20.72, 126, -0.55, 0x7c8b9e);

  // Tow tugs & mobile deck crane near starboard island
  buildBoxPart(propParts, 2.4, 1.4, 4.6, 0xfacc15, 14.5, 21.4, -18, 0.25);
  buildBoxPart(propParts, 2.4, 1.4, 4.6, 0xfacc15, 12.0, 21.4, 92, -0.4);
  // Salvage crane cab & boom
  buildBoxPart(propParts, 3.6, 2.8, 5.2, 0xf59e0b, 17.5, 22.1, 48, 0.15);
  buildBoxPart(propParts, 1.0, 1.0, 14.0, 0xfbbf24, 15.0, 25.4, 42, 0.35, 1, -0.35);

  const propsMesh = new THREE.Mesh(
    mergeColoredParts(propParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.38 })
  );
  propsMesh.name = 'Aircraft_Carrier_Deck_Props';
  carrierGroup.add(propsMesh);

  // 4. Starboard Command Island (Pri-Fly, SPY Phased Arrays, Mast & SATCOM)
  const islandParts = [];
  buildBoxPart(islandParts, 14, 13, 46, 0x64748b, 25, 27, 15);
  buildBoxPart(islandParts, 12, 8, 32, 0x738294, 25, 37, 12);
  // Cantilevered Pri-Fly overhang facing port flight deck
  buildBoxPart(islandParts, 5.5, 4.2, 16, 0x94a3b8, 17.8, 36.2, 10);
  buildBoxPart(islandParts, 6.2, 2.2, 15, 0x38bdf8, 17.4, 36.6, 10, 0, 0.85);
  // Wraparound tinted bridge windows
  buildBoxPart(islandParts, 13, 2.4, 22, 0x0ea5e9, 24.4, 39.2, 8, 0, 0.82);

  // Phased-array SPY radar panels mounted around island
  buildBoxPart(islandParts, 4.5, 4.2, 0.8, 0xdbeafe, 24, 32.5, -8.3);
  buildBoxPart(islandParts, 0.8, 4.2, 5.2, 0xdbeafe, 17.7, 31.5, 22);
  buildBoxPart(islandParts, 0.8, 4.2, 5.2, 0xdbeafe, 32.3, 31.5, 8);

  // Exhaust stack with dark soot crown
  buildBoxPart(islandParts, 8.2, 10, 13, 0x475569, 25, 38, 30);
  buildBoxPart(islandParts, 8.6, 1.8, 13.4, 0x1e293b, 25, 43.2, 30);

  // Lattice comms mast, yardarms & geodesic SATCOM radomes
  const mastGeo = new THREE.CylinderGeometry(1.4, 2.6, 17, 6);
  pushPart(islandParts, mastGeo, 0x94a3b8, 25, 48.5, 12);
  mastGeo.dispose();
  buildBoxPart(islandParts, 11.5, 0.7, 0.7, 0xcbd5e1, 25, 50.5, 12);
  buildBoxPart(islandParts, 7.5, 0.55, 0.55, 0xcbd5e1, 25, 53.5, 12);

  const satDome = new THREE.IcosahedronGeometry(2.3, 1);
  pushPart(islandParts, satDome, 0xf8fafc, 25, 42.5, -1.5);
  pushPart(islandParts, satDome, 0xf8fafc, 25, 42.5, 21.5);
  satDome.dispose();

  const islandMesh = new THREE.Mesh(
    mergeColoredParts(islandParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.44 })
  );
  islandMesh.name = 'Aircraft_Carrier_Island';
  carrierGroup.add(islandMesh);

  // 5. Rotating Carrier Air-Search Radar
  const radarParts = [];
  buildBoxPart(radarParts, 10.2, 1.6, 1.4, 0xf8fafc, 0, 0.8, 0);
  buildBoxPart(radarParts, 2.0, 1.8, 2.0, 0x64748b, 0, -0.2, 0);
  const carrierRadar = new THREE.Mesh(
    mergeColoredParts(radarParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.6 })
  );
  carrierRadar.name = 'Aircraft_Carrier_Radar';
  carrierRadar.position.set(25, 57.5, 12);
  carrierGroup.add(carrierRadar);
  animated.radars.push(carrierRadar);

  // 6. Wake Foam Geometry (excluded from ship steel textures)
  const wakeMesh = buildShipWakeMesh('Aircraft_Carrier_Wake', 23, 152, 250, 0.48);
  carrierGroup.add(wakeMesh);

  group.add(carrierGroup);
  return {
    id: 'uss-horizon',
    name: 'USS Horizon Carrier',
    hullCode: 'CVN-78',
    type: 'carrier',
    position: carrierPos,
    deckHeight: 20.7,
    heading: carrierHeading,
    length: 305,
    beam: 64,
    group: carrierGroup
  };
}

/**
 * Builds an Arleigh Burke / modern stealth Guided-Missile Destroyer:
 * hull, superstructure, SPY radar mast, VLS decks, 5-inch turret, helipad, and wake.
 */
function buildGuidedMissileDestroyer(group, animated, { index, name, hullCode, x, z, heading }) {
  const shipGroup = new THREE.Group();
  shipGroup.name = `Naval_Destroyer_${index}_Group`;
  shipGroup.position.set(x, 0, z);
  shipGroup.rotation.y = heading;

  // 1. Sleek Stealth Flared Hull (156m long, 21m beam)
  const hullParts = [];
  buildBoxPart(hullParts, 19.5, 9.5, 106, 0x6b7c90, 0, 2.8, 4);
  // Sharp tapered stealth bow
  const bowGeo = new THREE.CylinderGeometry(3.2, 9.8, 10.5, 4);
  pushPart(hullParts, bowGeo, 0x6b7c90, 0, 3.2, -64, 0, Math.PI / 4, 0, 1.35, 1, 2.6);
  bowGeo.dispose();
  // Red anti-fouling lower hull + dark waterline stripe
  buildBoxPart(hullParts, 18.8, 3.6, 134, 0x9f1239, 0, -1.6, 0);
  buildBoxPart(hullParts, 19.2, 0.9, 132, 0x1e293b, 0, 0.6, 0);
  // Transom stern & aft helicopter flight deck (y = 6.4m)
  buildBoxPart(hullParts, 17.5, 7.6, 28, 0x5d6d80, 0, 2.6, 62);
  buildBoxPart(hullParts, 17.2, 0.45, 27, 0x2d3748, 0, 6.45, 62);
  // Helipad yellow perimeter safety markings & crisp white 'H'
  buildBoxPart(hullParts, 15.6, 0.12, 0.5, 0xfacc15, 0, 6.72, 49.5);
  buildBoxPart(hullParts, 15.6, 0.12, 0.5, 0xfacc15, 0, 6.72, 74.0);
  buildBoxPart(hullParts, 0.5, 0.12, 24.5, 0xfacc15, -7.8, 6.72, 61.8);
  buildBoxPart(hullParts, 0.5, 0.12, 24.5, 0xfacc15, 7.8, 6.72, 61.8);
  buildBoxPart(hullParts, 0.9, 0.12, 7.2, 0xf8fafc, -2.5, 6.73, 62);
  buildBoxPart(hullParts, 0.9, 0.12, 7.2, 0xf8fafc, 2.5, 6.73, 62);
  buildBoxPart(hullParts, 5.2, 0.12, 0.9, 0xf8fafc, 0, 6.73, 62);

  // Main foredeck non-skid plating
  buildBoxPart(hullParts, 16.5, 0.45, 46, 0x2d3748, 0, 7.55, -38);

  const hullMesh = new THREE.Mesh(
    mergeColoredParts(hullParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.54, metalness: 0.42 })
  );
  hullMesh.name = `Naval_Destroyer_${index}_Hull`;
  shipGroup.add(hullMesh);

  // 2. Superstructure, Aegis SPY Bridge, VLS Decks, 5-Inch Turret, Mast & Hangar
  const superParts = [];
  // Main deckhouse & sloped bridge
  buildBoxPart(superParts, 14.5, 8.2, 56, 0x7b8c9e, 0, 11.4, -2);
  buildBoxPart(superParts, 12.2, 5.2, 28, 0x8999ab, 0, 17.6, -12);
  // Tinted wraparound bridge windows
  buildBoxPart(superParts, 12.8, 1.8, 12, 0x0ea5e9, 0, 18.6, -21, 0, 0.85);
  // 4 Octagonal Aegis SPY Phased-Array Radar Panels
  buildBoxPart(superParts, 3.6, 3.2, 0.7, 0xdbeafe, -4.4, 15.2, -25.8, -0.35);
  buildBoxPart(superParts, 3.6, 3.2, 0.7, 0xdbeafe, 4.4, 15.2, -25.8, 0.35);
  buildBoxPart(superParts, 0.7, 3.2, 3.6, 0xdbeafe, -6.5, 15.2, -8, -0.15);
  buildBoxPart(superParts, 0.7, 3.2, 3.6, 0xdbeafe, 6.5, 15.2, -8, 0.15);

  // Twin sloped exhaust stacks + dark funnel caps
  buildBoxPart(superParts, 5.6, 5.5, 8.5, 0x64748b, 0, 18.2, 8);
  buildBoxPart(superParts, 5.8, 1.1, 8.7, 0x1e293b, 0, 21.2, 8);
  buildBoxPart(superParts, 5.2, 4.8, 7.5, 0x64748b, 0, 17.5, 25);
  buildBoxPart(superParts, 5.4, 1.0, 7.7, 0x1e293b, 0, 20.1, 25);

  // Aft twin helicopter hangar bay & recessed door
  buildBoxPart(superParts, 13.2, 6.8, 16, 0x7b8c9e, 0, 9.8, 39);
  buildBoxPart(superParts, 9.2, 4.6, 1.2, 0x0f172a, 0, 9.0, 46.8);

  // Forward VLS (Vertical Launch System) armored cell deck (4x4 cell hatch grid)
  buildBoxPart(superParts, 9.2, 0.65, 11.5, 0x475569, 0, 7.9, -41);
  for (let gx = -3.0; gx <= 3.0; gx += 2.0) {
    for (let gz = -45.0; gz <= -37.0; gz += 2.6) {
      buildBoxPart(superParts, 1.5, 0.2, 1.9, 0x94a3b8, gx, 8.28, gz);
    }
  }
  // Aft VLS cell deck atop mid-superstructure
  buildBoxPart(superParts, 9.6, 0.65, 9.0, 0x475569, 0, 15.7, 33);
  for (let gx = -3.2; gx <= 3.2; gx += 2.1) {
    for (let gz = 30.2; gz <= 35.8; gz += 2.6) {
      buildBoxPart(superParts, 1.6, 0.2, 1.9, 0x94a3b8, gx, 16.08, gz);
    }
  }

  // Forward 5-Inch Mk 45 Naval Deck Gun Turret + elevated barrel
  buildBoxPart(superParts, 4.4, 2.8, 5.2, 0x8999ab, 0, 9.0, -56);
  const barrelGeo = new THREE.CylinderGeometry(0.24, 0.34, 8.5, 8);
  pushPart(superParts, barrelGeo, 0x475569, 0, 9.9, -61.5, Math.PI * 0.42, 0, 0);
  barrelGeo.dispose();

  // Harpoon anti-ship missile canister banks amidships + CIWS domes
  buildBoxPart(superParts, 4.2, 1.6, 4.2, 0x475569, -4.5, 16.2, 17, 0.25);
  buildBoxPart(superParts, 4.2, 1.6, 4.2, 0x475569, 4.5, 16.2, 17, -0.25);
  const domeGeo = new THREE.CylinderGeometry(1.15, 1.3, 2.8, 8);
  pushPart(superParts, domeGeo, 0xf8fafc, 0, 21.4, -18);
  pushPart(superParts, domeGeo, 0xf8fafc, 0, 14.5, 42);
  // SATCOM radomes
  const satGeo = new THREE.IcosahedronGeometry(1.45, 1);
  pushPart(superParts, satGeo, 0xf8fafc, -4.2, 17.6, 2);
  pushPart(superParts, satGeo, 0xf8fafc, 4.2, 17.6, 2);
  domeGeo.dispose();
  satGeo.dispose();

  // Stealth tapered radar mast rising to y = 32m
  const mastGeo = new THREE.CylinderGeometry(0.95, 2.4, 13.5, 6);
  pushPart(superParts, mastGeo, 0x94a3b8, 0, 26.2, -10);
  mastGeo.dispose();
  buildBoxPart(superParts, 8.4, 0.55, 0.55, 0xcbd5e1, 0, 29.0, -10);

  const superMesh = new THREE.Mesh(
    mergeColoredParts(superParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.44 })
  );
  superMesh.name = `Naval_Destroyer_${index}_Superstructure`;
  shipGroup.add(superMesh);

  // 3. Rotating Air-Search Radar
  const radarParts = [];
  buildBoxPart(radarParts, 6.8, 1.15, 1.0, 0xf8fafc, 0, 0.6, 0);
  buildBoxPart(radarParts, 1.4, 1.2, 1.4, 0x64748b, 0, -0.1, 0);
  const radarMesh = new THREE.Mesh(
    mergeColoredParts(radarParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.62 })
  );
  radarMesh.name = `Naval_Destroyer_${index}_Radar`;
  radarMesh.position.set(0, 33.4, -10);
  shipGroup.add(radarMesh);
  animated.radars.push(radarMesh);

  // 4. Wake Foam Geometry
  const wakeMesh = buildShipWakeMesh(`Naval_Destroyer_${index}_Wake`, 9.5, 75, 155, 0.46);
  shipGroup.add(wakeMesh);

  group.add(shipGroup);
  return {
    id: `destroyer-${index}`,
    name,
    hullCode,
    type: 'destroyer',
    position: new THREE.Vector3(x, 0, z),
    deckHeight: 6.7,
    heading,
    length: 156,
    beam: 21,
    group: shipGroup
  };
}

/**
 * Builds a Naval Supply Tanker / Replenishment Oiler (USNS Solace AOE-8)
 * with kingpost UNREP gantries, cargo tanks, aft bridge & helipad.
 */
function buildSupplyTanker(group, animated) {
  const tx = 1920;
  const tz = 560;
  const heading = -0.42;

  const tankerGroup = new THREE.Group();
  tankerGroup.name = 'Naval_Supply_Tanker_Group';
  tankerGroup.position.set(tx, 0, tz);
  tankerGroup.rotation.y = heading;

  // 1. Heavy Beamy Replenishment Hull (176m long, 28m beam)
  const hullParts = [];
  buildBoxPart(hullParts, 27, 11.5, 128, 0x334155, 0, 3.6, 4);
  const bowGeo = new THREE.CylinderGeometry(5.5, 13.5, 12.2, 6);
  pushPart(hullParts, bowGeo, 0x334155, 0, 4.0, -72, 0, Math.PI / 6, 0, 1.15, 1, 2.1);
  bowGeo.dispose();
  // Deep burgundy red anti-fouling lower hull
  buildBoxPart(hullParts, 26.6, 4.2, 156, 0x881337, 0, -1.6, 0);
  // Red-oxide main cargo deck
  buildBoxPart(hullParts, 25.2, 0.6, 116, 0x7c2d12, 0, 9.5, -4);
  // Raised forecastle & aft helipad deck
  buildBoxPart(hullParts, 22.0, 2.8, 22, 0x475569, 0, 10.2, -68);
  buildBoxPart(hullParts, 24.5, 8.8, 30, 0x334155, 0, 3.9, 70);
  buildBoxPart(hullParts, 23.0, 0.5, 26, 0x2d3748, 0, 8.5, 72);
  // Helipad markings on stern deck
  buildBoxPart(hullParts, 16.5, 0.12, 0.55, 0xfacc15, 0, 8.8, 60.5);
  buildBoxPart(hullParts, 16.5, 0.12, 0.55, 0xfacc15, 0, 8.8, 83.5);
  buildBoxPart(hullParts, 0.85, 0.12, 6.8, 0xfacc15, -2.3, 8.8, 72);
  buildBoxPart(hullParts, 0.85, 0.12, 6.8, 0xfacc15, 2.3, 8.8, 72);
  buildBoxPart(hullParts, 4.8, 0.12, 0.85, 0xfacc15, 0, 8.8, 72);

  const hullMesh = new THREE.Mesh(
    mergeColoredParts(hullParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.38 })
  );
  hullMesh.name = 'Naval_Supply_Tanker_Hull';
  tankerGroup.add(hullMesh);

  // 2. UNREP Kingpost Gantries, Deck Cargo Tanks, Pipelines & Aft Bridge Superstructure
  const superParts = [];
  // Twin UNREP refueling portal gantries spanning cargo deck
  for (const gz of [-26, 10]) {
    buildBoxPart(superParts, 2.2, 17.5, 2.2, 0xdbeafe, -10.2, 18.2, gz);
    buildBoxPart(superParts, 2.2, 17.5, 2.2, 0xdbeafe, 10.2, 18.2, gz);
    buildBoxPart(superParts, 24.0, 1.8, 2.4, 0xf59e0b, 0, 26.2, gz);
    // Suspended transfer booms
    buildBoxPart(superParts, 1.0, 1.0, 14.0, 0xfbbf24, -8.5, 19.8, gz + 6.5, 0, 1, -0.32);
    buildBoxPart(superParts, 1.0, 1.0, 14.0, 0xfbbf24, 8.5, 19.8, gz + 6.5, 0, 1, -0.32);
  }

  // Deck cylindrical fuel/cargo storage tanks & central manifold pipeline
  const tankGeo = new THREE.CylinderGeometry(3.4, 3.4, 16.5, 10);
  for (const tzOff of [-44, -8, 26]) {
    pushPart(superParts, tankGeo, 0xe2e8f0, -5.8, 13.0, tzOff, Math.PI / 2, 0, 0);
    pushPart(superParts, tankGeo, 0xe2e8f0, 5.8, 13.0, tzOff, Math.PI / 2, 0, 0);
  }
  tankGeo.dispose();
  const pipeGeo = new THREE.CylinderGeometry(0.55, 0.55, 92, 6);
  pushPart(superParts, pipeGeo, 0x94a3b8, -1.2, 10.6, -10, Math.PI / 2, 0, 0);
  pushPart(superParts, pipeGeo, 0x94a3b8, 1.2, 10.6, -10, Math.PI / 2, 0, 0);
  pipeGeo.dispose();

  // Tall aft white/slate command bridge & accommodation tower
  buildBoxPart(superParts, 21.0, 12.0, 18.0, 0xe2e8f0, 0, 15.6, 48);
  buildBoxPart(superParts, 25.0, 3.8, 10.0, 0xf1f5f9, 0, 22.8, 46);
  buildBoxPart(superParts, 25.4, 1.8, 7.0, 0x0ea5e9, 0, 23.2, 44.5, 0, 0.85);
  // Orange-accented funnel & radar mast
  buildBoxPart(superParts, 5.6, 8.5, 7.2, 0xea580c, 0, 25.0, 55.5);
  buildBoxPart(superParts, 5.9, 1.8, 7.5, 0x1e293b, 0, 29.5, 55.5);
  const mastGeo = new THREE.CylinderGeometry(0.8, 1.5, 11, 6);
  pushPart(superParts, mastGeo, 0xcbd5e1, 0, 30.0, 47);
  mastGeo.dispose();

  const superMesh = new THREE.Mesh(
    mergeColoredParts(superParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.36 })
  );
  superMesh.name = 'Naval_Supply_Tanker_Superstructure';
  tankerGroup.add(superMesh);

  // 3. Rotating Navigation Radar
  const radarParts = [];
  buildBoxPart(radarParts, 6.2, 1.0, 0.9, 0xf8fafc, 0, 0.5, 0);
  const radarMesh = new THREE.Mesh(
    mergeColoredParts(radarParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.6 })
  );
  radarMesh.name = 'Naval_Supply_Tanker_Radar';
  radarMesh.position.set(0, 36.0, 47);
  tankerGroup.add(radarMesh);
  animated.radars.push(radarMesh);

  // 4. Wake Foam Geometry
  const wakeMesh = buildShipWakeMesh('Naval_Supply_Tanker_Wake', 13.0, 86, 165, 0.46);
  tankerGroup.add(wakeMesh);

  group.add(tankerGroup);
  return {
    id: 'usns-solace',
    name: 'USNS Solace',
    hullCode: 'AOE-8',
    type: 'tanker',
    position: new THREE.Vector3(tx, 0, tz),
    deckHeight: 8.8,
    heading,
    length: 176,
    beam: 28,
    group: tankerGroup
  };
}

/**
 * Builds the Solstice Bay Island Harbor Dock right along the eastern shoreline
 * of Solstice Bay City: concrete quay seawall, breakwater jetty, twin finger piers
 * on deep pilings, maritime gantry cranes, shipping containers, warehouse & tugboat.
 */
function buildSolsticeHarbor(group) {
  const harborGroup = new THREE.Group();
  harborGroup.name = 'Solstice_Harbor_Dock_Group';

  // 1. Concrete Quay Apron, Breakwater Jetty & Twin Finger Piers
  const quayParts = [];
  // Concrete coastal seawall & quay terrace (x = 1562..1686, z = 384..546, top y = 4.6m)
  buildBoxPart(quayParts, 124, 9.0, 162, 0x64748b, 1624, 0.1, 465);
  // Concrete seawall coping curb along East water edge
  buildBoxPart(quayParts, 3.2, 1.4, 164, 0x94a3b8, 1685, 4.9, 465);
  // Asphalt port truck yard pad
  buildBoxPart(quayParts, 108, 0.4, 146, 0x334155, 1622, 4.75, 465);

  // Protective North Breakwater Jetty + green harbor channel beacon
  buildBoxPart(quayParts, 138, 8.2, 16, 0x525d6b, 1732, 0.2, 352);
  buildBoxPart(quayParts, 134, 1.0, 11, 0x94a3b8, 1732, 4.6, 352);
  const beaconCyl = new THREE.CylinderGeometry(1.4, 1.9, 9.5, 8);
  pushPart(quayParts, beaconCyl, 0xf8fafc, 1796, 9.2, 352);
  pushPart(quayParts, beaconCyl, 0x10b981, 1796, 15.2, 352, 0, 0, 0, 0.85, 0.25, 0.85);
  beaconCyl.dispose();

  // Twin deep-water Finger Piers extending into East Bay (x = 1684..1822)
  const pileGeo = new THREE.CylinderGeometry(0.85, 0.95, 13.5, 6);
  for (const pierZ of [424, 514]) {
    // Pier deck slab at y = 2.6m
    buildBoxPart(quayParts, 138, 1.8, 22, 0x64748b, 1753, 2.3, pierZ);
    buildBoxPart(quayParts, 134, 0.25, 18, 0x475569, 1753, 3.28, pierZ);
    // Yellow safety edging
    buildBoxPart(quayParts, 136, 0.14, 0.7, 0xfacc15, 1753, 3.32, pierZ - 10.3);
    buildBoxPart(quayParts, 136, 0.14, 0.7, 0xfacc15, 1753, 3.32, pierZ + 10.3);

    // Concrete ramp connecting quay (y=4.7m) down to pier (y=3.2m)
    buildBoxPart(quayParts, 18, 1.4, 18, 0x475569, 1688, 3.9, pierZ, 0, 1, 0, 0.085);

    // Underwater/waterline concrete & steel support pilings
    for (let px = 1696; px <= 1816; px += 20) {
      pushPart(quayParts, pileGeo, 0x334155, px, -4.5, pierZ - 8.5);
      pushPart(quayParts, pileGeo, 0x334155, px, -4.5, pierZ + 8.5);
    }
  }
  pileGeo.dispose();

  const quayMesh = new THREE.Mesh(
    mergeColoredParts(quayParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.15 })
  );
  quayMesh.name = 'Solstice_Harbor_Quay';
  quayMesh.receiveShadow = true;
  harborGroup.add(quayMesh);

  // 2. Gantry Cranes, Shipping Containers, Warehouse, Fuel Silos & Moored Patrol Boat
  const cargoParts = [];

  // Two Ship-to-Shore Container Gantry Cranes on Pier 1 (z = 424)
  for (const gx of [1732, 1784]) {
    // 4 A-frame legs
    buildBoxPart(cargoParts, 1.8, 24, 1.8, 0xea580c, gx - 5.5, 15.2, 424 - 8.0);
    buildBoxPart(cargoParts, 1.8, 24, 1.8, 0xea580c, gx + 5.5, 15.2, 424 - 8.0);
    buildBoxPart(cargoParts, 1.8, 24, 1.8, 0xea580c, gx - 5.5, 15.2, 424 + 8.0);
    buildBoxPart(cargoParts, 1.8, 24, 1.8, 0xea580c, gx + 5.5, 15.2, 424 + 8.0);
    // Horizontal cross girders + cantilevered crane boom
    buildBoxPart(cargoParts, 13, 2.2, 44, 0xf97316, gx, 27.6, 424 + 6.0);
    buildBoxPart(cargoParts, 6.5, 3.2, 6.5, 0xf8fafc, gx, 25.0, 424 + 10.0);
    // Top A-frame apex & stay cables
    buildBoxPart(cargoParts, 11, 7.5, 2.0, 0xea580c, gx, 31.2, 424);
  }

  // Harbor Terminal Warehouse & Control Office on Quay
  buildBoxPart(cargoParts, 42, 10.5, 28, 0xcbd5e1, 1605, 9.8, 434);
  buildBoxPart(cargoParts, 44, 1.8, 30, 0x3b82f6, 1605, 15.6, 434);
  buildBoxPart(cargoParts, 12, 16, 12, 0x94a3b8, 1656, 12.6, 398);
  buildBoxPart(cargoParts, 13, 2.6, 13, 0x0ea5e9, 1656, 19.2, 398, 0, 0.85);

  // Coastal Fuel Silos
  const siloGeo = new THREE.CylinderGeometry(6.2, 6.2, 12, 12);
  pushPart(cargoParts, siloGeo, 0xf1f5f9, 1598, 10.6, 512);
  pushPart(cargoParts, siloGeo, 0xf1f5f9, 1616, 10.6, 512);
  siloGeo.dispose();

  // Stacked Intermodal Cargo Shipping Containers on Quay Yard & Pier 1
  const containerPalette = [0xdc2626, 0x2563eb, 0x0d9488, 0xd97706, 0x475569];
  const containerStacks = [
    [1652, 446, 3],
    [1652, 466, 2],
    [1652, 486, 3],
    [1652, 506, 2],
    [1630, 486, 2],
    [1756, 424, 2]
  ];
  containerStacks.forEach(([cx, cz, levels], sIdx) => {
    for (let lv = 0; lv < levels; lv++) {
      const baseH = cx > 1700 ? 3.35 : 4.85;
      const col = containerPalette[(sIdx + lv) % containerPalette.length];
      buildBoxPart(cargoParts, 12.5, 2.8, 4.6, col, cx, baseH + lv * 2.85 + 1.4, cz);
    }
  });

  // Moored Coast Guard Patrol / Harbor Tug Boat berthed beside Pier 2 (x = 1756, z = 538)
  buildBoxPart(cargoParts, 34, 4.6, 9.5, 0xf8fafc, 1756, 1.4, 538);
  buildBoxPart(cargoParts, 33, 1.4, 9.2, 0x1e3a5f, 1756, -0.4, 538);
  buildBoxPart(cargoParts, 1.6, 2.2, 9.7, 0xf97316, 1748, 2.1, 538); // Coast Guard stripe
  buildBoxPart(cargoParts, 11, 5.2, 7.0, 0xf1f5f9, 1754, 5.8, 538);
  buildBoxPart(cargoParts, 8.5, 1.6, 7.2, 0x0ea5e9, 1753, 6.8, 538, 0, 0.85);
  buildBoxPart(cargoParts, 1.0, 6.0, 1.0, 0x94a3b8, 1755, 10.6, 538);

  const cargoMesh = new THREE.Mesh(
    mergeColoredParts(cargoParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.54, metalness: 0.34 })
  );
  cargoMesh.name = 'Solstice_Harbor_Cranes_Cargo';
  harborGroup.add(cargoMesh);

  group.add(harborGroup);
  return {
    id: 'harbor',
    name: 'Solstice Bay Harbor',
    x: 1715,
    y: 4.5,
    z: 465,
    heading: -Math.PI * 0.5,
    group: harborGroup
  };
}

function buildCanyonArchBridge(group) {
  const archX = 1100;
  const archZ = -950;
  const heading = getCanyonHeadingAt(archZ);

  const spanSegments = 22;
  const radialSegments = 8;
  const halfSpan = 142;
  const archHeight = 132;

  const positions = [];
  const colors = [];
  const indices = [];

  const cDark = new THREE.Color('#8c351c');
  const cMid = new THREE.Color('#b85228');
  const cWarm = new THREE.Color('#d9783b');
  const tmpColor = new THREE.Color();

  for (let i = 0; i <= spanSegments; i++) {
    const t = i / spanSegments;
    const u = t * 2 - 1;
    const cx = u * halfSpan;
    const cy = 12 + archHeight * (1 - u * u);

    const dydx = (-2 * archHeight * u) / halfSpan;
    const len = Math.sqrt(1 + dydx * dydx);
    const nx = -dydx / len;
    const ny = 1 / len;

    const thickY = lerp(12, 24, u * u);
    const thickZ = lerp(15, 28, u * u);

    for (let j = 0; j < radialSegments; j++) {
      const ang = (j / radialSegments) * Math.PI * 2;
      const cr = Math.cos(ang);
      const sr = Math.sin(ang);

      const crag = 1 + 0.1 * Math.sin(i * 1.9 + j * 2.3);
      const localN = cr * thickY * crag;
      const localZ = sr * thickZ * crag;

      const vx = cx + nx * localN;
      const vy = cy + ny * localN;
      const vz = localZ;

      positions.push(vx, vy, vz);

      const strata = Math.sin(vy * 0.25 + i * 0.3) * 0.5 + 0.5;
      tmpColor.copy(cDark).lerp(cMid, strata).lerp(cWarm, Math.max(0, sr) * 0.45);
      colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
  }

  for (let i = 0; i < spanSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const jNext = (j + 1) % radialSegments;
      const a = i * radialSegments + j;
      const b = (i + 1) * radialSegments + j;
      const c = (i + 1) * radialSegments + jNext;
      const d = i * radialSegments + jNext;
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const count = geo.attributes.position.count;
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    uvs[i * 2] = (i % radialSegments) / radialSegments;
    uvs[i * 2 + 1] = Math.floor(i / radialSegments) / spanSegments;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      metalness: 0.03,
      flatShading: true
    })
  );
  mesh.name = 'Canyon_Arch_Bridge';
  mesh.position.set(archX, 0, archZ);
  mesh.rotation.y = heading;
  group.add(mesh);

  return { x: archX, y: 82, z: archZ, heading };
}

function buildCoastalCity(group) {
  const cx = 1350;
  const cz = 450;
  const groundY = getTerrainHeight(cx, cz);

  const cityParts = [];

  // Urban concrete plaza & waterfront avenue linking to Solstice Bay Harbor
  buildBoxPart(cityParts, 310, 2.2, 310, 0x475569, cx, groundY + 0.4, cz);
  buildBoxPart(cityParts, 90, 2.2, 42, 0x64748b, cx + 185, groundY - 4.2, cz + 15, 0, 1, 0, -0.14);
  // Waterfront promenade curb & boulevard stripes
  buildBoxPart(cityParts, 8, 1.4, 290, 0x94a3b8, cx + 152, groundY + 1.8, cz);
  buildBoxPart(cityParts, 1.2, 0.18, 280, 0x38bdf8, cx + 147, groundY + 1.65, cz);

  const glassPalette = [0x2a405e, 0x385273, 0x1e3656, 0x334d6d, 0x455f80];
  const cyl6 = new THREE.CylinderGeometry(1, 1, 1, 6);
  const cyl8 = new THREE.CylinderGeometry(1, 1, 1, 8);
  const coneSpire = new THREE.CylinderGeometry(0.15, 0.7, 1, 6);

  // Hero Supertall Spire at center with reflective curtain-wall setbacks
  buildBoxPart(cityParts, 36, 120, 36, 0x2a405e, cx, groundY + 60, cz);
  buildBoxPart(cityParts, 26, 52, 26, 0x3b587d, cx, groundY + 146, cz);
  buildBoxPart(cityParts, 16, 26, 16, 0x38bdf8, cx, groundY + 185, cz, 0, 0.9);
  buildBoxPart(cityParts, 37.5, 2.2, 37.5, 0x7dd3fc, cx, groundY + 120, cz);
  pushPart(cityParts, coneSpire, 0xe2e8f0, cx, groundY + 214, cz, 0, 0, 0, 2.4, 32, 2.4);

  // Twin Skybridge Towers
  buildBoxPart(cityParts, 26, 138, 26, 0x26446b, cx - 72, groundY + 69, cz - 38);
  buildBoxPart(cityParts, 26, 138, 26, 0x26446b, cx - 72, groundY + 69, cz + 38);
  buildBoxPart(cityParts, 16, 10, 56, 0x38bdf8, cx - 72, groundY + 105, cz, 0, 0.92);
  buildBoxPart(cityParts, 27.5, 2.0, 27.5, 0x38bdf8, cx - 72, groundY + 137, cz - 38);
  buildBoxPart(cityParts, 27.5, 2.0, 27.5, 0x38bdf8, cx - 72, groundY + 137, cz + 38);

  const towers = [
    [-115, -105, 24, 68, 24, 'box'],
    [-115, -35, 28, 92, 22, 'hex'],
    [-115, 45, 24, 74, 24, 'box'],
    [-115, 110, 30, 54, 26, 'box'],
    [-55, -110, 26, 112, 26, 'oct'],
    [-55, 105, 28, 86, 24, 'box'],
    [10, -105, 28, 126, 28, 'box'],
    [10, -52, 22, 148, 22, 'hex'],
    [10, 62, 26, 118, 26, 'oct'],
    [10, 115, 24, 78, 24, 'box'],
    [68, -100, 26, 98, 24, 'box'],
    [68, -42, 30, 134, 26, 'box'],
    [68, 35, 24, 152, 24, 'oct'],
    [68, 102, 26, 84, 26, 'box'],
    [118, -82, 22, 62, 22, 'box'],
    [118, -15, 24, 88, 24, 'hex'],
    [118, 52, 24, 72, 24, 'box'],
    [118, 108, 22, 48, 22, 'box']
  ];

  towers.forEach(([ox, oz, w, h, d, style], idx) => {
    const bx = cx + ox;
    const bz = cz + oz;
    const col = glassPalette[idx % glassPalette.length];
    const shade = 0.94 + (idx % 3) * 0.08;

    if (style === 'hex') {
      pushPart(cityParts, cyl6, col, bx, groundY + h * 0.5, bz, 0, 0.2, 0, w * 0.52, h, d * 0.52, shade);
    } else if (style === 'oct') {
      pushPart(cityParts, cyl8, col, bx, groundY + h * 0.5, bz, 0, 0, 0, w * 0.54, h, d * 0.54, shade);
    } else {
      buildBoxPart(cityParts, w, h, d, col, bx, groundY + h * 0.5, bz, 0, shade);
    }

    buildBoxPart(cityParts, w * 0.58, 6, d * 0.58, 0x94a3b8, bx, groundY + h + 3, bz);
    if (h > 105) {
      // Reflective glass setback & cyan crown accent
      buildBoxPart(cityParts, w * 0.72, 2.2, d * 0.72, 0x38bdf8, bx, groundY + h * 0.76, bz);
      buildBoxPart(cityParts, 2.2, 14, 2.2, 0xf43f5e, bx, groundY + h + 13, bz);
    } else if (idx % 5 === 0) {
      // Rooftop helipad markings on select mid-rise towers
      buildBoxPart(cityParts, w * 0.62, 0.4, d * 0.62, 0x334155, bx, groundY + h + 0.3, bz);
      buildBoxPart(cityParts, w * 0.42, 0.45, 1.4, 0xfacc15, bx, groundY + h + 0.45, bz);
    }
  });

  cyl6.dispose();
  cyl8.dispose();
  coneSpire.dispose();

  const cityMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.2,
    metalness: 0.72,
    envMapIntensity: 1.55
  });
  cityMat.name = 'Coastal_City_Skyline_Mat';
  const cityMesh = new THREE.Mesh(mergeColoredParts(cityParts), cityMat);
  cityMesh.name = 'Coastal_City_Skyline';
  group.add(cityMesh);

  return { x: cx, y: groundY, z: cz, mesh: cityMesh };
}

function buildCoastalLighthouse(group) {
  const lx = -460;
  const lz = 930;
  const groundY = getTerrainHeight(lx, lz);

  const parts = [];
  buildBoxPart(parts, 18, 4, 18, 0x94a3b8, lx, groundY + 1.5, lz);
  buildBoxPart(parts, 12, 6.5, 10, 0xe2e8f0, lx + 11, groundY + 3.2, lz);
  buildBoxPart(parts, 13, 2.2, 11, 0xb91c1c, lx + 11, groundY + 7.4, lz);

  const bands = [
    { rBot: 5.6, rTop: 4.9, h: 10, yOff: 8.5, col: 0xf8fafc },
    { rBot: 4.9, rTop: 4.2, h: 10, yOff: 18.5, col: 0xdc2626 },
    { rBot: 4.2, rTop: 3.6, h: 10, yOff: 28.5, col: 0xf8fafc },
    { rBot: 3.6, rTop: 3.1, h: 8, yOff: 37.5, col: 0xdc2626 }
  ];
  for (const b of bands) {
    const seg = new THREE.CylinderGeometry(b.rTop, b.rBot, b.h, 12);
    pushPart(parts, seg, b.col, lx, groundY + b.yOff, lz);
    seg.dispose();
  }

  const gallery = new THREE.CylinderGeometry(4.5, 4.2, 1.4, 12);
  const lantern = new THREE.CylinderGeometry(2.7, 2.7, 4.8, 10);
  const dome = new THREE.ConeGeometry(3.2, 4.2, 10);
  pushPart(parts, gallery, 0x1e293b, lx, groundY + 42.2, lz);
  pushPart(parts, lantern, 0xfef08a, lx, groundY + 45.2, lz);
  pushPart(parts, dome, 0x1e293b, lx, groundY + 49.5, lz);
  gallery.dispose();
  lantern.dispose();
  dome.dispose();

  const mesh = new THREE.Mesh(
    mergeColoredParts(parts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 })
  );
  mesh.name = 'Coastal_Lighthouse';
  group.add(mesh);

  return { x: lx, y: groundY, z: lz };
}

function buildAlpineOutpost(group) {
  const ax = -1100;
  const az = -1000;
  const groundY = getTerrainHeight(ax, az);

  const parts = [];
  buildBoxPart(parts, 28, 4, 28, 0x64748b, ax, groundY + 1.2, az);
  buildBoxPart(parts, 18, 0.2, 18, 0x334155, ax - 18, groundY + 2.8, az + 6);
  buildBoxPart(parts, 2.2, 0.25, 10, 0xfacc15, ax - 22, groundY + 2.95, az + 6);
  buildBoxPart(parts, 2.2, 0.25, 10, 0xfacc15, ax - 14, groundY + 2.95, az + 6);
  buildBoxPart(parts, 8, 0.25, 2.2, 0xfacc15, ax - 18, groundY + 2.95, az + 6);

  buildBoxPart(parts, 14, 6.5, 10, 0xea580c, ax + 3, groundY + 6, az - 4);
  const domeGeo = new THREE.IcosahedronGeometry(5.8, 1);
  pushPart(parts, domeGeo, 0xf8fafc, ax - 4, groundY + 7.5, az - 5);
  domeGeo.dispose();

  const mastGeo = new THREE.CylinderGeometry(0.35, 0.7, 22, 6);
  pushPart(parts, mastGeo, 0xef4444, ax + 9, groundY + 14, az + 7);
  mastGeo.dispose();

  const mesh = new THREE.Mesh(
    mergeColoredParts(parts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.28 })
  );
  mesh.name = 'Alpine_Outpost';
  group.add(mesh);

  return { x: ax, y: groundY, z: az };
}

function buildWindTurbines(group, animated) {
  const sites = [
    { x: -720, z: 735, yaw: 0.15 },
    { x: -575, z: 785, yaw: 0.1 },
    { x: -420, z: 755, yaw: 0.05 },
    { x: 690, z: 685, yaw: -0.2 },
    { x: 855, z: 710, yaw: -0.25 },
    { x: 1010, z: 615, yaw: -0.35 }
  ];

  const towerParts = [];
  const towerGeo = new THREE.CylinderGeometry(1.1, 2.1, 46, 8);
  const nacelleGeo = new THREE.BoxGeometry(2.8, 3.0, 6.8);
  const bladeGeo = new THREE.BoxGeometry(1.4, 21, 0.45);
  const hubGeo = new THREE.CylinderGeometry(1.4, 1.8, 3.2, 8);

  sites.forEach((site, idx) => {
    const gy = getTerrainHeight(site.x, site.z);
    pushPart(towerParts, towerGeo, 0xf1f5f9, site.x, gy + 22.5, site.z);
    pushPart(towerParts, nacelleGeo, 0xe2e8f0, site.x, gy + 46, site.z, 0, site.yaw, 0);

    const rotorParts = [];
    pushPart(rotorParts, hubGeo, 0xdbeafe, 0, 0, 0, Math.PI / 2, 0, 0);
    for (let b = 0; b < 3; b++) {
      const ang = (b * Math.PI * 2) / 3;
      const bx = Math.sin(ang) * 10.8;
      const by = Math.cos(ang) * 10.8;
      pushPart(rotorParts, bladeGeo, 0xf8fafc, bx, by, 0.5, 0, 0.12, -ang);
    }

    const rotorMesh = new THREE.Mesh(
      mergeColoredParts(rotorParts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.25 })
    );
    rotorMesh.name = `Wind_Turbine_Rotor_${idx + 1}`;
    rotorMesh.position.set(
      site.x + Math.sin(site.yaw) * 3.6,
      gy + 46,
      site.z + Math.cos(site.yaw) * 3.6
    );
    rotorMesh.rotation.y = site.yaw;
    rotorMesh.rotation.z = idx * 1.05;
    group.add(rotorMesh);
    animated.rotors.push(rotorMesh);
  });

  towerGeo.dispose();
  nacelleGeo.dispose();
  bladeGeo.dispose();
  hubGeo.dispose();

  const towersMesh = new THREE.Mesh(
    mergeColoredParts(towerParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.3 })
  );
  towersMesh.name = 'Wind_Turbines';
  group.add(towersMesh);
}

export function buildLandmarksAndStructures() {
  const exportStructuresGroup = new THREE.Group();
  exportStructuresGroup.name = 'Export_Structures_Group';

  const animated = {
    radars: [],
    rotors: []
  };

  const airbaseMeshes = buildAirbase(exportStructuresGroup, animated);
  const carrierInfo = buildAircraftCarrier(exportStructuresGroup, animated);
  const destroyer1Info = buildGuidedMissileDestroyer(exportStructuresGroup, animated, {
    index: 1,
    name: 'USS Vanguard',
    hullCode: 'DDG-91',
    x: -45,
    z: 1340,
    heading: 0.24
  });
  const destroyer2Info = buildGuidedMissileDestroyer(exportStructuresGroup, animated, {
    index: 2,
    name: 'USS Sentinel',
    hullCode: 'DDG-94',
    x: 420,
    z: 1680,
    heading: 0.18
  });
  const tankerInfo = buildSupplyTanker(exportStructuresGroup, animated);
  const harborInfo = buildSolsticeHarbor(exportStructuresGroup);

  const canyonInfo = buildCanyonArchBridge(exportStructuresGroup);
  const cityInfo = buildCoastalCity(exportStructuresGroup);
  const lighthouseInfo = buildCoastalLighthouse(exportStructuresGroup);
  const alpineInfo = buildAlpineOutpost(exportStructuresGroup);
  buildWindTurbines(exportStructuresGroup, animated);

  const ships = [carrierInfo, destroyer1Info, destroyer2Info, tankerInfo].map((s) => ({
    id: s.id,
    name: s.name,
    hullCode: s.hullCode,
    type: s.type,
    x: s.position.x,
    y: s.position.y,
    z: s.position.z,
    deckHeight: s.deckHeight,
    heading: s.heading,
    length: s.length,
    beam: s.beam,
    groupName: s.group.name,
    group: s.group
  }));

  const shipGroups = ships.map((s) => s.group);

  const landmarks = [
    {
      id: 'airbase',
      name: 'Central Airbase',
      type: 'airbase',
      x: AIRBASE_CENTER.x,
      y: AIRBASE_ELEVATION,
      z: AIRBASE_CENTER.z,
      heading: 0
    },
    {
      id: 'carrier',
      name: 'USS Horizon Carrier',
      type: 'carrier',
      x: carrierInfo.position.x,
      y: carrierInfo.deckHeight,
      z: carrierInfo.position.z,
      heading: carrierInfo.heading
    },
    {
      id: 'alpine',
      name: 'Valkyrie Alpine Peak',
      type: 'mountain',
      x: alpineInfo.x,
      y: alpineInfo.y,
      z: alpineInfo.z,
      heading: 0.78
    },
    {
      id: 'canyon',
      name: 'Red Canyon Arch',
      type: 'canyon',
      x: canyonInfo.x,
      y: canyonInfo.y,
      z: canyonInfo.z,
      heading: canyonInfo.heading
    },
    {
      id: 'city',
      name: 'Solstice Bay City',
      type: 'city',
      x: cityInfo.x,
      y: cityInfo.y,
      z: cityInfo.z,
      heading: -Math.PI * 0.5
    },
    {
      id: 'lighthouse',
      name: 'Cape Beacon Lighthouse',
      type: 'lighthouse',
      x: lighthouseInfo.x,
      y: lighthouseInfo.y,
      z: lighthouseInfo.z,
      heading: Math.PI
    }
  ];

  const updateStructures = (dt) => {
    for (let i = 0; i < animated.radars.length; i++) {
      animated.radars[i].rotation.y += dt * 1.45;
    }
    for (let i = 0; i < animated.rotors.length; i++) {
      animated.rotors[i].rotation.z += dt * 1.85;
    }
  };

  return {
    exportStructuresGroup,
    landmarks,
    ships,
    shipGroups,
    runwayMesh: airbaseMeshes.runwayMesh,
    taxiMesh: airbaseMeshes.taxiMesh,
    cityMesh: cityInfo.mesh,
    harbor: {
      id: harborInfo.id,
      name: harborInfo.name,
      x: harborInfo.x,
      y: harborInfo.y,
      z: harborInfo.z,
      heading: harborInfo.heading,
      groupName: harborInfo.group.name,
      group: harborInfo.group
    },
    updateStructures
  };
}
