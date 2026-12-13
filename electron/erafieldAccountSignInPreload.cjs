// Credential-only isolated preload. No contextBridge, network or page script.
// Password is never written to game state, URL, storage, logs or IPC result.
const {ipcRenderer}=require("electron");
const channel="erafield:account-dialog:submit";
if(process.isMainFrame)document.addEventListener("DOMContentLoaded",()=>{
 const form=document.getElementById("account-form"),email=document.getElementById("account-email"),password=document.getElementById("account-password"),button=document.getElementById("account-submit"),status=document.getElementById("account-status");
 if(!form||!email||!password||!button||!status)return;
 let busy=false;
 form.addEventListener("submit",async event=>{
  event.preventDefault();if(busy)return;
  busy=true;button.disabled=true;status.textContent="Signing in...";
  let address=email.value,secret=password.value;password.value="";
  try{
   const response=await ipcRenderer.invoke(channel,address,secret);
   if(response?.phase==="sign_in_denied")status.textContent="Sign-in denied. Check your email and password.";
   else if(response?.phase==="invalid_input")status.textContent="Enter a valid email and password.";
   else if(response?.phase==="busy")status.textContent="An account operation is already in progress.";
   else status.textContent="Check account status in erafield.";
  }catch{status.textContent="Sign-in could not be confirmed. Check account status in erafield.";}
  finally{address=null;secret=null;password.value="";busy=false;button.disabled=false;}
 });
 window.addEventListener("pagehide",()=>{email.value="";password.value="";},{once:true});
},{once:true});
