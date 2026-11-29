; MSP Music custom NSIS hooks
; 原位更新逻辑由应用侧 update-state.js + updater.exe 完成。
; install-manifest.json 已通过 package.json build.files 随程序打包，无需安装器额外复制。

; 保留空的 customInstall 钩子占位，避免 electron-builder 模板缺失导致编译失败。
!macro customInstall
!macroend
