import './format.js';
import { bindTagForm } from './tag-editor.js';

function codecWarning(item) {
  if (item.mediaFingerprint !== item.fingerprint) {
    return '尚未检测编码。若播放无声或无法播放，请使用系统播放器。';
  }
  const codecs = (item.audioCodecs || []).filter(codec =>
    !['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le'].includes(codec));
  if (item.videoCodec && !['h264', 'vp8', 'vp9', 'av1', 'theora'].includes(item.videoCodec)) {
    codecs.unshift(item.videoCodec);
  }
  return codecs.length ? `此文件使用 ${codecs.join(' / ')} 编码，内置播放可能无声或无法解码。可使用系统播放器。` : '';
}

export function createPlayer({
  api, $, safe, toast, stopPreview, videoMenu, onPlaybackChange, onClose, saveVolume, preferencesReady
}) {
  const dialog = $('#player-dialog');
  const video = $('#player');
  const stage = $('#player-stage');
  const favorite = $('#player-favorite');
  const pip = $('#pip');
  const tags = $('#tags-input');
  const playbackError = $('#playback-error');
  let session = null;
  let closing = false;
  let nativeFullscreen = false;
  let volumeTimer;

  function sync(item) {
    if (!session || session.item.id !== item?.id) return;
    session.item = item;
    (favorite.querySelector('span') || favorite).textContent = item.favorite ? '已收藏' : '收藏';
    favorite.setAttribute('aria-pressed', String(!!item.favorite));
    favorite.classList.toggle('is-favorite', !!item.favorite);
    const warning = $('#codec-warning');
    warning.textContent = codecWarning(item);
    warning.hidden = !warning.textContent;
    $('#player-title').textContent = item.name;
    $('#player-folder').textContent = item.path;
    const dimensions = item.width ? ` · ${item.width} × ${item.height}` : '';
    $('#player-info').textContent = `${item.extension.toUpperCase()} · ${window.mediaFormat.size(item.size)}${dimensions}`;
  }

  async function savePosition(force = false) {
    if (!session?.started || !video.readyState) return;
    const watched = video.ended || (Number.isFinite(video.duration) && video.duration > 0 &&
      video.currentTime / video.duration > 0.95);
    const position = video.ended || !Number.isFinite(video.currentTime) ? 0 : video.currentTime;
    const changes = { position };
    if (watched && !session.watchedOverride) changes.watched = true;
    await api.update(session.item.id, changes);
    if (force) await api.flush();
  }

  async function open(item) {
    if (!item || closing || session?.item.id === item.id) return;
    if (item.online === false) {
      toast('文件离线，请重新连接磁盘并扫描，或重新定位来源文件夹。', 'error');
      return;
    }
    if (session) await close();
    if (session || closing) return;
    stopPreview();
    const opening = { item, started: false, watchedOverride: false, lastSave: Date.now() };
    session = opening;
    onPlaybackChange(true);
    try {
      await api.playing(true);
      if (session !== opening || closing) return;
      sync(opening.item);
      tags.value = (opening.item.tags || []).join(', ');
      playbackError.hidden = true;
      dialog.showModal();
      video.onloadedmetadata = () => {
        if (session !== opening || closing) return;
        const { position } = opening.item;
        if (position > 0 && position < video.duration - 3) video.currentTime = position;
        video.play().catch(error => {
          if (session !== opening || closing || error.name === 'AbortError') return;
          if (error.name === 'NotAllowedError') toast('请点击播放按钮开始播放。', 'error');
          else playbackError.hidden = false;
        });
      };
      video.src = `media://video/${item.id}`;
    } catch (error) {
      if (session === opening) await close();
      throw error;
    }
  }

  function syncFullscreen() {
    const full = !!document.fullscreenElement || nativeFullscreen;
    document.body.classList.toggle('native-fullscreen', nativeFullscreen);
    $('#exit-fullscreen').hidden = !full;
    $('#fullscreen').setAttribute('aria-pressed', String(full));
  }

  async function exitFullscreen() {
    if (document.fullscreenElement) await document.exitFullscreen();
    if (nativeFullscreen) await api.fullscreen(false);
    nativeFullscreen = false;
    syncFullscreen();
  }

  async function toggleFullscreen() {
    if (!session || closing) return;
    if (document.fullscreenElement || nativeFullscreen) return exitFullscreen();
    const entering = session;
    try {
      await stage.requestFullscreen();
    } catch {
      if (session !== entering || closing) return;
      await api.fullscreen(true);
      if (session !== entering || closing) return api.fullscreen(false);
      nativeFullscreen = true;
      syncFullscreen();
    }
  }

  async function exitPip() {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
  }

  async function release() {
    const outcomes = await Promise.allSettled([exitFullscreen(), exitPip()]);
    session = null;
    try {
      video.removeAttribute('src');
      video.load();
      if (dialog.open) dialog.close();
    } finally {
      try {
        await api.playing(false);
      } finally {
        closing = false;
        onPlaybackChange(false);
        onClose();
      }
    }
    const failure = outcomes.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }

  async function close() {
    if (!session || closing) return;
    closing = true;
    video.onloadedmetadata = null;
    video.pause();
    // Snapshot playback time before detaching the source. A failed disk write
    // must never hold the player dialog or the background work queue open.
    const [saved, released] = await Promise.allSettled([savePosition(true), release()]);
    if (saved.status === 'rejected') {
      const detail = String(saved.reason?.message || saved.reason).replace(/^Error invoking remote method '[^']+': Error: /, '');
      toast(`播放进度未保存。${detail}`, 'error');
    }
    if (released.status === 'rejected') throw released.reason;
  }

  video.addEventListener('playing', () => {
    if (!session || closing || session.started) return;
    session.started = true;
    session.lastSave = Date.now();
    const { id } = session.item;
    safe(() => api.update(id, { played: true }));
  });
  video.addEventListener('error', () => {
    if (session && !closing && video.getAttribute('src')) playbackError.hidden = false;
  });
  video.addEventListener('timeupdate', () => {
    if (!session?.started || closing || Date.now() - session.lastSave < 15000) return;
    session.lastSave = Date.now();
    safe(() => savePosition());
  });
  video.addEventListener('ended', () => { if (!closing) safe(() => savePosition(true)); });
  video.addEventListener('pause', () => {
    if (!closing && !video.ended) safe(() => savePosition(true));
  });
  video.addEventListener('volumechange', () => {
    if (!preferencesReady()) return;
    clearTimeout(volumeTimer);
    volumeTimer = setTimeout(() => safe(saveVolume), 350);
  });
  video.addEventListener('enterpictureinpicture', () => pip.setAttribute('aria-pressed', 'true'));
  video.addEventListener('leavepictureinpicture', () => pip.setAttribute('aria-pressed', 'false'));

  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    safe(document.fullscreenElement || nativeFullscreen ? exitFullscreen : close);
  });
  stage.oncontextmenu = event => { if (session) videoMenu(event, session.item); };
  $('#close-player').onclick = () => safe(close);
  $('#fullscreen').onclick = () => safe(toggleFullscreen);
  $('#exit-fullscreen').onclick = () => safe(exitFullscreen);
  pip.onclick = () => safe(() => document.pictureInPictureElement ? exitPip() : video.requestPictureInPicture());
  favorite.onclick = () => safe(async () => {
    if (!session || favorite.disabled) return;
    const { item } = session;
    favorite.disabled = true;
    favorite.setAttribute('aria-busy', 'true');
    try {
      await api.update(item.id, { favorite: !item.favorite });
    } finally {
      favorite.disabled = false;
      favorite.removeAttribute('aria-busy');
    }
  });
  $('#reveal').onclick = () => safe(() => api.reveal(session.item.id));
  $('#external-open').onclick = $('#fallback-open').onclick = () => safe(() => api.openExternal(session.item.id));
  bindTagForm({
    api, safe, toast, form: $('#tags-form'), input: tags,
    save: $('#tags-form button[type=submit]') || $('#tags-form button'),
    getItem: () => session?.item
  });

  document.addEventListener('fullscreenchange', syncFullscreen);
  document.addEventListener('keydown', event => {
    if (!session || event.defaultPrevented || event.isComposing || event.repeat) return;
    if (event.key === 'Escape' && nativeFullscreen) {
      event.preventDefault();
      safe(exitFullscreen);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.isContentEditable ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
    if (event.key.toLowerCase() === 'f') {
      event.preventDefault();
      safe(toggleFullscreen);
    }
  });
  api.on('fullscreen-changed', enabled => {
    if (!enabled) {
      nativeFullscreen = false;
      syncFullscreen();
    }
  });
  api.on('player-action', ({ action, id }) => {
    if (session?.item.id !== id) return;
    if (action === 'watch-status') session.watchedOverride = true;
    if (action === 'pause') video.pause();
  });

  return {
    open, close, savePosition, sync, toggleFullscreen, exitFullscreen,
    get current() { return session?.item ?? null; },
    get nativeFullscreen() { return nativeFullscreen; }
  };
}
