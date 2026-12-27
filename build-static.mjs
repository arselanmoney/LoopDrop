// Produce one portable HTML file with no third-party runtime dependencies.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
const root = fileURLToPath(new URL('.', import.meta.url));
const read = file => readFile(join(root,file),'utf8');
const embed = async (file,type) => 'data:' + type + ';base64,' + (await readFile(join(root,file))).toString('base64');

const css = await read('public/app.css');
let html = (await read('public/index.html'))
  .replace(/\?v=\d+(?=")/g, '')
  .replace('<html lang="zh-CN">','<html lang="zh-CN" data-static>')
  .replace('class="brand" href="/"','class="brand" href=""')
  .replace(/ +<link rel="(?:module)?preload".*?\n/g,'')
  .replace('<link rel="stylesheet" href="/app.css">', () => '<style>\n' + css + '\n</style>')
  .replace('  <script type="module" src="/app.js" blocking="render"></script>', '');
html = html.replaceAll('"/logo.svg"', '"' + await embed('public/logo.svg','image/svg+xml') + '"')
  .replace('"/apple-touch-icon.png"', '"' + await embed('public/apple-touch-icon.png','image/png') + '"')
  .replace('"/folder.webp"', '"' + await embed('public/folder.webp','image/webp') + '"')
  .replace('"/xbrain.webp"', '"' + await embed('public/xbrain.webp','image/webp') + '"');

const parts = await Promise.all(['lib/source.mjs','public/encoder.js','public/browser.js'].map(read));
const shared = parts.map(code => code.replace(/^import .*?;\s*$/gm,'').replace(/^export /gm,'')).join('\n');
const scripts = await Promise.all(['public/languages.js','public/i18n.js','public/ranking.js','public/app.js'].map(read));
const main = scripts.map(code => code.replace(/^import .*?;\s*$/gm,'')
  .replace(/^export \{ .*? \};\s*$/gm,'').replace(/^export /gm,'')).join('\n')
  .replaceAll("await import('./browser.js')", 'localMedia');
const script = "'use strict';\nconst localMedia = (() => {\n" + shared +
  "\nreturn { makeGif, readPublic };\n})();\n(() => {\n" + main + "\n})();";
new Script(script);
const sample = await embed('sample.mp4','video/mp4');
html = html.replace('</body>', () => '<script type="application/octet-stream" id="sampleClip">' + sample +
  '</script>\n<script>\n' + script + '\n</script></body>');
if (/src="\/|href="\//.test(html)) throw Error('Unexpected external asset in single-file build');
await mkdir(join(root,'static'), { recursive: true });
await writeFile(join(root,'static','index.html'),html);
console.log('static/index.html  ' + Buffer.byteLength(html) + ' bytes');
