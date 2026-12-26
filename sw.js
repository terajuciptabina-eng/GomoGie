const CACHE_PREFIX="gomogie-shell-";
const CACHE_NAME=CACHE_PREFIX+"v82";
const APP_SHELL=["./","./index.html","./conference.html","./install.html","./manifest.webmanifest","./assets/brand/favicon.svg","./assets/brand/apple-touch-icon.png","./assets/brand/icon-192.png","./assets/brand/icon-512.png","./assets/brand/GomoGie-wordmark-transparent.svg","./assets/brand/brand-tokens.css","./assets/brand/theme-system.css","./theme-system.js","./theme-bootstrap.js"];
const scopedURL=path=>new URL(path,self.registration.scope).href;
const normalizedDataURL=value=>{const clean=new URL(value);clean.search="";clean.hash="";return clean.href};
self.addEventListener("install",event=>{event.waitUntil((async()=>{
 const cache=await caches.open(CACHE_NAME);
 await Promise.all(APP_SHELL.map(async path=>{
  const url=scopedURL(path),response=await fetch(new Request(url,{cache:"reload"}));
  if(!response.ok)throw new Error("Unable to refresh app shell: "+path+" ("+response.status+")");
  await cache.put(url,response);
 }));
 await self.skipWaiting();
})())});
self.addEventListener("activate",event=>{event.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(key=>key.startsWith(CACHE_PREFIX)&&key!==CACHE_NAME).map(key=>caches.delete(key)));
 await self.clients.claim();
})())});
self.addEventListener("fetch",event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=="GET")return;
 // GomoGie uploaded images use immutable UUID URLs on the API origin.
 // Cache successful CORS-readable image responses so they survive page refreshes.
 if(url.origin==="https://gomogie-api.terajuciptabina.workers.dev"&&/^\/v1\/media\/[0-9a-f-]+$/i.test(url.pathname)&&request.destination==="image"){
  event.respondWith(caches.open(CACHE_NAME).then(async cache=>{
   const cached=await cache.match(request);
   if(cached)return cached;
   const response=await fetch(request);
   if(response.ok&&response.type!=="opaque"&&/^image\//i.test(response.headers.get("content-type")||""))await cache.put(request,response.clone());
   return response;
  }));
  return;
 }
 if(url.origin!==self.location.origin)return;
 if(request.mode==="navigate"||request.destination==="document"){
  // Network-first prevents a previous app shell from being shown on every launch.
  // The cache is an offline fallback only, never the online source of truth.
  const relativePath=url.pathname.slice(new URL(self.registration.scope).pathname.length);
  const pagePath=relativePath==="install.html"?"./install.html":"./index.html";
  const key=scopedURL(pagePath);
  event.respondWith((async()=>{
   const cache=await caches.open(CACHE_NAME);
   try{
    const response=await fetch(request,{cache:"no-store"});
    if(response.ok)await cache.put(key,response.clone());
    return response;
   }catch(error){
    const cached=await cache.match(key);
    if(cached)return cached;
    throw error;
   }
  })());
  return;
 }
 if(["style","script","image","font"].includes(request.destination)){
  // Static assets are also network-first so deployments cannot remain pinned
  // to an old cached stylesheet or script while the device is online.
  event.respondWith((async()=>{
   const cache=await caches.open(CACHE_NAME);
   try{
    const response=await fetch(request,{cache:"no-store"});
    if(response.ok&&response.type!=="opaque")await cache.put(request,response.clone());
    return response;
   }catch(error){
    const cached=await cache.match(request);
    if(cached)return cached;
    throw error;
   }
  })());
 }
});
self.addEventListener("push",event=>{
 let data={title:"GomoGie",body:"You have a new notification.",url:"./",type:"notification"};
 try{if(event.data)data={...data,...event.data.json()}}catch{}
 const isCall=data.type==="call"||data.type==="conference_invite"||String(data.tag||"").startsWith("call-")||String(data.title||"").startsWith("Incoming ");
 const notificationTag=isCall?(String(data.tag||"").startsWith("call-")?String(data.tag):"call-"+crypto.randomUUID()):(data.tag||"gomogie-notification");
 const options={
  body:data.body||"You have a new notification.",
  icon:"./assets/brand/icon-192.png",
  badge:"./assets/brand/icon-192.png",
  data:{url:data.url||"./",type:data.type||"notification",callId:data.callId||null,conferenceId:data.conferenceId||null},
  tag:notificationTag,
  silent:false,
  requireInteraction:isCall,
  renotify:isCall,
  timestamp:Date.now(),
  vibrate:isCall?[250,120,250,120,500]:[120,70,120],
  actions:Array.isArray(data.actions)?data.actions.slice(0,2):[]
 };
 event.waitUntil(self.registration.showNotification(data.title||"GomoGie",options));
});
self.addEventListener("notificationclick",event=>{
 event.notification.close();
 const targetUrl=new URL(event.notification.data?.url||"./",self.registration.scope);
 const notificationData=event.notification.data||{};
 const isCall=notificationData.type==="call"||String(event.notification.tag||"").startsWith("call-");
 const isConferenceInvite=notificationData.type==="conference_invite"&&!!notificationData.conferenceId;
 if(isCall&&notificationData.callId)targetUrl.searchParams.set("gomogieCallId",notificationData.callId);
 if(isConferenceInvite)targetUrl.searchParams.set("meeting",notificationData.conferenceId);
 if((event.action==="decline"||event.action==="answer")&&(isCall||isConferenceInvite))targetUrl.searchParams.set("gomogieCallAction",event.action);
 const target=targetUrl.href;
 event.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(async clients=>{
  const existing=clients.find(client=>client.url.startsWith(self.location.origin)&&typeof client.navigate==="function");
  if(existing){
   try{await existing.navigate(target);return await existing.focus()}catch(error){console.warn("Notification navigation failed; opening a fresh GomoGie window",error)}
  }
  return self.clients.openWindow(target);
 }));
});
