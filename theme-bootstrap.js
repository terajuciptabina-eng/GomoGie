/* Apply the saved appearance before the first stylesheet paints. */
(function(){
 "use strict";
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