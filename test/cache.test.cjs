const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Cache, MB } = require('../electron/cache.cjs');
const name = n => `${String(n).padStart(32, '0')}-thumb.jpg`;
async function fixture(t, limit = 1) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lvl-cache-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const cache = new Cache(path.join(temp, 'cache'), limit); await cache.load(); return { temp, cache };
}
test('cache eviction respects its quota and reserves room before generation', async t => {
  const { cache } = await fixture(t);
  for (let n = 0; n < 3; n++) {
    const file = path.join(cache.directory, name(n)); await fs.writeFile(file, Buffer.alloc(400000)); await cache.add(file);
  }
  assert.ok(cache.total <= MB); assert.equal(cache.entries.size, 2);
  await cache.trim(700000); assert.ok(cache.total + 700000 <= MB);
});
test('cache startup removes empty and partial outputs without touching other files', async t => {
  const { cache } = await fixture(t);
  await fs.writeFile(path.join(cache.directory, name(1)), '');
  await fs.writeFile(path.join(cache.directory, name(2).replace('.jpg', '.tmp.jpg')), 'partial');
  await fs.writeFile(path.join(cache.directory, 'my-video.mp4'), 'untouched');
  await cache.load(); assert.equal(cache.total, 0);
  assert.deepEqual(await fs.readdir(cache.directory), ['my-video.mp4']);
});
test('moving a cache leaves no duplicate payloads in the old location', async t => {
  const { cache, temp } = await fixture(t); const old = cache.directory;
  const file = path.join(old, name(1)); await fs.writeFile(file, 'cache'); await cache.add(file);
  await cache.move(path.join(temp, 'new', 'ShiyingCache'));
  assert.equal(cache.total, 5); assert.equal((await fs.readdir(old)).length, 0);
  await cache.trim(0, new Set()); assert.equal(cache.total, 0);
});

test('recently used cache files remain recent after restarting', async t => {
  const { cache } = await fixture(t); const first = path.join(cache.directory, name(1)), second = path.join(cache.directory, name(2));
  await fs.writeFile(first, Buffer.alloc(400000)); await fs.writeFile(second, Buffer.alloc(400000));
  await fs.utimes(first, new Date(1000), new Date(1000)); await fs.utimes(second, new Date(2000), new Date(2000));
  await cache.load(); await cache.hit(first);
  const reopened = new Cache(cache.directory, 1); await reopened.load(); await reopened.trim(500000);
  assert.equal(reopened.entries.has(first), true); assert.equal(reopened.entries.has(second), false);
});
test('previews are evicted before older thumbnails under the same budget', async t => {
  const { cache } = await fixture(t); const cover = path.join(cache.directory, name(1)), preview = path.join(cache.directory, name(2).replace('-thumb.jpg', '-preview.mp4'));
  await fs.writeFile(cover, Buffer.alloc(400000)); await fs.writeFile(preview, Buffer.alloc(400000));
  await fs.utimes(cover, new Date(1000), new Date(1000)); await cache.load(); await cache.trim(500000);
  assert.equal(cache.entries.has(cover), true); assert.equal(cache.entries.has(preview), false);
});

test('unavailable cache does not block startup, retains its path and can be moved', async t => {
  const { temp } = await fixture(t);
  const disk = path.join(temp, 'offline');
  await fs.writeFile(disk, 'not a directory');
  const unavailable = path.join(disk, 'YingkuCache');
  const cache = new Cache(unavailable, 128);
  await cache.open(new Set());
  assert.equal(cache.stats().unavailable, true);
  assert.equal(cache.stats().directory, unavailable);
  await assert.rejects(cache.clear(), /缓存位置不可用/);
  const replacement = path.join(temp, 'replacement');
  await cache.move(replacement);
  assert.equal(cache.stats().directory, replacement);
  assert.equal(cache.stats().unavailable, false);
  assert.equal(cache.stats().limitMB, 128);
});

test('failed settings persistence rolls back cache location and files', async t => {
  const { cache, temp } = await fixture(t);
  const oldDirectory = cache.directory, file = path.join(oldDirectory, name(1));
  await fs.writeFile(file, 'original');
  await cache.add(file);
  const before = cache.stats();
  await assert.rejects(cache.move(path.join(temp, 'new'), async () => {
    throw new Error('settings write failed');
  }), /settings write failed/);
  assert.deepEqual(cache.stats(), before);
  assert.equal(await fs.readFile(file, 'utf8'), 'original');
});

test('startup migration accounts for every legacy asset once and respects the combined quota', async t => {
  const { temp, cache } = await fixture(t);
  const legacy = path.join(temp, 'legacy');
  await fs.mkdir(legacy);
  await fs.writeFile(path.join(cache.directory, name(1)), Buffer.alloc(400000));
  for (const n of [2, 3]) await fs.writeFile(path.join(legacy, name(n)), Buffer.alloc(400000));
  await cache.open(new Set([1, 2, 3].map(n => name(n).slice(0, 32))), legacy);
  assert.equal(cache.stats().unavailable, false);
  assert.equal(cache.stats().bytes, 800000);
  assert.equal(cache.stats().files, 2);
  assert.deepEqual(await fs.readdir(legacy), []);
});
