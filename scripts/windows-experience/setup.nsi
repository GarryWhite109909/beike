Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
Var OldDir
Var Stage
Var Problem
Var SetupLock
Name "知序教研体验版"
OutFile "Beike-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\BeikeExperience"
RequestExecutionLevel user
SetCompress off
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\BeikeExperience"
InstallDirRegKey HKCU "${REGKEY}" "InstallLocation"
!define MUI_WELCOMEPAGE_TEXT "知序教研在独立 Windows 窗口中运行。下一步可选择程序目录。课程和设置保存在本机。缺少 WebView2 时需要联网安装微软运行时。$\r$\n$\r$\n请在左下角头像 → 设置 → 模型服务中填写自己的 API 信息，然后在课程模型配置中选择模型。"
!insertmacro MUI_PAGE_WELCOME
!define MUI_DIRECTORYPAGE_TEXT_TOP "请先退出知序。可在原位置升级，也可选择新位置。安装程序会自动移除旧版，保留本机课程和模型设置。已有其他文件的目录将使用独立子文件夹。"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE DirectoryLeave
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Beike.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动知序教研体验版"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!macro CheckClosed
  System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "Local\BeikeExperienceDesktop") p.r7'
  StrCmp $7 0 +5
  System::Call 'kernel32::CloseHandle(p r7)'
  MessageBox MB_ICONSTOP|MB_OK "请先关闭知序教研窗口，等待退出后重试。" /SD IDOK
  SetErrorLevel 1
  Abort
!macroend
!macro LockSetup
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\BeikeExperienceSetup") p.r0 ?e'
  Pop $1
  StrCpy $SetupLock $0
  ${If} $0 == 0
  ${OrIf} $1 == 183
    MessageBox MB_ICONSTOP|MB_OK "已有安装或卸载程序正在运行，请稍后重试。" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
!macroend
Function .onInit
  !insertmacro LockSetup
FunctionEnd
Function un.onInit
  !insertmacro LockSetup
FunctionEnd

Function CheckDirectory
  StrCpy $Problem ""
  ReadRegStr $OldDir HKCU "${REGKEY}" "InstallLocation"
  StrCmp $OldDir "" target
  IfFileExists "$OldDir\*.*" 0 stale
  ReadRegStr $0 HKCU "${REGKEY}" "DisplayName"
  StrCmp $0 "知序教研体验版" 0 unknown
  ReadRegStr $0 HKCU "${REGKEY}" "UninstallString"
  StrCmp $0 '"$OldDir\Uninstall.exe"' 0 unknown
  IfFileExists "$OldDir\Beike.exe" 0 unknown
  IfFileExists "$OldDir\desktop.cjs" 0 unknown
  IfFileExists "$OldDir\links.json" 0 unknown
  IfFileExists "$OldDir\Uninstall.exe" 0 unknown
  GetFullPathName $OldDir "$OldDir"
  Goto target
stale:
  StrCpy $OldDir ""
target:
  ; NSIS GetFullPathName requires the last component to exist.
  System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i 1024, w .r0, p 0) i.r1'
  IntCmp $1 1024 invalid +1 invalid
  StrCmp $1 0 invalid
  StrCpy $INSTDIR $0
  StrCmp $INSTDIR "" invalid
  ${GetRoot} "$INSTDIR" $0
  StrCmp $INSTDIR "$0\" invalid
  StrCmp $INSTDIR "$0" invalid
  StrCmp $OldDir "" fresh
  StrCmp $OldDir $INSTDIR valid
  StrLen $0 "$OldDir\"
  StrCpy $1 "$INSTDIR\" $0
  StrCmp $1 "$OldDir\" nested
fresh:
  StrCpy $5 0
checkEmpty:
  StrCmp $OldDir $INSTDIR valid
  FindFirst $3 $4 "$INSTDIR\*"
scan:
  StrCmp $4 "" empty
  StrCmp $4 "." nextFile
  StrCmp $4 ".." nextFile
  FindClose $3
  StrCmp $5 1 conflict
  StrCpy $5 1
  StrCpy $INSTDIR "$INSTDIR\BeikeExperience"
  Goto checkEmpty
nextFile:
  FindNext $3 $4
  Goto scan
empty:
  FindClose $3
valid:
  Return
conflict:
  StrCpy $Problem "该位置及其 BeikeExperience 子目录已有其他文件。请另选文件夹，或使用原安装目录。"
  Return
nested:
  StrCpy $Problem "不能将新版放在旧版的子目录中。请直接选择原安装目录，或选择其他位置。"
  Return
unknown:
  StrCpy $Problem "无法确认原安装目录中的程序文件，已停止操作以保护文件。请检查原安装目录是否完整。$\r$\n$OldDir"
  Return
invalid:
  StrCpy $Problem "请选择磁盘中的文件夹。"
FunctionEnd
Function DirectoryLeave
  StrCpy $R0 "$INSTDIR"
  Call CheckDirectory
  StrCmp $Problem "" confirm
  MessageBox MB_ICONEXCLAMATION|MB_OK "$Problem"
  Goto stay
confirm:
  StrCmp $R0 $INSTDIR accept
  MessageBox MB_ICONQUESTION|MB_YESNO "所选文件夹已有文件。是否安装到以下独立目录？$\r$\n$INSTDIR" IDYES accept
stay:
  StrCpy $INSTDIR $R0
  Abort
accept:
FunctionEnd
Section
  AddSize 665600
  !insertmacro CheckClosed
  Call CheckDirectory
  StrCmp $Problem "" prereqs
  MessageBox MB_ICONSTOP|MB_OK "$Problem" /SD IDOK
  SetErrorLevel 1
  Abort
prereqs:
  ReadRegStr $1 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  StrCmp $1 "" 0 haveWebView
  ReadRegStr $1 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  StrCmp $1 "" 0 haveWebView
  InitPluginsDir
  File /oname=$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe "MicrosoftEdgeWebview2Setup.exe"
  DetailPrint "正在安装 Microsoft Edge WebView2 运行时…"
  ClearErrors
  ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $0
  IfErrors noWebView
  StrCmp $0 0 haveWebView
noWebView:
  MessageBox MB_ICONSTOP|MB_OK "无法安装 Microsoft Edge WebView2。请联网安装该运行时后重试。" /SD IDOK
  SetErrorLevel 1
  Abort
haveWebView:
  IfFileExists "$WINDIR\Sysnative\tar.exe" +4
  MessageBox MB_ICONSTOP|MB_OK "需要带有 tar.exe 的 64 位 Windows 10 或 Windows 11。" /SD IDOK
  SetErrorLevel 1
  Abort
  SetRegView 64
  ReadRegDWORD $1 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
  SetRegView 32
  StrCmp $1 1 ready
  MessageBox MB_ICONQUESTION|MB_YESNO "本机缺少 Microsoft Visual C++ x64 运行库。要打开随附的微软安装程序吗？" /SD IDNO IDYES runtimes
  SetErrorLevel 1
  Abort
runtimes:
  InitPluginsDir
  File /oname=$PLUGINSDIR\vc_redist.x64.exe "vc_redist.x64.exe"
  ClearErrors
  ExecShellWait "runas" "$PLUGINSDIR\vc_redist.x64.exe" "/install /norestart" SW_SHOWNORMAL $0
  IfErrors fail
  StrCmp $0 0 ready
  StrCmp $0 3010 ready fail
ready:
  InitPluginsDir
  File /oname=$PLUGINSDIR\upgrade.cjs "upgrade.cjs"
  ClearErrors
  SetOutPath "$INSTDIR"
  IfErrors fail
  GetTempFileName $Stage "$INSTDIR"
  IfErrors fail
  Delete "$Stage"
  System::Call 'kernel32::CreateDirectoryW(w "$Stage", p 0) i.r0'
  StrCmp $0 1 0 fail
  DetailPrint "正在准备本地运行环境…"
  ClearErrors
  File /oname=$Stage\runtime.tgz "runtime.tgz"
  IfErrors extractFailed
  nsExec::Exec '"$WINDIR\Sysnative\tar.exe" -xzf "$Stage\runtime.tgz" -C "$Stage"'
  Pop $0
  StrCmp $0 0 0 extractFailed
  Delete "$Stage\runtime.tgz"
  ClearErrors
  File /oname=$Stage\workspace.tgz "workspace.tgz"
  File /oname=$Stage\modules.tgz "modules.tgz"
  File /oname=$Stage\resources.tgz "resources.tgz"
  IfErrors extractFailed
  DetailPrint "正在解压工作台、程序依赖和本地教学资源…"
  nsExec::Exec '"$Stage\node.exe" "$PLUGINSDIR\upgrade.cjs" "$Stage" --extract'
  Pop $0
  StrCmp $0 0 0 extractFailed
  Delete "$Stage\workspace.tgz"
  Delete "$Stage\modules.tgz"
  Delete "$Stage\resources.tgz"
  ClearErrors
  WriteUninstaller "$Stage\Uninstall.exe"
  IfErrors extractFailed
  DetailPrint "正在检查程序并配置本地工作台…"
  StrCmp $OldDir "" +2
  DetailPrint "正在自动替换旧版并保留课程和设置…"
  nsExec::Exec '"$Stage\node.exe" "$PLUGINSDIR\upgrade.cjs" "$Stage" "$OldDir"'
  Pop $0
  StrCmp $0 0 installed
  StrCmp $0 2 0 upgradeFailed
  MessageBox MB_ICONEXCLAMATION|MB_OK "新版已安装。部分旧文件仍在使用，保留在原安装目录的 .beike-old- 文件夹中。" /SD IDOK
installed:
  Delete "$Stage\node.exe"
  RMDir "$Stage"
  ClearErrors
  CreateDirectory "$SMPROGRAMS\知序教研体验版"
  CreateShortcut "$SMPROGRAMS\知序教研体验版\知序教研体验版.lnk" "$INSTDIR\Beike.exe"
  CreateShortcut "$DESKTOP\知序教研体验版.lnk" "$INSTDIR\Beike.exe"
  IfErrors 0 +2
  MessageBox MB_ICONEXCLAMATION|MB_OK "系统未能创建全部快捷方式。可从 $INSTDIR\Beike.exe 启动知序。" /SD IDOK
  Delete "$SMPROGRAMS\知序教研体验版\停止后台服务.lnk"
  ClearErrors
  WriteRegStr HKCU "${REGKEY}" "DisplayName" "知序教研体验版"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "2026.12.17.5"
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\Beike.exe"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
  IfErrors 0 done
  MessageBox MB_ICONSTOP|MB_OK "程序文件已安装到 $INSTDIR，但无法写入当前账户的卸载信息。请检查账户权限后重试。" /SD IDOK
  SetErrorLevel 1
  Abort
upgradeFailed:
  CopyFiles /SILENT "$PLUGINSDIR\upgrade.log" "$TEMP\Beike-upgrade.log"
  nsExec::Exec '"$Stage\node.exe" "$PLUGINSDIR\upgrade.cjs" "$Stage" --cleanup'
  Pop $0
  Delete "$Stage\node.exe"
  RMDir "$Stage"
  SetErrorLevel 1
  MessageBox MB_ICONSTOP|MB_OK "无法替换程序文件。请退出知序，检查文件夹权限或换一个位置后重试。日志位于 $TEMP\Beike-upgrade.log。" /SD IDOK
  Abort
extractFailed:
  RMDir /r "$Stage"
fail:
  SetErrorLevel 1
  MessageBox MB_ICONSTOP|MB_OK "安装失败，请检查磁盘空间和系统 tar.exe，或查看启动日志。" /SD IDOK
  Abort
done:
SectionEnd
Section "Uninstall"
  !insertmacro CheckClosed
  ReadRegStr $0 HKCU "${REGKEY}" "InstallLocation"
  StrCmp $0 $INSTDIR +3
  SetErrorLevel 1
  Abort
  ClearErrors
  nsExec::Exec '"$INSTDIR\node.exe" "$INSTDIR\desktop.cjs" uninstall'
  Pop $0
  StrCmp $0 0 +3
  SetErrorLevel 1
  Abort
  Delete "$DESKTOP\知序教研体验版.lnk"
  Delete "$SMPROGRAMS\知序教研体验版\知序教研体验版.lnk"
  Delete "$SMPROGRAMS\知序教研体验版\停止后台服务.lnk"
  RMDir "$SMPROGRAMS\知序教研体验版"
  DeleteRegKey HKCU "${REGKEY}"
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\postgres"
  RMDir /r "$INSTDIR\licenses"
  Delete "$INSTDIR\links.json"
  Delete "$INSTDIR\verify.mjs"
  Delete "$INSTDIR\desktop.cjs"
  Delete "$INSTDIR\Beike.exe"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  MessageBox MB_ICONINFORMATION|MB_OK "已卸载程序。课程和模型设置保留在 $LOCALAPPDATA\BeikeExperience。" /SD IDOK
SectionEnd


