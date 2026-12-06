/* GomoGie Settings & Privacy 2.0 navigation */
(function(){
 "use strict";
 const layer=document.getElementById("settingsLayer"),dialog=layer?.querySelector(".settings-dialog"),home=document.getElementById("settingsHome"),back=document.getElementById("settingsBack"),title=document.getElementById("settingsPageTitle"),description=document.getElementById("settingsPageDescription");
 if(!layer||!dialog||!home||!back||!title||!description)return;
 const targets={profile:{selector:"#settingsEditProfile",title:"Edit profile",description:"Manage your public profile information"},username:{selector:"#usernameSettingsForm",title:"Username",description:"Your username identifies your GomoGie account"},password:{selector:"#passwordSettingsForm",title:"Password",description:"Keep your account secure"},sessions:{selector:"#revokeSessionsForm",title:"Login sessions",description:"Sign out from other devices"},notifications:{selector:"#settingsNotifications",title:"Push notifications",description:"Manage alerts on this device"},"call-sounds":{selector:"#settingsCallSounds",title:"Call sounds",description:"Manage ringtone preferences on this device"},email:{selector:"#settingsEmail",title:"Email address",description:"View the email connected to your account"},privacy:{selector:"#privacySettingsForm",title:"Privacy",description:"Control who can access your private-account posts"},deactivate:{selector:"#deactivateSettingsForm",title:"Deactivate account",description:"Temporarily hide your GomoGie account",danger:true},delete:{selector:"#deleteSettingsForm",title:"Delete account",description:"Schedule deletion with a 30-day recovery period",danger:true}};
 let backgroundScrollY=0,bodyInlineStyles=null,htmlInlineOverflow="";
 function lockBackgroundScroll(){
  if(bodyInlineStyles)return;
  backgroundScrollY=window.scrollY||window.pageYOffset||0;
  const body=document.body,root=document.documentElement;
  bodyInlineStyles={position:body.style.position,top:body.style.top,left:body.style.left,right:body.style.right,width:body.style.width,overflow:body.style.overflow};
  htmlInlineOverflow=root.style.overflow;
  root.style.overflow="hidden";
  body.style.position="fixed";body.style.top="-"+backgroundScrollY+"px";body.style.left="0";body.style.right="0";body.style.width="100%";body.style.overflow="hidden";
 }
 function unlockBackgroundScroll(){
  if(!bodyInlineStyles)return;
  const body=document.body,root=document.documentElement,styles=bodyInlineStyles;
  body.style.position=styles.position;body.style.top=styles.top;body.style.left=styles.left;body.style.right=styles.right;body.style.width=styles.width;body.style.overflow=styles.overflow;
  root.style.overflow=htmlInlineOverflow;
  bodyInlineStyles=null;
  window.scrollTo(0,backgroundScrollY);
 }
 const findDetail=selector=>{const node=dialog.querySelector(selector);return node?.closest(".settings-detail")||null};
 function reset(){dialog.classList.remove("is-settings-detail","is-settings-danger-detail");dialog.classList.add("is-settings-home");home.hidden=false;back.hidden=true;title.textContent="Settings & Privacy";description.textContent="Manage your account, privacy and preferences";dialog.querySelectorAll(".settings-detail.is-current").forEach(item=>{item.classList.remove("is-current");item.open=false});dialog.scrollTop=0}
 function showTarget(key){const config=targets[key],detail=config&&findDetail(config.selector);if(!config||!detail)return;dialog.classList.remove("is-settings-home","is-settings-danger-detail");dialog.classList.add("is-settings-detail");if(config.danger)dialog.classList.add("is-settings-danger-detail");home.hidden=true;dialog.querySelectorAll(".settings-detail.is-current").forEach(item=>{item.classList.remove("is-current");item.open=false});detail.classList.add("is-current");detail.open=true;back.hidden=false;title.textContent=config.title;description.textContent=config.description;dialog.scrollTop=0;requestAnimationFrame(()=>detail.scrollIntoView({block:"nearest",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"}))}
 Object.entries(targets).forEach(([key,config])=>{const detail=findDetail(config.selector);if(detail)detail.dataset.settingsKey=key});
 document.querySelectorAll("[data-gomogie-icon]").forEach(node=>{const key=node.dataset.gomogieIcon;if(typeof window.navIcon==="function")node.innerHTML=window.navIcon(key,"settings-icon-svg")});
 home.addEventListener("click",event=>{const button=event.target.closest("[data-settings-target]");if(button&&home.contains(button))showTarget(button.dataset.settingsTarget)});
 back.addEventListener("click",reset);
 layer.addEventListener("keydown",event=>{if(event.key==="Escape"&&dialog.classList.contains("is-settings-detail")){event.stopPropagation();reset()}});
 const open=()=>{if(!currentUser){openAuth("login");return}reset();syncSettingsProfileCard();syncAccountSettingsFields();syncDeveloperSettingsEntry();lockBackgroundScroll();layer.hidden=false};
 const close=()=>{reset();layer.hidden=true;unlockBackgroundScroll()};
 window.openAccountSettings=open;window.closeAccountSettings=close;
 document.getElementById("accountMenuButton")?.addEventListener("click",event=>{event.preventDefault();event.stopImmediatePropagation();open()},true);
 document.getElementById("closeSettings")?.addEventListener("click",close,true);
 layer.addEventListener("click",event=>{if(event.target===layer)close()});
 reset();
})();