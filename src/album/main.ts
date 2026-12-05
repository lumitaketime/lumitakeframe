import {mount} from 'svelte';
import AlbumApp from './AlbumApp.svelte';
import './album.css';
mount(AlbumApp, {target: document.getElementById('album')!});

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
 window.addEventListener('load', () => {navigator.serviceWorker.register('./sw.js').catch(() => {/* The app still works online without offline caching. */});});
}
