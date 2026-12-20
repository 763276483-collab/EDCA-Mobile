# 一键打包 EDCA Android APK（所有缓存优先放在 D 盘，避免占满 C 盘）
$ErrorActionPreference = "Stop"

$ProjectDir = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectDir

# 使用本机已有的 Node 24 运行时
$NodeDir = "$env:USERPROFILE\.ai-manager\runtimes\node\24.22.0"
if (Test-Path $NodeDir) {
    $env:PATH = "$NodeDir;$env:PATH"
}
$NpmCmd = if (Test-Path "$NodeDir\npm.cmd") { "$NodeDir\npm.cmd" } else { "npm.cmd" }
$NpxCmd = if (Test-Path "$NodeDir\npx.cmd") { "$NodeDir\npx.cmd" } else { "npx.cmd" }

# 将 Gradle 缓存定向到 D 盘
if (-not $env:GRADLE_USER_HOME) {
    $env:GRADLE_USER_HOME = "D:\gradle_cache"
}
New-Item -ItemType Directory -Force -Path $env:GRADLE_USER_HOME | Out-Null

Write-Host "=== 1/4 安装前端与 Capacitor 依赖 ===" -ForegroundColor Cyan
& $NpmCmd install

Write-Host "`n=== 2/4 编译移动端 Web 资源 (dist) ===" -ForegroundColor Cyan
& $NpmCmd run build

Write-Host "`n=== 3/4 初始化并同步 Android 工程 ===" -ForegroundColor Cyan
if (-not (Test-Path "$ProjectDir\android")) {
    & $NpxCmd cap add android
}
& $NpxCmd cap sync android

# 自动探测 D 盘便携版 JDK 17 与 Android SDK
if (-not $env:JAVA_HOME -and (Test-Path "D:\Android\jdk17\bin\java.exe")) {
    $env:JAVA_HOME = "D:\Android\jdk17"
    $env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
}
if (-not $env:ANDROID_HOME -and -not $env:ANDROID_SDK_ROOT -and (Test-Path "D:\Android\Sdk")) {
    $env:ANDROID_HOME = "D:\Android\Sdk"
    $env:ANDROID_SDK_ROOT = "D:\Android\Sdk"
}

# 检查是否已配置 Java 17+ 与 Android SDK
if (-not $env:ANDROID_HOME -and -not $env:ANDROID_SDK_ROOT) {
    Write-Host "`n[提示] 尚未检测到 ANDROID_HOME 环境变量。" -ForegroundColor Yellow
    Write-Host "Android 工程已生成在：$ProjectDir\android" -ForegroundColor Green
    Write-Host "请安装 Android Studio（SDK 路径建议选 D:\Android\Sdk），然后直接用 Android Studio 打开该目录，或设置 ANDROID_HOME 后重跑本脚本即可打出 APK。"
    exit 0
}

Write-Host "`n=== 4/4 使用 Gradle 编译 Debug APK ===" -ForegroundColor Cyan
Set-Location "$ProjectDir\android"
.\gradlew.bat assembleDebug

$ApkPath = "$ProjectDir\android\app\build\outputs\apk\debug\app-debug.apk"
if (Test-Path $ApkPath) {
    Write-Host "`n[成功] APK 已生成：$ApkPath" -ForegroundColor Green
} else {
    Write-Host "`n编译完成，请在 android\app\build\outputs\apk\ 下查看输出文件。" -ForegroundColor Yellow
}
