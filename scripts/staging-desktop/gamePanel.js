const byId=id=>document.getElementById(id);
const input=byId("code"),message=byId("status");
let pending=false;
byId("open").onclick=async()=>{
  try{if(await window.pair.open())return;}catch{ /* Show the fixed staging address below. */ }
  message.textContent="Open staging.erafield.net/desktop in your browser.";
};
byId("cancel").onclick=()=>window.close();
document.querySelector("form").onsubmit=async event=>{
  event.preventDefault();
  if(pending)return;
  const code=input.value.trim();
  input.value="";
  if(!/^[a-zA-Z0-9_-]{32}$/.test(code)){
    message.textContent="Paste the 32-character desktop code.";input.focus();return;
  }
  pending=true;
  input.disabled=byId("open").disabled=byId("submit").disabled=true;
  message.textContent="Connecting…";
  let result;
  try{result=await window.pair.link(code);}catch{ result="unavailable"; }
  if(result==="linked"){window.close();return;}
  message.textContent=result==="different_owner"?"Reopen the staging game to switch accounts.":
    result==="bad_code"?"Invalid or expired code. Request a new one.":"Could not connect. Try a new code.";
  pending=false;
  input.disabled=byId("open").disabled=byId("submit").disabled=false;
  input.focus();
};
