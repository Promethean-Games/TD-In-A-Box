import { ImageMagick, initializeImageMagick, MagickFormat, MagickImageInfo, ResourceLimits } from 'npm:@imagemagick/magick-wasm@0.0.47';

await initializeImageMagick(await Deno.readFile(new URL('./node_modules/@imagemagick/magick-wasm/dist/x86/magick.wasm', import.meta.url)));
ResourceLimits.width = 4096n;
ResourceLimits.height = 4096n;
ResourceLimits.area = 16777216n;
ResourceLimits.memory = 134217728n;
ResourceLimits.maxMemoryRequest = 67108864n;
ResourceLimits.listLength = 2n;

export type Purpose = 'LOGO' | 'TDTV-03' | 'TDTV-05' | 'TDTV-06' | 'TDTV-08';
export type Variant = 'logo' | 'desktop' | 'mobile';

export function validDimensions(purpose: Purpose, variant: Variant, width: number, height: number): boolean {
  if (purpose === 'LOGO') return variant === 'logo' && width > 0 && height > 0 && width <= 2048 && height <= 2048;
  if (variant === 'logo') return false;
  const size = `${width}x${height}`;
  if (purpose === 'TDTV-06') return ['300x250', '250x250', '336x280'].includes(size);
  return variant === 'desktop'
    ? ['970x90', '728x90', '468x60'].includes(size)
    : ['320x50', '290x50', '320x100'].includes(size);
}

export function validateImage(bytes: Uint8Array, purpose: Purpose, variant: Variant) {
  if (!bytes.length || bytes.length > 2097152) throw new Error('Images must be at most 2 MB.');
  const info = MagickImageInfo.create(bytes);
  if (info.format !== MagickFormat.Png && info.format !== MagickFormat.Jpeg && info.format !== MagickFormat.WebP) {
    throw new Error('Choose a PNG, JPG or WebP image.');
  }
  const end = bytes.length;
  if (info.format === MagickFormat.Png && (end < 12 ||
      ![0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130].every((b, i) => bytes[end - 12 + i] === b))) {
    throw new Error('Incomplete PNG image.');
  }
  if (info.format === MagickFormat.Jpeg && (end < 2 || bytes[end - 2] !== 255 || bytes[end - 1] !== 217)) {
    throw new Error('Incomplete JPEG image.');
  }
  if (info.format === MagickFormat.WebP && (end < 12 ||
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true) + 8 !== end)) {
    throw new Error('Incomplete WebP image.');
  }
  if (!validDimensions(purpose, variant, info.width, info.height)) throw new Error('Image dimensions do not match this placement.');
  return ImageMagick.read(bytes, info.format, (image) => {
    if (image.width !== info.width || image.height !== info.height) throw new Error('Image dimensions are inconsistent.');
    image.strip();
    const data = image.write(MagickFormat.Png, (output) => Uint8Array.from(output));
    if (data.length > 2097152) throw new Error('The processed image exceeds 2 MB.');
    return { data, width: image.width, height: image.height };
  });
}
