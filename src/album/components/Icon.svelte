<script lang="ts" module>
 // Line icons drawn on a 24-unit grid with round caps, so every button speaks the same language.
 // Each entry is one or more SVG path strings; a leading "c" draws a circle as "c cx cy r".
 const P: Record<string, string[]> = {
  layers: ['m12 3 9 5-9 5-9-5 9-5Z', 'm3 13 9 5 9-5'],
  shuffle: ['M16 3h5v5', 'M4 20 21 3', 'M21 16v5h-5', 'M15 15l6 6', 'M4 4l5 5'],
  swap: ['M4 8h13l-3-3', 'M20 16H7l3 3'],
  align: ['M4 4v16', 'M8 7h9a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H8z', 'M8 13h5a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H8z'],
  palette: ['M12 3a9 9 0 1 0 0 18c1.2 0 1.6-.8 1.3-1.7-.4-1.2.3-2.3 1.6-2.3H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10Z', 'c 7.5 11 1', 'c 10 7 1', 'c 15 7.5 1'],
  magnet: ['M5 4h4v7a3 3 0 0 0 6 0V4h4v7a7 7 0 0 1-14 0Z', 'M5 8h4', 'M15 8h4'],
  select: ['M4 7V5a1 1 0 0 1 1-1h2', 'M17 4h2a1 1 0 0 1 1 1v2', 'M20 17v2a1 1 0 0 1-1 1h-2', 'M7 20H5a1 1 0 0 1-1-1v-2', 'M10 4h4', 'M10 20h4', 'M4 10v4', 'M20 10v4'],
  minus: ['M5 12h14'],
  span: ['M3 5h7v14H3z', 'M14 5h7v14h-7z', 'M6 12h12', 'm15 9 3 3-3 3', 'm9 9-3 3 3 3'],
  undo: ['M9 14 4 9l5-5', 'M4 9h10a6 6 0 0 1 0 12h-3'],
  redo: ['m15 14 5-5-5-5', 'M20 9H10a6 6 0 0 0 0 12h3'],
  info: ['c 12 12 9', 'M12 11v5', 'M12 7.5h.01'],
  help: ['c 12 12 9', 'M9.5 9.2a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8', 'M12 17h.01'],
  left: ['m15 18-6-6 6-6'],
  right: ['m9 18 6-6-6-6'],
  down: ['m6 9 6 6 6-6'],
  up: ['m18 15-6-6-6 6'],
  back: ['M19 12H5', 'm12 19-7-7 7-7'],
  home: ['M3 11 12 4l9 7', 'M5 10v10h14V10'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  plus: ['M12 5v14', 'M5 12h14'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  check: ['m5 12 5 5 9-10'],
  warning: ['M12 4 2.5 20h19L12 4Z', 'M12 10v4.5', 'M12 17.5h.01'],
  more: ['c 5 12 1.2', 'c 12 12 1.2', 'c 19 12 1.2'],
  search: ['c 11 11 7', 'm20 20-3.5-3.5'],
  filter: ['M4 6h16', 'M7 12h10', 'M10 18h4'],
  image: ['M4 5h16v14H4z', 'c 9 10 1.6', 'm4 17 5-5 4 4 2-2 5 5'],
  images: ['M7 3h14v12H7z', 'M3 7v14h14', 'm7 13 4-4 3 3 2-2 5 5'],
  album: ['M3 6c3-1.3 6-1.3 9 1 3-2.3 6-2.3 9-1v12c-3-1.3-6-1.3-9 1-3-2.3-6-2.3-9-1z', 'M12 7v12'],
  card: ['M4 6h16v12H4z', 'm4 7 8 6 8-6'],
  social: ['M7 3h10v14H7z', 'M3.5 6v8', 'M20.5 6v8', 'c 9 20.5 .6', 'c 12 20.5 .6', 'c 15 20.5 .6'],
  copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
  wall: ['M5 4h14v16H5z', 'M8 7h8v7H8z'],
  film: ['M4 5h16v14H4z', 'm10 9 5 3-5 3z'],
  layout: ['M3 5h18v14H3z', 'M12 5v14', 'M12 12h9'],
  grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
  board: ['M4 4h6v8H4z', 'M14 4h6v5h-6z', 'M14 13h6v7h-6z', 'M4 16h6v4H4z'],
  sparkle: ['M12 3v4', 'M12 17v4', 'M3 12h4', 'M17 12h4', 'm6 6 2.5 2.5', 'm15.5 15.5 2.5 2.5', 'm18 6-2.5 2.5', 'M8.5 15.5 6 18'],
  wand: ['m3 21 12-12', 'M15 3v2', 'M15 11v2', 'M11 7h2', 'M17 7h2'],
  play: ['M7 4v16l13-8z'],
  expand: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
  frames: ['M3 6h8v11H3z', 'M14 4h7v7h-7z', 'M14 14h7v6h-7z'],
  screen: ['M3 5h18v12H3z', 'M8 21h8', 'M12 17v4'],
  export: ['M12 3v12', 'm7 10 5 5 5-5', 'M4 21h16'],
  eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12', 'c 12 12 3'],
  sun: ['c 12 12 4', 'M12 2v2', 'M12 20v2', 'M2 12h2', 'M20 12h2', 'm4.9 4.9 1.4 1.4', 'm17.7 17.7 1.4 1.4', 'm4.9 19.1 1.4-1.4', 'm17.7 6.3 1.4-1.4'],
  moon: ['M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10'],
  globe: ['c 12 12 9', 'M3 12h18', 'M12 3c3 3 3 15 0 18', 'M12 3c-3 3-3 15 0 18'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
  crop: ['M6 2v14a2 2 0 0 0 2 2h14', 'M18 22V8a2 2 0 0 0-2-2H2'],
  mirror: ['M12 3v18', 'M8 7 3 12l5 5z', 'm16 7 5 5-5 5z'],
  text: ['M5 6V4h14v2', 'M12 4v16', 'M9 20h6'],
  note: ['M4 4h16v12H9l-5 4z'],
  guides: ['M3 3h18v18H3z', 'M8 3v18', 'M16 3v18', 'M3 8h18', 'M3 16h18'],
  scissors: ['c 6 7 3', 'c 6 17 3', 'M8.5 8.5 20 18', 'M8.5 15.5 20 6'],
  merge: ['M8 4v5a4 4 0 0 0 4 4 4 4 0 0 1 4 4v3', 'M16 4v5a4 4 0 0 1-4 4'],
  star: ['m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.5 2.9 1-6.1L3.2 9.5l6.1-.9z'],
  heart: ['M12 20s-8-4.7-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.3 12 20 12 20z'],
  folder: ['M3 6h6l2 2h10v11H3z'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  settings: ['c 12 12 3', 'M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3', 'm4.9 4.9 2.1 2.1', 'm17 17 2.1 2.1', 'm4.9 19.1 2.1-2.1', 'M17 7l2.1-2.1'],
  fit: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
  fill: ['M3 3h18v18H3z', 'm8 8 8 8', 'm16 8-8 8'],
  move: ['M12 3v18', 'M3 12h18', 'm9 6 3-3 3 3', 'm9 18 3 3 3-3', 'm6 9-3 3 3 3', 'm18 9 3 3-3 3'],
  free: ['M4 4h9v9H4z', 'M11 11h9v9h-9z'],
  keyboard: ['M2 6h20v12H2z', 'M6 10h.01', 'M10 10h.01', 'M14 10h.01', 'M18 10h.01', 'M7 14h10'],
  book: ['M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z', 'M8 9h8', 'M8 13h6'],
  cull: ['c 12 12 3', 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12'],
  tour: ['c 12 12 9', 'm15.5 8.5-2 5-5 2 2-5z'],
 };
</script>

<script lang="ts">
 let {name, size = 18, stroke = 1.8, label}: {name: string; size?: number; stroke?: number; label?: string} = $props();
 const parts = $derived(P[name] ?? []);
</script>

<svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={stroke} stroke-linecap="round" stroke-linejoin="round"
 aria-hidden={label ? undefined : 'true'} role={label ? 'img' : undefined} aria-label={label}>
 {#each parts as d, i (i)}
  {#if d.startsWith('c ')}
   {@const [cx, cy, r] = d.slice(2).split(' ').map(Number)}
   <circle {cx} {cy} {r} fill={r < 2 ? 'currentColor' : 'none'}/>
  {:else}
   <path {d}/>
  {/if}
 {/each}
</svg>
