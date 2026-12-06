import {mount} from 'svelte';
import AlbumApp from './AlbumApp.svelte';
import ClientDisplay from './components/ClientDisplay.svelte';
import './album.css';

// album.html?display is the client window for a projector or TV, opened from the editor.
const isDisplay = new URLSearchParams(location.search).has('display');
mount(isDisplay ? ClientDisplay : AlbumApp, {target: document.getElementById('album')!});

// The Mac app serves its files from inside the app, so it needs no offline cache.
if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol !== 'app:') {
 window.addEventListener('load', () => {navigator.serviceWorker.register('./sw.js').catch(() => {/* The app still works online without offline caching. */});});
}
