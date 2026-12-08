import {mount} from 'svelte';
import AlbumApp from './AlbumApp.svelte';
import './album.css';

// album.html?display is the preview window for a projector or TV, opened from the editor; it
// loads its own small bundle.
const target = document.getElementById('album')!;
if (new URLSearchParams(location.search).has('display')) void import('./components/ClientDisplay.svelte').then(m => mount(m.default, {target}));
else mount(AlbumApp, {target});

// The Mac app serves its files from inside the app, so it needs no offline cache.
if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol !== 'app:') {
 window.addEventListener('load', () => {navigator.serviceWorker.register('./sw.js').catch(() => {/* The app still works online without offline caching. */});});
}
