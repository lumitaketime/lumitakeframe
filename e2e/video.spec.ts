// Slideshow video export: synthetic photos and a synthetic tone as music, exported and then
// read back with mediabunny to check the file really is a playable MP4 with both tracks.
import {expect, test} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {ALL_FORMATS, BufferSource, Input} from 'mediabunny';
import {importPhotos, newProject, skipTours, watchErrors} from './fixtures.ts';

/** A 16-bit stereo WAV: a quiet 440 Hz tone, `seconds` long. */
function tone(seconds: number, rate = 48000): Buffer {
 const n = seconds * rate, data = Buffer.alloc(n * 4);
 for (let i = 0; i < n; i++) {const v = Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 6000); data.writeInt16LE(v, i * 4); data.writeInt16LE(v, i * 4 + 2);}
 const head = Buffer.alloc(44);
 head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8); head.write('fmt ', 12);
 head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34);
 head.write('data', 36); head.writeUInt32LE(data.length, 40);
 return Buffer.concat([head, data]);
}

test.beforeEach(async ({page}) => {await skipTours(page);});

test('a slideshow with music exports as an MP4 with video and audio', async ({page}) => {
 test.setTimeout(240_000);
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 3);
 await page.locator('.choice', {hasText: '幻燈片'}).first().click();
 await expect(page.locator('.show-editor')).toBeVisible();
 await page.getByRole('button', {name: /精選照片/}).click();
 // Music: a synthetic tone added in the panel's Music tab.
 await page.getByRole('tab', {name: '音樂'}).click();
 const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', {name: '加入檔案'}).click()]);
 await chooser.setFiles({name: 'tone.wav', mimeType: 'audio/wav', buffer: tone(8)});
 await page.locator('.music-chip button', {hasText: 'tone'}).first().click();
 await expect(page.locator('.music-chip.on')).toHaveCount(1);

 const [download] = await Promise.all([page.waitForEvent('download', {timeout: 200_000}), page.getByRole('button', {name: /輸出 MP4/}).click()]);
 const file = readFileSync(await download.path());
 expect(download.suggestedFilename()).toMatch(/\.mp4$/);

 const input = new Input({source: new BufferSource(file), formats: ALL_FORMATS});
 expect((await input.getFormat()).name).toMatch(/MP4/i);
 const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
 expect(video?.codec).toMatch(/avc|vp9/);
 expect([video?.displayWidth, video?.displayHeight]).toEqual([1920, 1080]);
 expect(audio?.codec).toMatch(/aac|opus/);
 const duration = await input.computeDuration();
 expect(duration).toBeGreaterThan(3);
 // Audio and video end together (the music is cut and faded to the show's length).
 expect(Math.abs((await video!.computeDuration()) - (await audio!.computeDuration()))).toBeLessThan(0.5);
 console.log(`exported ${(file.length / 1e6).toFixed(1)} MB, ${duration.toFixed(1)} s, ${video?.codec} + ${audio?.codec}`);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('cancelling a video export stops it cleanly and it can run again', async ({page}) => {
 test.setTimeout(240_000);
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 3);
 await page.locator('.choice', {hasText: '幻燈片'}).first().click();
 await page.getByRole('button', {name: /精選照片/}).click();
 let downloads = 0;
 page.on('download', () => {downloads++;});
 await page.getByRole('button', {name: /輸出 MP4/}).click();
 await expect(page.locator('.import-progress progress')).toBeVisible();
 await page.locator('.import-progress').getByRole('button', {name: '取消'}).click();
 await expect(page.getByRole('button', {name: /輸出 MP4/})).toBeEnabled();
 await page.waitForTimeout(500);
 expect(downloads).toBe(0);
 // A second export still works.
 const [download] = await Promise.all([page.waitForEvent('download', {timeout: 200_000}), page.getByRole('button', {name: /輸出 MP4/}).click()]);
 expect(download.suggestedFilename()).toMatch(/\.mp4$/);
 expect(errors, errors.join('\n')).toEqual([]);
});

test('an export keeps going after leaving the project, with its progress on the home screen and in the title', async ({page}) => {
 test.setTimeout(240_000);
 const errors = watchErrors(page);
 await newProject(page);
 await importPhotos(page, 3);
 await page.locator('.choice', {hasText: '幻燈片'}).first().click();
 await page.getByRole('button', {name: /精選照片/}).click();
 const done = page.waitForEvent('download', {timeout: 200_000});
 await page.getByRole('button', {name: /輸出 MP4/}).click();
 // In the workspace: the header's ring and percentage.
 await expect(page.getByTestId('jobs-chip')).toContainText(/輸出中 \d+%/);
 await page.getByRole('button', {name: '回到專案清單'}).click();
 // On the home screen: the export, its progress and Cancel; the tab's title shows the share done.
 const panel = page.getByTestId('jobs');
 await expect(panel).toBeVisible();
 await expect(panel.getByTestId('job')).toHaveCount(1);
 await expect(panel.getByRole('button', {name: '取消'})).toBeVisible();
 await expect(page).toHaveTitle(/^\d+% · /);
 const download = await done;
 expect(download.suggestedFilename()).toMatch(/\.mp4$/);
 await expect(panel).toHaveCount(0);
 await expect(page.locator('.toast')).toContainText('影片已輸出');
 await expect(page).toHaveTitle(/^Lumitake Album/);
 // The project opens again normally.
 await page.locator('.resume').getByRole('button', {name: '繼續編輯'}).click();
 await expect(page.locator('.show-editor')).toBeVisible();
 expect(errors, errors.join('\n')).toEqual([]);
});
