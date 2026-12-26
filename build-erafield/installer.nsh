; erafield private installer notice. No external links, profile creation,
; settings writes or automatic launch hooks. Historical NSIS source is retained
; separately in build/installer.nsh with its original attribution.
!include nsDialogs.nsh
!include LogicLib.nsh

!macro customPageAfterChangeDir
  Function erafieldPrivacyPage
    !insertmacro MUI_HEADER_TEXT "Private build" "Local data and reviewed network access"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 105u "erafield uses its own local game profile. Inherited update, installation counting, Discord and community services are disabled. Using a separately approved AI provider may send game prompts and API credentials to that provider. Map and local speech model inputs require separate review. This installer does not launch the game automatically."
    Pop $0
    nsDialogs::Show
  FunctionEnd
  Page custom erafieldPrivacyPage
!macroend
