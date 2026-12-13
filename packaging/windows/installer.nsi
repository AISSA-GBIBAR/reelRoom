Unicode true
Name "Reelroom Desktop"
OutFile "..\..\dist\Reelroom-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Reelroom"
RequestExecutionLevel user
Icon "..\..\frontend\assets\Reelroom.ico"
SetCompressor /FINAL zlib
!include "MUI2.nsh"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Reelroom.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section
  SetOutPath "$INSTDIR"
  File "..\..\build\desktop\Reelroom.exe"
  File "..\..\build\desktop\ReelroomService.exe"
  File "..\..\build\desktop\*.dll"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\Reelroom Desktop.lnk" "$INSTDIR\Reelroom.exe"
  CreateShortcut "$SMPROGRAMS\Reelroom Desktop.lnk" "$INSTDIR\Reelroom.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ReelroomDesktop" "DisplayName" "Reelroom Desktop"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ReelroomDesktop" "DisplayIcon" "$INSTDIR\Reelroom.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ReelroomDesktop" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Reelroom Desktop.lnk"
  Delete "$SMPROGRAMS\Reelroom Desktop.lnk"
  Delete "$INSTDIR\Reelroom.exe"
  Delete "$INSTDIR\ReelroomService.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ReelroomDesktop"
SectionEnd
