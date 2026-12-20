# EDCA Mobile（Android APK · 手机 / 折叠屏 / 平板自适应）

目录：`D:\EDCA_Desktop_Release\edca_mobile`

## 1. 屏幕自适应布局说明
应用复用 EDCA Desktop v0.9 的深色星海 / 浅色极简视觉体系，并按窗口宽度实时响应（折叠屏展开/合上、平板横竖屏旋转时无缝切换）：
- **手机 / 折叠屏外屏（`< 680px`）**：底部三标签导航（记忆库 / 群聊协作 / 云端连接），列表与聊天单栏切换，成员与分工任务以右侧抽屉滑出。
- **折叠屏展开 / 紧凑平板（`680px ~ 1099px`）**：顶部导航 + 双栏分屏（左侧群聊/记忆列表 + 右侧对话/详情），群成员与分工任务支持随时滑出。
- **大屏平板横屏（`>= 1100px`）**：完整三栏布局（左群聊列表、中对话流、右成员与任务看板），与电脑端 EDCA 体验一致。

## 2. 立即在浏览器里预览手机/折叠屏/平板效果
```powershell
cd D:\EDCA_Desktop_Release\edca_mobile
C:\Users\76327\.ai-manager\runtimes\node\24.22.0\npm.cmd install
C:\Users\76327\.ai-manager\runtimes\node\24.22.0\npm.cmd run dev
```
打开浏览器后按 `F12` 切到设备模拟，拖动宽度即可实时预览手机、折叠屏展开和平板三种比例。

## 3. 打包成 Android APK
运行一键脚本（自动将 Gradle 缓存指向 `D:\gradle_cache`，不占 C 盘）：
```powershell
powershell -ExecutionPolicy Bypass -File D:\EDCA_Desktop_Release\edca_mobile\scripts\build-apk.ps1
```
- 如果电脑尚未安装 Android SDK：脚本会帮你生成完整的 `android\` 原生工程。只需安装 Android Studio（将 SDK 路径设为 `D:\Android\Sdk`），用 Android Studio 打开 `D:\EDCA_Desktop_Release\edca_mobile\android`，点 **Build -> Build APK(s)** 即可导出安装包。
- 生成的 APK 位于：`D:\EDCA_Desktop_Release\edca_mobile\android\app\build\outputs\apk\debug\app-debug.apk`。

## 4. 连接电脑端 EDCA（云服务器中转 / Tailscale）
1. **获取电脑端 EDCA 访问令牌**：在电脑 PowerShell 运行：
```powershell
D:\edca_v08_venv\Scripts\python.exe -c "from pathlib import Path; import sys; sys.path.insert(0, r'D:\EDCA_Desktop_Release\edca_desktop'); from core.auth import read_ipc_secret; print(read_ipc_secret(Path(r'D:\EDCA_Desktop_Data\config\ipc_secret.bin')))"
```
2. **中转方式二选一**：
   - **云服务器中转**：参考 `relay\frps.toml.example`、`relay\frpc.toml.example`、`relay\nginx-edca-relay.conf`，将本机 `127.0.0.1:47821` 反向穿透到云服务器并套 HTTPS + 鉴权。
   - **Tailscale 直连**：手机与电脑均登录同一 Tailscale 账号后，直接填写电脑的 Tailscale 地址与端口即可测试。
3. 打开手机端 EDCA -> **云端连接** -> 填入中转地址和 `X-EDCA-Token` -> 点**保存并测试连接**。
