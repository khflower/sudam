// Sudam study isolation. No cache, no URL changes and no third-party requests.
// Only the study document and its engine workers require shared memory.
'use strict';
const scope=new URL(self.registration.scope);
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 const request=event.request,u=new URL(request.url);
 if(request.method!=='GET'||u.origin!==scope.origin||!u.pathname.startsWith(scope.pathname))return;
 const name=u.pathname.slice(scope.pathname.length);
 if(name!=='study.html'&&!/^(?:study-worker|study-db|rapfi-(?:fast|portable))-[a-f0-9]+\.js$/.test(name))return;
 if(request.cache==='only-if-cached'&&request.mode!=='same-origin')return;
 event.respondWith((async()=>{
   const response=await fetch(request);
   if(!response.ok||response.redirected||response.type==='opaque'||response.status===206)return response;
   const headers=new Headers(response.headers);
   headers.set('Cross-Origin-Embedder-Policy','require-corp');
   if(name==='study.html')headers.set('Cross-Origin-Opener-Policy','same-origin');
   return new Response(response.body,{status:response.status,statusText:response.statusText,headers})
 })())
});
