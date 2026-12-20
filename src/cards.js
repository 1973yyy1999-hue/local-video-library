import './visible-queue.js';
import './format.js';
import { icon } from './icons.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const { duration, size } = window.mediaFormat;
const labelFor = fail => {
  if (fail?.manualRetry || fail?.attempts >= 5) return '需手动重试';
  if (fail?.permanent) return '封面不可用 · 右键重试';
  return fail ? '暂时不可用 · 稍后重试' : '等待封面';
};

export function createCards({ $, api, get, safe, videoMenu, open, selectTag, relocate, previewEnabled }) {
  const grid = $('#grid');
  const template = $('#card-template');
  const nodes = new Map();
  let preview, retryTimer, disabled = false;
  const itemOf = node => get(node.dataset.id);

  function stopPreview() {
    if (!preview) return;
    const { timer, video, label } = preview;
    preview = null;
    clearTimeout(timer);
    label.remove();
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
    }
  }

  function startPreview(node) {
    stopPreview();
    if (disabled || reduced.matches || !previewEnabled() || itemOf(node)?.online === false) return;
    const target = node.querySelector('.thumbnail');
    const label = document.createElement('span');
    label.className = 'badge preview-label';
    label.textContent = '正在准备预览…';
    const active = { node, label };
    preview = active;
    active.timer = setTimeout(async () => {
      target.append(label);
      try {
        const result = await api.prepare(node.dataset.id, 'preview');
        if (preview !== active || !target.isConnected) return;
        if (result.error) throw new Error(result.error);
        const video = active.video = document.createElement('video');
        video.muted = video.loop = video.playsInline = true;
        video.src = result.url;
        target.append(video);
        await video.play();
        if (preview === active) label.textContent = '静音预览';
      } catch (error) {
        if (preview !== active) return;
        label.textContent = '预览不可用 · 右键重试';
        label.title = error.message;
      }
    }, 650);
  }
  reduced.addEventListener('change', stopPreview);

  function status(node, message, detail = '') {
    const label = node.querySelector('.thumbnail-status');
    label.hidden = !message;
    label.textContent = message;
    label.title = detail || '';
  }

  function failure(item) {
    if (!item) return null;
    const fail = item.mediaFailures?.thumb;
    return fail?.fingerprint === item.fingerprint ? fail : null;
  }

  function visible(node) {
    if (!node.isConnected) return false;
    const rect = node.getBoundingClientRect();
    return rect.bottom > 40 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
  }

  function ready(node) {
    const item = itemOf(node);
    if (!item || item.online === false || disabled || node.querySelector('img') || !visible(node)) return false;
    const fail = failure(item);
    return !(fail?.permanent || fail?.manualRetry || fail?.attempts >= 5 || fail?.retryAt > Date.now());
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);
    if (disabled) return;
    let next = Infinity;
    for (const node of nodes.values()) {
      const time = failure(itemOf(node))?.retryAt;
      if (time > Date.now() && visible(node)) next = Math.min(next, time);
    }
    if (Number.isFinite(next)) retryTimer = setTimeout(resume, next - Date.now() + 50);
  }

  async function load(node) {
    const { id, fingerprint } = node.dataset;
    status(node, '正在加载封面…');
    try {
      const result = await api.prepare(id, 'thumb');
      if (!node.isConnected || fingerprint !== node.dataset.fingerprint) return;
      if (result.error) {
        const text = result.unavailable ? '缓存位置不可用' : result.cancelled ? '等待封面' : labelFor(result);
        status(node, text, result.error);
        return;
      }
      const image = new Image();
      image.alt = '';
      image.onload = () => { if (image.isConnected) status(node, ''); };
      image.onerror = () => {
        if (!image.isConnected) return;
        image.remove();
        status(node, '封面已失效 · 右键重试');
      };
      image.src = result.url;
      node.querySelector('.thumbnail').prepend(image);
      if (result.duration != null) itemOf(node).duration = result.duration;
      patch(itemOf(node));
    } catch (error) {
      if (node.isConnected) status(node, '封面不可用 · 右键重试', error.message);
    } finally { scheduleRetry(); }
  }

  const queue = new window.VisibleQueue({ isVisible: ready, run: load });
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) queue.add(entry.target);
      else {
        queue.remove(entry.target);
        if (preview?.node === entry.target) stopPreview();
      }
    }
    scheduleRetry();
  }, { rootMargin: '-40px 0px 0px' });

  function resume() {
    for (const node of nodes.values()) {
      if (ready(node)) queue.add(node);
    }
    scheduleRetry();
  }

  function configure({ paused, unavailable, concurrency }) {
    disabled = paused || unavailable;
    if (disabled) stopPreview();
    if (concurrency) queue.limit = concurrency;
    queue.pause(disabled);
    if (!disabled) resume();
    else if (unavailable) {
      for (const node of nodes.values()) {
        if (!node.querySelector('img') && itemOf(node)?.online !== false) status(node, '缓存位置不可用');
      }
    }
  }

  function build(id) {
    const node = template.content.firstElementChild.cloneNode(true);
    node.dataset.id = id;
    const thumb = node.querySelector('.thumbnail');
    const favorite = node.querySelector('.favorite-button');
    favorite.append(icon('heart'));
    node.querySelector('.placeholder').append(icon('play'));
    thumb.onclick = node.querySelector('.card-title').onclick = () => safe(() => {
      const item = get(id);
      return item.online === false ? relocate(item) : open(item);
    });
    thumb.onmouseenter = () => startPreview(node);
    thumb.onmouseleave = stopPreview;
    node.oncontextmenu = event => videoMenu(event, get(id));
    favorite.onclick = () => safe(async () => {
      if (favorite.hasAttribute('aria-busy')) return;
      favorite.setAttribute('aria-busy', 'true');
      try { await api.update(id, { favorite: !get(id).favorite }); }
      finally { favorite.removeAttribute('aria-busy'); }
    });
    node.querySelector('.tag-list').onclick = event => {
      const tag = event.target.closest('.tag');
      if (tag) selectTag(tag.textContent);
    };
    nodes.set(id, node);
    observer.observe(node);
    return node;
  }

  function patch(item) {
    const node = nodes.get(item.id);
    if (!node) return;
    const offline = item.online === false;
    node.classList.toggle('offline', offline);
    const title = node.querySelector('.card-title');
    title.textContent = item.name;
    title.title = item.name + ' · ' + size(item.size);
    const meta = node.querySelector('.card-meta');
    meta.textContent = offline ? '重新定位来源' : item.folder + ' · ' + item.extension.toUpperCase();
    meta.title = item.path + ' · ' + size(item.size);
    const action = (offline ? '重新定位来源 ' : '播放 ') + item.name;
    node.querySelector('.thumbnail').setAttribute('aria-label', action);
    title.setAttribute('aria-label', action);
    const favorite = node.querySelector('.favorite-button');
    favorite.classList.toggle('is-favorite', !!item.favorite);
    favorite.title = item.favorite ? '取消收藏' : '收藏';
    favorite.setAttribute('aria-label', favorite.title + ' ' + item.name);
    favorite.setAttribute('aria-pressed', String(!!item.favorite));
    node.querySelector('.duration').textContent = duration(item.duration);
    const bar = node.querySelector('.watch-progress');
    bar.hidden = !item.position && !item.watched;
    bar.value = item.watched ? 100 : item.duration ? Math.min(100, item.position / item.duration * 100) : 0;
    node.querySelector('.watched').hidden = !item.watched && !offline;
    node.querySelector('.watched').textContent = offline ? '已离线' : '已看完';
    const tags = node.querySelector('.tag-list');
    const key = JSON.stringify(item.tags);
    if (tags.dataset.tags !== key) {
      tags.dataset.tags = key;
      tags.replaceChildren(...(item.tags || []).map(tag => {
        const button = document.createElement('button');
        button.className = 'tag';
        button.textContent = button.title = tag;
        return button;
      }));
    }
    if (!node.querySelector('img') && !queue.running.has(node)) {
      const fail = failure(item);
      status(node, offline ? '' : labelFor(fail), fail?.message);
    }
  }

  function remove(node) {
    if (preview?.node === node) stopPreview();
    observer.unobserve(node);
    queue.remove(node);
    nodes.delete(node.dataset.id);
    node.remove();
  }

  // Keep live thumbnails and keyboard focus across scans and filter changes.
  function render(items) {
    const desired = new Set(items.map(item => item.id));
    for (const [id, node] of nodes) {
      if (!desired.has(id) || node.dataset.fingerprint !== get(id)?.fingerprint) remove(node);
    }
    items.forEach((item, index) => {
      const node = nodes.get(item.id) || build(item.id);
      node.dataset.fingerprint = item.fingerprint;
      patch(item);
      const before = grid.children[index] || null;
      if (node === before) return;
      if (node.isConnected && grid.moveBefore) grid.moveBefore(node, before);
      else grid.insertBefore(node, before);
    });
    resume();
  }

  function invalidate(id) {
    stopPreview();
    for (const node of nodes.values()) {
      if (id && node.dataset.id !== id) continue;
      node.querySelector('img')?.remove();
      patch(itemOf(node));
    }
    resume();
  }
  return { render, patch, invalidate, configure, stopPreview, resume };
}
