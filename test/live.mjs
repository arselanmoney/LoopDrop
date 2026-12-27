import { translate } from '../public/i18n.js';
import { AppError } from '../lib/source.mjs';
import { createService } from '../lib/service.mjs';
import { checkTools } from '../lib/convert.mjs';

const inputs = process.argv.slice(2);
if (!inputs.length) {
  console.log('Using the bundled sample. To test upstream access, pass a public post URL.');
  inputs.push(null);
}
const service = createService();
try {
  await checkTools();
  for (const url of inputs) {
    const original = await service.resolve(url ? { url } : { sample:true });
    console.log('MP4 OK', original.width, 'x', original.height, original.duration, 's', original.size, 'bytes');
    if (original.canGif) {
      const gif = await service.gif({id:original.id, compact:true});
      console.log('GIF OK', gif.width, 'x', gif.height, gif.size, 'bytes');
    } else console.log('MP4 only. Clip exceeds the GIF limits.');
  }
} catch (err) {
  console.error('Live check failed.', err instanceof AppError ? translate('en', err.message) : err.message);
  process.exitCode = 1;
} finally {
  service.close();
}
