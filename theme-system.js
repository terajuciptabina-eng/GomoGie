/* GomoGie Light/Dark/System theme controller. No feature state is changed. */
(function(){
 "use strict";
 const KEY="gomogie-theme";
 const root=document.documentElement;
 const media=window.matchMedia?window.matchMedia("(prefers-color-scheme: dark)"):null;
 const valid=value=>["system","light","dark"].includes(value)?value:"system";
 let preference="system";
 try{preference=valid(localStorage.getItem(KEY)||"system")}catch{}
 function resolved(){return preference==="system"?(media&&media.matches?"dark":"light"):preference}
 function render(){
  const theme=resolved();
  root.dataset.theme=theme;
  root.dataset.themePreference=preference;
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta)meta.setAttribute("content",theme==="dark"?"#0d151c":"#10202d");
  document.querySelectorAll("[data-theme-choice]").forEach(button=>{
   const active=button.dataset.themeChoice===preference;
   button.setAttribute("aria-pressed",String(active));
   button.classList.toggle("is-selected",active);
  });
  const status=document.getElementById("settingsThemeStatus");
  if(status)status.textContent=preference==="system"?"Following your device appearance setting.":("Using "+(theme==="dark"?"Dark":"Light")+" appearance on this device.");
  document.dispatchEvent(new CustomEvent("gomogie:themechange",{detail:{theme,preference}}));
 }
 function setPreference(value){
  preference=valid(value);
  try{localStorage.setItem(KEY,preference)}catch{}
  render();
 }
 document.addEventListener("click",event=>{
  const button=event.target.closest("[data-theme-choice]");
  if(!button)return;
  event.preventDefault();
  setPreference(button.dataset.themeChoice);
 });
 if(media){
  const onChange=()=>{if(preference==="system")render()};
  if(typeof media.addEventListener==="function")media.addEventListener("change",onChange);
  else if(typeof media.addListener==="function")media.addListener(onChange);
 }
 window.gomogieTheme={getPreference:()=>preference,getResolvedTheme:resolved,setPreference};
 render();
})();