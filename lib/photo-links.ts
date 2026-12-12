import type { PhotoEventType } from "./types";

/**
 * A dónde lleva una foto según de qué es (puro: lo usan el servidor y el
 * cliente). Una foto suelta (096) no tiene evento: su lugar es la pantalla
 * Fotos de la comunidad, en el día en que se sacó.
 */

/** Cómo se nombra una foto sin evento cuando no hay nota. */
export const LOOSE_PHOTO_TITLE = "Momento de la comunidad";

/** Ancla del día en /fotos (`#d-2026-12-05`). */
export function photoDayAnchor(takenOn: string): string {
  return `d-${takenOn}`;
}

function looseHref(takenOn?: string | null): string {
  return takenOn ? `/fotos#${photoDayAnchor(takenOn)}` : "/fotos";
}

/** La galería donde está la foto. */
export function photoGalleryHref(
  type: PhotoEventType,
  eventId: string | null,
  takenOn?: string | null
): string {
  if (type === "libre" || !eventId) return looseHref(takenOn);
  return type === "calendar"
    ? `/calendario/${eventId}/galeria`
    : `/fiestas/${eventId}/galeria`;
}

/** El evento de la foto (o, si es suelta, su día en /fotos). */
export function photoEventHref(
  type: PhotoEventType,
  eventId: string | null,
  takenOn?: string | null
): string {
  if (type === "libre" || !eventId) return looseHref(takenOn);
  return type === "calendar" ? `/calendario/${eventId}` : `/fiestas/${eventId}`;
}

/** Rutas a revalidar cuando cambia una foto (o sus reacciones). */
export function photoRevalidatePaths(
  type: PhotoEventType,
  eventId: string | null
): string[] {
  const paths = ["/fotos"];
  if (type === "libre" || !eventId) return paths;
  return type === "calendar"
    ? [...paths, `/calendario/${eventId}`, `/calendario/${eventId}/galeria`]
    : [...paths, `/fiestas/${eventId}`, `/fiestas/${eventId}/galeria`];
}

/** La primera línea de la nota, para usarla como título de una tanda suelta. */
export function looseTitle(caption: string | null | undefined): string {
  const first = (caption ?? "").trim().split(/\r?\n/)[0]?.trim() ?? "";
  if (!first) return LOOSE_PHOTO_TITLE;
  return first.length > 60 ? `${first.slice(0, 57).trimEnd()}…` : first;
}

/** Largo máximo de la descripción de una foto de evento. */
export const PHOTO_CAPTION_MAX = 140;
/** Largo máximo de la nota de una foto suelta: cuenta qué fue, dónde, quiénes. */
export const LOOSE_NOTE_MAX = 500;
