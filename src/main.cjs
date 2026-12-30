'use strict';
const { app, BrowserWindow, safeStorage, dialog } = require('electron');
const path = require('node:path');
// macOS: Maxwell's own temporary files outside the /var link, so its link checks pass (1.1).
require('./platform.cjs').realTemp();
const { Host } = require('./host.cjs');
const { createWindow } = require('./window.cjs');
const cli = require('./cli.cjs');
const api = require('./api.cjs');
const { readMeters } = require('./meters.cjs');
require('./file-window.cjs').registerScheme();
// Build check (0.96, tools/fuse-check.cjs): prove the fused Maxwell.exe loaded Maxwell's
// modules from the integrity-checked app.asar, then exit before any profile or lock.
if (process.env.MAXWELL_FUSE_PROBE === '1' && process.argv.includes('--fuse-probe')) {
  process.stdout.write('maxwell-fuse-probe ' + require('../package.json').version + '\n', () => app.exit(0));
  return;
}

const folders = require('./profile-folder.cjs');
// Maxwell or Maxwell Master (docs/MASTER.md): each has its own name, profile, app ID and projects.
const edition = require('./edition.cjs').current({ packaged: app.isPackaged });
app.setName(edition.name);
// Linux port: a keyring for the profile key on every desktop (see platform.passwordStore).
{ const store = require('./platform.cjs').passwordStore(); if (store) app.commandLine.appendSwitch('password-store', store); }
// From 0.63.0 the app ID, like the install folder and executable, is Maxwell's.
// Setup gives the Start menu shortcut the same ID, so notifications say Maxwell.
app.setAppUserModelId(edition.appId);
app.setPath('userData', edition.master ? path.join(app.getPath('appData'), edition.profile) : folders.profileDir(app.getPath('appData')));
let mainHost = null;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  require('./crash-log.cjs').install({ app, dir: app.getPath('userData'), version: require('../package.json').version, dialog });
  app.on('second-instance', (_event, argv) => {
    // A taskbar jump list task (0.90) opens a new chat in the running Maxwell.
    if (mainHost?.desktop?.launch(argv)) return;
    const w = BrowserWindow.getAllWindows()[0];
    if (w?.isMinimized()) w.restore();
    w?.show();
    w?.focus();
  });
  app.whenReady().then(async () => {
    cli.configureAgy(path.resolve(app.isPackaged ? path.dirname(process.execPath) : __dirname,
      app.isPackaged ? '../tools/agy.exe' : '../dist/tools/agy.exe'));
    const colab = path.resolve(app.isPackaged ? path.dirname(process.execPath) : __dirname,
      app.isPackaged ? '../tools' : '../dist/tools','colab/runtime/Scripts/colab-mcp.exe');
    const colabExe = require('node:fs').lstatSync(colab,{throwIfNoEntry:false})?.isFile() ? colab : undefined;
    // The profile key (0.76): unlocked once with safeStorage's asynchronous API;
    // the first start converts files from earlier versions after copying them.
    const vault = await require('./vault.cjs').createVault({ storage:safeStorage, dir:app.getPath('userData'), localState:path.join(app.getPath('userData'),'Local State') });
    const host = new Host({ dir:app.getPath('userData'), vault, cli, api, readMeters, colabExe,
      projectRoot:edition.master ? path.join(app.getPath('documents'), edition.projects) : folders.home(app.getPath('documents')), edition });
    // A missing or unavailable external library shouldn't block ordinary chats.
    try {require('./projects.cjs').ensureRoot(require('./workspace.cjs').root(host));} catch { /* Projects shows the specific issue. */ }
    // MAXWELL.md, shared context for every assistant (0.79), with a comment explaining it.
    try {require('./instructions.cjs').ensureShared(require('./workspace.cjs').root(host));} catch { /* Optional. */ }
    await host.scan();
    // Temporary folders an earlier live check could not remove (0.80.1).
    setTimeout(() => { try { require('./live-runners.cjs').sweep(); } catch { /* Optional. */ } }, 30_000).unref?.();
    // Reopened by "Update now": a non-zero Setup result means this version stayed in place.
    const result = require('./updater.cjs').updateResult();
    if (result && result.code !== 0) host.updateFailed = { code: result.code, version: require('../package.json').version };
    // The Update now live check (0.75) records itself: reopened on a new version, or not.
    if (result && (result.code !== 0 || host.updated)) try {
      const v = require('../package.json').version;
      require('./live-checks.cjs').record(host.dir, 'update', result.code === 0 && host.updated ? 'pass' : 'fail',
        'Automatic: ' + (result.code === 0 && host.updated ? 'Update now installed ' + v + (host.updated.from ? ' over ' + host.updated.from : '') + ' and reopened Maxwell.' : 'Setup ended with code ' + result.code + '.'), v);
    } catch { /* A check record must never stop Maxwell opening. */ }
    // Started by Windows at sign-in (0.89): wait in the notification area.
    const win = await createWindow(host, true, { hidden: require('./desktop-shell.cjs').startHidden(process.argv, host.db.prefs) });
    mainHost = host;
    host.desktop?.launch(process.argv);
    if (host.recovered) {
      const { backup, damaged } = host.recovered;
      dialog.showMessageBox(win, { type:'warning', title:'Maxwell', buttons:['OK'], noLink:true,
        message:'Maxwell restored an earlier copy of your profile.',
        detail:'The saved profile was '+(damaged?'unreadable':'missing')+', so Maxwell opened its most recent backup ('+backup+
          '). Chats and settings changed after that backup may be missing.'+
          (damaged?' The unreadable file was kept in the profile folder as '+damaged+'.':'')+
          '\n\nReview chat permissions, connected tools and saved keys before continuing. The backup may restore access you previously removed.' });
    }
    const available = Object.keys(host.clis).filter(id => host.clis[id].available);
    await Promise.allSettled(available.map(id => host.status(id)));
    if (!win.isDestroyed()) {
      host.push('connections',host.view().connections);
      for (const id of available) {
        if (host.sessions[id] === true) host.catalog(id).then(choices => {
          host.push('choices',{id,choices});
        }).catch(()=>{}); // Offline choices remain accessible with manual refresh.
      }
      host.poll();
      // Quiet checks 15 seconds after the start and then every hour, since Maxwell keeps
      // running in the notification area (0.92, hourly since 0.94.1), and when the window comes
      // to the front after 15 minutes or more. A newer version shows as the Update pill.
      // Failures, such as a private repository without a token, stay silent.
      // Maxwell Master never takes a stable Maxwell update; its own channel comes in M1.
      const updates = edition.master ? { soon() {}, stop() {} } : require('./update-check.cjs').startChecks({ host, alive: () => !win.isDestroyed() });
      // Maxwell Master's own previews: the installed copy on Windows checks every hour,
      // downloads a newer one and installs it when idle or on quit (master-selfupdate.cjs).
      if (host.master) {
        const selfUpdate = require('./master-selfupdate.cjs');
        host.master.afterStart(selfUpdate.result());
        const auto = selfUpdate.startAuto({ engine: host.master, host, app, win, hiddenArg: require('./desktop-shell.cjs').HIDDEN_ARG });
        if (selfUpdate.installed()) host.master.selfUpdates = { installDir: selfUpdate.installDir(), install: () => auto.install() };
        win.once('closed', () => auto.stop());
      }
      const front = () => { updates.soon()?.catch?.(() => {}); };
      win.on('focus', front);
      win.once('closed', () => { updates.stop(); win.removeListener('focus', front); });
      const timer=setInterval(()=>host.poll(),600000);
      // Scheduled tasks check every 30 seconds and catch up once after a start.
      const scheduled=setInterval(()=>host.scheduler.tick().catch(()=>{}),30000);
      setTimeout(()=>host.scheduler.tick().catch(()=>{}),20000);
      win.once('closed',()=>{clearInterval(timer);clearInterval(scheduled);});
    }
  }).catch(e => {
    dialog.showErrorBox('Unable to open Maxwell',e.message + '\nYour existing profile has been left in place.');
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
}
