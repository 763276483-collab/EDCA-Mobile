# EDCA Mobile

EDCA 移动端应用（Android / 折叠屏 / 平板自适应），配合 [EDCA Desktop](https://github.com/763276483-collab/EDCA) 实现跨网长期记忆浏览、星海图谱可视化与多 Agent 群聊远程协作。

## 核心特性

- **内嵌 Tailscale (`tsnet`) 零配置私网互联**：无需安装系统 VPN 或租用服务器，支持手机与电脑端安全点对点/中继互联，独立 `:tsnet` 进程 + 多线程并发业务桥接。
- **星空记忆 UI (`Memory Starfield`)**：支持「星海 / 列表」一键切换、单指拖拽、双指缩放、按真实关键词/实体/分类连线与选中动态光效。
- **本地缓存 + 增量同步**：基于 IndexedDB 按设备隔离缓存记忆库与群聊历史，冷启动秒开渲染，后台自动核对增量变动；收到电脑端撤销授权 (`403`) 时自动清理缓存。
- **多 Agent 群聊远程协作**：实时查看电脑端 Agent 协作进度、动态思考状态与执行日志，支持一键将重要结论存入 EDCA 长期记忆。

## 快速构建

```bash
npm install
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

详细构建说明见 [BUILD_APK.md](./BUILD_APK.md)。
