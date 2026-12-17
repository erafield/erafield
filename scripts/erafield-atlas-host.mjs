// NSIS owns setup and verifies the image. A single WPF process owns all
// interactive pages. The /S path goes straight to the same guarded section.
export const setupRefusals={
 10:"blockedRunning",
 11:"blockedWorkspace",
 12:"blockedRegistration",
 13:"blockedFiles",
 14:"blockedProfile",
 15:"blockedCache",
 16:"blockedParts",
 17:"blockedStorage",
 18:"blockedMapDigest",
 19:"blockedLocation",
 20:"blockedCurrent",
 21:"blockedDiskFull"
};
const signals=["accept","maps","copy","apply","register","done","refused","failed","registration",...Object.values(setupRefusals)];

export function atlasHost(shell,channel,version,target){
 const lines=[
  'Var AtlasProcess','Var AtlasId',...signals.map(s=>'Var Signal_'+s),
  'Function .onInit',
  '  SetShellVarContext current','  StrCpy $INSTDIR "'+target+'"',
  '  IfSilent atlasSkip',
  '  InitPluginsDir','  SetOutPath "$PLUGINSDIR"',
  '  ClearErrors','  File '+shell,'  IfErrors atlasError',
  "  System::Call 'kernel32::GetCurrentProcessId() i.r0'",
  '  StrCpy $AtlasId $0'
 ];
 // Refuse existing names. Every interactive setup instance has its own PID.
 for(const s of signals)lines.push(
  "  System::Call 'kernel32::CreateEventW(p 0,i 0,i 0,w \"Local\\erafield.setup.$AtlasId."+s+"\") p.r0 ?e'",
  '  Pop $1','  StrCmp $0 0 atlasError','  StrCmp $1 183 atlasError',
  '  StrCpy $Signal_'+s+' $0'
 );
 lines.push(
  // Reviewed x86 Unicode NSIS host: STARTUPINFOW and PROCESS_INFORMATION.
  '  System::Alloc 68','  Pop $4','  StrCmp $4 0 atlasError',
  "  System::Call '*$4(i 68)'",
  '  System::Alloc 16','  Pop $5','  StrCmp $5 0 atlasError',
  "  System::Call 'kernel32::CreateProcessW(w \"$PLUGINSDIR\\setup-ui.exe\",w \"setup-ui.exe $AtlasId "+channel+" "+version+"\",p 0,p 0,i 0,i 0,p 0,w \"$PLUGINSDIR\",p r4,p r5) i.r0'",
  '  StrCmp $0 0 atlasError',
  "  System::Call '*$5(p .r6,p .r7)'",
  '  System::Free $4','  System::Free $5',
  "  System::Call 'kernel32::CloseHandle(p r7)'",
  '  StrCpy $AtlasProcess $6',
  // Wait on consent or process exit. Closing the window never implies consent.
  "  System::Call '*(p $Signal_accept,p $AtlasProcess) p.r4'",
  '  StrCmp $4 0 atlasError',
  "  System::Call 'kernel32::WaitForMultipleObjects(i 2,p r4,i 0,i -1) i.r0'",
  '  System::Free $4',
  '  StrCmp $0 0 atlasAccepted',
  '  StrCmp $0 1 0 atlasError',
  "  System::Call 'kernel32::GetExitCodeProcess(p $AtlasProcess,*i .r1) i.r0'",
  '  StrCmp $0 0 atlasError','  StrCmp $1 0 0 atlasError',
  '  SetErrorLevel 1','  Quit',
  'atlasError:',
  '  MessageBox MB_OK|MB_ICONSTOP "Could not open erafield Setup. No game files were changed."',
  '  SetErrorLevel 2','  Quit',
  'atlasAccepted:',
  '  SetSilent silent',
  'atlasSkip:',
  'FunctionEnd'
 );
 return lines;
}
export function notifyAtlas(name,terminal=false){
 if(!signals.includes(name)||name==="accept")throw Error("Invalid setup signal");
 const skip="atlasSkip_"+name;
 const lines=['  StrCmp $AtlasProcess "" '+skip,
  "  System::Call 'kernel32::SetEvent(p $Signal_"+name+") i.r8'"];
 if(terminal)lines.push(
  '  StrCmp $8 0 '+skip,
  "  System::Call 'kernel32::WaitForSingleObject(p $AtlasProcess,i -1)'",
  "  System::Call 'kernel32::CloseHandle(p $AtlasProcess)'"
 );
 lines.push(skip+':');
 return lines;
}
