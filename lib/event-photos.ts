import { createSupabaseServer, isSupabaseConfigured } from "./supabase/server";
import { looseTitle } from "./photo-links";
import type { EventPhoto, PhotoEventType } from "./types";

export const EVENT_PHOTOS_BUCKET = "event-photos";

/** Máximo de bytes pre-compresión que aceptamos (el cliente comprime antes). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Límite blando: fotos que un usuario puede subir por mes. */
export const MONTHLY_UPLOAD_LIMIT = 100;

/** Cantidad de fotos cargadas por defecto en la galería. */
export const GALLERY_PAGE_SIZE = 50;

/** Campos que necesita la galería (grid + lightbox). */
const GALLERY_PHOTO_FIELDS =
  "id, event_type, event_id, uploader_user_id, uploader_name, public_url, caption, locality_id, event_title, created_at";

/** Lo mismo más la fecha del momento (096), para /fotos. Aparte, para que las
 *  galerías de los eventos sigan andando sin la migración. */
const COMMUNITY_PHOTO_FIELDS = `${GALLERY_PHOTO_FIELDS}, taken_on`;

/**
 * Lista fotos de un evento, paginadas (más recientes primero). Las RLS
 * filtran por localidad, así que esta query solo retorna lo que el usuario
 * actual puede ver. Por defecto trae las primeras GALLERY_PAGE_SIZE.
 */
export async function getEventPhotos(
  eventType: "calendar" | "feast",
  eventId: string,
  options?: { limit?: number; offset?: number }
): Promise<EventPhoto[]> {
  if (!isSupabaseConfigured()) return [];
  const limit = options?.limit ?? GALLERY_PAGE_SIZE;
  const offset = options?.offset ?? 0;
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("event_photos")
    .select(GALLERY_PHOTO_FIELDS)
    .eq("event_type", eventType)
    .eq("event_id", eventId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) {
    console.error("[getEventPhotos] error:", error);
    return [];
  }
  return (data ?? []) as EventPhoto[];
}

/** Total de fotos de un evento (para mostrar el contador real sin traerlas todas). */
export async function getEventPhotoCount(
  eventType: "calendar" | "feast",
  eventId: string
): Promise<number> {
  if (!isSupabaseConfigured()) return 0;
  const supabase = createSupabaseServer();
  const { count } = await supabase
    .from("event_photos")
    .select("id", { count: "exact", head: true })
    .eq("event_type", eventType)
    .eq("event_id", eventId);
  return count ?? 0;
}

/** Cuenta cuántas fotos subió un usuario en los últimos 30 días. */
export async function getMonthlyUploadCount(userId: string): Promise<number> {
  if (!isSupabaseConfigured()) return 0;
  const supabase = createSupabaseServer();
  const since = new Date();
  since.setDate(since.getDate() - 30);
  const { count } = await supabase
    .from("event_photos")
    .select("id", { count: "exact", head: true })
    .eq("uploader_user_id", userId)
    .gte("created_at", since.toISOString());
  return count ?? 0;
}

// ─── Resolución de metadatos del evento ──────────────────────────
// Una foto referencia un evento de forma polimórfica (calendar | feast).
// Este helper resuelve título (y fecha, si aplica) en batch para una lista
// de referencias. Lo comparten el feed del Home, el CRUD de admin y el
// boletín nacional.

export type EventMeta = { title: string; when: string | null };

export function eventMetaKey(
  eventType: PhotoEventType,
  eventId: string | null
): string {
  return `${eventType}:${eventId}`;
}

const MONTHS_ABBR_ES = [
  "ene", "feb", "mar", "abr", "may", "jun",
  "jul", "ago", "sep", "oct", "nov", "dic",
];

function formatEventDate(
  day: number,
  month: number,
  year: number,
  time: string | null
): string {
  const monthAbbr = MONTHS_ABBR_ES[month - 1] ?? "";
  const date = `${day} ${monthAbbr}`;
  const yearShort = year !== new Date().getFullYear() ? ` ${year}` : "";
  return time ? `${date}${yearShort} · ${time}` : `${date}${yearShort}`;
}

export async function resolveEventMeta(
  refs: Array<{ event_type: PhotoEventType; event_id: string | null }>
): Promise<Map<string, EventMeta>> {
  const map = new Map<string, EventMeta>();
  if (refs.length === 0) return map;
  const supabase = createSupabaseServer();

  const calendarIds = Array.from(
    new Set(
      refs
        .filter((r) => r.event_type === "calendar" && r.event_id)
        .map((r) => r.event_id as string)
    )
  );
  const feastIds = Array.from(
    new Set(
      refs
        .filter((r) => r.event_type === "feast" && r.event_id)
        .map((r) => r.event_id as string)
    )
  );

  if (calendarIds.length > 0) {
    const { data } = await supabase
      .from("calendar_events")
      .select("id, title, day, month, year, time")
      .in("id", calendarIds);
    for (const r of (data ?? []) as Array<{
      id: string;
      title: string;
      day: number;
      month: number;
      year: number;
      time: string | null;
    }>) {
      map.set(eventMetaKey("calendar", r.id), {
        title: r.title,
        when: formatEventDate(r.day, r.month, r.year, r.time),
      });
    }
  }

  if (feastIds.length > 0) {
    const { data } = await supabase
      .from("feasts")
      .select("id, bahai_month_name")
      .in("id", feastIds);
    for (const r of (data ?? []) as Array<{
      id: string;
      bahai_month_name: string;
    }>) {
      map.set(eventMetaKey("feast", r.id), {
        title: `Fiesta de ${r.bahai_month_name}`,
        when: null,
      });
    }
  }

  return map;
}

/** Título que acompaña a una foto: su evento, o la nota si es suelta. */
export function photoTitle(
  meta: Map<string, EventMeta>,
  eventType: PhotoEventType,
  eventId: string | null,
  caption?: string | null
): string {
  if (eventType === "libre" || !eventId) return looseTitle(caption);
  return meta.get(eventMetaKey(eventType, eventId))?.title ?? "Evento";
}

// ─── Fotos de la comunidad, por fecha (096) ──────────────────────

/** Fotos por página en /fotos. */
export const COMMUNITY_PAGE_SIZE = 150;

export type CommunityPhotosPage = {
  photos: EventPhoto[];
  /** Títulos de los eventos, por `eventMetaKey`. */
  eventTitles: Record<string, string>;
  /** Fecha (inclusive) desde la que sigue la página anterior, o null. */
  olderFrom: string | null;
  /** false si falta la migración 096 (no hay `taken_on`). */
  ready: boolean;
};

function dayBefore(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Todas las fotos de la comunidad (de eventos y sueltas), de la fecha del
 * momento más reciente a la más vieja. Solo las de ESTA localidad: la RLS
 * también deja ver las que otras comunidades mandaron al boletín nacional.
 * Una página no corta un día por la mitad: si el último día no entró
 * entero, queda para la página siguiente (`olderFrom`).
 */
export async function getCommunityPhotos(
  localityId: string,
  upTo?: string | null
): Promise<CommunityPhotosPage> {
  const empty = { photos: [], eventTitles: {}, olderFrom: null };
  if (!isSupabaseConfigured()) return { ...empty, ready: true };
  const supabase = createSupabaseServer();
  let q = supabase
    .from("event_photos")
    .select(COMMUNITY_PHOTO_FIELDS)
    .eq("locality_id", localityId)
    .order("taken_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(COMMUNITY_PAGE_SIZE + 1);
  if (upTo && /^\d{4}-\d{2}-\d{2}$/.test(upTo)) q = q.lte("taken_on", upTo);
  const { data, error } = await q;
  if (error) {
    if (error.code === "42703") return { ...empty, ready: false };
    console.error("[getCommunityPhotos] error:", error);
    return { ...empty, ready: true };
  }
  let photos = (data ?? []) as EventPhoto[];
  let olderFrom: string | null = null;
  if (photos.length > COMMUNITY_PAGE_SIZE) {
    photos = photos.slice(0, COMMUNITY_PAGE_SIZE);
    const last = photos[photos.length - 1].taken_on as string;
    const first = photos[0].taken_on as string;
    if (last !== first) {
      photos = photos.filter((p) => p.taken_on !== last);
      olderFrom = last;
    } else {
      // Un solo día con más fotos que una página: se sigue por el anterior.
      olderFrom = dayBefore(last);
    }
  }
  const meta = await resolveEventMeta(photos);
  const eventTitles: Record<string, string> = {};
  for (const p of photos) {
    if (p.event_type === "libre" || !p.event_id) continue;
    const key = eventMetaKey(p.event_type, p.event_id);
    eventTitles[key] = meta.get(key)?.title ?? p.event_title ?? "Evento";
  }
  return { photos, eventTitles, olderFrom, ready: true };
}

// ─── Destacadas (featured) ───────────────────────────────────────

/** Máximo de fotos que se pueden destacar por evento. */
export const MAX_FEATURED_PER_EVENT = 3;

export type FeaturedPhoto = {
  id: string;
  public_url: string;
  caption: string | null;
  event_type: PhotoEventType;
  event_id: string | null;
  event_title: string;
};

/**
 * Fotos destacadas de una localidad (para la tira del Home). Solo locales:
 * filtramos por locality_id explícito porque la RLS también deja ver fotos
 * nacionales de otras comunidades.
 */
export async function getFeaturedPhotos(
  localityId: string,
  limit = 12
): Promise<FeaturedPhoto[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createSupabaseServer();
  const { data } = await supabase
    .from("event_photos")
    .select("id, public_url, caption, event_type, event_id")
    .eq("locality_id", localityId)
    .eq("featured", true)
    .order("created_at", { ascending: false })
    .limit(limit);

  const rows = (data ?? []) as Array<{
    id: string;
    public_url: string;
    caption: string | null;
    event_type: PhotoEventType;
    event_id: string | null;
  }>;
  const meta = await resolveEventMeta(rows);
  return rows.map((r) => ({
    ...r,
    event_title: photoTitle(meta, r.event_type, r.event_id, r.caption),
  }));
}

/** Cuántas fotos están destacadas en un evento (para el tope por evento). */
export async function getFeaturedCountForEvent(
  eventType: "calendar" | "feast",
  eventId: string
): Promise<number> {
  if (!isSupabaseConfigured()) return 0;
  const supabase = createSupabaseServer();
  const { count } = await supabase
    .from("event_photos")
    .select("id", { count: "exact", head: true })
    .eq("event_type", eventType)
    .eq("event_id", eventId)
    .eq("featured", true);
  return count ?? 0;
}

// ─── Boletín nacional ────────────────────────────────────────────

export type BulletinPhoto = {
  id: string;
  public_url: string;
  caption: string | null;
  uploader_name: string;
  created_at: string;
  event_type: PhotoEventType;
  event_id: string | null;
  event_title: string;
  locality_id: string;
  locality_name: string;
};

/** Ventana del boletín: solo mostramos fotos subidas en los últimos N días. */
export const BULLETIN_WINDOW_DAYS = 30;

/**
 * Fotos del boletín nacional: visibility='national' de todas las localidades,
 * limitado a las subidas en los últimos {@link BULLETIN_WINDOW_DAYS} días.
 */
export async function getNationalBulletinPhotos(
  limit = 60
): Promise<BulletinPhoto[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createSupabaseServer();
  const since = new Date();
  since.setDate(since.getDate() - BULLETIN_WINDOW_DAYS);
  const { data } = await supabase
    .from("event_photos")
    .select(
      "id, public_url, caption, uploader_name, created_at, event_type, event_id, event_title, locality_id"
    )
    .eq("visibility", "national")
    .gte("created_at", since.toISOString())
    .order("created_at", { ascending: false })
    .limit(limit);

  // Usamos el `event_title` denormalizado: la RLS no deja resolver eventos
  // de otras localidades, pero el título quedó guardado al subir la foto.
  const rows = (data ?? []) as Array<{
    id: string;
    public_url: string;
    caption: string | null;
    uploader_name: string;
    created_at: string;
    event_type: PhotoEventType;
    event_id: string | null;
    event_title: string | null;
    locality_id: string;
  }>;
  const localityNames = await resolveLocalityNames(
    rows.map((r) => r.locality_id)
  );
  return rows.map((r) => ({
    id: r.id,
    public_url: r.public_url,
    caption: r.caption,
    uploader_name: r.uploader_name,
    created_at: r.created_at,
    event_type: r.event_type,
    event_id: r.event_id,
    event_title:
      r.event_type === "libre" ? looseTitle(r.caption) : r.event_title ?? "Evento",
    locality_id: r.locality_id,
    locality_name: localityNames.get(r.locality_id) ?? "Comunidad",
  }));
}

// ─── CRUD admin ──────────────────────────────────────────────────

export type AdminPhoto = {
  id: string;
  public_url: string;
  caption: string | null;
  uploader_name: string;
  uploader_user_id: string;
  created_at: string;
  event_type: PhotoEventType;
  event_id: string | null;
  event_title: string;
  event_when: string | null;
  featured: boolean;
  visibility: "locality" | "national";
};

/** Todas las fotos de una localidad para el panel de admin. */
export async function getAdminPhotos(
  localityId: string,
  limit = 200
): Promise<AdminPhoto[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createSupabaseServer();
  const { data } = await supabase
    .from("event_photos")
    .select(
      "id, public_url, caption, uploader_name, uploader_user_id, created_at, event_type, event_id, featured, visibility"
    )
    .eq("locality_id", localityId)
    .order("created_at", { ascending: false })
    .limit(limit);

  const rows = (data ?? []) as Array<{
    id: string;
    public_url: string;
    caption: string | null;
    uploader_name: string;
    uploader_user_id: string;
    created_at: string;
    event_type: PhotoEventType;
    event_id: string | null;
    featured: boolean;
    visibility: "locality" | "national";
  }>;
  const meta = await resolveEventMeta(rows);
  return rows.map((r) => {
    const m = meta.get(eventMetaKey(r.event_type, r.event_id));
    return {
      ...r,
      event_title: photoTitle(meta, r.event_type, r.event_id, r.caption),
      event_when: m?.when ?? null,
    };
  });
}

async function resolveLocalityNames(
  ids: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return map;
  const supabase = createSupabaseServer();
  const { data } = await supabase
    .from("localities")
    .select("id, name")
    .in("id", unique);
  for (const r of (data ?? []) as Array<{ id: string; name: string }>) {
    map.set(r.id, r.name);
  }
  return map;
}
