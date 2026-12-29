// Privacy-first installable shell. Never persist pages, API responses, credentials,
// school records or pending writes. Network-only; only a generic offline document.
// No forced skipWaiting: a new release takes control after existing tabs close.
const offlineDocument='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TKS ERP — offline</title><style>body{max-width:36rem;margin:12vh auto;padding:1.5rem;font:1rem/1.6 system-ui,sans-serif;color:#182a43;background:#f2f8ff}h1{line-height:1.15}a{display:inline-block;padding:.75rem 1rem;border-radius:.5rem;background:#0f438c;color:white;text-decoration:none;font-weight:bold}a:focus-visible{outline:3px solid #182a43;outline-offset:3px}</style></head><body><main><h1>You are offline</h1><p>Connect to the internet to sign in and view current school records. For privacy, this app does not store records or queue transactions offline.</p><a href="/">Try again</a></main></body></html>';
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 // Never intercept APIs, mutations, cross-origin requests or asset downloads.
 if(request.method!=='GET'||request.mode!=='navigate'||url.origin!==self.location.origin||url.pathname!=='/'||url.search)return;
 event.respondWith(fetch(request,{cache:'no-store'}).catch(()=>new Response(offlineDocument,{status:503,headers:{
  'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',
  'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
 }})));
});
