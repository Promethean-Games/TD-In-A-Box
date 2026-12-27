import { ImageMagick, MagickFormat } from 'npm:@imagemagick/magick-wasm@0.0.47';
import { validateImage } from './image.ts';

function assert(value: boolean, message: string) { if (!value) throw new Error(message); }
function rejects(fn: () => unknown) {
  let rejected = false;
  try { fn(); } catch { rejected = true; }
  assert(rejected, 'Expected invalid image to be rejected');
}

Deno.test('decodes PNG, JPEG and WebP and rejects malformed or incorrectly sized creatives', async () => {
  const png = await Deno.readFile(new URL('../../../web/public/images/par-for-the-course-desktop.png', import.meta.url));
  for (const format of [MagickFormat.Png, MagickFormat.Jpeg, MagickFormat.WebP]) {
    const bytes = ImageMagick.read(png, (image) => image.write(format, (data) => Uint8Array.from(data)));
    const result = validateImage(bytes, 'TDTV-08', 'desktop');
    assert(result.width === 970 && result.height === 90, `${format} dimensions`);
    assert(result.data[0] === 137 && result.data[1] === 80, `${format} is transcoded to PNG`);
    rejects(() => validateImage(bytes, 'TDTV-06', 'desktop'));
    rejects(() => validateImage(bytes, 'TDTV-08', 'mobile'));
    rejects(() => validateImage(bytes.subarray(0, Math.floor(bytes.length / 2)), 'TDTV-08', 'desktop'));
  }
  rejects(() => validateImage(new TextEncoder().encode('<svg onload="alert(1)"/>'), 'TDTV-08', 'desktop'));
  rejects(() => validateImage(new Uint8Array(2097153), 'TDTV-08', 'desktop'));
});
