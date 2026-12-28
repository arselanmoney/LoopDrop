<p align="center">
  <img src="./public/logo.svg" alt="LoopDrop" width="96" height="96">
</p>

<h1 align="center">LoopDrop</h1>

<p align="center"><strong>Save a looping GIF or the original MP4 from a public X (Twitter) post.</strong></p>
<p align="center"><strong><a href="https://xtoolbox.win/">Use LoopDrop online · xtoolbox.win</a></strong></p>
<p align="center">18 languages · Mobile sharing · Single HTML file · Self-hosting with Docker</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/License-AGPL--3.0-blue"></a>
  <img alt="Formats: GIF and MP4" src="https://img.shields.io/badge/Formats-GIF%20%2B%20MP4-7156cf">
  <img alt="18 languages" src="https://img.shields.io/badge/Languages-18-teal">
  <a href="https://ko-fi.com/arselanmoney"><img alt="Buy me a coffee" src="https://img.shields.io/badge/Buy%20me%20a%20coffee-ff5e5b?logo=kofi&amp;logoColor=white"></a>
  <a href="https://github.com/arselanmoney/LoopDrop/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/arselanmoney/LoopDrop"></a>
  <a href="https://github.com/arselanmoney/LoopDrop/commits/main/"><img alt="Last commit" src="https://img.shields.io/github/last-commit/arselanmoney/LoopDrop"></a>
</p>

<p align="center">
  <a href="#overview">Overview</a> · <a href="#repository-layout">Repository layout</a> · <a href="#quick-start">Quick start</a> · <a href="#license">License</a> · <a href="./README.md">中文</a> · <strong>English</strong>
</p>

If LoopDrop helped you save a favorite clip, you can [buy me a coffee](https://ko-fi.com/arselanmoney) to help cover hosting and bandwidth. Each coffee is US$1. Tips are optional.

## Sponsor

<table>
  <tr>
    <td align="center" width="116">
      <a href="https://xbrain.win/"><img src="https://xbrain.win/media/site/xbrain/icon.webp" width="96" alt="xbrain商城"></a>
    </td>
    <td>
      <strong><a href="https://xbrain.win/">xbrain Store</a></strong><br>
      Top-ups for ChatGPT Plus, Pro, Go and Codex credits, with technical support for Codex and Claude sign-in verification.
    </td>
  </tr>
</table>

## Overview

An animation labeled GIF on X often plays as an MP4. LoopDrop finds the video in a public post and turns it into a looping `.gif` file. You can also save the original `.mp4` directly. Copy a link from your phone’s share menu to get started. No X sign-in or developer key is required.

Paste a post link, a shared link ending in `/video/1`, or an MP4 URL from `video.twimg.com`. If a post contains multiple videos, switch between them in the preview. Choose **Smaller file** for a lighter GIF with fewer frames, or choose **Original MP4** to keep the audio when present.

LoopDrop follows your browser’s language preferences and supports [18 languages](./public/languages.js), including Simplified and Traditional Chinese and right-to-left Arabic. The globe button lets you switch languages without interrupting conversion.

## Repository layout

| Path | Contents |
| --- | --- |
| [static/index.html](./static/index.html) | Standalone page with a sample clip, translations and browser GIF encoder |
| [public/](./public/) | Interface, artwork, themes, localization and mobile sharing |
| [lib/](./lib/) | Post resolution, media retrieval, temporary cache and FFmpeg conversion |
| [server.mjs](./server.mjs) | Node.js server, API rate limits and byte-range requests |
| [deploy/](./deploy/) | Deployment guide, Nginx reverse proxy and Caddy configuration |
| [test/](./test/) | Tests for URLs, languages, conversions and downloads |

## Quick start

| Goal | Start here |
| --- | --- |
| Use LoopDrop online | Open [xtoolbox.win](https://xtoolbox.win/), paste a public X post link and choose GIF or MP4 to download the file |
| Use a static host | [Download the standalone page](https://github.com/arselanmoney/LoopDrop/raw/refs/heads/main/static/index.html), save it as `index.html` and upload it to the HTTPS site root |
| Convert on your server | [Download the source](https://github.com/arselanmoney/LoopDrop/archive/refs/heads/main.zip) or run the commands below |
| Use your own domain | See the [Nginx example](./deploy/nginx.conf) or [Caddy configuration](./deploy/Caddyfile) |
| Edit translations | Update [languages.js](./public/languages.js), then run `npm run build:static` |
| Report a problem | [Open an issue](https://github.com/arselanmoney/LoopDrop/issues) with the browser, device and steps to reproduce. Omit private links |

### Start with Docker

Install Docker Engine and Compose v2, then run these commands.

```sh
git clone https://github.com/arselanmoney/LoopDrop.git
cd LoopDrop
docker compose up -d --build
```

Open [LoopDrop](http://127.0.0.1:3210/) on the Docker host and click **Try an example** to check the bundled clip. Paste a public post URL to test upstream connectivity.

On an existing host, proxy the site to `http://127.0.0.1:3210` with HTTPS and overwrite `X-Real-IP` as shown in the [Nginx configuration](./deploy/nginx.conf). On a fresh host with ports 80 and 443 available, point a domain to the host, put `DOMAIN=gif.example.com` in a local `.env` file using your own hostname, and run the following command.

```sh
docker compose -f compose.yaml -f compose.https.yaml up -d --build
```

For local development, install Node.js 22.14+ and FFmpeg with FFprobe. Run `node server.mjs` to start the app, `npm test` to run offline tests, or `node test/live.mjs` with a quoted public post URL to check the full conversion path.

### Save to your phone

1. In X, choose **Share → Copy link**. Paste the link into LoopDrop and select **Get media**.
2. Select a GIF or MP4 and wait for the file size to appear.
3. On iPhone, tap **Share** and choose **Save Image** or **Save Video** when available. You can also press and hold a GIF. On Android, check your browser downloads or the Downloads folder.

### Limits and privacy

- The homepage counts each public IP once. Shared connections may count as one, and switching networks may increase the count. Analytics store a keyed IP digest, region, initial referral category, timestamps and click activity for sponsor and tip links. Raw IP addresses are excluded.
- The [admin dashboard](./deploy/README.md#管理后台) on server installations provides a visitor map, traffic channels, download trends and CSV exports. Sponsor and tip clicks each count once per IP per day, resetting at midnight UTC+8. Tip counts cover clicks on the hosted site only. Direct README links and payment details are excluded.
- The server counts GIF and MP4 downloads together. The homepage keeps the 30 most recently downloaded clips and the 30 most downloaded clips. A clip that appears on both lists is stored once. GIF and MP4 exports of the same source share one card, with the latest publicly shared file for each format. Thumbnails loop silently through the whole clip. Viewing a preview does not count as a download. Select a format to download it or click the thumbnail for the most recent version. Each download still counts. Links expire when clips leave both lists.
- The leaderboard awards gold, silver and bronze to the three most downloaded clips. More recent downloads break ties. You can also sort by the latest download in your browser’s time zone. Filter by GIF or MP4 to count only that format, or choose All to combine both. Downloads shared publicly and saves from the leaderboard count toward rankings. Private downloads only contribute to the site total.
- **Public sharing is on by default for public posts and the sample.** Uncheck the box before downloading to keep the file private. Your browser remembers your choice. If you choose **Smaller file**, others get that complete smaller GIF. Direct MP4 links and browser-only conversions stay out of the gallery. Only share files you have permission to publish.
- The static build converts on your device and requires direct browser access to upstream services. The server build uses FFmpeg and can fall back to your browser when the server cannot reach the upstream service.
- Only public posts with native videos or animations are supported. MP4 input is capped at 32 MiB. GIF conversion is limited to 30 seconds and 24 MiB of output. Availability depends on upstream APIs, cross-origin policies and device capabilities.
- The browser keeps up to 12 recent post links. You can disable or clear history. Server-side media is held in memory for about 10 minutes.

## License

Distributed under the [GNU Affero General Public License v3.0](./LICENSE). See [NOTICE](./NOTICE) for additional information. LoopDrop is independent of X. Only save content you own or have permission to use.
