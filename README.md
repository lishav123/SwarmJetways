# SwarmJetways

A 3D browser-based **10v10 Fighter Jet Air Combat & Open World Studio** built with Three.js and Vite — featuring a 5-minute team dogfight across an island-ocean archipelago, naval strike group, procedural PBR textures, dynamic combat audio, mobile touch controls, and instant Wavefront `.obj` exporting.

## Features

- **10v10 Team Air Combat (5:00 Match):** Fly with 9 Blue Team AI wingmen against 10 Red Team AI fighters across a 4.8 km open-world map (`F-22A Raptor`, `Su-57 Felon`, and `X-02S Valkyrie`).
- **Tactical Weapons & Countermeasures:** Lock-on homing air-to-air missiles (20 HP per hit; 5 hits = 100% destruction), high-velocity 20mm autocannon tracers, and countermeasure flares (`KeyX` / mobile Flare button) that decoy incoming missiles.
- **Unmistakable IFF & Perfect Shot Camera:** Distinct Blue vs Red aircraft liveries, screen-space IFF markers with 5-pip enemy armor bars, off-screen target direction arrow, hitmarkers, kill feed, and dramatic Perfect Shot camera + hitstop on locked hits and kills.
- **PBR Textures & Sky Reflections:** Seamless procedural PNG textures (`./textures/*.png`) for ocean waves/normals, rocky terrain, airbase runway asphalt, city glass facades, naval warship decks, stealth RAM panels, and volumetric missile smoke/explosion puffs paired with PMREM sky reflections.
- **Responsive Desktop & Mobile Controls:** Full keyboard/mouse flight on desktop and automatic virtual thumbstick + touch action buttons (`MISSILE`, `GUN`, `FLARE`, `BOOST/AB`, `THR`) on touch/mobile devices.
- **3D Hangar & Wavefront `.obj` Studio:** Inspect aircraft or the open world in orbit mode and export origin-aligned `.obj` meshes (`f22_raptor.obj`, `su57_felon.obj`, `x02_valkyrie.obj`, `open_world.obj`, `open_world_terrain.obj`, `open_world_structures.obj`).

## Controls

### Desktop
| Key / Input | Action |
| --- | --- |
| `W` / `S` | Pitch Down / Up |
| `A` / `D` | Roll Left / Right |
| `Q` / `E` | Rudder Yaw Left / Right |
| `Shift` / `Ctrl` | Throttle Up / Down |
| `Space` | Afterburner Boost |
| `B` | Airbrake |
| `F` / `Enter` / `LMB` | Fire Homing Missile |
| `G` / `RMB` | Fire 20mm Autocannon |
| `X` | Deploy Countermeasure Flares |
| `C` | Cycle Flight Camera (`Chase` / `Action` / `Cockpit`) |
| `H` / `O` | Toggle Hangar / World Orbit Preview |
| `1` / `2` / `3` | Switch Aircraft (`F-22A` / `Su-57` / `X-02S`) |
| `L` / `M` / `V` | Toggle Auto-Level / Mouse Aim / Invert Pitch |
| `R` / `N` | Reset Takeoff / Reset 5:00 Match |

### Mobile / Touch
- Automatically activates on coarse-pointer / touch screens: left virtual analog thumbstick for pitch & roll, vertical throttle slider, and dedicated `MISSILE`, `GUN`, `FLARE`, and `AB` buttons.

## Local Development & Build

```bash
npm install
npm run dev       # Start local dev server
npm run build     # Build static bundle into dist/
npm run preview   # Preview built bundle locally
```

### Verification Tests

```bash
node ./tests/verifyExports.mjs   # Verify OBJ exports, textures, flight physics & 10v10 combat
node ./tests/verifyRuntime.mjs   # Headless Chromium desktop/mobile runtime & download tests
```

## Static Deployment (GitHub Pages)

- Built with `base: './'` in `vite.config.js` so relative `./assets/` and `./textures/` paths resolve cleanly on GitHub Pages (`/SwarmJetways/`) or any static host.
- Pre-built static output is committed in both `docs/` (for branch-based GitHub Pages from `main/docs`) and `dist/`, alongside `.github/workflows/deploy.yml` for automated GitHub Actions Pages deployment.
