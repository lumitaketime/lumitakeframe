// Computes layout suggestions off the main thread, so changing options never stalls the editor.
import {recommend, type SuggestRequest} from './recommend.ts';

self.onmessage = (e: MessageEvent<{id: number; req: SuggestRequest}>) => {
 const {id, req} = e.data;
 try {postMessage({id, list: recommend(req)});}
 catch (err) {postMessage({id, list: [], error: String(err)});}
};
