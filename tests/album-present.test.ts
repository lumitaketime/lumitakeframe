import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actualSize, bounds, calibrate, freeze, gridOf, playhead, rulerLength, sceneOf, settleAsked, spreadIndexOf} from '../src/album/present.ts';

test('client display follows the image browser before the item being edited', () => {
 const base = {design: 'd', spread: 's', wall: 'w'};
 assert.deepEqual(sceneOf(base), {t: 'spread', design: 'd', spread: 's'});
 assert.deepEqual(sceneOf({...base, browser: {mode: 'loupe', current: 'p1', compare: ['p1', 'p2'], survey: ['p1']}}), {t: 'photo', photo: 'p1'});
 assert.deepEqual(sceneOf({...base, browser: {mode: 'compare', current: 'p1', compare: ['p1', 'p2', 'p3'], survey: []}}), {t: 'photos', photos: ['p1', 'p2']});
 assert.deepEqual(sceneOf({...base, browser: {mode: 'survey', current: 'p1', compare: [], survey: ['a', 'b', 'c']}}), {t: 'photos', photos: ['a', 'b', 'c']});
 // A survey of one photo shows that photo alone.
 assert.deepEqual(sceneOf({browser: {mode: 'survey', current: 'p1', compare: [], survey: ['p1']}}), {t: 'photo', photo: 'p1'});
 assert.deepEqual(sceneOf({wall: 'w'}), {t: 'wall', wall: 'w'});
 assert.deepEqual(sceneOf({show: 'x', playback: {show: 'x', playing: true, time: 3, at: 1000}}), {t: 'show', show: 'x', playing: true, time: 3, at: 1000});
 // Playback from another slideshow is ignored.
 assert.deepEqual(sceneOf({show: 'x', playback: {show: 'y', playing: true, time: 3, at: 1000}}), {t: 'show', show: 'x', playing: false, time: 0, at: 0});
 assert.deepEqual(sceneOf({}), {t: 'none'});
});

test('slideshow playhead extrapolates while playing and freezes on hold', () => {
 const s = {t: 'show' as const, show: 'x', playing: true, time: 2, at: 10_000};
 assert.equal(playhead(s, 11_500, 60), 3.5);
 assert.equal(playhead(s, 100_000, 60), 60);
 assert.equal(playhead({...s, playing: false}, 11_500, 60), 2);
 const held = freeze(s, 12_000, 60);
 assert.equal(held.playing, false);
 assert.equal(held.time, 4);
 assert.equal(playhead(held, 50_000, 60), 4);
});

test('projection calibration and real-size placement', () => {
 // The ruler should be 100 cm but measures 80 cm, so everything grows by 25%.
 assert.equal(calibrate(40, 100, 80), 50);
 assert.equal(calibrate(40, 100, 0), 40);
 assert.equal(calibrate(40, 100, -5), 40);
 const box = bounds([{x: 100, y: 50, w: 60, h: 40}, {x: 170, y: 60, w: 30, h: 30}]);
 assert.deepEqual(box, {x: 100, y: 50, w: 100, h: 40});
 // 1920 × 1080 px at 10 px/cm covers 192 × 108 cm; the 100 × 40 cm group is centred.
 const a = actualSize(box, 10, 1920, 1080);
 assert.deepEqual(a.screen, {w: 192, h: 108});
 assert.equal(a.fits, true);
 assert.equal(a.x, 960 - 150 * 10);
 assert.equal(a.y, 540 - 70 * 10);
 assert.equal(actualSize(box, 30, 1920, 1080).fits, false);
 assert.equal(bounds([]), undefined);
 // A 100 cm ruler at 20 px/cm needs 2000 px; on a 1920 px screen it becomes 80 cm.
 assert.equal(rulerLength(100, 20, 1920), 80);
 assert.equal(rulerLength(100, 10, 1920), 100);
 assert.equal(rulerLength(100, 400, 1920), 10);
});

test('photo grids use the largest cells', () => {
 assert.deepEqual(gridOf(1, 1920, 1080), {cols: 1, rows: 1});
 assert.deepEqual(gridOf(2, 1920, 1080), {cols: 2, rows: 1});
 assert.deepEqual(gridOf(4, 1920, 1080), {cols: 2, rows: 2});
 assert.deepEqual(gridOf(6, 1920, 1080), {cols: 3, rows: 2});
 assert.deepEqual(gridOf(12, 1920, 1080), {cols: 4, rows: 3});
 assert.deepEqual(gridOf(3, 1080, 1920), {cols: 1, rows: 3});
});

test('pages turned in the preview window find their spread in the editor', () => {
 const d = {cover: {id: 'c'}, spreads: [{id: 'a'}, {id: 'b'}]};
 assert.equal(spreadIndexOf(d, 'c'), -1);
 assert.equal(spreadIndexOf(d, 'b'), 1);
 assert.equal(spreadIndexOf(d, 'x'), undefined);
 assert.equal(spreadIndexOf({spreads: [{id: 'a'}]}, 'c'), undefined);
});

test('the preview keeps its own turns until the main window has shown them', () => {
 // Two quick turns: the answer to the first keeps the second waiting.
 assert.deepEqual(settleAsked(['b', 'c'], 'b', 'a'), {asked: ['c'], follow: false});
 assert.deepEqual(settleAsked(['c'], 'c', 'b'), {asked: [], follow: true});
 // A state sent before the turn arrived changes nothing.
 assert.deepEqual(settleAsked(['b'], 'a', 'a'), {asked: ['b'], follow: false});
 // The main window went somewhere else by itself: follow it.
 assert.deepEqual(settleAsked(['b'], 'd', 'a'), {asked: [], follow: true});
});
