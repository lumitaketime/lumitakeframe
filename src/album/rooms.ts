// Sample rooms drawn as vector illustrations. Each is 2400 × 1500 px for a wall 480 cm
// wide (5 px per cm); the wall colour can be changed.

export interface Room { id: string; zh: string; en: string; width: number; height: number; scale: number; anchor: {x: number; y: number}; svg: (wall: string) => string; preview: string }

const shade = (hex: string, k: number) => {
 const v = parseInt(hex.replace('#', ''), 16);
 const c = [v >> 16 & 255, v >> 8 & 255, v & 255].map(x => Math.max(0, Math.min(255, Math.round(x * k))));
 return '#' + c.map(x => x.toString(16).padStart(2, '0')).join('');
};
const frame = (body: string, wall: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2400 1500" width="2400" height="1500">
<defs><linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(wall, 1.03)}"/><stop offset="1" stop-color="${shade(wall, .9)}"/></linearGradient>
<radialGradient id="light" cx=".5" cy=".18" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".18"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b28f6e"/><stop offset="1" stop-color="#8d6c50"/></linearGradient>
<filter id="soft" x="-20%" y="-20%" width="140%" height="160%"><feGaussianBlur stdDeviation="14"/></filter></defs>
<rect width="2400" height="1500" fill="url(#w)"/><rect width="2400" height="1500" fill="url(#light)"/>
<rect y="1255" width="2400" height="245" fill="url(#floor)"/>${Array.from({length: 12}, (_, i) => `<line x1="${i * 210 - 60}" y1="1255" x2="${i * 260 - 300}" y2="1500" stroke="#7d5e45" stroke-opacity=".25" stroke-width="3"/>`).join('')}
<rect y="1228" width="2400" height="30" fill="${shade(wall, 1.08)}"/><rect y="1255" width="2400" height="4" fill="#000" fill-opacity=".12"/>
${body}</svg>`;

const living = (wall: string) => frame(`
<ellipse cx="1200" cy="1268" rx="760" ry="40" fill="#000" opacity=".22" filter="url(#soft)"/>
<rect x="520" y="905" width="1360" height="250" rx="60" fill="#d7d2c9"/>
<rect x="455" y="980" width="170" height="270" rx="55" fill="#cfc9bf"/><rect x="1775" y="980" width="170" height="270" rx="55" fill="#cfc9bf"/>
<rect x="560" y="1060" width="1280" height="160" rx="40" fill="#e1dcd3"/>
<rect x="600" y="955" width="380" height="150" rx="40" fill="#e6e2da"/><rect x="1010" y="955" width="380" height="150" rx="40" fill="#e6e2da"/><rect x="1420" y="955" width="380" height="150" rx="40" fill="#e6e2da"/>
<rect x="690" y="905" width="150" height="120" rx="26" fill="#9aa59a" transform="rotate(-8 765 965)"/><rect x="1560" y="905" width="150" height="120" rx="26" fill="#c9a98d" transform="rotate(7 1635 965)"/>
<rect x="600" y="1215" width="22" height="45" fill="#5a4636"/><rect x="1778" y="1215" width="22" height="45" fill="#5a4636"/>
<rect x="2010" y="1080" width="190" height="175" rx="8" fill="#6d5644"/><rect x="2030" y="1060" width="150" height="24" rx="6" fill="#7c6450"/>
<path d="M2100 1060 L2075 840 L2125 840 Z" fill="#e8e2d6"/><rect x="2097" y="840" width="6" height="40" fill="#555"/>
<ellipse cx="2100" cy="815" rx="95" ry="70" fill="#f3ede1" opacity=".95"/>
<g transform="translate(240 1250)"><rect x="-70" y="-120" width="140" height="120" rx="18" fill="#bfa58c"/>${Array.from({length: 9}, (_, i) => `<ellipse cx="${(i - 4) * 18}" cy="${-170 - Math.abs(i - 4) * -12}" rx="26" ry="95" fill="${i % 2 ? '#5f7a5c' : '#6f8c69'}" transform="rotate(${(i - 4) * 12} ${(i - 4) * 18} -120)"/>`).join('')}</g>`, wall);

const bedroom = (wall: string) => frame(`
<ellipse cx="1200" cy="1268" rx="820" ry="42" fill="#000" opacity=".2" filter="url(#soft)"/>
<rect x="620" y="760" width="1160" height="420" rx="30" fill="#b9ab99"/>
<rect x="560" y="1020" width="1280" height="200" rx="26" fill="#efebe4"/>
<rect x="560" y="1100" width="1280" height="140" rx="20" fill="#d8cfc2"/>
<rect x="680" y="930" width="420" height="140" rx="50" fill="#f7f4ef"/><rect x="1300" y="930" width="420" height="140" rx="50" fill="#f7f4ef"/>
<rect x="900" y="975" width="600" height="110" rx="40" fill="#cdbba5"/>
<rect x="300" y="1020" width="200" height="220" rx="10" fill="#8b7259"/><rect x="1900" y="1020" width="200" height="220" rx="10" fill="#8b7259"/>
<rect x="318" y="1110" width="164" height="6" fill="#6f5a46"/><rect x="1918" y="1110" width="164" height="6" fill="#6f5a46"/>
<path d="M400 1020 L370 900 L430 900 Z" fill="#d9d0c2"/><ellipse cx="400" cy="880" rx="70" ry="45" fill="#f2ece2"/>
<path d="M2000 1020 L1970 900 L2030 900 Z" fill="#d9d0c2"/><ellipse cx="2000" cy="880" rx="70" ry="45" fill="#f2ece2"/>`, wall);

const hallway = (wall: string) => frame(`
<ellipse cx="1200" cy="1262" rx="560" ry="30" fill="#000" opacity=".2" filter="url(#soft)"/>
<rect x="760" y="1010" width="880" height="44" rx="6" fill="#4e3f33"/>
<rect x="790" y="1054" width="26" height="200" fill="#3f332a"/><rect x="1584" y="1054" width="26" height="200" fill="#3f332a"/>
<rect x="800" y="1160" width="800" height="12" fill="#3f332a"/>
<path d="M900 1010 C 880 940, 870 900, 905 860 L 955 860 C 990 900, 980 940, 960 1010 Z" fill="#cfc6b6"/>
${Array.from({length: 7}, (_, i) => `<line x1="930" y1="860" x2="${880 + i * 17}" y2="${700 + Math.abs(i - 3) * 22}" stroke="#7b6a4e" stroke-width="4"/>`).join('')}
<rect x="1380" y="950" width="160" height="60" rx="8" fill="#b9a68f"/><rect x="1395" y="925" width="130" height="25" rx="6" fill="#d3c4ae"/>
<circle cx="1290" cy="990" r="20" fill="#8a9a87"/>`, wall);

function preview(svg: string) { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('width="2400" height="1500"', 'width="240" height="150"')); }
const base = (id: string, zh: string, en: string, svg: (w: string) => string, anchorY: number): Room =>
 ({id, zh, en, width: 2400, height: 1500, scale: 5, anchor: {x: 240, y: anchorY}, svg, preview: preview(svg('#ece8e1'))});

export const BUILTIN_ROOMS: Room[] = [
 base('builtin:living', '客廳', 'Living room', living, 115),
 base('builtin:bedroom', '臥室', 'Bedroom', bedroom, 95),
 base('builtin:hallway', '玄關', 'Hallway', hallway, 130),
];
export const roomById = (id: string) => BUILTIN_ROOMS.find(r => r.id === id);
export function roomSvgUrl(room: Room, wall: string) { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(room.svg(wall)); }
