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

    ReadRegStr $0 HKCU "Software\VellumCode" "OnPath"
    ${If} $0 != "1"
      ReadRegStr $1 HKCU "Environment" "Path"
      ${If} $1 == ""
        WriteRegExpandStr HKCU "Environment" "Path" "$INSTDIR"
      ${Else}
        WriteRegExpandStr HKCU "Environment" "Path" "$1;$INSTDIR"
      ${EndIf}
      WriteRegStr HKCU "Software\VellumCode" "OnPath" "1"
      SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=3000
    ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\*\shell\VellumCode"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\VellumCode"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\VellumCode"
  DeleteRegValue HKCU "Software\VellumCode" "OnPath"
  Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
  Delete "$INSTDIR\vellum.cmd"
!macroend
