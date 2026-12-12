import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getJetMeta } from './jetCatalog.js';
import { buildF22Raptor } from './buildF22Raptor.js';
import { buildSu57Strike } from './buildSu57Strike.js';
import { buildX02Valkyrie } from './buildX02Valkyrie.js';
import { applyJetTextures } from '../world/textureManager.js';

const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Recomputes smooth normals, replaces any degenerate zero/NaN normals,
 * and computes bounding volumes on a BufferGeometry.
 */
function finalizeGeometry(geometry) {
  geometry.computeVertexNormals();
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  if (pos) {
    for (let i = 0; i < pos.count; i++) {
      if (!Number.isFinite(pos.getX(i)) || !Number.isFinite(pos.getY(i)) || !Number.isFinite(pos.getZ(i))) {
        pos.setXYZ(i, 0, 0, 0);
      }
    }
  }
  if (norm) {
    for (let i = 0; i < norm.count; i++) {
      const nx = norm.getX(i);
      const ny = norm.getY(i);
      const nz = norm.getZ(i);
      const lenSq = nx * nx + ny * ny + nz * nz;
      if (!Number.isFinite(lenSq) || lenSq < 1e-8) {
        norm.setXYZ(i, 0, 1, 0);
      }
    }
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Mirrors a BufferGeometry across the X=0 plane while reversing triangle winding
 * so outward-facing normals remain valid for FrontSide rendering and OBJ export.
 */
function mirrorGeometryX(srcGeometry) {
  const geom = srcGeometry.clone();
  const pos = geom.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, -pos.getX(i));
  }
  pos.needsUpdate = true;

  const index = geom.getIndex();
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const b = index.getX(i + 1);
      const c = index.getX(i + 2);
      index.setX(i + 1, c);
      index.setX(i + 2, b);
    }
    index.needsUpdate = true;
  } else {
    const uv = geom.getAttribute('uv');
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1);
      const y1 = pos.getY(i + 1);
      const z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
      if (uv) {
        const u1 = uv.getX(i + 1);
        const v1 = uv.getY(i + 1);
        uv.setXY(i + 1, uv.getX(i + 2), uv.getY(i + 2));
        uv.setXY(i + 2, u1, v1);
      }
    }
    if (uv) uv.needsUpdate = true;
  }

  return finalizeGeometry(geom);
}

/**
 * Normalizes geometries to non-indexed with position/normal/uv and merges them.
 */
function mergeCleanParts(geometries) {
  const prepared = geometries.map((g) => {
    const nonIdx = g.index ? g.toNonIndexed() : g.clone();
    if (!nonIdx.getAttribute('uv')) {
      const count = nonIdx.getAttribute('position').count;
      nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!nonIdx.getAttribute('normal')) {
      nonIdx.computeVertexNormals();
    }
    return nonIdx;
  });
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  return finalizeGeometry(merged);
}

/**
 * Creates a closed lofted stealth fuselage from nose-to-tail cross-section stations.
 * Upper deck and lower belly share exact chine border coordinates with split vertices
 * so stealth chine edges stay razor-sharp without surface cracks.
 */
function createLoftedFuselage(stations, options = {}) {
  const cols = options.cols ?? 16;
  const noseCapLen = options.noseCapLen ?? 0.14;
  const tailCapLen = options.tailCapLen ?? 0.05;
  const rows = stations.length;

  const positions = [];
  const uvs = [];
  const indices = [];

  const addVertex = (x, y, z, u, v) => {
    const idx = positions.length / 3;
    positions.push(x, y, z);
    uvs.push(u, v);
    return idx;
  };

  const samplePoint = (st, u, isTop) => {
    const absU = Math.abs(u);
    const x = u * st.halfW;
    const chineY = st.chineY ?? 0;

    if (isTop) {
      const smooth = Math.pow(Math.max(0, 1 - u * u), st.topPower ?? 0.72);
      const faceted = Math.max(0, 1 - absU);
      const shape = lerp(smooth, faceted, st.topFacet ?? 0.32);
      const bulge = st.twinPeak ? st.twinPeak * Math.exp(-Math.pow((absU - 0.54) / 0.23, 2)) : 0;
      const valley = st.twinValley ? st.twinValley * Math.exp(-Math.pow(absU / 0.22, 2)) : 0;
      const y = chineY + Math.max(0, (st.topY - chineY) * shape + bulge - valley);
      return [x, y, st.z];
    }

    const smooth = Math.pow(Math.max(0, 1 - u * u), st.botPower ?? 0.85);
    const faceted = Math.max(0, 1 - absU);
    const shape = lerp(smooth, faceted, st.botFacet ?? 0.24);
    const bulge = st.botTwinPeak ? st.botTwinPeak * Math.exp(-Math.pow((absU - 0.54) / 0.23, 2)) : 0;
    const y = chineY - Math.max(0, (chineY - st.botY) * shape + bulge);
    return [x, y, st.z];
  };

  const buildGrid = (isTop) => {
    const grid = [];
    for (let i = 0; i < rows; i++) {
      const st = stations[i];
      const vCoord = i / (rows - 1);
      const row = [];
      for (let j = 0; j <= cols; j++) {
        const t = j / cols;
        const u = -1 + 2 * t;
        const [x, y, z] = samplePoint(st, u, isTop);
        row.push(addVertex(x, y, z, t, vCoord));
      }
      grid.push(row);
    }
    return grid;
  };

  const topGrid = buildGrid(true);
  const botGrid = buildGrid(false);

  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < cols; j++) {
      const t00 = topGrid[i][j];
      const t01 = topGrid[i][j + 1];
      const t10 = topGrid[i + 1][j];
      const t11 = topGrid[i + 1][j + 1];
      indices.push(t00, t10, t01, t01, t10, t11);

      const b00 = botGrid[i][j];
      const b01 = botGrid[i][j + 1];
      const b10 = botGrid[i + 1][j];
      const b11 = botGrid[i + 1][j + 1];
      indices.push(b00, b01, b10, b01, b11, b10);
    }
  }

  // Nose & tail end caps keep the hull manifold and prevent zero-area vertices.
  const first = stations[0];
  const noseTip = addVertex(0, (first.topY + first.botY) * 0.5, first.z - noseCapLen, 0.5, 0);
  const last = stations[rows - 1];
  const tailCenter = addVertex(0, (last.topY + last.botY) * 0.5, last.z + tailCapLen, 0.5, 1);

  for (let j = 0; j < cols; j++) {
    indices.push(noseTip, topGrid[0][j], topGrid[0][j + 1]);
    indices.push(noseTip, botGrid[0][j + 1], botGrid[0][j]);

    indices.push(tailCenter, topGrid[rows - 1][j + 1], topGrid[rows - 1][j]);
    indices.push(tailCenter, botGrid[rows - 1][j], botGrid[rows - 1][j + 1]);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return finalizeGeometry(geom);
}

/**
 * Builds a closed supersonic diamond/cambered airfoil loft along +X from root to tip.
 * Each station specifies { x, y, zLead, zTrail, thickness, camber?, ridgeRatio? }.
 */
function createAirfoilGeometry(stations, options = {}) {
  const positions = [];
  const uvs = [];
  const indices = [];

  const addVertex = (x, y, z, u, v) => {
    const idx = positions.length / 3;
    positions.push(x, y, z);
    uvs.push(u, v);
    return idx;
  };

  const sampleProfile = (st, isUpper) => {
    const chord = Math.max(0.06, st.zTrail - st.zLead);
    const thick = Math.max(0.015, st.thickness);
    const camber = st.camber ?? 0.014;
    const ridge = st.ridgeRatio ?? 0.38;
    const zs = [
      st.zLead,
      st.zLead + chord * 0.16,
      st.zLead + chord * ridge,
      st.zLead + chord * 0.72,
      st.zTrail,
    ];
    const ys = isUpper
      ? [
          st.y,
          st.y + thick * (0.4 + camber),
          st.y + thick * (0.55 + camber),
          st.y + thick * (0.34 + camber * 0.5),
          st.y,
        ]
      : [
          st.y,
          st.y - thick * (0.34 - camber * 0.3),
          st.y - thick * (0.44 - camber * 0.4),
          st.y - thick * (0.28 - camber * 0.25),
          st.y,
        ];
    return zs.map((z, k) => [st.x, ys[k], z]);
  };

  const rows = stations.length;
  const cols = 4; // 5 chordwise points per side -> 4 quads
  const upGrid = [];
  const loGrid = [];

  for (let i = 0; i < rows; i++) {
    const st = stations[i];
    const vSpan = i / (rows - 1);
    const upPts = sampleProfile(st, true);
    const loPts = sampleProfile(st, false);
    const uRow = [];
    const lRow = [];
    for (let k = 0; k <= cols; k++) {
      const uChord = k / cols;
      uRow.push(addVertex(upPts[k][0], upPts[k][1], upPts[k][2], uChord, vSpan));
      lRow.push(addVertex(loPts[k][0], loPts[k][1], loPts[k][2], uChord, vSpan));
    }
    upGrid.push(uRow);
    loGrid.push(lRow);
  }

  for (let i = 0; i < rows - 1; i++) {
    for (let k = 0; k < cols; k++) {
      const u00 = upGrid[i][k];
      const u01 = upGrid[i][k + 1];
      const u10 = upGrid[i + 1][k];
      const u11 = upGrid[i + 1][k + 1];
      indices.push(u00, u01, u10, u01, u11, u10);

      const l00 = loGrid[i][k];
      const l01 = loGrid[i][k + 1];
      const l10 = loGrid[i + 1][k];
      const l11 = loGrid[i + 1][k + 1];
      indices.push(l00, l10, l01, l01, l10, l11);
    }
  }

  const rootSt = stations[0];
  const rootCapVertsU = sampleProfile(rootSt, true).map((p, k) => addVertex(p[0], p[1], p[2], k / cols, 0));
  const rootCapVertsL = sampleProfile(rootSt, false).map((p, k) => addVertex(p[0], p[1], p[2], k / cols, 0));
  const rootMid = addVertex(rootSt.x, rootSt.y, (rootSt.zLead + rootSt.zTrail) * 0.5, 0.5, 0);

  const tipSt = stations[rows - 1];
  const tipCapVertsU = sampleProfile(tipSt, true).map((p, k) => addVertex(p[0], p[1], p[2], k / cols, 1));
  const tipCapVertsL = sampleProfile(tipSt, false).map((p, k) => addVertex(p[0], p[1], p[2], k / cols, 1));
  const tipMid = addVertex(tipSt.x, tipSt.y, (tipSt.zLead + tipSt.zTrail) * 0.5, 0.5, 1);

  for (let k = 0; k < cols; k++) {
    indices.push(rootMid, rootCapVertsU[k + 1], rootCapVertsU[k]);
    indices.push(rootMid, rootCapVertsL[k], rootCapVertsL[k + 1]);

    indices.push(tipMid, tipCapVertsU[k], tipCapVertsU[k + 1]);
    indices.push(tipMid, tipCapVertsL[k + 1], tipCapVertsL[k]);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);

  if (options.rotateZ) {
    geom.rotateZ(options.rotateZ);
  }
  return finalizeGeometry(geom);
}

/**
 * Builds an open-front hollow-looking stealth air intake shroud + dark recessed duct core.
 */
function createStealthIntakePair(spec, prefix, hullMat, trimMat, ductMat) {
  const {
    x = 1.15,
    y = -0.1,
    zFront = -3.4,
    zRear = 1.6,
    widthFront = 0.68,
    heightFront = 0.62,
    widthRear = 0.58,
    heightRear = 0.54,
    cantRad = 0.14,
    wallThick = 0.08,
    lipSweep = 0.25,
  } = spec;

  // Build an outer shroud box loft + hollowed front rim on +X side, then mirror to -X.
  const stations = [
    { z: zFront, hw: widthFront * 0.5, hh: heightFront * 0.5, skew: lipSweep },
    { z: zFront + 0.55, hw: widthFront * 0.52, hh: heightFront * 0.52, skew: lipSweep * 0.4 },
    { z: (zFront + zRear) * 0.5, hw: lerp(widthFront, widthRear, 0.5) * 0.52, hh: lerp(heightFront, heightRear, 0.5) * 0.52, skew: 0 },
    { z: zRear, hw: widthRear * 0.44, hh: heightRear * 0.44, skew: 0 },
  ];

  const makeRing = (st, scaleFactor = 1, zShift = 0) => {
    const hw = st.hw * scaleFactor;
    const hh = st.hh * scaleFactor;
    const ch = Math.min(hw, hh) * 0.24;
    const topZ = st.z + zShift - st.skew * 0.35;
    const botZ = st.z + zShift + st.skew * 0.25;
    return [
      [-hw + ch, hh, topZ],
      [hw - ch, hh, topZ],
      [hw, hh - ch, topZ],
      [hw, -hh + ch, botZ],
      [hw - ch, -hh, botZ],
      [-hw + ch, -hh, botZ],
      [-hw, -hh + ch, botZ],
      [-hw, hh - ch, topZ],
    ];
  };

  const positions = [];
  const uvs = [];
  const indices = [];
  const addV = (px, py, pz, u, v) => {
    const idx = positions.length / 3;
    positions.push(px, py, pz);
    uvs.push(u, v);
    return idx;
  };

  // Outer wall stations (0..3), front lip bezel (duplicated vertices for crisp edges), and inner tunnel
  const outerRings = stations.map((st, i) => makeRing(st, 1, 0).map((p, k) => addV(p[0], p[1], p[2], k / 8, i / 3)));
  const lipOuterBezel = makeRing(stations[0], 1, 0).map((p, k) => addV(p[0], p[1], p[2], k / 8, 0.02));
  const lipInnerBezel = makeRing(stations[0], 1 - wallThick / (widthFront * 0.5), 0.04).map((p, k) =>
    addV(p[0], p[1], p[2], k / 8, 0.05)
  );
  const tunnelStart = makeRing(stations[0], 1 - wallThick / (widthFront * 0.5), 0.04).map((p, k) =>
    addV(p[0], p[1], p[2], k / 8, 0.05)
  );
  const throatRing = makeRing(stations[0], 1 - (wallThick * 1.15) / (widthFront * 0.5), 0.72).map((p, k) =>
    addV(p[0], p[1], p[2], k / 8, 0.25)
  );

  const ringCount = 8;
  const stitchRings = (rA, rB, flip = false) => {
    for (let k = 0; k < ringCount; k++) {
      const kNext = (k + 1) % ringCount;
      const a0 = rA[k];
      const a1 = rA[kNext];
      const b0 = rB[k];
      const b1 = rB[kNext];
      if (!flip) {
        indices.push(a0, a1, b0, a1, b1, b0);
      } else {
        indices.push(a0, b0, a1, a1, b0, b1);
      }
    }
  };

  // Outer skin (0->1->2->3)
  for (let i = 0; i < outerRings.length - 1; i++) {
    stitchRings(outerRings[i], outerRings[i + 1], true);
  }
  // Front lip bevel & recessed intake tunnel
  stitchRings(lipInnerBezel, lipOuterBezel, true);
  stitchRings(throatRing, tunnelStart, true);

  // Cap rear and recessed duct plane
  const rearCenter = addV(0, 0, zRear + 0.04, 0.5, 1);
  const throatCenter = addV(0, 0, zFront + 0.74, 0.5, 0.25);
  const lastRing = outerRings[outerRings.length - 1];
  for (let k = 0; k < ringCount; k++) {
    const kNext = (k + 1) % ringCount;
    indices.push(rearCenter, lastRing[kNext], lastRing[k]);
    indices.push(throatCenter, throatRing[k], throatRing[kNext]);
  }

  const shroudGeomR = new THREE.BufferGeometry();
  shroudGeomR.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shroudGeomR.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  shroudGeomR.setIndex(indices);
  shroudGeomR.rotateZ(-cantRad);
  finalizeGeometry(shroudGeomR);

  const shroudGeomL = mirrorGeometryX(shroudGeomR);

  const ductGeomR = new THREE.BoxGeometry(widthFront * 0.72, heightFront * 0.68, 0.16);
  ductGeomR.translate(0, 0, zFront + 0.68);
  ductGeomR.rotateZ(-cantRad);
  finalizeGeometry(ductGeomR);
  const ductGeomL = mirrorGeometryX(ductGeomR);

  const shroudR = new THREE.Mesh(shroudGeomR, hullMat);
  shroudR.name = `${prefix}_Intake_R`;
  shroudR.position.set(x, y, 0);
  shroudR.castShadow = true;
  shroudR.receiveShadow = true;

  const shroudL = new THREE.Mesh(shroudGeomL, trimMat || hullMat);
  shroudL.name = `${prefix}_Intake_L`;
  shroudL.position.set(-x, y, 0);
  shroudL.castShadow = true;
  shroudL.receiveShadow = true;

  const ductR = new THREE.Mesh(ductGeomR, ductMat);
  ductR.name = `${prefix}_Intake_Duct_R`;
  ductR.position.set(x, y, 0);

  const ductL = new THREE.Mesh(ductGeomL, ductMat);
  ductL.name = `${prefix}_Intake_Duct_L`;
  ductL.position.set(-x, y, 0);

  return [shroudL, shroudR, ductL, ductR];
}

/**
 * Builds cockpit interior (tub, ejection seat, HUD glass, pilot helmet),
 * canopy sill/frame, and translucent tinted teardrop bubble canopy.
 */
function createCanopyAssembly(spec, prefix, materials) {
  const {
    zFront = -5.6,
    zPeak = -3.9,
    zRear = -1.6,
    deckY = 0.56,
    peakHeight = 0.72,
    halfWidth = 0.54,
  } = spec;

  const group = new THREE.Group();
  group.name = `${prefix}_Cockpit_Assembly`;

  // 1. Bubble canopy glass loft (closed dome with flat bottom seal)
  const canopyStations = [
    { z: zFront, halfW: 0.08, chineY: deckY - 0.03, topY: deckY + 0.04, botY: deckY - 0.04, topPower: 0.58, topFacet: 0.08 },
    { z: lerp(zFront, zPeak, 0.4), halfW: halfWidth * 0.74, chineY: deckY, topY: deckY + peakHeight * 0.65, botY: deckY - 0.02, topPower: 0.55, topFacet: 0.05 },
    { z: zPeak, halfW: halfWidth, chineY: deckY, topY: deckY + peakHeight, botY: deckY - 0.02, topPower: 0.52, topFacet: 0.04 },
    { z: lerp(zPeak, zRear, 0.55), halfW: halfWidth * 0.82, chineY: deckY + 0.02, topY: deckY + peakHeight * 0.78, botY: deckY, topPower: 0.55, topFacet: 0.06 },
    { z: zRear, halfW: 0.14, chineY: deckY + 0.03, topY: deckY + 0.08, botY: deckY + 0.01, topPower: 0.65, topFacet: 0.12 },
  ];
  const canopyGeom = createLoftedFuselage(canopyStations, { cols: 14, noseCapLen: 0.08, tailCapLen: 0.06 });
  const canopyMesh = new THREE.Mesh(canopyGeom, materials.canopy);
  canopyMesh.name = `${prefix}_Canopy_Glass`;
  canopyMesh.castShadow = false;
  canopyMesh.receiveShadow = true;
  group.add(canopyMesh);

  // 2. Canopy perimeter frame sill + windshield arch
  const frameStations = [
    { z: zFront - 0.06, halfW: 0.12, chineY: deckY - 0.05, topY: deckY + 0.03, botY: deckY - 0.07, topPower: 0.65, topFacet: 0.15 },
    { z: lerp(zFront, zPeak, 0.4), halfW: halfWidth * 0.79, chineY: deckY - 0.03, topY: deckY + 0.07, botY: deckY - 0.05, topPower: 0.65, topFacet: 0.15 },
    { z: zPeak, halfW: halfWidth * 1.05, chineY: deckY - 0.03, topY: deckY + 0.06, botY: deckY - 0.05, topPower: 0.65, topFacet: 0.15 },
    { z: zRear + 0.08, halfW: 0.2, chineY: deckY, topY: deckY + 0.08, botY: deckY - 0.04, topPower: 0.65, topFacet: 0.15 },
  ];
  const frameGeom = createLoftedFuselage(frameStations, { cols: 12, noseCapLen: 0.06, tailCapLen: 0.06 });
  const frameMesh = new THREE.Mesh(frameGeom, materials.trim);
  frameMesh.name = `${prefix}_Canopy_Frame`;
  group.add(frameMesh);

  // 3. Cockpit tub + ejection seat + pilot helmet + HUD glass (visible inside glass & cockpit cam)
  const seatZ = lerp(zFront, zRear, 0.56);
  const hudZ = lerp(zFront, zPeak, 0.58);

  const tubGeom = new THREE.BoxGeometry(halfWidth * 1.15, 0.22, (zRear - zFront) * 0.52);
  finalizeGeometry(tubGeom);
  const tubMesh = new THREE.Mesh(tubGeom, materials.dark);
  tubMesh.name = `${prefix}_Cockpit_Tub`;
  tubMesh.position.set(0, deckY + 0.04, lerp(zFront, zRear, 0.5));
  group.add(tubMesh);

  const seatGeom = new THREE.BoxGeometry(0.32, 0.56, 0.24);
  finalizeGeometry(seatGeom);
  const seatMesh = new THREE.Mesh(seatGeom, materials.dark);
  seatMesh.name = `${prefix}_Cockpit_Seat`;
  seatMesh.position.set(0, deckY + 0.28, seatZ + 0.14);
  seatMesh.rotation.x = -0.22;
  group.add(seatMesh);

  const helmetGeom = new THREE.SphereGeometry(0.14, 12, 10);
  finalizeGeometry(helmetGeom);
  const helmetMesh = new THREE.Mesh(helmetGeom, materials.accent);
  helmetMesh.name = `${prefix}_Pilot_Helmet`;
  helmetMesh.position.set(0, deckY + 0.42, seatZ - 0.02);
  group.add(helmetMesh);

  const hudGeom = new THREE.BoxGeometry(0.28, 0.2, 0.02);
  finalizeGeometry(hudGeom);
  const hudMesh = new THREE.Mesh(hudGeom, materials.hud);
  hudMesh.name = `${prefix}_Cockpit_HUD`;
  hudMesh.position.set(0, deckY + 0.27, hudZ);
  hudMesh.rotation.x = 0.55;
  group.add(hudMesh);

  return group;
}

/**
 * Builds left/right rectangular/hexagonal stealth vectoring nozzles or round segmented nozzles.
 */
function createNozzlePair(spec, prefix, metalMat, darkMat, coreMat) {
  const {
    type = 'vector2d', // 'vector2d' | 'round'
    x = 0.72,
    y = 0.06,
    z = 8.5,
    length = 1.05,
    width = 0.92,
    height = 0.56,
    radius = 0.54,
  } = spec;

  const meshes = [];

  if (type === 'round') {
    const segs = 18;
    const pts = [
      new THREE.Vector2(radius * 0.85, 0),
      new THREE.Vector2(radius * 1.05, length * 0.22),
      new THREE.Vector2(radius * 1.02, length * 0.52),
      new THREE.Vector2(radius * 0.86, length * 0.96),
      new THREE.Vector2(radius * 0.74, length * 0.96),
      new THREE.Vector2(radius * 0.7, length * 0.3),
      new THREE.Vector2(0.08, length * 0.25),
    ];
    const outerGeomR = new THREE.LatheGeometry(pts, segs);
    outerGeomR.rotateX(Math.PI / 2);
    finalizeGeometry(outerGeomR);
    const outerGeomL = mirrorGeometryX(outerGeomR);

    const coreGeomR = new THREE.CylinderGeometry(radius * 0.64, radius * 0.52, 0.2, 14);
    coreGeomR.rotateX(Math.PI / 2);
    coreGeomR.translate(0, 0, length * 0.36);
    finalizeGeometry(coreGeomR);
    const coreGeomL = mirrorGeometryX(coreGeomR);

    for (const [side, ox, oGeom, cGeom] of [
      ['L', -x, outerGeomL, coreGeomL],
      ['R', x, outerGeomR, coreGeomR],
    ]) {
      const m = new THREE.Mesh(oGeom, metalMat);
      m.name = `${prefix}_Nozzle_${side}`;
      m.position.set(ox, y, z);
      m.castShadow = true;

      const c = new THREE.Mesh(cGeom, coreMat);
      c.name = `${prefix}_Nozzle_Core_${side}`;
      c.position.set(ox, y, z);

      meshes.push(m, c);
    }
    return meshes;
  }

  // 2D rectangular / serrated thrust-vectoring stealth paddles
  const parts = [];
  const paddleW = width * 0.88;
  const paddleLen = length * 0.78;
  const topPaddle = new THREE.BoxGeometry(paddleW, 0.1, paddleLen);
  topPaddle.rotateX(0.11);
  topPaddle.translate(0, height * 0.42, length * 0.45);
  parts.push(topPaddle);

  const botPaddle = new THREE.BoxGeometry(paddleW, 0.1, paddleLen);
  botPaddle.rotateX(-0.11);
  botPaddle.translate(0, -height * 0.42, length * 0.45);
  parts.push(botPaddle);

  const cheekL = new THREE.BoxGeometry(0.12, height * 0.9, length * 0.64);
  cheekL.translate(-width * 0.46, 0, length * 0.32);
  parts.push(cheekL);

  const cheekR = new THREE.BoxGeometry(0.12, height * 0.9, length * 0.64);
  cheekR.translate(width * 0.46, 0, length * 0.32);
  parts.push(cheekR);

  const shroudGeomR = mergeCleanParts(parts);
  for (const p of parts) p.dispose();
  const shroudGeomL = mirrorGeometryX(shroudGeomR);

  const coreGeomR = new THREE.BoxGeometry(width * 0.68, height * 0.56, 0.22);
  coreGeomR.translate(0, 0, length * 0.28);
  finalizeGeometry(coreGeomR);
  const coreGeomL = mirrorGeometryX(coreGeomR);

  const linerGeomR = new THREE.BoxGeometry(width * 0.8, height * 0.72, length * 0.48);
  linerGeomR.translate(0, 0, length * 0.22);
  finalizeGeometry(linerGeomR);
  const linerGeomL = mirrorGeometryX(linerGeomR);

  for (const [side, ox, sGeom, lGeom, cGeom] of [
    ['L', -x, shroudGeomL, linerGeomL, coreGeomL],
    ['R', x, shroudGeomR, linerGeomR, coreGeomR],
  ]) {
    const shroud = new THREE.Mesh(sGeom, metalMat);
    shroud.name = `${prefix}_Nozzle_${side}`;
    shroud.position.set(ox, y, z);
    shroud.castShadow = true;

    const liner = new THREE.Mesh(lGeom, darkMat);
    liner.name = `${prefix}_Nozzle_Liner_${side}`;
    liner.position.set(ox, y, z);

    const core = new THREE.Mesh(cGeom, coreMat);
    core.name = `${prefix}_Nozzle_Core_${side}`;
    core.position.set(ox, y, z);

    meshes.push(shroud, liner, core);
  }
  return meshes;
}

/**
 * Builds an underwing pylon and detailed air-to-air missile pair (merged clean geometry).
 */
function createPylonMissilePair(spec, prefix, pylonMat, bodyMat, stripeMat) {
  const {
    x = 2.9,
    y = -0.1,
    z = 1.2,
    pylonHeight = 0.32,
    missileLength = 2.6,
    missileRadius = 0.085,
    includePylon = true,
  } = spec;

  const parts = [];
  const halfLen = missileLength * 0.5;
  const lathePts = [
    new THREE.Vector2(0.004, -halfLen),
    new THREE.Vector2(missileRadius * 0.78, -halfLen + 0.08),
    new THREE.Vector2(missileRadius, -halfLen + 0.28),
    new THREE.Vector2(missileRadius, halfLen - 0.52),
    new THREE.Vector2(missileRadius * 0.62, halfLen - 0.2),
    new THREE.Vector2(0.008, halfLen),
  ];
  const bodyGeom = new THREE.LatheGeometry(lathePts, 10);
  bodyGeom.rotateX(-Math.PI / 2); // nose (+Y) points along -Z
  parts.push(bodyGeom);

  const finSpan = missileRadius * 2.55;
  for (const [zOff, chord] of [
    [halfLen - 0.72, 0.22],
    [-halfLen + 0.22, 0.32],
  ]) {
    for (const angle of [Math.PI * 0.25, Math.PI * 0.75]) {
      const fin = new THREE.BoxGeometry(finSpan * 2, 0.02, chord);
      fin.rotateZ(angle);
      fin.translate(0, 0, zOff);
      parts.push(fin);
    }
  }

  const missileGeomR = mergeCleanParts(parts);
  for (const p of parts) p.dispose();
  missileGeomR.translate(0, -pylonHeight - missileRadius, 0);
  finalizeGeometry(missileGeomR);
  const missileGeomL = mirrorGeometryX(missileGeomR);

  const bandGeomR = new THREE.CylinderGeometry(missileRadius * 1.04, missileRadius * 1.04, 0.14, 10);
  bandGeomR.rotateX(Math.PI / 2);
  bandGeomR.translate(0, -pylonHeight - missileRadius, -halfLen * 0.35);
  finalizeGeometry(bandGeomR);
  const bandGeomL = mirrorGeometryX(bandGeomR);

  const out = [];
  for (const [side, ox, mGeom, bGeom] of [
    ['L', -x, missileGeomL, bandGeomL],
    ['R', x, missileGeomR, bandGeomR],
  ]) {
    const missile = new THREE.Mesh(mGeom, bodyMat);
    missile.name = `${prefix}_Missile_${side}`;
    missile.position.set(ox, y, z);
    missile.castShadow = true;

    const band = new THREE.Mesh(bGeom, stripeMat);
    band.name = `${prefix}_Missile_Band_${side}`;
    band.position.set(ox, y, z);

    out.push(missile, band);
  }

  if (includePylon) {
    const pylonGeomR = createAirfoilGeometry(
      [
        { x: 0, y: 0, zLead: -0.65, zTrail: 0.75, thickness: 0.11, camber: 0 },
        { x: pylonHeight, y: 0, zLead: -0.42, zTrail: 0.62, thickness: 0.08, camber: 0 },
      ],
      { rotateZ: -Math.PI / 2 }
    );
    finalizeGeometry(pylonGeomR);
    const pylonGeomL = mirrorGeometryX(pylonGeomR);

    for (const [side, ox, pGeom] of [
      ['L', -x, pylonGeomL],
      ['R', x, pylonGeomR],
    ]) {
      const pylon = new THREE.Mesh(pGeom, pylonMat);
      pylon.name = `${prefix}_Pylon_${side}`;
      pylon.position.set(ox, y, z);
      pylon.castShadow = true;
      out.push(pylon);
    }
  }

  return out;
}

/**
 * Builds mirrored left/right horizontal control surfaces (ailerons, canards, stabilators)
 * mounted inside hinge-aligned parent groups so rotation.x always pivots cleanly.
 */
function createMirroredHorizontalControlPair(spec, nameBase, material) {
  const {
    hingeX,
    hingeY,
    hingeZ,
    sweepRad = 0,
    stationsRight, // stations relative to hinge origin (0, 0, 0)
  } = spec;

  const geomR = createAirfoilGeometry(stationsRight);
  const geomL = mirrorGeometryX(geomR);

  const mountR = new THREE.Group();
  mountR.name = `${nameBase}_Mount_R`;
  mountR.position.set(hingeX, hingeY, hingeZ);
  mountR.rotation.y = sweepRad;

  const meshR = new THREE.Mesh(geomR, material);
  meshR.name = `${nameBase}_R`;
  meshR.castShadow = true;
  meshR.receiveShadow = true;
  mountR.add(meshR);

  const mountL = new THREE.Group();
  mountL.name = `${nameBase}_Mount_L`;
  mountL.position.set(-hingeX, hingeY, hingeZ);
  mountL.rotation.y = -sweepRad;

  const meshL = new THREE.Mesh(geomL, material);
  meshL.name = `${nameBase}_L`;
  meshL.castShadow = true;
  meshL.receiveShadow = true;
  mountL.add(meshL);

  return { mountL, mountR, meshL, meshR };
}

/**
 * Builds mirrored canted twin vertical stabilizers + hinged rudder surfaces.
 */
function createCantedTailPair(spec, prefix, tailMat, rudderMat, accentMat) {
  const {
    x = 1.18,
    y = 0.5,
    cantDeg = 27,
    finStations, // horizontal span stations mapped to vertical via rotateZ(+Math.PI/2)
    rudderHingeY = 1.35,
    rudderHingeZ = 6.95,
    rudderSweepXRad = 0.34,
    rudderStations, // relative to rudder hinge origin
    tipStripe = null,
  } = spec;

  const cantRad = THREE.MathUtils.degToRad(cantDeg);
  const finGeomR = createAirfoilGeometry(finStations, { rotateZ: Math.PI / 2 });
  const finGeomL = mirrorGeometryX(finGeomR);

  const rudderGeomR = createAirfoilGeometry(rudderStations, { rotateZ: Math.PI / 2 });
  const rudderGeomL = mirrorGeometryX(rudderGeomR);

  const mountR = new THREE.Group();
  mountR.name = `${prefix}_TailMount_R`;
  mountR.position.set(x, y, 0);
  mountR.rotation.z = -cantRad;

  const tailR = new THREE.Mesh(finGeomR, tailMat);
  tailR.name = `${prefix}_Tail_R`;
  tailR.castShadow = true;
  tailR.receiveShadow = true;
  mountR.add(tailR);

  const rudderPivotR = new THREE.Group();
  rudderPivotR.name = `${prefix}_RudderHinge_R`;
  rudderPivotR.position.set(0, rudderHingeY, rudderHingeZ);
  rudderPivotR.rotation.x = rudderSweepXRad;
  const rudderR = new THREE.Mesh(rudderGeomR, rudderMat);
  rudderR.name = `${prefix}_Rudder_R`;
  rudderR.castShadow = true;
  rudderPivotR.add(rudderR);
  mountR.add(rudderPivotR);

  const mountL = new THREE.Group();
  mountL.name = `${prefix}_TailMount_L`;
  mountL.position.set(-x, y, 0);
  mountL.rotation.z = cantRad;

  const tailL = new THREE.Mesh(finGeomL, tailMat);
  tailL.name = `${prefix}_Tail_L`;
  tailL.castShadow = true;
  tailL.receiveShadow = true;
  mountL.add(tailL);

  const rudderPivotL = new THREE.Group();
  rudderPivotL.name = `${prefix}_RudderHinge_L`;
  rudderPivotL.position.set(0, rudderHingeY, rudderHingeZ);
  rudderPivotL.rotation.x = rudderSweepXRad;
  const rudderL = new THREE.Mesh(rudderGeomL, rudderMat);
  rudderL.name = `${prefix}_Rudder_L`;
  rudderL.castShadow = true;
  rudderPivotL.add(rudderL);
  mountL.add(rudderPivotL);

  if (tipStripe && accentMat) {
    const stripeGeomR = createAirfoilGeometry(tipStripe, { rotateZ: Math.PI / 2 });
    const stripeGeomL = mirrorGeometryX(stripeGeomR);
    const sR = new THREE.Mesh(stripeGeomR, accentMat);
    sR.name = `${prefix}_Tail_Stripe_R`;
    mountR.add(sR);
    const sL = new THREE.Mesh(stripeGeomL, accentMat);
    sL.name = `${prefix}_Tail_Stripe_L`;
    mountL.add(sL);
  }

  return { mountL, mountR, rudderL, rudderR };
}

/**
 * Builds mirrored static wing/strake/LERX panels from right-side airfoil stations.
 */
function createMirroredWingPair(stationsRight, nameBase, material, rotateZ = 0) {
  const geomR = createAirfoilGeometry(stationsRight, { rotateZ });
  const geomL = mirrorGeometryX(geomR);

  const meshR = new THREE.Mesh(geomR, material);
  meshR.name = `${nameBase}_R`;
  meshR.castShadow = true;
  meshR.receiveShadow = true;

  const meshL = new THREE.Mesh(geomL, material);
  meshL.name = `${nameBase}_L`;
  meshL.castShadow = true;
  meshL.receiveShadow = true;

  return [meshL, meshR];
}

const JET_GEOMETRY_KIT = {
  lerp,
  finalizeGeometry,
  mirrorGeometryX,
  mergeCleanParts,
  createLoftedFuselage,
  createAirfoilGeometry,
  createStealthIntakePair,
  createCanopyAssembly,
  createNozzlePair,
  createPylonMissilePair,
  createMirroredHorizontalControlPair,
  createCantedTailPair,
  createMirroredWingPair,
};

const BUILDER_BY_ID = {
  'f22-raptor': buildF22Raptor,
  'su57-strike': buildSu57Strike,
  'x02-valkyrie': buildX02Valkyrie,
};

function buildStructureForJet(jetId) {
  const meta = getJetMeta(jetId);
  const builder = BUILDER_BY_ID[meta.id] ?? buildF22Raptor;
  const built = builder(JET_GEOMETRY_KIT, meta);
  built.exportGroup.position.set(0, 0, 0);
  built.exportGroup.rotation.set(0, 0, 0);
  built.exportGroup.scale.set(1, 1, 1);
  built.exportGroup.updateMatrixWorld(true);
  return { meta, ...built };
}

/**
 * Resolves a team/player visual livery profile from `createJetModel` options.
 * Returns `null` when default factory colors should be preserved.
 */
function resolveJetLiveryProfile(options = {}) {
  const isPlayer = Boolean(options?.isPlayer);
  const team = options?.team === 'blue' || options?.team === 'red' ? options.team : null;

  if (isPlayer) {
    return {
      kind: 'player',
      hull: 0x224b8f,
      radome: 0x3b71cc,
      trim: 0x1d4ed8,
      wingTrim: 0x38bdf8,
      stripe: 0xfbbf24,
      stripeEmissive: 0xd97706,
      stripeEmissiveIntensity: 0.78,
      formation: 0x38bdf8,
      formationEmissive: 0x0ea5e9,
      formationEmissiveIntensity: 1.25,
      canopy: 0xd97706,
      canopyOpacity: 0.5,
      hud: 0x38bdf8,
      core: 0x67e8f9,
      coreEmissive: 0x22d3ee,
      coreEmissiveIntensity: 1.35,
      abOuter: 0x22d3ee,
      abOuterOpacity: 0.82,
      abCore: 0xfef08a,
      abCoreOpacity: 0.96,
      navPort: 0x38bdf8,
      navStarboard: 0xfbbf24,
      navTail: 0x38bdf8,
      navHaloColor: 0xfbbf24,
      navSecondaryHaloColor: 0x38bdf8,
      navHaloRadius: 0.44,
      navHaloOpacity: 0.56,
      hullMetalness: 0.52,
      hullRoughness: 0.34,
      trimEmissive: 0x1e40af,
      trimEmissiveIntensity: 0.14,
      hullEmissive: 0x0b2247,
      hullEmissiveIntensity: 0.08,
    };
  }

  if (team === 'blue') {
    const customAccent = options?.accentColor ?? options?.teamColor;
    const stripeHex = customAccent != null ? new THREE.Color(customAccent).getHex() : 0x38bdf8;
    return {
      kind: 'blue',
      hull: 0x2a5496,
      radome: 0x4579c7,
      trim: 0x2563eb,
      wingTrim: 0x2563eb,
      stripe: stripeHex,
      stripeEmissive: 0x0284c7,
      stripeEmissiveIntensity: 1.0,
      formation: stripeHex,
      formationEmissive: 0x0ea5e9,
      formationEmissiveIntensity: 1.15,
      canopy: 0x1d4ed8,
      canopyOpacity: 0.5,
      hud: 0x38bdf8,
      core: 0x38bdf8,
      coreEmissive: 0x0284c7,
      coreEmissiveIntensity: 1.2,
      abOuter: 0x38bdf8,
      abOuterOpacity: 0.78,
      abCore: 0xe0f2fe,
      abCoreOpacity: 0.95,
      navPort: 0x38bdf8,
      navStarboard: 0x38bdf8,
      navTail: 0x7dd3fc,
      navHaloColor: 0x38bdf8,
      navSecondaryHaloColor: null,
      navHaloRadius: 0.46,
      navHaloOpacity: 0.58,
      hullMetalness: 0.46,
      hullRoughness: 0.38,
      trimEmissive: 0x1d4ed8,
      trimEmissiveIntensity: 0.16,
      hullEmissive: 0x0c2448,
      hullEmissiveIntensity: 0.08,
    };
  }

  if (team === 'red') {
    const customAccent = options?.accentColor;
    const stripeHex = customAccent != null ? new THREE.Color(customAccent).getHex() : 0xfb7185;
    return {
      kind: 'red',
      hull: 0x7f1d1d,
      radome: 0x991b1b,
      trim: 0xdc2626,
      wingTrim: 0xdc2626,
      stripe: stripeHex,
      stripeEmissive: 0xe11d48,
      stripeEmissiveIntensity: 1.05,
      formation: 0xfb7185,
      formationEmissive: 0xef4444,
      formationEmissiveIntensity: 1.2,
      canopy: 0xb91c1c,
      canopyOpacity: 0.5,
      hud: 0xfb7185,
      core: 0xff5722,
      coreEmissive: 0xea580c,
      coreEmissiveIntensity: 1.25,
      abOuter: 0xff3b1f,
      abOuterOpacity: 0.82,
      abCore: 0xfed7aa,
      abCoreOpacity: 0.96,
      navPort: 0xff2233,
      navStarboard: 0xff2233,
      navTail: 0xfb7185,
      navHaloColor: 0xff2233,
      navSecondaryHaloColor: null,
      navHaloRadius: 0.5,
      navHaloOpacity: 0.62,
      hullMetalness: 0.44,
      hullRoughness: 0.38,
      trimEmissive: 0x991b1b,
      trimEmissiveIntensity: 0.18,
      hullEmissive: 0x3b080d,
      hullEmissiveIntensity: 0.08,
    };
  }

  return null;
}

/**
 * Attaches layered afterburner cones directly to `root` (outside `exportGroup`)
 * with nozzle base at z=0 extending toward +Z so scaling `.scale.z` stretches aft.
 */
function attachAfterburners(root, nozzleAnchors, meta, profile = null) {
  const afterburners = [];
  const outerColor =
    profile?.abOuter ??
    (meta.id === 'x02-valkyrie' ? 0x10b981 : meta.id === 'su57-strike' ? 0xf97316 : 0x38bdf8);
  const coreColor =
    profile?.abCore ?? (meta.id === 'x02-valkyrie' ? 0xa7f3d0 : 0xfef08a);
  const outerOpacity = profile?.abOuterOpacity ?? 0.65;
  const coreOpacity = profile?.abCoreOpacity ?? 0.9;

  for (let i = 0; i < nozzleAnchors.length; i++) {
    const anchor = nozzleAnchors[i];
    const outerLen = anchor.length ?? 2.8;
    const outerGeom = new THREE.ConeGeometry(anchor.radius ?? 0.42, outerLen, 16, 1, true);
    outerGeom.rotateX(Math.PI / 2);
    outerGeom.translate(0, 0, outerLen * 0.5);

    const outerMat = new THREE.MeshBasicMaterial({
      color: outerColor,
      transparent: true,
      opacity: outerOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const outerMesh = new THREE.Mesh(outerGeom, outerMat);
    outerMesh.name = `${meta.id}_afterburner_outer_${i}`;
    outerMesh.position.set(anchor.x, anchor.y, anchor.z);
    outerMesh.userData.excludeFromObj = true;
    root.add(outerMesh);
    afterburners.push(outerMesh);

    const innerLen = outerLen * 0.58;
    const innerGeom = new THREE.ConeGeometry((anchor.radius ?? 0.42) * 0.55, innerLen, 12, 1, true);
    innerGeom.rotateX(Math.PI / 2);
    innerGeom.translate(0, 0, innerLen * 0.5);

    const innerMat = new THREE.MeshBasicMaterial({
      color: coreColor,
      transparent: true,
      opacity: coreOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const innerMesh = new THREE.Mesh(innerGeom, innerMat);
    innerMesh.name = `${meta.id}_afterburner_core_${i}`;
    innerMesh.position.set(anchor.x, anchor.y, anchor.z);
    innerMesh.userData.excludeFromObj = true;
    root.add(innerMesh);
    afterburners.push(innerMesh);

    if (profile?.kind === 'player') {
      const ringGeom = new THREE.TorusGeometry((anchor.radius ?? 0.4) * 0.92, 0.045, 8, 18);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const glowRing = new THREE.Mesh(ringGeom, ringMat);
      glowRing.name = `${meta.id}_engine_glow_ring_${i}`;
      glowRing.position.set(anchor.x, anchor.y, anchor.z - 0.14);
      glowRing.userData.excludeFromObj = true;
      root.add(glowRing);
    }
  }

  return afterburners;
}

/**
 * Attaches port/starboard/tail navigation beacons directly to `root` (outside `exportGroup`).
 */
function attachNavLights(root, navAnchors, meta, profile = null) {
  const navLights = [];
  const bulbGeom = new THREE.SphereGeometry(profile ? 0.11 : 0.08, 10, 8);
  const haloRadius = profile?.navHaloRadius ?? 0.24;
  const haloGeom = new THREE.SphereGeometry(haloRadius, 10, 8);
  const secondaryHaloGeom = profile?.navSecondaryHaloColor
    ? new THREE.SphereGeometry(haloRadius * 0.64, 10, 8)
    : null;
  const aceWingtipBarGeom =
    profile?.kind === 'player' ? new THREE.BoxGeometry(0.18, 0.045, 0.95) : null;

  for (let i = 0; i < navAnchors.length; i++) {
    const spec = navAnchors[i];
    const label = spec.label ?? i;
    const isWingtip = label === 'port' || label === 'starboard';

    let bulbColor = spec.color;
    let haloColor = spec.color;
    if (profile) {
      if (label === 'port') {
        bulbColor = profile.navPort;
        haloColor = profile.navHaloColor;
      } else if (label === 'starboard') {
        bulbColor = profile.navStarboard;
        haloColor = profile.navHaloColor;
      } else {
        bulbColor = profile.navTail;
        haloColor = profile.navTail;
      }
    }

    const lightGroup = new THREE.Group();
    lightGroup.name = `${meta.id}_nav_light_${label}`;
    lightGroup.position.copy(spec.position);
    lightGroup.userData.excludeFromObj = true;

    const bulb = new THREE.Mesh(
      bulbGeom,
      new THREE.MeshBasicMaterial({ color: bulbColor })
    );
    bulb.userData.excludeFromObj = true;

    const halo = new THREE.Mesh(
      haloGeom,
      new THREE.MeshBasicMaterial({
        color: haloColor,
        transparent: true,
        opacity: isWingtip ? (profile?.navHaloOpacity ?? 0.35) : 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.userData.excludeFromObj = true;
    lightGroup.add(bulb, halo);

    if (isWingtip && secondaryHaloGeom && profile?.navSecondaryHaloColor) {
      const innerHalo = new THREE.Mesh(
        secondaryHaloGeom,
        new THREE.MeshBasicMaterial({
          color: profile.navSecondaryHaloColor,
          transparent: true,
          opacity: 0.55,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      innerHalo.userData.excludeFromObj = true;
      lightGroup.add(innerHalo);
    }

    if (isWingtip && aceWingtipBarGeom) {
      const aceBar = new THREE.Mesh(
        aceWingtipBarGeom,
        new THREE.MeshBasicMaterial({
          color: label === 'port' ? 0x38bdf8 : 0xfbbf24,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      aceBar.name = `${meta.id}_ace_wingtip_${label}`;
      aceBar.userData.excludeFromObj = true;
      lightGroup.add(aceBar);
    }

    root.add(lightGroup);
    navLights.push(lightGroup);
  }

  return navLights;
}

const TEAM_ACCENT_MAT_RE = /Accent|Core|Ember|Livery|Crimson|Stripe|Band|HUD/i;

function classifyJetMeshRole(meshName) {
  if (/Nozzle_Core/i.test(meshName)) return 'nozzleCore';
  if (/Canopy_Glass|IRST_Dome/i.test(meshName)) return 'canopy';
  if (/Cockpit_HUD/i.test(meshName)) return 'hud';
  if (/Formation_Strip/i.test(meshName)) return 'formation';
  if (/Tail_Stripe|Wing_Stripe|LERX_Stripe|Spine_Stripe|Missile_Band|Pilot_Helmet/i.test(meshName)) {
    return 'stripe';
  }
  if (/Wing_RAM|Wing_Trim/i.test(meshName)) return 'wingTrim';
  if (/Dorsal_Spine|Aileron|Rudder|Canard|Ventral_Fin|Ventral_Strake|Canopy_Frame|Pylon/i.test(meshName)) {
    return 'trim';
  }
  if (/Radome|Elevator/i.test(meshName)) return 'radome';
  if (/Fuselage|Wing_L|Wing_R|LERX_L|LERX_R|Tail_L|Tail_R|Intake_L|Intake_R|Tail_Stinger/i.test(meshName)) {
    return 'hull';
  }
  return null;
}

/**
 * Applies dramatic Blue vs Red vs Player Hero tactical liveries to `exportGroup`
 * by cloning materials per mesh role (keeping `material.name` intact and
 * leaving `createJetExportGroup` untouched).
 */
function applyTeamLiveryProfile(exportGroup, profile) {
  if (!exportGroup || !profile) return;
  const clonedByMatAndRole = new Map();

  const styleForRole = (mat, role) => {
    switch (role) {
      case 'hull':
        mat.color?.setHex(profile.hull);
        if (mat.emissive) {
          mat.emissive.setHex(profile.hullEmissive);
          mat.emissiveIntensity = profile.hullEmissiveIntensity;
        }
        if (typeof mat.metalness === 'number') mat.metalness = profile.hullMetalness;
        if (typeof mat.roughness === 'number') mat.roughness = profile.hullRoughness;
        break;
      case 'radome':
        mat.color?.setHex(profile.radome);
        if (mat.emissive) {
          mat.emissive.setHex(profile.hullEmissive);
          mat.emissiveIntensity = profile.hullEmissiveIntensity;
        }
        if (typeof mat.metalness === 'number') mat.metalness = Math.max(0.28, profile.hullMetalness - 0.08);
        if (typeof mat.roughness === 'number') mat.roughness = Math.min(0.45, profile.hullRoughness + 0.04);
        break;
      case 'trim':
        mat.color?.setHex(profile.trim);
        if (mat.emissive) {
          mat.emissive.setHex(profile.trimEmissive);
          mat.emissiveIntensity = profile.trimEmissiveIntensity;
        }
        if (typeof mat.metalness === 'number') mat.metalness = profile.hullMetalness;
        if (typeof mat.roughness === 'number') mat.roughness = Math.max(0.28, profile.hullRoughness - 0.04);
        break;
      case 'wingTrim':
        mat.color?.setHex(profile.wingTrim);
        if (mat.emissive) {
          mat.emissive.setHex(profile.kind === 'player' ? 0x0284c7 : profile.trimEmissive);
          mat.emissiveIntensity = profile.kind === 'player' ? 0.42 : profile.trimEmissiveIntensity;
        }
        break;
      case 'stripe':
        mat.color?.setHex(profile.stripe);
        if (mat.emissive) {
          mat.emissive.setHex(profile.stripeEmissive);
          mat.emissiveIntensity = profile.stripeEmissiveIntensity;
        }
        if (typeof mat.roughness === 'number') mat.roughness = 0.25;
        break;
      case 'formation':
        mat.color?.setHex(profile.formation);
        if (mat.emissive) {
          mat.emissive.setHex(profile.formationEmissive);
          mat.emissiveIntensity = profile.formationEmissiveIntensity;
        }
        break;
      case 'nozzleCore':
        mat.color?.setHex(profile.core);
        if (mat.emissive) {
          mat.emissive.setHex(profile.coreEmissive);
          mat.emissiveIntensity = profile.coreEmissiveIntensity;
        }
        break;
      case 'canopy':
        mat.color?.setHex(profile.canopy);
        if ('opacity' in mat) mat.opacity = profile.canopyOpacity;
        break;
      case 'hud':
        mat.color?.setHex(profile.hud);
        break;
      default:
        break;
    }
    mat.needsUpdate = true;
  };

  exportGroup.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    const role = classifyJetMeshRole(String(child.name || ''));
    if (!role) return;

    const srcMats = Array.isArray(child.material) ? child.material : [child.material];
    const nextMats = srcMats.map((srcMat) => {
      if (!srcMat) return srcMat;
      const cacheKey = `${srcMat.uuid}:${role}`;
      let cloned = clonedByMatAndRole.get(cacheKey);
      if (!cloned) {
        cloned = srcMat.clone();
        cloned.name = srcMat.name;
        styleForRole(cloned, role);
        clonedByMatAndRole.set(cacheKey, cloned);
      }
      return cloned;
    });

    child.material = Array.isArray(child.material) ? nextMats : nextMats[0];
  });
}

/**
 * Applies optional team accent tinting to a jet model without altering material `.name`
 * or affecting standalone `createJetExportGroup(jetId)` OBJ output.
 */
function applyTeamAccentTint(exportGroup, afterburners, options = {}) {
  const rawColor =
    options?.teamColor ??
    options?.accentColor ??
    (options?.team === 'red' ? 0xff3b1f : options?.team === 'blue' ? 0x38bdf8 : null);
  if (rawColor == null || !exportGroup) return;

  const accentCol = new THREE.Color(rawColor);
  const visitedMats = new Set();

  exportGroup.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (let i = 0; i < mats.length; i += 1) {
      const mat = mats[i];
      if (!mat || visitedMats.has(mat)) continue;
      visitedMats.add(mat);
      if (TEAM_ACCENT_MAT_RE.test(String(mat.name || ''))) {
        if (mat.color) mat.color.copy(accentCol);
        if (mat.emissive) {
          mat.emissive.copy(accentCol);
          mat.emissiveIntensity = Math.max(mat.emissiveIntensity ?? 0, 0.75);
        }
      }
    }
  });

  if (Array.isArray(afterburners)) {
    for (let i = 0; i < afterburners.length; i += 1) {
      const ab = afterburners[i];
      if (!ab?.material || ab.name?.includes('core')) continue;
      ab.material.color?.copy(accentCol);
    }
  }
}

/**
 * Applies a Nano Banana texture pack to a jet model or exportGroup while keeping
 * material `.name` intact and remaining a 100% Node-safe no-op without a DOM.
 * @param {object|THREE.Object3D} jetTarget
 * @param {object} pack
 * @returns {boolean}
 */
export function applyTexturePack(jetTarget, pack) {
  if (typeof document === 'undefined' || !jetTarget || !pack || pack.isNode || pack.disposed) {
    return false;
  }
  return applyJetTextures(jetTarget, pack);
}

/**
 * Creates a clean, origin-centered THREE.Group containing ONLY structural meshes
 * of the specified fighter jet for standalone Wavefront OBJ export.
 * @param {string} jetId
 * @returns {THREE.Group}
 */
export function createJetExportGroup(jetId) {
  const { exportGroup } = buildStructureForJet(jetId);
  return exportGroup;
}

/**
 * Builds the complete playable fighter jet model, including flight control pivots,
 * non-exported afterburner & nav-light effects on `root`, and clean `exportGroup`.
 * @param {string} jetId
 * @param {{
 *   team?: 'blue' | 'red' | string,
 *   isPlayer?: boolean,
 *   excludeFromObj?: boolean,
 *   teamColor?: number | string | THREE.Color,
 *   accentColor?: number | string | THREE.Color,
 *   texturePack?: object
 * }} [options]
 */
export function createJetModel(jetId, options = {}) {
  const { meta, exportGroup, controlSurfaces, nozzleAnchors, navAnchors, wingtipOffsets } =
    buildStructureForJet(jetId);

  const liveryProfile = resolveJetLiveryProfile(options);

  const root = new THREE.Group();
  root.name = `JetRoot_${meta.id}`;
  root.add(exportGroup);

  const afterburners = attachAfterburners(root, nozzleAnchors, meta, liveryProfile);
  const navLights = attachNavLights(root, navAnchors, meta, liveryProfile);

  if (liveryProfile) {
    applyTeamLiveryProfile(exportGroup, liveryProfile);
  } else if (options && (options.teamColor != null || options.accentColor != null)) {
    applyTeamAccentTint(exportGroup, afterburners, options);
  }

  if (options?.texturePack) {
    applyTexturePack(exportGroup, options.texturePack);
  }

  if (options?.excludeFromObj === true) {
    root.traverse((obj) => {
      obj.userData.excludeFromObj = true;
    });
  }

  const bounds = new THREE.Box3().setFromObject(exportGroup);
  const sphere = new THREE.Sphere();
  bounds.getBoundingSphere(sphere);
  const boundingRadius = Number.isFinite(sphere.radius) ? sphere.radius : 11;

  root.updateMatrixWorld(true);

  return {
    id: meta.id,
    meta,
    team: liveryProfile?.kind === 'player' ? 'blue' : liveryProfile?.kind ?? options?.team ?? null,
    isPlayer: Boolean(options?.isPlayer),
    root,
    exportGroup,
    controlSurfaces,
    afterburners,
    navLights,
    wingtipOffsets,
    boundingRadius,
    applyTexturePack: (pack) => applyTexturePack(exportGroup, pack),
  };
}
