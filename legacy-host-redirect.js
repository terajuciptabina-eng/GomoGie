(function(){
  "use strict";
  var hostname=window.location.hostname.toLowerCase();
  var pathname=window.location.pathname;
  if(hostname!=="terajuciptabina-eng.github.io")return;
  if(pathname!=="/GomoGie"&&pathname.indexOf("/GomoGie/")!==0)return;
  var suffix=pathname.slice("/GomoGie".length)||"/";
  window.location.replace("https://hellogomogie.com"+suffix+window.location.search+window.location.hash);
})();
