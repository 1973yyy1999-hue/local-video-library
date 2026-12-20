import { icon, decorate } from './icons.js';
import { showMenu, hideMenu } from './menus.js';
import { createCollection } from './collection.js';
import { createCards } from './cards.js';
import { createPlayer } from './player.js';
import { createTagEditor } from './tag-editor.js';
import { createPreferences } from './preferences.js';
import { createPagination } from './pagination.js';

const $ = selector => document.querySelector(selector);
const api = window.libraryAPI;
const collection = createCollection();
const filters = collection.filters;
const search = $('#search');
const sort = $('#sort');
let scanning = false, playing = false, loading = true;
let toastTimer, scanTimer, batchTimer, queryTimer, pendingAction, removeId;
let snapshotVersion = 0;
decorate();

function toast(message, kind = 'success') {
  clearTimeout(toastTimer);
  const el = $('#toast');
  const host = document.fullscreenElement || $('#action-dialog:modal') || $('dialog:modal') || document.body;
  host.append(el);
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.dataset.kind = kind;
  el.textContent = message;
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; }, kind === 'error' ? 9000 : 3000);
}

function failure(error) {
  toast(String(error?.message || error).replace(/^Error invoking remote method '[^']+': Error: /, ''), 'error');
}

async function safe(action) {
  try { return await action(); }
  catch (error) { failure(error); }
}

function videoMenu(event, item) {
  cards.stopPreview();
  showMenu(event, () => api.contextMenu(item.id),
    action => api.contextAction(item.id, action), failure);
}

const cards = createCards({
  $, api, safe, get: collection.get, videoMenu,
  open: item => player.open(item),
  selectTag: tag => navigate({ tag }),
  relocate: item => relocate(item.rootId),
  previewEnabled: () => prefs.hoverPreview && !$('dialog[open]')
});
const preferences = createPreferences({ $, api, safe, cards, configure, confirmAction, refresh });
const { prefs } = preferences;
const tags = createTagEditor({ $, api, safe, toast });
const player = createPlayer({
  $, api, safe, toast, videoMenu, stopPreview: cards.stopPreview,
  preferencesReady: preferences.ready, saveVolume: preferences.saveVolume,
  onPlaybackChange(value) { playing = value; configure(); },
  onClose() { if (filters.view === 'recent') render(); }
});

function configure() {
  cards.configure({
    paused: playing || scanning || loading,
    concurrency: prefs.concurrency,
    unavailable: !!prefs.cache?.unavailable
  });
}

function jump(page) {
  if (!Number.isSafeInteger(page) || page < 1) return;
  safe(async () => {
    if (player.current) await player.close();
    navigate({ page });
    $('#grid .thumbnail')?.focus({ preventScroll: true });
  });
}
const pagination = createPagination($('#pagination'), jump);
const playerPages = createPagination($('#player-pages'), jump, true);

function navigate(changes) {
  clearTimeout(queryTimer);
  cards.stopPreview();
  hideMenu();
  collection.set(changes);
  render();
  window.scrollTo(0, 0);
}

function render() {
  const query = search.value.trim();
  const { rootId, view, kind, tag } = filters;
  const scope = collection.scope();
  const data = collection.results(query, sort.value);
  const empty = !collection.roots.length;
  const filtered = !!query || !!tag || kind !== 'all';
  const scoped = !!rootId || view !== 'all';
  document.body.classList.toggle('empty-library', empty);
  $('#heading').textContent = query ? '搜索结果' : scope;
  $('#heading').title = $('#heading').textContent;
  $('#summary').textContent = empty ? '' : data.total.toLocaleString() + ' 部';
  sort.options[0].textContent = view === 'recent' ? '最近播放' : query ? '相关度' : '最近添加';
  $('#scope').hidden = empty || !(tag || kind !== 'all' || (query && scoped));
  $('#scope-label').textContent = '搜索范围 · ' + scope;
  $('#clear-tag').hidden = !tag;
  $('#clear-tag').textContent = tag + ' ×';
  $('#clear-tag').title = '移除标签筛选 ' + tag;
  $('#empty').hidden = !empty;
  $('#no-results').hidden = empty || !!data.total || scanning;
  $('#empty-title').textContent = filtered ? '没有找到匹配的视频'
    : view === 'favorite' ? '还没有收藏的视频' : view === 'recent' ? '还没有播放记录' : '这个位置还没有视频';
  $('#empty-description').textContent = filtered ? '试试其他关键词，或清除筛选条件。'
    : view === 'favorite' ? '点击视频旁的爱心即可收藏。' : view === 'recent' ? '播放过的视频会出现在这里。' : '可以重新扫描或检查来源文件夹。';
  $('#clear-filters').textContent = filtered ? '清除筛选' : '查看全部视频';
  for (const el of document.querySelectorAll('[data-view], [data-root]')) {
    const active = rootId ? el.dataset.root === rootId : el.dataset.view === view;
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  }
  for (const el of document.querySelectorAll('[data-kind]')) {
    el.setAttribute('aria-pressed', String(el.dataset.kind === kind));
  }
  cards.render(data.visible);
  const pageData = { ...data, page: filters.page };
  pagination(pageData);
  playerPages(pageData);
}

function counts() {
  $('#all-count').textContent = collection.videos.length;
  $('#favorite-count').textContent = collection.videos.filter(video => video.favorite).length;
}

function status(value) {
  clearTimeout(scanTimer);
  const running = !!value.running;
  if (scanning !== running) { scanning = running; configure(); }
  $('#scan-status').hidden = !value.message;
  $('#scan-message').textContent = value.message || '';
  $('#cancel-scan').hidden = !running;
  $('#dismiss-scan').hidden = running;
  $('#scan-errors').hidden = !value.errors?.length;
  $('#scan-errors pre').textContent = (value.errors || []).join('\n');
  for (const button of document.querySelectorAll('#rescan, #add-folder, #empty-add, .root-more')) {
    button.disabled = running;
  }
  if (!running && !value.errors?.length) {
    scanTimer = setTimeout(() => { $('#scan-status').hidden = true; }, 5000);
  }
}

function confirmAction(title, description, action) {
  pendingAction = action;
  $('#action-title').textContent = title;
  $('#action-description').textContent = description;
  $('#action-dialog').showModal();
}

async function relocate(id) {
  if (scanning) return toast('请等待扫描结束后再重新定位。', 'error');
  const match = await api.relocateFolder(id);
  if (!match) return;
  const text = '匹配 ' + match.matched + ' / ' + match.total + ' 个视频。未匹配的视频会保留为离线。新位置为 ' + match.path;
  confirmAction('确认重新定位文件夹', text, () => api.confirmRelocation(match.token));
}

function rootMenu(event, root) {
  event.preventDefault();
  if (scanning) return;
  showMenu(event, () => [
    { id: 'root-relocate', label: '重新定位文件夹', icon: 'folder' },
    { id: 'root-remove', label: '从影库移除', icon: 'close' }
  ], action => {
    if (action === 'root-relocate') return relocate(root.id);
    removeId = root.id;
    const count = collection.videos.filter(video => video.rootId === root.id).length;
    $('#remove-path').textContent = root.path + '（' + count + ' 部视频）';
    $('#remove-dialog').showModal();
  }, failure);
}

function roots() {
  const container = $('#roots');
  const position = container.scrollTop;
  container.replaceChildren(...collection.roots.map((root, i) => {
    const row = document.createElement('div');
    row.className = 'root-row';
    const label = document.createElement('button');
    label.className = 'root-label';
    label.dataset.root = root.id;
    label.title = root.path + (root.online ? '' : '（离线）');
    label.setAttribute('aria-label', label.title);
    const title = document.createElement('span');
    title.textContent = root.name;
    const number = document.createElement('small');
    number.textContent = String(i + 1);
    label.append(icon(root.online ? 'folder' : 'disk'), title, number);
    label.onclick = () => navigate({ rootId: root.id, view: 'all' });
    const more = document.createElement('button');
    more.className = 'root-more';
    more.setAttribute('aria-label', '管理 ' + root.name);
    more.title = '管理 ' + root.name;
    more.append(icon('more'));
    more.onclick = row.oncontextmenu = event => rootMenu(event, root);
    row.append(label, more);
    return row;
  }));
  container.scrollTop = position;
}

async function refresh() {
  const version = ++snapshotVersion;
  const data = await api.snapshot();
  if (version !== snapshotVersion) return;
  clearTimeout(batchTimer);
  batchTimer = null;
  collection.replace(data);
  if (player.current) player.sync(collection.get(player.current.id));
  counts();
  roots();
  status(data.status);
  render();
  if (loading && data.recovery) toast(data.recovery);
  loading = false;
  configure();
}

$('#action-cancel').onclick = () => $('#action-dialog').close();
$('#action-confirm').onclick = () => safe(async () => {
  $('#action-confirm').disabled = $('#action-cancel').disabled = true;
  try { await pendingAction(); $('#action-dialog').close(); }
  finally { $('#action-confirm').disabled = $('#action-cancel').disabled = false; }
});
$('#action-dialog').oncancel = event => {
  if ($('#action-confirm').disabled) event.preventDefault();
};
$('#action-dialog').onclose = () => { pendingAction = null; };
$('#remove-dialog').oncancel = event => {
  if ($('#confirm-remove').disabled) event.preventDefault();
};
$('#cancel-remove').onclick = () => $('#remove-dialog').close();
$('#confirm-remove').onclick = () => safe(async () => {
  $('#confirm-remove').disabled = $('#cancel-remove').disabled = true;
  try {
    await api.removeFolder(removeId);
    $('#remove-dialog').close();
    await refresh();
    toast('已移除来源，原视频仍在原处');
  } finally { $('#confirm-remove').disabled = $('#cancel-remove').disabled = false; }
});
$('#add-folder').onclick = $('#empty-add').onclick = () => safe(async () => {
  const results = await api.addFolder();
  if (!results) return;
  toast(results.map(item => item.message).join('，'));
  await refresh();
});
$('#rescan').onclick = () => safe(() => api.scan());
$('#cancel-scan').onclick = () => safe(() => api.cancelScan());
$('#dismiss-scan').onclick = () => { $('#scan-status').hidden = true; };
for (const button of document.querySelectorAll('[data-view]')) {
  button.onclick = () => navigate({ rootId: '', view: button.dataset.view });
}
for (const button of document.querySelectorAll('[data-kind]')) {
  button.onclick = () => navigate({ kind: button.dataset.kind });
}
$('#clear-tag').onclick = () => navigate({ tag: '' });
$('#search-all').onclick = () => navigate({ rootId: '', view: 'all', kind: 'all', tag: '' });
$('#clear-filters').onclick = () => {
  const filtered = search.value.trim() || filters.kind !== 'all' || filters.tag;
  search.value = '';
  if (filtered) navigate({ tag: '', kind: 'all' });
  else $('#search-all').click();
};
search.oninput = () => {
  clearTimeout(queryTimer);
  queryTimer = setTimeout(() => navigate({}), 180);
};
sort.onchange = () => safe(() => preferences.change('sort', sort.value, () => {
  sort.value = prefs.sort;
  navigate({});
}));

document.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Enter' && !event.repeat && event.target.matches('button:enabled')) {
    const button = event.target;
    button.classList.add('key-pressed');
    setTimeout(() => button.classList.remove('key-pressed'), 120);
  }
  if ($('dialog[open]')) return;
  if ((event.ctrlKey || event.metaKey) && ['k', 'f'].includes(event.key.toLowerCase())) {
    event.preventDefault();
    search.focus();
    search.select();
  }
});
api.on('scan-progress', status);
api.on('library-changed', () => safe(refresh));
api.on('video-changed', ({ id, changes }) => {
  const item = collection.update(id, changes);
  if (!item) return;
  player.sync(item);
  if ('favorite' in changes) counts();
  if ((filters.view === 'favorite' && 'favorite' in changes) ||
      ((filters.tag || search.value) && 'tags' in changes)) render();
  else cards.patch(item);
});
api.on('scan-batch', batch => {
  collection.merge(batch);
  if (!batchTimer) batchTimer = setTimeout(() => { batchTimer = null; counts(); render(); }, 1500);
});
api.on('media-retry', id => cards.invalidate(id));
api.on('storage-error', message => toast(message, 'error'));
api.on('player-action', ({ action, id }) => {
  if (action !== 'tags') return;
  safe(async () => {
    if (player.current?.id !== id) return tags.open(collection.get(id));
    await player.exitFullscreen();
    $('#tags-input').focus();
  });
});
api.on('prepare-quit', () => safe(async () => {
  try { await Promise.all([player.savePosition(true), preferences.saveVolume()]); }
  finally { await api.quitReady(); }
}));
function windowState(value) {
  const button = $('#window-maximize');
  button.replaceChildren(icon(value.maximized ? 'restore' : 'maximize'));
  button.title = value.maximized ? '还原窗口' : '最大化';
  button.setAttribute('aria-label', button.title);
}
for (const action of ['minimize', 'maximize', 'close']) {
  $('#window-' + action).onclick = () => safe(() => api.windowAction(action));
}
api.on('window-state', windowState);
window.addEventListener('unhandledrejection', event => { event.preventDefault(); failure(event.reason); });
safe(async () => {
  await preferences.load();
  await refresh();
  windowState(await api.windowState());
});
