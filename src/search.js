(function (root) {
  // Reuse both indexes while switching views. A match outside the current
  // scope must not suppress the fuzzy fallback inside that scope.
  function createSearcher(videos, FuseClass) {
    let index;
    const prepared = videos.map(item => ({
      item,
      text: [item.name, item.folder, ...(item.tags || [])].join('\n').toLocaleLowerCase()
    }));

    return (query, include = () => true) => {
      const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
      if (!tokens.length) return videos.filter(include);

      const exact = prepared
        .filter(({ item, text }) => include(item) && tokens.every(token => text.includes(token)))
        .map(({ item }) => item);
      if (exact.length) return exact;

      index ||= new FuseClass(videos, {
        keys: [{ name: 'name', weight: 3 }, { name: 'folder', weight: 1 }, { name: 'tags', weight: 2 }],
        threshold: 0.35,
        ignoreLocation: true,
        includeScore: true,
        minMatchCharLength: 1
      });

      let scores;
      for (const token of tokens) {
        const hits = new Map();
        for (const { item, score } of index.search(token)) {
          if (include(item)) hits.set(item.id, { item, score: score || 0 });
        }
        if (!scores) scores = hits;
        else {
          for (const [id, hit] of scores) {
            if (hits.has(id)) hit.score += hits.get(id).score;
            else scores.delete(id);
          }
        }
        if (!scores.size) return [];
      }
      return [...scores.values()].sort((a, b) => a.score - b.score).map(hit => hit.item);
    };
  }

  const searchVideos = (videos, query, FuseClass) => createSearcher(videos, FuseClass)(query);
  if (typeof module !== 'undefined') module.exports = { searchVideos, createSearcher };
  else Object.assign(root, { searchVideos, createSearcher });
})(globalThis);
