/* Apply the saved appearance before the first stylesheet paints. */
(function(){
 "use strict";
 var host=window.location.hostname.toLowerCase();
 var legacyHost=host==="terajuciptabina-eng.github.io";
 var path=window.location.pathname;
 if(legacyHost&&(path==="/GomoGie"||path.indexOf("/GomoGie/")===0)){
  var suffix=path.slice("/GomoGie".length)||"/";
  window.location.replace("https://hellogomogie.com"+suffix+window.location.search+window.location.hash);
  return;
 }
 try{
  const preference=localStorage.getItem("gomogie-theme")||"system";
  const theme=preference==="dark"||preference==="light"?preference:(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");
  document.documentElement.dataset.theme=theme;
  document.documentElement.dataset.themePreference=["light","dark","system"].includes(preference)?preference:"system";
 }catch{
  document.documentElement.dataset.theme="light";
  document.documentElement.dataset.themePreference="system";
 }
})();