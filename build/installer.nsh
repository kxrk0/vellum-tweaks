; Vellum Code - custom NSIS installer logic.
;
; Adds a Cursor-style "Additional tasks" wizard page after the install
; directory page, with three opt-out tasks (all enabled by default):
;   1. Desktop shortcut
;   2. Explorer context menu ("Open with Vellum Code" for files + folders)
;   3. PATH + a `vellum` CLI shim
;
; The actual work runs in customInstall, guarded by the page's checkbox
; state. State variables default to checked in customInit so silent
; installs - and the case where the page macro is not inserted - still
; apply the tasks.

!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "WordFunc.nsh"

!ifndef HWND_BROADCAST
  !define HWND_BROADCAST 0xffff
!endif
!ifndef WM_WININICHANGE
  !define WM_WININICHANGE 0x001A
!endif
!ifndef WM_SETTEXT
  !define WM_SETTEXT 0x000C
!endif

Var VlmTasksDialog
Var VlmCbDesktop
Var VlmCbContext
Var VlmCbPath
Var VlmStateDesktop
Var VlmStateContext
Var VlmStatePath

; Rewrites the user PATH so $INSTDIR appears exactly once (_ADD 1) or not at
; all (_ADD 0). Every existing copy is stripped first: installers up to 0.4.4
; appended on each update, because electron-builder runs the old uninstaller
; before an update and it cleared the "OnPath" marker the append relied on.
; One user reached 47 copies (combined PATH 4111 characters); on the next
; environment refresh Explorer dropped the whole user PATH, so everything
; launched from it lost Python, npm, etc. At 1861 characters it kept it.
!macro VlmSetInstDirOnUserPath _ADD
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  Push $R9

  ClearErrors
  ReadRegStr $R5 HKCU "Environment" "Path"
  StrCpy $R9 "1"
  ${If} ${Errors}
    ; ReadRegStr fails both when Path is absent and when it is longer than
    ; NSIS_MAX_STRLEN (8192 in electron-builder's NSIS 3.0.4.1). Writing back
    ; in the second case would replace the user's PATH with our one entry.
    StrCpy $R7 0
    ${Do}
      ClearErrors
      EnumRegValue $R8 HKCU "Environment" $R7
      ${If} ${Errors}
      ${OrIf} $R8 == ""
        ${ExitDo}
      ${EndIf}
      ${If} $R8 == "Path"
        StrCpy $R9 "0"
        ${ExitDo}
      ${EndIf}
      IntOp $R7 $R7 + 1
    ${Loop}
  ${EndIf}

  ${If} $R9 == "0"
    DetailPrint "User PATH is longer than ${NSIS_MAX_STRLEN} characters, left unchanged. Add $INSTDIR to PATH by hand to use the 'vellum' command."
  ${Else}
    ; Semicolon-wrapped so first and last entries match like the rest. Repeat
    ; until stable: adjacent copies share a separator, so one pass leaves one.
    StrCpy $R6 ";$R5;"
    ${Do}
      StrCpy $R7 $R6
      ${WordReplace} $R7 ";$INSTDIR;" ";" "+" $R6
    ${LoopUntil} $R6 == $R7
    StrCpy $R6 $R6 "" 1
    StrCpy $R6 $R6 -1

    !if ${_ADD} == 1
      ${Do}
        StrCpy $R7 $R6 "" -1
        ${If} $R7 != ";"
          ${ExitDo}
        ${EndIf}
        StrCpy $R6 $R6 -1
      ${Loop}
      ${If} $R6 == ""
        StrCpy $R6 "$INSTDIR"
      ${Else}
        StrCpy $R6 "$R6;$INSTDIR"
      ${EndIf}
    !endif

    ${If} $R6 != $R5
      ${If} $R6 == ""
        DeleteRegValue HKCU "Environment" "Path"
      ${Else}
        WriteRegExpandStr HKCU "Environment" "Path" "$R6"
      ${EndIf}
      SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=3000
    ${EndIf}
  ${EndIf}

  ; Marker from installers up to 0.4.4; nothing reads it any more.
  DeleteRegValue HKCU "Software\VellumCode" "OnPath"
  DeleteRegKey /ifempty HKCU "Software\VellumCode"

  Pop $R9
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
!macroend

!macro customInit
  StrCpy $VlmStateDesktop ${BST_CHECKED}
  StrCpy $VlmStateContext ${BST_CHECKED}
  StrCpy $VlmStatePath ${BST_CHECKED}
!macroend

!macro customPageAfterChangeDir
  Page custom vlmTasksPageCreate vlmTasksPageLeave
!macroend

Function vlmTasksPageCreate
  ; Set the wizard header (title + subtitle) for this page. Done at runtime via
  ; the MUI header controls because MUI_HEADER_TEXT isn't defined when this
  ; include is processed.
  GetDlgItem $0 $HWNDPARENT 1037
  GetDlgItem $1 $HWNDPARENT 1038
  ${If} $LANGUAGE == 1055
    SendMessage $0 ${WM_SETTEXT} 0 "STR:Ek işlemler"
    SendMessage $1 ${WM_SETTEXT} 0 "STR:Kurulumun ayarlayacağı diğer şeyleri seçin."
  ${Else}
    SendMessage $0 ${WM_SETTEXT} 0 "STR:Additional tasks"
    SendMessage $1 ${WM_SETTEXT} 0 "STR:Choose what else the installer should set up."
  ${EndIf}

  nsDialogs::Create 1018
  Pop $VlmTasksDialog
  ${If} $VlmTasksDialog == error
    Abort
  ${EndIf}

  ; Localized strings (Turkish when the installer language is Turkish, 1055).
  ${If} $LANGUAGE == 1055
    StrCpy $R1 "Kurulum sırasında yapılacak ek işlemleri seçin, sonra İleri'ye tıklayın."
    StrCpy $R2 "Masaüstü kısayolu oluştur"
    StrCpy $R3 'Windows Gezgini sağ tık menüsüne "${PRODUCT_NAME} ile Aç" ekle'
    StrCpy $R4 "PATH'e ekle (terminalde 'vellum' komutunu kullan)"
  ${Else}
    StrCpy $R1 "Select the extra tasks to perform during installation, then click Next."
    StrCpy $R2 "Create a desktop shortcut"
    StrCpy $R3 'Add "Open with ${PRODUCT_NAME}" to the Windows Explorer context menu'
    StrCpy $R4 "Add to PATH (use the 'vellum' command in your terminal)"
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 24u "$R1"
  Pop $0

  ${NSD_CreateCheckbox} 0 34u 100% 12u "$R2"
  Pop $VlmCbDesktop
  ${NSD_SetState} $VlmCbDesktop $VlmStateDesktop

  ${NSD_CreateCheckbox} 0 52u 100% 12u "$R3"
  Pop $VlmCbContext
  ${NSD_SetState} $VlmCbContext $VlmStateContext

  ${NSD_CreateCheckbox} 0 70u 100% 12u "$R4"
  Pop $VlmCbPath
  ${NSD_SetState} $VlmCbPath $VlmStatePath

  nsDialogs::Show
FunctionEnd

Function vlmTasksPageLeave
  ${NSD_GetState} $VlmCbDesktop $VlmStateDesktop
  ${NSD_GetState} $VlmCbContext $VlmStateContext
  ${NSD_GetState} $VlmCbPath $VlmStatePath
FunctionEnd

!macro customInstall
  ${If} $VlmStateDesktop == ${BST_CHECKED}
    CreateShortcut "$DESKTOP\${PRODUCT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${EndIf}

  ${If} $VlmStateContext == ${BST_CHECKED}
    WriteRegStr HKCU "Software\Classes\*\shell\VellumCode" "" "Open with ${PRODUCT_NAME}"
    WriteRegStr HKCU "Software\Classes\*\shell\VellumCode" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
    WriteRegStr HKCU "Software\Classes\*\shell\VellumCode\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

    WriteRegStr HKCU "Software\Classes\Directory\shell\VellumCode" "" "Open with ${PRODUCT_NAME}"
    WriteRegStr HKCU "Software\Classes\Directory\shell\VellumCode" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
    WriteRegStr HKCU "Software\Classes\Directory\shell\VellumCode\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

    WriteRegStr HKCU "Software\Classes\Directory\Background\shell\VellumCode" "" "Open with ${PRODUCT_NAME}"
    WriteRegStr HKCU "Software\Classes\Directory\Background\shell\VellumCode" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
    WriteRegStr HKCU "Software\Classes\Directory\Background\shell\VellumCode\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%V"'
  ${EndIf}

  ${If} $VlmStatePath == ${BST_CHECKED}
    FileOpen $0 "$INSTDIR\vellum.cmd" w
    FileWrite $0 '@echo off$\r$\n'
    FileWrite $0 'start "" "%~dp0${APP_EXECUTABLE_FILENAME}" %*$\r$\n'
    FileClose $0

    !insertmacro VlmSetInstDirOnUserPath 1
  ${EndIf}
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\*\shell\VellumCode"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\VellumCode"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\VellumCode"
  ; Also runs before an update; the new installer adds the entry back when
  ; its PATH task is checked.
  !insertmacro VlmSetInstDirOnUserPath 0
  Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
  Delete "$INSTDIR\vellum.cmd"
!macroend
