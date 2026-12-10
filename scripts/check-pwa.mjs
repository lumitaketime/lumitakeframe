import {readFileSync,existsSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const manifest=JSON.parse(readFileSync('dist/manifest.webmanifest'));
assert.equal(manifest.scope,'./');assert.equal(manifest.start_url,'./');assert.equal(manifest.display,'standalone');
for(const icon of manifest.icons)assert.ok(existsSync('dist/'+icon.src));
const album=JSON.parse(readFileSync('dist/album.webmanifest'));
assert.equal(album.scope,'./');assert.equal(album.start_url,'./album.html');assert.notEqual(album.id,manifest.id);
for(const icon of album.icons)assert.ok(existsSync('dist/'+icon.src));
const listeners={},deleted=[];let precached=[],networkFails=false;
const cached={offline:true},cachedAlbum={offline:'album'};
const context={URL,Promise,self:{location:{origin:'https://example.com'},registration:{scope:'https://example.com/lumitakeframe/'},addEventListener:(name,fn)=>listeners[name]=fn},caches:{open:async()=>({addAll:async urls=>{precached=urls;},match:async request=>request==='./index.html'?cached:request?.url?.endsWith('/album.html')?cachedAlbum:undefined}),keys:async()=>['lumitakeframe-old','another-app'],delete:async key=>deleted.push(key)},fetch:async()=>{if(networkFails)throw Error('offline');return {online:true};}};
const sw=readFileSync('dist/sw.js','utf8');
// Servers may send Vary: Origin; matching hashed assets must ignore it or the app fails offline.
assert.match(sw,/cache\.match\(event\.request,\{ignoreVary:true\}\)/);
vm.runInNewContext(sw,context);
let pending;listeners.install({waitUntil:p=>pending=p});await pending;
assert.ok(precached.includes('./index.html'));assert.ok(precached.includes('./album.html'));assert.ok(precached.some(p=>p.includes('jpeg.worker')));assert.ok(precached.some(p=>p.includes('preview.worker')));assert.ok(precached.some(p=>p.includes('heic-to')));
for(const url of precached)assert.ok(existsSync('dist/'+url.slice(2)),url);
// The photo wall's rooms are cached when first used, not at install.
assert.ok(existsSync('dist/walls/rooms.json'));
assert.ok(!precached.some(u=>u.startsWith('./walls/')));
listeners.activate({waitUntil:p=>pending=p});await pending;assert.deepEqual(deleted,['lumitakeframe-old']);
networkFails=true;listeners.fetch({request:{method:'GET',url:'https://example.com/lumitakeframe/',mode:'navigate'},respondWith:p=>pending=p});assert.equal(await pending,cached);
listeners.fetch({request:{method:'GET',url:'https://example.com/lumitakeframe/album.html',mode:'navigate'},respondWith:p=>pending=p});assert.equal(await pending,cachedAlbum);
{
 const puts=[],roomsUrl='https://example.com/lumitakeframe/walls/rooms.json',open=context.caches.open,get=context.fetch;
 context.caches.open=async()=>({match:async()=>undefined,put:async req=>{puts.push(req.url);}});
 context.fetch=async()=>({ok:true,clone(){return this;}});
 listeners.fetch({request:{method:'GET',url:roomsUrl,mode:'cors'},respondWith:p=>pending=p});
 assert.ok((await pending).ok);assert.deepEqual(puts,[roomsUrl]);
 context.caches.open=open;context.fetch=get;
}
let intercepted=false;listeners.fetch({request:{method:'GET',url:'https://example.com/another-app/',mode:'navigate'},respondWith:()=>intercepted=true});assert.equal(intercepted,false);
console.log('PWA manifests, precache files, offline fallback for both pages, rooms cached on first use and cache isolation passed.');
