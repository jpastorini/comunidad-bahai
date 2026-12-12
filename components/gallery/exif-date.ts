/**
 * La fecha en que se sacó una foto, leída del EXIF del JPEG
 * (DateTimeOriginal, o DateTime si falta). Corre en el navegador ANTES de
 * comprimir: `compressImage` redibuja en un canvas y el EXIF se pierde.
 *
 * Devuelve "yyyy-mm-dd" o null (PNG, captura de pantalla, HEIC que el
 * navegador no convirtió, foto sin EXIF). Es solo una propuesta: quien sube
 * la corrige en el formulario.
 */
export async function readPhotoDate(file: File): Promise<string | null> {
  try {
    if (!/jpe?g/i.test(file.type) && !/\.jpe?g$/i.test(file.name)) return null;
    const buf = await file.slice(0, 256 * 1024).arrayBuffer();
    return parseExifDate(new DataView(buf));
  } catch {
    return null;
  }
}

const TAG_DATETIME = 0x0132;
const TAG_EXIF_IFD = 0x8769;
const TAG_DATETIME_ORIGINAL = 0x9003;

function parseExifDate(view: DataView): string | null {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset);
    const size = view.getUint16(offset + 2);
    if ((marker & 0xff00) !== 0xff00) return null;
    if (marker === 0xffe1 && isExifHeader(view, offset + 4)) {
      return readTiff(view, offset + 10);
    }
    if (marker === 0xffda) return null; // empieza la imagen: no hubo EXIF
    offset += 2 + size;
  }
  return null;
}

function isExifHeader(view: DataView, at: number): boolean {
  if (at + 6 > view.byteLength) return false;
  // "Exif\0\0"
  return (
    view.getUint32(at) === 0x45786966 && view.getUint16(at + 4) === 0x0000
  );
}

function readTiff(view: DataView, tiff: number): string | null {
  if (tiff + 8 > view.byteLength) return null;
  const little = view.getUint16(tiff) === 0x4949;
  const u16 = (at: number) => view.getUint16(at, little);
  const u32 = (at: number) => view.getUint32(at, little);

  const readIfd = (ifd: number): Map<number, number> => {
    const tags = new Map<number, number>();
    if (ifd + 2 > view.byteLength) return tags;
    const count = u16(ifd);
    for (let i = 0; i < count; i++) {
      const entry = ifd + 2 + i * 12;
      if (entry + 12 > view.byteLength) break;
      tags.set(u16(entry), entry);
    }
    return tags;
  };

  const readAscii = (entry: number): string | null => {
    const len = u32(entry + 4);
    const at = len > 4 ? tiff + u32(entry + 8) : entry + 8;
    if (at + len > view.byteLength) return null;
    let s = "";
    for (let i = 0; i < len; i++) {
      const c = view.getUint8(at + i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  };

  const ifd0 = readIfd(tiff + u32(tiff + 4));
  let raw: string | null = null;
  const exifPtr = ifd0.get(TAG_EXIF_IFD);
  if (exifPtr !== undefined) {
    const exif = readIfd(tiff + u32(exifPtr + 8));
    const original = exif.get(TAG_DATETIME_ORIGINAL);
    if (original !== undefined) raw = readAscii(original);
  }
  if (!raw) {
    const dt = ifd0.get(TAG_DATETIME);
    if (dt !== undefined) raw = readAscii(dt);
  }
  // "2026:12:05 18:42:10"
  const m = raw ? /^(\d{4}):(\d{2}):(\d{2})/.exec(raw) : null;
  if (!m || m[1] === "0000") return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}
