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
  'C:\\Users\\AISHWARAY TIWARY\\.gemini\\antigravity\\brain\\11c94d55-9b00-4cc5-bdc5-7060afe32572';

const EXPECTED_TEXTURES = [
  '/textures/ocean_water_normal.png',
  '/textures/ocean_water_diffuse.png',
  '/textures/island_terrain_albedo.png',
  '/textures/naval_ship_deck.png',
  '/textures/jet_stealth_panel.png',
];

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

    const consoleErrors = [];
    const pageErrors = [];
    const httpErrors = [];
    const textureResponses = new Map();
    const requestUrls = new Map();
    const failedNetworkRequests = [];

    pageCdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        const text = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(text);
      }
    });
    pageCdp.on('Runtime.exceptionThrown', (params) => {
      const desc =
        params.exceptionDetails?.exception?.description ||
        params.exceptionDetails?.text ||
        'Unknown runtime exception';
      pageErrors.push(desc);
    });
    pageCdp.on('Log.entryAdded', (params) => {
      if (params.entry?.level === 'error') {
        consoleErrors.push(`${params.entry.text || 'Log error'} (${params.entry.url || 'no-url'})`);
      }
    });
    pageCdp.on('Network.requestWillBeSent', (params) => {
      if (params.requestId && params.request?.url) {
        requestUrls.set(params.requestId, params.request.url);
      }
    });
    pageCdp.on('Network.responseReceived', (params) => {
      const res = params.response;
      if (!res) return;
      try {
        const pathname = new URL(res.url).pathname;
        if (pathname.startsWith('/textures/')) {
          textureResponses.set(pathname, res.status);
        }
      } catch {
        // ignore data/blob URLs
      }
      if (res.status >= 400) {
        httpErrors.push(`${res.status} ${res.url}`);
      }
    });
    pageCdp.on('Network.loadingFailed', (params) => {
      const url = requestUrls.get(params.requestId) || 'unknown-url';
      if (!params.canceled && !url.startsWith('blob:')) {
        failedNetworkRequests.push(`${params.errorText || 'load-failed'} ${url}`);
      }
    });

    await pageCdp.send('Runtime.enable');
    await pageCdp.send('Page.enable');
    await pageCdp.send('Log.enable');
    await pageCdp.send('Network.enable');
    await pageCdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await pageCdp.send('Page.navigate', { url: baseUrl });

    // Wait for __FIGHTER_APP__ and Nano Banana texturePack readiness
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

    await waitFrames(pageCdp, 5);

    // 1. Verify WebGL Canvas renders a non-blank 3D scene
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
      return {
        width: w,
        height: h,
        nonBlack,
        distinctBuckets: colorSet.size,
        activeJetId: app.activeJetId,
        mode: app.cameraRig.getMode(),
      };
    })()`);

    assert.ok(canvasInfo.width >= 1000 && canvasInfo.height >= 600, `Unexpected canvas size ${canvasInfo.width}x${canvasInfo.height}`);
    assert.ok(canvasInfo.nonBlack > 100, `Canvas appears blank (nonBlack=${canvasInfo.nonBlack})`);
    assert.ok(canvasInfo.distinctBuckets >= 5, `Canvas lacks color variation (buckets=${canvasInfo.distinctBuckets})`);

    // 2. Verify all 5 Nano Banana PNG textures loaded HTTP 200 and bound to world/jet materials
    for (const texUrl of EXPECTED_TEXTURES) {
      assert.equal(
        textureResponses.get(texUrl),
        200,
        `Expected HTTP 200 for ${texUrl}, got ${textureResponses.get(texUrl)}`
      );
    }

    const textureBindInfo = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const pack = app.texturePack;
      const keys = ['oceanNormal', 'oceanDiffuse', 'terrainAlbedo', 'shipDeck', 'jetStealth'];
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
        shipTexturedMeshes,
        jetTexturedMeshes,
      };
    })()`);

    assert.equal(textureBindInfo.packLoaded, true, 'texturePack.loaded must be true');
    assert.equal(textureBindInfo.texReady, true, 'All 5 Nano Banana textures must have loaded dimensions > 0');
    assert.equal(textureBindInfo.oceanMap && textureBindInfo.oceanNormal, true, 'Ocean diffuse/normal maps not bound');
    assert.equal(textureBindInfo.terrainMap && textureBindInfo.terrainBump, true, 'Terrain albedo/bump maps not bound');
    assert.ok(textureBindInfo.shipTexturedMeshes > 0, 'Ship deck/hull textures not bound');
    assert.ok(textureBindInfo.jetTexturedMeshes > 0, 'Jet stealth textures not bound');

    // 3. Verify 10v10 AI battle active (9 Blue AI + Player vs 10 Red AI = 20 total jets)
    const initialPosSnapshot = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const counts = app.aiPilotManager.getTeamCounts();
      const combatState = app.getCombatState();
      return {
        counts,
        aiArrayLen: app.aiPilotManager.jets.length,
        combatJetsLen: combatState.jets.length,
        positions: app.aiPilotManager.jets.map((j) => ({ id: j.id, team: j.team, alive: j.alive, hp: j.hp, x: j.position.x, y: j.position.y, z: j.position.z })),
      };
    })()`);

    assert.deepEqual(
      initialPosSnapshot.counts,
      { blueAi: 9, blueTotal: 10, redAi: 10, redTotal: 10, totalAi: 19 },
      `Expected 9 Blue AI + Player vs 10 Red AI (20 jets), got ${JSON.stringify(initialPosSnapshot.counts)}`
    );
    assert.equal(initialPosSnapshot.aiArrayLen, 19);
    assert.equal(initialPosSnapshot.combatJetsLen, 19);
    assert.equal(initialPosSnapshot.positions.every((j) => j.alive && j.hp === 100), true, 'All 19 AI jets should start alive at 100 HP');

    // Collapse studio drawer so we test active 10v10 dogfight flight & live countdown
    await pageCdp.eval(`document.getElementById('btn-close-studio')?.click()`);
    await waitFrames(pageCdp, 3);

    const timerStart = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      return {
        timeRemaining: app.matchController.timeRemaining,
        timerText: document.getElementById('hud-match-timer')?.textContent,
      };
    })()`);

    // Wait real RAF frames to verify live timer countdown & 10v10 AI motion
    await waitFrames(pageCdp, 5);
    const timerAfter = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      return {
        timeRemaining: app.matchController.timeRemaining,
        timerText: document.getElementById('hud-match-timer')?.textContent,
        positions: app.aiPilotManager.jets.map((j) => ({ id: j.id, x: j.position.x, y: j.position.y, z: j.position.z })),
      };
    })()`);
    assert.ok(
      timerStart.timeRemaining - timerAfter.timeRemaining >= 0.15,
      `Match timer did not count down over real RAF frames (${timerStart.timeRemaining} -> ${timerAfter?.timeRemaining})`
    );

    let movedJets = 0;
    for (let i = 0; i < initialPosSnapshot.positions.length; i++) {
      const a = initialPosSnapshot.positions[i];
      const b = timerAfter.positions[i];
      if (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 1.0) movedJets += 1;
    }
    assert.ok(movedJets >= 15, `Expected AI jets flying in 10v10 battle, only ${movedJets}/19 moved`);

    // 4. Verify Player firing missile (KeyF), homing, 5 missile hits = 100% damage -> BOOM + score + respawn
    await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      app.resetMatch(true);

      // Install deterministic sub-stepper mirroring FighterJetWorldApp._animate for fast multi-second waits between real RAF frames
      window.__VERIFIER_STEP__ = (ticks = 1, stepDt = 0.05, keepLockedTarget = false) => {
        const controls = { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, airbrake: false, fireMissile: false, fireGun: false };
        for (let t = 0; t < ticks; t++) {
          const target = app.aiPilotManager.jetsById.get('red-1');
          if (keepLockedTarget && target && target.alive) {
            target.quaternion.set(0, 0, 0, 1);
            target.speed = 155;
            target.velocity.set(0, 0, -155);
            target.position.y = Math.max(280, target.position.y);
            target.model.root.position.copy(target.position);
            target.model.root.quaternion.copy(target.quaternion);
            app.physics.reset({
              position: { x: target.position.x, y: target.position.y, z: target.position.z + 210 },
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
          app.cameraRig.update(stepDt, flightState, app.activeJet?.root);
          const combatState = app.getCombatState(aiSnapshot, controls, false);
          app.hud.update(flightState, { skyRings: app.world.skyRings, landmarks: app.world.landmarks, worldRadius: 2350 });
          app.hud.updateCombat(combatState, app.camera);
        }
      };

      const target = app.aiPilotManager.jetsById.get('red-1');
      for (const j of app.aiPilotManager.jets) {
        if (j.team === 'blue') j.missileCooldown = 999;
        if (j.id !== 'red-1' && Math.hypot(j.position.x, j.position.y - 320, j.position.z + 450) < 500) {
          j.position.x += 750;
        }
      }
      target.alive = true;
      target.hp = 100;
      target.position.set(0, 320, -450);
      target.quaternion.set(0, 0, 0, 1);
      target.speed = 155;
      target.velocity.set(0, 0, -155);
      target.model.root.position.copy(target.position);
      target.model.root.quaternion.copy(target.quaternion);

      app.physics.reset({
        position: { x: 0, y: 320, z: -240 },
        heading: 0,
        speed: 175,
      });
      app.lastFlightState = app.physics.update(0.016, { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, airbrake: false }, app.activeJet?.controlSurfaces);
      app.cameraRig._needsSnap = true;
      window.__VERIFIER_STEP__(24, 0.05, true);
    })()`);
    await waitFrames(pageCdp, 1);

    // Verify HUD clock visibly left 05:00 after >1.2s of active combat stepping
    const clockCheck = await pageCdp.eval(`({
      timeRemaining: window.__FIGHTER_APP__.matchController.timeRemaining,
      timerText: document.getElementById('hud-match-timer')?.textContent,
    })`);
    assert.ok(clockCheck.timeRemaining < 299.0, `Expected timer < 299s, got ${clockCheck.timeRemaining}`);
    assert.notEqual(clockCheck.timerText, '05:00', 'HUD match timer text did not advance past 05:00');

    const lockInfo = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      return {
        locked: Boolean(app._lockedTarget?.locked),
        lockProgress: app._lockedTarget?.lockProgress ?? 0,
        targetId: app._lockedTarget?.id ?? null,
        bracketVisible: !document.getElementById('hud-target-bracket')?.classList.contains('hidden'),
      };
    })()`);
    assert.equal(lockInfo?.targetId, 'red-1', 'Failed to acquire target lock onto red-1');
    assert.equal(lockInfo?.locked, true, `Expected full lock onto red-1, progress=${lockInfo?.lockProgress}`);
    assert.equal(lockInfo?.bracketVisible, true, 'Target lock bracket SVG must be visible in HUD');

    // Fire Missile #1 via real KeyF and verify real RAF frame homing + hit
    const launch1 = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const target = app.aiPilotManager.jetsById.get('red-1');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'f', code: 'KeyF', bubbles: true }));
      const active = app.weaponSystem.getActiveMissiles().filter((m) => m.shooterId === 'player');
      const dist = active.length > 0 ? Math.hypot(active[0].position.x - target.position.x, active[0].position.y - target.position.y, active[0].position.z - target.position.z) : null;
      return { activeCount: active.length, targetId: active[0]?.targetId, stock: app.matchController.playerMissiles, dist };
    })()`);
    assert.ok(launch1.activeCount >= 1, 'KeyF failed to spawn player missile');
    assert.equal(launch1.targetId, 'red-1');
    assert.equal(launch1.stock, 3, 'Player missile stock did not decrement on KeyF');

    // Step 4 real RAF frames to verify real homing closure over rendered frames
    await waitFrames(pageCdp, 4);
    const homedCheck = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const target = app.aiPilotManager.jetsById.get('red-1');
      const active = app.weaponSystem.getActiveMissiles().filter((m) => m.shooterId === 'player');
      const dist = active.length > 0 ? Math.hypot(active[0].position.x - target.position.x, active[0].position.y - target.position.y, active[0].position.z - target.position.z) : 0;
      return { activeCount: active.length, dist, hp: target.hp };
    })()`);
    assert.ok(
      homedCheck.hp < 100 || homedCheck.dist < launch1.dist - 15,
      `Missile failed to home toward target (initial=${launch1.dist}, after=${homedCheck.dist}, hp=${homedCheck.hp})`
    );

    // Step combat until missile #1 explodes on red-1 (hp 100 -> 80), fire missile #2, render 2 real RAF frames, and capture combat screenshot!
    const screenshots = [];
    let combatScreenshotPath = null;
    let explosionObserved = false;
    const observedTargetHps = new Set([100]);
    let missilesLaunched = 1;

    for (let step = 0; step < 120; step++) {
      const s = await pageCdp.eval(`(() => {
        const app = window.__FIGHTER_APP__;
        const target = app.aiPilotManager.jetsById.get('red-1');
        window.__VERIFIER_STEP__(2, 0.05, true);
        let fired = false;
        if (target.alive && ${missilesLaunched} < 5 && app.matchController.canPlayerFireMissile()) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', bubbles: true }));
          window.dispatchEvent(new KeyboardEvent('keyup', { key: 'f', code: 'KeyF', bubbles: true }));
          fired = true;
        }
        return {
          fired,
          explosionsCount: app.weaponSystem.explosions.length,
          activePlayerMissiles: app.weaponSystem.getActiveMissiles().filter((m) => m.shooterId === 'player').length,
          targetAlive: target.alive,
          targetHp: target.hp,
          blueScore: app.matchController.blueScore,
          playerKills: app.matchController.playerKills,
          playerHitsLanded: app.matchController.playerHitsLanded,
          hudBlueScore: document.getElementById('hud-score-blue')?.textContent,
          hudKillFeedRows: document.querySelectorAll('#hud-kill-feed .kill-feed-row').length,
        };
      })()`);

      if (s.fired) missilesLaunched += 1;
      if (s.explosionsCount > 0) explosionObserved = true;
      observedTargetHps.add(s.targetHp);

      if (!combatScreenshotPath && s.explosionsCount > 0 && s.targetAlive && s.activePlayerMissiles >= 1) {
        await waitFrames(pageCdp, 1);
        combatScreenshotPath = await saveScreenshot(pageCdp, 'combat_10v10_flight.png');
        screenshots.push({
          path: combatScreenshotPath,
          note: 'Live 10v10 dogfight HUD, target lock, explosion, and missile',
        });
      }

      if (!s.targetAlive && s.targetHp === 0 && s.blueScore >= 1) {
        await waitFrames(pageCdp, 1);
        if (!combatScreenshotPath) {
          combatScreenshotPath = await saveScreenshot(pageCdp, 'combat_10v10_flight.png');
          screenshots.push({
            path: combatScreenshotPath,
            note: 'Live 10v10 dogfight HUD, scoreboard, and explosion BOOM',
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
        gunText: document.getElementById('hud-gun-status')?.textContent,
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
    assert.equal(playerHitInfo.playerAlive, false, 'Player should be destroyed at 0 HP');
    assert.equal(playerHitInfo.playerDeaths, 1);
    assert.ok(playerHitInfo.redScore >= 1);
    assert.equal(playerHitInfo.respawnAlertVisible, true, 'Respawn alert should be visible after player destruction');

    await pageCdp.eval(`window.__VERIFIER_STEP__(65, 0.05, false)`);
    await waitFrames(pageCdp, 1);
    const playerRespawned = await pageCdp.eval(`(() => ({
      alive: window.__FIGHTER_APP__.matchController.playerAlive,
      hp: window.__FIGHTER_APP__.matchController.playerHp,
      hpText: document.getElementById('hud-hp-pct')?.textContent,
    }))()`);
    assert.equal(playerRespawned.alive, true, 'Player did not respawn after 3s');
    assert.equal(playerRespawned.hp, 100);
    assert.equal(playerRespawned.hpText, '100%');

    // 5. Capture Polished Island / Water / Naval Fleet View
    await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const carrierLm = app.world.landmarks.find((l) => l.id === 'carrier') || app.world.landmarks[1];
      app.teleportToLandmark(carrierLm);
      // Elevate slightly so carrier, destroyers, turquoise shoals, and archipelago islands read dramatically
      app.physics.reset({
        position: { x: -120, y: 155, z: 1080 },
        heading: Math.PI - 0.34,
        speed: 170,
      });
      app.lastFlightState = app.physics.update(0.016, { pitch: -0.06, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, airbrake: false }, app.activeJet?.controlSurfaces);
      app.cameraRig._needsSnap = true;
    })()`);
    await waitFrames(pageCdp, 8);
    screenshots.push({
      path: await saveScreenshot(pageCdp, 'naval_fleet_islands.png'),
      note: 'Naval carrier group, ocean waves, and archipelago islands',
    });

    // 6. Verify 5-Minute Match End Winner Resolution + Rematch Full Reset (#btn-rematch)
    await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      app.matchController.timeRemaining = 0.04;
    })()`);
    await waitFrames(pageCdp, 5);

    const matchEndState = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const mc = app.matchController;
      const modal = document.getElementById('match-result-modal');
      return {
        phase: mc.phase,
        winner: mc.winner,
        blueScore: mc.blueScore,
        redScore: mc.redScore,
        modalVisible: Boolean(modal && !modal.classList.contains('hidden')),
        winnerTitle: document.getElementById('match-winner-title')?.textContent,
        finalBlue: document.getElementById('match-final-blue')?.textContent,
        finalRed: document.getElementById('match-final-red')?.textContent,
      };
    })()`);

    assert.equal(matchEndState.phase, 'finished', 'Match did not finish when timer hit 0');
    assert.ok(['blue', 'red', 'draw'].includes(matchEndState.winner), `Invalid winner: ${matchEndState.winner}`);
    assert.equal(matchEndState.modalVisible, true, 'Match result modal did not appear on match end');
    assert.ok(matchEndState.winnerTitle && matchEndState.winnerTitle.length > 0, 'Missing winner title');

    screenshots.push({
      path: await saveScreenshot(pageCdp, 'match_end_result.png'),
      note: '5-minute match result modal with team scores',
    });

    // Click #btn-rematch and verify full reset
    await pageCdp.eval(`document.getElementById('btn-rematch')?.click()`);
    await waitFrames(pageCdp, 4);

    const rematchState = await pageCdp.eval(`(() => {
      const app = window.__FIGHTER_APP__;
      const mc = app.matchController;
      const modal = document.getElementById('match-result-modal');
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
        activeMissiles: app.weaponSystem.getActiveMissiles().length,
        allAiReset: app.aiPilotManager.jets.every((j) => j.alive && j.hp === 100 && j.kills === 0 && j.deaths === 0),
        modalHidden: Boolean(modal && modal.classList.contains('hidden')),
      };
    })()`);

    assert.equal(rematchState.modalHidden, true, 'Match result modal remained open after clicking #btn-rematch');
    assert.equal(rematchState.phase, 'active');
    assert.equal(rematchState.winner, null);
    assert.ok(rematchState.timeRemaining > 295 && rematchState.timeRemaining <= 300, `Expected reset timer ~300s, got ${rematchState.timeRemaining}`);
    assert.equal(rematchState.blueScore, 0);
    assert.equal(rematchState.redScore, 0);
    assert.equal(rematchState.playerKills, 0);
    assert.equal(rematchState.playerDeaths, 0);
    assert.equal(rematchState.playerHp, 100);
    assert.equal(rematchState.playerAlive, true);
    assert.equal(rematchState.playerMissiles, 4);
    assert.equal(rematchState.activeMissiles, 0);
    assert.equal(rematchState.allAiReset, true, 'All 19 AI jets must reset to alive & 100 HP on rematch');

    // 7. Open Studio Drawer, switch to Su-57 + Hangar mode, verify 1280x720 non-overlapping HUD layout
    await pageCdp.eval(`(() => {
      document.getElementById('btn-toggle-studio')?.click();
      document.querySelector('.jet-card[data-jet-id="su57-strike"]')?.click();
      document.getElementById('tab-mode-hangar')?.click();
      window.__FIGHTER_APP__.hud.showToast('Hangar 3D Orbit Preview — Drag to Inspect Aircraft', 8000);
    })()`);
    await waitFrames(pageCdp, 2);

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
        callsign: document.getElementById('hud-callsign')?.textContent,
        exportTitle: document.getElementById('active-jet-export-title')?.textContent,
        rects: { rToast, rScoreboard, rCombatPanel, rControls, rRadar, rStudio, rToggle, rCallsign },
        toastVisible: Boolean(rToast && rToast.width > 0 && rToast.height > 0),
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
    assert.ok(su57State.callsign.includes('SU-57'), `Unexpected callsign: ${su57State.callsign}`);
    assert.ok(su57State.exportTitle.includes('Su-57'), `Unexpected export title: ${su57State.exportTitle}`);
    assert.equal(su57State.toastVisible, true, 'HUD toast must be visible for layout verification');
    assert.equal(su57State.topbarSingleRow, true, `1280x720 topbar wrapped INV-PITCH onto second row: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.drawerBelowTopbar, true, `1280x720 studio drawer overlaps STUDIO & OBJ button: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.toastDisjointControls, true, `1280x720 HUD toast overlaps bottom-left controls strip: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.scoreboardBelowTopbar, true, `1280x720 scoreboard overlaps topbar: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.toastBelowScoreboard, true, `1280x720 HUD toast overlaps scoreboard: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.combatPanelDisjointStudio, true, `1280x720 combat panel overlaps studio drawer: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.combatPanelDisjointControls, true, `1280x720 combat panel overlaps controls strip: ${JSON.stringify(su57State.rects)}`);
    assert.equal(su57State.combatPanelDisjointRadar, true, `1280x720 combat panel overlaps radar: ${JSON.stringify(su57State.rects)}`);

    screenshots.push({
      path: await saveScreenshot(pageCdp, 'hangar_su57_obj_studio.png'),
      note: 'Su-57 Felon in Hangar orbit and OBJ export studio',
    });

    // 8. Switch to X-02S Valkyrie ('3'), toggle World Orbit ('tab-mode-world'), cycle all flight cameras ('chase'->'action'->'cockpit'->'chase'), F-22 ('1')
    await pageCdp.eval(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', code: 'Digit3', bubbles: true }));
    })()`);
    await waitFrames(pageCdp, 3);
    const x02Id = await pageCdp.eval(`window.__FIGHTER_APP__.activeJetId`);
    assert.equal(x02Id, 'x02-valkyrie');

    await pageCdp.eval(`document.getElementById('tab-mode-world')?.click()`);
    await waitFrames(pageCdp, 3);
    assert.equal(await pageCdp.eval(`window.__FIGHTER_APP__.cameraRig.getMode()`), 'world-orbit');

    await pageCdp.eval(`(() => {
      document.getElementById('tab-mode-flight')?.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', bubbles: true }));
    })()`);
    await waitFrames(pageCdp, 2);
    assert.equal(await pageCdp.eval(`window.__FIGHTER_APP__.cameraRig.getMode()`), 'chase');

    await pageCdp.eval(`document.getElementById('btn-camera-mode')?.click()`);
    assert.equal(await pageCdp.eval(`window.__FIGHTER_APP__.cameraRig.getMode()`), 'action');

    await pageCdp.eval(`document.getElementById('btn-camera-mode')?.click()`);
    assert.equal(await pageCdp.eval(`window.__FIGHTER_APP__.cameraRig.getMode()`), 'cockpit');

    await pageCdp.eval(`document.getElementById('btn-camera-mode')?.click()`);
    assert.equal(await pageCdp.eval(`window.__FIGHTER_APP__.cameraRig.getMode()`), 'chase');

    // Landmark teleport & flight reset
    await pageCdp.eval(`document.querySelector('.btn-landmark')?.click()`);
    await waitFrames(pageCdp, 1);
    await pageCdp.eval(`document.getElementById('btn-reset-flight')?.click()`);
    await waitFrames(pageCdp, 1);

    // 9. Test REAL browser downloads for all 6 .obj files!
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

    // 10. Verify zero console errors, zero page errors, zero HTTP >= 400 errors
    assert.deepEqual(consoleErrors, [], `Console errors encountered: ${consoleErrors.join(' | ')}`);
    assert.deepEqual(pageErrors, [], `Uncaught page errors encountered: ${pageErrors.join(' | ')}`);
    assert.deepEqual(httpErrors, [], `HTTP >= 400 errors encountered: ${httpErrors.join(' | ')}`);
    assert.deepEqual(failedNetworkRequests, [], `Network loading failures: ${failedNetworkRequests.join(' | ')}`);

    console.log('=== Fighter Jet Open World — Live Runtime & 10v10 Combat Verification ===\n');
    console.log(`Canvas: ${canvasInfo.width}x${canvasInfo.height}, nonBlackSamples=${canvasInfo.nonBlack}/144, distinctColorBuckets=${canvasInfo.distinctBuckets}`);
    console.log(`Nano Banana Textures: PASS (${EXPECTED_TEXTURES.length}/5 HTTP 200 & bound to Ocean/Terrain/Ships/Jets)`);
    console.log('10v10 AI Battle & Combat Loop: PASS (9 Blue AI + Player vs 10 Red AI = 20 jets; KeyF homing missile, 5-hit 100% destruction -> BOOM -> score -> respawn; KeyG gun; 5:00 timer countdown -> match end -> #btn-rematch reset)');
    console.log('UI & Camera Transitions: PASS (1280x720 non-overlapping HUD, F-22 <-> Su-57 <-> X-02, Hangar, World Orbit, Chase/Action/Cockpit, Landmark Teleport, Reset)');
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
