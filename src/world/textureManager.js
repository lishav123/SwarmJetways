import * as THREE from 'three';

export const TEXTURE_PATHS = Object.freeze({
  oceanNormal: './textures/ocean_water_normal.png',
  oceanDiffuse: './textures/ocean_water_diffuse.png',
  terrainAlbedo: './textures/island_terrain_albedo.png',
  shipDeck: './textures/naval_ship_deck.png',
  jetStealth: './textures/jet_stealth_panel.png',
  runwayAsphalt: './textures/runway_asphalt.png',
  rockCliff: './textures/rock_cliff_detail.png',
  cityFacade: './textures/city_facade.png',
  smokeFirePuff: './textures/smoke_fire_puff.png',
});

let cachedPack = null;

/**
 * Returns true when running in a browser DOM environment capable of loading HTMLImageElement textures.
 * Always returns false in Node.js (e.g. tests/verifyExports.mjs).
 */
export function isBrowserTextureEnvironment() {
  return (
    typeof document !== 'undefined' &&
    typeof window !== 'undefined' &&
    typeof Image !== 'undefined'
  );
}

function createEmptyPack(isNode = true) {
  const pack = {
    isNode,
    supported: !isNode,
    loaded: false,
    disposed: false,
    oceanNormal: null,
    oceanDiffuse: null,
    terrainAlbedo: null,
    shipDeck: null,
    jetStealth: null,
    runwayAsphalt: null,
    rockCliff: null,
    cityFacade: null,
    smokeFirePuff: null,
    textures: {
      oceanNormal: null,
      oceanDiffuse: null,
      terrainAlbedo: null,
      shipDeck: null,
      jetStealth: null,
      runwayAsphalt: null,
      rockCliff: null,
      cityFacade: null,
      smokeFirePuff: null,
    },
    _derivedTextures: [],
    _pendingCallbacks: [],
    readyPromise: null,
    whenReady: null,
  };
  pack.readyPromise = Promise.resolve(pack);
  pack.whenReady = () => pack.readyPromise;
  return pack;
}

function configureTexture(
  tex,
  { srgb = true, repeat = [1, 1], anisotropy = 4, wrap = THREE.RepeatWrapping } = {}
) {
  if (!tex) return tex;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  return tex;
}

function getOrCloneVariant(pack, baseTex, key, repeat, srgb = true) {
  if (!baseTex || !pack) return null;
  if (!pack._variants) pack._variants = new Map();
  const cacheKey = `${key}:${repeat[0]}x${repeat[1]}:${srgb ? 'srgb' : 'lin'}`;
  if (pack._variants.has(cacheKey)) {
    return pack._variants.get(cacheKey);
  }

  // Share the underlying Source / Image without duplicating HTTP fetches.
  const variant = baseTex.clone();
  variant.source = baseTex.source;
  configureTexture(variant, {
    srgb,
    repeat,
    anisotropy: baseTex.anisotropy || 4,
    wrap: baseTex.wrapS ?? THREE.RepeatWrapping,
  });
  if (baseTex.userData?.loaded) {
    variant.needsUpdate = true;
  }
  pack._variants.set(cacheKey, variant);
  pack._derivedTextures.push(variant);
  return variant;
}

function whenBaseTextureSettled(pack, key, onSettled) {
  const baseTex = pack?.textures?.[key] || pack?.[key];
  if (!baseTex) return;
  if (baseTex.userData?.loaded || baseTex.userData?.failed) {
    onSettled(baseTex.userData.loaded ? baseTex : null);
    return;
  }
  if (baseTex.userData?.readyPromise) {
    baseTex.userData.readyPromise.then((resolved) => {
      if (!pack.disposed) {
        onSettled(resolved);
      }
    });
  }
}

/**
 * Loads and caches all 9 Nano Banana seamless PBR & VFX textures from `./textures/*.png`.
 * Safe to call in Node.js: returns a lightweight no-op texture pack without touching DOM/Image APIs.
 *
 * @param {Object} [options]
 * @param {boolean} [options.forceReload=false]
 * @returns {Object} Texture pack containing all loaded textures and `readyPromise`.
 */
export function loadGameTextures(options = {}) {
  const { forceReload = false } = options;

  if (!isBrowserTextureEnvironment()) {
    return createEmptyPack(true);
  }

  if (cachedPack && !cachedPack.disposed && !forceReload) {
    return cachedPack;
  }

  if (cachedPack && forceReload && !cachedPack.disposed) {
    disposeTextures(cachedPack);
  }

  const pack = createEmptyPack(false);
  const loader = new THREE.TextureLoader();

  const specs = [
    { key: 'oceanNormal', url: TEXTURE_PATHS.oceanNormal, srgb: false, repeat: [76, 76], anisotropy: 4 },
    { key: 'oceanDiffuse', url: TEXTURE_PATHS.oceanDiffuse, srgb: true, repeat: [54, 54], anisotropy: 4 },
    { key: 'terrainAlbedo', url: TEXTURE_PATHS.terrainAlbedo, srgb: true, repeat: [72, 72], anisotropy: 4 },
    { key: 'shipDeck', url: TEXTURE_PATHS.shipDeck, srgb: true, repeat: [4, 8], anisotropy: 4 },
    { key: 'jetStealth', url: TEXTURE_PATHS.jetStealth, srgb: true, repeat: [3, 3], anisotropy: 4 },
    { key: 'runwayAsphalt', url: TEXTURE_PATHS.runwayAsphalt, srgb: true, repeat: [4, 24], anisotropy: 4 },
    { key: 'rockCliff', url: TEXTURE_PATHS.rockCliff, srgb: false, repeat: [84, 84], anisotropy: 4 },
    { key: 'cityFacade', url: TEXTURE_PATHS.cityFacade, srgb: true, repeat: [2, 3], anisotropy: 4 },
    {
      key: 'smokeFirePuff',
      url: TEXTURE_PATHS.smokeFirePuff,
      srgb: true,
      repeat: [1, 1],
      anisotropy: 2,
      wrap: THREE.ClampToEdgeWrapping,
    },
  ];

  const entryPromises = specs.map((spec) => {
    let resolveFn;
    const entryPromise = new Promise((resolve) => {
      resolveFn = resolve;
    });

    const tex = loader.load(
      spec.url,
      (loadedTex) => {
        loadedTex.userData.loaded = true;
        loadedTex.userData.failed = false;
        // Propagate image readiness to any variant clones created while loading.
        for (const derived of pack._derivedTextures) {
          if (derived.source === loadedTex.source) {
            derived.needsUpdate = true;
          }
        }
        resolveFn(loadedTex);
      },
      undefined,
      () => {
        tex.userData.loaded = false;
        tex.userData.failed = true;
        resolveFn(null);
      }
    );

    tex.name = spec.key;
    configureTexture(tex, spec);
    tex.userData = {
      url: spec.url,
      loaded: false,
      failed: false,
      readyPromise: entryPromise,
    };

    pack[spec.key] = tex;
    pack.textures[spec.key] = tex;
    return entryPromise;
  });

  pack.readyPromise = Promise.all(entryPromises).then((results) => {
    pack.loaded = results.every(Boolean);
    return pack;
  });
  pack.whenReady = () => pack.readyPromise;

  cachedPack = pack;
  return pack;
}

function findMeshes(target, predicate) {
  const results = [];
  if (!target) return results;
  if (target.isMesh) {
    if (!predicate || predicate(target)) results.push(target);
    return results;
  }
  if (typeof target.traverse === 'function') {
    target.traverse((node) => {
      if (node.isMesh && (!predicate || predicate(node))) {
        results.push(node);
      }
    });
  }
  return results;
}

function forEachStandardMaterial(mesh, cb) {
  if (!mesh?.material) return;
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (let i = 0; i < mats.length; i += 1) {
    const mat = mats[i];
    if (mat && mat.isMeshStandardMaterial) {
      cb(mat);
    }
  }
}

/**
 * Applies repeating natural terrain micro-detail albedo (`terrainAlbedo`) and layers
 * crisp geological `rockCliff` bump relief onto `World_Terrain` (or terrain/rock meshes)
 * while preserving `vertexColors: true`.
 * Safe no-op in Node.js.
 *
 * @param {THREE.Object3D} meshOrGroup
 * @param {Object} [pack]
 * @returns {boolean}
 */
export function applyTerrainTextures(meshOrGroup, pack = loadGameTextures()) {
  if (!isBrowserTextureEnvironment() || !meshOrGroup || !pack || pack.isNode || pack.disposed) {
    return false;
  }
  const baseTex = pack.terrainAlbedo || pack.textures?.terrainAlbedo;
  const rockBumpTex = pack.rockCliff || pack.textures?.rockCliff;
  if (!baseTex && !rockBumpTex) return false;

  const terrainMeshes = findMeshes(meshOrGroup, (m) => {
    const name = m.name || '';
    if (
      /ocean|water|foam|carrier|ship|destroyer|tanker|harbor|airbase|city|lighthouse|outpost|turbine/i.test(
        name
      )
    ) {
      return false;
    }
    return name === 'World_Terrain' || meshOrGroup.isMesh || /terrain|island|reef|cliff|rock|shore/i.test(name);
  });
  if (terrainMeshes.length === 0) return false;

  const fallbackBump = baseTex
    ? getOrCloneVariant(pack, baseTex, 'terrainBump', [72, 72], false)
    : null;

  for (const mesh of terrainMeshes) {
    const hasColors = Boolean(mesh.geometry?.attributes?.color);
    forEachStandardMaterial(mesh, (mat) => {
      mat.vertexColors = hasColors;
      if (baseTex) {
        mat.map = baseTex;
      }
      mat.bumpMap = rockBumpTex || fallbackBump || baseTex;
      mat.bumpScale = rockBumpTex ? 0.85 : 0.55;
      mat.roughness = Math.max(mat.roughness ?? 0.9, 0.88);
      mat.needsUpdate = true;

      if (baseTex) {
        whenBaseTextureSettled(pack, 'terrainAlbedo', (loaded) => {
          if (!loaded) {
            mat.map = null;
            if (!rockBumpTex) {
              mat.bumpMap = null;
            }
          }
          mat.needsUpdate = true;
        });
      }
      if (rockBumpTex) {
        whenBaseTextureSettled(pack, 'rockCliff', (loaded) => {
          if (!loaded) {
            mat.bumpMap = fallbackBump || null;
            mat.bumpScale = fallbackBump ? 0.55 : 0;
          }
          mat.needsUpdate = true;
        });
      }
    });
  }

  return true;
}

/**
 * Scrolls the ocean diffuse & normal UV offsets for realistic animated swells.
 * Supports both `updateWaterUV(elapsed)` (using cached pack) and `updateWaterUV(pack, elapsed)`.
 *
 * @param {Object|number} packOrElapsed
 * @param {number} [maybeElapsed]
 */
export function updateWaterUV(packOrElapsed, maybeElapsed) {
  if (!isBrowserTextureEnvironment()) return;

  let pack = cachedPack;
  let elapsed = 0;

  if (typeof packOrElapsed === 'number') {
    elapsed = packOrElapsed;
  } else {
    pack = packOrElapsed || cachedPack;
    elapsed = typeof maybeElapsed === 'number' ? maybeElapsed : 0;
  }

  if (!pack || pack.isNode || pack.disposed) return;

  const t = Number.isFinite(elapsed) ? elapsed : 0;
  const diffuse = pack.oceanDiffuse || pack.textures?.oceanDiffuse;
  const normal = pack.oceanNormal || pack.textures?.oceanNormal;

  if (diffuse) {
    diffuse.offset.set((t * 0.016) % 1, (t * 0.011) % 1);
  }
  if (normal) {
    normal.offset.set((-t * 0.025) % 1, (t * 0.019) % 1);
  }
}

/**
 * Applies repeating ocean diffuse + normal maps to `World_Ocean` (mesh or group)
 * while preserving `vertexColors: true` and transparency, and returns `{ updateWaterUV }`.
 * Safe no-op in Node.js.
 *
 * @param {THREE.Object3D} meshOrGroup
 * @param {Object} [pack]
 * @returns {{ applied: boolean, updateWaterUV: (elapsed: number) => void }}
 */
export function applyOceanTextures(meshOrGroup, pack = loadGameTextures()) {
  const noopResult = { applied: false, updateWaterUV: () => {} };
  if (!isBrowserTextureEnvironment() || !meshOrGroup || !pack || pack.isNode || pack.disposed) {
    return noopResult;
  }

  const diffuseTex = pack.oceanDiffuse || pack.textures?.oceanDiffuse;
  const normalTex = pack.oceanNormal || pack.textures?.oceanNormal;
  if (!diffuseTex && !normalTex) return noopResult;

  const oceanMeshes = findMeshes(meshOrGroup, (m) => {
    const name = m.name || '';
    return name === 'World_Ocean' || meshOrGroup.isMesh || /ocean|water/i.test(name);
  });
  if (oceanMeshes.length === 0) return noopResult;

  for (const mesh of oceanMeshes) {
    const hasColors = Boolean(mesh.geometry?.attributes?.color);
    forEachStandardMaterial(mesh, (mat) => {
      mat.vertexColors = hasColors;
      if (diffuseTex) {
        mat.map = diffuseTex;
      }
      if (normalTex) {
        mat.normalMap = normalTex;
        mat.normalScale = new THREE.Vector2(0.85, 0.85);
      }
      mat.roughness = Math.min(mat.roughness ?? 0.18, 0.22);
      mat.metalness = Math.max(mat.metalness ?? 0.32, 0.28);
      mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1.0, 1.25);
      mat.needsUpdate = true;

      if (diffuseTex) {
        whenBaseTextureSettled(pack, 'oceanDiffuse', (loaded) => {
          if (!loaded) mat.map = null;
          mat.needsUpdate = true;
        });
      }
      if (normalTex) {
        whenBaseTextureSettled(pack, 'oceanNormal', (loaded) => {
          if (!loaded) mat.normalMap = null;
          mat.needsUpdate = true;
        });
      }
    });
  }

  return {
    applied: true,
    updateWaterUV: (elapsed) => updateWaterUV(pack, elapsed),
  };
}

/**
 * Applies crisp weathered concrete/asphalt detail onto `Airbase_Runway` and `Airbase_Taxiways`
 * while keeping `vertexColors` (white/yellow painted markings and tarmac hues) clearly readable.
 * Safe no-op in Node.js.
 *
 * @param {THREE.Object3D} meshOrGroup
 * @param {Object} [pack]
 * @returns {boolean}
 */
export function applyRunwayTextures(meshOrGroup, pack = loadGameTextures()) {
  if (!isBrowserTextureEnvironment() || !meshOrGroup || !pack || pack.isNode || pack.disposed) {
    return false;
  }
  const baseTex = pack.runwayAsphalt || pack.textures?.runwayAsphalt;
  if (!baseTex) return false;

  const runwayMeshes = findMeshes(meshOrGroup, (m) => {
    const name = m.name || '';
    if (
      /tower|radar|hangar|depot|ship|carrier|destroyer|tanker|harbor|city|canyon|lighthouse|ocean|terrain|wake|foam/i.test(
        name
      )
    ) {
      return false;
    }
    return meshOrGroup.isMesh || /runway|taxiway|apron|tarmac|airstrip/i.test(name);
  });
  if (runwayMeshes.length === 0) return false;

  const runwayBump = getOrCloneVariant(pack, baseTex, 'runwayAsphaltBump', [4, 24], false);
  const taxiMap = getOrCloneVariant(pack, baseTex, 'taxiwayAsphaltMap', [3, 18], true);
  const taxiBump = getOrCloneVariant(pack, baseTex, 'taxiwayAsphaltBump', [3, 18], false);

  for (const mesh of runwayMeshes) {
    const isTaxi = /taxi|apron/i.test(mesh.name || '');
    const mapTex = isTaxi ? (taxiMap || baseTex) : baseTex;
    const bumpTex = isTaxi ? (taxiBump || runwayBump || baseTex) : (runwayBump || baseTex);
    const hasColors = Boolean(mesh.geometry?.attributes?.color);

    forEachStandardMaterial(mesh, (mat) => {
      mat.vertexColors = hasColors;
      mat.map = mapTex;
      mat.bumpMap = bumpTex;
      mat.bumpScale = 0.28;
      mat.roughness = Math.max(mat.roughness ?? 0.85, 0.8);
      mat.needsUpdate = true;

      whenBaseTextureSettled(pack, 'runwayAsphalt', (loaded) => {
        if (!loaded) {
          mat.map = null;
          mat.bumpMap = null;
        }
        mat.needsUpdate = true;
      });
    });
  }

  return true;
}

/**
 * Applies sleek skyscraper glass & steel curtain-wall facade detail onto `Coastal_City_Skyline`
 * while preserving `vertexColors` and tuning specular/reflection response for sky reflections.
 * Safe no-op in Node.js.
 *
 * @param {THREE.Object3D} meshOrGroup
 * @param {Object} [pack]
 * @returns {boolean}
 */
export function applyCityTextures(meshOrGroup, pack = loadGameTextures()) {
  if (!isBrowserTextureEnvironment() || !meshOrGroup || !pack || pack.isNode || pack.disposed) {
    return false;
  }
  const baseTex = pack.cityFacade || pack.textures?.cityFacade;
  if (!baseTex) return false;

  const cityMeshes = findMeshes(meshOrGroup, (m) => {
    const name = m.name || '';
    if (
      /harbor|ship|carrier|destroyer|tanker|lighthouse|airbase|canyon|ocean|terrain|wake|foam/i.test(
        name
      )
    ) {
      return false;
    }
    return meshOrGroup.isMesh || /city|skyline|skyscraper/i.test(name);
  });
  if (cityMeshes.length === 0) return false;

  const facadeBump = getOrCloneVariant(pack, baseTex, 'cityFacadeBump', [2, 3], false);

  for (const mesh of cityMeshes) {
    const hasColors = Boolean(mesh.geometry?.attributes?.color);
    forEachStandardMaterial(mesh, (mat) => {
      mat.vertexColors = hasColors;
      mat.map = baseTex;
      mat.bumpMap = facadeBump || baseTex;
      mat.bumpScale = 0.24;
      mat.roughness = Math.min(mat.roughness ?? 0.42, 0.34);
      mat.metalness = Math.max(mat.metalness ?? 0.48, 0.52);
      mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1.0, 1.35);
      mat.needsUpdate = true;

      whenBaseTextureSettled(pack, 'cityFacade', (loaded) => {
        if (!loaded) {
          mat.map = null;
          mat.bumpMap = null;
        }
        mat.needsUpdate = true;
      });
    });
  }

  return true;
}

/**
 * Returns the loaded soft radial smoke/fire puff texture for missile smoke trails & explosions.
 * Returns `null` in Node.js or if the pack is disposed / texture failed to load.
 *
 * @param {Object} [pack]
 * @returns {THREE.Texture | null}
 */
export function getSmokeFireTexture(pack = loadGameTextures()) {
  if (!isBrowserTextureEnvironment() || !pack || pack.isNode || pack.disposed) {
    return null;
  }
  const tex = pack.smokeFirePuff || pack.textures?.smokeFirePuff || null;
  if (!tex || tex.userData?.failed) return null;
  return tex;
}

/**
 * Generates a lightweight PMREM sky/ocean environment map from the scene's sky dome and
 * hemisphere lighting using `THREE.PMREMGenerator` so metallic jets, canopies, glass towers,
 * and ocean water gleam realistically. Automatically binds `scene.environment` when `scene` is passed.
 * Safe no-op returning `null` in Node.js.
 *
 * @param {THREE.WebGLRenderer} renderer
 * @param {THREE.Scene} [scene]
 * @returns {THREE.Texture | null}
 */
export function createSkyEnvironmentMap(renderer, scene = null) {
  if (
    !isBrowserTextureEnvironment() ||
    !renderer ||
    typeof THREE.PMREMGenerator !== 'function' ||
    typeof renderer.getContext !== 'function' ||
    !renderer.getContext()
  ) {
    return null;
  }

  const topColor = new THREE.Color('#0f3d7a');
  const midColor = new THREE.Color('#3b82c4');
  const horizonColor = new THREE.Color('#badcf5');
  const sunGlowColor = new THREE.Color('#fde68a');
  const oceanBounceColor = new THREE.Color('#0d4a72');
  const sunDir = new THREE.Vector3(0.54, 0.42, -0.73).normalize();

  let foundSkyDome = false;
  if (scene) {
    const skyDome = typeof scene.getObjectByName === 'function' ? scene.getObjectByName('Sky_Dome') : null;
    const uniforms = skyDome?.material?.uniforms;
    if (uniforms) {
      foundSkyDome = true;
      if (uniforms.uTopColor?.value) topColor.copy(uniforms.uTopColor.value);
      if (uniforms.uMidColor?.value) midColor.copy(uniforms.uMidColor.value);
      if (uniforms.uHorizonColor?.value) horizonColor.copy(uniforms.uHorizonColor.value);
      if (uniforms.uSunGlowColor?.value) sunGlowColor.copy(uniforms.uSunGlowColor.value);
      if (uniforms.uSunDir?.value) sunDir.copy(uniforms.uSunDir.value).normalize();
    }

    if (typeof scene.traverse === 'function') {
      let foundHemi = false;
      let foundSun = false;
      scene.traverse((obj) => {
        if (!foundHemi && obj.isHemisphereLight) {
          foundHemi = true;
          if (!foundSkyDome && obj.color) {
            midColor.copy(obj.color);
          }
          if (obj.groundColor) {
            oceanBounceColor.copy(obj.groundColor).lerp(new THREE.Color('#0d4a72'), 0.6);
          }
        } else if (!foundSun && !foundSkyDome && obj.isDirectionalLight && obj.position.lengthSq() > 0) {
          foundSun = true;
          sunDir.copy(obj.position).normalize();
        }
      });
    }
  }

  const envScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(40, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDir },
      uTopColor: { value: topColor },
      uMidColor: { value: midColor },
      uHorizonColor: { value: horizonColor },
      uSunGlowColor: { value: sunGlowColor },
      uOceanColor: { value: oceanBounceColor },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunGlowColor;
      uniform vec3 uOceanColor;
      varying vec3 vDir;

      void main() {
        vec3 dir = normalize(vDir);
        vec3 col;
        if (dir.y >= 0.0) {
          float h = clamp(dir.y, 0.0, 1.0);
          col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
          col = mix(col, uTopColor, smoothstep(0.22, 0.85, h));
        } else {
          float d = clamp(-dir.y, 0.0, 1.0);
          col = mix(uHorizonColor * 0.82, uOceanColor, smoothstep(0.0, 0.45, d));
        }

        float sunAmt = max(dot(dir, uSunDir), 0.0);
        col += uSunGlowColor * pow(sunAmt, 8.0) * 0.45;
        col += vec3(1.0, 0.97, 0.88) * smoothstep(0.985, 0.999, sunAmt) * 2.4;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  envScene.add(skyMesh);

  let pmremGenerator = null;
  try {
    pmremGenerator = new THREE.PMREMGenerator(renderer);
    const renderTarget = pmremGenerator.fromScene(envScene, 0.03, 0.1, 100);
    const envMap = renderTarget?.texture || null;
    if (envMap) {
      envMap.name = 'Sky_PMREM_EnvMap';
      envMap.userData = { ...(envMap.userData || {}), renderTarget, isSkyEnvMap: true };

      const baseDispose = envMap.dispose.bind(envMap);
      let disposed = false;
      envMap.dispose = () => {
        if (disposed) return;
        disposed = true;
        baseDispose();
        renderTarget.dispose();
      };

      if (scene) {
        scene.environment = envMap;
        if ('environmentIntensity' in scene) {
          scene.environmentIntensity = 0.88;
        }
      }
    }
    return envMap;
  } catch {
    return null;
  } finally {
    skyGeo.dispose();
    skyMat.dispose();
    pmremGenerator?.dispose();
  }
}

const SHIP_EXCLUDE_PATTERN = /wake|foam|water|spray|glass|window|beacon|light|radar|emitter/i;
const SHIP_INCLUDE_PATTERN = /carrier|ship|destroyer|frigate|tanker|cruiser|corvette|warship|vessel|naval|fleet|harbor|harbour|dock|pier|flight_deck|helipad/i;

function isShipDescendant(mesh, stopRoot) {
  if (SHIP_EXCLUDE_PATTERN.test(mesh.name || '')) return false;
  let cur = mesh;
  while (cur) {
    if (SHIP_INCLUDE_PATTERN.test(cur.name || '')) {
      return true;
    }
    if (cur === stopRoot) break;
    cur = cur.parent;
  }
  return false;
}

/**
 * Applies dark steel naval deck & hull plating textures onto the carrier, escort warships,
 * and harbor dock structures while keeping vertexColors and wake foam intact.
 * Safe no-op in Node.js.
 *
 * @param {THREE.Object3D} groupOrMesh
 * @param {Object} [pack]
 * @returns {boolean}
 */
export function applyShipTextures(groupOrMesh, pack = loadGameTextures()) {
  if (!isBrowserTextureEnvironment() || !groupOrMesh || !pack || pack.isNode || pack.disposed) {
    return false;
  }
  const baseTex = pack.shipDeck || pack.textures?.shipDeck;
  if (!baseTex) return false;

  const allMeshes = findMeshes(groupOrMesh);
  if (allMeshes.length === 0) return false;

  // If caller passed a world structures group (containing Airbase/City/Canyon), filter to naval/harbor meshes.
  const hasNonShipLandmarks = allMeshes.some((m) =>
    /airbase|canyon|city|lighthouse|alpine|wind_turbine/i.test(m.name || '')
  );

  const shipMeshes = allMeshes.filter((m) => {
    if (m.userData?.skipShipTexture === true || m.userData?.isWakeFoam === true) return false;
    if (SHIP_EXCLUDE_PATTERN.test(m.name || '')) return false;
    if (!hasNonShipLandmarks) return true;
    return isShipDescendant(m, groupOrMesh);
  });

  if (shipMeshes.length === 0) return false;

  const deckTex = getOrCloneVariant(pack, baseTex, 'shipDeckSurface', [6, 12], true);
  const deckBump = getOrCloneVariant(pack, baseTex, 'shipDeckBump', [6, 12], false);
  const hullTex = getOrCloneVariant(pack, baseTex, 'shipHullSurface', [4, 4], true);
  const hullBump = getOrCloneVariant(pack, baseTex, 'shipHullBump', [4, 4], false);

  for (const mesh of shipMeshes) {
    const meshName = mesh.name || '';
    const isPropsOrCargo = /props|cargo|crane|quay/i.test(meshName);
    const isDeck = !isPropsOrCargo && /deck|helipad|dock|pier/i.test(meshName);
    const mapTex = isPropsOrCargo ? null : isDeck ? deckTex : hullTex;
    const bumpTex = isDeck ? deckBump : hullBump;
    const hasColors = Boolean(mesh.geometry?.attributes?.color);

    forEachStandardMaterial(mesh, (mat) => {
      if (mat.transparent) return;
      mat.vertexColors = hasColors;
      if (mapTex) {
        mat.map = mapTex;
      }
      mat.bumpMap = bumpTex;
      mat.bumpScale = isDeck ? 0.35 : 0.25;
      mat.needsUpdate = true;

      whenBaseTextureSettled(pack, 'shipDeck', (loaded) => {
        if (!loaded) {
          mat.map = null;
          mat.bumpMap = null;
        }
        mat.needsUpdate = true;
      });
    });
  }

  return true;
}

const JET_SKIP_MATERIAL_PATTERN = /canopy|hud|duct|cockpit|core|ember|accent|ordnance|missile|afterburner|trail/i;
const JET_SKIP_MESH_PATTERN = /canopy|hud|duct|cockpit|tub|seat|helmet|core|missile|band|afterburner|nav_light|formation_strip/i;

/**
 * Applies subtle stealth RAM / brushed titanium panel maps & bump relief to a fighter jet's
 * hull/wing/tail materials while keeping original colors, emissives, and `material.name` intact
 * for Wavefront OBJ export compatibility.
 * Safe no-op in Node.js.
 *
 * @param {THREE.Object3D} jetExportGroup
 * @param {Object} [pack]
 * @returns {boolean}
 */
export function applyJetTextures(jetExportGroup, pack = loadGameTextures()) {
  if (!isBrowserTextureEnvironment() || !jetExportGroup || !pack || pack.isNode || pack.disposed) {
    return false;
  }

  const baseTex = pack.jetStealth || pack.textures?.jetStealth;
  if (!baseTex) return false;

  const targetRoot = jetExportGroup.exportGroup || jetExportGroup;
  const jetBump = getOrCloneVariant(pack, baseTex, 'jetStealthBump', [3, 3], false);
  const touchedMaterials = new Set();

  targetRoot.traverse((node) => {
    if (node.userData?.excludeFromObj === true) return;
    if (!node.isMesh) return;
    if (JET_SKIP_MESH_PATTERN.test(node.name || '')) return;

    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (let i = 0; i < mats.length; i += 1) {
      const mat = mats[i];
      if (!mat || !mat.isMeshStandardMaterial || touchedMaterials.has(mat)) continue;
      if (mat.transparent) continue;
      if (JET_SKIP_MATERIAL_PATTERN.test(mat.name || '')) continue;
      const emissiveSum = mat.emissive ? mat.emissive.r + mat.emissive.g + mat.emissive.b : 0;
      if (emissiveSum > 0.05 && (mat.emissiveIntensity ?? 1) > 0.3) continue;

      touchedMaterials.add(mat);

      // Preserve mat.name and mat.color verbatim for OBJ material tags and team/livery fidelity.
      mat.map = baseTex;
      mat.bumpMap = jetBump || baseTex;
      mat.bumpScale = 0.032;
      mat.needsUpdate = true;

      whenBaseTextureSettled(pack, 'jetStealth', (loaded) => {
        if (!loaded) {
          mat.map = null;
          mat.bumpMap = null;
        }
        mat.needsUpdate = true;
      });
    }
  });

  return touchedMaterials.size > 0;
}

/**
 * Disposes all GPU textures owned by a texture pack and clears the module cache if matching.
 * Safe no-op in Node.js.
 *
 * @param {Object} [pack]
 */
export function disposeTextures(pack = cachedPack) {
  if (!pack || pack.isNode || pack.disposed) return;

  pack.disposed = true;
  const seen = new Set();
  const disposeOne = (tex) => {
    if (tex && typeof tex.dispose === 'function' && !seen.has(tex)) {
      seen.add(tex);
      tex.dispose();
    }
  };

  if (pack.textures) {
    for (const tex of Object.values(pack.textures)) {
      disposeOne(tex);
    }
  }
  for (const key of Object.keys(TEXTURE_PATHS)) {
    disposeOne(pack[key]);
    pack[key] = null;
    if (pack.textures) pack.textures[key] = null;
  }
  if (Array.isArray(pack._derivedTextures)) {
    for (const tex of pack._derivedTextures) {
      disposeOne(tex);
    }
    pack._derivedTextures.length = 0;
  }
  if (pack._variants) {
    pack._variants.clear();
  }

  if (pack === cachedPack) {
    cachedPack = null;
  }
}
