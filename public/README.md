# 前端开发 · Frontend

[app.js](./app.js) 负责预览、格式切换和系统分享。服务器版从这里加载页面，单文件版请使用 [static/index.html](../static/index.html)。

## 添加一种语言

1. 在 [languages.js](./languages.js) 添加语言代码、语言自称和完整译文，保留 `{x}`、`{format}` 和 `{n}`。
2. 如果需要区分同一种语言的不同书写系统，在 [i18n.js](./i18n.js) 中补充匹配规则。
3. 回到项目根目录运行 `node --test test/i18n.test.mjs` 和 `npm run build:static`，检查窄屏布局和下载流程。

Edit translations here, then rebuild the [standalone page](../static/index.html) from the repository root. Preserve all placeholders.
