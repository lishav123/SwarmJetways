import * as THREE from 'three';

/**
 * Builds the X-02S Valkyrie forward-swept stealth prototype interceptor.
 * Coordinate convention: Nose -Z, Tail +Z, Starboard +X, Port -X, Up +Y.
 */
export function buildX02Valkyrie(kit) {
  const exportGroup = new THREE.Group();
  exportGroup.name = 'X02S_Valkyrie';

  const mats = {
    obsidian: new THREE.MeshStandardMaterial({
      name: 'X02_Carbon_Obsidian',
      color: 0x18202c,
      metalness: 0.55,
      roughness: 0.34,
    }),
    gunmetal: new THREE.MeshStandardMaterial({
      name: 'X02_Gunmetal_Slate',
      color: 0x384556,
      metalness: 0.62,
      roughness: 0.38,
    }),
    emerald: new THREE.MeshStandardMaterial({
      name: 'X02_Emerald_Livery',
      color: 0x10b981,
      emissive: 0x059669,
      emissiveIntensity: 0.28,
      metalness: 0.45,
      roughness: 0.28,
    }),
    metal: new THREE.MeshStandardMaterial({
      name: 'X02_Titanium_Nozzle',
      color: 0x2a313b,
      metalness: 0.85,
      roughness: 0.26,
    }),
    dark: new THREE.MeshStandardMaterial({
      name: 'X02_Cockpit_Dark',
      color: 0x090e17,
      metalness: 0.25,
      roughness: 0.78,
    }),
    duct: new THREE.MeshStandardMaterial({
      name: 'X02_Intake_Duct',
      color: 0x04070a,
      metalness: 0.1,
      roughness: 0.92,
    }),
    canopy: new THREE.MeshPhysicalMaterial({
      name: 'X02_Canopy_Emerald',
      color: 0x115e4b,
      metalness: 0.42,
      roughness: 0.06,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    }),
    hud: new THREE.MeshBasicMaterial({
      name: 'X02_HUD_Glass',
      color: 0x34d399,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    }),
    accent: new THREE.MeshStandardMaterial({
      name: 'X02_Accent_Emerald',
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 0.5,
      metalness: 0.35,
      roughness: 0.25,
    }),
    core: new THREE.MeshStandardMaterial({
      name: 'X02_Plasma_Core',
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 1.05,
      metalness: 0.3,
      roughness: 0.22,
    }),
    missile: new THREE.MeshStandardMaterial({
      name: 'X02_Ordnance_Slate',
      color: 0x94a3b8,
      metalness: 0.4,
      roughness: 0.36,
    }),
  };

  // 1. Sleek needle-nose blended dart fuselage + conformal twin jet pods aft
  const fuselageStations = [
    { z: -10.35, halfW: 0.03, chineY: -0.02, topY: 0.03, botY: -0.05, topPower: 0.9, topFacet: 0.6 },
    { z: -9.0, halfW: 0.28, chineY: -0.01, topY: 0.18, botY: -0.14, topPower: 0.85, topFacet: 0.52 },
    { z: -7.1, halfW: 0.64, chineY: 0.04, topY: 0.44, botY: -0.28, topPower: 0.8, topFacet: 0.44 },
    { z: -5.3, halfW: 0.86, chineY: 0.07, topY: 0.56, botY: -0.38, topPower: 0.76, topFacet: 0.38 },
    { z: -2.8, halfW: 1.18, chineY: 0.07, topY: 0.62, botY: -0.44, topPower: 0.74, topFacet: 0.34 },
    { z: 0.4, halfW: 1.38, chineY: 0.05, topY: 0.66, botY: -0.46, topPower: 0.76, topFacet: 0.32, twinPeak: 0.12, twinValley: 0.08 },
    { z: 3.8, halfW: 1.42, chineY: 0.04, topY: 0.58, botY: -0.42, topPower: 0.8, topFacet: 0.34, twinPeak: 0.24, twinValley: 0.18 },
    { z: 7.2, halfW: 1.3, chineY: 0.04, topY: 0.46, botY: -0.34, topPower: 0.84, topFacet: 0.38, twinPeak: 0.26, twinValley: 0.22 },
    { z: 9.25, halfW: 1.12, chineY: 0.04, topY: 0.32, botY: -0.24, topPower: 0.88, topFacet: 0.42, twinPeak: 0.18, twinValley: 0.16 },
  ];
  const fuselageGeom = kit.createLoftedFuselage(fuselageStations, { cols: 16, noseCapLen: 0.22, tailCapLen: 0.05 });
  const fuselage = new THREE.Mesh(fuselageGeom, mats.obsidian);
  fuselage.name = 'X02_Fuselage';
  fuselage.castShadow = true;
  fuselage.receiveShadow = true;
  exportGroup.add(fuselage);

  // Gunmetal nose radome & sleek dorsal avionics ridge
  const radomeGeom = kit.createLoftedFuselage(
    fuselageStations.slice(0, 3).map((s) => ({ ...s, halfW: s.halfW * 1.015, topY: s.topY * 1.015, botY: s.botY * 1.015 })),
    { cols: 14, noseCapLen: 0.23, tailCapLen: 0.02 }
  );
  const radome = new THREE.Mesh(radomeGeom, mats.gunmetal);
  radome.name = 'X02_Radome';
  radome.castShadow = true;
  exportGroup.add(radome);

  const spineGeom = new THREE.BoxGeometry(0.36, 0.14, 6.4);
  kit.finalizeGeometry(spineGeom);
  const spine = new THREE.Mesh(spineGeom, mats.gunmetal);
  spine.name = 'X02_Dorsal_Spine';
  spine.position.set(0, 0.64, 1.85);
  spine.castShadow = true;
  exportGroup.add(spine);

  const spineAccentGeom = new THREE.BoxGeometry(0.1, 0.04, 5.2);
  kit.finalizeGeometry(spineAccentGeom);
  const spineAccent = new THREE.Mesh(spineAccentGeom, mats.emerald);
  spineAccent.name = 'X02_Spine_Stripe';
  spineAccent.position.set(0, 0.72, 2.2);
  exportGroup.add(spineAccent);

  // 2. Low-profile stealth canopy & emerald HUD cockpit
  exportGroup.add(
    kit.createCanopyAssembly(
      { zFront: -6.15, zPeak: -4.25, zRear: -1.8, deckY: 0.52, peakHeight: 0.64, halfWidth: 0.48 },
      'X02',
      mats
    )
  );

  // 3. Conformal stealth side air intakes
  exportGroup.add(
    ...kit.createStealthIntakePair(
      {
        x: 0.96,
        y: -0.08,
        zFront: -3.25,
        zRear: 2.2,
        widthFront: 0.64,
        heightFront: 0.52,
        widthRear: 0.56,
        heightRear: 0.48,
        cantRad: 0.22,
        wallThick: 0.08,
        lipSweep: 0.3,
      },
      'X02',
      mats.gunmetal,
      mats.obsidian,
      mats.duct
    )
  );

  // 4. Close-coupled forward canards (acting as pitch control surfaces: elevatorL/R)
  const canards = kit.createMirroredHorizontalControlPair(
    {
      hingeX: 0.88,
      hingeY: 0.14,
      hingeZ: -3.95,
      sweepRad: 0,
      stationsRight: [
        { x: 0, y: 0, zLead: -0.75, zTrail: 0.65, thickness: 0.11, camber: 0 },
        { x: 1.45, y: 0.06, zLead: 0.08, zTrail: 0.92, thickness: 0.075, camber: 0 },
        { x: 1.98, y: 0.1, zLead: 0.48, zTrail: 0.96, thickness: 0.05, camber: 0 },
      ],
    },
    'X02_Canard',
    mats.gunmetal
  );
  exportGroup.add(canards.mountL, canards.mountR);

  // 5. Dramatic Forward-Swept Gull Main Wings + Emerald leading-edge accents
  const mainWingStationsR = [
    { x: 1.15, y: 0.04, zLead: 0.45, zTrail: 5.55, thickness: 0.25, camber: 0.018, ridgeRatio: 0.4 },
    { x: 2.95, y: -0.08, zLead: -0.42, zTrail: 3.15, thickness: 0.19, camber: 0.015, ridgeRatio: 0.42 },
    { x: 6.25, y: 0.28, zLead: -2.55, zTrail: -0.68, thickness: 0.1, camber: 0.01, ridgeRatio: 0.45 },
    { x: 7.3, y: 0.42, zLead: -3.22, zTrail: -1.85, thickness: 0.065, camber: 0.008, ridgeRatio: 0.46 },
  ];
  exportGroup.add(...kit.createMirroredWingPair(mainWingStationsR, 'X02_Wing', mats.obsidian));

  // Emerald wing stripes along swept-forward leading edge
  const wingStripeR = [
    { x: 1.35, y: 0.05, zLead: 0.28, zTrail: 0.62, thickness: 0.14, camber: 0 },
    { x: 2.95, y: -0.06, zLead: -0.44, zTrail: -0.15, thickness: 0.12, camber: 0 },
    { x: 7.26, y: 0.43, zLead: -3.22, zTrail: -2.96, thickness: 0.06, camber: 0 },
  ];
  exportGroup.add(...kit.createMirroredWingPair(wingStripeR, 'X02_Wing_Stripe', mats.emerald));

  // 6. Forward-swept trailing-edge outboard ailerons
  const ailerons = kit.createMirroredHorizontalControlPair(
    {
      hingeX: 3.1,
      hingeY: -0.06,
      hingeZ: 2.95,
      sweepRad: 0.85, // sweeps outboard +X forward along -Z to match forward-swept trailing edge!
      stationsRight: [
        { x: 0.12, y: 0.02, zLead: -0.02, zTrail: 0.48, thickness: 0.095, camber: 0 },
        { x: 4.5, y: 0.34, zLead: -0.02, zTrail: 0.36, thickness: 0.065, camber: 0 },
      ],
    },
    'X02_Aileron',
    mats.gunmetal
  );
  exportGroup.add(ailerons.mountL, ailerons.mountR);

  // 7. Wide-canted V-tail stabilizers (44 deg) + hinged ruddervators
  const tails = kit.createCantedTailPair(
    {
      x: 1.02,
      y: 0.34,
      cantDeg: 44,
      finStations: [
        { x: 0, y: 0, zLead: 5.05, zTrail: 8.65, thickness: 0.15, camber: 0 },
        { x: 2.15, y: 0, zLead: 7.15, zTrail: 9.25, thickness: 0.1, camber: 0 },
        { x: 2.95, y: 0, zLead: 8.15, zTrail: 9.42, thickness: 0.06, camber: 0 },
      ],
      rudderHingeY: 1.25,
      rudderHingeZ: 9.0,
      rudderSweepXRad: 0.26,
      rudderStations: [
        { x: -0.95, y: 0, zLead: -0.02, zTrail: 0.48, thickness: 0.085, camber: 0 },
        { x: 1.1, y: 0, zLead: -0.02, zTrail: 0.38, thickness: 0.055, camber: 0 },
      ],
      tipStripe: [
        { x: 2.55, y: 0, zLead: 7.62, zTrail: 9.32, thickness: 0.082, camber: 0 },
        { x: 2.97, y: 0, zLead: 8.18, zTrail: 9.44, thickness: 0.058, camber: 0 },
      ],
    },
    'X02',
    mats.obsidian,
    mats.gunmetal,
    mats.emerald
  );
  exportGroup.add(tails.mountL, tails.mountR);

  // 8. Underbody twin stealth ventral fins
  exportGroup.add(
    ...kit.createMirroredWingPair(
      [
        { x: 0.92, y: -0.28, zLead: 6.1, zTrail: 8.85, thickness: 0.09, camber: 0 },
        { x: 1.38, y: -0.78, zLead: 7.15, zTrail: 9.05, thickness: 0.05, camber: 0 },
      ],
      'X02_Ventral_Fin',
      mats.gunmetal
    )
  );

  // 9. Conformal twin stealth vectoring nozzles
  exportGroup.add(
    ...kit.createNozzlePair(
      {
        type: 'vector2d',
        x: 0.66,
        y: 0.05,
        z: 9.1,
        length: 0.98,
        width: 0.84,
        height: 0.48,
      },
      'X02',
      mats.metal,
      mats.dark,
      mats.core
    )
  );

  // 10. Sleek conformal underwing pylons & interceptor missiles
  exportGroup.add(
    ...kit.createPylonMissilePair(
      {
        x: 2.65,
        y: -0.08,
        z: 0.9,
        pylonHeight: 0.25,
        missileLength: 2.55,
        missileRadius: 0.075,
      },
      'X02',
      mats.gunmetal,
      mats.missile,
      mats.emerald
    )
  );

  return {
    exportGroup,
    controlSurfaces: {
      aileronL: ailerons.meshL,
      aileronR: ailerons.meshR,
      elevatorL: canards.meshL,
      elevatorR: canards.meshR,
      rudderL: tails.rudderL,
      rudderR: tails.rudderR,
    },
    nozzleAnchors: [
      { x: -0.66, y: 0.05, z: 9.72, radius: 0.35, length: 3.25 },
      { x: 0.66, y: 0.05, z: 9.72, radius: 0.35, length: 3.25 },
    ],
    navAnchors: [
      { label: 'port', position: new THREE.Vector3(-7.32, 0.43, -2.55), color: 0xff2a3a },
      { label: 'starboard', position: new THREE.Vector3(7.32, 0.43, -2.55), color: 0x22ff66 },
      { label: 'tail', position: new THREE.Vector3(0, 0.56, 9.1), color: 0xf8fafc },
    ],
    wingtipOffsets: [
      new THREE.Vector3(-7.3, 0.42, -1.9),
      new THREE.Vector3(7.3, 0.42, -1.9),
    ],
  };
}
