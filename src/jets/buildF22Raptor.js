import * as THREE from 'three';

/**
 * Builds the F-22A Raptor stealth air superiority fighter geometry and control pivots.
 * Coordinate convention: Nose -Z, Tail +Z, Starboard +X, Port -X, Up +Y.
 */
export function buildF22Raptor(kit) {
  const exportGroup = new THREE.Group();
  exportGroup.name = 'F22_Raptor';

  const mats = {
    hull: new THREE.MeshStandardMaterial({
      name: 'F22_Airframe_Slate',
      color: 0x717f8e,
      metalness: 0.46,
      roughness: 0.42,
    }),
    trim: new THREE.MeshStandardMaterial({
      name: 'F22_Stealth_RAM',
      color: 0x3b4654,
      metalness: 0.38,
      roughness: 0.52,
    }),
    radome: new THREE.MeshStandardMaterial({
      name: 'F22_Radome_Light',
      color: 0x94a3b8,
      metalness: 0.3,
      roughness: 0.48,
    }),
    metal: new THREE.MeshStandardMaterial({
      name: 'F22_Titanium_Nozzle',
      color: 0x333942,
      metalness: 0.82,
      roughness: 0.3,
    }),
    dark: new THREE.MeshStandardMaterial({
      name: 'F22_Cockpit_Dark',
      color: 0x0f172a,
      metalness: 0.25,
      roughness: 0.75,
    }),
    duct: new THREE.MeshStandardMaterial({
      name: 'F22_Intake_Duct',
      color: 0x05080d,
      metalness: 0.1,
      roughness: 0.92,
    }),
    canopy: new THREE.MeshPhysicalMaterial({
      name: 'F22_Canopy_Gold',
      color: 0xc29338,
      metalness: 0.45,
      roughness: 0.08,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    }),
    hud: new THREE.MeshBasicMaterial({
      name: 'F22_HUD_Glass',
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    }),
    accent: new THREE.MeshStandardMaterial({
      name: 'F22_Accent_Blue',
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.35,
      metalness: 0.4,
      roughness: 0.3,
    }),
    core: new THREE.MeshStandardMaterial({
      name: 'F22_Turbine_Core',
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.95,
      metalness: 0.4,
      roughness: 0.25,
    }),
    missile: new THREE.MeshStandardMaterial({
      name: 'F22_Ordnance_White',
      color: 0xdbe3ec,
      metalness: 0.25,
      roughness: 0.4,
    }),
  };

  // 1. Chined stealth fuselage with twin engine bay humps aft
  const fuselageStations = [
    { z: -9.5, halfW: 0.04, chineY: -0.02, topY: 0.04, botY: -0.06, topPower: 0.85, topFacet: 0.5 },
    { z: -8.5, halfW: 0.34, chineY: 0.0, topY: 0.22, botY: -0.18, topPower: 0.82, topFacet: 0.48 },
    { z: -6.9, halfW: 0.72, chineY: 0.05, topY: 0.48, botY: -0.34, topPower: 0.78, topFacet: 0.42 },
    { z: -5.3, halfW: 0.95, chineY: 0.08, topY: 0.6, botY: -0.46, topPower: 0.74, topFacet: 0.35 },
    { z: -3.2, halfW: 1.38, chineY: 0.08, topY: 0.68, botY: -0.52, topPower: 0.72, topFacet: 0.32 },
    { z: -0.8, halfW: 1.62, chineY: 0.06, topY: 0.78, botY: -0.56, topPower: 0.74, topFacet: 0.28, twinPeak: 0.08 },
    { z: 2.4, halfW: 1.56, chineY: 0.06, topY: 0.72, botY: -0.52, topPower: 0.78, topFacet: 0.28, twinPeak: 0.22, twinValley: 0.14 },
    { z: 5.8, halfW: 1.44, chineY: 0.06, topY: 0.62, botY: -0.44, topPower: 0.82, topFacet: 0.3, twinPeak: 0.28, twinValley: 0.2 },
    { z: 8.3, halfW: 1.24, chineY: 0.06, topY: 0.46, botY: -0.32, topPower: 0.86, topFacet: 0.35, twinPeak: 0.22, twinValley: 0.16 },
    { z: 8.65, halfW: 1.12, chineY: 0.06, topY: 0.36, botY: -0.24, topPower: 0.9, topFacet: 0.4 },
  ];
  const fuselageGeom = kit.createLoftedFuselage(fuselageStations, { cols: 16, noseCapLen: 0.18, tailCapLen: 0.05 });
  const fuselage = new THREE.Mesh(fuselageGeom, mats.hull);
  fuselage.name = 'F22_Fuselage';
  fuselage.castShadow = true;
  fuselage.receiveShadow = true;
  exportGroup.add(fuselage);

  // Radome nose cone accent sleeve
  const radomeStations = fuselageStations.slice(0, 3);
  const radomeGeom = kit.createLoftedFuselage(
    radomeStations.map((s) => ({ ...s, halfW: s.halfW * 1.015, topY: s.topY * 1.015, botY: s.botY * 1.015 })),
    { cols: 14, noseCapLen: 0.19, tailCapLen: 0.02 }
  );
  const radome = new THREE.Mesh(radomeGeom, mats.radome);
  radome.name = 'F22_Radome';
  radome.castShadow = true;
  exportGroup.add(radome);

  // Dorsal spine stealth panel
  const spineGeom = new THREE.BoxGeometry(0.56, 0.14, 5.2);
  kit.finalizeGeometry(spineGeom);
  const spine = new THREE.Mesh(spineGeom, mats.trim);
  spine.name = 'F22_Dorsal_Spine';
  spine.position.set(0, 0.72, 1.4);
  spine.castShadow = true;
  exportGroup.add(spine);

  // 2. Bubble Canopy & Cockpit interior
  exportGroup.add(
    kit.createCanopyAssembly(
      { zFront: -5.8, zPeak: -3.95, zRear: -1.55, deckY: 0.56, peakHeight: 0.76, halfWidth: 0.56 },
      'F22',
      mats
    )
  );

  // 3. Caret stealth side air intakes
  exportGroup.add(
    ...kit.createStealthIntakePair(
      {
        x: 1.06,
        y: -0.06,
        zFront: -3.55,
        zRear: 1.5,
        widthFront: 0.72,
        heightFront: 0.62,
        widthRear: 0.62,
        heightRear: 0.54,
        cantRad: 0.18,
        wallThick: 0.085,
        lipSweep: 0.28,
      },
      'F22',
      mats.hull,
      mats.trim,
      mats.duct
    )
  );

  // 4. Clipped diamond delta main wings + RAM leading-edge trim
  const mainWingStationsR = [
    { x: 1.32, y: 0.06, zLead: -2.15, zTrail: 4.85, thickness: 0.27, camber: 0.018, ridgeRatio: 0.42 },
    { x: 2.25, y: 0.06, zLead: -1.3, zTrail: 4.35, thickness: 0.22, camber: 0.016, ridgeRatio: 0.44 },
    { x: 5.55, y: 0.04, zLead: 1.65, zTrail: 4.1, thickness: 0.13, camber: 0.012, ridgeRatio: 0.46 },
    { x: 6.95, y: 0.03, zLead: 2.95, zTrail: 4.02, thickness: 0.075, camber: 0.008, ridgeRatio: 0.48 },
  ];
  exportGroup.add(...kit.createMirroredWingPair(mainWingStationsR, 'F22_Wing', mats.hull));

  // Leading-edge dark stealth RAM strips
  const wingTrimStationsR = [
    { x: 1.38, y: 0.065, zLead: -2.18, zTrail: -1.78, thickness: 0.14, camber: 0 },
    { x: 6.92, y: 0.032, zLead: 2.92, zTrail: 3.16, thickness: 0.065, camber: 0 },
  ];
  exportGroup.add(...kit.createMirroredWingPair(wingTrimStationsR, 'F22_Wing_RAM', mats.trim));

  // Wingtip formation light strips
  const tipStripGeomR = new THREE.BoxGeometry(0.1, 0.03, 0.72);
  kit.finalizeGeometry(tipStripGeomR);
  const tipStripR = new THREE.Mesh(tipStripGeomR, mats.accent);
  tipStripR.name = 'F22_Formation_Strip_R';
  tipStripR.position.set(6.88, 0.045, 3.48);
  const tipStripL = new THREE.Mesh(tipStripGeomR.clone(), mats.accent);
  tipStripL.name = 'F22_Formation_Strip_L';
  tipStripL.position.set(-6.88, 0.045, 3.48);
  exportGroup.add(tipStripL, tipStripR);

  // 5. Trailing-edge Flaperons / Ailerons
  const ailerons = kit.createMirroredHorizontalControlPair(
    {
      hingeX: 2.35,
      hingeY: 0.05,
      hingeZ: 4.35,
      sweepRad: 0.075,
      stationsRight: [
        { x: 0.05, y: 0, zLead: -0.02, zTrail: 0.56, thickness: 0.11, camber: 0 },
        { x: 3.15, y: -0.02, zLead: -0.02, zTrail: 0.44, thickness: 0.08, camber: 0 },
      ],
    },
    'F22_Aileron',
    mats.trim
  );
  exportGroup.add(ailerons.mountL, ailerons.mountR);

  // 6. All-moving clipped diamond horizontal stabilators (elevators)
  const elevators = kit.createMirroredHorizontalControlPair(
    {
      hingeX: 1.26,
      hingeY: 0.08,
      hingeZ: 6.95,
      sweepRad: 0,
      stationsRight: [
        { x: 0, y: 0, zLead: -1.15, zTrail: 1.15, thickness: 0.14, camber: 0 },
        { x: 2.25, y: -0.02, zLead: 0.25, zTrail: 1.65, thickness: 0.085, camber: 0 },
        { x: 2.95, y: -0.03, zLead: 0.78, zTrail: 1.6, thickness: 0.06, camber: 0 },
      ],
    },
    'F22_Elevator',
    mats.hull
  );
  exportGroup.add(elevators.mountL, elevators.mountR);

  // 7. Outward-canted twin stealth vertical stabilizers + rudders
  const tails = kit.createCantedTailPair(
    {
      x: 1.16,
      y: 0.48,
      cantDeg: 28,
      finStations: [
        { x: 0, y: 0, zLead: 3.55, zTrail: 7.4, thickness: 0.18, camber: 0 },
        { x: 2.25, y: 0, zLead: 5.75, zTrail: 8.18, thickness: 0.12, camber: 0 },
        { x: 2.95, y: 0, zLead: 6.55, zTrail: 8.32, thickness: 0.075, camber: 0 },
      ],
      rudderHingeY: 1.25,
      rudderHingeZ: 7.82,
      rudderSweepXRad: 0.31,
      rudderStations: [
        { x: -1.05, y: 0, zLead: -0.02, zTrail: 0.56, thickness: 0.1, camber: 0 },
        { x: 1.15, y: 0, zLead: -0.02, zTrail: 0.46, thickness: 0.07, camber: 0 },
      ],
      tipStripe: [
        { x: 2.75, y: 0, zLead: 6.38, zTrail: 8.28, thickness: 0.082, camber: 0 },
        { x: 2.98, y: 0, zLead: 6.6, zTrail: 8.34, thickness: 0.072, camber: 0 },
      ],
    },
    'F22',
    mats.hull,
    mats.trim,
    mats.trim
  );
  exportGroup.add(tails.mountL, tails.mountR);

  // 8. 2D Rectangular thrust-vectoring exhaust nozzles
  exportGroup.add(
    ...kit.createNozzlePair(
      {
        type: 'vector2d',
        x: 0.72,
        y: 0.06,
        z: 8.45,
        length: 1.02,
        width: 0.92,
        height: 0.54,
      },
      'F22',
      mats.metal,
      mats.dark,
      mats.core
    )
  );

  // 9. Underwing stealth pylons & AIM-120 missiles
  exportGroup.add(
    ...kit.createPylonMissilePair(
      {
        x: 2.95,
        y: -0.04,
        z: 1.35,
        pylonHeight: 0.28,
        missileLength: 2.65,
        missileRadius: 0.082,
      },
      'F22',
      mats.trim,
      mats.missile,
      mats.accent
    )
  );

  return {
    exportGroup,
    controlSurfaces: {
      aileronL: ailerons.meshL,
      aileronR: ailerons.meshR,
      elevatorL: elevators.meshL,
      elevatorR: elevators.meshR,
      rudderL: tails.rudderL,
      rudderR: tails.rudderR,
    },
    nozzleAnchors: [
      { x: -0.72, y: 0.06, z: 9.1, radius: 0.38, length: 2.85 },
      { x: 0.72, y: 0.06, z: 9.1, radius: 0.38, length: 2.85 },
    ],
    navAnchors: [
      { label: 'port', position: new THREE.Vector3(-6.95, 0.04, 3.3), color: 0xff2a3a },
      { label: 'starboard', position: new THREE.Vector3(6.95, 0.04, 3.3), color: 0x22ff66 },
      { label: 'tail', position: new THREE.Vector3(0, 0.78, 8.2), color: 0xf8fafc },
    ],
    wingtipOffsets: [
      new THREE.Vector3(-6.95, 0.03, 3.95),
      new THREE.Vector3(6.95, 0.03, 3.95),
    ],
  };
}
