# 媒体处理 · Media pipeline

| 模块 | 职责 |
| --- | --- |
| [source.mjs](./source.mjs) | 识别分享链接，提取帖子编号，选择媒体和校验下载地址 |
| [service.mjs](./service.mjs) | 合并重复请求，控制并发和内存缓存，管理预览文件 |
| [convert.mjs](./convert.mjs) | 调用 FFprobe 检查视频，使用 FFmpeg 生成循环 GIF |

浏览器版也会打包链接解析逻辑。修改 `source.mjs` 后，请在项目根目录运行 `npm test` 和 `npm run build:static`。

The browser and server share the link parser. Rebuild the standalone page after changing it.
