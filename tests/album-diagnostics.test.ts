import {test} from 'node:test';
import assert from 'node:assert/strict';

// A stand-in for the browser's localStorage, installed before the module loads.
const box = new Map<string, string>();
(globalThis as unknown as {localStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>}).localStorage = {
 getItem: k => box.get(k) ?? null, setItem: (k, v) => {box.set(k, String(v));}, removeItem: k => {box.delete(k);},
};
const {report, entries, clearEntries, isBenign, timed, slowestTimings} = await import('../src/album/diagnostics.ts');
const quiet = console.error;

test('errors are kept with a short stack, newest last', () => {
 console.error = () => {};
 clearEntries();
 assert.equal(report(new TypeError('boom')), true);
 assert.equal(report('plain text', 'rejection'), true);
 const list = entries();
 assert.equal(list.length, 2);
 assert.equal(list[0].message, 'TypeError: boom');
 assert.ok((list[0].stack ?? '').split('\n').length <= 6);
 assert.equal(list[1].kind, 'rejection');
 console.error = quiet;
});

test('the same error in a burst is kept once, and the list stays short', () => {
 console.error = () => {};
 clearEntries();
 for (let i = 0; i < 5; i++) report(new Error('again'));
 assert.equal(entries().length, 1);
 for (let i = 0; i < 60; i++) report(new Error(`n${i}`));
 assert.equal(entries().length, 40);
 assert.equal(entries().at(-1)!.message, 'Error: n59');
 console.error = quiet;
});

test('browser noise is not recorded', () => {
 clearEntries();
 assert.equal(isBenign('ResizeObserver loop completed with undelivered notifications.'), true);
 assert.equal(isBenign('Script error.'), true);
 assert.equal(report(new Error('ResizeObserver loop limit exceeded')), false);
 assert.equal(entries().length, 0);
});

test('unreadable storage reads as no entries', () => {
 box.set('album-diagnostics', '{not json');
 assert.deepEqual(entries(), []);
 clearEntries();
});

test('timed steps keep the slowest of each for the report', () => {
 assert.equal(slowestTimings(), '');
 const now = performance.now();
 timed('album:save-copy', now - 20);
 timed('album:save-copy', now - 5);
 timed('album:undo-step', now - 3);
 assert.match(slowestTimings(), /^save copy (19|2\d)\.\d ms, undo step \d\.\d ms$/);
 assert.equal(performance.getEntriesByName('album:save-copy').length, 1);
});
