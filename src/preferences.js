import { icon } from './icons.js';
import './format.js';

export function createPreferences({ api, $, safe, confirmAction, refresh, cards, configure }) {
  const dialog = $('#settings-dialog');
  const save = $('#save-settings');
  const status = $('#settings-status');
  const system = matchMedia('(prefers-color-scheme: dark)');
  const narrow = matchMedia('(max-width: 1050px)');
  const prefs = { concurrency: 1, theme: 'system' };
  let ready = false, narrowChoice, busy = false;

  function appearance() {
    const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && system.matches);
    document.documentElement.dataset.appearance = dark ? 'dark' : 'light';
    $('#theme-icon').replaceChildren(icon(dark ? 'moon' : 'sun'));
    $('#theme-label').textContent = { system: '系统', light: '白天', dark: '夜间' }[prefs.theme];
    $('#quick-theme').value = $('#theme').value = prefs.theme;
  }

  function sidebar() {
    const closed = narrow.matches ? narrowChoice ?? true : !!prefs.sidebarCollapsed;
    document.body.classList.toggle('sidebar-collapsed', closed);
    const button = $('#sidebar-toggle');
    button.setAttribute('aria-expanded', String(!closed));
    button.title = closed ? '展开侧栏' : '收起侧栏';
    button.setAttribute('aria-label', button.title);
  }

  function cacheStats(cache) {
    prefs.cache = cache;
    $('#cache-warning').hidden = !cache.unavailable;
    $('#clear-cache').disabled = cache.unavailable;
    $('#cache-usage').textContent = cache.unavailable ? '位置不可用，请重新连接磁盘或更换缓存位置'
      : '已用 ' + window.mediaFormat.size(cache.bytes) + ' / 上限 ' + cache.limitMB + ' MB';
    $('#cache-path').textContent = cache.directory;
  }

  function draft() {
    return {
      autoScan: $('#auto-scan').checked,
      concurrency: Number($('#concurrency').value),
      cacheLimitMB: Number($('#cache-limit').value)
    };
  }

  function syncDraft() {
    const dirty = Object.entries(draft()).some(([key, value]) => value !== prefs[key]);
    save.disabled = busy || !dirty;
    save.hidden = !dirty && !busy;
    if (dirty && !busy) status.textContent = '扫描或缓存设置待保存';
  }

  function panel(name) {
    for (const button of dialog.querySelectorAll('[data-panel]')) {
      const active = button.dataset.panel === name;
      button.setAttribute('aria-pressed', String(active));
      $('#' + button.dataset.panel).hidden = !active;
    }
  }

  async function open(name = 'appearance') {
    cards.stopPreview();
    const data = await api.settings();
    cacheStats(data.cache);
    $('#cache-limit').value = data.cacheLimitMB;
    $('#concurrency').value = data.concurrency;
    $('#auto-scan').checked = data.autoScan;
    status.textContent = '';
    syncDraft();
    panel(name);
    dialog.showModal();
  }

  // The native process serializes writes. Refresh only the affected control
  // after a failure so other preferences and the settings draft stay intact.
  async function change(key, value, apply) {
    prefs[key] = value;
    apply();
    try {
      await api.saveSettings({ [key]: value });
      if (dialog.open) {
        status.textContent = '外观偏好已保存';
        syncDraft();
      }
    } catch (error) {
      const disk = await api.settings();
      if (prefs[key] === value) {
        prefs[key] = disk[key];
        apply();
      }
      throw error;
    }
  }

  function maintain(button, action) {
    button.onclick = () => safe(async () => {
      if (busy) return;
      busy = true;
      button.setAttribute('aria-busy', 'true');
      try { await action(); }
      finally {
        busy = false;
        button.removeAttribute('aria-busy');
        syncDraft();
        configure();
      }
    });
  }

  system.addEventListener('change', appearance);
  narrow.addEventListener('change', sidebar);
  $('#sidebar-toggle').onclick = () => {
    const closed = !document.body.classList.contains('sidebar-collapsed');
    if (narrow.matches) {
      narrowChoice = closed;
      sidebar();
    } else safe(() => change('sidebarCollapsed', closed, sidebar));
  };
  $('#quick-theme').onchange = $('#theme').onchange = event =>
    safe(() => change('theme', event.target.value, appearance));
  $('#hover-enabled').onchange = event => {
    cards.stopPreview();
    safe(() => change('hoverPreview', event.target.checked, () => {
      $('#hover-enabled').checked = prefs.hoverPreview;
    }));
  };
  $('#open-settings').onclick = () => safe(open);
  $('#repair-cache').onclick = () => safe(() => open('cache'));
  $('#close-settings').onclick = () => dialog.close();
  for (const button of dialog.querySelectorAll('[data-panel]')) {
    button.onclick = () => panel(button.dataset.panel);
  }
  for (const field of ['#concurrency', '#cache-limit', '#auto-scan']) {
    $(field).onchange = () => { status.textContent = ''; syncDraft(); };
  }
  maintain(save, async () => {
    const values = draft();
    status.textContent = '正在保存…';
    const result = await api.saveSettings(values);
    Object.assign(prefs, values);
    cacheStats(result.cache);
    status.textContent = '设置已保存';
  });
  maintain($('#move-cache'), async () => {
    const cache = await api.moveCache();
    if (!cache) return;
    cacheStats(cache);
    status.textContent = '缓存位置已更新';
  });
  maintain($('#clear-cache'), async () => {
    const cache = await api.clearCache();
    cacheStats(cache);
    cards.invalidate();
    status.textContent = '缓存已清理，浏览时将按需生成';
  });
  maintain($('#retry-failures'), async () => {
    await api.retryFailures();
    await refresh();
    status.textContent = '已重置失败记录，将优先重试可见视频';
  });
  $('#restore-history').onclick = () => safe(async () => {
    const info = await api.historyInfo();
    const time = new Date(info.savedAt).toLocaleString('zh-CN');
    confirmAction('恢复历史索引？', '将恢复到 ' + time + ' 的 ' + info.videos +
      ' 条记录。收藏和进度会回到当时的状态。当前索引会先备份，原视频不会修改。', async () => {
      await api.restoreHistory();
      status.textContent = '历史索引已恢复';
    });
  });

  async function load() {
    let data = await api.settings();
    if (!data.uiMigrated) {
      await api.saveSettings({
        hoverPreview: localStorage.getItem('hoverPreview') !== 'false',
        sort: localStorage.getItem('sort') || 'relevance',
        volume: Math.max(0, Math.min(1, Number(localStorage.getItem('volume') ?? 1))),
        muted: localStorage.getItem('muted') === 'true',
        uiMigrated: true
      });
      data = await api.settings();
    }
    Object.assign(prefs, data);
    appearance();
    sidebar();
    cacheStats(data.cache);
    $('#hover-enabled').checked = data.hoverPreview;
    $('#sort').value = data.sort;
    $('#player').volume = data.volume;
    $('#player').muted = data.muted;
    $('#version').textContent = 'v' + data.version;
    ready = true;
  }

  function saveVolume() {
    if (ready) return api.saveSettings({ volume: $('#player').volume, muted: $('#player').muted });
  }
  return { prefs, load, saveVolume, change, ready: () => ready };
}
