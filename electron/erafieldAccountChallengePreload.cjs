// This remote challenge window receives no game or credential API. The only
// one-way message is an opaque challenge token from its own top document.
// The provider still verifies it; this preload never asserts human identity.
const {ipcRenderer}=require("electron");
const url="https://api.erafield.net/v1/native/account-challenge";
if(process.isMainFrame&&location.href===url){
 let sent=false;
 window.addEventListener("message",event=>{
  if(sent||event.source!==window||event.origin!==location.origin||location.href!==url)return;
  const v=event.data;
  if(!v||typeof v!=="object"||v.type!=="erafield-challenge-result")return;
  if(v.phase==="solved"&&Object.keys(v).length===3&&typeof v.token==="string"&&v.token.length>0&&v.token.length<=8192&&!/[\x00-\x20\x7f]/.test(v.token)){sent=true;ipcRenderer.send("erafield:challenge:result",{phase:"solved",token:v.token});}
  else if(Object.keys(v).length===2&&["expired","unavailable"].includes(v.phase)){sent=true;ipcRenderer.send("erafield:challenge:result",{phase:v.phase});}
 });
}