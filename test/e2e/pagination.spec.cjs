const { test, expect, _electron: electron } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Library } = require('../../electron/library.cjs');
const { Media } = require('../../electron/media.cjs');

async function prepareLibrary(temp, data) {
  const folder = path.join(temp, '视频');
  await fs.mkdir(folder);
  const source = path.join(folder, '片段 001.mp4');
  execFileSync(require('ffmpeg-static'), [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=navy:size=160x90:rate=12',
    '-t', '15', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', source
  ]);
  for (let i = 2; i <= 121; i++) {
    await fs.copyFile(source, path.join(folder, `片段 ${String(i).padStart(3, '0')}.mp4`));
  }

  const library = new Library(data);
  await library.load();
  await library.addRoot(folder);
  await library.scan();
  const { videos } = library.snapshot();
  expect(videos).toHaveLength(121);

  // All copies are identical. Prewarm one real cover and reuse it so page
  // changes exercise the renderer without queuing dozens of FFmpeg jobs.
  const media = new Media(library, { directory: path.join(data, 'cache') });
  await media.cache.load();
  const cover = await media.asset(videos[0].id, 'thumb');
  for (const video of videos.slice(1)) {
    await fs.copyFile(cover, media.cachedPath(video, 'thumb'));
  }
  await library.flush();
}

test('grid and player share page numbers, filters and saved progress', async ({}, testInfo) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lvl-pages-'));
  const data = path.join(temp, 'data');
  let application;
  try {
    await prepareLibrary(temp, data);
    const env = { ...process.env, LVL_E2E: '1', LVL_DATA: data };
    delete env.ELECTRON_RUN_AS_NODE;
    application = await electron.launch({ args: [path.join(__dirname, '../..')], env });
    const page = await application.firstWindow();
    const titles = page.locator('#grid .card-title');
    const pager = page.locator('#pagination');
    await expect(titles).toHaveCount(60);
    await page.locator('#sort').selectOption('name');
    await page.locator('[data-kind="mp4"]').click();
    await page.locator('#search').fill('片段');
    await expect(page.locator('#heading')).toHaveText('搜索结果');
    await expect(titles.first()).toHaveText('片段 001');
    await expect(pager.locator('[aria-current="page"]')).toHaveText('1');

    await pager.locator('[data-page="3"]').click();
    await expect(titles).toHaveCount(1);
    await expect(titles).toHaveText('片段 121');
    await expect(pager.locator('#next-page')).toBeDisabled();
    await expect.poll(() => pager.evaluate(nav =>
      Math.abs(innerHeight - nav.getBoundingClientRect().bottom))).toBeLessThan(2);
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-last-page.png') });
    const jump = pager.getByRole('spinbutton', { name: '跳转页码' });
    await jump.fill('1');
    await jump.press('Enter');
    await expect(titles).toHaveCount(60);
    await expect(pager.locator('#prev-page')).toBeDisabled();
    await expect(titles.first()).toHaveText('片段 001');

    await titles.first().click();
    const player = page.locator('#player');
    await expect(page.locator('#player-title')).toHaveText('片段 001');
    await expect.poll(() => player.evaluate(video => video.currentTime)).toBeGreaterThan(0);
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-player-pages.png') });
    // Keep playing so the page jump itself, not a separate pause, saves progress.
    await player.evaluate(video => { video.currentTime = 4; });
    await expect.poll(() => player.evaluate(video => !video.seeking && video.currentTime >= 4)).toBe(true);
    await page.locator('#player-pages [data-page="3"]').click();
    await expect(page.locator('#player-dialog')).toBeHidden();
    await expect(pager.locator('[aria-current="page"]')).toHaveText('3');
    await expect(titles).toHaveCount(1);
    await expect(titles).toHaveText('片段 121');
    await expect(page.locator('#search')).toHaveValue('片段');
    await expect(page.locator('#sort')).toHaveValue('name');
    await expect(page.locator('[data-kind="mp4"]')).toHaveAttribute('aria-pressed', 'true');
    const played = await page.evaluate(async () =>
      (await window.libraryAPI.snapshot()).videos.filter(video => video.lastPlayed));
    expect(played.map(video => video.name)).toEqual(['片段 001']);
    expect(played[0].position).toBeGreaterThanOrEqual(4);

    await application.close();
    application = null;
    const reopened = new Library(data);
    await reopened.load();
    expect(reopened.get(played[0].id).position).toBeGreaterThanOrEqual(4);
  } finally {
    try { await application?.close(); }
    finally { await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 }); }
  }
});
