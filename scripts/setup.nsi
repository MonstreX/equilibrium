; The installer for Windows (ADR-0017), compiled by `setup.ts`, which gives the names in capitals and the texts.
; It keeps to the rules of `src/main/env/installation.ts`: the new build is written beside the app and takes its place only
; when it is whole, the build before stays as `<folder>.previous`, and only folders with `build.json` are ever touched.
; The uninstaller has a folder of its own, because an update of the app replaces the whole folder of the app.
; Without a window: /S, for the installer also a folder with /D=…, for the uninstaller /DATA if the projects and settings
; shall go, too. How it ends then: 0 done, 2 the app is open or its folder in use, 3 the folder
; does not do, 4 not all could be copied or deleted, 5 this Windows is too old or a newer version is there.

ManifestDPIAware true
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!include LogicLib.nsh
!include x64.nsh
!include WinVer.nsh
!include FileFunc.nsh
!include WordFunc.nsh
!include nsDialogs.nsh
!include MUI2.nsh
!include Win\COM.nsh
!include Win\Propkey.nsh

!define ABOUT "build.json"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${NAME}"
!define OWN "$LOCALAPPDATA\${NAME} Setup"
!define DATA "$APPDATA\${NAME}"
!define /ifndef FILE_ATTRIBUTE_DIRECTORY 0x10
!define /ifndef FILE_ATTRIBUTE_REPARSE_POINT 0x400

Name "${NAME}"
OutFile "${OUT}"
BrandingText "${NAME} ${VERSION}"
InstallDir "$LOCALAPPDATA\Programs\${NAME}"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"

Var problem
Var hasRoom
Var agreed
Var isUpdate
Var dataBox
Var withData
Var isLeft
Var kept

;--- Pages

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${PICTURE}"
!define MUI_ABORTWARNING
!define MUI_CUSTOMFUNCTION_GUIINIT refuseWrong
!define MUI_LANGDLL_ALWAYSSHOW
!define MUI_LANGDLL_WINDOWTITLE "${NAME} - $(own_language)"
!define MUI_LANGDLL_INFO "$(own_chooseLanguage)"
!define MUI_LANGDLL_REGISTRY_ROOT HKCU
!define MUI_LANGDLL_REGISTRY_KEY "${KEY}"
!define MUI_LANGDLL_REGISTRY_VALUENAME "SetupLanguage"

!define MUI_PAGE_CUSTOMFUNCTION_PRE skipKnownFolder
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE checkFolder
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION startApp
; The second box of this page is meant for a file to read.
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(own_desktop)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION addToDesktop
!define MUI_PAGE_CUSTOMFUNCTION_SHOW keepDesktop
!insertmacro MUI_PAGE_FINISH

UninstPage custom un.askPage un.readPage
!insertmacro MUI_UNPAGE_INSTFILES

!macro Describe language
  VIAddVersionKey /LANG=${language} "ProductName" "${NAME}"
  VIAddVersionKey /LANG=${language} "FileDescription" "${NAME}"
  VIAddVersionKey /LANG=${language} "FileVersion" "${VERSION}"
  VIAddVersionKey /LANG=${language} "ProductVersion" "${VERSION}"
  VIAddVersionKey /LANG=${language} "LegalCopyright" "${COPYRIGHT}"
!macroend
VIProductVersion "${VERSION}.0"
; The languages and the texts that begin with `own_`.
!include /CHARSET=UTF8 "${TEXTS}"
!insertmacro MUI_RESERVEFILE_LANGDLL

;--- What both programs need

; Nobody can write to a program that runs. The core of the app is the same program.
!macro LookIfOpen program
  ${If} ${FileExists} "${program}"
    ClearErrors
    FileOpen $0 "${program}" a
    ${If} ${Errors}
      StrCpy $1 1
    ${Else}
      FileClose $0
    ${EndIf}
  ${EndIf}
!macroend

!macro ForBoth un
  ; The user may also have started the version before.
  Function ${un}refuseIfOpen
    again:
    StrCpy $1 0
    !insertmacro LookIfOpen "$INSTDIR\${PROGRAM}"
    !insertmacro LookIfOpen "$INSTDIR\${START}"
    !insertmacro LookIfOpen "$INSTDIR.previous\${PROGRAM}"
    !insertmacro LookIfOpen "$INSTDIR.old\${PROGRAM}"
    !insertmacro LookIfOpen "$INSTDIR.new\${PROGRAM}"
    ${If} $1 = 1
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(own_open)" /SD IDCANCEL IDRETRY again
      SetErrorLevel 2
      Abort
    ${EndIf}
  FunctionEnd

  ; Moves the folder $0 to $1, or sets the error flag. An antivirus may hold a new file for a moment.
  Function ${un}move
    StrCpy $2 0
    ${Do}
      ClearErrors
      Rename "$0" "$1"
      ; Asking for the error flag also clears it.
      ${IfNot} ${Errors}
        Return
      ${EndIf}
      Sleep 250
      IntOp $2 $2 + 1
    ${LoopUntil} $2 = 20
    SetErrors
  FunctionEnd

  ; Tells in $R1 whether the folder $0 only leads to another one.
  Function ${un}isLink
    StrCpy $R1 0
    System::Call 'kernel32::GetFileAttributes(w r0) i .R1'
    IntOp $R1 $R1 & ${FILE_ATTRIBUTE_REPARSE_POINT}
  FunctionEnd

  ; Deletes the folder $0 with all that is in it but the file $kept. Not `RMDir /r`: that also empties the folders that
  ; links lead to. Of a link only the link itself goes.
  Function ${un}removeTree
    Call ${un}isLink
    ${If} $R1 <> 0
      RMDir "$0"
      Return
    ${EndIf}
    Push $1
    Push $2
    Push $3
    Push $4
    FindFirst $1 $2 "$0\*.*"
    ${DoWhile} $2 != ""
      ${If} $2 != "."
      ${AndIf} $2 != ".."
      ${AndIf} "$0\$2" != $kept
        StrCpy $3 "$0\$2"
        System::Call 'kernel32::GetFileAttributes(w r3) i .r4'
        IntOp $4 $4 & ${FILE_ATTRIBUTE_DIRECTORY}
        ${If} $4 = 0
          Delete "$3"
        ${Else}
          Push $0
          StrCpy $0 $3
          Call ${un}removeTree
          Pop $0
        ${EndIf}
      ${EndIf}
      FindNext $1 $2
    ${Loop}
    FindClose $1
    RMDir "$0"
    Pop $4
    Pop $3
    Pop $2
    Pop $1
  FunctionEnd

  ; Deletes the folder $0 if it is ours. The description goes last, and is no longer that of a whole build: what an
  ; interrupted deletion leaves is still known as ours.
  Function ${un}discard
    ${If} ${FileExists} "$0\${ABOUT}"
      Call ${un}isLink
      ${If} $R1 = 0
        Call ${un}mark
        StrCpy $kept "$0\${ABOUT}"
        Call ${un}removeTree
        Delete "$kept"
        StrCpy $kept ""
      ${EndIf}
      RMDir "$0"
      ${If} ${FileExists} "$0\*.*"
        StrCpy $isLeft 1
        Call ${un}mark
      ${EndIf}
    ${EndIf}
  FunctionEnd

  ; Writes into the folder $0 that it is ours, but no whole build. Sets the error flag if that is not possible.
  Function ${un}mark
    ClearErrors
    FileOpen $1 "$0\${ABOUT}" w
    ${If} ${Errors}
      SetErrors
      Return
    ${EndIf}
    FileWrite $1 '{"unfinished":true}'
    FileClose $1
  FunctionEnd
!macroend
!insertmacro ForBoth ""
!insertmacro ForBoth "un."

!macro Move from to
  StrCpy $0 "${from}"
  StrCpy $1 "${to}"
  Call ${UN}move
!macroend
!define Move "!insertmacro Move"

; Back to where it was, if it has been moved at all.
!macro MoveBack from to
  ${If} ${FileExists} "${from}\*.*"
    ${Move} "${from}" "${to}"
  ${EndIf}
!macroend
!define MoveBack "!insertmacro MoveBack"

!macro Discard folder
  StrCpy $0 "${folder}"
  Call ${UN}discard
!macroend
!define Discard "!insertmacro Discard"

;--- The installer

!define UN ""

Function .onInit
  ; A second start while the first one still unpacks itself.
  System::Call 'kernel32::CreateMutex(p 0, i 0, w "${NAME} Setup") p .r0 ?e'
  Pop $0
  ${If} $0 = 183
    Quit
  ${EndIf}
  ; The texts follow the choice only after this function, so nothing else is said here.
  !insertmacro MUI_LANGDLL_DISPLAY
FunctionEnd

Function refuseWrong
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "$(own_needs)" /SD IDOK
    SetErrorLevel 5
    Quit
  ${EndIf}
  Call askAboutNewer
  ${If} $agreed != $INSTDIR
    SetErrorLevel 5
    Quit
  ${EndIf}
FunctionEnd

; The version of the app in the folder, in $R2: `"version": "1.2.3"` in a line of its own or as the first fact of a line.
Function readVersion
  StrCpy $R2 ""
  ClearErrors
  FileOpen $1 "$INSTDIR\${ABOUT}" r
  ${If} ${Errors}
    Return
  ${EndIf}
  ${Do}
    ClearErrors
    FileRead $1 $2
    ${If} ${Errors}
      ${ExitDo}
    ${EndIf}
    ${WordFind} "$2" '"' "+2" $3
    ${If} $3 == "version"
      ${WordFind} "$2" '"' "+4" $R2
      ${ExitDo}
    ${EndIf}
  ${Loop}
  FileClose $1
  ClearErrors
FunctionEnd

; Asks before a newer app is replaced, once for a folder. $agreed is the folder that may be used.
Function askAboutNewer
  ${If} $agreed == $INSTDIR
    Return
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\${ABOUT}"
    Call readVersion
    ${VersionCompare} "$R2" "${VERSION}" $0
    ${If} $0 = 1
      MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$(own_older)" /SD IDNO IDYES goOn
      Return
      goOn:
    ${EndIf}
  ${EndIf}
  StrCpy $agreed $INSTDIR
FunctionEnd

; An installed app is updated where it is.
Function skipKnownFolder
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} $0 == $INSTDIR
  ${AndIf} ${FileExists} "$INSTDIR\${ABOUT}"
    Abort
  ${EndIf}
FunctionEnd

!macro RefuseForeign folder text
  ${DirState} "${folder}" $0
  ${If} $0 = 1
  ${AndIfNot} ${FileExists} "${folder}\${ABOUT}"
    StrCpy $problem "${text}"
    Return
  ${EndIf}
!macroend

!define IN_THE_WAY "$(own_inTheWay)$\r$\n$\r$\n$INSTDIR"

; Makes the empty folder for the new build, or tells in $problem why not. Only after `refuseIfOpen`: an app that is open may
; have its own next version there.
Function prepare
  StrCpy $problem ""
  !insertmacro RefuseForeign "$INSTDIR" "$(own_foreign)"
  !insertmacro RefuseForeign "$INSTDIR.new" "${IN_THE_WAY}.new"
  !insertmacro RefuseForeign "$INSTDIR.previous" "${IN_THE_WAY}.previous"
  !insertmacro RefuseForeign "$INSTDIR.old" "${IN_THE_WAY}.old"
  ; Empty ones belong to nobody, but would be in the way of the moves.
  RMDir "$INSTDIR.previous"
  RMDir "$INSTDIR.old"
  ${Discard} "$INSTDIR.new"
  CreateDirectory "$INSTDIR.new"
  StrCpy $0 "$INSTDIR.new"
  Call mark
  ${If} ${Errors}
    RMDir "$INSTDIR.new"
    StrCpy $problem "$(own_noAccess)"
  ${Else}
    StrCpy $hasRoom 1
  ${EndIf}
FunctionEnd

Function checkFolder
  Call refuseIfOpen
  Call askAboutNewer
  ${If} $agreed != $INSTDIR
    Abort
  ${EndIf}
  Call prepare
  ${If} $problem != ""
    MessageBox MB_OK|MB_ICONEXCLAMATION "$problem"
    Abort
  ${EndIf}
FunctionEnd

!macro Fail text level
  MessageBox MB_OK|MB_ICONSTOP "${text}" /SD IDOK
  SetErrorLevel ${level}
  Abort
!macroend

; Without the number of the app Windows shows no notifications of it.
Function introduce
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r1 ""
  ${If} $1 P<> 0
    ${IUnknown::QueryInterface} $1 '("${IID_IPersistFile}",.r2)'
    ${IUnknown::QueryInterface} $1 '("${IID_IPropertyStore}",.r3)'
    ${If} $2 P<> 0
    ${AndIf} $3 P<> 0
      ${IPersistFile::Load} $2 '("$0",${STGM_READWRITE})'
      System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r4'
      System::Call '*(&w128 "${NAME}")p.r5'
      System::Call '*(&i2 ${VT_LPWSTR},&i6 0,p r5,p 0)p.r6'
      ${IPropertyStore::SetValue} $3 '($4,$6)'
      ${IPropertyStore::Commit} $3 ""
      ${IPersistFile::Save} $2 '("$0",1)'
      System::Free $4
      System::Free $5
      System::Free $6
    ${EndIf}
    !insertmacro ComHlpr_SafeRelease $3
    !insertmacro ComHlpr_SafeRelease $2
    ${IUnknown::Release} $1 ""
  ${EndIf}
FunctionEnd

!macro AddShortcut file
  ; It starts the app beside its folder: Windows does not move a folder that a program works in.
  ${GetParent} "$INSTDIR" $0
  SetOutPath "$0"
  CreateShortCut "${file}" "$INSTDIR\${START}"
  StrCpy $0 "${file}"
  Call introduce
!macroend

Section
  ${If} ${Silent}
    Call refuseWrong
  ${EndIf}
  Call refuseIfOpen
  Call prepare
  ${If} $problem != ""
    !insertmacro Fail "$problem" 3
  ${EndIf}

  ClearErrors
  !include /CHARSET=UTF8 "${FILES}"
  ${If} ${Errors}
    !insertmacro Fail "$(own_incomplete)" 4
  ${EndIf}
  ; The description comes last: only a whole build has one.
  File "${BUILD}\${ABOUT}"
  ${If} ${Errors}
    !insertmacro Fail "$(own_incomplete)" 4
  ${EndIf}
  SetOutPath "$TEMP"

  ; An empty folder that the user has made for the app.
  RMDir "$INSTDIR"
  ${If} ${FileExists} "$INSTDIR.previous\*.*"
    ${Discard} "$INSTDIR.old"
  ${ElseIf} ${FileExists} "$INSTDIR.old\*.*"
    ${Move} "$INSTDIR.old" "$INSTDIR.previous"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\*.*"
    StrCpy $isUpdate 1
    ${If} ${FileExists} "$INSTDIR.previous\*.*"
      ${Move} "$INSTDIR.previous" "$INSTDIR.old"
      ${If} ${Errors}
        !insertmacro Fail "$(own_held)" 2
      ${EndIf}
    ${EndIf}
    ${Move} "$INSTDIR" "$INSTDIR.previous"
    ${If} ${Errors}
      ${MoveBack} "$INSTDIR.old" "$INSTDIR.previous"
      !insertmacro Fail "$(own_held)" 2
    ${EndIf}
  ${EndIf}
  ${Move} "$INSTDIR.new" "$INSTDIR"
  ${If} ${Errors}
    ${If} $isUpdate = 1
      ${MoveBack} "$INSTDIR.previous" "$INSTDIR"
      ${MoveBack} "$INSTDIR.old" "$INSTDIR.previous"
    ${EndIf}
    !insertmacro Fail "$(own_held)" 2
  ${EndIf}
  ${Discard} "$INSTDIR.old"

  SetOutPath "${OWN}"
  WriteUninstaller "${OWN}\uninstall.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\${PROGRAM}"
  WriteRegStr HKCU "${KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${KEY}" "URLInfoAbout" "${PAGE}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"${OWN}\uninstall.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"${OWN}\uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" ${KILOBYTES}
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  !insertmacro MUI_LANGDLL_SAVELANGUAGE
  !insertmacro AddShortcut "$SMPROGRAMS\${NAME}.lnk"
  ; An earlier try may have left another number.
  SetErrorLevel 0
SectionEnd

Function .onInstFailed
  SetOutPath "$TEMP"
  ${If} $hasRoom = 1
    ${Discard} "$INSTDIR.new"
  ${EndIf}
FunctionEnd

; Who has deleted the shortcut does not get it back with every version.
Function keepDesktop
  ${If} $isUpdate = 1
    ${NSD_Uncheck} $mui.FinishPage.ShowReadme
  ${EndIf}
FunctionEnd

Function addToDesktop
  !insertmacro AddShortcut "$DESKTOP\${NAME}.lnk"
FunctionEnd

Function startApp
  ${GetParent} "$INSTDIR" $0
  SetOutPath "$0"
  Exec '"$INSTDIR\${START}"'
FunctionEnd

;--- The uninstaller

!undef UN
!define UN "un."

Function un.onInit
  !insertmacro MUI_UNGETLANGUAGE
  ReadRegStr $INSTDIR HKCU "${KEY}" "InstallLocation"
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/DATA" $1
  ${IfNot} ${Errors}
    StrCpy $withData ${BST_CHECKED}
  ${EndIf}
FunctionEnd

; Deletes the shortcut $0 if it starts this copy of the app: another one may have made it since under the same name.
Function un.deleteShortcut
  StrCpy $3 ""
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r1 ""
  ${If} $1 P<> 0
    ${IUnknown::QueryInterface} $1 '("${IID_IPersistFile}",.r2)'
    ${If} $2 P<> 0
      ${IPersistFile::Load} $2 '("$0",0)'
      ${IShellLink::GetPath} $1 '(.r3,${NSIS_MAX_STRLEN},0,0)'
      ${IUnknown::Release} $2 ""
    ${EndIf}
    ${IUnknown::Release} $1 ""
  ${EndIf}
  ${If} $3 == "$INSTDIR\${START}"
  ${OrIf} $3 == "$INSTDIR\${PROGRAM}"
    Delete "$0"
  ${EndIf}
FunctionEnd

Function un.askPage
  !insertmacro MUI_HEADER_TEXT "$(own_remove)" ""
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 10u "$(own_removeFrom)"
  Pop $0
  ${NSD_CreateLabel} 0 12u 100% 20u "$INSTDIR"
  Pop $0
  ${NSD_CreateLabel} 0 38u 100% 20u "$(own_whatStays)"
  Pop $0
  ${NSD_CreateCheckbox} 0 66u 100% 12u "$(own_removeData)"
  Pop $dataBox
  ${If} $withData = ${BST_CHECKED}
    ${NSD_Check} $dataBox
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function un.readPage
  ${NSD_GetState} $dataBox $withData
FunctionEnd

Section "Uninstall"
  SetOutPath "$TEMP"
  StrCpy $isLeft 0
  ${If} $INSTDIR != ""
    Call un.refuseIfOpen
    ; The app is moved there.
    RMDir "$INSTDIR.old"
    ${If} ${FileExists} "$INSTDIR.old\*.*"
    ${AndIfNot} ${FileExists} "$INSTDIR.old\${ABOUT}"
      !insertmacro Fail "${IN_THE_WAY}.old" 3
    ${EndIf}
  ${EndIf}
  ; Moved first, both the data and the app: if something in them is in use, nothing has been deleted yet. The data may also
  ; belong to another copy of the app that is open.
  ${If} $withData = ${BST_CHECKED}
    StrCpy $0 "${DATA}.deleted"
    Call un.removeTree
    ${If} ${FileExists} "${DATA}\*.*"
      ${Move} "${DATA}" "${DATA}.deleted"
      ${If} ${Errors}
        !insertmacro Fail "$(own_dataInUse)" 2
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${If} $INSTDIR != ""
    ${If} ${FileExists} "$INSTDIR\${ABOUT}"
      ${Discard} "$INSTDIR.old"
      ${Move} "$INSTDIR" "$INSTDIR.old"
      ${If} ${Errors}
        ${If} $withData = ${BST_CHECKED}
          ${MoveBack} "${DATA}.deleted" "${DATA}"
        ${EndIf}
        !insertmacro Fail "$(own_held)" 2
      ${EndIf}
    ${EndIf}
    ${Discard} "$INSTDIR.old"
    ${Discard} "$INSTDIR.new"
    ${Discard} "$INSTDIR.previous"
  ${EndIf}
  ${If} $withData = ${BST_CHECKED}
    StrCpy $0 "${DATA}.deleted"
    Call un.removeTree
    ${If} ${FileExists} "${DATA}.deleted\*.*"
      StrCpy $isLeft 1
    ${EndIf}
  ${EndIf}
  ; The entry in the list of apps stays, so that it can be tried again.
  ${If} $isLeft = 1
    !insertmacro Fail "$(own_notAll)" 4
  ${EndIf}
  StrCpy $0 "$SMPROGRAMS\${NAME}.lnk"
  Call un.deleteShortcut
  StrCpy $0 "$DESKTOP\${NAME}.lnk"
  Call un.deleteShortcut
  DeleteRegKey HKCU "${KEY}"
  Delete "${OWN}\uninstall.exe"
  RMDir "${OWN}"
SectionEnd
