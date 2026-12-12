/**
 * Catalog of playable procedural fighter jets and their flight/display specs.
 */

export const JET_CATALOG = [
  {
    id: 'f22-raptor',
    name: 'F-22A Raptor',
    code: 'APEX-01',
    role: 'Stealth Air Superiority',
    filename: 'f22_raptor.obj',
    accentColor: '#38bdf8',
    stats: { speed: 92, agility: 90, stealth: 98 },
    specs: {
      maxSpeed: 340,
      cruiseSpeed: 150,
      minSpeed: 42,
      acceleration: 95,
      pitchRate: 1.7,
      rollRate: 2.8,
      yawRate: 0.7,
      afterburnerMultiplier: 1.55,
    },
  },
  {
    id: 'su57-strike',
    name: 'Su-57 Felon',
    code: 'STRIKE-02',
    role: 'Supercruise Strike Fighter',
    filename: 'su57_felon.obj',
    accentColor: '#fb7185',
    stats: { speed: 96, agility: 95, stealth: 84 },
    specs: {
      maxSpeed: 365,
      cruiseSpeed: 160,
      minSpeed: 38,
      acceleration: 105,
      pitchRate: 1.95,
      rollRate: 3.1,
      yawRate: 0.85,
      afterburnerMultiplier: 1.6,
    },
  },
  {
    id: 'x02-valkyrie',
    name: 'X-02S Valkyrie',
    code: 'PROTO-03',
    role: 'Forward-Swept Interceptor',
    filename: 'x02_valkyrie.obj',
    accentColor: '#34d399',
    stats: { speed: 100, agility: 98, stealth: 90 },
    specs: {
      maxSpeed: 410,
      cruiseSpeed: 175,
      minSpeed: 40,
      acceleration: 120,
      pitchRate: 2.15,
      rollRate: 3.4,
      yawRate: 0.95,
      afterburnerMultiplier: 1.65,
    },
  },
];

const JET_BY_ID = new Map(JET_CATALOG.map((jet) => [jet.id, jet]));

/**
 * Look up metadata for a jet ID, falling back to the default Raptor entry.
 * @param {string} jetId
 */
export function getJetMeta(jetId) {
  return JET_BY_ID.get(jetId) ?? JET_CATALOG[0];
}
