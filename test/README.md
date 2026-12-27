# 测试 · Tests

在项目根目录运行以下命令。需要 Node.js 22.14+、FFmpeg 和 FFprobe。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 离线检查链接解析、翻译、转码和文件下载 |
| `node test/live.mjs` | 用内置短片快速检查服务器的转码环境 |
| `node test/live.mjs "<公开帖子链接>"` | 访问上游并尝试转换指定媒体 |

Run these commands from the repository root. The test suite works offline. Pass a quoted public post URL to the last command only when you want to check upstream access.
