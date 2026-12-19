const fs = require('node:fs/promises');
const crypto = require('node:crypto');

const SAMPLE_BYTES = 64 * 1024;

// Persist while the source still exists. A missing old path cannot be hashed later.
async function contentKey(file, expected) {
  const handle = await fs.open(file, 'r');
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size !== expected.size || before.mtimeMs !== expected.mtimeMs) throw new Error('文件正在变化');
    const hash = crypto.createHash('sha256').update(`head-tail-v1:${before.size}:`);
    const offsets = before.size <= SAMPLE_BYTES ? [0] : [0, Math.max(SAMPLE_BYTES, before.size - SAMPLE_BYTES)];
    for (const offset of offsets) {
      const buffer = Buffer.alloc(Math.min(SAMPLE_BYTES, before.size - offset));
      let read = 0;
      while (read < buffer.length) {
        const result = await handle.read(buffer, read, buffer.length - read, offset + read);
        if (!result.bytesRead) throw new Error('文件读取不完整');
        read += result.bytesRead;
      }
      hash.update(buffer);
    }
    const after = await handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('文件正在变化');
    return `ht1:${hash.digest('hex')}`;
  } finally { await handle.close(); }
}

function hasUserData(video) {
  return !!(video.favorite || video.tags?.length || video.position || video.watched || video.lastPlayed);
}

function uniqueMoves(oldRecords, found) {
  const group = records => {
    const groups = new Map();
    for (const video of records) if (video.contentKey) {
      const key = `${video.size}:${video.contentKey}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(video);
    }
    return groups;
  };
  const old = group(oldRecords.values()), next = group(found.values()), pairs = [];
  for (const [key, before] of old) {
    const after = next.get(key);
    if (after?.length !== 1) continue;
    const entry = after[0], existing = oldRecords.get(entry.id);
    // Only a specifically linked, unedited provisional record can be folded
    // into its original. Two independently indexed copies stay ambiguous.
    if (before.length === 2 && existing?.pendingMoveFrom && !hasUserData(existing) && !hasUserData(entry)) {
      const source = before.find(video => video.id === existing.pendingMoveFrom && video.id !== entry.id);
      if (source && !found.has(source.id)) pairs.push([source, entry]);
      continue;
    }
    if (before.length !== 1 || found.has(before[0].id) || existing && (existing.contentKey || hasUserData(existing))) continue;
    pairs.push([before[0], entry]);
  }
  return pairs;
}

module.exports = { contentKey, uniqueMoves, hasUserData, SAMPLE_BYTES };
