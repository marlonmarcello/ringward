const app = window.ringward;
const $ = id => document.getElementById(id);
const html = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);
const icon = name => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';
const views = { profile: ['layers', 'Loadout'], library: ['box', 'Mod library'], reshade: ['eye', 'ReShade'], presets: ['star', 'Presets'], saves: ['save', 'Save backups'], settings: ['settings', 'Settings'] };
const number = value => new Intl.NumberFormat().format(value);
let state;
let view = 'profile';
let loading = false;
let toastTimer;
let modalAction;
let mergeReport;
const LOADOUT_DRAG = 'application/x-ringward-loadout';
let draggedRow;
let dropRow;
const listFilters = { profile: { query: '', status: 'all' }, library: { query: '', status: 'all' } };
const modStatuses = { all: 'All', enabled: 'Enabled', disabled: 'Disabled' };
let presetState = null;
let presetDraft = '';
let updateState;
let updateActionError = '';

const profile = () => state.profiles.find(p => p.id === state.active);
const mod = id => state.mods.find(m => m.id === id);
const fullyVanilla = () => profile().immutable && !state.visual;
function visualName() {
  if (!state.visual) return 'Off';
  const item = mod(state.visual.id);
  return item?.reshadePresets.length > 1 ? state.visual.file.split('/').at(-1) : item?.name || 'Selected';
}
const button = (action, label, classes = '', attr = '') =>
  '<button type="button" data-action="' + action + '" class="' + classes + '" ' + attr + '>' + label + '</button>';
const data = id => 'data-id="' + html(id) + '"';
const tag = (label, type = '') => '<span class="tag ' + type + '">' + html(label) + '</span>';
const panel = (heading, description, body, actions = '') => '<section class="panel"><div class="panel-head"><div><h2>' +
  heading + '</h2>' + (description ? '<p>' + description + '</p>' : '') + '</div>' + actions + '</div>' + body + '</section>';
const body = content => '<div class="panel-body">' + content + '</div>';
const title = (kicker, heading, description) => '<p class="eyebrow">' + kicker + '</p><h1>' + heading +
  '</h1><p class="intro">' + description + '</p>';
const line = (name, description, right) => '<div class="card-line"><div><strong>' + name + '</strong><small>' +
  description + '</small></div><div class="actions">' + right + '</div></div>';
const checkbox = (name, label, checked) => '<label><input type="checkbox" name="' + name + '" ' +
  (checked ? 'checked' : '') + '> ' + label + '</label>';
const check = (name, label, checked) => '<li>' + checkbox(name, label, checked) + '</li>';
const importZip = () => button('import-zip', icon('plus') + ' Import mod');
const importFolder = () => button('import-folder', 'Import folder', 'subtle');
function navigate(name) {
  view = name;
  render();
  if (name === 'presets') return loadPresetSlots();
}

function toast(message, error = false) {
  clearTimeout(toastTimer);
  $('toast').hidden = false;
  $('toast').textContent = message;
  $('toast').classList.toggle('error', error);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 15_000 : 5_000);
}

async function refresh() {
  state = await app.invoke('state');
  updateState ??= state.updates;
  void loadNexusRows().catch(() => {});
  render();
}

async function perform(work, success, refreshState = true) {
  if (loading) return;
  loading = true;
  try {
    const result = await work();
    if (refreshState) await refresh();
    if (success) toast(typeof success === 'function' ? success(result) : success);
    return result;
  } catch (error) {
    toast(error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''), true);
  } finally {
    loading = false;
  }
}

function dialog(title, content, submitLabel, action) {
  const element = $('dialog');
  if (element.open) element.close();
  $('dialog-title').textContent = title;
  $('dialog-content').innerHTML = content;
  $('dialog-submit').hidden = !action;
  $('dialog-submit').textContent = submitLabel || 'Save';
  modalAction = action;
  element.showModal();
}

function confirm(title, message, label, work, success) {
  dialog(title, '<p>' + html(message) + '</p>', label, () => perform(work, success));
}

function render() {
  const active = profile();
  const links = Object.entries(views).map(([key, [glyph, name]]) =>
    button('nav', icon(glyph) + ' ' + name, view === key ? 'selected' : '', data(key) + (view === key ? ' aria-current="page"' : ''))).join('');
  $('rail').innerHTML = '<div class="brand"><img src="./assets/logo.svg" alt=""><div><strong>Ringward</strong><small>Elden Ring manager</small></div></div>' +
    '<nav class="navigation">' + links + '</nav><div class="caption">Profiles' +
    button('profile-create', icon('plus'), 'icon', 'aria-label="Create profile" title="Create profile"') +
    '</div><div class="profile-list">' + state.profiles.map(item =>
      button('profile-select', '<span class="dot ' + (item.id === active.id ? 'on' : '') + '"></span><span>' + html(item.name) + '</span>',
        item.id === active.id ? 'selected' : '', data(item.id) + ' title="' + html(item.name) + '"')).join('') +
    '</div><div class="rail-footer"><div><span class="dot ' + (state.tools.me3 ? 'on' : '') + '"></span> ' +
    (state.tools.me3 ? 'ME3 ready' : 'ME3 setup needed') + ' · Windows</div>' +
    '<div id="update-status" aria-live="polite">' + updateStatus() + '</div></div>';
  const summary = active.immutable ? '<span>Original gameplay</span>' :
    '<span>' + number(active.mods.filter(item => item.enabled).length) + ' enabled</span>' +
    '<span>' + number(state.plan.assets) + ' asset files</span><span>' + number(state.plan.nativeCount) + ' native DLLs</span>';
  $('topbar').innerHTML = '<div class="loadout-summary" role="group" aria-label="Active profile"><strong title="' + html(active.name) + '">' +
    html(active.name) + '</strong><div class="loadout-counts">' + summary + '</div></div><div class="actions">' + importZip() +
    button('launch', icon('play') + (state.running ? ' Running' : fullyVanilla() ? ' Launch via Steam' : ' Launch offline'),
      'primary', state.running ? 'disabled' : '') + '</div>';
  $('content').innerHTML = { profile: loadout, library, reshade: visuals, presets, saves, settings }[view]();
  if ($('update-controls') && $('dialog').open) $('update-controls').innerHTML = updateControls();
  document.body.classList.remove('starting');
  filterMods();
}

function updateStatus() {
  const { enabled, status, release, version } = updateState;
  if (!enabled) return '';
  if (status === 'checking') return '<span>Checking for updates…</span>';
  if (release) {
    const label = status === 'ready' ? 'Restart to update' :
      status === 'downloading' ? 'Downloading update…' :
      status === 'installing' ? 'Starting installer…' : 'Update available · v' + html(release.version);
    return button('updates-open', icon('download') + ' ' + label, 'update-indicator');
  }
  return '<span>' + (status === 'current' ? 'Ringward is up to date' : 'Ringward v' + html(version)) + '</span>';
}

function updateSettings() {
  const { enabled, version, status, error, release, previewDefault } = updateState;
  if (!enabled) return line('Ringward v' + html(version), 'Update checks are available in packaged Windows builds.', '');
  const active = ['checking', 'downloading', 'installing'].includes(status);
  const description = error || (status === 'current' ? 'You have the latest version.' :
    release ? 'Version ' + release.version + ' is available.' : 'Updates are checked on GitHub.');
  return line('Ringward v' + html(version), html(description),
    (release && status !== 'checking' ? button('updates-open', 'View update', 'subtle') : '') +
    button('updates-check', status === 'checking' ? 'Checking…' : 'Check for updates', '', active || status === 'ready' ? 'disabled' : '')) +
    line('Check at startup', 'Check for a new version when Ringward opens.',
      checkbox('checkUpdatesAtStartup', 'Enabled', state.settings.checkUpdatesAtStartup !== false)) +
    line('Preview releases', 'Include public preview builds when checking for updates.',
      '<label><input type="checkbox" name="updatePreviews"' + ((state.settings.updatePreviews ?? previewDefault) ? ' checked' : '') +
      (active ? ' disabled' : '') + '> Include previews</label>');
}

function updateControls() {
  const { status, progress, error, installed, release } = updateState;
  if (!release) return '<p>Check for updates in Settings.</p>';
  let message = updateActionError || error;
  let primary = '';
  if (status === 'ready') {
    if (!message) message = state.running ? 'Close Elden Ring before installing the update.' : 'Download verified. Ringward will close and reopen after installing.';
    primary = button('updates-install', 'Restart and install', 'primary', state.running ? 'disabled' : '');
  } else if (status === 'downloading') {
    message = progress === null ? 'Verifying the GitHub build attestation…' : 'Downloading update…';
  } else if (status === 'installing') {
    message = 'Waiting for Windows to start the installer…';
  } else if (status === 'available' && release.attested) {
    primary = button('updates-download', 'Download update', 'primary');
  } else if (installed && !message) {
    message = 'This release is available as a manual installer download.';
  }
  const meter = status === 'downloading' ? '<progress aria-label="Update download"' +
    (progress === null ? '' : ' max="100" value="' + progress + '"') + '></progress>' : '';
  return '<div role="status">' + (message ? '<p>' + html(message) + '</p>' : '') + meter + '</div><div class="actions metric">' +
    primary + button('updates-manual', installed ? (primary ? 'Download manually' : 'Download installer') : 'Download portable ZIP',
      primary ? 'subtle' : 'primary', status === 'installing' ? 'disabled' : '') + '</div>';
}

function releaseNotes(lines) {
  if (!lines.length) return '<p>GitHub did not include release notes.</p>';
  return '<div class="update-notes">' + lines.map(line => {
    const content = line.parts.map(part => {
      const label = html(part.text);
      if (part.url) return button('release-note', label, 'text', data(part.url) + ' title="' + html(part.url) + '"');
      return part.code ? '<code>' + label + '</code>' : label;
    }).join('');
    if (line.heading) return '<h4>' + content + '</h4>';
    return '<p' + (line.bullet ? ' class="note-item"' : '') + '>' + content + '</p>';
  }).join('') + '</div>';
}

function openUpdate() {
  const release = updateState.release;
  if (!release) return;
  updateActionError = '';
  dialog('Update to Ringward v' + release.version, '<h3>Release notes</h3>' +
    releaseNotes(release.notes) +
    '<div id="update-controls">' + updateControls() + '</div>');
}

async function updateAction(channel) {
  updateActionError = '';
  try {
    await app.invoke(channel);
  } catch (error) {
    updateActionError = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  if ($('update-controls') && $('dialog').open) $('update-controls').innerHTML = updateControls();
  else if (updateActionError) toast(updateActionError, true);
}

function updateChanged(next) {
  const before = updateState;
  updateState = next;
  if (before?.status === next.status && next.status === 'downloading' && before.progress !== null) {
    const meter = $('update-controls')?.querySelector('progress');
    if (meter) meter.value = next.progress;
    return;
  }
  if ($('update-status')) $('update-status').innerHTML = updateStatus();
  if ($('update-controls') && $('dialog').open) $('update-controls').innerHTML = updateControls();
  if ($('update-settings')) $('update-settings').innerHTML = updateSettings();
}

function modFilters(label) {
  const filter = listFilters[view];
  const statuses = Object.entries(modStatuses).map(([value, name]) => '<option value="' + value + '"' +
    (filter.status === value ? ' selected' : '') + '>' + name + '</option>').join('');
  return '<div class="mod-search"><input type="search" data-mod-search aria-label="' + label + '" placeholder="' +
    label + '" value="' + html(filter.query) + '"><label class="mod-status">Status<select data-mod-status>' +
    statuses + '</select></label><small data-search-count></small></div>';
}

function searchText(item) {
  return html([item.name, item.archive, item.nexus?.modId, item.nexus?.fileId, item.nexus?.fileName, nexusName(item)].filter(Boolean).join(' ').toLowerCase());
}

const nexusRows = new Map();
const requestedRows = new Set();
let fetchingRows = false;
let connectedForRows;
let localRowsOnly = false;

function hasCustomName(item) {
  if (item.customName !== undefined) return item.customName;
  // Old library entries didn't record renames. Preserve non-generated labels.
  const defaults = [item.archive, item.archive?.replace(/\.[^.]+$/, ''), item.nexus?.fileName];
  if (item.reshadeOnly && item.reshadePresets?.length === 1) {
    defaults.push(item.reshadePresets[0].file.split('/').pop().replace(/\.ini$/i, '').replaceAll('_', ' '));
  }
  return !item.appearancePreset && !defaults.some(name => name?.trim().slice(0, 120) === item.name);
}

function nexusName(item) {
  return nexusRows.get(item.nexus?.modId)?.name || item.nexus?.name;
}

function displayName(item) {
  return !item.nexus || hasCustomName(item) ? item.name : nexusName(item) || item.name;
}

function modLabel(item, fallback = item.name) {
  if (!item.nexus) return button('open-mod', html(fallback), 'mod-title', data(item.id) + ' title="View mod details"');
  const title = displayName(item);
  const image = nexusRows.get(item.nexus.modId)?.thumbnail;
  const variant = (item.reshadePresets?.length > 1 && fallback !== item.name ? fallback : item.nexus.fileName) || (fallback !== item.name ? fallback :
    (item.importName || item.name).split('-' + item.nexus.modId + '-')[0]);
  const subtitle = [variant !== title ? variant : '', item.nexus.version && 'v' + item.nexus.version].filter(Boolean).join(' · ');
  return button('open-mod', (image ? '<img alt="" draggable="false" src="' + html(image) + '">' : '') +
    '<span>' + html(title) + (subtitle ? '<small>' + html(subtitle) + '</small>' : '') + '</span>',
    'mod-title linked-mod', data(item.id) + ' data-fallback="' + html(fallback) + '" title="View mod details"');
}

function updateNexusRow(row) {
  if (!row) return;
  nexusRows.set(row.id, row);
  for (const label of document.querySelectorAll('.linked-mod')) {
    const item = mod(label.dataset.id);
    if (item?.nexus?.modId !== row.id) continue;
    const parent = label.closest('[data-search-text]');
    if (parent) parent.dataset.searchText = [item.name, item.archive, row.id, item.nexus.fileId,
      item.nexus.fileName, row.name].filter(Boolean).join(' ').toLowerCase();
    const focused = document.activeElement === label;
    const container = label.parentElement;
    label.outerHTML = modLabel(item, label.dataset.fallback);
    if (focused) container.querySelector('button').focus({ preventScroll: true });
  }
  if (document.querySelector('[data-mod-search]')) filterMods();
}

async function loadNexusRows() {
  if (fetchingRows) return;
  fetchingRows = true;
  try {
    while (state) {
      const connected = Boolean(state.account);
      if (connected !== connectedForRows) {
        requestedRows.clear();
        connectedForRows = connected;
        localRowsOnly = false;
      }
      const id = state.mods.find(item => item.nexus && !requestedRows.has(item.nexus.modId))?.nexus.modId;
      if (!id) break;
      requestedRows.add(id);
      try {
        const row = await app.invoke('nexus:summary', id, localRowsOnly);
        if (row && (!nexusRows.has(id) || row.saved > nexusRows.get(id).saved)) updateNexusRow(row);
      } catch (error) {
        if (!localRowsOnly && !String(error).includes('HTTP 404')) {
          localRowsOnly = true;
          requestedRows.delete(id);
        }
      }
    }
  } finally { fetchingRows = false; }
}

function filterMods() {
  const input = document.querySelector('[data-mod-search]');
  if (!input) return;
  const terms = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const status = listFilters[view].status;
  const filtered = terms.length > 0 || status !== 'all';
  const rows = [...document.querySelectorAll('[data-search-text]')];
  let visible = 0;
  for (const row of rows) {
    row.hidden = (status !== 'all' && row.dataset.modStatus !== status) ||
      !terms.every(term => row.dataset.searchText.includes(term));
    if (!row.hidden) visible++;
    const handle = row.querySelector('.drag-handle');
    if (handle) handle.draggable = !filtered;
    const position = row.querySelector('[data-order-position]');
    if (position) position.disabled = filtered;
    for (const button of row.querySelectorAll('[data-order-edge]')) {
      button.disabled = filtered || button.dataset.orderEdge === 'true';
    }
  }
  const empty = document.querySelector('[data-search-empty]');
  if (empty) empty.hidden = !rows.length || visible > 0;
  const hint = view === 'profile' && filtered ? ' · Clear filters to reorder' : '';
  document.querySelector('[data-search-count]').textContent = filtered ? visible + ' of ' + rows.length + hint : '';
}

const noMatches = '<div class="empty" data-search-empty hidden>No matching mods.</div>';

function loadout() {
  const active = profile();
  const visualLine = line('ReShade', html(visualName()), button('nav', 'Manage ReShade', '', data('reshade')));
  if (active.immutable) {
    const launchText = fullyVanilla()
      ? 'Steam starts Elden Ring with its standard launcher and saves.'
      : 'ME3 starts Elden Ring offline with only your ReShade preset and the game’s standard saves.';
    return '<h1 class="sr-only">Loadout</h1>' +
      '<div class="stack narrow">' + panel('Launch settings', launchText, body(visualLine)) + '</div>';
  }
  const report = state.plan;
  const rows = active.mods.map((entry, index) => {
    const item = mod(entry.id);
    const attr = data(entry.id);
    const csvCount = entry.csv?.length || 0;
    const needsSetup = entry.root === null && !entry.natives.length && !csvCount;
    const summary = [
      entry.root !== null ? (entry.root || 'Archive root') : 'No asset folder',
      entry.overlays?.length ? entry.overlays.length + ' optional folders' : '',
      entry.natives.length ? entry.natives.length + ' DLLs' : '',
      csvCount ? csvCount + ' CSV patches' : ''
    ].filter(Boolean).map(html).join(' · ');
    return '<div class="row ' + (entry.enabled ? '' : 'off') + '" data-loadout-mod="' + html(entry.id) +
      '" data-mod-status="' + (entry.enabled ? 'enabled' : 'disabled') + '" data-search-text="' + searchText(item) +
      '"><span class="drag-handle" draggable="true" title="Drag to reorder">' +
      icon('grip') + '</span><input class="order-position" data-order-position type="number" min="1" max="' + active.mods.length +
      '" value="' + (index + 1) + '" aria-label="Load order position for ' + html(item.name) + '" title="Edit load order position">' +
      '<input type="checkbox" data-toggle="' + entry.id + '" aria-label="Enable ' + html(item.name) + '" ' +
      (entry.enabled ? 'checked' : '') + '><div class="item"><strong>' + modLabel(item) + '</strong><small>' + summary + '</small></div>' +
      (needsSetup ? tag('Setup', 'attn') : item.csvs?.length && !csvCount ? tag('CSV available') : '') +
      (item.warnings?.length ? tag('Import notes', 'attn') : '') + '<div class="actions">' +
      button('move-up', icon('up'), 'icon', attr + ' aria-label="Move up" title="Move up" data-order-edge="' + (index === 0) + '"') +
      button('move-down', icon('down'), 'icon', attr + ' aria-label="Move down" title="Move down" data-order-edge="' + (index === active.mods.length - 1) + '"') +
      button('mod-detach', icon('trash'), 'icon remove-profile-mod', attr + ' title="Remove from profile" aria-label="Remove ' +
        html(displayName(item)) + ' from this profile"') + '</div></div>';
  }).join('');
  const empty = '<div class="empty"><h3>This loadout is empty</h3><p>Drop a mod above or add one from your library.</p></div>';
  const merge = report.regulations.length
    ? line('Regulation changes', report.regulations.length + ' inputs · compared against vanilla',
      button('merge-review', 'Review & build'))
    : line('Regulation changes', 'No regulation changes', tag('Clear', 'ok'));
  const conflicts = report.assetConflictCount
    ? line('Asset overrides', report.assetConflictCount + ' shared paths · lower rows win', button('asset-conflicts', 'View'))
    : line('Asset overrides', 'No overlapping asset paths', tag('Clear', 'ok'));
  return '<h1 class="sr-only">Loadout</h1><div class="columns"><div>' +
    panel('Load order', 'Drag the handle or edit a position number. Mods farther down have higher priority.',
      dropzone() + (rows ? modFilters('Search loadout') + rows + noMatches : empty),
      '<div class="actions loadout-actions">' + button('profile-settings', icon('settings'), 'icon compact-profile-settings',
        'aria-label="Profile settings" title="Profile settings"') +
      button('nav', 'Open library ' + icon('arrow'), 'subtle', data('library')) + '</div>') +
    '</div><div class="stack">' + panel('Compatibility', '', body(conflicts + merge +
      (report.incomplete.length ? line('Setup required', html(report.incomplete.join(', ')), tag('Review', 'attn')) : ''))) +
    panel('Profile', '', body(
      '<div class="profile-actions actions">' + button('profile-settings', icon('settings') + ' Profile settings') +
      button('profile-duplicate', 'Duplicate', 'subtle') + '</div>' + visualLine +
      line('Matchmaking', 'ME3 offline mode', tag('Offline', 'ok')) +
      line('Save file', active.isolated ? 'Separate for this profile' : 'Game default', tag(active.isolated ? 'Isolated' : 'Shared', active.isolated ? 'ok' : 'attn')) +
      line('Automatic backups', active.autoBackup ? 'Before each launch' : 'Manual backups only', tag(active.autoBackup ? 'On' : 'Off')) +
      line('ME3 output', 'Recent launch output', button('view-log', 'View log'))
    )) + '</div></div>';
}

function dropzone() {
  return '<div class="dropzone" id="dropzone"><div><strong>Drop mod files or folders here</strong><small>Import ZIP, 7z, RAR, Smithbox CSV, ReShade INI, Elden Sliders JSON, or a folder.</small></div><div class="actions">' +
    importFolder() + '</div></div>';
}

function library() {
  const active = profile();
  const loadoutMods = new Map(active.mods.map(entry => [entry.id, entry]));
  const entries = state.mods.map(item => {
    const attr = data(item.id);
    const entry = loadoutMods.get(item.id);
    const status = entry ? (entry.enabled ? 'enabled' : 'disabled') : 'unassigned';
    const row = '<div class="row" data-search-text="' + searchText(item) + '" data-mod-status="' + status + '">';
    const heading = '<div class="item"><strong>' + modLabel(item) + '</strong><small>';
    if (item.reshadeOnly) {
      return row + icon('file') + heading +
        item.reshadePresets.length + ' ReShade preset' + (item.reshadePresets.length === 1 ? '' : 's') + '</small></div>' +
        button('nav', 'Open ReShade', '', data('reshade')) + '</div>';
    }
    if (item.appearancePreset) {
      return row + icon('file') + heading + 'Elden Sliders JSON · Character appearance</small></div>' + tag('Appearance preset') +
        button('apply-preset', 'Add to Favorites', '', attr) + '</div>';
    }
    if (item.sliderSheets?.length) {
      return row + icon('file') + heading + 'Character preset · Enter sliders in Elden Ring</small></div>' + tag('Slider guide') +
        button('view-sliders', 'View sliders', '', attr) + '</div>';
    }
    return row + icon('box') + heading +
      number(item.fileCount) + ' files · ' + item.candidates.length + ' asset folders · ' + item.natives.length + ' DLLs' +
      (item.csvs?.length ? ' · ' + item.csvs.length + ' CSV patches' : '') +
      '</small></div>' + (entry ? tag(modStatuses[status], entry.enabled ? 'ok' : '') :
        active.immutable ? '' : button('mod-add', 'Add to profile', '', attr)) + '</div>';
  }).join('');
  const suggestions = state.settings.suggestNexus !== false && state.mods.filter(item => item.nexusSuggestion).length;
  return title('Collection', 'Mod library', 'Manage installed mods and character presets.') + dropzone() +
    panel('Library items', number(state.mods.length) + ' in library · Status in ' + html(active.name),
      entries ? modFilters('Search mod library') + entries + noMatches : '<div class="empty"><h3>No mods imported yet</h3><p>Start with a mod archive or an extracted folder.</p></div>',
      '<div class="actions">' + button('nexus-review', 'Find Nexus matches' + (suggestions ? ' (' + suggestions + ')' : '')) +
      button('open-data', 'Open folder', 'subtle', data('library')) + '</div>');
}

function visuals() {
  const { reshade: ready, reshadeInstalled, me3, me3Version, me3ReShade } = state.tools;
  const active = state.visual;
  const me3Description = me3Version ? 'Installed version ' + html(me3Version) :
    me3 ? 'Installed version could not be read' : 'ME3 0.13.0 or newer required';
  const me3Action = me3ReShade ? tag('Compatible', 'ok') : me3 ?
    button('reshade-me3', 'Install compatible ME3') : button('install-me3', 'Install ME3', 'primary');
  const install = ready ? tag('Ready', 'ok') : button('install-reshade', icon('download') + ' Install ReShade', 'primary');
  const uninstall = reshadeInstalled ? button('uninstall-reshade', 'Uninstall ReShade', 'danger') : '';
  const rows = state.mods.flatMap(item => (item.reshadePresets || []).map((preset, index) => {
    const selected = active?.id === item.id && active.file === preset.file;
    const file = preset.file.split('/').at(-1);
    const name = item.reshadePresets.length > 1 ? file.replace(/\.ini$/i, '') : item.name;
    const description = preset.effects.length
      ? preset.effects.length + ' enabled shader files · ' + file
      : 'ReShade preset · ' + file;
    return line(modLabel(item, name), html(description),
      button(selected ? 'reshade-off' : 'reshade-select', selected ? 'Unselect' : 'Select', '',
        data(item.id) + ' data-index="' + index + '" aria-label="' + (selected ? 'Unselect ' : 'Select ') + html(name) + '"'));
  })).join('');
  const presetSummary = active ? html(visualName()) + ' is selected for the next launch.' : 'ReShade is off for the next launch.';
  return '<div class="stack narrow">' +
    title('Visual effects', 'ReShade', 'Choose how Elden Ring looks on your next offline launch.') +
    panel('ReShade setup', 'ReShade uses ME3 0.13.0 or newer.',
      body(line('ReShade ' + html(state.reshadeVersion), ready ? 'Runtime and shader collections installed' : 'Download the runtime and shader collections',
        install + uninstall) +
      line('Mod Engine 3', me3Description, me3Action) +
      line('ReShade log', 'Shader loading and compilation messages', button('reshade-log', 'View log'))),
      button('open-external', 'ReShade website', 'subtle', data('reshade'))) +
    panel('ReShade presets', presetSummary,
      body(rows || '<p>Import a ZIP or INI to add a preset.</p>'), button('import-reshade', icon('plus') + ' Import preset')) +
    '</div>';
}

const savedPresets = () => state.mods.filter(item => item.appearancePreset);
const selectedPresetSave = () => presetState?.saves.find(save => save.relative === presetState.selected);

async function loadPresetSlots(relative = presetState?.selected) {
  return perform(async () => { presetState = await app.invoke('presets:state', relative); });
}

function presets() {
  const input = '<form id="paste-preset" class="stack"><label class="field">Preset JSON' +
    '<textarea name="json" data-preset-draft spellcheck="false" rows="5" required placeholder="Paste the JSON export here">' +
    html(presetDraft) + '</textarea></label><div class="actions"><button type="submit" class="primary">Import JSON</button>' +
    button('open-external', 'Elden Sliders', 'subtle', data('eldenSliders')) +
    button('open-external', 'Elden Bling Sliders', 'subtle', data('eldenBling')) + '</div></form>';
  const entries = savedPresets();
  const selected = selectedPresetSave();
  const available = presetState?.slots.some(slot => slot.status === 'empty');
  const libraryRows = entries.map(item => '<div class="row">' + icon('file') + '<div class="item"><strong>' + modLabel(item) +
    '</strong><small>Appearance JSON</small></div>' + button('preset-add', 'Add Favorite', '', data(item.id) +
      (!available || state.running ? ' disabled' : '')) + '</div>').join('');
  const libraryPanel = panel('Saved presets', available ? 'Add a preset to the first empty slot in the selected save.'
    : 'Select a save with an empty Favorites slot to add a preset.',
  libraryRows || '<div class="empty"><h3>No JSON presets yet</h3><p>Paste an export or import a .json file to get started.</p></div>');

  let savePanel = '<p class="muted">Checking for Elden Ring saves…</p>';
  if (presetState) {
    if (!presetState.saves.length) {
      savePanel = '<p class="muted">No PC saves found. Create a character in Elden Ring or check the save folder in Settings.</p>';
    } else {
      const options = (selected ? '' : '<option value="" disabled selected>Choose the save you play</option>') +
        presetState.saves.map(save => '<option value="' + html(save.relative) + '"' +
          (selected?.relative === save.relative ? ' selected' : '') + '>' + html(save.label) + '</option>').join('');
      savePanel = '<label class="field">Elden Ring save<select data-favorites-save>' + options + '</select></label>' +
        (presetState.error ? '<p class="callout">' + html(presetState.error) + '</p>' : '');
    }
  }
  const rows = (presetState?.slots || []).map(slot => {
    const name = mod(slot.presetId)?.name;
    const filled = slot.status === 'occupied';
    const label = slot.status === 'reserved' ? 'Last-created appearance' : name ||
      (filled ? 'Saved appearance' : slot.status === 'empty' ? 'Empty' : 'Unavailable');
    const actions = filled ? '<div class="actions">' +
      button('favorite-replace', 'Replace', '', data(slot.slot) + (!entries.length || state.running ? ' disabled' : '')) +
      button('favorite-remove', 'Remove', 'danger subtle', data(slot.slot) + (state.running ? ' disabled' : '')) + '</div>' : '';
    const detail = slot.status === 'reserved' ? 'Reserved by Elden Ring' : slot.bodyType ? 'Body type ' + slot.bodyType :
      slot.status === 'unavailable' ? 'This slot uses an unrecognized record' : '';
    return '<div class="row"><span class="number">' + slot.slot + '</span><div class="item"><strong>' +
      html(label) + '</strong>' + (detail ? '<small>' + html(detail) + '</small>' : '') + '</div>' + actions + '</div>';
  }).join('');
  return title('Character appearance', 'Presets', 'Import slider JSON and manage Favorites in the save you play.') +
    '<div class="columns presets-columns"><div class="stack">' +
    panel('Import a preset', 'Copy JSON from Elden Sliders or download it from an Elden Bling Sliders share code.',
      body(input), button('import-preset-file', 'Import file', 'subtle')) + libraryPanel + '</div>' +
    panel('In-game Favorites', 'Close Elden Ring before editing. Ringward backs up the selected save before each change.',
      body(savePanel) + rows, button('favorites-refresh', 'Refresh', 'subtle')) + '</div>';
}

function saves() {
  const rows = state.backups.map(item => {
    const owner = state.profiles.find(p => p.id === item.profile);
    const detail = [new Date(item.time).toLocaleString(), number(item.count) + (item.count === 1 ? ' file' : ' files'),
      item.name && item.name !== item.reason ? item.reason : '', owner?.name].filter(Boolean).map(html).join(' · ');
    return '<div class="row">' + icon('save') + '<div class="item"><strong>' + html(item.name || item.reason) +
      '</strong><small>' + detail + '</small></div><div class="actions">' +
      button('backup-restore', 'Restore', '', data(item.id)) + button('backup-manage', 'Manage', '', data(item.id)) + '</div></div>';
  }).join('');
  return '<div class="narrow">' + title('Saves', 'Save backups', 'Take a snapshot of local Elden Ring saves and restore an earlier copy when the game is closed.') +
    '<div class="actions save-folders">' + button('open-data', 'Open main save folder', '', data('saves')) +
    button('open-data', 'Open backups folder', 'subtle', data('backups')) + '</div>' +
    panel('Snapshots', 'Automatic backups are controlled per profile.', rows ||
      '<div class="empty"><h3>No backups yet</h3><p>Create a snapshot before trying a new loadout.</p></div>',
      button('backup', icon('plus') + ' Back up now', 'primary')) + '</div>';
}

function manageBackup(id) {
  const item = state.backups.find(backup => backup.id === id);
  dialog('Manage backup', '<label class="field">Backup name<input name="name" maxlength="120" required value="' +
    html(item.name || item.reason) + '"></label><div class="actions metric">' +
    button('backup-folder', 'Open backup folder', '', data(id)) +
    button('backup-delete', 'Delete backup', 'danger subtle', data(id)) + '</div>',
  'Save name', form => perform(() => app.invoke('saves:rename', id, form.get('name')), 'Backup renamed.'));
}

function settings() {
  const paths = state.settings;
  const location = (key, label) => line(label, html(state.storage[key]),
    '<div class="actions">' + button('open-data', 'Open folder', 'subtle', data(key)) +
    (state.locations?.[key] ? button('storage-reset', 'Use default', 'subtle', data(key)) : '') +
    button('storage-change', 'Change location', '', data(key)) + '</div>');
  const pathLine = (field, label, empty, secondary = '') => line(label, html(paths[field] || empty),
    button('choose-path', paths[field] ? 'Change' : 'Choose', '', data(field)) + secondary);
  const logoOptions = [[null, 'Use ME3 setting'], [true, 'Skip logos'], [false, 'Show logos']].map(([value, label]) =>
    '<option value="' + value + '"' + ((paths.skipLogos ?? null) === value ? ' selected' : '') + '>' + label + '</option>').join('');
  return '<div class="stack narrow">' + title('Preferences', 'Settings', 'Connect the game, its loader, and the tools used by your profiles.') +
    panel('Storage', 'Mods and backups follow application data unless you choose separate locations.', body(
      line('Application data', html(state.storage.directory) + '<br>Profiles, settings, tools and generated files.', button('open-data', 'Open folder', '', data('storage')) +
        button('storage-change', 'Change location')) +
      location('library', 'Mods & ReShade packs') +
      location('backups', 'Save backups') +
      '<p class="muted">Inside the library, <b>archives</b> holds original downloads and <b>mods</b> holds extracted files and imported folders. Imports move archives and folders by default.</p>' +
      '<p class="muted">A different local folder or drive from Elden Ring is supported. Use a short path, keep the drive connected, and leave room for launch files and backups. ' +
      'Avoid network and cloud-synced folders.</p>'
    )) +
    panel('Game & loader', 'Steam and ME3 paths are detected on first run.', body(
      pathLine('game', 'Elden Ring', 'Choose eldenring.exe') +
      pathLine('me3', 'Mod Engine 3' + (state.tools.me3Version ? ' · ' + html(state.tools.me3Version) : ''), 'Install a portable copy or choose me3.exe.',
        state.tools.me3 ? tag('Ready', 'ok') + button('me3-version', 'Check version', 'subtle')
          : button('install-me3', icon('download') + ' Install ME3', 'primary')) +
      pathLine('saves', 'Save folder', 'Choose the EldenRing folder that contains Steam account folders')
    ), button('detect', 'Auto-detect', 'subtle')) +
    panel('Game options', '', body(
      line('Startup logos', 'Skip the intro logos when launching Elden Ring.',
        '<select aria-label="Startup logos" data-skip-logos>' + logoOptions + '</select>')
    )) +
    panel('Smithbox', 'Used to compare, merge, and build regulation.bin for the installed game version.', body(
      pathLine('smithbox', 'Smithbox', 'Install the verified release or select an extracted copy.',
        state.tools.smithbox ? tag('Ready', 'ok') : button('install-smithbox', icon('download') + ' Install 2.2.6', 'primary'))
    )) +
    panel('ReShade', 'Optional visual effects for offline play.', body(
      line('ReShade ' + html(state.reshadeVersion), state.tools.reshade ? 'Installed' : 'Setup available in the ReShade tab',
        button('nav', 'Open ReShade', '', data('reshade')))
    )) +
    panel('App updates', '', '<div class="panel-body" id="update-settings">' + updateSettings() + '</div>') +
    panel('Nexus Mods', 'Optional. Windows encrypts your personal API key. Local imports and manual links work without it.', body(
      (state.credentialError ? '<p class="callout">Windows could not unlock your saved Nexus key. Reconnect or remove the saved key.</p>' : '') +
      line(state.account ? html(state.account.name) : 'Account', state.account ? (state.account.premium ? 'Premium' : 'Standard') : 'Disconnected',
        '<div class="actions">' + (state.account ? button('nexus-test', 'Test connection') : '') +
        button('nexus-connect', state.account ? 'Replace key' : 'Connect', state.account ? '' : 'primary') +
        (state.account || state.credentialError ? button('nexus-disconnect', state.account ? 'Disconnect' : 'Remove key', 'subtle') : '') + '</div>') +
      line('Identify new archives', 'When connected, send the archive checksum to Nexus after import. Your files stay on this computer.',
        checkbox('autoNexus', 'Enabled', paths.autoNexus !== false)) +
      line('Suggest Nexus links', 'Use archive names to suggest pages in Manage. You can always scan the library manually.',
        checkbox('suggestNexus', 'Enabled', paths.suggestNexus !== false)) +
      (state.account ? line('Existing mods', 'Check saved fingerprints or find original archives in a downloads folder.',
        button('nexus-scan', 'Identify existing mods')) : '')
    )) + '</div>';
}

function profileDialog(kind) {
  const active = profile();
  const editing = kind === 'settings';
  const value = editing ? active.name : kind === 'duplicate' ? active.name + ' copy' : '';
  const title = editing ? 'Profile settings' : kind === 'duplicate' ? 'Duplicate profile' : 'Create profile';
  dialog(title, '<label class="field">Profile name<input name="name" value="' + html(value) + '" required maxlength="120"></label>' +
    (editing ? '<ul class="checklist">' +
      check('isolated', 'Use a separate save file for this profile', active.isolated) +
      check('autoBackup', 'Back up saves before launch', active.autoBackup) +
      check('diagnostics', 'Enable ME3 diagnostics', active.diagnostics) + '</ul><div class="metric">' +
      button('profile-remove', 'Delete profile', 'text danger') + '</div>' : ''),
  editing ? 'Save' : 'Create', form => perform(async () => {
    await app.invoke('profile:edit', {
      action: kind, id: active.id, name: form.get('name'), isolated: form.has('isolated'),
      autoBackup: form.has('autoBackup'), diagnostics: form.has('diagnostics')
    });
    mergeReport = null;
    view = 'profile';
  }));
}

function setupMod(id) {
  const item = mod(id);
  const active = profile();
  const entry = active.mods.find(entry => entry.id === id);
  const options = '<option value="-1">No asset folder</option>' + item.candidates.map((candidate, index) =>
    '<option value="' + index + '" ' + (candidate === entry.root ? 'selected' : '') + '>' + html(candidate || 'Archive root') + '</option>').join('');
  const extras = item.candidates.map((root, index) => ({ root, index }))
    .filter(({ root }) => /(?:^|\/)(extras?|optional(?:[ _-][^/]*)?)(?:\/|$)/i.test(root));
  const overlays = extras.length ? '<p class="metric">Optional folders override matching files in the main folder in the order shown.</p><ul class="checklist">' +
    extras.map(({ root, index }) => check('overlay-' + index, html(root), entry.overlays?.includes(root))).join('') + '</ul>' : '';
  const natives = item.natives.length ? '<div class="callout">Native DLLs run code inside Elden Ring. Select only the DLLs specified by the mod author.</div>' +
    '<ul class="checklist">' + item.natives.map((file, index) =>
      check('dll-' + index, html(file), entry.natives.includes(file))).join('') + '</ul>' : '';
  const csvFiles = item.csvs || [];
  const csv = csvFiles.length ? '<h3>Smithbox CSV patches</h3><p class="metric">Keep a CSV checked to include it. Ringward automatically finds the group of game settings it belongs to.</p><ul class="checklist">' +
    csvFiles.map((file, index) => {
      const selected = entry.csv?.find(patch => patch.file === file);
      const table = selected?.table;
      return '<li>' + checkbox('csv-' + index, html(item.looseCsv ? item.archive : file), Boolean(selected)) +
        '<details class="csv-advanced" ' + (table ? 'open' : '') + '><summary>' +
        (table ? 'Manual table · ' + html(table) : 'Automatic table matching · Advanced') + '</summary>' +
        '<p class="metric">Choose a table manually if Ringward asks for help matching this CSV. A table is a group of related game settings.</p>' +
        '<label class="field">Smithbox table name<input name="table-' + index + '" value="' + html(table) +
        '" maxlength="100" placeholder="Automatic"></label></details></li>';
    }).join('') + '</ul>' : '';
  dialog(displayName(item), '<p class="muted">Choose the files this profile should use.</p>' + importNotes(item) +
    (item.candidates.length ? '<label class="field">Game asset folder<select name="root">' + options + '</select></label>' : '') +
    overlays + natives + csv + '<div class="actions metric">' +
    (item.configs.length ? button('config-list', 'Edit configs', 'subtle', data(id)) : '') +
    button('mod-folder', 'Open folder', 'subtle', data(id)) +
    '</div>' + nexusSection(item), 'Save', form => perform(async () => {
    const root = form.has('root') ? item.candidates[Number(form.get('root'))] ?? null : null;
    const dlls = item.natives.filter((_file, index) => form.has('dll-' + index));
    const overlays = extras.filter(extra => extra.root !== root && form.has('overlay-' + extra.index)).map(extra => extra.root);
    const csv = csvFiles.map((file, index) => ({ file, index })).filter(({ index }) => form.has('csv-' + index))
      .map(({ file, index }) => ({ file, table: String(form.get('table-' + index)).trim() }));
    await app.invoke('profile:mod', { action: 'configure', profile: active.id, modId: id, root, overlays, natives: dlls, csv });
    mergeReport = null;
  }));
}

function libraryMod(id) {
  const item = mod(id);
  const initial = displayName(item);
  dialog(initial, importNotes(item) + '<label class="field">Display name<input name="name" required maxlength="120" value="' + html(initial) +
    '"></label><div class="actions metric">' +
    (item.nexus && hasCustomName(item) ? button('reset-name', 'Use Nexus name', 'subtle', data(id)) : '') +
    (item.sliderSheets?.length ? button('view-sliders', 'View sliders', '', data(id)) : '') +
    (item.configs.length ? button('config-list', 'Edit configs', '', data(id)) : '') +
    button('mod-folder', 'Open folder', '', data(id)) +
    '</div>' + nexusSection(item), 'Save', form => {
      const name = form.get('name');
      if (name !== initial || form.has('resetName')) return perform(() => app.invoke('mods:rename', id,
        form.get('resetName') === name ? null : name));
    });
}

function nexusPageLink(modId) {
  return button('nexus-page', 'Nexus #' + html(modId) + ' ' + icon('external'), 'text', data(modId));
}

function nexusSection(item) {
  const link = item.nexus;
  const suggestion = state.settings.suggestNexus !== false && item.nexusSuggestion;
  const page = link?.modId || suggestion;
  const status = link ? (link.fileId ? 'Verified file' : 'Manually linked') : suggestion ? 'Suggested' : 'Unlinked';
  const info = link?.fileId ? [link.name, link.author && 'by ' + link.author, link.fileName,
    'File #' + link.fileId, link.version && 'v' + link.version].filter(Boolean).map(html).join(' · ') :
    suggestion ? 'Based on the archive name. Check the page before confirming.' :
    link ? 'You confirmed this page. The installed file is unverified.' : 'Link this item across all your profiles.';
  const attr = data(item.id);
  const canVerify = state.account && item.verification && !link?.fileId;
  return '<section id="nexus-source" class="nexus-source" data-id="' + html(item.id) + '">' +
    '<div class="actions"><h3>Nexus Mods</h3>' + tag(status, link ? 'ok' : suggestion ? 'attn' : '') +
    (page ? nexusPageLink(page) : '') + '</div><small>' + info + '</small>' +
    '<small class="muted">' + html(item.archive) + '</small><div class="actions">' +
    (suggestion ? button('nexus-confirm', 'Confirm', '', attr) : '') +
    (page && state.account ? button('nexus-details', 'View details', 'subtle', attr) : '') +
    (canVerify ? button('nexus-verify', item.verification === 'choose' ? 'Verify original archive…' : 'Verify archive', '', attr) : '') +
    (page ? button('nexus-change', 'Change', 'subtle') : '') +
    (link ? button('nexus-unlink', 'Unlink', 'subtle danger', attr) :
      suggestion ? button('nexus-dismiss', 'Dismiss', 'subtle', attr) : '') +
    '</div><div id="nexus-manual" class="inline-form"' + (page ? ' hidden' : '') + '>' +
    '<input id="nexus-input" placeholder="Elden Ring Nexus URL or mod ID" aria-label="Elden Ring Nexus URL or mod ID">' +
    button('nexus-link-page', 'Link page', '', attr) + '</div>' +
    '<small id="nexus-feedback" role="status"></small><small class="muted">Link changes save immediately.' +
    (canVerify && item.verification === 'choose' ? ' Choosing an original also saves a copy in the archives folder.' : '') +
    (canVerify ? ' Verification sends only the archive fingerprint to Nexus and links a unique match.' : '') + '</small></section>';
}

function reviewNexus() {
  const candidates = state.mods.filter(item => item.nexusSuggestion);
  const scan = state.account ? '<p>' + button('nexus-scan', 'Identify existing mods') + '</p>' : '';
  if (!candidates.length) return dialog('Find Nexus matches',
    scan + '<p>No new suggestions. Use Manage on any library item to link an Elden Ring Nexus URL or mod ID.</p>');
  const rows = candidates.map(item => '<tr><td><input type="checkbox" data-match value="' + html(item.id) +
    '" aria-label="Select ' + html(item.name) + '"></td><td><strong>' + html(item.name) + '</strong>' +
    '<small>' + html(item.archive) + '</small></td><td>' +
    nexusPageLink(item.nexusSuggestion) + (state.account ? button('nexus-details', 'View details', 'subtle',
      data(item.id)) : '') + '</td></tr>').join('');
  dialog('Find Nexus matches', scan + '<p>Suggestions come from archive names. Open a page to check it first. ' +
    'Confirming links the page across profiles. Dismissed suggestions stay hidden.</p>' +
    '<div class="table-wrap review-table nexus-matches"><table><thead><tr><th><input type="checkbox" id="match-all" aria-label="Select all suggestions"></th>' +
    '<th>Library item and original archive</th><th>Suggested page</th></tr></thead><tbody>' + rows +
    '</tbody></table></div><div class="actions match-actions"><span id="match-count" role="status">0 selected</span>' +
    button('nexus-bulk-dismiss', 'Dismiss selected', 'subtle', 'disabled') +
    button('nexus-bulk-confirm', 'Confirm selected', 'primary', 'disabled') +
    '</div><small id="nexus-feedback" role="status"></small>');
}

function updateMatchSelection(target) {
  const all = $('match-all');
  const boxes = [...document.querySelectorAll('[data-match]')];
  if (target === all) for (const box of boxes) box.checked = all.checked;
  const count = boxes.filter(box => box.checked).length;
  all.checked = count === boxes.length;
  all.indeterminate = count > 0 && !all.checked;
  $('match-count').textContent = count + ' selected';
  for (const control of document.querySelectorAll('.match-actions button')) control.disabled = !count;
}

// Only refresh the source section inside Manage. Unrelated edits in the form
// (asset choices, configs, display name) must survive link operations.
async function nexusOperation(work) {
  if (loading) return;
  const feedback = $('nexus-feedback');
  loading = true;
  feedback.textContent = 'Checking…';
  try {
    await work(feedback);
  } catch (error) {
    feedback.textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  } finally {
    loading = false;
  }
}

function changeNexus(action, id) {
  const ids = id ? [id] : [...document.querySelectorAll('[data-match]:checked')].map(box => box.value);
  return nexusOperation(async feedback => {
    if (action === 'verify') {
      if (!await app.invoke('nexus:verify', id)) { feedback.textContent = ''; return; }
    } else {
      await app.invoke('nexus:edit', action, ids, action === 'link' ? $('nexus-input').value : undefined);
    }
    await refresh();
    if (!feedback.isConnected || !$('dialog').open) return;
    if (id) {
      $('nexus-source').outerHTML = nexusSection(mod(id));
    } else {
      $('dialog').close();
      toast(action === 'confirm' ? (ids.length === 1 ? 'Nexus link confirmed.' : ids.length + ' Nexus links confirmed.') :
        (ids.length === 1 ? 'Suggestion dismissed.' : ids.length + ' suggestions dismissed.'));
    }
  });
}

const fileError = error => error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');

const fileButton = (id, operation, label) => button('mod-file', label, '',
  data(id) + ' data-operation="' + operation + '"');

async function loadArchiveActions(id, actions) {
  try {
    const info = await app.invoke('mods:archive', id, 'info');
    if (actions.isConnected) actions.innerHTML = info.archive ?
      fileButton(id, 'open', 'Open archive') + fileButton(id, 'show', 'Show in Explorer') : '';
  } catch {
    actions.replaceChildren();
  }
}

async function modFileAction(id, operation) {
  const feedback = $('file-feedback');
  const actions = $('archive-actions');
  loading = true;
  feedback.textContent = '';
  try {
    if (operation === 'folder') await app.invoke('mods:folder', id);
    else await app.invoke('mods:archive', id, operation);
  } catch (error) {
    feedback.textContent = fileError(error);
    if (actions.isConnected) await loadArchiveActions(id, actions);
  } finally {
    loading = false;
  }
}

async function showModDetails(id, preview = false) {
  const item = mod(id);
  const link = item.nexus;
  const page = link?.modId || (preview && item.nexusSuggestion);
  const popup = $('nexus-page');
  const remote = page && state.account;
  const status = link?.fileId ? 'Verified file' : link ? 'Manually linked' : preview ? 'Suggested page' : 'Not linked';
  popup.classList.toggle('local-only', !remote);
  $('nexus-heading').textContent = displayName(item);
  $('nexus-footer').innerHTML = (view === 'library' && !preview ?
    button('mod-remove', icon('trash') + ' Delete from library', 'danger subtle', data(id)) : '') +
    (preview ? '' : '<span id="archive-actions"></span>' + fileButton(id, 'folder', 'Open folder')) +
    (preview && $('nexus-source') ? button('edit-page', 'Edit link', 'subtle', data(id)) : '') +
    (page ? button('nexus-page', 'Nexus page ' + icon('external'), '', data(page)) : '') +
    (preview ? button('close-page', 'Back', 'primary') :
      button('manage-mod', icon('settings') + ' Manage', 'primary', data(id) + (view === 'profile' ? ' data-loadout="true"' : '')));
  const fact = (name, value) => value ? '<dt>' + name + '</dt><dd>' + html(value) + '</dd>' : '';
  const localFacts = '<p class="eyebrow">In your library</p><dl>' +
    fact('Imported from', item.originalArchive || item.archive || link?.fileName) +
    fact('Mod folder', item.directory) +
    fact('Installed files', number(item.fileCount)) + fact('Installed version', link?.version) +
    fact('Nexus link', status + (page ? ' · #' + page : '')) + '</dl>';
  $('nexus-content').innerHTML = '<div id="mod-details"><div class="nexus-facts">' + localFacts + '</div>' +
    (remote ? '<p id="nexus-loading" class="muted">Loading Nexus details…</p>' : '') +
    '</div><small id="file-feedback" role="status"></small>';
  $('nexus-content').scrollTop = 0;
  popup.showModal();
  if (!preview && item.originalArchive) void loadArchiveActions(id, $('archive-actions'));
  if (!remote) return;
  const content = $('mod-details');
  try {
    const info = await app.invoke('nexus:page', page);
    updateNexusRow(info.row);
    if (!content.isConnected || !popup.open) return;
    $('nexus-heading').textContent = preview || !hasCustomName(item) ? info.name : item.name;
    const count = value => Number.isFinite(value) ? number(value) : '';
    content.innerHTML = (info.stale ? '<p class="callout">Nexus unavailable. Showing saved details from ' +
      html(new Date(info.saved).toLocaleString()) + '.</p>' : '') +
      '<div class="nexus-layout"><div class="nexus-facts">' +
      (info.cover ? '<img src="' + html(info.cover) + '" alt="">' : '') +
      '<p class="eyebrow">Nexus Mods · #' + html(page) + '</p><dl>' +
      fact('Author', info.author) + fact('Category', info.category) +
      fact('Page version', info.version) + fact('Updated', info.updated && new Date(info.updated).toLocaleDateString()) +
      fact('Downloads', count(info.downloads)) + fact('Endorsements', count(info.endorsements)) +
      '</dl>' + localFacts + '</div>' +
      '<div><p class="nexus-summary">' + html(info.summary) + '</p><h3>Description</h3>' +
      '<div class="nexus-copy">' + html(info.description || 'No description provided.') + '</div></div></div>';
    content.scrollTop = 0;
  } catch (error) {
    if (content.isConnected) $('nexus-loading').textContent = fileError(error);
  }
}

function viewSliders(id) {
  const item = mod(id);
  const sheets = item.sliderSheets || [];
  const open = index => perform(() => app.invoke('mods:slider-sheet', id, index));
  if (sheets.length === 1) return open(0);
  if (sheets.length > 1) {
    dialog('Character sliders', '<label class="field">Slider sheet<select name="sheet">' + sheets.map((file, index) =>
      '<option value="' + index + '">' + html(file) + '</option>').join('') + '</select></label>',
      'Open image', form => open(Number(form.get('sheet'))));
  }
}

async function applyPreset(id) {
  const item = mod(id);
  const saves = await perform(() => app.invoke('mods:appearance-saves'));
  if (!saves) return;
  if (!saves.length) {
    toast('Create a character and save in Elden Ring first, or check the save folder in Settings.', true);
    return;
  }
  const options = (saves.length > 1 ? '<option value="">Choose a save</option>' : '') +
    saves.map(save => '<option value="' + html(save.relative) + '">' + html(save.label) + '</option>').join('');
  dialog('Add ' + item.name + ' to Favorites',
    '<p>Close Elden Ring and select the save you plan to load. Ringward backs it up and adds the appearance to an empty Favorites slot.</p>' +
    '<label class="field">Elden Ring save<select name="save" required>' + options + '</select></label>' +
    '<p class="metric">Open Favorites in the character creator or at the Roundtable Hold mirror to use it. Set the character name, age category, voice, and musculature in game.</p>',
    'Back up & add Favorite', form => perform(() => app.invoke('mods:apply-appearance', id, form.get('save')), result =>
      result.already ? 'This appearance is already in Favorites.' : 'Appearance added to Favorites. Open the game’s appearance editor to use it.'));
}

async function changeFavorite(relative, work, success) {
  return perform(async () => {
    const result = await work();
    presetState = await app.invoke('presets:state', relative);
    return result;
  }, success);
}

const favoriteResult = result => result.already ? 'This appearance is already in slot ' + result.slot + '.'
  : 'Saved appearance in Favorites slot ' + result.slot + '.';

function addPresetFavorite(id) {
  const save = selectedPresetSave();
  if (!save) return;
  const item = mod(id);
  dialog('Add ' + item.name + ' to Favorites',
    '<p>Save <strong>' + html(item.name) + '</strong> to the first empty slot in <strong>' + html(save.label) +
    '</strong>. Then choose it under Favorites in Elden Ring’s appearance editor.</p>',
    'Back up & add', () => changeFavorite(save.relative, () => app.invoke('presets:apply', id, save.relative), favoriteResult));
}

function editPresetFavorite(id, remove) {
  const save = selectedPresetSave();
  const slot = presetState?.slots.find(slot => slot.slot === Number(id));
  if (!save || slot?.status !== 'occupied') return;
  const target = { slot: slot.slot, revision: slot.revision };
  const heading = (remove ? 'Remove' : 'Replace') + ' Favorites slot ' + slot.slot;
  const description = '<p>' + heading + ' in <strong>' + html(save.label) + '</strong>. Ringward will back up the save first.</p>';
  if (remove) {
    dialog(heading, description, 'Back up & remove', () => changeFavorite(save.relative,
      () => app.invoke('presets:remove', save.relative, target), 'Removed Favorite from slot ' + slot.slot + '.'));
    return;
  }
  const options = savedPresets().map(item => '<option value="' + html(item.id) + '">' + html(item.name) + '</option>').join('');
  dialog(heading, description + '<label class="field">Replacement preset<select name="preset" required>' +
    '<option value="" disabled selected>Choose a preset</option>' + options + '</select></label>',
    'Back up & replace', form => changeFavorite(save.relative,
      () => app.invoke('presets:apply', form.get('preset'), save.relative, target), favoriteResult));
}

function importNotes(item) {
  return item.warnings?.length ? '<div class="callout"><strong>Import notes</strong><ul>' +
    item.warnings.map(message => '<li>' + html(message) + '</li>').join('') + '</ul></div>' : '';
}

function configList(id) {
  const item = mod(id);
  dialog('Edit mod config', '<p>These settings apply wherever this installed mod is used.</p><label class="field">Config file<select name="index">' +
    item.configs.map((file, index) => '<option value="' + index + '">' + html(file) + '</option>').join('') +
    '</select></label>', 'Open', async form => {
    const file = item.configs[Number(form.get('index'))];
    const text = await perform(() => app.invoke('mods:config-read', id, file));
    if (text !== undefined) dialog(file, '<label class="field">UTF-8 config<textarea name="config" spellcheck="false">' +
      html(text) + '</textarea></label>', 'Save config', data => perform(() => app.invoke('mods:config-write', id, file, data.get('config')), 'Config saved.'));
  });
}

function showAssetConflicts() {
  const { conflicts, assetConflictCount } = state.plan;
  const groups = conflicts.map(([file, mods]) => '<tbody>' + mods.map((item, index) => {
    const wins = index === mods.length - 1;
    return '<tr' + (wins ? ' class="asset-winner"' : '') + '>' +
      (index === 0 ? '<th scope="rowgroup" rowspan="' + mods.length + '"><code>' + html(file) + '</code></th>' : '') +
      '<td class="order-cell">#' + number(item.position) + '</td><td>' + html(item.name) + '</td><td>' +
      (wins ? '<span class="winner-label">' + icon('check') + ' Wins</span>' : '<span class="muted">Overridden</span>') +
      '</td></tr>';
  }).join('') + '</tbody>').join('');
  dialog('Asset overrides', '<p>The highest load-order position supplies each shared file.</p>' +
    '<div class="table-wrap review-table"><table class="asset-review"><thead><tr><th scope="col">File</th>' +
    '<th scope="col">Position</th><th scope="col">Mod</th><th scope="col">Result</th></tr></thead>' + groups + '</table></div>' +
    (assetConflictCount > conflicts.length ? '<p class="metric">Showing ' + number(conflicts.length) + ' of ' +
      number(assetConflictCount) + ' shared paths.</p>' : ''));
}

function regulationValue(source, value) {
  return '<strong>' + html(source) + '</strong>' +
    (value === '' ? '<small>Empty value</small>' : '<code class="review-value">' + html(value) + '</code>');
}

function showMerge(report, launch = false) {
  if (!report) return;
  const approved = mergeReport?.approved && mergeReport.fingerprint === report.fingerprint;
  mergeReport = { ...report, approved };
  const rows = report.conflicts.map(item => '<tr><td><strong>' + html(item.table) + '</strong><small>Row ' +
    html(item.row) + (item.index ? ' · occurrence ' + (item.index + 1) : '') + '</small></td><td>' + html(item.field) +
    '</td><td>' + regulationValue(item.previous, item.previousValue) +
    '</td><td class="later-edit">' + regulationValue(item.next, item.nextValue) + '</td></tr>').join('');
  const sources = report.sources.map((item, index) => '<tr><td class="order-cell">' + (index + 1) + '</td><td><strong>' +
    html(item.name) + '</strong></td><td>' + (item.table ? 'CSV · ' + html(item.table) +
      (item.retiredPadding ? '<small>' + number(item.retiredPadding) + ' retired padding columns skipped</small>' : '') :
      'Regulation ' + html(item.version) + (item.version !== report.version ? ' ' + tag('Rebased', 'attn') : '')) +
    '</td><td class="order-cell">' + number(item.changes) + '</td></tr>').join('');
  const count = report.conflictCount;
  const needsApproval = count && !approved;
  const conflicts = count ? '<div class="callout"><strong>' + number(count) +
    ' competing edits</strong><p>Each row shows one replacement in load order. A later input can replace the value again.</p></div>' +
    '<div class="table-wrap review-table"><table><thead><tr><th scope="col">Table and row</th><th scope="col">Field</th>' +
    '<th scope="col">Earlier edit</th><th scope="col">Replacement</th></tr></thead><tbody>' +
    rows + '</tbody></table></div>' + (count > report.conflicts.length ? '<p class="metric">Showing ' +
      number(report.conflicts.length) + ' of ' + number(count) + ' competing edits.</p>' : '')
    : '<p class="muted">No competing edits. Ringward can combine these changes automatically.</p>';
  const inputs = '<details class="review-inputs"' + (count ? '' : ' open') + '><summary>Inputs in merge order · ' +
    number(report.sources.length) + '</summary><div class="table-wrap review-table"><table><thead><tr><th scope="col">Input</th>' +
    '<th scope="col">Mod or patch</th><th scope="col">Source</th><th scope="col">Changes</th></tr></thead><tbody>' +
    sources + '</tbody></table></div></details>';
  const intro = launch
    ? 'Review the competing edits before Ringward builds one regulation.bin and starts the game.'
    : 'Build a copy of regulation.bin for this loadout. Launch offline also builds the file automatically before starting the game.';
  const label = launch ? 'Use load order & launch' : needsApproval ? 'Use load order & build' : 'Build regulation.bin';
  dialog('Regulation review', '<p>' + intro + '</p><p class="muted">Installed regulation ' +
    html(report.version) + '</p>' + conflicts + inputs, label, async () => {
      mergeReport = { ...report, approved: true };
      if (launch) return startGame();
      const result = await perform(() => app.invoke('merge:build', state.active, report.fingerprint));
      if (result?.review) showMerge(result.review);
      if (result?.file) toast('Built regulation.bin and showed it in File Explorer.');
    });
}

async function startGame() {
  if (!state.tools.game || (!fullyVanilla() && !state.tools.me3)) {
    navigate('settings');
    toast(fullyVanilla() ? 'Choose Elden Ring before launching.' : 'Choose Elden Ring and ME3 before launching.', true);
    return;
  }
  if (state.visual && !state.tools.reshade) {
    navigate('reshade');
    toast('Install ReShade or turn it off before launching.', true);
    return;
  }
  if (state.visual && !state.tools.me3ReShade) {
    navigate('reshade');
    toast('ReShade requires ME3 0.13.0 or newer. Choose a compatible copy or unselect the preset.', true);
    return;
  }
  if (state.plan.regulations.length && !state.tools.smithbox) {
    navigate('settings');
    toast('Set up Smithbox to prepare this profile’s regulation file.', true);
    return;
  }
  const result = await perform(() => app.invoke('game:launch', state.active, mergeReport?.approved ? mergeReport.fingerprint : ''));
  if (result?.review) showMerge(result.review, true);
  if (result?.launched) toast('ME3 started. Check View log for game output.');
  if (result?.vanilla) toast('Asked Steam to start Elden Ring.');
}

function importResult(result) {
  if (!result) return;
  const imported = result.imported.filter(item => !item.duplicate);
  const duplicates = result.imported.filter(item => item.duplicate)
    .map(item => '“' + item.name + '” is already in the Mod library.' +
      (item.archiveRestored ? ' Restored the original archive.' : ''));
  const warnings = imported.flatMap(item => item.warnings.map(message => item.name + ' — ' + message));
  const guides = imported.filter(item => item.sliderGuide);
  const presetImports = imported.filter(item => item.appearancePreset);
  const visualImports = imported.filter(item => item.reshadePreset);
  const modCount = imported.length - guides.length - presetImports.length - visualImports.length;
  const summary = modCount ? 'Imported ' + modCount + (modCount === 1 ? ' mod.' : ' mods.') : '';
  const guideSummary = guides.length ? 'Saved ' + guides.length + (guides.length === 1 ? ' slider guide' : ' slider guides') +
    ' to the Mod library. Choose View sliders and enter the values in Elden Ring.' : '';
  const presetSummary = presetImports.length ? 'Saved appearance preset' + (presetImports.length === 1 ? '' : 's') +
    ' in the Presets tab. Choose Add Favorite when Elden Ring is closed.' : '';
  const visualSummary = visualImports.length ? 'ReShade presets imported. Choose Select in the ReShade tab.' : '';
  if (visualImports.length && !modCount) {
    navigate('reshade');
  } else if (presetImports.length && !modCount) {
    navigate('presets');
  } else if (guides.length && !modCount) {
    listFilters.library = { query: '', status: 'all' };
    navigate('library');
  }
  const suggested = state.settings.suggestNexus !== false && (!state.account || state.settings.autoNexus === false) &&
    imported.some(item => item.nexusSuggestion);
  const messages = [...result.errors, ...warnings, ...duplicates, summary, guideSummary, presetSummary, visualSummary,
    suggested && 'Review suggested Nexus links in Mod library → Find Nexus matches.'].filter(Boolean);
  if (messages.length) toast(messages.join('\n'), result.errors.length > 0 || warnings.length > 0);
}

const actions = {
  nav: navigate,
  'updates-open': openUpdate,
  'release-note': url => perform(() => app.invoke('open:external', 'release-note', { url }), undefined, false),
  'updates-check': () => updateAction('updates:check'),
  'updates-download': () => updateAction('updates:download'),
  'updates-manual': () => updateAction('updates:manual'),
  'updates-install': () => updateAction('updates:install'),
  'profile-create': () => profileDialog('create'),
  'profile-duplicate': () => profileDialog('duplicate'),
  'profile-settings': () => profileDialog('settings'),
  'profile-select': id => perform(async () => {
    await app.invoke('profile:edit', { action: 'select', id });
    if (id !== state.active) presetState = null;
    view = 'profile';
    mergeReport = null;
  }),
  'profile-remove': () => confirm('Delete profile', 'Delete ' + profile().name + ' and switch to Vanilla? Your library and backups will be kept.',
    'Delete profile', async () => {
      await app.invoke('profile:edit', { action: 'remove', id: state.active });
      mergeReport = null;
      presetState = null;
      view = 'profile';
    }, 'Profile deleted. Vanilla is selected.'),
  'import-zip': async () => importResult(await perform(() => app.invoke('mods:import', 'zip', state.active))),
  'import-folder': async () => importResult(await perform(() => app.invoke('mods:import', 'folder', state.active))),
  'import-preset-file': async () => importResult(await perform(() => app.invoke('mods:import', 'preset', state.active))),
  'import-reshade': async () => importResult(await perform(() => app.invoke('mods:import', 'reshade', state.active))),
  'install-reshade': () => perform(() => app.invoke('reshade:install'), 'ReShade and its shader collections are ready.'),
  'uninstall-reshade': () => confirm('Uninstall ReShade?', 'Ringward will remove its ReShade runtime and shader collections. Your imported presets and gameplay profile will be kept.',
    'Uninstall ReShade', async () => {
      try {
        await app.invoke('reshade:uninstall');
      } catch (error) {
        await refresh();
        throw error;
      }
    }, 'ReShade uninstalled.'),
  'reshade-me3': () => confirm('Use Ringward’s ME3?', 'Ringward will use its managed copy of ME3 0.13.0 for future launches.',
    'Install ME3 0.13.0', () => app.invoke('reshade:me3'), 'ME3 is ready for ReShade.'),
  'reshade-select': (id, trigger) => perform(() => app.invoke('reshade:select', id,
    mod(id).reshadePresets[Number(trigger.dataset.index)].file), 'ReShade preset selected for the next launch.'),
  'reshade-off': () => perform(() => app.invoke('reshade:select', null), 'ReShade is off for the next launch.'),
  'reshade-log': async () => {
    const log = await perform(() => app.invoke('game:log', 'reshade'));
    if (log !== undefined) dialog('ReShade log', log ? '<pre>' + html(log) + '</pre>' : '<p>No ReShade launch log is available.</p>');
  },
  'mod-add': id => profileAction('add', id),
  'move-up': id => profileAction('move', id, { direction: -1 }),
  'move-down': id => profileAction('move', id, { direction: 1 }),
  'mod-detach': id => {
    const active = profile();
    confirm('Remove from profile?', 'Remove “' + displayName(mod(id)) + '” from “' + active.name +
      '”? Your library files, original archive and other profiles will stay unchanged.', 'Remove from profile', async () => {
      await app.invoke('profile:mod', { action: 'detach', profile: active.id, modId: id });
      mergeReport = null;
    }, 'Removed from ' + active.name + '.');
  },
  'manage-mod': (id, target) => {
    $('nexus-page').close();
    if (target.dataset.loadout) setupMod(id);
    else libraryMod(id);
  },
  'mod-folder': id => perform(() => app.invoke('mods:folder', id)),
  'view-sliders': viewSliders,
  'apply-preset': applyPreset,
  'favorites-refresh': () => loadPresetSlots(),
  'preset-add': addPresetFavorite,
  'favorite-replace': id => editPresetFavorite(id, false),
  'favorite-remove': id => editPresetFavorite(id, true),
  'reset-name': id => {
    const input = $('dialog-form').elements.name;
    input.value = nexusName(mod(id)) || mod(id).importName || mod(id).name;
    const reset = document.createElement('input');
    reset.type = 'hidden';
    reset.name = 'resetName';
    reset.value = input.value;
    input.after(reset);
    $('dialog-form').querySelector('[data-action="reset-name"]').hidden = true;
  },
  'mod-file': (id, target) => modFileAction(id, target.dataset.operation),
  'mod-remove': id => {
    $('nexus-page').close();
    confirm('Delete from library?', 'Delete the extracted files for “' + displayName(mod(id)) + '” and remove it from all profiles?' +
      (mod(id).originalArchive ? ' The original archive will stay in your archives folder.' : ''),
      'Delete mod', () => app.invoke('mods:remove', id), 'Mod deleted from Ringward.');
  },
  'config-list': configList,
  'choose-path': id => perform(() => app.invoke('settings:pick', id)),
  'storage-change': key => perform(() => app.invoke('storage:change', key || null), undefined, false),
  'storage-reset': key => perform(() => app.invoke('storage:change', key, true), undefined, false),
  detect: () => perform(() => app.invoke('settings:detect'), 'Detection complete.'),
  'me3-version': () => perform(() => app.invoke('settings:me3-version'), version => 'Installed ME3 version ' + version + '.'),
  'install-smithbox': () => perform(() => app.invoke('settings:smithbox'), 'Smithbox 2.2.6 is ready.'),
  'install-me3': () => perform(() => app.invoke('settings:me3-install'), 'ME3 is ready.'),
  'open-data': id => perform(() => app.invoke('open:data', id)),
  'open-external': id => perform(() => app.invoke('open:external', id)),
  backup: () => perform(() => app.invoke('saves:backup'), 'Save backup created.'),
  'backup-manage': manageBackup,
  'backup-folder': id => perform(() => app.invoke('saves:folder', id)),
  'backup-delete': id => {
    const item = state.backups.find(backup => backup.id === id);
    return confirm('Delete backup?', 'Delete “' + (item.name || item.reason) + '”? This permanently removes the snapshot.',
      'Delete backup', () => app.invoke('saves:delete', id),
      result => result?.remaining ? 'Backup removed from the list. Ringward will retry cleanup on startup for ' + result.remaining : 'Backup deleted.');
  },
  'backup-restore': id => confirm('Restore this backup?', 'Ringward will back up all current saves in a Before restore snapshot, then restore the selected files.',
    'Restore and back up', () => app.invoke('saves:restore', id),
    result => result.preserved ? 'Backup restored. Your previous saves are in Before restore.' : 'Backup restored.'),
  'merge-review': async () => {
    if (!state.tools.smithbox) {
      navigate('settings');
      toast('Set up Smithbox to compare regulation files.', true);
      return;
    }
    showMerge(await perform(() => app.invoke('merge:review', state.active)));
  },
  'asset-conflicts': showAssetConflicts,
  launch: startGame,
  'view-log': async () => {
    const log = await perform(() => app.invoke('game:log'));
    if (log !== undefined) dialog('ME3 launch log', log ? '<pre>' + html(log) + '</pre>' : '<p>No launch output yet.</p>');
  },
  'nexus-scan': () => dialog('Identify existing mods',
    '<p>Send saved archive checksums to Nexus. Only unique file matches are linked. Your corrections and dismissed links are preserved.</p>' +
    '<p>Choose the folder with original ZIP, RAR or 7z files to copy matching archives into your library. Downloads are kept. Ringward checks this folder only. Older mods without a fingerprint need the original filename and identical contents.</p>' +
    checkbox('originals', 'Choose a folder with original downloads', state.mods.some(item => item.verification !== 'ready' &&
      !item.nexus?.fileId && !item.nexusIgnored && !item.importedFolder && /\.(zip|rar|7z)$/i.test(item.archive))),
    'Identify mods', async form => {
      const result = await perform(() => app.invoke('nexus:scan', form.has('originals')));
      if (!result) return;
      dialog('Nexus identification', '<p>Verified ' + number(result.verified) + ' new file matches. Recovered ' + number(result.recovered) + ' original archives.</p>' +
        (result.error ? '<p class="callout">Scan interrupted. ' + html(result.error) + '</p>' : '') +
        (result.skipped.length ? '<p>Needs review</p><pre>' + html(result.skipped.join('\n')) + '</pre>' : ''));
    }),
  'nexus-test': () => perform(() => app.invoke('nexus:test'), 'Nexus connection verified.'),
  'nexus-connect': () => dialog(state.account ? 'Replace Nexus key' : 'Connect Nexus Mods',
    '<p>Copy your personal API key from ' + button('open-external', 'Nexus account settings', 'text', data('apiKey')) +
    '.</p><p>Windows encrypts your key. ' + (state.settings.autoNexus !== false ?
      'Ringward will check new imports with Nexus using archive checksums. You can disable this in Settings.' :
      'Automatic identification is off.') + '</p><label class="field">Personal API key<input name="key" type="password" autocomplete="off" required></label>',
    'Connect', form => perform(() => app.invoke('nexus:connect', form.get('key')), 'Nexus account connected.')),
  'nexus-disconnect': () => perform(() => app.invoke('nexus:disconnect'), 'Nexus account disconnected.'),
  'nexus-page': modId => perform(() => app.invoke('open:external', 'nexus-page', { modId }), undefined, false),
  'nexus-review': reviewNexus,
  'open-mod': id => showModDetails(id),
  'nexus-details': id => showModDetails(id, true),
  'close-page': () => $('nexus-page').close(),
  'edit-page': id => {
    $('nexus-page').close();
    if (!$('dialog').open) libraryMod(id);
    actions['nexus-change']();
  },
  'nexus-change': () => { $('nexus-manual').hidden = false; $('nexus-input').focus(); },
  'nexus-link-page': id => changeNexus('link', id),
  'nexus-confirm': id => changeNexus('confirm', id),
  'nexus-dismiss': id => changeNexus('dismiss', id),
  'nexus-unlink': id => changeNexus('unlink', id),
  'nexus-verify': id => changeNexus('verify', id),
  'nexus-bulk-confirm': () => changeNexus('confirm'),
  'nexus-bulk-dismiss': () => changeNexus('dismiss'),
  'close-dialog': () => $('dialog').close()
};

function profileAction(action, id, extra = {}) {
  mergeReport = null;
  return perform(() => app.invoke('profile:mod', { action, profile: state.active, modId: id, ...extra }));
}

function commitLoadoutPosition(input) {
  if (input.value === input.defaultValue) return;
  const position = input.valueAsNumber;
  const valid = input.validity.valid && Number.isInteger(position);
  input.value = input.defaultValue;
  if (loading || input.disabled) return;
  if (!valid) return toast('Enter a load order position from 1 to ' + input.max + '.', true);
  if (position !== Number(input.defaultValue)) {
    profileAction('position', input.closest('[data-loadout-mod]').dataset.loadoutMod, { position });
  }
}

document.addEventListener('click', event => {
  const target = event.target.closest('button[data-action]');
  if (loading) return;
  if (target) return actions[target.dataset.action]?.(target.dataset.id, target);
  if (event.target.closest('button, input, select, textarea, label, a, .drag-handle, [contenteditable]') ||
      draggedRow || !window.getSelection().isCollapsed) return;
  const label = event.target.closest('.row, .card-line')?.querySelector('.mod-title');
  if (label) actions['open-mod'](label.dataset.id);
});
document.addEventListener('focusin', event => {
  if (event.target.matches('[data-order-position]')) event.target.select();
});
document.addEventListener('keydown', event => {
  const input = event.target;
  if (input.id === 'nexus-input' && event.key === 'Enter') {
    event.preventDefault();
    return changeNexus('link', $('nexus-source').dataset.id);
  }
  if (!input.matches('[data-order-position]') || !['Enter', 'Escape'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'Escape') input.value = input.defaultValue;
  else commitLoadoutPosition(input);
  input.blur();
});
document.addEventListener('focusout', event => {
  if (event.target.matches('[data-order-position]')) commitLoadoutPosition(event.target);
});
document.addEventListener('change', event => {
  if (event.target.matches('[data-match], #match-all')) return updateMatchSelection(event.target);
  if (event.target.name === 'suggestNexus' || event.target.name === 'autoNexus') {
    if (loading) render();
    else perform(() => app.invoke(event.target.name === 'autoNexus' ? 'nexus:auto' : 'nexus:suggestions', event.target.checked));
    return;
  }
  if (event.target.matches('#update-settings input[type="checkbox"]')) {
    if (loading) render();
    else perform(() => app.invoke('updates:preference', event.target.name, event.target.checked));
    return;
  }
  if (event.target.matches('[data-skip-logos]')) {
    if (loading) render();
    else perform(() => app.invoke('settings:skip-logos', JSON.parse(event.target.value)), 'Startup logo preference saved.');
    return;
  }
  if (event.target.matches('[data-favorites-save]')) {
    if (loading) render();
    else loadPresetSlots(event.target.value);
    return;
  }
  if (event.target.matches('[data-mod-status]')) {
    listFilters[view].status = event.target.value;
    filterMods();
    return;
  }
  if (event.target.dataset.toggle) {
    if (loading) render();
    else profileAction('toggle', event.target.dataset.toggle, { enabled: event.target.checked });
  }
});
document.addEventListener('input', event => {
  if (event.target.matches('[data-preset-draft]')) {
    presetDraft = event.target.value;
    return;
  }
  if (!event.target.matches('[data-mod-search]')) return;
  listFilters[view].query = event.target.value;
  filterMods();
});
document.addEventListener('submit', async event => {
  event.preventDefault();
  if (loading) return;
  const form = new FormData(event.target);
  if (event.target.id === 'dialog-form') {
    const action = modalAction;
    const input = $('nexus-input');
    if (input?.value.trim()) {
      await changeNexus('link', $('nexus-source').dataset.id);
      if (input.isConnected || !$('dialog').open) return;
    }
    $('dialog').close();
    action?.(form);
  } else if (event.target.id === 'paste-preset') {
    perform(async () => {
      const result = await app.invoke('presets:paste', form.get('json'));
      presetDraft = '';
      presetState = await app.invoke('presets:state', presetState?.selected);
      return result;
    }, result => result.duplicate ? '“' + result.name + '” is already saved in Presets.'
      : 'Saved “' + result.name + '”. Choose Add Favorite to put it in the selected save.');
  }
});
function clearLoadoutDrop() {
  dropRow?.classList.remove('drop-before', 'drop-after');
  dropRow = null;
}

function endLoadoutDrag() {
  clearLoadoutDrop();
  draggedRow?.classList.remove('dragging');
  draggedRow = null;
}

function dropAfter(event, row) {
  const bounds = row.getBoundingClientRect();
  return event.clientY >= bounds.top + bounds.height / 2;
}

document.addEventListener('dragstart', event => {
  const handle = event.target.closest('.drag-handle');
  if (!handle) return;
  if (loading || !handle.draggable) return event.preventDefault();
  draggedRow = handle.closest('[data-loadout-mod]');
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData(LOADOUT_DRAG, draggedRow.dataset.loadoutMod);
  draggedRow.classList.add('dragging');
});
document.addEventListener('dragend', endLoadoutDrag);
document.addEventListener('dragover', event => {
  if (draggedRow && event.dataTransfer.types.includes(LOADOUT_DRAG)) {
    const row = event.target.closest('[data-loadout-mod]');
    clearLoadoutDrop();
    if (!row || row === draggedRow || loading) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    dropRow = row;
    dropRow.classList.add(dropAfter(event, row) ? 'drop-after' : 'drop-before');
    return;
  }
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  $('dropzone')?.classList.add('active');
});
document.addEventListener('dragleave', event => {
  if (!event.relatedTarget) {
    clearLoadoutDrop();
    $('dropzone')?.classList.remove('active');
  }
});
document.addEventListener('drop', async event => {
  event.preventDefault();
  if (draggedRow && event.dataTransfer.types.includes(LOADOUT_DRAG)) {
    const row = event.target.closest('[data-loadout-mod]');
    const id = draggedRow.dataset.loadoutMod;
    endLoadoutDrag();
    if (row && row.dataset.loadoutMod !== id && event.dataTransfer.getData(LOADOUT_DRAG) === id) {
      await profileAction('reorder', id, { targetId: row.dataset.loadoutMod, after: dropAfter(event, row) });
    }
    return;
  }
  $('dropzone')?.classList.remove('active');
  if (event.dataTransfer.files.length && state) {
    importResult(await perform(() => app.dropped([...event.dataTransfer.files], state.active)));
  }
});
if (app) {
  $('dialog').addEventListener('close', () => {
    const key = $('dialog-form').querySelector('input[name="key"]');
    if (key && !$('dialog').open) key.value = '';
  });
  $('content').innerHTML = '<div class="loading">Opening Ringward…</div>';
  app.onProgress(data => {
    $('operation').hidden = !data;
    if (!data) return;
    $('operation-text').textContent = data.message;
    const progress = $('operation').querySelector('progress');
    if (data.fraction === null) progress.removeAttribute('value');
    else progress.value = data.fraction;
  });
  app.onIdentified(async report => {
    if (report.error) toast('Nexus identification paused. ' + report.error + ' Retry in Settings → Identify existing mods.', true);
    else if (report.skipped?.length) toast('Some files need review. Use Manage to check their Nexus links.');
    if (!state || !report.verified) return;
    try {
      const latest = await app.invoke('state');
      for (const item of latest.mods) {
        const local = mod(item.id);
        if (local && item.nexus?.fileId) Object.assign(local, { nexus: item.nexus, nexusSuggestion: null });
      }
      void loadNexusRows().catch(() => {});
      const source = $('nexus-source');
      if (!loading && $('dialog').open && source && mod(source.dataset.id)?.nexus?.fileId &&
          (!$('nexus-input')?.value && document.activeElement !== $('nexus-input'))) {
        source.outerHTML = nexusSection(mod(source.dataset.id));
      }
      if (!loading && ['profile', 'library', 'reshade', 'presets'].includes(view) &&
          !document.activeElement.matches('input, textarea, select') && !draggedRow) render();
    } catch (error) { toast(error.message, true); }
  });
  app.onUpdates(updateChanged);
  app.onGameEnded(code => {
    updateActionError = '';
    refresh().catch(error => toast(error.message, true));
    if (code) toast('ME3 exited with code ' + code + '. Open View log for details.', true);
  });
  refresh().catch(error => { $('content').textContent = error.message; });
}
