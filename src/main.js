import * as THREE from 'three';
import { JET_CATALOG, getJetMeta } from './jets/jetCatalog.js';
import { createJetModel, createJetExportGroup } from './jets/jetFactory.js';
import { buildOpenWorld } from './world/worldBuilder.js';
import {
  loadGameTextures,
  applyTerrainTextures,
  applyOceanTextures,
  applyShipTextures,
  applyRunwayTextures,
  applyCityTextures,
  applyJetTextures,
  getSmokeFireTexture,
  createSkyEnvironmentMap,
  disposeTextures,
} from './world/textureManager.js';
import { InputController } from './flight/inputController.js';
import { FlightPhysics } from './flight/flightPhysics.js';
import { CameraRig } from './flight/cameraRig.js';
import { VfxManager } from './flight/vfxManager.js';
import { WeaponSystem, MISSILE_DAMAGE } from './combat/weaponSystem.js';
import { AiPilotManager } from './combat/aiPilotManager.js';
import { MatchController, MATCH_DURATION_SECONDS } from './combat/matchController.js';
import {
  inspectExportGroup,
  downloadObjFile,
  formatBytes,
  formatNumber,
} from './export/objExporterService.js';
import { HudController } from './ui/hudController.js';
import { ExportPanel } from './ui/exportPanel.js';
import { AudioEngine } from './ui/audioEngine.js';

const WORLD_CENTER = new THREE.Vector3(0, 80, 0);
const WORLD_RADIUS = 2350;

const _spawnOrigin = new THREE.Vector3();
const _gunDir = new THREE.Vector3();
const _localForward = new THREE.Vector3(0, 0, -1);

class FighterJetWorldApp {
  constructor() {
    this.canvasHost = document.getElementById('canvas-host');
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      64,
      window.innerWidth / window.innerHeight,
      0.35,
      9500
    );

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.canvasHost.appendChild(this.renderer.domElement);

    // Start with the pre-flight Game Loader screen active
    this.hud = new HudController();
    this.hud.showLoader();
    this.hud.setLoaderProgress(16, 'BUILDING ARCHIPELAGO & NAVAL FLEET...');

    // Build open world
    this.world = buildOpenWorld();
    this.scene.add(this.world.worldRoot);
    this._ensureSceneAtmosphere();

    this.hud.setLoaderProgress(38, 'CALIBRATING SKY REFLECTIONS & PBR TEXTURES...');
    this.skyEnvMap = createSkyEnvironmentMap(this.renderer, this.scene);

    // Load Nano Banana seamless PBR & VFX textures (relative ./textures/*.png)
    this.texturePack = loadGameTextures();
    this.world.applyTexturePack?.(this.texturePack, {
      applyTerrainTextures,
      applyOceanTextures,
      applyShipTextures,
      applyRunwayTextures,
      applyCityTextures,
    });

    this.hud.setLoaderProgress(62, 'ARMING 10v10 SQUADRONS & COUNTERMEASURES...');

    // Core subsystems
    this.input = new InputController(this.renderer.domElement);
    this.physics = new FlightPhysics({
      getHeightAt: this.world.getHeightAt,
      worldRadius: WORLD_RADIUS,
    });
    this.cameraRig = new CameraRig(this.camera, this.renderer.domElement);
    this.vfx = new VfxManager(this.scene);
    this.audio = new AudioEngine();

    this.activeJet = null;
    this.activeJetId = JET_CATALOG[0].id;
    this.lastFlightCameraMode = 'chase';
    this.lastFlightState = null;
    this._wasCrashed = false;
    this._prevMach = 0;
    this._lockedTarget = null;
    this._missilePylonSide = 1;
    this._gunOverheated = false;
    this._shakeIntensity = 0;
    this._shakePhase = 0;
    this._hitstopTimer = 0;
    this._lastPerfectShotId = null;
    this._lastCombatState = null;

    // 10v10 Combat Subsystems (Weapons -> AI Pilots -> Match Controller)
    this.weaponSystem = new WeaponSystem(this.scene, {
      smokeTexture: getSmokeFireTexture(this.texturePack),
      onExplosion: ({ position, scale }) => {
        const playerPos = this.lastFlightState?.position || this.physics.position;
        const dist = playerPos && position ? playerPos.distanceTo(position) : 9999;
        if (dist < 2400) {
          const attenuation = THREE.MathUtils.clamp(1 - dist / 2400, 0.2, 1.0);
          this.audio.playExplosion(scale * attenuation);
        }
        if (dist < 420 && !this._isOrbitMode() && !this.hud.isLoaderVisible()) {
          const shakePower = THREE.MathUtils.clamp((1 - dist / 420) * 0.68 * scale, 0.08, 0.9);
          this._triggerCameraShake(shakePower);
        }
      },
      onHit: (hitEvent) => {
        const outcome = this.matchController.handleWeaponHit(hitEvent, this.aiPilotManager);
        if (outcome?.damaged && hitEvent.shooterId === 'player') {
          const isKill = Boolean(outcome.destroyed);
          this.audio.playHitConfirm(isKill);
          this.hud.triggerHitmarker?.({ isKill });
        }
      },
      onMissileLaunch: ({ shooterId, origin }) => {
        if (shooterId === 'player') {
          this.audio.playMissileLaunch();
          return;
        }
        const playerPos = this.lastFlightState?.position || this.physics.position;
        if (
          !this._isOrbitMode() &&
          !this.hud.isLoaderVisible() &&
          playerPos &&
          origin &&
          playerPos.distanceTo(origin) < 160
        ) {
          this.audio.playMissileLaunch();
        }
      },
      onGunFire: ({ shooterId, origin }) => {
        if (shooterId === 'player') {
          this.audio.playGunShot();
          return;
        }
        const playerPos = this.lastFlightState?.position || this.physics.position;
        if (
          !this._isOrbitMode() &&
          !this.hud.isLoaderVisible() &&
          playerPos &&
          origin &&
          playerPos.distanceTo(origin) < 120
        ) {
          this.audio.playGunShot();
        }
      },
      onMissileSpoofed: ({ targetId }) => {
        if (targetId === 'player' && !this.hud.isLoaderVisible()) {
          this.hud.showToast('INCOMING MISSILE DECOYED BY FLARES!', 1600);
        }
      },
    });

    this.aiPilotManager = new AiPilotManager(this.scene, {
      weaponSystem: this.weaponSystem,
      getHeightAt: this.world.getHeightAt,
      worldRadius: 2200,
      onPlayerLocked: () => {
        if (
          !this.hud.isLoaderVisible() &&
          this.matchController?.phase === 'active' &&
          this.matchController?.playerAlive &&
          !this._isOrbitMode()
        ) {
          this.audio.playIncomingWarning();
        }
      },
    });

    this.matchController = new MatchController({
      durationSeconds: MATCH_DURATION_SECONDS,
      aiPilotManager: this.aiPilotManager,
      onMatchEnd: (matchState) => {
        this.audio.playMatchEnd(matchState.winner === 'blue');
        const msg =
          matchState.winner === 'blue'
            ? `BLUE TEAM VICTORY (${matchState.blueScore} - ${matchState.redScore})`
            : matchState.winner === 'red'
              ? `RED TEAM VICTORY (${matchState.blueScore} - ${matchState.redScore})`
              : `MATCH DRAW (${matchState.blueScore} - ${matchState.redScore})`;
        this.hud.showToast(msg, 4500);
      },
      onKill: (entry) => {
        if (entry.killerId === 'player') {
          this.hud.showToast(`SPLASH! ${entry.victimCallsign} DESTROYED`, 2200);
        }
      },
      onPerfectShot: (shotEvent) => {
        this._handlePerfectShot(shotEvent);
      },
      onPlayerDamaged: ({ hp, maxHp, shooterCallsign, weapon }) => {
        this._triggerCameraShake(weapon === 'missile' ? 0.95 : 0.35);
        this.audio.playHitConfirm(false);
        if (weapon === 'missile') {
          this.hud.showToast(`MISSILE HIT (${hp}/${maxHp} HP) — ${shooterCallsign}`, 1800);
        }
      },
      onPlayerDestroyed: ({ killerCallsign, respawnTimer }) => {
        const pos = this.lastFlightState?.position || this.physics.position;
        if (pos) {
          this.weaponSystem.spawnExplosion(pos, 1.85);
        }
        this._triggerCameraShake(1.35);
        this.hud.showToast(
          `SHOT DOWN BY ${killerCallsign} — RESPAWNING IN ${respawnTimer.toFixed(0)}s`,
          2600
        );
      },
      onPlayerRespawn: () => {
        this.resetFlight(true);
        if (this.activeJet?.root) {
          this.activeJet.root.visible = true;
        }
        this.hud.showToast('RESPAWNED — BACK IN FORMATION', 2000);
      },
    });

    this.exportPanel = new ExportPanel({
      jetsCatalog: JET_CATALOG,
      getJetExportGroup: createJetExportGroup,
      worldExports: {
        all: this.world.exportAllGroup,
        terrain: this.world.exportTerrainGroup,
        structures: this.world.exportStructuresGroup,
      },
      landmarks: this.world.landmarks,
      exporter: {
        inspectExportGroup,
        downloadObjFile,
        formatBytes,
        formatNumber,
      },
      callbacks: {
        onSelectJet: (jetId) => this.selectJet(jetId),
        onSetViewMode: (mode) => this.setStudioViewMode(mode),
        onTeleportLandmark: (lm) => this.teleportToLandmark(lm),
        onResetFlight: () => this.resetFlight(),
        onToggleAutoLevel: () => this.toggleAutoLevel(),
        onToggleInvertPitch: () => this.toggleInvertPitch(),
        onToggleMouseFlight: () => this.toggleMouseFlight(),
        onExportComplete: ({ filename, stats }) => {
          this.audio.playExportSuccess();
          this.hud.showToast(
            `Exported ${filename} (${formatNumber(stats.triangleCount)} tris · ${formatBytes(stats.byteSize)})`
          );
        },
      },
    });
    // Start collapsed so initial experience feels like an arcade air-combat game
    this.exportPanel.setOpen(false);

    this.selectJet(this.activeJetId, true);
    this.resetFlight(true);
    this.hud.setCameraMode(this.cameraRig.getMode());
    this.exportPanel.setViewMode(this.cameraRig.getMode());
    this.input.setOrbitMode(true);
    this._bindEvents();
    this._syncAssistFlags();

    this.hud.setLoaderProgress(84, 'STREAMING NANO BANANA TEXTURE PACK...');
    const completeTextureInit = (pack) => {
      if (pack && !pack.disposed) {
        const smokeTex = getSmokeFireTexture(pack);
        if (smokeTex) {
          this.weaponSystem?.setSmokeTexture(smokeTex);
        }
        if (this.activeJet?.exportGroup) {
          applyJetTextures(this.activeJet.exportGroup, pack);
        }
      }
      this.hud.setLoaderProgress(100, 'SYSTEMS READY — SELECT JET & LAUNCH SORTIE');
      this.hud.setLoaderReady(true);
    };

    if (this.texturePack?.whenReady) {
      this.texturePack.whenReady()
        .then(completeTextureInit)
        .catch(() => {
          this.hud.setLoaderProgress(100, 'SYSTEMS READY — SELECT JET & LAUNCH SORTIE');
          this.hud.setLoaderReady(true);
        });
    } else {
      completeTextureInit(this.texturePack);
    }

    this.clock = new THREE.Clock();
    this._rafId = null;
    this._animate = this._animate.bind(this);
    this._rafId = requestAnimationFrame(this._animate);
  }

  _isOrbitMode() {
    const mode = this.cameraRig?.getMode?.();
    return mode === 'hangar' || mode === 'world-orbit';
  }

  _triggerCameraShake(intensity) {
    if (!Number.isFinite(intensity) || intensity <= 0) return;
    this._shakeIntensity = Math.min(1.5, Math.max(this._shakeIntensity, intensity));
  }

  _applyCombatCameraShake(dt, isPausedOrOrbit) {
    if (this._shakeIntensity > 0.002 && !isPausedOrOrbit) {
      this._shakePhase += dt * 58;
      const amp = this._shakeIntensity;
      this.camera.position.x += Math.sin(this._shakePhase * 1.13) * amp;
      this.camera.position.y += Math.cos(this._shakePhase * 1.47) * amp * 0.8;
      this.camera.position.z += Math.sin(this._shakePhase * 0.89) * amp * 0.6;
    }
    this._shakeIntensity = Math.max(0, this._shakeIntensity - dt * 2.4);
  }

  _handlePerfectShot(shotEvent) {
    if (!shotEvent || shotEvent.id === this._lastPerfectShotId) return;
    this._lastPerfectShotId = shotEvent.id;
    this.matchController.consumePerfectShotEvent?.();

    if (this._isOrbitMode() || this.hud.isLoaderVisible()) return;

    const isKill = shotEvent.type === 'kill';
    this.cameraRig.triggerPerfectShotCam?.({
      targetPos: shotEvent.targetPosition || shotEvent.victimPosition,
      shooterPos: shotEvent.killerPosition || this.lastFlightState?.position || this.physics.position,
      duration: isKill ? 1.35 : 0.65,
      kind: isKill ? 'kill' : 'direct',
    });

    if (isKill) {
      this._hitstopTimer = Math.max(this._hitstopTimer, 0.2);
    }
  }

  _ensureSceneAtmosphere() {
    if (!this.scene.background) {
      this.scene.background = new THREE.Color(0x7cb8e8);
    }
    if (!this.scene.fog) {
      this.scene.fog = this.world.fog || new THREE.FogExp2(0x9ecae8, 0.00021);
    }
  }

  _bindEvents() {
    window.addEventListener('resize', this._onResize);

    document.getElementById('btn-camera-mode')?.addEventListener('click', () => {
      this._cycleFlightCamera();
    });

    document.getElementById('btn-audio')?.addEventListener('click', () => {
      const muted = this.audio.toggleMute();
      const label = document.getElementById('hud-audio-label');
      if (label) label.textContent = muted ? 'OFF' : 'ON';
    });

    this.hud.onRematch(() => {
      this.resetMatch();
    });

    this.hud.onLaunchGame((jetId) => {
      this.launchGame(jetId);
    });

    this.hud.onLoaderSelectJet((jetId) => {
      this.selectJet(jetId, true);
    });

    this.hud.onOpenHangarFromLoader((jetId) => {
      this.openHangarFromLoader(jetId);
    });

    this.input.onAction((action) => {
      switch (action) {
        case 'cycleCamera':
          this._cycleFlightCamera();
          break;
        case 'toggleHangar':
          this.setStudioViewMode(
            this.cameraRig.getMode() === 'hangar' ? 'flight' : 'hangar'
          );
          break;
        case 'toggleWorldOrbit':
          this.setStudioViewMode(
            this.cameraRig.getMode() === 'world-orbit' ? 'flight' : 'world-orbit'
          );
          break;
        case 'reset':
          this.resetFlight();
          break;
        case 'resetMatch':
          this.resetMatch();
          break;
        case 'fireMissile':
          this._tryFirePlayerMissile();
          break;
        case 'deployFlare':
          this._tryDeployPlayerFlares();
          break;
        case 'toggleAutoLevel':
          this.toggleAutoLevel();
          this.hud.showToast(`Auto-Level: ${this.physics.autoLevel ? 'ON' : 'OFF'}`);
          break;
        case 'toggleInvertPitch':
          this._syncAssistFlags();
          this.hud.showToast(`Invert Pitch: ${this.input.invertPitch ? 'ON' : 'OFF'}`);
          break;
        case 'toggleMouseFlight':
          this._syncAssistFlags();
          this.hud.showToast(`Mouse Flight Aim: ${this.input.mouseActive ? 'ON' : 'OFF'}`);
          break;
        case 'selectJet1':
          if (JET_CATALOG[0]) this.selectJet(JET_CATALOG[0].id);
          break;
        case 'selectJet2':
          if (JET_CATALOG[1]) this.selectJet(JET_CATALOG[1].id);
          break;
        case 'selectJet3':
          if (JET_CATALOG[2]) this.selectJet(JET_CATALOG[2].id);
          break;
        default:
          break;
      }
    });
  }

  _onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  };

  launchGame(jetId = null) {
    const chosenId = jetId || this.hud?._loaderSelectedJetId || this.activeJetId;
    if (chosenId && chosenId !== this.activeJetId) {
      this.selectJet(chosenId, true);
    }

    this.hud.hideLoader();
    this.exportPanel.setOpen(false);
    if (this._isOrbitMode()) {
      this.setStudioViewMode('flight');
    }

    const state = this.resetMatch(true);
    this.cameraRig.clearPerfectShot?.(false);
    this.cameraRig._needsSnap = true;
    this.input.setOrbitMode(false);
    this.input.syncFlightState?.(this.lastFlightState);
    this.audio.playGameStart?.();
    this.hud.showToast('SORTIE LAUNCHED — TEAM BLUE 10v10 (05:00)', 2400);
    return state;
  }

  openHangarFromLoader(jetId = null) {
    const chosenId = jetId || this.hud?._loaderSelectedJetId || this.activeJetId;
    if (chosenId && chosenId !== this.activeJetId) {
      this.selectJet(chosenId, true);
    }
    this.hud.hideLoader();
    this.exportPanel.setOpen(true);
    this.setStudioViewMode('hangar');
  }

  selectJet(jetId, silent = false) {
    if (this.activeJet?.root) {
      this.scene.remove(this.activeJet.root);
    }

    const model = createJetModel(jetId, {
      team: 'blue',
      isPlayer: true,
      texturePack: this.texturePack,
    });
    const meta = model.meta || getJetMeta(jetId);
    this.activeJet = model;
    this.activeJetId = jetId;
    this.scene.add(model.root);

    if (meta?.specs) {
      this.physics.setSpecs(meta.specs);
    }
    this.vfx.resetTrails?.();
    this.hud.setJetMeta(meta);
    this.hud.setLoaderSelectedJet?.(jetId);
    this.exportPanel.setActiveJet(jetId);

    const state = this.lastFlightState || this.physics.getState?.() || this.physics.state;
    if (state?.position && state?.quaternion) {
      model.root.position.copy(state.position);
      model.root.quaternion.copy(state.quaternion);
    }
    model.root.visible = this._isOrbitMode() || (this.matchController ? this.matchController.playerAlive : true);

    if (!silent && meta) {
      this.hud.showToast(`Aircraft Ready: ${meta.name} (${meta.code})`);
    }
  }

  _cycleFlightCamera() {
    const current = this.cameraRig.getMode();
    if (current === 'hangar' || current === 'world-orbit') {
      this.cameraRig.setMode(this.lastFlightCameraMode || 'chase');
    } else {
      this.cameraRig.cycleMode();
      this.lastFlightCameraMode = this.cameraRig.getMode();
    }
    const mode = this.cameraRig.getMode();
    this.input.setOrbitMode(this._isOrbitMode() || Boolean(this.hud.isLoaderVisible?.()));
    this.hud.setCameraMode(mode);
    this.exportPanel.setViewMode(mode);
  }

  setStudioViewMode(mode) {
    if (mode === 'hangar') {
      const state = this.physics.getState?.() || this.physics.state;
      this.cameraRig.setMode('hangar', state?.position);
      this.hud.showToast('Hangar 3D Orbit Preview — Drag to Inspect Aircraft');
    } else if (mode === 'world-orbit') {
      this.cameraRig.setMode('world-orbit', WORLD_CENTER);
      this.hud.showToast('World Overview Orbit — Drag to Inspect Open World');
    } else {
      this.cameraRig.setMode(this.lastFlightCameraMode || 'chase');
    }
    const active = this.cameraRig.getMode();
    this.input.setOrbitMode(this._isOrbitMode() || Boolean(this.hud.isLoaderVisible?.()));
    this.hud.setCameraMode(active);
    this.exportPanel.setViewMode(active);
  }

  resetFlight(silent = false) {
    const spawn = this.world.airbaseSpawn || {
      position: new THREE.Vector3(0, 24, 620),
      heading: 0,
    };
    this.physics.reset({
      position: spawn.position.clone(),
      heading: spawn.heading ?? 0,
      speed: 145,
    });
    this.lastFlightState = this.physics.update(
      0.016,
      { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, airbrake: false },
      this.activeJet?.controlSurfaces
    );
    this._prevMach = this.lastFlightState?.mach ?? 0;
    this.input.syncFlightState?.(this.lastFlightState);

    if (this.activeJet?.root && this.lastFlightState) {
      this.activeJet.root.position.copy(this.lastFlightState.position);
      this.activeJet.root.quaternion.copy(this.lastFlightState.quaternion);
    }
    this.vfx.resetTrails?.();
    this.cameraRig.clearPerfectShot?.(false);
    if (this.cameraRig.getMode() === 'hangar' || this.cameraRig.getMode() === 'world-orbit') {
      this.setStudioViewMode('flight');
    }
    if (!silent) {
      this.hud.showToast('Airbase Takeoff Reset — Runway Heading 000°');
    }
  }

  resetMatch(silent = false) {
    this.weaponSystem.clear();
    this.aiPilotManager.resetAll();
    this.matchController.resetMatch();
    this._lockedTarget = null;
    this._gunOverheated = false;
    this._shakeIntensity = 0;
    this._hitstopTimer = 0;
    this._lastPerfectShotId = null;
    this.cameraRig.clearPerfectShot?.(false);
    this.resetFlight(true);
    if (this.activeJet?.root) {
      this.activeJet.root.visible = true;
    }
    if (!silent) {
      this.audio.playGameStart?.();
      this.hud.showToast('New 5:00 Match Started — 10v10 Team Dogfight!');
    }
    return this.matchController.getState();
  }

  firePlayerMissile() {
    return this._tryFirePlayerMissile();
  }

  deployPlayerFlares() {
    return this._tryDeployPlayerFlares();
  }

  _tryFirePlayerMissile() {
    if (this._isOrbitMode() || this.hud.isLoaderVisible() || !this.matchController.canPlayerFireMissile()) {
      return null;
    }
    const state = this.lastFlightState || this.physics.getState?.() || this.physics.state;
    if (!state?.position || !state?.quaternion) return null;

    if (!this.matchController.consumePlayerMissile()) {
      return null;
    }

    if (!this._lockedTarget?.target) {
      this._lockedTarget = this.aiPilotManager.findBestPlayerTarget(
        state.position,
        state.quaternion,
        2200,
        0.016
      );
    }

    const side = this._missilePylonSide;
    this._missilePylonSide = -side;
    _spawnOrigin.set(side * 2.8, -0.45, 0.8).applyQuaternion(state.quaternion).add(state.position);

    const meta = this.activeJet?.meta || getJetMeta(this.activeJetId);
    const targetObj = this._lockedTarget?.target || null;
    const wasLocked = Boolean(this._lockedTarget?.locked && targetObj);

    return this.weaponSystem.fireMissile({
      shooterId: 'player',
      shooterCallsign: meta?.code || 'APEX-01',
      team: 'blue',
      shooterTeam: 'blue',
      origin: _spawnOrigin,
      quaternion: state.quaternion,
      initialSpeed: state.speed || 160,
      target: targetObj,
      targetId: targetObj?.id || null,
      wasLocked,
      damage: MISSILE_DAMAGE,
    });
  }

  _tryDeployPlayerFlares() {
    if (this._isOrbitMode() || this.hud.isLoaderVisible() || !this.matchController.canPlayerDeployFlare?.()) {
      return null;
    }
    const state = this.lastFlightState || this.physics.getState?.() || this.physics.state;
    if (!state?.position || !state?.quaternion) return null;

    if (!this.matchController.consumePlayerFlare()) {
      return null;
    }

    const meta = this.activeJet?.meta || getJetMeta(this.activeJetId);
    const result = this.weaponSystem.deployFlares({
      origin: state.position,
      velocity: state.velocity,
      quaternion: state.quaternion,
      team: 'blue',
      shooterId: 'player',
      shooterCallsign: meta?.code || 'APEX-01',
      count: 6,
    });
    this.audio.playFlarePop?.();
    return result;
  }

  _tryFirePlayerGun() {
    if (this._isOrbitMode() || this.hud.isLoaderVisible()) return false;
    if (this._gunOverheated) {
      if (this.matchController.gunHeat < 0.65) {
        this._gunOverheated = false;
      } else {
        return false;
      }
    }
    if (!this.matchController.canPlayerFireGun()) return false;

    const state = this.lastFlightState || this.physics.getState?.() || this.physics.state;
    if (!state?.position || !state?.quaternion) return false;

    if (!this.matchController.consumePlayerGun()) return false;
    if (this.matchController.gunHeat >= 0.98) {
      this._gunOverheated = true;
    }

    _spawnOrigin.set(0, -0.22, -10.2).applyQuaternion(state.quaternion).add(state.position);
    _gunDir.copy(_localForward).applyQuaternion(state.quaternion);
    _gunDir.x += (Math.random() - 0.5) * 0.012;
    _gunDir.y += (Math.random() - 0.5) * 0.012;
    _gunDir.z += (Math.random() - 0.5) * 0.012;
    _gunDir.normalize();

    const meta = this.activeJet?.meta || getJetMeta(this.activeJetId);
    this.weaponSystem.fireBullet({
      shooterId: 'player',
      shooterCallsign: meta?.code || 'APEX-01',
      team: 'blue',
      origin: _spawnOrigin,
      direction: _gunDir,
      speed: 960,
      damage: 5,
      muzzleFlash: true,
    });
    return true;
  }

  getCombatState(
    aiSnapshot = null,
    controls = null,
    isOrbit = this._isOrbitMode(),
    flightState = this.lastFlightState
  ) {
    const loaderOpen = Boolean(this.hud.isLoaderVisible?.());
    const state = this.matchController.getCombatState({
      lockedTarget: this._lockedTarget,
      incomingWarning: aiSnapshot?.incomingWarning ?? this.aiPilotManager._incomingWarning,
      incomingCount: aiSnapshot?.incomingCount ?? this.aiPilotManager._incomingCount,
      incomingAttacker:
        aiSnapshot?.incomingAttacker ?? this.aiPilotManager?.getIncomingAttacker?.() ?? null,
      playerState: flightState,
      jets: aiSnapshot?.jets,
      missiles: this.weaponSystem.getActiveMissiles(),
    });
    state.gunOverheated = this._gunOverheated || state.gunHeat >= 0.98;
    state.gunFiring = Boolean(
      controls?.fireGun &&
      !isOrbit &&
      !loaderOpen &&
      state.phase === 'active' &&
      state.playerAlive &&
      !state.gunOverheated
    );
    return state;
  }

  teleportToLandmark(lm) {
    if (!lm) return;
    const h = Number.isFinite(lm.heading) ? lm.heading : 0;
    const approachDist = lm.type === 'airbase' ? 320 : 280;
    const spawnX = THREE.MathUtils.clamp(
      lm.x - Math.sin(h) * approachDist,
      -WORLD_RADIUS + 180,
      WORLD_RADIUS - 180
    );
    const spawnZ = THREE.MathUtils.clamp(
      lm.z + Math.cos(h) * approachDist,
      -WORLD_RADIUS + 180,
      WORLD_RADIUS - 180
    );
    const spawnGroundY = this.world.getHeightAt(spawnX, spawnZ);
    const targetGroundY = this.world.getHeightAt(lm.x, lm.z);
    const clearance =
      lm.type === 'city'
        ? Math.max(targetGroundY + 190, lm.y + 190)
        : lm.type === 'canyon'
          ? Math.max(targetGroundY + 55, lm.y + 10)
          : Math.max(targetGroundY + 80, lm.y + 75);
    const flyY = Math.max(spawnGroundY + 65, clearance);

    this.physics.reset({
      position: new THREE.Vector3(spawnX, flyY, spawnZ),
      heading: h,
      speed: 175,
    });
    this.lastFlightState = this.physics.update(
      0.016,
      { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, afterburner: false, airbrake: false },
      this.activeJet?.controlSurfaces
    );
    this._prevMach = this.lastFlightState?.mach ?? 0;
    this.input.syncFlightState?.(this.lastFlightState);
    if (this.activeJet?.root && this.lastFlightState) {
      this.activeJet.root.position.copy(this.lastFlightState.position);
      this.activeJet.root.quaternion.copy(this.lastFlightState.quaternion);
    }
    this.vfx.resetTrails?.();
    this.cameraRig.clearPerfectShot?.(false);
    this.setStudioViewMode('flight');
    this.hud.showToast(`Inbound Fly-Over: ${lm.name}`);
  }

  toggleAutoLevel() {
    if (typeof this.physics.toggleAutoLevel === 'function') {
      this.physics.toggleAutoLevel();
    } else if ('autoLevel' in this.physics) {
      this.physics.autoLevel = !this.physics.autoLevel;
    }
    this._syncAssistFlags();
  }

  toggleInvertPitch() {
    if (typeof this.input.toggleInvertPitch === 'function') {
      this.input.toggleInvertPitch();
    } else if ('invertPitch' in this.input) {
      this.input.invertPitch = !this.input.invertPitch;
    }
    this._syncAssistFlags();
  }

  toggleMouseFlight() {
    if (typeof this.input.toggleMouseFlight === 'function') {
      this.input.toggleMouseFlight();
    } else if ('mouseActive' in this.input) {
      this.input.mouseActive = !this.input.mouseActive;
    }
    this._syncAssistFlags();
  }

  _syncAssistFlags(controlsSnapshot = null) {
    const controls = controlsSnapshot || this.input.getControls();
    const state = this.physics.getState?.() || this.physics.state || {};
    const flags = {
      autoLevel: state.autoLevel ?? this.physics.autoLevel ?? true,
      mouseActive: Boolean(controls.mouseActive),
      invertPitch: Boolean(controls.invertPitch ?? this.input.invertPitch),
    };
    this.hud.setAssistFlags(flags);
    this.exportPanel.setAssistFlags(flags);
  }

  _animate() {
    this._rafId = requestAnimationFrame(this._animate);
    const rawDt = Math.min(this.clock.getDelta(), 0.05);
    const baseStepDt = Math.max(rawDt, 0.001);
    const elapsed = this.clock.elapsedTime;

    const camMode = this.cameraRig.getMode();
    const isOrbit = camMode === 'hangar' || camMode === 'world-orbit';
    const loaderOpen = Boolean(this.hud.isLoaderVisible?.());
    const activePlay = !isOrbit && !loaderOpen;
    this.input.setOrbitMode(!activePlay);
    const controls = this.input.getControls();

    // Brief 0.2s dramatic slow-mo hitstop on kill shots
    let stepDt = baseStepDt;
    if (this._hitstopTimer > 0 && activePlay) {
      this._hitstopTimer = Math.max(0, this._hitstopTimer - baseStepDt);
      stepDt = baseStepDt * 0.35;
    }

    const matchActive = this.matchController.phase === 'active';
    const playerAlive = this.matchController.playerAlive;

    // Pause translational physics during Loader, Hangar/World Orbit, or respawn countdown
    let flightState = this.lastFlightState;
    if ((activePlay && playerAlive) || !flightState) {
      flightState = this.physics.update(
        stepDt,
        controls,
        this.activeJet?.controlSurfaces
      );
      this.lastFlightState = flightState;
    }
    this.input.syncFlightState?.(flightState);

    // Trigger sonic boom audio on crossing Mach 1.0
    const currMach = flightState?.mach ?? 0;
    if (activePlay && playerAlive && this._prevMach < 1.0 && currMach >= 1.0) {
      this.audio.playSonicBoom?.();
      this.hud.showToast('MACH 1.0 // SUPERSONIC BOOM', 1600);
    }
    this._prevMach = currMach;

    if (this.activeJet?.root && flightState) {
      this.activeJet.root.visible = isOrbit || playerAlive;
      this.activeJet.root.position.copy(flightState.position);
      this.activeJet.root.quaternion.copy(flightState.quaternion);
    }

    this.world.update?.(stepDt, elapsed);

    const vfxResult = this.vfx.update(
      stepDt,
      flightState,
      this.activeJet,
      this.world.skyRings
    );

    if (activePlay && vfxResult?.newlyPassedRing) {
      this.audio.playRingPass();
      const cleared = this.world.skyRings.filter((r) => r.passed).length;
      this.hud.showToast(
        `Sky Ring Cleared! (${cleared} / ${this.world.skyRings.length})`
      );
    }

    if (activePlay && flightState?.crashed && !this._wasCrashed) {
      this.hud.showToast('Impact Detected — Emergency Recovery');
    }
    this._wasCrashed = Boolean(flightState?.crashed);

    // Step match timer / cooldowns during active play (pause timer while loader is open or orbiting)
    if (!loaderOpen && (!isOrbit || !matchActive)) {
      this.matchController.update(stepDt);
    }
    if (this._gunOverheated && this.matchController.gunHeat < 0.65) {
      this._gunOverheated = false;
    }

    // Target lock-on, firing, and countermeasure flares in active flight mode
    if (activePlay && matchActive && playerAlive && flightState?.position && flightState?.quaternion) {
      this._lockedTarget = this.aiPilotManager.findBestPlayerTarget(
        flightState.position,
        flightState.quaternion,
        2200,
        stepDt
      );
      if (this._lockedTarget?.inCone) {
        this.audio.playLockTone(Boolean(this._lockedTarget.locked));
      }
      if (controls.fireMissile) {
        this._tryFirePlayerMissile();
      }
      if (controls.fireGun) {
        this._tryFirePlayerGun();
      }
      if (controls.flare) {
        this._tryDeployPlayerFlares();
      }
    } else {
      this._lockedTarget = null;
    }

    // Step 10v10 AI squadrons & active projectiles/flares/explosions
    const meta = this.activeJet?.meta || getJetMeta(this.activeJetId);
    const playerCallsign = meta?.code || 'APEX-01';
    const aiSnapshot = this.aiPilotManager.update(stepDt, {
      playerState: flightState,
      playerAlive: playerAlive && activePlay,
      playerCallsign,
      weaponSystem: this.weaponSystem,
      combatActive: activePlay && matchActive,
    });

    const playerTarget =
      activePlay && matchActive
        ? this.matchController.getPlayerTarget(flightState, playerCallsign)
        : null;
    const combatTargets = playerTarget
      ? [...this.aiPilotManager.jets, playerTarget]
      : this.aiPilotManager.jets;
    this.weaponSystem.update(stepDt, combatTargets, this.world.getHeightAt);

    const pendingShot = this.matchController.consumePerfectShotEvent?.();
    if (pendingShot) {
      this._handlePerfectShot(pendingShot);
    }

    this.cameraRig.update(rawDt, flightState, this.activeJet?.root, WORLD_CENTER);
    this._applyCombatCameraShake(baseStepDt, isOrbit || loaderOpen);
    this.audio.update(flightState, isOrbit || loaderOpen);

    const combatState = this.getCombatState(aiSnapshot, controls, isOrbit, flightState);
    this._lastCombatState = combatState;
    this.hud.update(flightState, {
      skyRings: this.world.skyRings,
      landmarks: this.world.landmarks,
      worldRadius: WORLD_RADIUS,
    });
    this.hud.updateCombat(combatState, this.camera);
    this._syncAssistFlags(controls);

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this._rafId);
    window.removeEventListener('resize', this._onResize);
    this.input.dispose();
    this.audio.dispose();
    this.weaponSystem?.dispose?.();
    this.aiPilotManager?.dispose?.();
    this.vfx?.dispose?.();
    this.cameraRig?.dispose?.();
    this.skyEnvMap?.dispose?.();
    disposeTextures(this.texturePack);
    this.renderer.dispose();
  }
}

window.__FIGHTER_APP__ = new FighterJetWorldApp();
