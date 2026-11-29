; MSP Music custom NSIS hooks
; U1/U2：重复安装自动原位更新，不弹目录选择；先把新文件暂存，交给 updater 做原子替换。

!macro customInit
  ; perMachine=false 时卸载表写在 HKCU；读取上次安装目录
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_GUID}" "InstallLocation"
  ${If} $0 != ""
    IfFileExists "$0\install-state.json" 0 legacyInstall
      StrCpy $INSTDIR "$0"
      StrCpy $MSP_UPDATE_MODE "update"
      Goto doneDetect
    legacyInstall:
      StrCpy $INSTDIR "$0"
      StrCpy $MSP_UPDATE_MODE "recover"
      Goto doneDetect
  ${EndIf}
  StrCpy $MSP_UPDATE_MODE "install"
  doneDetect:
!macroend

!macro customInstall
  ${If} $MSP_UPDATE_MODE == "update"
    ; 升级模式：把新清单暂存，写 phase=staged，真正替换交给 updater.exe
    SetOutPath "$INSTDIR\.msp-update\pending"
    File "install-manifest.json"
    WriteIniStr "$INSTDIR\install-state.json" "state" "phase" "staged"
  ${Else}
    ; 首次安装：install-manifest.json 随程序落盘
    SetOutPath "$INSTDIR"
  ${EndIf}
!macroend
