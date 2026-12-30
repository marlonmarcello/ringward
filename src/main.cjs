const { app, BrowserWindow, Menu, dialog, ipcMain, nativeImage, safeStorage, screen, shell } = require('electron');
const { writeFileSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Manager } = require('./manager.cjs');
const { atomicWrite, detect, exists } = require('./platform.cjs');
const { assertNoExternalHooks } = require('./reshade.cjs');
const { restoreWindowState } = require('./window-state.cjs');
const { AppUpdates, previewDefault } = require('./app-updates.cjs');
const { Storage } = require('./storage.cjs');
const { MOD_ARCHIVE } = require('./archive.cjs');
const nexus = require('./nexus.cjs');

app.setName('Ringward');
app.setAppUserModelId('app.ringward.manager');
const urls = {
  apiKey: 'https://www.nexusmods.com/users/myaccount?tab=api%20access',
  eldenSliders: 'https://eldensliders.com/',
  eldenBling: 'https://eldenblingsliders.com/',
  me3: 'https://github.com/garyttierney/me3/releases/latest',
  smithbox: 'https://github.com/vawser/Smithbox/releases/tag/2.2.6',
  reshade: 'https://reshade.me/'
};
let window;
let manager;
let updates;
let storage;
let restarting = false;
let account = null;
let credential = '';
let credentialError = false;
let busy;
let backgroundWrite;
let lookups = Promise.resolve();
let steamLaunchUntil = 0;

function send(channel, data) {
  if (window && !window.isDestroyed()) window.webContents.send(channel, data);
}

async function saveAccount(key, identity) {
  if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Windows credential encryption is unavailable.');
  const cipher = await safeStorage.encryptStringAsync(JSON.stringify({ key, account: identity }));
  await atomicWrite(manager.at('nexus-key.bin'), cipher);
}

async function getState() {
  return { ...manager.snapshot(), tools: await manager.toolStatus(), account, credentialError,
    updates: updates.snapshot(), storage: { directory: storage.root,
      library: manager.at('library'), backups: manager.at('backups') } };
}

function checkUpdates() {
  return updates.check(manager.state.settings.updatePreviews ?? previewDefault(updates.version));
}

function register(name, handler, exclusive = false) {
  ipcMain.handle(name, async (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('Unknown request source.');
    }
    if (restarting) throw new Error('Ringward is restarting with the new storage location.');
    if (exclusive && busy) throw new Error('Wait for the current operation to finish.');
    if (exclusive) busy = Promise.withResolvers();
    try {
      if (exclusive) await backgroundWrite;
      return await handler(...args);
    } finally {
      if (exclusive) {
        busy.resolve();
        busy = null;
        send('operation:progress', null);
      }
    }
  });
}

function identifyImports(imported) {
  const key = credential;
  const active = () => !restarting && key === credential && manager.state.settings.autoNexus !== false;
  const ids = imported.filter(item => item.id).map(item => item.id);
  if (!key || !active() || !ids.length) return;
  lookups = lookups.then(() => manager.identifyArchives(ids, key, {
    active,
    write: async task => {
      while (busy) await busy.promise;
      backgroundWrite = task();
      try { await backgroundWrite; } finally { backgroundWrite = null; }
    }
  })).then(report => {
    if (active()) send('nexus:identified', report);
  }).catch(error => send('nexus:identified', { error: error.message }));
}

async function reveal(file) {
  if (!await exists(file)) throw new Error('This path is unavailable.');
  const error = await shell.openPath(file);
  if (error) throw new Error(error);
}

function registerActions() {
  const secret = manager.at('nexus-key.bin');
  const pages = new nexus.PageCache(path.join(storage.defaultRoot, 'nexus-pages'), cover => {
    const image = nativeImage.createFromDataURL(cover);
    if (image.isEmpty()) return;
    const { width, height } = image.getSize();
    return image.resize(width >= height ? { width: 160 } : { height: 160 }).toDataURL();
  });
  register('state', getState);
  register('profile:edit', data => manager.editProfile(data), true);
  register('profile:mod', data => manager.profileMod(data), true);
  register('mods:import', async (mode, profile, dropped) => {
    if (mode === 'drop' && !Array.isArray(dropped)) throw new Error('No files were dropped.');
    const folder = mode === 'folder';
    const preset = mode === 'preset';
    const visual = mode === 'reshade';
    const selection = mode === 'drop' ? { filePaths: dropped } : await dialog.showOpenDialog(window, {
      title: visual ? 'Choose ReShade packs or preset INIs' : preset ? 'Choose preset JSON files' :
        folder ? 'Choose an extracted mod' : 'Choose mods or presets',
      properties: folder ? ['openDirectory'] : ['openFile', 'multiSelections'],
      filters: preset ? [{ name: 'JSON presets', extensions: ['json'] }]
        : visual ? [{ name: 'ReShade packs and presets', extensions: ['zip', '7z', 'rar', 'ini'] }]
          : [{ name: 'Mods and presets', extensions: ['zip', '7z', 'rar', 'csv', 'json', 'ini'] }]
    });
    const imported = [];
    const errors = [];
    const folders = new Set();
    for (const file of selection.filePaths) {
      if (folder || (mode === 'drop' && (await fs.stat(file).catch(() => null))?.isDirectory())) folders.add(file);
    }
    const movable = selection.filePaths.filter(file => folders.has(file) || MOD_ARCHIVE.test(file));
    let move = false;
    if (movable.length) {
      const destinations = [
        movable.length > folders.size && 'Archives move to ' + manager.archives,
        folders.size && 'Selected folders and all their contents move to ' + manager.at('library', 'mods')
      ].filter(Boolean);
      const choice = await dialog.showMessageBox(window, {
        type: 'question', title: 'Import mods',
        message: movable.length === 1 ? 'Import ' + path.basename(movable[0]) + '?' : 'Import ' + movable.length + ' items?',
        detail: destinations.join('\n') + '\n\nRingward verifies the library copy and saves the mod before removing the original. ' +
          'Duplicates, loose files and failed imports stay in place.' + (folders.size ? '\n\nSelected folders:\n' + [...folders].join('\n') : ''),
        checkboxLabel: 'Keep a copy in the original location', checkboxChecked: false,
        buttons: ['Import', 'Cancel'], defaultId: 0, cancelId: 1, noLink: true
      });
      if (choice.response !== 0) return;
      move = choice.checkboxChecked === false;
    }
    for (const file of selection.filePaths) {
      try {
        imported.push(await manager.importMod(file, visual ? null : profile,
          { visualOnly: visual, moveArchive: move, moveFolder: move }, folders.has(file)));
      } catch (error) {
        errors.push(path.basename(file) + ' — ' + error.message);
      }
    }
    identifyImports(imported);
    return { imported, errors };
  }, true);
  register('mods:rename', (id, name) => manager.renameMod(id, name), true);
  register('mods:remove', id => manager.removeMod(id), true);
  register('mods:folder', id => reveal(manager.modRoot(manager.mod(id).id)));
  register('mods:archive', async (id, action) => {
    const info = await manager.modStorage(id);
    if (action === 'info') return info;
    if (!info.archive) throw new Error('Original archive unavailable.');
    if (action === 'open') return reveal(info.archive);
    if (action === 'show') return shell.showItemInFolder(info.archive);
    throw new Error('Unknown archive action.');
  });
  register('mods:slider-sheet', async (id, index) => reveal(await manager.sliderSheet(id, index)));
  register('mods:appearance-saves', () => manager.appearanceSaves());
  register('mods:apply-appearance', (id, relative) => manager.applyAppearance(id, relative), true);
  register('presets:state', relative => manager.favoritesState(relative));
  register('presets:paste', text => manager.importPresetJson(text), true);
  register('presets:apply', (id, relative, slot) => manager.applyAppearance(id, relative, slot), true);
  register('presets:remove', (relative, slot) => manager.removeAppearance(relative, slot), true);
  register('mods:config-read', (id, file) => manager.config(id, file));
  register('mods:config-write', (id, file, content) => manager.config(id, file, content), true);
  register('settings:pick', async field => {
    if (!['game', 'me3', 'saves', 'smithbox'].includes(field)) throw new Error('Unknown setting.');
    const folder = field === 'saves' || field === 'smithbox';
    const selected = await dialog.showOpenDialog(window, {
      defaultPath: manager.state.settings[field] || undefined,
      properties: folder ? ['openDirectory'] : ['openFile'],
      filters: folder ? undefined : [{ name: 'Executable', extensions: ['exe'] }]
    });
    if (!selected.canceled) await manager.setSetting(field, selected.filePaths[0]);
  }, true);
  register('settings:detect', async () => manager.autodetect(await detect()), true);
  register('settings:skip-logos', value => manager.setSkipLogos(value), true);
  register('storage:change', async (section = null, reset = false) => {
    if (![null, 'library', 'backups'].includes(section) || (reset && !section)) throw new Error('Unknown storage location.');
    const label = section === 'library' ? 'mods and original archives' : section === 'backups' ? 'save backups' : 'Ringward data';
    if (updates.active || updates.status === 'ready') throw new Error('Finish the app update before transferring storage.');
    await manager.assertClosed();
    if (Date.now() < steamLaunchUntil) throw new Error('Wait for Elden Ring to finish starting, then close it before transferring storage.');
    let target;
    if (reset) {
      target = path.join(storage.root, section);
      await fs.mkdir(target, { recursive: true });
    } else {
      const selected = await dialog.showOpenDialog(window, {
        title: 'Choose an empty folder for ' + label,
        defaultPath: section ? manager.at(section) : storage.root, properties: ['openDirectory', 'createDirectory']
      });
      if (selected.canceled) return;
      target = selected.filePaths[0];
    }
    manager.progress('Checking the storage location…');
    const protectedFolders = [path.dirname(app.getPath('exe')), manager.state.settings.saves];
    if (manager.state.settings.game) protectedFolders.push(path.dirname(manager.state.settings.game));
    const plan = await storage.prepare(target, protectedFolders, section);
    const size = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(Number(plan.bytes) / 1024 ** 3);
    const decision = await dialog.showMessageBox(window, {
      type: 'question', title: 'Change storage location', message: 'Transfer ' + label + ' and restart?',
      detail: 'From ' + plan.source + '\nTo ' + plan.target + '\n\n' + size + ' GB will be copied and verified. ' +
        'Choose whether to keep a safety copy. If unchecked, verified originals will be removed after the new location is active. ' +
        'Changed or locked files will be kept.\n\nA different local drive from Elden Ring is supported. ' +
        'Keep the drive connected and avoid network or cloud-synced folders. App caches and update downloads stay in AppData.',
      checkboxLabel: 'Keep a safety copy in the previous location', checkboxChecked: true,
      buttons: ['Transfer and restart', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true
    });
    if (decision.response !== 0) return;
    await storage.transfer(plan, () => manager.assertClosed(), (message, fraction) => manager.progress(message, fraction));
    restarting = true;
    if (decision.checkboxChecked === false) {
      let cleanup;
      try {
        await manager.assertClosed();
        cleanup = await storage.removeOriginal(plan, (message, fraction) => manager.progress(message, fraction));
      } catch (error) {
        console.warn('Could not finish removing previous storage files.', error.message);
        cleanup = { remaining: 1 };
      }
      if (cleanup.remaining || cleanup.recovery) {
        await dialog.showMessageBox(window, {
          type: 'info', title: 'Storage transferred',
          message: 'Your new storage is active. Some previous files were kept.',
          detail: 'Review remaining files in ' + plan.source +
            (cleanup.recovery ? '\nRecovered files and their original locations are in ' + cleanup.recovery : '') + '.',
          buttons: ['Restart Ringward']
        }).catch(error => console.warn('Could not display the storage cleanup notice.', error.message));
      }
    }
    setImmediate(() => { app.relaunch(); app.quit(); });
  }, true);
  register('updates:preference', async (key, value) => {
    if (!['checkUpdatesAtStartup', 'updatePreviews'].includes(key) || typeof value !== 'boolean') {
      throw new Error('Unknown update preference.');
    }
    if (key === 'updatePreviews' && updates.active) throw new Error('Wait for the current update operation to finish.');
    await manager.update(state => { state.settings[key] = value; });
    if (key === 'updatePreviews') updates.reset();
  }, true);
  register('updates:check', checkUpdates, true);
  register('updates:download', () => {
    if (busy) throw new Error('Wait for the current operation to finish.');
    return updates.download();
  });
  register('updates:manual', () => shell.openExternal(updates.downloadUrl()));
  register('updates:install', async () => {
    const started = await updates.install(async () => {
      if (Date.now() < steamLaunchUntil) throw new Error('Wait for Elden Ring to finish starting, then close it before updating.');
      await manager.assertClosed();
    });
    if (started) app.quit();
  }, true);
  register('settings:smithbox', () => manager.installSmithbox(), true);
  register('settings:me3-install', () => manager.installMe3(), true);
  register('reshade:install', () => manager.installReShade(), true);
  register('reshade:uninstall', () => manager.uninstallReShade(), true);
  register('reshade:select', (id, file) => manager.selectVisual(id, file), true);
  register('reshade:me3', async () => {
    if (!(await manager.me3Status()).compatible) await manager.installMe3(true);
  }, true);
  register('settings:me3-version', async () => {
    const me3 = await manager.me3Status(true);
    if (!me3.ready) throw new Error('Choose me3.exe first.');
    if (!me3.version) throw new Error('The installed ME3 version could not be read.');
    return me3.version;
  });
  register('saves:backup', () => manager.backups.createManual(), true);
  register('saves:restore', id => manager.backups.restore(id), true);
  register('saves:rename', (id, name) => manager.backups.rename(id, name), true);
  register('saves:delete', id => manager.backups.delete(id), true);
  register('saves:folder', async id => reveal(await manager.backups.folder(id)));
  register('merge:review', id => manager.review(id), true);
  register('merge:build', async (id, approval) => {
    const result = await manager.buildRegulation(id, approval);
    if (result.file) shell.showItemInFolder(result.file);
    return result;
  }, true);
  register('game:launch', async (id, approval) => {
    const result = await manager.launch(id, approval);
    if (result.vanilla) {
      const { game } = await detect();
      if (!game) throw new Error('Steam could not be located for a fully vanilla launch.');
      await assertNoExternalHooks(game);
      await manager.assertClosed();
      await shell.openExternal('steam://rungameid/1245620');
      steamLaunchUntil = Date.now() + 30_000;
    }
    return result;
  }, true);
  register('game:log', async kind => {
    const log = kind === 'reshade' ? manager.state.lastVisualLog : manager.state.lastLog;
    if (!log || !await exists(log)) return '';
    const handle = await fs.open(log, 'r');
    try {
      const { size } = await handle.stat();
      const buffer = Buffer.alloc(Math.min(size, 96_000));
      await handle.read(buffer, 0, buffer.length, size - buffer.length);
      return buffer.toString('utf8').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
    } finally {
      await handle.close();
    }
  });
  register('nexus:connect', async key => {
    const value = String(key).trim();
    if (!value || value.length > 512 || /\s/.test(value)) throw new Error('Enter your personal Nexus Mods API key.');
    const identity = await nexus.account(value);
    await saveAccount(value, identity);
    account = identity;
    credential = value;
    credentialError = false;
  }, true);
  register('nexus:test', async () => {
    const identity = await nexus.account(credential);
    await saveAccount(credential, identity);
    account = identity;
  }, true);
  register('nexus:disconnect', async () => {
    await fs.rm(secret, { force: true });
    account = null;
    credential = '';
    credentialError = false;
  }, true);
  register('nexus:summary', (input, localOnly) => {
    if (!manager.state.mods.some(item => item.nexus?.modId === input)) return null;
    return pages.summary(localOnly ? '' : credential, input);
  });
  register('nexus:page', async input => {
    const page = await pages.get(credential, input);
    return { ...page, row: await pages.summary(credential, input, page) };
  });
  register('nexus:scan', async findOriginals => {
    if (!credential) throw new Error('Connect your Nexus account in Settings first.');
    let directory;
    if (findOriginals) {
      const selection = await dialog.showOpenDialog(window, {
        title: 'Choose a folder containing original mod archives', properties: ['openDirectory']
      });
      if (selection.canceled) return;
      directory = selection.filePaths[0];
    }
    return manager.scanArchives(directory, credential);
  }, true);
  register('nexus:auto', enabled => {
    if (typeof enabled !== 'boolean') throw new Error('Choose whether to identify new archives.');
    return manager.update(state => { state.settings.autoNexus = enabled; });
  }, true);
  register('nexus:suggestions', enabled => {
    if (typeof enabled !== 'boolean') throw new Error('Choose whether to suggest Nexus links.');
    return manager.update(state => { state.settings.suggestNexus = enabled; });
  }, true);
  register('nexus:edit', (action, ids, input) => manager.editNexus(action, ids, input), true);
  register('nexus:verify', async id => {
    if (!credential) throw new Error('Connect your Nexus account in Settings first.');
    const item = manager.mod(id);
    let original;
    if (!item.archiveMd5) {
      const selection = await dialog.showOpenDialog(window, {
        title: 'Choose the original archive for ' + item.name,
        properties: ['openFile'], filters: [{ name: 'Mod archives', extensions: ['zip', '7z', 'rar'] }]
      });
      if (selection.canceled) return false;
      original = selection.filePaths[0];
    }
    await manager.verifyNexus(id, credential, original);
    return true;
  }, true);
  register('open:external', (key, params) => {
    let url = Object.hasOwn(urls, key) ? urls[key] : '';
    if (key === 'nexus-page') url = nexus.NEXUS + '/mods/' + nexus.parseMod(params?.modId);
    if (key === 'release-note') url = updates.noteUrl(params?.url);
    if (!url) throw new Error('Unknown external link.');
    return shell.openExternal(url);
  });
  register('open:data', async key => {
    if (key === 'storage') return reveal(storage.root);
    if (key === 'library' || key === 'backups') return reveal(manager.at(key));
    if (key === 'saves') return reveal(await manager.backups.mainSaveFolder());
    throw new Error('Unknown folder.');
  });
}

async function loadStorage() {
  for (;;) {
    try {
      return await storage.load();
    } catch (error) {
      const choice = await dialog.showMessageBox({
        type: 'error', title: 'Ringward storage is unavailable',
        message: 'Reconnect the storage drive or locate your Ringward data folder.',
        detail: error.message, buttons: ['Try again', 'Locate folder', 'Quit'], defaultId: 1, cancelId: 2, noLink: true
      });
      if (choice.response === 2) return null;
      if (choice.response === 1) {
        const selected = await dialog.showOpenDialog({ title: 'Locate Ringward data containing manager.json', properties: ['openDirectory'] });
        if (!selected.canceled) {
          try { await storage.useExisting(selected.filePaths[0]); }
          catch (failure) { dialog.showErrorBox('Could not use this data folder', failure.message); }
        }
      }
    }
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    const appData = app.getPath('userData');
    storage = new Storage(appData);
    const root = await loadStorage();
    if (!root) { app.quit(); return; }
    const worker = app.isPackaged
      ? path.join(process.resourcesPath, 'merge', 'Ringward.Merge.exe')
      : path.join(__dirname, '..', '.tools', 'merge', 'Ringward.Merge.exe');
    manager = new Manager(root, worker, data => send('operation:progress', data));
    await manager.init(await detect());
    updates = new AppUpdates({
      version: app.getVersion(), executable: process.execPath, directory: path.join(appData, 'app-updates'),
      enabled: app.isPackaged && process.platform === 'win32', notify: data => send('updates:state', data)
    });
    await updates.init();
    try {
      const decoded = await safeStorage.decryptStringAsync(await fs.readFile(manager.at('nexus-key.bin')));
      const stored = JSON.parse(decoded.result);
      if (typeof stored.key !== 'string' || !stored.key || !stored.account?.name) throw new Error('Invalid Nexus credential.');
      if (decoded.shouldReEncrypt) await saveAccount(stored.key, stored.account);
      credential = stored.key;
      account = stored.account;
    } catch (error) { credentialError = error.code !== 'ENOENT'; }
    manager.onLaunchEnd = code => send('game:ended', code);
    registerActions();
    const windowStateFile = path.join(root, 'window-state.json');
    const saved = await fs.readFile(windowStateFile, 'utf8').then(JSON.parse).catch(() => null);
    const placement = restoreWindowState(saved, screen);
    window = new BrowserWindow({
      ...placement.options,
      show: false, backgroundColor: '#131714', title: 'Ringward',
      icon: path.join(__dirname, 'ui', 'assets', 'icon.ico'),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true, sandbox: true, nodeIntegration: false
      }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    let maximized = placement.maximized;
    window.on('maximize', () => { maximized = true; });
    window.on('unmaximize', () => { if (!window.isMinimized()) maximized = false; });
    window.on('close', () => {
      const state = {
        bounds: window.getNormalBounds(),
        maximized: window.isMinimized() ? maximized : window.isMaximized()
      };
      try {
        writeFileSync(path.join(storage.root, 'window-state.json'), JSON.stringify(state));
      } catch (error) {
        console.warn('Could not save window placement.', error);
      }
    });
    window.once('ready-to-show', () => {
      if (placement.maximized) window.maximize();
      else window.show();
    });
    if (manager.state.settings.checkUpdatesAtStartup !== false) void checkUpdates();
    await window.loadFile(path.join(__dirname, 'ui', 'index.html'));
  }).catch(error => {
    dialog.showErrorBox('Ringward could not start', error.message);
    app.exit(1);
  });
  app.on('window-all-closed', () => app.quit());
}
