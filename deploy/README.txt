如果是宝塔或其他静态托管，请直接上传 static 目录内的 index.html 到站点根目录，打开 HTTPS 即可。
如果要使用服务端 FFmpeg 转码，请回到项目根目录，按 deploy/README.md 中的 Docker 部署步骤操作。
nginx.conf 仅为已有域名的 server 块提供 location 示例，请勿直接覆盖现有主配置。
