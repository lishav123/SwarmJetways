import * as THREE from 'three';

/**
 * Builds the Su-57 Felon twin-engine supercruise strike fighter.
 * Coordinate convention: Nose -Z, Tail +Z, Starboard +X, Port -X, Up +Y.
 */
export function buildSu57Strike(kit) {
  const exportGroup = new THREE.Group();
  exportGroup.name = 'Su57_Felon';

  const mats = {
    upper: new THREE.MeshStandardMaterial({
      name: 'Su57_Tactical_Slate',
      color: 0x2a3342,
      metalness: 0.42,
      roughness: 0.44,
    }),
    belly: new THREE.MeshStandardMaterial({
      name: 'Su57_Arctic_Gray',
      color: 0x8b9aaf,
      metalness: 0.3,
      roughness: 0.48,
    }),
    crimson: new THREE.MeshStandardMaterial({
      name: 'Su57_Crimson_Strike',
      color: 0xe11d48,
      metalness: 0.35,
      roughness: 0.36,
    }),
    titanium: new THREE.MeshStandardMaterial({
      name: 'Su57_Titanium_Nacelle',
      color: 0x646b75,
      metalness: 0.85,
      roughness: 0.28,
    }),
    dark: new THREE.MeshStandardMaterial({
      name: 'Su57_Cockpit_Dark',
      color: 0x0b111c,
      metalness: 0.25,
      roughness: 0.78,
    }),
    duct: new THREE.MeshStandardMaterial({
      name: 'Su57_Intake_Duct',
      color: 0x05070b,
      metalness: 0.1,
      roughness: 0.92,
    }),
    canopy: new THREE.MeshPhysicalMaterial({
      name: 'Su57_Canopy_Smoke',
      color: 0x3b5978,
      metalness: 0.35,
      roughness: 0.08,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    }),
    hud: new THREE.MeshBasicMaterial({
      name: 'Su57_HUD_Glass',
      color: 0xfb7185,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    }),
    accent: new THREE.MeshStandardMaterial({
      name: 'Su57_Accent_Coral',
      color: 0xfb7185,
      emissive: 0xe11d48,
      emissiveIntensity: 0.35,
      metalness: 0.35,
      roughness: 0.32,
    }),
    core: new THREE.MeshStandardMaterial({
      name: 'Su57_Turbine_Ember',
      color: 0xfb923c,
      emissive: 0xea580c,
      emissiveIntensity: 1.0,
      metalness: 0.35,
      roughness: 0.24,
    }),
    missile: new THREE.MeshStandardMaterial({
      name: 'Su57_Ordnance_Gray',
      color: 0xcbd5e1,
      metalness: 0.25,
      roughness: 0.42,
    }),
  };

  // 1. Wide blended lifting-body fuselage with pronounced twin-engine tunnels
  const fuselageStations = [
    { z: -10.0, halfW: 0.04, chineY: -0.04, topY: 0.02, botY: -0.08, topPower: 0.78, topFacet: 0.3 },
    { z: -8.7, halfW: 0.36, chineY: -0.02, topY: 0.22, botY: -0.2, topPower: 0.72, topFacet: 0.28 },
    { z: -6.9, halfW: 0.76, chineY: 0.04, topY: 0.5, botY: -0.34, topPower: 0.68, topFacet: 0.22 },
    { z: -5.2, halfW: 1.05, chineY: 0.08, topY: 0.64, botY: -0.44, topPower: 0.68, topFacet: 0.2 },
    { z: -2.8, halfW: 1.56, chineY: 0.08, topY: 0.72, botY: -0.48, topPower: 0.7, topFacet: 0.18, twinPeak: 0.12, twinValley: 0.08 },
    { z: 0.2, halfW: 1.88, chineY: 0.06, topY: 0.7, botY: -0.46, topPower: 0.74, topFacet: 0.18, twinPeak: 0.3, twinValley: 0.26, botTwinPeak: 0.16 },
    { z: 3.6, halfW: 1.84, chineY: 0.05, topY: 0.58, botY: -0.4, topPower: 0.78, topFacet: 0.2, twinPeak: 0.38, twinValley: 0.34, botTwinPeak: 0.24 },
    { z: 6.8, halfW: 1.72, chineY: 0.04, topY: 0.46, botY: -0.32, topPower: 0.82, topFacet: 0.24, twinPeak: 0.34, twinValley: 0.3, botTwinPeak: 0.2 },
    { z: 8.5, halfW: 1.48, chineY: 0.04, topY: 0.34, botY: -0.22, topPower: 0.86, topFacet: 0.3, twinPeak: 0.2, twinValley: 0.2 },
  ];
  const fuselageGeom = kit.createLoftedFuselage(fuselageStations, { cols: 18, noseCapLen: 0.2, tailCapLen: 0.06 });
  const fuselage = new THREE.Mesh(fuselageGeom, mats.upper);
  fuselage.name = 'Su57_Fuselage';
  fuselage.castShadow = true;
  fuselage.receiveShadow = true;
  exportGroup.add(fuselage);

  // Arctic gray nose radome
  const radomeGeom = kit.createLoftedFuselage(
    fuselageStations.slice(0, 3).map((s) => ({ ...s, halfW: s.halfW * 1.015, topY: s.topY * 1.015, botY: s.botY * 1.015 })),
    { cols: 14, noseCapLen: 0.21, tailCapLen: 0.02 }
  );
  const radome = new THREE.Mesh(radomeGeom, mats.belly);
  radome.name = 'Su57_Radome';
  radome.castShadow = true;
  exportGroup.add(radome);

  // Dorsal spine & central tail stinger boom between the twin engines
  const spineGeom = new THREE.BoxGeometry(0.46, 0.2, 5.4);
  kit.finalizeGeometry(spineGeom);
  const spine = new THREE.Mesh(spineGeom, mats.belly);
  spine.name = 'Su57_Dorsal_Spine';
  spine.position.set(0, 0.62, 1.3);
  spine.castShadow = true;
  exportGroup.add(spine);

  const stingerGeom = new THREE.ConeGeometry(0.28, 2.3, 10);
  stingerGeom.rotateX(Math.PI / 2);
  kit.finalizeGeometry(stingerGeom);
  const stinger = new THREE.Mesh(stingerGeom, mats.upper);
  stinger.name = 'Su57_Tail_Stinger';
  stinger.position.set(0, 0.08, 8.75);
  stinger.castShadow = true;
  exportGroup.add(stinger);

  // Twin cylindrical engine nacelles along +/- 1.08 X
  const nacelleGeomR = new THREE.CylinderGeometry(0.54, 0.56, 6.2, 14);
  nacelleGeomR.rotateX(Math.PI / 2);
  kit.finalizeGeometry(nacelleGeomR);
  const nacelleGeomL = kit.mirrorGeometryX(nacelleGeomR);

  const nacelleR = new THREE.Mesh(nacelleGeomR, mats.titanium);
  nacelleR.name = 'Su57_Nacelle_R';
  nacelleR.position.set(1.06, -0.02, 5.55);
  nacelleR.castShadow = true;

  const nacelleL = new THREE.Mesh(nacelleGeomL, mats.titanium);
  nacelleL.name = 'Su57_Nacelle_L';
  nacelleL.position.set(-1.06, -0.02, 5.55);
  nacelleL.castShadow = true;
  exportGroup.add(nacelleL, nacelleR);

  // 2. Cockpit, canopy & iconic IRST optical dome ahead of windshield
  exportGroup.add(
    kit.createCanopyAssembly(
      { zFront: -6.05, zPeak: -4.25, zRear: -1.7, deckY: 0.58, peakHeight: 0.74, halfWidth: 0.54 },
      'Su57',
      mats
    )
  );

  const irstGeom = new THREE.SphereGeometry(0.11, 10, 8);
  kit.finalizeGeometry(irstGeom);
  const irst = new THREE.Mesh(irstGeom, mats.canopy);
  irst.name = 'Su57_IRST_Dome';
  irst.position.set(0.14, 0.62, -6.22);
  exportGroup.add(irst);

  // 3. Prominent Leading-Edge Root Extensions (LERX) with crimson edge trim
  const lerxStationsR = [
    { x: 0.95, y: 0.08, zLead: -5.1, zTrail: -0.7, thickness: 0.2, camber: 0.01 },
    { x: 1.55, y: 0.09, zLead: -4.2, zTrail: -0.7, thickness: 0.16, camber: 0.01 },
    { x: 2.38, y: 0.08, zLead: -2.0, zTrail: -0.65, thickness: 0.11, camber: 0.01 },
  ];
  exportGroup.add(...kit.createMirroredWingPair(lerxStationsR, 'Su57_LERX', mats.upper));

  const lerxStripeR = [
    { x: 1.0, y: 0.1, zLead: -5.08, zTrail: -4.82, thickness: 0.08, camber: 0 },
    { x: 2.35, y: 0.09, zLead: -2.02, zTrail: -1.78, thickness: 0.06, camber: 0 },
  ];
  exportGroup.add(...kit.createMirroredWingPair(lerxStripeR, 'Su57_LERX_Stripe', mats.crimson));

  // 4. Swept trapezoidal main wings + Arctic-gray leading-edge contrast
  const wingStationsR = [
    { x: 1.65, y: 0.06, zLead: -1.35, zTrail: 4.55, thickness: 0.26, camber: 0.018, ridgeRatio: 0.36 },
    { x: 2.5, y: 0.06, zLead: -0.65, zTrail: 4.65, thickness: 0.22, camber: 0.016, ridgeRatio: 0.38 },
    { x: 5.75, y: 0.03, zLead: 2.35, zTrail: 4.82, thickness: 0.12, camber: 0.012, ridgeRatio: 0.42 },
    { x: 7.1, y: 0.02, zLead: 3.72, zTrail: 4.98, thickness: 0.075, camber: 0.008, ridgeRatio: 0.44 },
  ];
  exportGroup.add(...kit.createMirroredWingPair(wingStationsR, 'Su57_Wing', mats.upper));

  const wingEdgeR = [
    { x: 2.38, y: 0.065, zLead: -0.78, zTrail: -0.35, thickness: 0.14, camber: 0 },
    { x: 7.08, y: 0.025, zLead: 3.7, zTrail: 3.96, thickness: 0.065, camber: 0 },
  ];
  exportGroup.add(...kit.createMirroredWingPair(wingEdgeR, 'Su57_Wing_Trim', mats.belly));

  // 5. Trailing-edge flaperons / ailerons
  const ailerons = kit.createMirroredHorizontalControlPair(
    {
      hingeX: 2.55,
      hingeY: 0.05,
      hingeZ: 4.65,
      sweepRad: -0.055,
      stationsRight: [
        { x: 0.05, y: 0, zLead: -0.02, zTrail: 0.56, thickness: 0.11, camber: 0 },
        { x: 3.2, y: -0.02, zLead: -0.02, zTrail: 0.44, thickness: 0.08, camber: 0 },
      ],
    },
    'Su57_Aileron',
    mats.crimson
  );
  exportGroup.add(ailerons.mountL, ailerons.mountR);

  // 6. Widely-mounted all-moving horizontal stabilators (elevators)
  const elevators = kit.createMirroredHorizontalControlPair(
    {
      hingeX: 1.56,
      hingeY: -0.02,
      hingeZ: 6.75,
      sweepRad: 0,
      stationsRight: [
        { x: 0, y: 0, zLead: -0.95, zTrail: 1.15, thickness: 0.14, camber: 0 },
        { x: 2.4, y: -0.03, zLead: 0.55, zTrail: 1.95, thickness: 0.085, camber: 0 },
        { x: 3.05, y: -0.04, zLead: 1.12, zTrail: 1.88, thickness: 0.06, camber: 0 },
      ],
    },
    'Su57_Elevator',
    mats.upper
  );
  exportGroup.add(elevators.mountL, elevators.mountR);

  // 7. Twin outward-canted all-moving vertical tail fins + crimson tips
  const tails = kit.createCantedTailPair(
    {
      x: 1.32,
      y: 0.44,
      cantDeg: 25,
      finStations: [
        { x: 0, y: 0, zLead: 4.35, zTrail: 7.45, thickness: 0.17, camber: 0 },
        { x: 2.05, y: 0, zLead: 6.2, zTrail: 8.18, thickness: 0.11, camber: 0 },
        { x: 2.72, y: 0, zLead: 6.95, zTrail: 8.35, thickness: 0.07, camber: 0 },
      ],
      rudderHingeY: 1.18,
      rudderHingeZ: 7.8,
      rudderSweepXRad: 0.31,
      rudderStations: [
        { x: -0.95, y: 0, zLead: -0.02, zTrail: 0.54, thickness: 0.095, camber: 0 },
        { x: 1.05, y: 0, zLead: -0.02, zTrail: 0.42, thickness: 0.065, camber: 0 },
      ],
      tipStripe: [
        { x: 2.28, y: 0, zLead: 6.45, zTrail: 8.22, thickness: 0.095, camber: 0 },
        { x: 2.74, y: 0, zLead: 6.97, zTrail: 8.37, thickness: 0.068, camber: 0 },
      ],
    },
    'Su57',
    mats.upper,
    mats.belly,
    mats.crimson
  );
  exportGroup.add(tails.mountL, tails.mountR);

  // 8. Under-engine ventral stabilizer strakes
  exportGroup.add(
    ...kit.createMirroredWingPair(
      [
        { x: 1.42, y: -0.35, zLead: 5.4, zTrail: 7.9, thickness: 0.1, camber: 0 },
        { x: 1.68, y: -0.85, zLead: 6.2, zTrail: 8.1, thickness: 0.06, camber: 0 },
      ],
      'Su57_Ventral_Strake',
      mats.upper
    )
  );

  // 9. Under-LERX twin air intakes
  exportGroup.add(
    ...kit.createStealthIntakePair(
      {
        x: 1.02,
        y: -0.38,
        zFront: -3.55,
        zRear: 2.4,
        widthFront: 0.78,
        heightFront: 0.56,
        widthRear: 0.7,
        heightRear: 0.52,
        cantRad: 0.08,
        wallThick: 0.08,
        lipSweep: 0.24,
      },
      'Su57',
      mats.belly,
      mats.upper,
      mats.duct
    )
  );

  // 10. Widely-spaced round segmented AL-41F1 thrust-vectoring nozzles
  exportGroup.add(
    ...kit.createNozzlePair(
      {
        type: 'round',
        x: 1.06,
        y: -0.02,
        z: 8.45,
        length: 1.32,
        radius: 0.53,
      },
      'Su57',
      mats.titanium,
      mats.dark,
      mats.core
    )
  );

  // 11. Underwing strike missiles + wingtip rail missiles
  exportGroup.add(
    ...kit.createPylonMissilePair(
      {
        x: 3.1,
        y: -0.04,
        z: 1.85,
        pylonHeight: 0.3,
        missileLength: 2.85,
        missileRadius: 0.09,
      },
      'Su57',
      mats.belly,
      mats.missile,
      mats.crimson
    )
  );
  exportGroup.add(
    ...kit.createPylonMissilePair(
      {
        x: 7.12,
        y: 0.14,
        z: 4.1,
        pylonHeight: 0.12,
        missileLength: 2.15,
        missileRadius: 0.062,
        includePylon: false,
      },
      'Su57_Wingtip',
      mats.upper,
      mats.missile,
      mats.crimson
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
      { x: -1.06, y: -0.02, z: 9.55, radius: 0.42, length: 3.05 },
      { x: 1.06, y: -0.02, z: 9.55, radius: 0.42, length: 3.05 },
    ],
    navAnchors: [
      { label: 'port', position: new THREE.Vector3(-7.15, 0.03, 4.25), color: 0xff2a3a },
      { label: 'starboard', position: new THREE.Vector3(7.15, 0.03, 4.25), color: 0x22ff66 },
      { label: 'tail', position: new THREE.Vector3(0, 0.25, 9.75), color: 0xf8fafc },
    ],
    wingtipOffsets: [
      new THREE.Vector3(-7.1, 0.02, 4.92),
      new THREE.Vector3(7.1, 0.02, 4.92),
    ],
  };
}
