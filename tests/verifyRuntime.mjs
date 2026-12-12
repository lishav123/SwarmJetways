import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const ARTIFACT_DIR =
  process.env.VERIFIER_ARTIFACT_DIR ||
  'C:\\Users\\AISHWARAY TIWARY\\.gemini\\antigravity\\brain\\686bc1c7-25f8-421c-9d88-b0bdee33f8a7';

const EXPECTED_TEXTURES = [
  'ocean_water_normal.png',
  'ocean_water_diffuse.png',
  'island_terrain_albedo.png',
  'naval_ship_deck.png',
  'jet_stealth_panel.png',
  'runway_asphalt.png',
  'rock_cliff_detail.png',
  'city_facade.png',
  'smoke_fire_puff.png',
];

function validateStaticBuildDir(dirName) {
  const buildDir = path.join(PROJECT_ROOT, dirName);
  const indexHtmlPath = path.join(buildDir, 'index.html');
  assert.ok(fs.existsSync(indexHtmlPath), `${dirName}/index.html is missing`);

  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  assert.equal(/\b(?:src|href)="\/(?!\/)/i.test(html), false, `${dirName}/index.html contains leading-slash absolute asset paths`);

  const assetRefs = [];
  const attrRegex = /\b(?:src|href)="([^"]+)"/gi;
  let match;
  while ((match = attrRegex.exec(html)) !== null) {
    const ref = match[1];
    if (ref.startsWith('data:') || ref.startsWith('http://') || ref.startsWith('https://')) {
      continue;
    }
    assert.ok(ref.startsWith('./'), `${dirName}/index.html asset "${ref}" must use relative ./ path`);
    const resolved = path.resolve(buildDir, ref);
    assert.ok(fs.existsSync(resolved), `${dirName}/index.html references missing file: ${ref} (${resolved})`);
    assert.ok(fs.statSync(resolved).size > 0, `${dirName} asset is empty: ${ref}`);
    assetRefs.push(ref);
  }
  assert.ok(assetRefs.length >= 2, `${dirName}/index.html expected >= 2 bundled JS/CSS refs`);

  for (const texFile of EXPECTED_TEXTURES) {
    const texPath = path.join(buildDir, 'textures', texFile);
    assert.ok(fs.existsSync(texPath), `${dirName}/textures/${texFile} is missing`);
    assert.ok(fs.statSync(texPath).size > 1000, `${dirName}/textures/${texFile} is unexpectedly small`);
  }

  return assetRefs;
}

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No headless Chromium/Edge/Chrome executable found.');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

async function waitForHttpReady(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for HTTP server at ${url}`);
}

function startVitePreview(port) {
  const viteBin = path.join(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  assert.ok(fs.existsSync(viteBin), `vite.js not found at ${viteBin}`);
  return spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: PROJECT_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
}

function launchHeadlessBrowser(browserExe, userDataDir) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      browserExe,
      [
        '--headless=new',
        '--window-size=1280,720',
        '--disable-gpu-sandbox',
        '--no-sandbox',
        '--enable-webgl',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--safebrowsing-disable-download-protection',
        '--disable-features=SafeBrowsing,SafeBrowsingForTrustedSources',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let stderrBuf = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out launching headless browser. stderr:\n${stderrBuf}`));
    }, 15000);

    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString();
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve({ proc, browserWsUrl: match[1] });
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Browser exited early with code ${code}. stderr:\n${stderrBuf}`));
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();

    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve(), { once: true });
      this.ws.addEventListener('error', (err) => reject(err), { once: true });
    });

    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`CDP ${entry.method} error: ${JSON.stringify(msg.error)}`));
          } else {
            entry.resolve(msg.result);
          }
        }
      } else if (msg.method) {
        const cbs = this.listeners.get(msg.method);
        if (cbs) {
          for (const cb of cbs) cb(msg.params);
        }
      }
    });
  }

  on(method, cb) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(cb);
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function attachErrorCollectors(pageCdp, bucket) {
  pageCdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') {
      const text = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      bucket.consoleErrors.push(text);
    }
  });
  pageCdp.on('Runtime.exceptionThrown', (params) => {
    const desc =
      params.exceptionDetails?.exception?.description ||
      params.exceptionDetails?.text ||
      'Unknown runtime exception';
    bucket.pageErrors.push(desc);
  });
  pageCdp.on('Log.entryAdded', (params) => {
    if (params.entry?.level === 'error') {
      bucket.consoleErrors.push(`${params.entry.text || 'Log error'} (${params.entry.url || 'no-url'})`);
    }
  });
  pageCdp.on('Network.requestWillBeSent', (params) => {
    if (params.requestId && params.request?.url) {
      bucket.requestUrls.set(params.requestId, params.request.url);
    }
  });
  pageCdp.on('Network.responseReceived', (params) => {
    const res = params.response;
    if (!res) return;
    try {
      const pathname = new URL(res.url).pathname;
      if (pathname.startsWith('/textures/')) {
        bucket.textureResponses.set(pathname, res.status);
      }
    } catch {
      // ignore data/blob URLs
    }
    if (res.status >= 400) {
      bucket.httpErrors.push(`${res.status} ${res.url}`);
    }
  });
  pageCdp.on('Network.loadingFailed', (params) => {
    const url = bucket.requestUrls.get(params.requestId) || 'unknown-url';
    if (!params.canceled && !url.startsWith('blob:')) {
      bucket.failedNetworkRequests.push(`${params.errorText || 'load-failed'} ${url}`);
    }
  });

  await pageCdp.send('Runtime.enable');
  await pageCdp.send('Page.enable');
  await pageCdp.send('Log.enable');
  await pageCdp.send('Network.enable');
}

async function waitForAppReady(pageCdp) {
  await pageCdp.eval(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 20000;
    const poll = () => {
      const app = window.__FIGHTER_APP__;
      if (app && app.activeJet && app.world && app.weaponSystem && app.aiPilotManager && app.matchController) {
        const readyPromise = app.texturePack?.whenReady ? app.texturePack.whenReady() : Promise.resolve(app.texturePack);
        Promise.resolve(readyPromise).then(() => resolve(true), reject);
      } else if (Date.now() > deadline) {
        reject(new Error('Timed out waiting for window.__FIGHTER_APP__'));
      } else {
        setTimeout(poll, 50);
      }
    };
    poll();
  })`);
}

async function waitForFileDownload(downloadDir, filename, pageCdp, selector, downloadEvents, timeoutMs = 45000) {
  const targetPath = path.join(downloadDir, filename);
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
  const evStart = downloadEvents.length;

  const statusAfterClick = await pageCdp.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return 'MISSING_SELECTOR';
    el.click();
    return document.getElementById('export-status-box')?.textContent || 'NO_STATUS';
  })()`);

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(targetPath)) {
      const crdownload = `${targetPath}.crdownload`;
      if (!fs.existsSync(crdownload)) {
        const stat = fs.statSync(targetPath);
        if (stat.size > 0) {
          await new Promise((r) => setTimeout(r, 120));
          const content = fs.readFileSync(targetPath, 'utf8');
          if (content.length > 0) {
            return { path: targetPath, bytes: Buffer.byteLength(content, 'utf8'), content, statusAfterClick };
          }
        }
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  const dirFiles = fs.readdirSync(downloadDir);
  throw new Error(
    `Timed out waiting for downloaded file: ${filename} (statusBox="${statusAfterClick}", downloadDirFiles=${JSON.stringify(dirFiles)}, events=${JSON.stringify(downloadEvents.slice(evStart))})`
  );
}

function validateDownloadedObj(filename, content) {
  assert.ok(content.length > 100, `${filename}: downloaded OBJ is too small (${content.length} chars)`);
  assert.ok(
    content.includes('# Exported from Fighter Jet Open World'),
    `${filename}: missing standard export header`
  );
  assert.ok(/(?:^|\r?\n)o\s+/.test(content), `${filename}: missing 'o ' object record`);
  assert.ok(/(?:^|\r?\n)v\s+/.test(content), `${filename}: missing 'v ' vertex record`);
  assert.ok(/(?:^|\r?\n)vn\s+/.test(content), `${filename}: missing 'vn ' normal record`);
  assert.ok(/(?:^|\r?\n)f\s+/.test(content), `${filename}: missing 'f ' face record`);
  assert.equal(/\b(NaN|Infinity|-Infinity)\b/i.test(content), false, `${filename}: contains NaN/Infinity`);
}

async function saveScreenshot(pageCdp, filename) {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const { data } = await pageCdp.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
  });
  const outPath = path.join(ARTIFACT_DIR, filename);
  fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
  return outPath;
}

async function waitFrames(pageCdp, count = 6) {
  await pageCdp.eval(`new Promise((resolve) => {
    let n = ${count};
    const tick = () => {
      if (--n <= 0) resolve(true);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })`);
}

async function run() {
  // 0. Static docs/ & dist/ relative path and texture completeness checks
  const docsAssets = validateStaticBuildDir('docs');
  const distAssets = validateStaticBuildDir('dist');

  const browserExe = findBrowserExecutable();
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}/`;

  const scratchParent = fs.existsSync(ARTIFACT_DIR)
    ? path.join(ARTIFACT_DIR, 'scratch')
    : os.tmpdir();
  fs.mkdirSync(scratchParent, { recursive: true });
  const tempRoot = fs.mkdtempSync(path.join(scratchParent, 'fjw-runtime-'));
  const userDataDir = path.join(tempRoot, 'profile');
  const downloadDir = path.join(tempRoot, 'downloads');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(downloadDir, { recursive: true });

  let viteProc = null;
  let browserProc = null;
  let browserCdp = null;
  let pageCdp = null;
  let mobilePageCdp = null;

  const netBucket = {
    consoleErrors: [],
    pageErrors: [],
    httpErrors: [],
    textureResponses: new Map(),
    requestUrls: new Map(),
    failedNetworkRequests: [],
  };

  try {
    viteProc = startVitePreview(port);
    await waitForHttpReady(baseUrl, 15000);

    const launched = await launchHeadlessBrowser(browserExe, userDataDir);
    browserProc = launched.proc;

    browserCdp = new CdpClient(launched.browserWsUrl);
    await browserCdp.ready;

    const downloadEvents = [];
    browserCdp.on('Browser.downloadWillBegin', (p) => {
      downloadEvents.push(`begin:${p.suggestedFilename}`);
    });
    browserCdp.on('Browser.downloadProgress', (p) => {
      downloadEvents.push(`progress:${p.state}:${p.receivedBytes}/${p.totalBytes}`);
    });
    await browserCdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadDir,
      eventsEnabled: true,
    });

    const cdpUrl = new URL(launched.browserWsUrl);
    const targetsRes = await fetch(`http://127.0.0.1:${cdpUrl.port}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === 'page');
    assert.ok(pageTarget?.webSocketDebuggerUrl, 'No page target found in headless browser');

    pageCdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await pageCdp.ready;
    await attachErrorCollectors(pageCdp, netBucket);

    await pageCdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await pageCdp.send('Page.navigate', { url: baseUrl });
    await waitForAppReady(pageCdp);
    await waitFrames(pageCdp, 6);

    const screenshots = [];

    // 1. Verify Loader / Pre-Flight Hangar Screen (1280x720)
    const loaderCheck = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const overlay = document.getElementById('game-loader-overlay');
      const studio = document.getElementById('studio-panel');
      const btnLaunch = document.getElementById('btn-launch-game');
      const rLaunch = btnLaunch?.getBoundingClientRect();
      return {
        loaderVisible: app.hud.isLoaderVisible(),
        hasReadyClass: Boolean(overlay?.classList.contains('is-ready')),
        progressPct: document.getElementById('loader-progress-pct')?.textContent,
        studioCollapsed: Boolean(studio?.classList.contains('collapsed')),
        timeRemaining: app.matchController.timeRemaining,
        activeJetId: app.activeJetId,
        deviceMode: app.input.getDeviceMode(),
        bodyDesktop: document.body.classList.contains('mode-desktop'),
        bodyMobile: document.body.classList.contains('mode-mobile'),
        launchBtnVisible: Boolean(rLaunch && rLaunch.width > 80 && rLaunch.height > 30),
      };
    })()`);

    assert.equal(loaderCheck.loaderVisible, true, 'Loader overlay should be visible on startup');
    assert.equal(loaderCheck.hasReadyClass, true, 'Loader should reach is-ready state after textures load');
    assert.equal(loaderCheck.progressPct, '100%');
    assert.equal(loaderCheck.studioCollapsed, true, 'Studio drawer must start collapsed by default');
    assert.equal(loaderCheck.timeRemaining, 300, 'Match timer must remain paused at 300s while loader is open');
    assert.equal(loaderCheck.deviceMode, 'desktop');
    assert.equal(loaderCheck.bodyDesktop, true);
    assert.equal(loaderCheck.bodyMobile, false);
    assert.equal(loaderCheck.launchBtnVisible, true, '#btn-launch-game must be visibly rendered');

    // Verify jet selection on loader works (Su-57 -> back to F-22A)
    await pageCdp.eval(`document.querySelector('[data-loader-jet="su57-strike"]')?.click()`);
    await waitFrames(pageCdp, 2);
    assert.equal(await pageCdp.eval(`window.__FIGHTER_APP__.activeJetId`), 'su57-strike');
    assert.equal(
      await pageCdp.eval(`document.querySelector('[data-loader-jet="su57-strike"]')?.classList.contains('active')`),
      true
    );

    await pageCdp.eval(`document.querySelector('[data-loader-jet="f22-raptor"]')?.click()`);
    await waitFrames(pageCdp, 2);
    assert.equal(await pageCdp.eval(`window.__FIGHTER_APP__.activeJetId`), 'f22-raptor');

    screenshots.push({
      path: await saveScreenshot(pageCdp, 'loader_preflight_hangar.png'),
      note: 'Pre-flight sortie loader and squadron selector (1280x720)',
    });

    // Click #btn-launch-game -> enters active 10v10 combat with Studio collapsed!
    await pageCdp.eval(`document.getElementById('btn-launch-game')?.click()`);
    await waitFrames(pageCdp, 4);

    const postLaunch = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const mobileCtrl = document.getElementById('mobile-controls');
      const controlsStrip = document.getElementById('controls-strip');
      const mobileDisplay = mobileCtrl ? getComputedStyle(mobileCtrl).display : null;
      const stripRect = controlsStrip?.getBoundingClientRect();
      return {
        loaderVisible: app.hud.isLoaderVisible(),
        studioCollapsed: Boolean(document.getElementById('studio-panel')?.classList.contains('collapsed')),
        mode: app.cameraRig.getMode(),
        phase: app.matchController.phase,
        mobileDisplay,
        controlsVisible: Boolean(stripRect && stripRect.width > 100 && stripRect.height > 10),
        playerMissiles: app.matchController.playerMissiles,
        playerFlares: app.matchController.playerFlares,
      };
    })()`);

    assert.equal(postLaunch.loaderVisible, false, 'Loader overlay should hide after clicking #btn-launch-game');
    assert.equal(postLaunch.studioCollapsed, true, 'Studio drawer must stay collapsed on launching game');
    assert.equal(postLaunch.mode, 'chase');
    assert.equal(postLaunch.phase, 'active');
    assert.equal(postLaunch.mobileDisplay, 'none', '#mobile-controls must be hidden in Desktop 1280x720 mode');
    assert.equal(postLaunch.controlsVisible, true, '#controls-strip must be visible in Desktop 1280x720 mode');
    assert.equal(postLaunch.playerMissiles, 6);
    assert.equal(postLaunch.playerFlares, 6);

    // 2. Verify WebGL Canvas renders a non-blank 3D scene
    const canvasInfo = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const canvas = app.renderer.domElement;
      app.renderer.render(app.scene, app.camera);
      const gl = app.renderer.getContext();
      const w = canvas.width;
      const h = canvas.height;
      const colorSet = new Set();
      let nonBlack = 0;
      const pixel = new Uint8Array(4);
      for (let gx = 1; gx <= 12; gx++) {
        for (let gy = 1; gy <= 12; gy++) {
          const px = Math.floor((gx / 13) * w);
          const py = Math.floor((gy / 13) * h);
          gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          if (pixel[0] > 5 || pixel[1] > 5 || pixel[2] > 5) nonBlack++;
          colorSet.add((pixel[0] >> 3) + ',' + (pixel[1] >> 3) + ',' + (pixel[2] >> 3));
        }
      }
      return { width: w, height: h, nonBlack, distinctBuckets: colorSet.size };
    })()`);

    assert.ok(canvasInfo.width >= 1000 && canvasInfo.height >= 600, `Unexpected canvas size ${canvasInfo.width}x${canvasInfo.height}`);
    assert.ok(canvasInfo.nonBlack > 100, `Canvas appears blank (nonBlack=${canvasInfo.nonBlack})`);
    assert.ok(canvasInfo.distinctBuckets >= 5, `Canvas lacks color variation (buckets=${canvasInfo.distinctBuckets})`);

    // 3. Verify all 9 Nano Banana PNG textures loaded HTTP 200 and bound cleanly
    for (const texFile of EXPECTED_TEXTURES) {
      const texPath = `/textures/${texFile}`;
      assert.equal(
        netBucket.textureResponses.get(texPath),
        200,
        `Expected HTTP 200 for ${texPath}, got ${netBucket.textureResponses.get(texPath)}`
      );
    }

    const textureBindInfo = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const pack = app.texturePack;
      const keys = [
        'oceanNormal', 'oceanDiffuse', 'terrainAlbedo', 'shipDeck', 'jetStealth',
        'runwayAsphalt', 'rockCliff', 'cityFacade', 'smokeFirePuff',
      ];
      const texReady = keys.every((k) => {
        const t = pack?.[k];
        return Boolean(t && t.userData?.loaded && t.image && t.image.width > 0 && t.image.height > 0);
      });
      let shipTexturedMeshes = 0;
      for (const grp of (app.world.shipGroups || [])) {
        grp.traverse((node) => {
          if (node.isMesh && !node.userData?.skipShipTexture && node.material?.map) {
            shipTexturedMeshes += 1;
          }
        });
      }
      let jetTexturedMeshes = 0;
      app.activeJet?.exportGroup?.traverse((node) => {
        if (node.isMesh && node.material?.map && node.material?.name) {
          jetTexturedMeshes += 1;
        }
      });
      return {
        packLoaded: Boolean(pack?.loaded),
        texReady,
        oceanMap: Boolean(app.world.oceanMesh?.material?.map),
        oceanNormal: Boolean(app.world.oceanMesh?.material?.normalMap),
        terrainMap: Boolean(app.world.terrainMesh?.material?.map),
        terrainBump: Boolean(app.world.terrainMesh?.material?.bumpMap),
        runwayMap: Boolean(app.world.runwayMesh?.material?.map),
        cityMap: Boolean(app.world.cityMesh?.material?.map),
        smokeTextureBound: Boolean(app.weaponSystem?.smokeTexture),
        envMapBound: Boolean(app.scene?.environment),
        shipTexturedMeshes,
        jetTexturedMeshes,
      };
    })()`);

    assert.equal(textureBindInfo.packLoaded, true, 'texturePack.loaded must be true');
    assert.equal(textureBindInfo.texReady, true, 'All 9 Nano Banana textures must load with dimensions > 0');
    assert.equal(textureBindInfo.oceanMap && textureBindInfo.oceanNormal, true, 'Ocean diffuse/normal maps not bound');
    assert.equal(textureBindInfo.terrainMap && textureBindInfo.terrainBump, true, 'Terrain albedo/rockCliff bump maps not bound');
    assert.equal(textureBindInfo.runwayMap, true, 'Runway asphalt texture not bound');
    assert.equal(textureBindInfo.cityMap, true, 'City facade texture not bound');
    assert.equal(textureBindInfo.smokeTextureBound, true, 'Smoke/fire sprite texture not bound to WeaponSystem');
    assert.equal(textureBindInfo.envMapBound, true, 'PMREM sky environment map not bound to scene.environment');
    assert.ok(textureBindInfo.shipTexturedMeshes > 0, 'Ship deck/hull textures not bound');
    assert.ok(textureBindInfo.jetTexturedMeshes > 0, 'Jet stealth textures not bound');

    // 4. Verify 10v10 AI Spread, Blue vs Red Liveries, Live Countdown, IFF & Off-Screen Arrow
    const initialSquadInfo = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const counts = app.aiPilotManager.getTeamCounts();
      const jets = app.aiPilotManager.jets;
      const sectors = [...new Set(jets.map((j) => j.sector).filter(Boolean))];
      let maxOriginDist = 0;
      let minPairDist = Infinity;
      for (let i = 0; i < jets.length; i++) {
        maxOriginDist = Math.max(maxOriginDist, Math.hypot(jets[i].position.x, jets[i].position.z));
        for (let k = i + 1; k < jets.length; k++) {
          minPairDist = Math.min(minPairDist, jets[i].position.distanceTo(jets[k].position));
        }
      }
      const getMeshColors = (jetRoot) => {
        const set = new Set();
        jetRoot?.traverse((c) => {
          if (c.isMesh && c.material?.color) set.add(c.material.color.getHexString());
        });
        return [...set].sort();
      };
      const blueAiJet = jets.find((j) => j.team === 'blue');
      const redAiJet = jets.find((j) => j.team === 'red');
      return {
        counts,
        sectorCount: sectors.length,
        maxOriginDist,
        minPairDist,
        blueColors: getMeshColors(blueAiJet?.model?.exportGroup),
        redColors: getMeshColors(redAiJet?.model?.exportGroup),
        playerColors: getMeshColors(app.activeJet?.exportGroup),
        timeRemaining: app.matchController.timeRemaining,
        positions: jets.map((j) => ({ id: j.id, x: j.position.x, y: j.position.y, z: j.position.z })),
      };
    })()`);

    assert.deepEqual(
      initialSquadInfo.counts,
      { blueAi: 9, blueTotal: 10, redAi: 10, redTotal: 10, totalAi: 19 },
      `Expected 9 Blue AI + Player vs 10 Red AI (20 jets), got ${JSON.stringify(initialSquadInfo.counts)}`
    );
    assert.ok(initialSquadInfo.sectorCount >= 4, `Expected AI spread across >= 4 sectors, got ${initialSquadInfo.sectorCount}`);
    assert.ok(initialSquadInfo.maxOriginDist >= 900, `Expected AI spread across map, maxOriginDist=${initialSquadInfo.maxOriginDist}`);
    assert.ok(initialSquadInfo.minPairDist >= 80, `AI jets clumped too closely (minPairDist=${initialSquadInfo.minPairDist.toFixed(1)}m)`);
    assert.notDeepEqual(initialSquadInfo.blueColors, initialSquadInfo.redColors, 'Blue and Red AI jets must have distinct liveries');
    assert.notDeepEqual(initialSquadInfo.playerColors, initialSquadInfo.redColors, 'Player jet and Red AI jets must have distinct liveries');

    await waitFrames(pageCdp, 5);
    const afterFrames = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      return {
        timeRemaining: app.matchController.timeRemaining,
        positions: app.aiPilotManager.jets.map((j) => ({ id: j.id, x: j.position.x, y: j.position.y, z: j.position.z })),
      };
    })()`);

    assert.ok(
      initialSquadInfo.timeRemaining - afterFrames.timeRemaining >= 0.1,
      `Match timer did not count down after launching (${initialSquadInfo.timeRemaining} -> ${afterFrames.timeRemaining})`
    );
    let movedJets = 0;
    for (let i = 0; i < initialSquadInfo.positions.length; i++) {
      const a = initialSquadInfo.positions[i];
      const b = afterFrames.positions[i];
      if (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 1.0) movedJets += 1;
    }
    assert.ok(movedJets >= 15, `Expected AI jets flying in 10v10 battle, only ${movedJets}/19 moved`);

    // 5. Verify IFF Markers, Off-Screen Arrow, Flares (KeyX), Missiles (KeyF), Gun (KeyG),
    //    5x20 HP Hits -> BOOM + Hitmarker + Hit Banner + Perfect Shot Cam + Score + Rematch
    await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      app.resetMatch(true);

      window.__VERIFIER_STEP__ = (ticks = 1, stepDt = 0.05, keepLockedTarget = false) => {
        const controls = { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, airbrake: false, fireMissile: false, fireGun: false, flare: false };
        for (let t = 0; t < ticks; t++) {
          const target = app.aiPilotManager.jetsById.get('red-1');
          const ally = app.aiPilotManager.jetsById.get('blue-1');
          const wingRed = app.aiPilotManager.jetsById.get('red-2');
          if (keepLockedTarget && target && target.alive) {
            target.quaternion.set(0, 0, 0, 1);
            target.speed = 155;
            target.velocity.set(0, 0, -155);
            target.position.y = Math.max(300, target.position.y);
            target.model.root.position.copy(target.position);
            target.model.root.quaternion.copy(target.quaternion);
            if (ally && ally.alive) {
              ally.quaternion.set(0, 0, 0, 1);
              ally.speed = 155;
              ally.velocity.set(0, 0, -155);
              ally.position.set(target.position.x - 58, target.position.y + 8, target.position.z - 30);
              ally.model.root.position.copy(ally.position);
              ally.model.root.quaternion.copy(ally.quaternion);
            }
            if (wingRed && wingRed.alive) {
              wingRed.quaternion.set(0, 0, 0, 1);
              wingRed.speed = 155;
              wingRed.velocity.set(0, 0, -155);
              wingRed.position.set(target.position.x + 125, target.position.y + 18, target.position.z - 90);
              wingRed.model.root.position.copy(wingRed.position);
              wingRed.model.root.quaternion.copy(wingRed.quaternion);
            }
            app.physics.reset({
              position: { x: target.position.x, y: target.position.y, z: target.position.z + 215 },
              heading: 0,
              speed: 175,
            });
          }
          const matchActive = app.matchController.phase === 'active';
          const playerAlive = app.matchController.playerAlive;
          let flightState = app.lastFlightState;
          if (playerAlive) {
            flightState = app.physics.update(stepDt, controls, app.activeJet?.controlSurfaces);
            app.lastFlightState = flightState;
          }
          if (app.activeJet?.root && flightState) {
            app.activeJet.root.visible = playerAlive;
            app.activeJet.root.position.copy(flightState.position);
            app.activeJet.root.quaternion.copy(flightState.quaternion);
          }
          app.matchController.update(stepDt);
          if (matchActive && playerAlive && flightState?.position && flightState?.quaternion) {
            app._lockedTarget = app.aiPilotManager.findBestPlayerTarget(flightState.position, flightState.quaternion, 2200, stepDt);
          } else {
            app._lockedTarget = null;
          }
          const playerCallsign = app.activeJet?.meta?.code || 'APEX-01';
          const aiSnapshot = app.aiPilotManager.update(stepDt, {
            playerState: flightState,
            playerAlive,
            playerCallsign,
            weaponSystem: app.weaponSystem,
            combatActive: matchActive,
          });
          const playerTarget = matchActive ? app.matchController.getPlayerTarget(flightState, playerCallsign) : null;
          const combatTargets = playerTarget ? [...app.aiPilotManager.jets, playerTarget] : app.aiPilotManager.jets;
          app.weaponSystem.update(stepDt, combatTargets, app.world.getHeightAt);

          const pendingShot = app.matchController.consumePerfectShotEvent?.();
          if (pendingShot) {
            app._handlePerfectShot(pendingShot);
          }

          app.cameraRig.update(stepDt, flightState, app.activeJet?.root);
          const combatState = app.getCombatState(aiSnapshot, controls, false, flightState);
          app.hud.update(flightState, { skyRings: app.world.skyRings, landmarks: app.world.landmarks, worldRadius: 2350 });
          app.hud.updateCombat(combatState, app.camera);
        }
      };

      // First verify off-screen arrow by placing all Red jets behind the player briefly
      app.physics.reset({ position: { x: 0, y: 320, z: -240 }, heading: 0, speed: 175 });
      for (const j of app.aiPilotManager.jets) {
        if (j.team === 'red') {
          j.position.set(220, 320, 120);
          j.model.root.position.copy(j.position);
        }
      }
      app.cameraRig._needsSnap = true;
      window.__VERIFIER_STEP__(2, 0.05, false);
    })()`);
    await waitFrames(pageCdp, 1);

    const offscreenCheck = await pageCdp.eval(`(() => {
      const arrow = document.getElementById('hud-offscreen-arrow');
      return {
        visible: Boolean(arrow && !arrow.classList.contains('hidden')),
        meta: document.getElementById('hud-offscreen-meta')?.textContent || '',
      };
    })()`);
    assert.equal(offscreenCheck.visible, true, '#hud-offscreen-arrow must appear when enemies are off-screen');

    // Now test Flare deployment (KeyX) & incoming missile decoy spoofing
    const flareTest = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const pPos = app.lastFlightState.position.clone();
      const playerTarget = app.matchController.getPlayerTarget(app.lastFlightState, 'APEX-01');
      // Spawn an incoming enemy missile 165m behind/ahead closing in on player
      const incomingOrigin = pPos.clone().add({ x: 0, y: 8, z: -140 });
      const q = app.lastFlightState.quaternion.clone();
      const m = app.weaponSystem.fireMissile({
        shooterId: 'red-2',
        shooterCallsign: 'CRIMSON-2',
        team: 'red',
        shooterTeam: 'red',
        origin: incomingOrigin,
        quaternion: q,
        initialSpeed: 210,
        target: playerTarget,
        targetId: 'player',
        wasLocked: true,
        damage: 20,
      });

      const flaresBefore = app.matchController.playerFlares;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', code: 'KeyX', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'x', code: 'KeyX', bubbles: true }));
      window.__VERIFIER_STEP__(6, 0.05, false);
      return {
        flaresBefore,
        flaresAfter: app.matchController.playerFlares,
        activeFlares: app.weaponSystem.flares.length,
        hudFlareCount: document.getElementById('hud-flare-count')?.textContent,
        missileDecoyed: Boolean(m && (!m.alive || m.spoofed || m.targetId !== 'player')),
      };
    })()`);
    assert.equal(flareTest.flaresBefore, 6);
    assert.equal(flareTest.flaresAfter, 5, 'KeyX failed to decrement player flares');
    assert.ok(flareTest.activeFlares >= 6, 'KeyX failed to spawn 6 countermeasure flare decoys');
    assert.equal(flareTest.hudFlareCount, '5/6', 'HUD flare count did not update to 5/6');
    assert.equal(flareTest.missileDecoyed, true, 'Deployed flares failed to decoy incoming enemy missile');

    // Stage clean Blue + Red squadrons in forward view for lock-on, 5-hit BOOM, Perfect Shot Cam & IFF check
    await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      app.resetMatch(true);
      const target = app.aiPilotManager.jetsById.get('red-1');
      const ally = app.aiPilotManager.jetsById.get('blue-1');
      const red2 = app.aiPilotManager.jetsById.get('red-2');
      for (const j of app.aiPilotManager.jets) {
        j.missileCooldown = 999;
        if (j.id !== 'red-1' && j.id !== 'blue-1' && j.id !== 'red-2') {
          j.position.set(1400, 380, -1400);
        }
      }
      target.alive = true;
      target.hp = 100;
      target.flareCooldown = 999;
      target.position.set(0, 320, -450);
      target.quaternion.set(0, 0, 0, 1);
      target.speed = 155;
      target.velocity.set(0, 0, -155);
      target.model.root.position.copy(target.position);
      target.model.root.quaternion.copy(target.quaternion);

      if (ally) {
        ally.alive = true;
        ally.position.set(-48, 326, -430);
        ally.quaternion.set(0, 0, 0, 1);
        ally.speed = 155;
        ally.velocity.set(0, 0, -155);
        ally.model.root.position.copy(ally.position);
        ally.model.root.quaternion.copy(ally.quaternion);
      }
      if (red2) {
        red2.alive = true;
        red2.flareCooldown = 999;
        red2.position.set(125, 338, -540);
        red2.quaternion.set(0, 0, 0, 1);
        red2.speed = 155;
        red2.velocity.set(0, 0, -155);
        red2.model.root.position.copy(red2.position);
        red2.model.root.quaternion.copy(red2.quaternion);
      }

      app.physics.reset({
        position: { x: 0, y: 320, z: -235 },
        heading: 0,
        speed: 175,
      });
      app.lastFlightState = app.physics.update(
        0.016,
        { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, airbrake: false },
        app.activeJet?.controlSurfaces
      );
      app.cameraRig._needsSnap = true;
      window.__VERIFIER_STEP__(20, 0.05, true);
    })()`);
    await waitFrames(pageCdp, 1);

    const iffAndLock = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const visibleIff = Array.from(document.querySelectorAll('#hud-iff-layer .iff-marker'))
        .filter((el) => el.style.display !== 'none');
      return {
        locked: Boolean(app._lockedTarget?.locked),
        targetId: app._lockedTarget?.id ?? null,
        bracketVisible: !document.getElementById('hud-target-bracket')?.classList.contains('hidden'),
        iffAllyCount: visibleIff.filter((el) => el.classList.contains('iff-blue')).length,
        iffEnemyCount: visibleIff.filter((el) => el.classList.contains('iff-red')).length,
      };
    })()`);

    assert.equal(iffAndLock.targetId, 'red-1', 'Failed to acquire target lock onto red-1');
    assert.equal(iffAndLock.locked, true, 'Expected full lock onto red-1');
    assert.equal(iffAndLock.bracketVisible, true, 'Target lock bracket SVG must be visible in HUD');
    assert.ok(iffAndLock.iffAllyCount >= 1, 'Expected Blue ALLY IFF marker in HUD');
    assert.ok(iffAndLock.iffEnemyCount >= 1, 'Expected Red enemy IFF marker in HUD');

    // Fire Missile #1 via real KeyF
    const launch1 = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'f', code: 'KeyF', bubbles: true }));
      const active = app.weaponSystem.getActiveMissiles().filter((m) => m.shooterId === 'player');
      return {
        activeCount: active.length,
        targetId: active[0]?.targetId,
        wasLocked: Boolean(active[0]?.wasLocked),
        stock: app.matchController.playerMissiles,
      };
    })()`);
    assert.ok(launch1.activeCount >= 1, 'KeyF failed to spawn player missile');
    assert.equal(launch1.targetId, 'red-1');
    assert.equal(launch1.wasLocked, true);
    assert.equal(launch1.stock, 5, 'Player missile stock did not decrement from 6 to 5 on KeyF');

    let combatScreenshotPath = null;
    let explosionObserved = false;
    let hitmarkerObserved = false;
    let hitBannerObserved = false;
    let perfectShotObserved = false;
    const observedTargetHps = new Set([100]);
    let missilesLaunched = 1;

    for (let step = 0; step < 140; step++) {
      const s = await pageCdp.eval(`(() => {
        const app = window.__FIGHTER_APP__;
        const target = app.aiPilotManager.jetsById.get('red-1');
        window.__VERIFIER_STEP__(2, 0.05, true);
        let fired = false;
        if (target.alive && ${missilesLaunched} < 7 && app.matchController.canPlayerFireMissile()) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', bubbles: true }));
          window.dispatchEvent(new KeyboardEvent('keyup', { key: 'f', code: 'KeyF', bubbles: true }));
          fired = true;
        }
        const hm = document.getElementById('hud-hitmarker');
        const banner = document.getElementById('hud-combat-banner');
        return {
          fired,
          explosionsCount: app.weaponSystem.explosions.length,
          targetAlive: target.alive,
          targetHp: target.hp,
          blueScore: app.matchController.blueScore,
          playerKills: app.matchController.playerKills,
          playerHitsLanded: app.matchController.playerHitsLanded,
          hudBlueScore: document.getElementById('hud-score-blue')?.textContent,
          hudKillFeedRows: document.querySelectorAll('#hud-kill-feed .kill-feed-row').length,
          hitmarkerActive: Boolean(hm?.classList.contains('active')),
          bannerVisible: Boolean(banner && !banner.classList.contains('hidden')),
          bannerText: banner?.textContent || '',
          perfectShotActive: Boolean(app.cameraRig.isPerfectShotActive?.()),
        };
      })()`);

      if (s.fired) missilesLaunched += 1;
      if (s.explosionsCount > 0) explosionObserved = true;
      if (s.hitmarkerActive) hitmarkerObserved = true;
      if (s.bannerVisible && s.bannerText.length > 0) hitBannerObserved = true;
      if (s.perfectShotActive) perfectShotObserved = true;
      observedTargetHps.add(s.targetHp);

      if (!combatScreenshotPath && s.targetAlive && s.targetHp <= 80 && s.explosionsCount > 0 && s.bannerVisible) {
        await waitFrames(pageCdp, 1);
        combatScreenshotPath = await saveScreenshot(pageCdp, 'combat_10v10_flight.png');
        screenshots.push({
          path: combatScreenshotPath,
          note: 'Live 10v10 combat, Blue/Red IFF, hit BOOM, and banner',
        });
      }

      if (!s.targetAlive && s.targetHp === 0 && s.blueScore >= 1) {
        await waitFrames(pageCdp, 1);
        if (!combatScreenshotPath) {
          combatScreenshotPath = await saveScreenshot(pageCdp, 'combat_10v10_flight.png');
          screenshots.push({
            path: combatScreenshotPath,
            note: 'Live 10v10 combat, Blue/Red IFF, BOOM, and hit banner',
          });
        }
        assert.ok(s.playerKills >= 1, 'playerKills did not increment on enemy defeat');
        assert.ok(s.playerHitsLanded >= 5, `Expected >= 5 missile hits landed, got ${s.playerHitsLanded}`);
        assert.ok(Number(s.hudBlueScore) >= 1, `HUD blue score did not update: ${s.hudBlueScore}`);
        assert.ok(s.hudKillFeedRows >= 1, 'Kill feed did not render defeat entry');
        break;
      }
    }

    assert.equal(explosionObserved, true, 'BOOM explosion effect was not observed');
    assert.equal(hitmarkerObserved, true, '#hud-hitmarker did not flash on hit');
    assert.equal(hitBannerObserved, true, '#hud-combat-banner did not display clear hit/kill text');
    assert.equal(perfectShotObserved, true, 'Perfect Shot camera did not trigger on locked hit/kill');
    assert.ok(
      observedTargetHps.has(0) && observedTargetHps.size >= 4,
      `Expected progressive 20-dmg hits to 0 HP, observed HP steps: ${Array.from(observedTargetHps).join(', ')}`
    );

    // Step 3.8s for destroyed red-1 AI jet to respawn at 100 HP
    await pageCdp.eval(`window.__VERIFIER_STEP__(78, 0.05, false)`);
    await waitFrames(pageCdp, 1);
    const respawnState = await pageCdp.eval(`(() => {
      const t = window.__FIGHTER_APP__.aiPilotManager.jetsById.get('red-1');
      return { alive: t.alive, hp: t.hp };
    })()`);
    assert.equal(respawnState.alive, true, 'Destroyed AI jet red-1 did not respawn');
    assert.equal(respawnState.hp, 100, 'Respawned AI jet red-1 should have 100 HP');

    // Verify autocannon firing via KeyG
    await pageCdp.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', bubbles: true }))`);
    await waitFrames(pageCdp, 2);
    const gunAfter = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const res = {
        bullets: app.weaponSystem.bullets.length,
        gunHeat: app.matchController.gunHeat,
      };
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'g', code: 'KeyG', bubbles: true }));
      return res;
    })()`);
    assert.ok(gunAfter.gunHeat > 0 || gunAfter.bullets > 0, 'KeyG failed to fire autocannon');

    // Verify player 5-missile-hit armor degradation -> explosion + respawn
    const playerHitInfo = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const mc = app.matchController;
      mc.playerAlive = true;
      mc.playerHp = mc.playerMaxHp;
      mc.playerRespawnTimer = 0;
      const pPos = app.lastFlightState.position.clone();
      const hits = [];
      for (let h = 1; h <= 5; h++) {
        mc.handleWeaponHit({
          type: 'missile',
          damage: 20,
          targetId: 'player',
          shooterId: 'red-2',
          shooterCallsign: 'CRIMSON-2',
          team: 'red',
          position: pPos,
        });
        hits.push(mc.playerHp);
      }
      window.__VERIFIER_STEP__(1, 0.05, false);
      return {
        hits,
        playerAlive: mc.playerAlive,
        playerDeaths: mc.playerDeaths,
        redScore: mc.redScore,
        respawnAlertVisible: !document.getElementById('hud-respawn-alert')?.classList.contains('hidden'),
      };
    })()`);
    assert.deepEqual(playerHitInfo.hits, [80, 60, 40, 20, 0], 'Player 5-missile-hit HP progression mismatch');
    assert.equal(playerHitInfo.playerAlive, false);
    assert.equal(playerHitInfo.playerDeaths, 1);
    assert.ok(playerHitInfo.redScore >= 1);
    assert.equal(playerHitInfo.respawnAlertVisible, true);

    await pageCdp.eval(`window.__VERIFIER_STEP__(65, 0.05, false)`);
    await waitFrames(pageCdp, 1);
    const playerRespawned = await pageCdp.eval(`(() => ({
      alive: window.__FIGHTER_APP__.matchController.playerAlive,
      hp: window.__FIGHTER_APP__.matchController.playerHp,
      hpText: document.getElementById('hud-hp-pct')?.textContent,
    }))()`);
    assert.equal(playerRespawned.alive, true);
    assert.equal(playerRespawned.hp, 100);
    assert.equal(playerRespawned.hpText, '100%');

    // 6. Verify 5-Minute Match End Winner Resolution + Rematch Full Reset (#btn-rematch)
    await pageCdp.eval(`window.__FIGHTER_APP__.matchController.timeRemaining = 0.04`);
    await waitFrames(pageCdp, 5);
    const matchEndState = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const mc = app.matchController;
      const modal = document.getElementById('match-result-modal');
      return {
        phase: mc.phase,
        winner: mc.winner,
        modalVisible: Boolean(modal && !modal.classList.contains('hidden')),
      };
    })()`);
    assert.equal(matchEndState.phase, 'finished');
    assert.ok(['blue', 'red', 'draw'].includes(matchEndState.winner));
    assert.equal(matchEndState.modalVisible, true);

    await pageCdp.eval(`document.getElementById('btn-rematch')?.click()`);
    await waitFrames(pageCdp, 4);
    const rematchState = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const mc = app.matchController;
      return {
        phase: mc.phase,
        winner: mc.winner,
        timeRemaining: mc.timeRemaining,
        blueScore: mc.blueScore,
        redScore: mc.redScore,
        playerKills: mc.playerKills,
        playerDeaths: mc.playerDeaths,
        playerHp: mc.playerHp,
        playerAlive: mc.playerAlive,
        playerMissiles: mc.playerMissiles,
        playerFlares: mc.playerFlares,
        modalHidden: Boolean(document.getElementById('match-result-modal')?.classList.contains('hidden')),
      };
    })()`);
    assert.equal(rematchState.modalHidden, true);
    assert.equal(rematchState.phase, 'active');
    assert.equal(rematchState.winner, null);
    assert.ok(rematchState.timeRemaining > 295 && rematchState.timeRemaining <= 300);
    assert.equal(rematchState.blueScore, 0);
    assert.equal(rematchState.redScore, 0);
    assert.equal(rematchState.playerMissiles, 6);
    assert.equal(rematchState.playerFlares, 6);

    // 7. Open Studio Drawer (#btn-toggle-studio), switch to Su-57 + Hangar, verify 1280x720 non-overlapping HUD
    await pageCdp.eval(`(() => {
      document.getElementById('btn-toggle-studio')?.click();
      document.querySelector('.jet-card[data-jet-id="su57-strike"]')?.click();
      document.getElementById('tab-mode-hangar')?.click();
    })()`);
    await waitFrames(pageCdp, 2);
    await new Promise((r) => setTimeout(r, 320));
    await pageCdp.eval(
      `window.__FIGHTER_APP__.hud.showToast('Hangar 3D Orbit Preview — Drag to Inspect Aircraft', 30000)`
    );
    await waitFrames(pageCdp, 1);

    const su57State = await pageCdp.eval(`(() => {
      const rect = (id) => {
        const r = document.getElementById(id)?.getBoundingClientRect();
        return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height } : null;
      };
      const disjoint = (a, b) => !a || !b || a.bottom <= b.top + 1 || a.top >= b.bottom - 1 || a.right <= b.left + 1 || a.left >= b.right - 1;
      const rInvert = rect('hud-flag-invert');
      const rCallsign = rect('hud-callsign');
      const rToggle = rect('btn-toggle-studio');
      const rStudio = rect('studio-panel');
      const rToast = rect('hud-toast');
      const rControls = rect('controls-strip');
      const rScoreboard = rect('hud-scoreboard');
      const rCombatPanel = rect('hud-combat-panel');
      const rRadar = rect('radar-canvas');
      return {
        activeJetId: window.__FIGHTER_APP__.activeJetId,
        mode: window.__FIGHTER_APP__.cameraRig.getMode(),
        studioCollapsed: Boolean(document.getElementById('studio-panel')?.classList.contains('collapsed')),
        rects: { rToast, rScoreboard, rCombatPanel, rControls, rRadar, rStudio, rToggle, rCallsign },
        topbarSingleRow: Boolean(rInvert && rCallsign && rInvert.top < rCallsign.bottom),
        drawerBelowTopbar: Boolean(rToggle && rStudio && rStudio.top >= rToggle.bottom - 1),
        toastDisjointControls: disjoint(rToast, rControls),
        scoreboardBelowTopbar: Boolean(rScoreboard && rCallsign && rScoreboard.top >= rCallsign.bottom),
        toastBelowScoreboard: Boolean(rToast && rScoreboard && rToast.top >= rScoreboard.bottom - 1),
        combatPanelDisjointStudio: disjoint(rCombatPanel, rStudio),
        combatPanelDisjointControls: disjoint(rCombatPanel, rControls),
        combatPanelDisjointRadar: disjoint(rCombatPanel, rRadar),
      };
    })()`);

    assert.equal(su57State.activeJetId, 'su57-strike');
    assert.equal(su57State.mode, 'hangar');
    assert.equal(su57State.studioCollapsed, false);
    assert.equal(su57State.topbarSingleRow, true, `Topbar wrapped: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.drawerBelowTopbar, true, `Studio drawer overlaps toggle btn: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.toastDisjointControls, true, `Toast overlaps controls: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.scoreboardBelowTopbar, true, `Scoreboard overlaps topbar: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.toastBelowScoreboard, true, `Toast overlaps scoreboard: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.combatPanelDisjointStudio, true, `Combat panel overlaps studio: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.combatPanelDisjointControls, true, `Combat panel overlaps controls: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.combatPanelDisjointRadar, true, `Combat panel overlaps radar: ${JSON.stringify(su57State.rects)}`);

    screenshots.push({
      path: await saveScreenshot(pageCdp, 'hangar_su57_obj_studio.png'),
      note: 'Studio and OBJ export hangar view with Su-57 (1280x720)',
    });

    // 8. Test all 6 real browser .obj downloads!
    await pageCdp.eval(`document.querySelector('.jet-card[data-jet-id="f22-raptor"]')?.click()`);
    await waitFrames(pageCdp, 2);

    const downloadChecks = [
      { selector: '#btn-export-active-jet', filename: 'f22_raptor.obj' },
      { selector: '[data-export-jet="su57-strike"]', filename: 'su57_felon.obj' },
      { selector: '[data-export-jet="x02-valkyrie"]', filename: 'x02_valkyrie.obj' },
      { selector: '#btn-export-structures', filename: 'open_world_structures.obj' },
      { selector: '#btn-export-terrain', filename: 'open_world_terrain.obj' },
      { selector: '#btn-export-world-all', filename: 'open_world.obj' },
    ];

    const downloadResults = [];
    for (const item of downloadChecks) {
      const dl = await waitForFileDownload(downloadDir, item.filename, pageCdp, item.selector, downloadEvents);
      validateDownloadedObj(item.filename, dl.content);
      downloadResults.push({ filename: item.filename, bytes: dl.bytes });
    }

    // 9. Verify Mobile Mode (390x844, hasTouch: true / coarse pointer emulation) in a fresh tab
    const { targetId: mobileTargetId } = await browserCdp.send('Target.createTarget', { url: 'about:blank' });
    const mobileTargetsRes = await fetch(`http://127.0.0.1:${cdpUrl.port}/json/list`);
    const mobileTargets = await mobileTargetsRes.json();
    const mobileTarget = mobileTargets.find((t) => t.id === mobileTargetId);
    assert.ok(mobileTarget?.webSocketDebuggerUrl, 'Failed to attach to mobile test target');

    mobilePageCdp = new CdpClient(mobileTarget.webSocketDebuggerUrl);
    await mobilePageCdp.ready;
    await attachErrorCollectors(mobilePageCdp, netBucket);

    await mobilePageCdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await mobilePageCdp.send('Emulation.setTouchEmulationEnabled', {
      enabled: true,
      maxTouchPoints: 5,
    });
    await mobilePageCdp.send('Emulation.setEmitTouchEventsForMouse', {
      enabled: true,
      configuration: 'mobile',
    });

    await mobilePageCdp.send('Page.navigate', { url: baseUrl });
    await waitForAppReady(mobilePageCdp);
    await waitFrames(mobilePageCdp, 4);

    // Launch game on mobile
    await mobilePageCdp.eval(`document.getElementById('btn-launch-game')?.click()`);
    await waitFrames(mobilePageCdp, 6);

    const mobileCheck = await mobilePageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const rect = (id) => {
        const el = document.getElementById(id);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          display: getComputedStyle(el).display,
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          right: r.right,
          width: r.width,
          height: r.height,
        };
      };
      const inBounds = (r) => Boolean(r && r.width > 10 && r.height > 10 && r.left >= -1 && r.top >= -1 && r.right <= 391 && r.bottom <= 845);
      const mobileControls = rect('mobile-controls');
      const controlsStrip = rect('controls-strip');
      const stickZone = rect('mobile-stick-zone');
      const btnMsl = rect('btn-mobile-missile');
      const btnGun = rect('btn-mobile-gun');
      const btnFlare = rect('btn-mobile-flare');
      const btnAb = rect('btn-mobile-ab');
      const thrTrack = rect('mobile-thr-track');
      return {
        deviceMode: app.input.getDeviceMode(),
        bodyMobile: document.body.classList.contains('mode-mobile'),
        bodyDesktop: document.body.classList.contains('mode-desktop'),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        mobileControlsDisplay: mobileControls?.display,
        controlsStripDisplay: controlsStrip?.display,
        stickOk: inBounds(stickZone),
        mslOk: inBounds(btnMsl),
        gunOk: inBounds(btnGun),
        flareOk: inBounds(btnFlare),
        abOk: inBounds(btnAb),
        thrOk: inBounds(thrTrack),
      };
    })()`);

    assert.equal(mobileCheck.deviceMode, 'mobile', 'InputController did not auto-detect mobile mode');
    assert.equal(mobileCheck.bodyMobile, true, 'body.mode-mobile class not applied');
    assert.equal(mobileCheck.bodyDesktop, false, 'body.mode-desktop should be false on mobile');
    assert.ok(mobileCheck.scrollWidth <= mobileCheck.innerWidth, `Mobile horizontal overflow detected: ${mobileCheck.scrollWidth} > ${mobileCheck.innerWidth}`);
    assert.notEqual(mobileCheck.mobileControlsDisplay, 'none', '#mobile-controls must be visible on mobile');
    assert.equal(mobileCheck.controlsStripDisplay, 'none', '#controls-strip must be hidden on mobile');
    assert.equal(mobileCheck.stickOk, true, 'Mobile thumbstick out of viewport bounds');
    assert.equal(mobileCheck.mslOk, true, 'Mobile MISSILE button out of viewport bounds');
    assert.equal(mobileCheck.gunOk, true, 'Mobile GUN button out of viewport bounds');
    assert.equal(mobileCheck.flareOk, true, 'Mobile FLARE button out of viewport bounds');
    assert.equal(mobileCheck.abOk, true, 'Mobile AB button out of viewport bounds');
    assert.equal(mobileCheck.thrOk, true, 'Mobile THR slider out of viewport bounds');

    // Tap mobile Flare button & Missile button to verify touch action triggers work
    const mobileTouchActions = await mobilePageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const flaresBefore = app.matchController.playerFlares;
      const mslBefore = app.matchController.playerMissiles;
      const flareBtn = document.getElementById('btn-mobile-flare');
      const mslBtn = document.getElementById('btn-mobile-missile');
      flareBtn?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'touch' }));
      flareBtn?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: 'touch' }));
      mslBtn?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2, pointerType: 'touch' }));
      mslBtn?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, pointerType: 'touch' }));
      return {
        flaresBefore,
        flaresAfter: app.matchController.playerFlares,
        mslBefore,
        mslAfter: app.matchController.playerMissiles,
      };
    })()`);
    assert.equal(mobileTouchActions.flaresAfter, mobileTouchActions.flaresBefore - 1, 'Mobile FLARE button failed to deploy flares');
    assert.equal(mobileTouchActions.mslAfter, mobileTouchActions.mslBefore - 1, 'Mobile MISSILE button failed to launch missile');

    await waitFrames(mobilePageCdp, 3);
    screenshots.push({
      path: await saveScreenshot(mobilePageCdp, 'mobile_touch_combat.png'),
      note: 'Mobile touch controls and thumbstick combat view (390x844)',
    });

    // 10. Verify zero console errors, zero page errors, zero HTTP >= 400 errors
    assert.deepEqual(netBucket.consoleErrors, [], `Console errors encountered: ${netBucket.consoleErrors.join(' | ')}`);
    assert.deepEqual(netBucket.pageErrors, [], `Uncaught page errors encountered: ${netBucket.pageErrors.join(' | ')}`);
    assert.deepEqual(netBucket.httpErrors, [], `HTTP >= 400 errors encountered: ${netBucket.httpErrors.join(' | ')}`);
    assert.deepEqual(netBucket.failedNetworkRequests, [], `Network loading failures: ${netBucket.failedNetworkRequests.join(' | ')}`);

    console.log('=== SwarmJetways — Live Desktop/Mobile Runtime & 10v10 Combat Verification ===\n');
    console.log(`Static Build (docs/ & dist/): PASS (${docsAssets.length} relative ./assets + ${EXPECTED_TEXTURES.length} textures verified)`);
    console.log(`Canvas: ${canvasInfo.width}x${canvasInfo.height}, nonBlackSamples=${canvasInfo.nonBlack}/144, distinctColorBuckets=${canvasInfo.distinctBuckets}`);
    console.log(`Nano Banana Textures: PASS (${EXPECTED_TEXTURES.length}/9 HTTP 200 & bound to Ocean/Terrain/Runway/City/Ships/Jets/Smoke/PMREM)`);
    console.log('Loader & Desktop Layout (1280x720): PASS (Pre-flight loader, Studio collapsed by default, non-overlapping HUD, Studio below toggle btn)');
    console.log('Mobile Touch Mode (390x844): PASS (Auto mode-mobile, virtual thumbstick + MSL/GUN/FLARE/AB/THR, zero overflow)');
    console.log('10v10 Combat, Flares & Perfect Shot Cam: PASS (Sector spread, Blue/Red liveries & IFF, off-screen arrow, KeyX flare decoy, KeyF 5x20HP BOOM + hitmarker + banner + Perfect Shot Cam, KeyG gun, 5:00 rematch)');
    console.log('Browser OBJ Downloads: PASS');
    for (const d of downloadResults) {
      console.log(`   - ${d.filename}: ${d.bytes.toLocaleString('en-US')} bytes (valid OBJ)`);
    }
    console.log('Console Errors: 0 | Page Errors: 0 | HTTP >= 400: 0');
    console.log('\nScreenshots:');
    for (const s of screenshots) {
      console.log(`Screenshot: ${s.path} | ${s.note}`);
    }
    console.log('\nALL RUNTIME & DOWNLOAD CHECKS PASSED.');
  } finally {
    if (mobilePageCdp) mobilePageCdp.close();
    if (pageCdp) pageCdp.close();
    if (browserCdp) browserCdp.close();
    if (browserProc && !browserProc.killed) {
      try {
        browserProc.kill();
      } catch {
        // ignore
      }
    }
    if (viteProc && !viteProc.killed) {
      try {
        viteProc.kill();
      } catch {
        // ignore
      }
    }
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // ignore on Windows lock
    }
  }
}

run().catch((err) => {
  console.error('RUNTIME VERIFICATION FAILED:', err);
  process.exit(1);
});
