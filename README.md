<p align="center">
  <img src="./public/logo.svg" alt="LoopDrop" width="96" height="96">
</p>

<h1 align="center">LoopDrop</h1>

<p align="center"><strong>粘贴公开的 X（Twitter）帖子链接，保存循环 GIF 或原始 MP4。</strong></p>
<p align="center"><strong><a href="https://xtoolbox.win/">在线使用 LoopDrop · xtoolbox.win</a></strong></p>
<p align="center">18 种界面语言 · 手机相册保存 · 单文件静态版 · Docker 自托管</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/License-AGPL--3.0-blue"></a>
  <img alt="Formats: GIF and MP4" src="https://img.shields.io/badge/Formats-GIF%20%2B%20MP4-7156cf">
  <img alt="18 languages" src="https://img.shields.io/badge/Languages-18-teal">
  <a href="https://ko-fi.com/arselanmoney"><img alt="请我喝杯咖啡" src="https://img.shields.io/badge/%E8%AF%B7%E6%88%91%E5%96%9D%E6%9D%AF%E5%92%96%E5%95%A1-ff5e5b?logo=kofi&amp;logoColor=white"></a>
  <a href="https://github.com/arselanmoney/LoopDrop/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/arselanmoney/LoopDrop"></a>
  <a href="https://github.com/arselanmoney/LoopDrop/commits/main/"><img alt="Last commit" src="https://img.shields.io/github/last-commit/arselanmoney/LoopDrop"></a>
</p>

<p align="center">
  <a href="#项目简介">项目简介</a> · <a href="#仓库结构">仓库结构</a> · <a href="#快速入口">快速入口</a> · <a href="#许可证">许可证</a> · <strong>中文</strong> · <a href="./README.en.md">English</a>
</p>

如果 LoopDrop 帮你保存了喜欢的动图，欢迎[请我喝杯咖啡](https://ko-fi.com/arselanmoney)，帮忙分担服务器和带宽费用。每杯 1 美元，打赏完全自愿。

## 赞助商

<table>
  <tr>
    <td align="center" width="116">
      <a href="https://xbrain.win/"><img src="https://xbrain.win/media/site/xbrain/icon.webp" width="96" alt="xbrain商城"></a>
    </td>
    <td>
      <strong><a href="https://xbrain.win/">xbrain商城</a></strong><br>
      AI 代充源头，提供 ChatGPT Plus、Pro 和 Go 代充、Codex credits 充值，以及 Codex 和 Claude 登录验证技术支持。
    </td>
  </tr>
</table>

## 项目简介

X 上标为 GIF 的动图，实际播放的往往是一段 MP4。LoopDrop 可以从公开帖子中找到这段视频，生成会循环播放的 `.gif` 文件，也可以直接保存原始 `.mp4`。在手机上复制分享链接即可使用，无需打开开发者工具，也无需登录 X。

粘贴普通帖子链接、以 `/video/1` 结尾的分享链接，或来自 `video.twimg.com` 的 MP4 直链。遇到一条帖子里有多个视频，可以切换预览。想把 GIF 发到聊天里，勾选「小体积」能降低分辨率和帧率。想保留原片的声音，选择 MP4。

界面会按浏览器的语言偏好自动匹配，支持简繁中文、英语、日语、韩语等 [18 种语言](./public/languages.js)，并为阿拉伯语提供从右向左的排版。点击右上角的地球图标即可切换，正在转换的文件会保留。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| [static/index.html](./static/index.html) | 可独立部署的单个网页，内含示例短片、全部译文和浏览器 GIF 编码器 |
| [public/](./public/) | 界面、图标、主题、语言匹配和手机分享逻辑 |
| [lib/](./lib/) | 公开帖子解析、媒体下载、临时缓存和 FFmpeg 转码 |
| [server.mjs](./server.mjs) | Node.js 服务入口、接口限流和视频分段读取 |
| [deploy/](./deploy/) | 部署教程、Nginx 反向代理和 Caddy 自动 HTTPS 配置 |
| [test/](./test/) | 链接解析、多语言、格式转换和下载测试 |

## 快速入口

| 我想做什么 | 从这里开始 |
| --- | --- |
| 直接在线使用 | 打开 [xtoolbox.win](https://xtoolbox.win/)，粘贴公开的 X 帖子链接，选择 GIF 或 MP4 即可下载 |
| 只上传一个网页 | [获取单文件版](https://github.com/arselanmoney/LoopDrop/raw/refs/heads/main/static/index.html)，保存为 `index.html`，放进 HTTPS 站点根目录 |
| 用服务器转码 | [下载完整源码](https://github.com/arselanmoney/LoopDrop/archive/refs/heads/main.zip) 或使用下方命令 |
| 配置域名和证书 | [宝塔、Nginx 与 Caddy 部署教程](./deploy/README.md) |
| 编辑翻译 | 修改 [languages.js](./public/languages.js) 后运行 `npm run build:static` |
| 反馈问题 | [提交 Issue](https://github.com/arselanmoney/LoopDrop/issues)，请注明浏览器、设备和出错步骤，避免附上私密链接 |

### 用 Docker 启动

安装 Docker Engine 和 Compose v2 后运行以下命令。

```sh
git clone https://github.com/arselanmoney/LoopDrop.git
cd LoopDrop
docker compose up -d --build
```

在运行 Docker 的电脑上打开 [本机页面](http://127.0.0.1:3210/)，点「试试示例」。这一步使用内置短片。再粘贴一条公开帖子链接，验证网络能否访问媒体服务。部署到远程服务器时，使用 [反向代理](./deploy/nginx.conf) 或 [Caddy](./deploy/README.md) 为域名启用 HTTPS。

### 保存到手机

1. 在 X 上点「分享」→「复制链接」，回到 LoopDrop 粘贴并点「解析链接」。
2. 选择 GIF 或 MP4，等待预览下方显示文件大小。
3. iPhone 上点「分享」并选择「存储图像」或「存储视频」。也可以长按动图。Android 上可在浏览器的下载记录或「下载」文件夹中查看。

### 使用限制与隐私

- 首页按公网 IP 累计去重，同一 IP 刷新、再次访问只计一次。共用网络出口的用户可能合并计数，切换网络可能重复计数。统计保存带密钥的 IP 摘要、地区、首次来源渠道、时间、广告和打赏按钮的点击状态，不保存明文 IP。
- 服务器版的 [管理后台](./deploy/README.md#管理后台) 提供访客地图、来源、下载趋势及 CSV 导出。广告和打赏按钮的点击分别按 IP 去重，每天北京时间 00:00 重计。打赏统计只包括网站内的点击，不含 README 直达链接或实际收款信息。
- 服务器版累计统计 GIF 和 MP4 下载次数。首页分别保留最近下载的 30 段视频和下载次数最多的 30 段视频。两榜重叠的视频只存一份。同一源视频的 GIF 和 MP4 共用一张卡片，每种格式保留最近公开分享的版本。榜单缩略图从头到尾静音循环播放，预览不计入下载次数。点格式按钮保存对应的完整文件，点缩略图保存最近分享的格式。每次下载仍计入总数，条目移出两个榜单后原链接失效。
- 排行榜默认按下载次数排序，前三名显示金、银、铜牌。次数相同的按最近下载时间排序，也可以切换到「最近下载」。时间按浏览器时区显示。选择 GIF 或 MP4 只统计该格式，选择「全部」合计两种格式。公开分享的下载和从榜单保存的文件都计入排名，未公开的下载只计入全站总数。
- **公开帖子和示例默认勾选「公开分享」。** 如需仅自己保存，请在下载前取消勾选。浏览器会记住选择。选择「小体积」时，分享的是完整的小体积 GIF。MP4 直链和本地转换不会公开展示。请只分享有权公开的内容。
- 静态版在本机转码，需要浏览器能访问上游媒体服务。服务器版使用 FFmpeg，上游连接失败时可尝试由浏览器直接读取。
- 仅处理公开帖子中的原生视频或动图。MP4 上限 32 MiB，GIF 转换时长上限 30 秒，输出上限 24 MiB。上游接口、跨域策略和设备性能会影响可用性。
- 历史记录保存在当前浏览器，可关闭或清空。服务器版的媒体缓存保留约 10 分钟。详见 [运行细节](./deploy/README.md#运行细节)。

## 许可证

项目采用 [GNU Affero General Public License v3.0](./LICENSE)。其他声明见 [NOTICE](./NOTICE)。LoopDrop 与 X 官方无关联，请仅保存你拥有或获准使用的内容。
