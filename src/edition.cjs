'use strict';
// Which Maxwell this is (Master M0, docs/MASTER.md): the standard app, or Maxwell Master,
// the edition that improves and releases Maxwell. The build records the edition in the
// packaged package.json (maxwellEdition). A source checkout may choose with
// MAXWELL_EDITION=master; a packaged app ignores that variable, so an environment
// setting can never turn an everyday install into Master.
const EDITIONS = Object.freeze({
  standard: Object.freeze({
    id: 'standard', master: false, name: 'Maxwell', profile: 'Maxwell', appId: 'Maxwell.Desktop',
    projects: 'Maxwell', channel: 'stable', tagPrefix: 'v'
  }),
  master: Object.freeze({
    id: 'master', master: true, name: 'Maxwell Master', profile: 'Maxwell Master', appId: 'Maxwell.Master',
    projects: 'Maxwell Master', channel: 'master', tagPrefix: 'master-v',
    notice: 'Maxwell Master works on its own to improve Maxwell. It spends tokens from the accounts you connect and pushes branches to the repository you choose. Use Maxwell for everyday work.'
  })
});

function current({ manifest = require('../package.json'), env = process.env, packaged = false } = {}) {
  const built = manifest?.maxwellEdition;
  if (built !== undefined) return EDITIONS[built] || EDITIONS.standard;
  if (!packaged && env.MAXWELL_EDITION === 'master') return EDITIONS.master;
  return EDITIONS.standard;
}

module.exports = { EDITIONS, current };
