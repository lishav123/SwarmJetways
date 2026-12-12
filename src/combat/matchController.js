import * as THREE from 'three';
import { MISSILE_DAMAGE, GUN_DAMAGE } from './weaponSystem.js';

export const MATCH_DURATION_SECONDS = 300;
export const PLAYER_MAX_HP = 100;
export const PLAYER_RESPAWN_SECONDS = 3.0;
export const PLAYER_MAX_MISSILES = 6;
export const MISSILE_FIRE_COOLDOWN = 0.55;
export const MISSILE_RELOAD_SECONDS = 1.8;
export const GUN_FIRE_COOLDOWN = 0.085;
export const PLAYER_MAX_FLARES = 6;
export const FLARE_COOLDOWN_SECONDS = 2.4;
export const FLARE_RELOAD_SECONDS = 6.5;
export const KILL_FEED_MAX = 5;

function formatClock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function cloneVec3(pos) {
  if (!pos) return new THREE.Vector3();
  return new THREE.Vector3(
    Number.isFinite(pos.x) ? pos.x : 0,
    Number.isFinite(pos.y) ? pos.y : 0,
    Number.isFinite(pos.z) ? pos.z : 0
  );
}

/**
 * Coordinates the 5-minute 10 vs 10 team battle, 5-missile-hit damage (20 HP/hit),
 * player weapon & flare stocks/cooldowns, respawn timer, kill feed, hit banners,
 * incoming attacker tracking, and Perfect Shot camera events.
 */
export class MatchController {
  /**
   * @param {object} [options]
   * @param {number} [options.durationSeconds=300]
   * @param {import('./aiPilotManager.js').AiPilotManager | null} [options.aiPilotManager]
   * @param {(state: object) => void} [options.onMatchEnd]
   * @param {(kill: object) => void} [options.onKill]
   * @param {(info: object) => void} [options.onPlayerDamaged]
   * @param {(info: object) => void} [options.onPlayerDestroyed]
   * @param {() => void} [options.onPlayerRespawn]
   * @param {(shot: object) => void} [options.onPerfectShot]
   * @param {(info: object) => void} [options.onFlareDeploy]
   */
  constructor({
    durationSeconds = MATCH_DURATION_SECONDS,
    aiPilotManager = null,
    onMatchEnd,
    onKill,
    onPlayerDamaged,
    onPlayerDestroyed,
    onPlayerRespawn,
    onPerfectShot,
    onFlareDeploy,
  } = {}) {
    this.durationSeconds =
      Number.isFinite(durationSeconds) && durationSeconds > 0
        ? durationSeconds
        : MATCH_DURATION_SECONDS;
    this.aiPilotManager = aiPilotManager;

    this.onMatchEnd = typeof onMatchEnd === 'function' ? onMatchEnd : null;
    this.onKill = typeof onKill === 'function' ? onKill : null;
    this.onPlayerDamaged = typeof onPlayerDamaged === 'function' ? onPlayerDamaged : null;
    this.onPlayerDestroyed = typeof onPlayerDestroyed === 'function' ? onPlayerDestroyed : null;
    this.onPlayerRespawn = typeof onPlayerRespawn === 'function' ? onPlayerRespawn : null;
    this.onPerfectShot = typeof onPerfectShot === 'function' ? onPerfectShot : null;
    this.onFlareDeploy = typeof onFlareDeploy === 'function' ? onFlareDeploy : null;

    this.playerMaxHp = PLAYER_MAX_HP;
    this.playerMaxMissiles = PLAYER_MAX_MISSILES;
    this.playerMaxFlares = PLAYER_MAX_FLARES;

    this._killSeq = 1;
    this._bannerSeq = 1;
    this._perfectShotSeq = 1;
    this._lastTimestamp = 0;
    this._missileReloadAccum = 0;
    this._flareReloadAccum = 0;
    this._matchEndEmitted = false;
    this._lastPlayerPosition = new THREE.Vector3(0, 120, 620);
    this._pendingPerfectShot = null;
    this._perfectShotTtl = 0;

    this.resetMatch();
  }

  _nextTimestamp() {
    this._lastTimestamp = Math.max(Date.now(), this._lastTimestamp + 1);
    return this._lastTimestamp;
  }

  _setBanner(text, kind) {
    this.lastHitBanner = {
      id: this._bannerSeq++,
      text,
      kind,
      timestamp: this._nextTimestamp(),
    };
    return this.lastHitBanner;
  }

  /**
   * Reset scores, 5:00 timer, player HP/weapons/flares, banners, and kill feed for a fresh match.
   */
  resetMatch() {
    this.blueScore = 0;
    this.redScore = 0;
    this.playerKills = 0;
    this.playerDeaths = 0;
    this.playerHitsLanded = 0;

    this.timeRemaining = this.durationSeconds;
    this.phase = 'active';
    this.winner = null;
    this._matchEndEmitted = false;

    this.playerHp = this.playerMaxHp;
    this.playerAlive = true;
    this.playerRespawnTimer = 0;

    this.playerMissiles = this.playerMaxMissiles;
    this.missileCooldown = 0;
    this.missileReloadTime = 0;
    this._missileReloadAccum = 0;

    this.playerFlares = this.playerMaxFlares;
    this.flareCooldown = 0;
    this.flareReloadTime = 0;
    this._flareReloadAccum = 0;

    this.gunCooldown = 0;
    this.gunHeat = 0;

    this.lastHitBanner = null;
    this.perfectShotEvent = null;
    this._pendingPerfectShot = null;
    this._perfectShotTtl = 0;
    this.killFeed = [];
    return this.getState();
  }

  /**
   * Step match countdown timer, weapon/flare cooldowns & reloads, banner/event TTLs, and player respawn timer.
   * @param {number} dt
   * @returns {object}
   */
  update(dt) {
    const stepDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.2) : 0.016;
    if (stepDt <= 0) return this.getState();

    // Cool down gun heat regardless of phase
    this.gunHeat = Math.max(0, this.gunHeat - stepDt * 0.34);

    if (this._perfectShotTtl > 0) {
      this._perfectShotTtl = Math.max(0, this._perfectShotTtl - stepDt);
      if (this._perfectShotTtl <= 0) {
        this.perfectShotEvent = null;
      }
    }

    if (this.phase !== 'active') {
      return this.getState();
    }

    this.timeRemaining = Math.max(0, this.timeRemaining - stepDt);

    // Weapon & flare cooldowns + auto-replenish
    this.missileCooldown = Math.max(0, this.missileCooldown - stepDt);
    this.gunCooldown = Math.max(0, this.gunCooldown - stepDt);
    this.flareCooldown = Math.max(0, this.flareCooldown - stepDt);

    if (this.playerMissiles < this.playerMaxMissiles) {
      this._missileReloadAccum += stepDt;
      this.missileReloadTime = Math.max(0, MISSILE_RELOAD_SECONDS - this._missileReloadAccum);
      if (this._missileReloadAccum >= MISSILE_RELOAD_SECONDS) {
        this._missileReloadAccum -= MISSILE_RELOAD_SECONDS;
        this.playerMissiles = Math.min(this.playerMaxMissiles, this.playerMissiles + 1);
        this.missileReloadTime =
          this.playerMissiles < this.playerMaxMissiles
            ? MISSILE_RELOAD_SECONDS - this._missileReloadAccum
            : 0;
      }
    } else {
      this._missileReloadAccum = 0;
      this.missileReloadTime = 0;
    }

    if (this.playerFlares < this.playerMaxFlares) {
      this._flareReloadAccum += stepDt;
      this.flareReloadTime = Math.max(0, FLARE_RELOAD_SECONDS - this._flareReloadAccum);
      if (this._flareReloadAccum >= FLARE_RELOAD_SECONDS) {
        this._flareReloadAccum -= FLARE_RELOAD_SECONDS;
        this.playerFlares = Math.min(this.playerMaxFlares, this.playerFlares + 1);
        this.flareReloadTime =
          this.playerFlares < this.playerMaxFlares
            ? FLARE_RELOAD_SECONDS - this._flareReloadAccum
            : 0;
      }
    } else {
      this._flareReloadAccum = 0;
      this.flareReloadTime = 0;
    }

    // Player respawn countdown
    if (!this.playerAlive) {
      this.playerRespawnTimer = Math.max(0, this.playerRespawnTimer - stepDt);
      if (this.playerRespawnTimer <= 0) {
        this.playerAlive = true;
        this.playerHp = this.playerMaxHp;
        this.playerMissiles = this.playerMaxMissiles;
        this.missileCooldown = 0;
        this.missileReloadTime = 0;
        this._missileReloadAccum = 0;
        this.playerFlares = this.playerMaxFlares;
        this.flareCooldown = 0;
        this.flareReloadTime = 0;
        this._flareReloadAccum = 0;
        this.gunHeat = 0;
        this.onPlayerRespawn?.();
      }
    }

    if (this.timeRemaining <= 0) {
      this.finishMatch();
    }

    return this.getState();
  }

  /**
   * Immediately conclude the match, compute winner from scores, and fire `onMatchEnd`.
   */
  finishMatch() {
    if (this.phase === 'finished' && this._matchEndEmitted) {
      return this.getState();
    }
    this.timeRemaining = 0;
    this.phase = 'finished';
    if (this.blueScore > this.redScore) {
      this.winner = 'blue';
    } else if (this.redScore > this.blueScore) {
      this.winner = 'red';
    } else {
      this.winner = 'draw';
    }
    if (!this._matchEndEmitted) {
      this._matchEndEmitted = true;
      this.onMatchEnd?.(this.getState());
    }
    return this.getState();
  }

  /**
   * @returns {boolean}
   */
  canPlayerFireMissile() {
    return (
      this.phase === 'active' &&
      this.playerAlive &&
      this.missileCooldown <= 0 &&
      this.playerMissiles > 0
    );
  }

  /**
   * Consume one player missile and start fire cooldown / reload timer.
   * @returns {boolean}
   */
  consumePlayerMissile() {
    if (!this.canPlayerFireMissile()) return false;
    this.playerMissiles = Math.max(0, this.playerMissiles - 1);
    this.missileCooldown = MISSILE_FIRE_COOLDOWN;
    if (this.playerMissiles < this.playerMaxMissiles) {
      this.missileReloadTime = Math.max(0, MISSILE_RELOAD_SECONDS - this._missileReloadAccum);
    }
    return true;
  }

  /**
   * @returns {boolean}
   */
  canPlayerDeployFlare() {
    return (
      this.phase === 'active' &&
      this.playerAlive &&
      this.flareCooldown <= 0 &&
      this.playerFlares > 0
    );
  }

  /**
   * Consume one player flare salvo and trigger flare banner & cooldown.
   * @returns {boolean}
   */
  consumePlayerFlare() {
    if (!this.canPlayerDeployFlare()) return false;
    this.playerFlares = Math.max(0, this.playerFlares - 1);
    this.flareCooldown = FLARE_COOLDOWN_SECONDS;
    if (this.playerFlares < this.playerMaxFlares) {
      this.flareReloadTime = Math.max(0, FLARE_RELOAD_SECONDS - this._flareReloadAccum);
    }
    this._setBanner('FLARES DEPLOYED — COUNTERMEASURES OUT', 'flare');
    this.onFlareDeploy?.({
      flaresRemaining: this.playerFlares,
      maxFlares: this.playerMaxFlares,
      cooldown: this.flareCooldown,
    });
    return true;
  }

  /**
   * @returns {boolean}
   */
  canPlayerFireGun() {
    return this.phase === 'active' && this.playerAlive && this.gunCooldown <= 0;
  }

  /**
   * Consume one autocannon shot interval and warm gun heat.
   * @returns {boolean}
   */
  consumePlayerGun() {
    if (!this.canPlayerFireGun()) return false;
    this.gunCooldown = GUN_FIRE_COOLDOWN;
    this.gunHeat = Math.min(1, this.gunHeat + 0.045);
    return true;
  }

  /**
   * Consume the pending Perfect Shot event (returns null if none pending).
   * Useful for triggering one-shot camera / hitstop effects in `src/main.js`.
   */
  consumePerfectShotEvent() {
    const evt = this._pendingPerfectShot;
    this._pendingPerfectShot = null;
    return evt;
  }

  /**
   * Apply damage to the player jet (5 missile hits * 20 HP = 100% destruction).
   * @param {number} damage
   * @param {object} [meta]
   */
  damagePlayer(
    damage,
    { shooterId = 'red-1', shooterCallsign = 'BANDIT', shooterTeam = 'red', weapon = 'missile', position = null } = {}
  ) {
    if (this.phase !== 'active' || !this.playerAlive) {
      return { damaged: false, destroyed: false, hp: this.playerHp, maxHp: this.playerMaxHp };
    }

    const dmg = Math.max(0, Number.isFinite(damage) ? damage : MISSILE_DAMAGE);
    this.playerHp = Math.max(0, this.playerHp - dmg);
    const dmgPct = Math.max(1, Math.round((dmg / this.playerMaxHp) * 100));
    const attackerName = shooterCallsign || 'BANDIT';

    this.onPlayerDamaged?.({
      hp: this.playerHp,
      maxHp: this.playerMaxHp,
      damage: dmg,
      weapon,
      shooterId,
      shooterCallsign: attackerName,
      position,
    });

    if (this.playerHp <= 0) {
      this.playerAlive = false;
      this.playerDeaths += 1;
      this.playerRespawnTimer = PLAYER_RESPAWN_SECONDS;
      this._setBanner(`DESTROYED BY ${attackerName}!`, 'destroyed');

      const killEntry = this.recordKill({
        killerId: shooterId,
        killerCallsign: attackerName,
        killerTeam: shooterTeam || 'red',
        victimId: 'player',
        victimCallsign: 'APEX-01',
        victimTeam: 'blue',
        weapon,
      });

      this.onPlayerDestroyed?.({
        killerId: shooterId,
        killerCallsign: killEntry.killerCallsign,
        weapon,
        respawnTimer: this.playerRespawnTimer,
        position,
      });

      return {
        damaged: true,
        destroyed: true,
        hp: 0,
        maxHp: this.playerMaxHp,
        kill: killEntry,
      };
    }

    this._setBanner(`HIT BY ${attackerName} (-${dmgPct}%)`, 'damaged');

    return {
      damaged: true,
      destroyed: false,
      hp: this.playerHp,
      maxHp: this.playerMaxHp,
    };
  }

  /**
   * Record a defeat/kill, increment team score + playerKills, and update the 5-entry kill feed.
   */
  recordKill({
    killerId = null,
    killerCallsign = 'UNKNOWN',
    killerTeam = 'blue',
    victimId = null,
    victimCallsign = 'TARGET',
    victimTeam = 'red',
    weapon = 'missile',
  } = {}) {
    if (this.phase === 'active') {
      if (killerTeam === 'blue' || victimTeam === 'red') {
        this.blueScore += 1;
      } else if (killerTeam === 'red' || victimTeam === 'blue') {
        this.redScore += 1;
      }

      if (killerId === 'player') {
        this.playerKills += 1;
      }
    }

    const entry = {
      id: `kill-${this._killSeq++}`,
      killerId,
      killerCallsign: killerCallsign || (killerId === 'player' ? 'APEX-01' : 'WINGMAN'),
      killerTeam,
      victimId,
      victimCallsign: victimCallsign || 'BANDIT',
      victimTeam,
      weapon: weapon || 'missile',
      timeRemaining: this.timeRemaining,
      timeFormatted: formatClock(this.timeRemaining),
    };

    this.killFeed.unshift(entry);
    if (this.killFeed.length > KILL_FEED_MAX) {
      this.killFeed.length = KILL_FEED_MAX;
    }

    this.onKill?.(entry);
    return entry;
  }

  /**
   * Unified weapon hit handler connecting WeaponSystem.onHit -> AI/Player damage -> scores ->
   * kill feed -> UX hit banners -> Perfect Shot events.
   * @param {object} hitEvent
   * @param {import('./aiPilotManager.js').AiPilotManager | null} [aiManager]
   */
  handleWeaponHit(hitEvent, aiManager = this.aiPilotManager) {
    if (!hitEvent || this.phase !== 'active') {
      return { damaged: false, destroyed: false };
    }

    const defaultDmg = hitEvent.type === 'gun' ? GUN_DAMAGE : MISSILE_DAMAGE;
    const damage = Number.isFinite(hitEvent.damage) ? hitEvent.damage : defaultDmg;
    const shooterTeam = hitEvent.shooterTeam || hitEvent.team;

    if (hitEvent.shooterId === 'player') {
      this.playerHitsLanded += 1;
    }

    const isPlayerTarget = hitEvent.targetId === 'player' || hitEvent.target?.id === 'player';
    if (isPlayerTarget) {
      return {
        targetIsPlayer: true,
        ...this.damagePlayer(damage, {
          shooterId: hitEvent.shooterId,
          shooterCallsign: hitEvent.shooterCallsign,
          shooterTeam,
          weapon: hitEvent.type,
          position: hitEvent.position,
        }),
      };
    }

    if (!aiManager) {
      return { damaged: false, destroyed: false, targetIsPlayer: false };
    }

    const outcome = aiManager.applyDamage(hitEvent.targetId, damage, {
      shooterId: hitEvent.shooterId,
      shooterCallsign: hitEvent.shooterCallsign,
      shooterTeam,
      weapon: hitEvent.type,
    });

    if (outcome.destroyed) {
      this.recordKill({
        killerId: outcome.killerId,
        killerCallsign: outcome.killerCallsign,
        killerTeam: outcome.killerTeam,
        victimId: outcome.victimId,
        victimCallsign: outcome.victimCallsign,
        victimTeam: outcome.victimTeam,
        weapon: hitEvent.type,
      });
    }

    if (hitEvent.shooterId === 'player' && outcome.damaged) {
      const targetName =
        outcome.victimCallsign ||
        hitEvent.targetCallsign ||
        hitEvent.target?.callsign ||
        'HOSTILE';
      if (outcome.destroyed) {
        this._setBanner(`BOOM! DESTROYED ${targetName}`, 'kill');
      } else {
        const pct = Math.round((outcome.hp / Math.max(1, outcome.maxHp)) * 100);
        this._setBanner(`HIT ${targetName} (${pct}% HP)`, 'hit');
      }

      // Trigger Perfect Shot event on locked missile direct hit or any missile kill
      const isMissile = hitEvent.type === 'missile';
      const isLockedHit = Boolean(hitEvent.wasLocked || hitEvent.locked);
      if (isMissile && (outcome.destroyed || isLockedHit)) {
        const targetPos = cloneVec3(hitEvent.position || outcome.victim?.position);
        const victimPos = cloneVec3(outcome.victim?.position || hitEvent.position);
        const killerPos = cloneVec3(
          hitEvent.shooterPosition || hitEvent.killerPosition || this._lastPlayerPosition
        );
        const shotEvent = {
          id: `ps-${this._perfectShotSeq++}`,
          type: outcome.destroyed ? 'kill' : 'direct',
          targetPosition: targetPos,
          victimPosition: victimPos,
          killerPosition: killerPos,
          targetCallsign: targetName,
          weapon: 'missile',
          timestamp: this._nextTimestamp(),
        };
        this.perfectShotEvent = shotEvent;
        this._pendingPerfectShot = shotEvent;
        this._perfectShotTtl = 0.55;
        this.onPerfectShot?.(shotEvent);
      }
    }

    return {
      targetIsPlayer: false,
      ...outcome,
    };
  }

  /**
   * Build target descriptor for the player jet so AI missiles/guns can hit the player.
   * @param {object} flightState
   * @param {string} [callsign='APEX-01']
   */
  getPlayerTarget(flightState, callsign = 'APEX-01') {
    if (!flightState?.position) return null;
    this._lastPlayerPosition.copy(flightState.position);
    return {
      id: 'player',
      callsign,
      team: 'blue',
      position: flightState.position,
      velocity: flightState.velocity,
      alive: this.playerAlive,
      hp: this.playerHp,
      maxHp: this.playerMaxHp,
      boundingRadius: 11,
    };
  }

  /**
   * Core match state snapshot.
   */
  getState() {
    return {
      phase: this.phase,
      timeRemaining: this.timeRemaining,
      timeFormatted: formatClock(this.timeRemaining),
      winner: this.winner,
      blueScore: this.blueScore,
      redScore: this.redScore,
      playerKills: this.playerKills,
      playerDeaths: this.playerDeaths,
      playerHitsLanded: this.playerHitsLanded,
      playerHp: this.playerHp,
      playerMaxHp: this.playerMaxHp,
      playerAlive: this.playerAlive,
      playerRespawnTimer: this.playerRespawnTimer,
      playerMissiles: this.playerMissiles,
      playerMaxMissiles: this.playerMaxMissiles,
      missileCooldown: this.missileCooldown,
      missileCycleDuration: MISSILE_FIRE_COOLDOWN,
      missileReloadTime: this.missileReloadTime,
      missileReloadDuration: MISSILE_RELOAD_SECONDS,
      playerFlares: this.playerFlares,
      playerMaxFlares: this.playerMaxFlares,
      flareCooldown: this.flareCooldown,
      flareCooldownDuration: FLARE_COOLDOWN_SECONDS,
      flareReloadTime: this.flareReloadTime,
      flareReloadDuration: FLARE_RELOAD_SECONDS,
      gunCooldown: this.gunCooldown,
      gunHeat: this.gunHeat,
      lastHitBanner: this.lastHitBanner,
      perfectShotEvent: this.perfectShotEvent,
      killFeed: this.killFeed.slice(),
    };
  }

  /**
   * Build the full `combatState` object expected by `HudController.updateCombat(combatState, camera)`.
   * @param {object} [extras]
   */
  getCombatState({
    lockedTarget = null,
    incomingWarning = false,
    incomingCount = 0,
    incomingAttacker = undefined,
    playerState = null,
    jets = null,
    missiles = null,
  } = {}) {
    if (playerState?.position) {
      this._lastPlayerPosition.copy(playerState.position);
    }

    const base = this.getState();
    const resolvedJets = Array.isArray(jets)
      ? jets
      : this.aiPilotManager
        ? this.aiPilotManager.getCombatContacts()
        : [];
    const resolvedMissiles = Array.isArray(missiles) ? missiles : [];
    const resolvedAttacker =
      incomingAttacker !== undefined
        ? incomingAttacker
        : this.aiPilotManager?.getIncomingAttacker?.() ?? null;

    return {
      ...base,
      lockedTarget,
      incomingWarning: Boolean(incomingWarning),
      incomingCount: incomingCount || 0,
      incomingAttacker: resolvedAttacker,
      jets: resolvedJets,
      missiles: resolvedMissiles,
    };
  }
}
