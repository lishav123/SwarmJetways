import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function createSkyDome(sunDirection) {
  const geo = new THREE.SphereGeometry(4200, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone().normalize() },
      uTopColor: { value: new THREE.Color('#0f3d7a') },
      uMidColor: { value: new THREE.Color('#3b82c4') },
      uHorizonColor: { value: new THREE.Color('#badcf5') },
      uSunGlowColor: { value: new THREE.Color('#fde68a') }
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunGlowColor;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);

        vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
        sky = mix(sky, uTopColor, smoothstep(0.22, 0.85, h));

        float sunAmt = max(dot(dir, uSunDir), 0.0);
        sky += uSunGlowColor * pow(sunAmt, 8.0) * 0.35;
        sky += vec3(1.0, 0.97, 0.88) * smoothstep(0.9982, 0.9997, sunAmt) * 1.4;

        gl_FragColor = vec4(sky, 1.0);
      }
    `
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'Sky_Dome';
  mesh.userData.excludeFromObj = true;
  return mesh;
}

function createLightingRig(sunDirection) {
  const lightsGroup = new THREE.Group();
  lightsGroup.name = 'World_Lights';
  lightsGroup.userData.excludeFromObj = true;

  const hemi = new THREE.HemisphereLight(0x9bd4ff, 0x3b4d3b, 0.92);
  lightsGroup.add(hemi);

  const sunLight = new THREE.DirectionalLight(0xfff3db, 2.35);
  sunLight.position.copy(sunDirection).multiplyScalar(1800);
  lightsGroup.add(sunLight);

  const fillLight = new THREE.DirectionalLight(0x7dd3fc, 0.48);
  fillLight.position.set(-sunDirection.x * 1200, 650, -sunDirection.z * 1200);
  lightsGroup.add(fillLight);

  return lightsGroup;
}

function createClouds() {
  const cloudsGroup = new THREE.Group();
  cloudsGroup.name = 'World_Clouds';
  cloudsGroup.userData.excludeFromObj = true;

  const puffBase = new THREE.IcosahedronGeometry(1, 1);
  const cloudMat = new THREE.MeshLambertMaterial({
    color: 0xf8fafc,
    transparent: true,
    opacity: 0.82
  });

  const clouds = [];
  const mat4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  let seed = 918273;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let c = 0; c < 26; c++) {
    const parts = [];
    const puffCount = 4 + (c % 3);
    for (let p = 0; p < puffCount; p++) {
      const g = puffBase.clone();
      const px = (p - (puffCount - 1) * 0.5) * 32 + (rand() - 0.5) * 18;
      const py = (rand() - 0.3) * 10;
      const pz = (rand() - 0.5) * 26;
      const rx = 26 + rand() * 24;
      const ry = 12 + rand() * 11;
      const rz = 22 + rand() * 20;
      pos.set(px, py, pz);
      scale.set(rx, ry, rz);
      mat4.compose(pos, quat, scale);
      g.applyMatrix4(mat4);
      parts.push(g);
    }

    const merged = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());

    const cloudMesh = new THREE.Mesh(merged, cloudMat);
    cloudMesh.name = `Cloud_${c + 1}`;
    cloudMesh.userData.excludeFromObj = true;
    cloudMesh.position.set(
      (rand() - 0.5) * 4000,
      360 + rand() * 260,
      (rand() - 0.5) * 4000
    );
    cloudsGroup.add(cloudMesh);

    clouds.push({
      mesh: cloudMesh,
      speedX: 5.5 + rand() * 5.0,
      speedZ: 1.5 + rand() * 2.5
    });
  }

  puffBase.dispose();

  const updateClouds = (dt) => {
    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i];
      c.mesh.position.x += c.speedX * dt;
      c.mesh.position.z += c.speedZ * dt;
      if (c.mesh.position.x > 2350) c.mesh.position.x = -2350;
      if (c.mesh.position.z > 2350) c.mesh.position.z = -2350;
    }
  };

  return { cloudsGroup, updateClouds };
}

function createSkyRings() {
  const ringsGroup = new THREE.Group();
  ringsGroup.name = 'World_Sky_Rings';
  ringsGroup.userData.excludeFromObj = true;

  const ringSpecs = [
    { id: 'ring-01', pos: [0, 56, 40], lookAt: [0, 95, -250], radius: 26 },
    { id: 'ring-02', pos: [-150, 125, -360], lookAt: [-600, 240, -680], radius: 28 },
    { id: 'ring-03', pos: [-620, 255, -680], lookAt: [-1080, 455, -980], radius: 28 },
    { id: 'ring-04', pos: [-1080, 460, -980], lookAt: [-520, 350, -1180], radius: 30 },
    { id: 'ring-05', pos: [-480, 330, -1180], lookAt: [860, 160, -1240], radius: 28 },
    { id: 'ring-06', pos: [985, 115, -1320], lookAt: [1100, 82, -950], radius: 26 },
    { id: 'ring-07', pos: [1100, 82, -950], lookAt: [1213, 120, -560], radius: 24 },
    { id: 'ring-08', pos: [1213, 130, -560], lookAt: [1350, 240, 200], radius: 28 },
    { id: 'ring-09', pos: [1350, 278, 450], lookAt: [800, 210, 750], radius: 28 },
    { id: 'ring-10', pos: [-460, 118, 930], lookAt: [-120, 95, 1320], radius: 28 },
    { id: 'ring-11', pos: [180, 72, 1600], lookAt: [-120, 95, 1520], radius: 28 },
    { id: 'ring-12', pos: [-780, 148, 1480], lookAt: [0, 90, 650], radius: 28 }
  ];

  const skyRings = ringSpecs.map((spec) => {
    const geo = new THREE.TorusGeometry(spec.radius, 1.45, 10, 36);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x06b6d4,
      emissiveIntensity: 1.4,
      roughness: 0.2,
      metalness: 0.35,
      transparent: true,
      opacity: 0.92
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `SkyRing_${spec.id}`;
    mesh.userData.excludeFromObj = true;
    mesh.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
    mesh.lookAt(spec.lookAt[0], spec.lookAt[1], spec.lookAt[2]);
    ringsGroup.add(mesh);

    return {
      id: spec.id,
      position: mesh.position.clone(),
      radius: spec.radius,
      mesh,
      passed: false
    };
  });

  const updateSkyRings = (dt, elapsed) => {
    for (let i = 0; i < skyRings.length; i++) {
      const ring = skyRings[i];
      ring.mesh.rotateZ(dt * 0.55);
      if (!ring.passed) {
        const pulse = 1 + Math.sin(elapsed * 2.6 + i * 0.7) * 0.035;
        ring.mesh.scale.setScalar(pulse);
        ring.mesh.material.emissiveIntensity = 1.25 + Math.sin(elapsed * 3.0 + i) * 0.35;
      } else {
        ring.mesh.scale.setScalar(1.06);
      }
    }
  };

  return { ringsGroup, skyRings, updateSkyRings };
}

export function buildSkyAndAtmosphere() {
  const atmosphereRoot = new THREE.Group();
  atmosphereRoot.name = 'World_Atmosphere';
  atmosphereRoot.userData.excludeFromObj = true;

  const sunDirection = new THREE.Vector3(0.54, 0.42, -0.73).normalize();

  const skyDome = createSkyDome(sunDirection);
  const lightsGroup = createLightingRig(sunDirection);
  const { cloudsGroup, updateClouds } = createClouds();
  const { ringsGroup, skyRings, updateSkyRings } = createSkyRings();

  atmosphereRoot.add(skyDome);
  atmosphereRoot.add(lightsGroup);
  atmosphereRoot.add(cloudsGroup);
  atmosphereRoot.add(ringsGroup);

  const fog = new THREE.FogExp2(0x9ecae8, 0.00021);

  const updateAtmosphere = (dt, elapsed) => {
    updateClouds(dt);
    updateSkyRings(dt, elapsed);
  };

  return {
    atmosphereRoot,
    skyRings,
    fog,
    updateAtmosphere
  };
}
