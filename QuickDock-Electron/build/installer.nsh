!include "nsDialogs.nsh"
!include "LogicLib.nsh"

!ifndef BUILD_UNINSTALLER
  Var QDDesktop
  Var QDStartup
  Var QDDesktopCheck
  Var QDStartupCheck

  !macro customPageAfterChangeDir
    Page custom QDOptions QDOptionsLeave

  Function QDOptions
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "安装选项" "选择需要的快捷方式和启动行为。"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateCheckbox} 0 10u 100% 15u "创建桌面快捷方式"
    Pop $QDDesktopCheck
    ${NSD_CreateCheckbox} 0 36u 100% 15u "登录 Windows 时启动 QuickDock"
    Pop $QDStartupCheck
    ${NSD_CreateLabel} 12u 54u 92% 25u "开启自启会替换当前用户的旧版 QuickDock 同名启动项。"
    Pop $0
    ${NSD_CreateLabel} 0 88u 100% 32u "首次安装使用空白配置。需要旧版数据时，请在设置中选择“导入旧版数据”。"
    Pop $0
    ${If} $QDDesktop == 1
      ${NSD_Check} $QDDesktopCheck
    ${EndIf}
    ${If} $QDStartup == 1
      ${NSD_Check} $QDStartupCheck
    ${EndIf}
    nsDialogs::Show
  FunctionEnd

  Function QDOptionsLeave
    ${NSD_GetState} $QDDesktopCheck $QDDesktop
    ${NSD_GetState} $QDStartupCheck $QDStartup
  FunctionEnd
  !macroend
!endif

!macro customInstall
  FileOpen $0 "$INSTDIR\QuickDock.installed" w
  FileWrite $0 "installed"
  FileClose $0
  ${If} $QDDesktop == 1
    CreateShortcut "$DESKTOP\QuickDock.lnk" "$appExe" "" "$appExe" 0
    WriteRegStr SHELL_CONTEXT "Software\QuickDock\Installer" "DesktopTarget" "$appExe"
    WinShell::SetLnkAUMI "$DESKTOP\QuickDock.lnk" "${APP_ID}"
  ${EndIf}
  ${If} $QDStartup == 1
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "QuickDock" '"$appExe" --autostart'
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "QuickDock"
    ${If} $0 == '"$INSTDIR\QuickDock.exe" --autostart'
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "QuickDock"
    ${EndIf}
    ${If} ${FileExists} "$DESKTOP\QuickDock.lnk"
      ReadRegStr $0 SHELL_CONTEXT "Software\QuickDock\Installer" "DesktopTarget"
      ${If} $0 == "$INSTDIR\QuickDock.exe"
        Delete "$DESKTOP\QuickDock.lnk"
        DeleteRegValue SHELL_CONTEXT "Software\QuickDock\Installer" "DesktopTarget"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
