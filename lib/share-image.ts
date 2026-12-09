import { toJpeg, toPng } from "html-to-image";

/**
 * ⚠️ En Safari (iPhone) y a veces en Chrome de Android, la PRIMERA captura
 * de un nodo con <img> sale sin las imágenes: html-to-image dibuja un SVG
 * con las fotos adentro y el navegador lo pinta en el canvas antes de
 * decodificarlas. No hay error ni aviso: la invitación con "Foto de fondo"
 * salía con el degradé oscuro sobre blanco y sin la foto (2026-12-09).
 * El arreglo conocido es una captura de calentamiento, que se descarta:
 * la segunda ya encuentra las imágenes decodificadas.
 */
async function warmUpImages(node: HTMLElement, width: number, height: number) {
  const imgs = Array.from(node.querySelectorAll("img"));
  if (imgs.length === 0) return;
  await Promise.all(imgs.map((img) => img.decode().catch(() => {})));
  try {
    await toPng(node, { pixelRatio: 1, width, height, style: { margin: "0" } });
  } catch {
    /* la captura de verdad informa el error */
  }
}

/**
 * Captura un nodo como JPEG liviano, para GUARDARLO (la imagen de un
 * evento, por ejemplo). El PNG de compartir pesa varios MB con una foto
 * adentro y no pasa por un server action en Vercel (4,5 MB).
 */
export async function nodeToJpegFile(
  node: HTMLElement,
  opts: { filename: string; width: number; height: number }
): Promise<File | null> {
  try {
    if (typeof document !== "undefined" && document.fonts?.ready) {
      try {
        await document.fonts.ready;
      } catch {
        /* noop */
      }
    }
    await warmUpImages(node, opts.width, opts.height);
    const dataUrl = await toJpeg(node, {
      pixelRatio: 2,
      quality: 0.9,
      backgroundColor: "#ffffff",
      width: opts.width,
      height: opts.height,
      style: { margin: "0" },
    });
    const blob = await (await fetch(dataUrl)).blob();
    return new File([blob], opts.filename, { type: "image/jpeg" });
  } catch (err) {
    console.error("[nodeToJpegFile] error:", err);
    return null;
  }
}

export type ShareResult = "shared" | "downloaded" | "error";

/**
 * Captura un nodo del DOM como PNG y lo comparte vía Web Share API
 * (ideal para WhatsApp). Si el navegador no puede compartir archivos,
 * cae a descargar la imagen. Debe llamarse desde un gesto del usuario.
 */
export async function shareNodeAsImage(
  node: HTMLElement,
  opts: {
    filename: string;
    title?: string;
    text?: string;
    /** Tamaño del lienzo en px CSS. Sin esto, lo que mide el nodo en
     *  pantalla — que NO sirve si un ancestro lo escala con transform. */
    width?: number;
    height?: number;
    /** Saltea el menú de compartir y baja el archivo. */
    downloadOnly?: boolean;
  }
): Promise<ShareResult> {
  try {
    // Esperamos a que las fuentes estén listas para que el render no
    // capture texto con la fuente de fallback.
    if (typeof document !== "undefined" && document.fonts?.ready) {
      try {
        await document.fonts.ready;
      } catch {
        /* noop */
      }
    }

    // El lienzo mide lo que mide el nodo, así que hay que neutralizar sus
    // márgenes: getComputedStyle devuelve los `auto` ya resueltos en
    // píxeles (un `mx-auto` puede venir como margin-left: 370px), y el
    // clon quedaría empujado hacia adentro del lienzo, recortado.
    const rect = node.getBoundingClientRect();
    const width = opts.width ?? Math.ceil(rect.width);
    const height = opts.height ?? Math.ceil(rect.height);
    await warmUpImages(node, width, height);
    const dataUrl = await toPng(node, {
      pixelRatio: 3,
      cacheBust: true,
      backgroundColor: "#ffffff",
      width,
      height,
      style: { margin: "0" },
    });

    const blob = await (await fetch(dataUrl)).blob();
    const file = new File([blob], opts.filename, { type: "image/png" });

    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (!opts.downloadOnly && nav?.canShare?.({ files: [file] })) {
      try {
        await nav.share({
          files: [file],
          title: opts.title,
          text: opts.text,
        });
        return "shared";
      } catch (err) {
        // El usuario canceló el diálogo de compartir: no es un error real.
        if (err instanceof DOMException && err.name === "AbortError") {
          return "shared";
        }
        // Cualquier otro fallo → caemos a descarga.
      }
    }

    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = opts.filename;
    a.click();
    return "downloaded";
  } catch (err) {
    console.error("[shareNodeAsImage] error:", err);
    return "error";
  }
}
