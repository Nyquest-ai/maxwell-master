'use strict';
// Setup file names and release titles by version. The app was Gambit up to
// 0.47.0, Nyquest Maxwell from 0.48.0 and Maxwell from 0.63.0. An installed
// copy only recognises its own Setup name, so each release also carries the
// same installer under every earlier name.
const fs = require('node:fs');
const path = require('node:path');
const { newer } = require('./release-guard.cjs');

const renamed = version => !newer('0.63.0', version);
const setupName = version => (renamed(version) ? 'Maxwell' : 'Nyquest-Maxwell') + '-Setup-' + version + '-x64.exe';
const copies = version => [...(renamed(version) ? ['Nyquest-Maxwell'] : []), 'Gambit'].map(name => name + '-Setup-' + version + '-x64.exe');
// The Linux packages (1.0): a .deb for /opt/Maxwell and a .tar.gz to run from a folder.
// src/updater.cjs looks for the same names.
const linuxNames = version => ['maxwell_' + version + '_amd64.deb', 'Maxwell-' + version + '-linux-x64.tar.gz'];
// The macOS disk images (1.0), one for Apple silicon (arm64) and one for Intel Macs (x64),
// each built on a Mac of that kind. src/updater.cjs looks for the same names.
const MAC_ARCHES = ['arm64', 'x64'];
const macName = (version, arch) => 'Maxwell-' + version + '-mac-' + arch + '.dmg';
const macNames = version => MAC_ARCHES.map(arch => macName(version, arch));
const releaseTitle = version => (renamed(version) ? 'Maxwell ' : 'Nyquest Maxwell ') + version;
// Since 0.70 release notes are committed in docs/release-notes, so the release
// workflow and every PC publish the same text. Earlier notes stayed in dist/release.
const notesFile = (root, version) => {
  const committed = path.join(root, 'docs', 'release-notes', version + '.md');
  const local = path.join(root, 'dist', 'release', 'notes-' + version + '.md');
  return fs.existsSync(committed) || !fs.existsSync(local) ? committed : local;
};

// Maxwell Master previews (docs/MASTER.md): label is the tag without master-v, such as 1.2.0-rc.1.
const masterLabel = (env = process.env, version = require('../package.json').version) => /^\d+\.\d+\.\d+(-rc\.\d{1,3})?$/.test(env.MASTER_LABEL || '') ? env.MASTER_LABEL : version;
const masterName = (label, platform, ext) => 'Maxwell-Master-' + label + '-' + platform + ext;
module.exports = { masterLabel, masterName, setupName, copies, linuxNames, macName, macNames, MAC_ARCHES, releaseTitle, notesFile };
