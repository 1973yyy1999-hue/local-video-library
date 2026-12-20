const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

async function expandSidebar(page) {
  const toggle = page.locator('#sidebar-toggle');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

async function sourceAction(page, selector) {
  await expandSidebar(page);
  await page.locator('.root-more').click();
  await page.locator(selector).click();
}

async function settingsPanel(page, name) {
  await page.locator(`#settings-dialog [data-panel="${name}"]`).click();
  await expect(page.locator(`#settings-dialog #${name}`)).toBeVisible();
}

test('import, thumbnail, typo search, hover playback, tags, resume and persistence', async ({}, testInfo) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lvl-e2e-'));
  const fixture = path.join(temp, '视频 素材'); await fs.mkdir(fixture);
  let source = path.join(fixture, 'Javascript 海边日落.mp4');
  execFileSync(require('ffmpeg-static'), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=12', '-t', '12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', source]);
  const env = { ...process.env, LVL_E2E: '1', LVL_DATA: path.join(temp, 'data'), LVL_FIXTURE: fixture };
  delete env.ELECTRON_RUN_AS_NODE;
  let application;
  try {
    application = await electron.launch({ args: [path.join(__dirname, '../..')], env });
    let page = await application.firstWindow();
    const errors = []; page.on('pageerror', error => { errors.push(error.message); console.error('Renderer error:', error.message); });
    await expect(page.locator('#window-bar')).toBeVisible();
    await expect(page).toHaveTitle('影库');
    await expect(page.locator('#appearance #hover-enabled')).toHaveCount(1);
    await page.locator('#window-maximize').click();
    await expect.poll(() => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())).toBe(true);
    await page.locator('#window-maximize').click();
    await expect.poll(() => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())).toBe(false);
    await expect(page.locator('#empty-add .icon')).toHaveCSS('width', '19px');
    await page.locator('#empty-add').click();
    await expect(page.locator('.card')).toHaveCount(1);
    await expandSidebar(page);
    await page.locator('#sidebar-toggle').click();
    await expect(page.locator('#sidebar-toggle')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#add-folder')).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-sidebar-collapsed.png') });
    await expandSidebar(page);
    await expect(page.locator('.thumbnail img')).toBeVisible({ timeout: 60000 });
    await expect.poll(() => page.locator('.thumbnail img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-library.png') });
    await page.locator('#search').fill('Javscript');
    await expect(page.locator('#heading')).toHaveText('搜索结果');
    await expect(page.locator('.card')).toHaveCount(1);
    await page.locator('.thumbnail').hover();
    await expect(page.locator('.thumbnail video')).toBeVisible({ timeout: 60000 });
    await expect.poll(() => page.locator('.thumbnail video').evaluate(video => video.currentTime)).toBeGreaterThan(0);
    await expect.poll(() => page.locator('.card').evaluate(node => getComputedStyle(node).transform)).not.toBe('none');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-hover.png') });
    await page.locator('#heading').hover();
    await expect(page.locator('.thumbnail video')).toHaveCount(0);
    const cover = await page.locator('.thumbnail img').elementHandle();
    await page.locator('.favorite-button').click();
    await expect(page.locator('#favorite-count')).toHaveText('1');
    expect(await cover.evaluate(node => node.isConnected)).toBe(true);
    for (const theme of ['dark', 'system', 'light']) {
      await page.locator('#quick-theme').selectOption(theme);
      if (theme !== 'system') await expect(page.locator('html')).toHaveAttribute('data-appearance', theme);
      await expect.poll(() => page.evaluate(async () => (await window.libraryAPI.settings()).theme)).toBe(theme);
      await expect(page.locator('#search')).toHaveValue('Javscript');
      expect(await cover.evaluate(node => node.isConnected)).toBe(true);
    }
    await page.locator('#open-settings').click();
    await expect(page.locator('#theme')).toHaveValue('light');
    await expect(page.locator('#save-settings')).toBeDisabled();
    await page.locator('#close-settings').click();
    await expect(page.locator('#settings-dialog')).toBeHidden();
    expect(await cover.evaluate(node => node.isConnected)).toBe(true);

    await page.locator('.card-title').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '编辑标签', exact: true }).click();
    await expect(page.locator('#tag-dialog')).toBeVisible();
    await expect(page.locator('#player-dialog')).toBeHidden();
    await page.locator('#tag-value').fill('待整理');
    await page.locator('#save-tags').click();
    await expect(page.locator('#tag-dialog')).toBeHidden();
    await expect(page.locator('.tag-list')).toContainText('待整理');
    expect(await page.evaluate(async () => (await window.libraryAPI.snapshot()).videos[0].lastPlayed)).toBeFalsy();

    await page.locator('.card-title').click();
    await expect(page.locator('#player-dialog')).toBeVisible();
    await expect.poll(() => page.locator('#player').evaluate(video => video.currentTime)).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(async () => (await window.libraryAPI.snapshot()).videos[0].lastPlayed)).toBeGreaterThan(0);
    await page.locator('#fullscreen').click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-fullscreen.png') });
    await page.evaluate(() => document.exitFullscreen());
    await page.locator('#pip').click();
    await expect.poll(() => page.evaluate(() => !!document.pictureInPictureElement)).toBe(true);
    await page.evaluate(() => document.exitPictureInPicture());
    await page.locator('#player').evaluate(video => video.pause());
    await page.locator('#player-stage').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '用系统默认播放器播放', exact: true })).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-player-menu.png') });
    await page.getByRole('menuitem', { name: '标记为已看完', exact: true }).click();
    await expect(page.locator('.watched')).toBeVisible();
    await application.evaluate(({ shell }) => { shell.openPath = async file => { globalThis.__openedFile = file; return ''; }; });
    await page.locator('#external-open').click();
    await expect.poll(() => application.evaluate(() => globalThis.__openedFile)).toBe(await fs.realpath(source));
    await page.locator('#player').evaluate(video => { video.currentTime = 4; video.pause(); });
    await page.locator('#tags-input').fill('旅行, 风景');
    await page.locator('#tags-form button[type=submit]').click();
    await expect(page.locator('#tags-form button[type=submit]')).toBeEnabled();
    await page.locator('#close-player').click();
    await expect(page.locator('.tag-list')).toContainText('旅行');
    await expect(page.locator('.watched')).toBeVisible();
    await page.locator('#search').fill('旅行');
    await expect(page.locator('.card')).toHaveCount(1);
    const beforeMove = await page.evaluate(() => window.libraryAPI.snapshot().then(data => data.videos[0]));
    const destination = path.join(fixture, '整理后'); await fs.mkdir(destination);
    const renamed = path.join(destination, 'Javascript 新名字.mp4'); await fs.rename(source, renamed); source = renamed;
    await fs.writeFile(path.join(fixture, 'index.ts'), 'export const notVideo = true;');
    await page.locator('#rescan').click();
    await expect.poll(() => page.evaluate(() => window.libraryAPI.snapshot().then(data => data.videos.find(item => item.id === data.videos[0].id)?.name))).toBe('Javascript 新名字');
    await expect(page.locator('.card-title')).toHaveText('Javascript 新名字');
    const afterMove = await page.evaluate(() => window.libraryAPI.snapshot().then(data => data.videos[0]));
    expect(afterMove.id).toBe(beforeMove.id); expect(afterMove.favorite).toBe(true); expect(afterMove.position).toBeGreaterThanOrEqual(3);
    expect(afterMove.tags).toEqual(beforeMove.tags);
    await expandSidebar(page);
    await page.locator('#sidebar-toggle').click();
    await expect(page.locator('#sidebar-toggle')).toHaveAttribute('aria-expanded', 'false');
    // Narrow windows collapse automatically and keep the wide-window preference intact.
    if (!await page.evaluate(() => matchMedia('(max-width: 1050px)').matches)) {
      await expect.poll(() => page.evaluate(async () => (await window.libraryAPI.settings()).sidebarCollapsed)).toBe(true);
    }
    await application.close(); application = null;
    application = await electron.launch({ args: [path.join(__dirname, '../..')], env });
    page = await application.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    await expect(page.locator('#sidebar-toggle')).toHaveAttribute('aria-expanded', 'false');
    await expandSidebar(page);
    await expect(page.locator('#favorite-count')).toHaveText('1');
    await expect(page.locator('.tag-list')).toContainText('风景');
    await expect(page.locator('.watched')).toBeVisible();
    await page.locator('.card-title').click();
    await expect.poll(() => page.locator('#player').evaluate(video => video.currentTime)).toBeGreaterThanOrEqual(3);
    await page.locator('#close-player').click();
    await page.locator('#open-settings').click();
    await expect(page.locator('#appearance')).toBeVisible();
    await page.locator('#hover-enabled').uncheck();
    await page.locator('#theme').selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'dark');
    await expect(page.locator('#quick-theme')).toHaveValue('dark');
    await settingsPanel(page, 'playback');
    await page.locator('#concurrency').selectOption('2');
    await page.locator('#save-settings').click();
    await expect.poll(() => page.evaluate(async () => (await window.libraryAPI.settings()).concurrency)).toBe(2);
    await expect(page.locator('#save-settings')).toBeHidden();
    await settingsPanel(page, 'cache');
    await expect(page.locator('#cache-limit')).toHaveValue('512');
    await page.locator('#cache-limit').selectOption('128');
    const cachePath = await page.locator('#cache-path').textContent();
    await application.evaluate(({ dialog }) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = original;
        globalThis.__cachePickerCancelled = true;
        return { canceled: true, filePaths: [] };
      };
    });
    await page.locator('#move-cache').click();
    await expect.poll(() => application.evaluate(() => globalThis.__cachePickerCancelled)).toBe(true);
    await expect(page.locator('#move-cache')).not.toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('#cache-path')).toHaveText(cachePath);
    await expect(page.locator('#cache-limit')).toHaveValue('128');
    await expect(page.locator('#settings-status')).not.toContainText('缓存位置已更新');
    await expect(page.locator('#toast')).not.toContainText('缓存位置已更新');
    await page.locator('#save-settings').click();
    await expect(page.locator('#cache-usage')).toContainText('128 MB');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-settings.png') });
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'dark');
    await page.locator('#close-settings').click();
    await page.locator('.card').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '标记为未看', exact: true })).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-dark-menu.png') });
    await page.keyboard.press('Escape');
    await expect(page.locator('#context-menu')).not.toBeVisible();
    await page.locator('.card-title').click();
    await page.reload();
    await expect(page.locator('.card')).toHaveCount(1);
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'dark');
    await page.locator('#rescan').click();
    await expect(page.locator('#rescan')).toBeEnabled({ timeout: 15000 });
    await expect(page.locator('#scan-message')).toContainText('扫描完成');
    await page.locator('#open-settings').click();
    await expect(page.locator('#hover-enabled')).not.toBeChecked();
    await settingsPanel(page, 'playback');
    await expect(page.locator('#concurrency')).toHaveValue('2');
    await settingsPanel(page, 'cache');
    await expect(page.locator('#cache-limit')).toHaveValue('128');
    await page.locator('#close-settings').click();
    await sourceAction(page, '[data-action="root-remove"]');
    await page.locator('#confirm-remove').click();
    await expect(page.locator('.card')).toHaveCount(0);
    expect((await fs.stat(source)).size).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  } finally { if (application) await application.close(); await fs.rm(temp, { recursive: true, force: true }); }
});


test('failed covers are visible, batch retry recovers a repaired file, relocation previews before committing', async ({}, testInfo) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lvl-errors-'));
  const fixture = path.join(temp, '素材'); await fs.mkdir(fixture);
  const source = path.join(fixture, '修复后可读.mp4'); await fs.writeFile(source, 'invalid-video');
  const env = { ...process.env, LVL_E2E: '1', LVL_DATA: path.join(temp, 'data'), LVL_FIXTURE: fixture }; delete env.ELECTRON_RUN_AS_NODE;
  let application;
  try {
    application = await electron.launch({ args: [path.join(__dirname, '../..')], env });
    const page = await application.firstWindow();
    await page.locator('#empty-add').click();
    await expect(page.locator('.thumbnail-status')).toContainText('封面不可用', { timeout: 60000 });
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-failed-cover.png') });
    execFileSync(require('ffmpeg-static'), ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=12', '-t', '5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', source]);
    await page.locator('#open-settings').click();
    await settingsPanel(page, 'recovery');
    await page.locator('#retry-failures').click();
    await page.locator('#close-settings').click();
    await expect(page.locator('.thumbnail img')).toBeVisible({ timeout: 60000 });
    // Refresh size metadata before moving the repaired file.
    await page.locator('#rescan').click(); await expect(page.locator('#rescan')).toBeEnabled({ timeout: 15000 });
    const moved = path.join(temp, '迁移后'); await fs.rename(fixture, moved);
    const empty = path.join(temp, '错误位置'); await fs.mkdir(empty);
    await application.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, empty);
    await sourceAction(page, '[data-action="root-relocate"]');
    await expect(page.locator('#toast')).toContainText('没有匹配到任何视频');
    expect(await page.evaluate(() => window.libraryAPI.snapshot().then(data => data.roots[0].path))).toBe(await fs.realpath(temp).then(folder => path.join(folder, '素材')));
    await application.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, moved);
    await sourceAction(page, '[data-action="root-relocate"]');
    await expect(page.locator('#action-description')).toContainText('匹配 1 / 1');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('windows-relocate.png') });
    await page.locator('#action-cancel').click();
    expect(await page.evaluate(() => window.libraryAPI.snapshot().then(data => data.roots[0].path))).not.toBe(await fs.realpath(moved));
    await sourceAction(page, '[data-action="root-relocate"]');
    await page.locator('#action-confirm').click();
    await expect.poll(() => page.evaluate(() => window.libraryAPI.snapshot().then(data => data.roots[0].path))).toBe(await fs.realpath(moved));
  } finally { if (application) await application.close(); await fs.rm(temp, { recursive: true, force: true }); }
});
