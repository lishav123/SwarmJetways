export class ExportPanel {
  constructor({
    jetsCatalog,
    getJetExportGroup,
    worldExports,
    landmarks,
    exporter,
    callbacks,
  }) {
    this.jetsCatalog = jetsCatalog;
    this.getJetExportGroup = getJetExportGroup;
    this.worldExports = worldExports;
    this.landmarks = landmarks || [];
    this.exporter = exporter;
    this.callbacks = callbacks || {};

    this.activeJetId = jetsCatalog[0]?.id || 'f22-raptor';
    this.isOpen = true;
    this.jetStatsCache = new Map();
    this.worldStatsCache = new Map();

    this.elPanel = document.getElementById('studio-panel');
    this.elToggleBtn = document.getElementById('btn-toggle-studio');
    this.elCloseBtn = document.getElementById('btn-close-studio');
    this.elJetCards = document.getElementById('jet-cards-container');
    this.elLandmarkList = document.getElementById('landmark-list');
    this.elExportStatus = document.getElementById('export-status-box');
    this.elActiveJetTitle = document.getElementById('active-jet-export-title');
    this.elActiveJetMeta = document.getElementById('meta-export-active-jet');
    this.elMetaAll = document.getElementById('meta-export-all');
    this.elMetaTerrain = document.getElementById('meta-export-terrain');
    this.elMetaStructures = document.getElementById('meta-export-structures');

    this.elModeTabs = Array.from(document.querySelectorAll('.mode-tab'));
    this.elBtnAutoLevel = document.getElementById('btn-toggle-autolevel');
    this.elBtnInvert = document.getElementById('btn-toggle-invert');
    this.elBtnMouse = document.getElementById('btn-toggle-mouse');
    this.elBtnReset = document.getElementById('btn-reset-flight');

    this._bindEvents();
    this._renderJetCards();
    this._renderLandmarks();
    this.setOpen(true);
    this.refreshGeometryStats();
  }

  _bindEvents() {
    this.elToggleBtn?.addEventListener('click', () => this.setOpen(!this.isOpen));
    this.elCloseBtn?.addEventListener('click', () => this.setOpen(false));

    for (const tab of this.elModeTabs) {
      tab.addEventListener('click', () => {
        const mode = tab.dataset.mode;
        this.callbacks.onSetViewMode?.(mode);
      });
    }

    document.getElementById('btn-export-world-all')?.addEventListener('click', () => {
      this._triggerExport('world-all', this.worldExports.all, 'open_world.obj', {
        centerAtOrigin: false,
        resetRootTransform: true,
      });
    });

    document.getElementById('btn-export-terrain')?.addEventListener('click', () => {
      this._triggerExport('world-terrain', this.worldExports.terrain, 'open_world_terrain.obj', {
        centerAtOrigin: false,
        resetRootTransform: true,
      });
    });

    document.getElementById('btn-export-structures')?.addEventListener('click', () => {
      this._triggerExport('world-structures', this.worldExports.structures, 'open_world_structures.obj', {
        centerAtOrigin: false,
        resetRootTransform: true,
      });
    });

    document.getElementById('btn-export-active-jet')?.addEventListener('click', () => {
      this.exportJetById(this.activeJetId);
    });

    this.elBtnReset?.addEventListener('click', () => this.callbacks.onResetFlight?.());
    this.elBtnAutoLevel?.addEventListener('click', () => this.callbacks.onToggleAutoLevel?.());
    this.elBtnInvert?.addEventListener('click', () => this.callbacks.onToggleInvertPitch?.());
    this.elBtnMouse?.addEventListener('click', () => this.callbacks.onToggleMouseFlight?.());
  }

  setOpen(open) {
    this.isOpen = Boolean(open);
    this.elPanel?.classList.toggle('collapsed', !this.isOpen);
    document.body.classList.toggle('studio-open', this.isOpen);
  }

  setViewMode(cameraMode) {
    const activeTab =
      cameraMode === 'hangar'
        ? 'hangar'
        : cameraMode === 'world-orbit'
          ? 'world-orbit'
          : 'flight';

    for (const tab of this.elModeTabs) {
      tab.classList.toggle('active', tab.dataset.mode === activeTab);
    }
  }

  setAssistFlags({ autoLevel, mouseActive, invertPitch }) {
    this.elBtnAutoLevel?.classList.toggle('active', Boolean(autoLevel));
    this.elBtnMouse?.classList.toggle('active', Boolean(mouseActive));
    this.elBtnInvert?.classList.toggle('active', Boolean(invertPitch));
  }

  setActiveJet(jetId) {
    this.activeJetId = jetId;
    const cards = this.elJetCards?.querySelectorAll('.jet-card') || [];
    for (const card of cards) {
      card.classList.toggle('active', card.dataset.jetId === jetId);
    }

    const meta = this.jetsCatalog.find((j) => j.id === jetId);
    if (meta && this.elActiveJetTitle) {
      this.elActiveJetTitle.textContent = `Active Jet (${meta.name})`;
    }
    this._updateActiveJetExportMeta();
  }

  _estimateBytes(stats) {
    if (!stats) return 0;
    if (typeof stats.byteSize === 'number') return stats.byteSize;
    return stats.vertexCount * 68 + stats.triangleCount * 34;
  }

  _formatStatsLine(stats, exact = false) {
    if (!stats) return 'Unavailable';
    const { formatNumber, formatBytes } = this.exporter;
    const prefix = exact ? '' : '~';
    return `${formatNumber(stats.vertexCount)} verts · ${formatNumber(stats.triangleCount)} tris · ${prefix}${formatBytes(this._estimateBytes(stats))}`;
  }

  refreshGeometryStats() {
    const { inspectExportGroup } = this.exporter;

    if (this.worldExports.all) {
      this.worldStatsCache.set('world-all', inspectExportGroup(this.worldExports.all));
    }
    if (this.worldExports.terrain) {
      this.worldStatsCache.set('world-terrain', inspectExportGroup(this.worldExports.terrain));
    }
    if (this.worldExports.structures) {
      this.worldStatsCache.set('world-structures', inspectExportGroup(this.worldExports.structures));
    }

    if (this.elMetaAll) {
      this.elMetaAll.textContent = this._formatStatsLine(this.worldStatsCache.get('world-all'));
    }
    if (this.elMetaTerrain) {
      this.elMetaTerrain.textContent = this._formatStatsLine(this.worldStatsCache.get('world-terrain'));
    }
    if (this.elMetaStructures) {
      this.elMetaStructures.textContent = this._formatStatsLine(this.worldStatsCache.get('world-structures'));
    }

    for (const jet of this.jetsCatalog) {
      try {
        const grp = this.getJetExportGroup(jet.id);
        const stats = inspectExportGroup(grp);
        this.jetStatsCache.set(jet.id, stats);
        const metaEl = document.getElementById(`jet-obj-meta-${jet.id}`);
        if (metaEl) {
          metaEl.textContent = this._formatStatsLine(stats);
        }
      } catch {
        // Ignore if jet builder is still initializing
      }
    }

    this._updateActiveJetExportMeta();
  }

  _updateActiveJetExportMeta() {
    const stats = this.jetStatsCache.get(this.activeJetId);
    if (this.elActiveJetMeta) {
      this.elActiveJetMeta.textContent = this._formatStatsLine(stats, Boolean(stats?.byteSize));
    }
  }

  _renderJetCards() {
    if (!this.elJetCards) return;
    this.elJetCards.innerHTML = '';

    this.jetsCatalog.forEach((jet, index) => {
      const card = document.createElement('div');
      card.className = `jet-card${jet.id === this.activeJetId ? ' active' : ''}`;
      card.dataset.jetId = jet.id;
      card.style.setProperty('--jet-accent', jet.accentColor || '#38bdf8');

      card.innerHTML = `
        <div class="jet-card-top">
          <div>
            <div class="jet-card-title">${jet.name}</div>
            <div class="jet-card-sub">${jet.code} · ${jet.role}</div>
          </div>
          <div class="jet-card-actions">
            <span class="jet-key-badge">[${index + 1}]</span>
          </div>
        </div>
        <div class="jet-stats-bars">
          <div class="jet-stat-item">
            <span>SPD ${jet.stats.speed}</span>
            <div class="jet-stat-track"><div class="jet-stat-fill" style="width:${jet.stats.speed}%"></div></div>
          </div>
          <div class="jet-stat-item">
            <span>AGL ${jet.stats.agility}</span>
            <div class="jet-stat-track"><div class="jet-stat-fill" style="width:${jet.stats.agility}%"></div></div>
          </div>
          <div class="jet-stat-item">
            <span>STL ${jet.stats.stealth}</span>
            <div class="jet-stat-track"><div class="jet-stat-fill" style="width:${jet.stats.stealth}%"></div></div>
          </div>
        </div>
        <div class="jet-card-footer">
          <span class="jet-obj-meta" id="jet-obj-meta-${jet.id}">Inspecting mesh...</span>
          <button type="button" class="btn-export btn-export-sm" data-export-jet="${jet.id}">
            Export .obj
          </button>
        </div>
      `;

      card.addEventListener('click', () => {
        this.callbacks.onSelectJet?.(jet.id);
      });

      const exportBtn = card.querySelector(`[data-export-jet="${jet.id}"]`);
      exportBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.exportJetById(jet.id);
      });

      this.elJetCards.appendChild(card);
    });
  }

  _renderLandmarks() {
    if (!this.elLandmarkList) return;
    this.elLandmarkList.innerHTML = '';

    for (const lm of this.landmarks) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-landmark';
      btn.innerHTML = `${lm.name}<small>${String(lm.type || 'sector').toUpperCase()} · ${Math.round(lm.y)}m</small>`;
      btn.addEventListener('click', () => {
        this.callbacks.onTeleportLandmark?.(lm);
      });
      this.elLandmarkList.appendChild(btn);
    }
  }

  exportJetById(jetId) {
    const meta = this.jetsCatalog.find((j) => j.id === jetId);
    if (!meta) return;
    const exportGroup = this.getJetExportGroup(jetId);
    const result = this._triggerExport(`jet-${jetId}`, exportGroup, meta.filename, {
      centerAtOrigin: true,
      resetRootTransform: true,
    });
    if (result?.stats) {
      this.jetStatsCache.set(jetId, result.stats);
      const metaEl = document.getElementById(`jet-obj-meta-${jetId}`);
      if (metaEl) metaEl.textContent = this._formatStatsLine(result.stats, true);
      if (jetId === this.activeJetId) {
        this._updateActiveJetExportMeta();
      }
    }
  }

  _triggerExport(key, group, filename, options) {
    if (!group) return null;
    try {
      const result = this.exporter.downloadObjFile(group, filename, options);
      const { stats } = result;
      const { formatNumber, formatBytes } = this.exporter;

      if (key === 'world-all') {
        this.worldStatsCache.set('world-all', stats);
        if (this.elMetaAll) this.elMetaAll.textContent = this._formatStatsLine(stats, true);
      } else if (key === 'world-terrain') {
        this.worldStatsCache.set('world-terrain', stats);
        if (this.elMetaTerrain) this.elMetaTerrain.textContent = this._formatStatsLine(stats, true);
      } else if (key === 'world-structures') {
        this.worldStatsCache.set('world-structures', stats);
        if (this.elMetaStructures) this.elMetaStructures.textContent = this._formatStatsLine(stats, true);
      }

      if (this.elExportStatus) {
        this.elExportStatus.textContent =
          `Exported ${filename}: ${formatNumber(stats.triangleCount)} tris, ` +
          `${formatNumber(stats.vertexCount)} verts (${formatBytes(stats.byteSize)}) in ${Math.round(stats.durationMs)} ms.`;
      }

      this.callbacks.onExportComplete?.(result);
      return result;
    } catch (err) {
      if (this.elExportStatus) {
        this.elExportStatus.textContent = `Export failed for ${filename}: ${err?.message || err}`;
      }
      return null;
    }
  }
}
