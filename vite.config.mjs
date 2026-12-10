import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import {createHash} from 'node:crypto';
import {readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {execSync} from 'node:child_process';
// Build stamp shown in Help and kept with diagnostics: package version, commit and date.
const pkg=JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8'));
const commit=(process.env.LUMITAKE_COMMIT||process.env.GITHUB_SHA||(()=>{try{return execSync('git rev-parse --short HEAD',{stdio:['ignore','pipe','ignore']}).toString();}catch{return '';}})()).trim().slice(0,7);
function files(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(`${dir}/${e.name}`):[`${dir}/${e.name}`]);}
export default defineConfig({plugins:[svelte(),{name:'offline-shell',closeBundle(){
 const paths=files('dist').filter(p=>!p.endsWith('/sw.js'));
 const version=createHash('sha256');for(const p of paths)version.update(readFileSync(p));
 // The photo wall's rooms (walls/) are large and only some shows use them: cached when first used.
 const urls=paths.map(p=>'./'+p.slice(5)).filter(u=>!u.startsWith('./walls/'));
 writeFileSync('dist/sw.js',`const CACHE='lumitakeframe-${version.digest('hex').slice(0,12)}';
const URLS=${JSON.stringify(urls)};
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(URLS))));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('lumitakeframe-')&&key!==CACHE).map(key=>caches.delete(key))))));
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==self.location.origin||!url.href.startsWith(self.registration.scope))return;
 if(event.request.mode==='navigate'){
  event.respondWith(fetch(event.request).catch(()=>caches.open(CACHE).then(async cache=>(await cache.match(event.request,{ignoreSearch:true}))||cache.match('./index.html'))));return;
 }
 // Assets are hashed and never change, so a server's Vary header (Origin, say) must not stop a match offline.
 event.respondWith(caches.open(CACHE).then(async cache=>(await cache.match(event.request,{ignoreVary:true}))||fetch(event.request).then(res=>{
  if(res.ok&&url.pathname.includes('/walls/'))cache.put(event.request,res.clone());
  return res;
 })));
});`);
}}],define:{__APP_VERSION__:JSON.stringify(pkg.version),__APP_COMMIT__:JSON.stringify(commit),__APP_DATE__:JSON.stringify(new Date().toISOString().slice(0,10))},base:'./',build:{
 // heic-to (HEIC decoding) and the Anthropic SDK are big but load only when used; scripts/check-budget.mjs
 // holds the real size budgets.
 chunkSizeWarningLimit:3000,rollupOptions:{input:{main:'index.html',album:'album.html'}}}});
