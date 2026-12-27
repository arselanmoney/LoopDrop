# LoopDrop 部署与维护

[返回项目首页](../README.md) · [English quick start](../README.en.md#quick-start)

粘贴一条公开的 X 或 Twitter 帖子链接，即可预览、下载循环 GIF 或保留原 MP4。手机可以用系统分享面板保存到相册。全站无需账户、数据库或开发者密钥。

请从项目根目录运行以下命令。克隆项目后先执行 `cd LoopDrop`。

## 选一种方式部署

| 使用场景 | 上传内容 | 需要访问上游的一端 | 转码位置 |
| --- | --- | --- | --- |
| 个人使用、静态托管、宝塔静态网站 | `static/index.html` 单个文件 | 访客的浏览器 | 访客设备 |
| 有自己的 VPS，希望手机更省电 | 完整项目 | 优先由服务器访问 | 服务器 FFmpeg，连接失败时尝试浏览器 |
 
静态版和服务端版均建议单独使用一个 HTTPS 子域名，例如 `gif.example.com`。选 A、B、C 其中一种即可。

### A. 单文件静态版

1. 将子域名的 A 记录指向服务器 IPv4。有可用的 IPv6 时再配置 AAAA 记录。
2. 在宝塔中添加纯静态网站，将域名绑定到该网站。把 **static 文件夹里面的 index.html** 上传到它的站点根目录。不要上传 public/index.html 作为静态版，也不要把整个源码目录设为公开根目录。
3. 给域名启用有效的 HTTPS 证书并打开 HTTPS 页面。点「试试示例」验证动图预览和下载，再粘贴真实链接。若反向代理统一设置了禁止内联脚本、data: 图片或外部连接的 CSP，请改用独立站点或下方服务器版。

静态版内含样例视频、界面和 GIF 编码器。真实帖子需要访客能直连 `api.fxtwitter.com` 和 `video.twimg.com`，并受上游跨域策略影响。转换时请保持页面在前台。网络有限或手机性能较弱时，可改用 B 或 C。

### B. 已有宝塔或 Nginx，使用服务器转码

先安装 Docker Engine 和 Compose v2。将项目解压到非公开目录，在含 compose.yaml 的目录中运行下面的命令。

```sh
docker compose up -d --build
docker compose ps
curl --fail http://127.0.0.1:3210/healthz
docker compose exec app node test/live.mjs
```

在宝塔给子域名加一条反向代理，目标为 `http://127.0.0.1:3210`，路径为 `/`，并启用 HTTPS。使用 Nginx 时可参考 `deploy/nginx.conf` 中的 location 配置。已有 location / 时合并配置，避免重复声明。设置 X-Real-IP 为连接来源，代理读取超时建议至少 380 秒。无需在公网开放 3210 端口。

### C. 全新 VPS，由 Caddy 自动申请证书

先把域名解析到本机，放行 TCP 80、443，确认这两个端口空闲。可选开放 UDP 443。已运行宝塔或 Nginx 并占用这些端口时请用 B。在根目录新建 `.env`，写入一行并替换示例域名。域名中不要写协议和路径。

```ini
DOMAIN=gif.example.com
```

```sh
docker compose -f compose.yaml -f compose.https.yaml config --quiet
docker compose -f compose.yaml -f compose.https.yaml up -d --build
docker compose -f compose.yaml -f compose.https.yaml ps
docker compose -f compose.yaml -f compose.https.yaml logs --tail 60 caddy
```

访问 `https://gif.example.com/`。更新后仍使用相同的两个 -f 参数重新执行 up 命令。证书存在 Docker 数据卷中。不要把 .env 放进公开站点目录。

## 语言设置

单文件版和服务器版都内置 18 种界面语言，包含简体中文、繁体中文、英语、日语、韩语、西班牙语、法语、德语、葡萄牙语、意大利语、荷兰语、俄语、土耳其语、阿拉伯语、印地语、印尼语、泰语和越南语。无需配置翻译服务或额外密钥。

首次访问按浏览器的语言偏好顺序匹配，找不到支持的语言时使用英语。中文优先识别 Hans 和 Hant，未指定文字时，香港、澳门、台湾默认显示繁体。阿拉伯语界面从右往左排版，网址仍从左往右显示。时间、文件大小、进度和日期会随语言调整。

点顶部地球图标可以手动选择，也可切回「跟随浏览器」。选择保存在当前站点的浏览器本地存储中，键名为 `loopdrop.language`。浏览器禁用了存储时，手动选择只在当前页面生效。切换不会清除已有的预览和下载文件。

可在 `public/languages.js` 修改译文并保留花括号内的占位符。更新单文件版需要重新运行 `npm run build:static` 并替换站点的 `index.html`。使用 Docker 时请按原部署方式重新构建应用容器。

## 手机上怎么用

1. 在 X 的帖子或动图分享菜单点「复制链接」，将链接粘贴进输入框。形如 `/status/…/video/1?s=46` 的地址可以直接使用。
2. 点「解析链接」。有多个视频时可以切换。GIF 默认转成循环动图，普通视频默认显示 MP4。如果想减小体积，选择 GIF 后勾选「小体积」。
3. 等进度结束并显示文件大小。支持文件分享的浏览器会显示「分享」。在 iPhone 的 Safari 里用分享面板选择「存储图像」或「存储视频」。也可以长按 GIF，或点下载后到「文件」里打开并分享。Android 通常在浏览器下载记录或「下载」文件夹中查看。

系统分享的选项与浏览器、系统和文件格式有关，网页不会静默写入相册。应用内置浏览器限制下载时，请用系统浏览器打开。自动粘贴被拒绝时可以长按输入框手动粘贴。

## 本机运行与复查

安装 Node.js 22.14+ 或 24 LTS，以及包含 ffmpeg 和 ffprobe 的 FFmpeg 发行版。应用无第三方 npm 依赖，直接运行。

```sh
node server.mjs
```

打开 `http://127.0.0.1:3210/`。在另一个终端执行测试。

```sh
npm test
node test/live.mjs
node test/live.mjs "<请替换为带动图的公开帖子链接>"
npm run build:static
```

离线测试使用内置原创短片、模拟的公开接口响应和实际 FFmpeg，涵盖语言匹配、翻译完整性、接口报错、格式选择、完整解码、循环标志、限流、缓存和拖动进度条。`node test/live.mjs` 默认用随项目提供的短片，在本机测试原片读取和小体积 GIF 转换。需要检查上游连接时，在命令后加一条带引号的公开帖子链接。两种检查都无需启动 HTTP 服务。

## 运行细节

首页第一次显示时计一次访问，刷新会再计一次。切换语言、切换标签页和下载文件不会增加计数。统计从启用时开始，只保存累计次数，不区分独立访客。单文件静态版不统计访问量。

服务端将计数写入工作目录的 `data/visits.sqlite`。Docker Compose 使用 `visits` 命名卷，重建应用时请保留该卷。执行 `docker compose down -v` 会删除数据卷。统计服务不可用时，页面隐藏计数，下载功能仍可使用。

- 对帖子按字符串保留原始数字 ID，剔除手机分享参数和不可见方向符。先请求 FxTwitter v2，再尝试 X 公开嵌入数据。仅接受白名单中的 HTTPS video.twimg.com MP4。解析到的高清版本过大时会尝试较小的原始 MP4。直接粘贴的 MP4 不写入浏览器历史。
- 服务器不需要也不接收 X 账号 Cookie。若服务器上游连接失败，前端会尝试在访客浏览器直接读取相同公开服务。此时上游服务可见访客的 IP 地址。历史记录在本机保存最近 12 条成功的帖子，可关掉或清空。
- 每个 MP4 最大 32 MiB。GIF 转换限 30 秒，输入最长边最多 4096 像素、总像素不超过 4096 × 2160。GIF 默认最长边 720 像素、最多 15 帧/秒，小体积 360 像素、最多 10 帧/秒。不会主动放大。GIF 输出上限 24 MiB，超限时服务器尝试降采样。浏览器超限可手动选小体积。不同编码器产生的文件大小可能不同。MP4 直接保存所选源文件，GIF 没有声音。
- 服务端临时工作目录每次处理后删除。缓存存于本进程内存，最多 64 项或 128 MiB，约 10 分钟过期。默认每 IP 每分钟 30 次 API 请求，并发 4 个读取任务、1 个转码任务。预览使用随机地址，过期后重新解析即可。多实例部署需启用会话粘滞，单实例可直接使用。
- 配置项包括 HOST、PORT、FFMPEG_PATH、FFPROBE_PATH、CONCURRENCY（1 到 3）和 TRUST_PROXY。仅在受信反向代理覆盖 X-Real-IP 且后端未直接公开时设置 TRUST_PROXY=1。容器默认只将 3210 绑定到宿主机回环地址。
- 公开站点请留意服务商带宽、CPU、内存、访问日志与适用的使用条款。请仅保存自己拥有或获准使用的内容。项目不读取受保护的帖子、私信、登录后才可见的媒体，也不解析 t.co 短链、第三方播放器或只有图片的帖子。

## 排障

| 现象 | 处理 |
| --- | --- |
| 示例成功，真实帖子失败 | 检查帖子是否公开，检查上游接口和媒体域名的 HTTPS 连通性。静态版检查访客网络，服务器版在 `node test/live.mjs` 后传入公开链接。 |
| 只有 MP4 可以保存 | 确认视频时长、像素、体积未超限。点击小体积或直接下载 MP4。 |
| 没有分享按钮 | 检查 HTTPS，在 Safari 或 Chrome 打开并等待转换完成。浏览器不支持文件分享时直接下载。 |
| 服务器报 502 或 504 | 检查容器日志、上游网络、反代目标和超时配置。开发时可设 DEBUG_MEDIA=1 记录简短转码错误。 |
| 显示 410 | 内存中的预览已过期或服务已重启。重新解析原链接。 |

## 参考资料

- [FxTwitter 公开帖子接口](https://docs.fxembed.com/api/twitter/operations/2statusid/)
- [FFmpeg 调色板生成与使用](https://ffmpeg.org/ffmpeg-filters.html#palettegen)
- [浏览器文件分享](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share)
- [Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https)

LoopDrop 为独立工具，未获 X 官方背书。上游服务状态与跨域策略可能变化。
