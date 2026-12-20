import Fuse from '/fuse.mjs';
import './search.js';

const pageSize = 60;
const byName = new Intl.Collator('zh-CN', { numeric: true });
const sorters = {
  name: (a, b) => byName.compare(a.name, b.name),
  modified: (a, b) => b.modified - a.modified,
  size: (a, b) => b.size - a.size,
  duration: (a, b) => (b.duration || 0) - (a.duration || 0)
};
const titles = { all: '全部视频', favorite: '我的收藏', recent: '最近播放' };

export function createCollection() {
  let videos = [], roots = [], byId = new Map(), search;
  const filters = { view: 'all', rootId: '', kind: 'all', tag: '', page: 1 };
  const get = id => byId.get(id);
  const root = id => roots.find(item => item.id === id);
  const scope = () => root(filters.rootId)?.name || titles[filters.view];

  // Snapshots are authoritative, including when a history restore removes fields.
  // Cards resolve the latest item by id so no stale object needs to survive.
  function replace(fresh) {
    videos = fresh.videos;
    roots = fresh.roots;
    byId = new Map(videos.map(item => [item.id, item]));
    if (filters.rootId && !root(filters.rootId)) set({ rootId: '' });
    search = null;
  }

  function merge(batch) {
    for (const item of batch) {
      const known = get(item.id);
      if (known) Object.assign(known, item);
      else {
        byId.set(item.id, item);
        videos.push(item);
      }
    }
    search = null;
  }

  function update(id, changes) {
    const item = get(id);
    if (!item) return;
    Object.assign(item, changes);
    if ('tags' in changes) search = null;
    return item;
  }

  function set(changes) {
    Object.assign(filters, { page: 1 }, changes);
  }

  function include(item) {
    const { rootId, view, kind, tag } = filters;
    if (rootId && item.rootId !== rootId) return false;
    if (view === 'favorite' && !item.favorite) return false;
    if (view === 'recent' && !item.lastPlayed) return false;
    if (tag && !item.tags.includes(tag)) return false;
    if (kind === 'other') return !['mp4', 'mkv'].includes(item.extension);
    return kind === 'all' || item.extension === kind;
  }

  function results(query, sort) {
    search ||= window.createSearcher(videos, Fuse);
    const items = search(query, include);
    if (sorters[sort]) items.sort(sorters[sort]);
    else if (filters.view === 'recent') items.sort((a, b) => b.lastPlayed - a.lastPlayed);
    else if (!query) items.sort((a, b) => b.added - a.added);

    const total = items.length;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    filters.page = Math.max(1, Math.min(filters.page, pages));
    const start = (filters.page - 1) * pageSize;
    return { total, pages, start, visible: items.slice(start, start + pageSize) };
  }

  return {
    filters, get, root, scope, set, replace, merge, update, results,
    get videos() { return videos; },
    get roots() { return roots; }
  };
}
