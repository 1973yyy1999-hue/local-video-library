const fs = require('node:fs/promises');
const path = require('node:path');
const CACHE_FILE = /^[a-f0-9]{32}-(thumb|preview)(\.tmp)?\.(jpg|mp4)$/;
const MB = 1024 * 1024;
async function moveFile(file, target) {
  try { await fs.rename(file, target); }
  catch (error) {
    if (error.code !== 'EXDEV') throw error;
    await fs.copyFile(file, target);
    await fs.unlink(file);
  }
}
class Cache {
  constructor(directory, limitMB = 512) {
    this.directory = directory;
    this.limit = limitMB * MB;
    this.entries = new Map();
    this.total = 0;
    this.unavailable = false;
  }
  markUnavailable(error) {
    // A missing removable disk must not prevent opening or closing the library.
    this.unavailable = true;
    this.entries.clear();
    this.total = 0;
    console.warn('媒体缓存暂不可用', error.message);
  }
  async checkDirectory() {
    if (this.unavailable) return;
    try { await fs.access(this.directory, fs.constants.W_OK); }
    catch (error) { this.markUnavailable(error); }
  }
  async open(fingerprints, legacy) {
    try { await this.load(fingerprints); }
    catch (error) { this.markUnavailable(error); return; }
    if (!legacy || path.resolve(legacy) === path.resolve(this.directory)) return;

    // Failure to migrate a legacy cache need not disable a working new one.
    try {
      const old = new Cache(legacy, this.limit / MB);
      await old.load(fingerprints);
      for (const [file, entry] of [...old.entries].sort((a, b) => b[1].touched - a[1].touched)) {
        const target = path.join(this.directory, path.basename(file));
        if (this.entries.has(target) || this.total + entry.size > this.limit) {
          await fs.unlink(file);
          continue;
        }
        await moveFile(file, target);
        this.entries.set(target, entry);
        this.total += entry.size;
      }
    } catch (error) {
      await this.checkDirectory();
      console.warn('旧版缓存未完成迁移', error.message);
    }
  }
  requireAvailable() {
    if (this.unavailable) throw new Error('缓存位置不可用，请在设置中重新选择文件夹');
  }
  async load(fingerprints) {
    await fs.mkdir(this.directory, { recursive: true });
    await fs.access(this.directory, fs.constants.W_OK);
    this.entries.clear(); this.total = 0;
    for (const name of await fs.readdir(this.directory)) {
      if (!CACHE_FILE.test(name)) continue;
      const file = path.join(this.directory, name);
      const stat = await fs.stat(file);
      if (name.includes('.tmp.') || stat.size === 0) { await fs.unlink(file); continue; }
      this.entries.set(file, { size: stat.size, touched: stat.mtimeMs, savedTouch: stat.mtimeMs }); this.total += stat.size;
    }
    this.unavailable = false;
    await this.trim(0, fingerprints);
  }
  async hit(file) {
    const entry = this.entries.get(file);
    if (!entry) return false;
    try { const stat = await fs.stat(file); if (!stat.size) throw new Error('empty'); }
    catch {
      if (this.entries.get(file) === entry) { this.total -= entry.size; this.entries.delete(file); }
      await this.checkDirectory();
      this.requireAvailable();
      return false;
    }
    entry.touched = Date.now();
    if (entry.touched - (entry.savedTouch || 0) >= 60000) {
      const touched = entry.touched; entry.savedTouch = touched;
      try { await fs.utimes(file, new Date(touched), new Date(touched)); } catch { entry.savedTouch = 0; }
    }
    return true;
  }
  async trim(reserve = 0, fingerprints) {
    if (fingerprints) {
      for (const file of this.entries.keys()) {
        if (!fingerprints.has(path.basename(file).slice(0, 32))) await this.remove(file, true);
      }
    }
    if (this.total + reserve <= this.limit) return;
    const ordered = [...this.entries].sort((a, b) =>
      Number(a[0].endsWith('-thumb.jpg')) - Number(b[0].endsWith('-thumb.jpg')) || a[1].touched - b[1].touched);
    for (const [file] of ordered) {
      await this.remove(file, true);
      if (this.total + reserve <= this.limit) return;
    }
    throw new Error('缓存空间不足，请在设置里清理缓存');
  }
  async add(file, reserve = 0) {
    const stat = await fs.stat(file);
    if (!stat.size) throw new Error('生成的缓存为空');
    this.total -= this.entries.get(file)?.size || 0;
    this.entries.set(file, { size: stat.size, touched: Date.now() }); this.total += stat.size;
    await this.trim(reserve);
  }
  async flushTouches() {
    for (const [file, entry] of this.entries) if (entry.touched > (entry.savedTouch || 0)) {
      try { await fs.utimes(file, new Date(entry.touched), new Date(entry.touched)); entry.savedTouch = entry.touched; }
      catch (error) {
        await this.checkDirectory();
        if (this.unavailable) return;
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
  stats() { return { bytes: this.total, limitMB: this.limit / MB, directory: this.directory, files: this.entries.size, unavailable: this.unavailable }; }
  async remove(file, skipBusy = false) {
    this.requireAvailable();
    const entry = this.entries.get(file);
    if (!entry) return;
    try { await fs.unlink(file); }
    catch (error) {
      if (error.code !== 'ENOENT') {
        if (skipBusy) return;
        throw new Error('缓存正在使用，请关闭播放器后重试');
      }
    }
    if (this.entries.get(file) !== entry) return;
    this.entries.delete(file);
    this.total -= entry.size;
  }
  async clear() {
    this.requireAvailable();
    for (const file of this.entries.keys()) await this.remove(file);
  }
  async move(directory, persist = async () => {}) {
    await this.checkDirectory();
    if (!this.unavailable && path.resolve(directory) === path.resolve(this.directory)) return;
    await this.flushTouches();
    const destination = new Cache(directory, this.limit / MB);
    await destination.load();
    const moved = [];
    try {
      for (const [file, entry] of this.entries) {
        const target = path.join(directory, path.basename(file));
        await moveFile(file, target);
        moved.push([file, target]);
        destination.total += entry.size - (destination.entries.get(target)?.size || 0);
        destination.entries.set(target, entry);
      }
      await destination.trim();
      await persist();
    } catch (error) {
      for (const [file, target] of moved) {
        // The destination may already have evicted a regenerable asset.
        try { await moveFile(target, file); }
        catch { this.total -= this.entries.get(file).size; this.entries.delete(file); }
      }
      throw error;
    }
    this.directory = directory;
    this.entries = destination.entries;
    this.total = destination.total;
    this.unavailable = false;
  }
}
module.exports = { Cache, CACHE_FILE, MB };
