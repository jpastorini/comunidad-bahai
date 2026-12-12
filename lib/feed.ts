/**
 * Feed social del Home (Fase 2).
 *
 * El feed es **derivado** — no hay tabla `posts`. Se construye a partir de
 * los uploads recientes de fotos a event_photos, agrupados por
 * (event_type, event_id, uploader_user_id, ventana de 6 horas).
 *
 * Los comunicados NO viven en el feed: el último se muestra en el card
 * destacado del Home y la lista completa en /comunicados.
 *
 * Ordenado por timestamp más reciente del grupo.
 */

import { eventMetaKey, photoTitle, resolveEventMeta } from "./event-photos";
import { createSupabaseServer, isSupabaseConfigured } from "./supabase/server";
import type { EventPhoto, PhotoEventType } from "./types";

const GROUPING_WINDOW_HOURS = 6;
const GROUPING_WINDOW_MS = GROUPING_WINDOW_HOURS * 60 * 60 * 1000;
const PHOTOS_PER_GROUP_PREVIEW = 4;
const RAW_PHOTO_FETCH = 60; // últimos N uploads para agrupar

export type FeedPhotoGroup = {
  type: "photos";
  id: string; // clave compuesta única
  event_type: PhotoEventType;
  event_id: string | null;
  /** Fecha del momento (096), para ubicar una tanda suelta en /fotos. */
  taken_on: string | null;
  /** Nota de la tanda (la de la primera foto). */
  caption: string | null;
  event_title: string;
  event_when: string | null; // texto con fecha/hora si lo tenemos
  uploader_user_id: string;
  uploader_name: string;
  uploader_avatar_url: string | null;
  photo_ids: string[];
  preview_urls: string[]; // hasta PHOTOS_PER_GROUP_PREVIEW
  photo_count: number;
  reaction_total: number;
  comment_total: number;
  first_at: string;
  last_at: string; // usado para ordenar
};

export type FeedItem = FeedPhotoGroup;

export async function getHomeFeed(limit = 10): Promise<FeedItem[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createSupabaseServer();

  // 1) Últimas N fotos (las RLS filtran por localidad).
  const { data: rawPhotos } = await supabase
    .from("event_photos")
    // "*" y no una lista: `taken_on` existe recién con la 096, y nombrarlo
    // sin la migración dejaría el feed vacío.
    .select("*")
    .order("created_at", { ascending: false })
    .limit(RAW_PHOTO_FETCH);

  const photos = (rawPhotos ?? []) as EventPhoto[];

  // Agrupación por (event_type, event_id, uploader, bucket de 6h).
  // El bucket se calcula en milisegundos relativos a epoch para que
  // dos uploads cercanos en tiempo caigan en el mismo grupo.
  const groupsMap = new Map<string, FeedPhotoGroup>();
  for (const p of photos) {
    const ts = new Date(p.created_at).getTime();
    const bucket = Math.floor(ts / GROUPING_WINDOW_MS);
    // Las sueltas se agrupan además por fecha y nota: dos momentos
    // distintos subidos juntos son dos tandas.
    const loosePart =
      p.event_type === "libre" ? `:${p.taken_on ?? ""}:${p.caption ?? ""}` : "";
    const key = `${p.event_type}:${p.event_id}:${p.uploader_user_id}:${bucket}${loosePart}`;
    let g = groupsMap.get(key);
    if (!g) {
      g = {
        type: "photos",
        id: key,
        event_type: p.event_type,
        event_id: p.event_id,
        taken_on: p.taken_on ?? null,
        caption: p.caption,
        event_title: "", // se llena más abajo
        event_when: null,
        uploader_user_id: p.uploader_user_id,
        uploader_name: p.uploader_name,
        uploader_avatar_url: null,
        photo_ids: [],
        preview_urls: [],
        photo_count: 0,
        reaction_total: 0,
        comment_total: 0,
        first_at: p.created_at,
        last_at: p.created_at,
      };
      groupsMap.set(key, g);
    }
    g.photo_ids.push(p.id);
    g.photo_count += 1;
    if (g.preview_urls.length < PHOTOS_PER_GROUP_PREVIEW) {
      g.preview_urls.push(p.public_url);
    }
    if (p.created_at < g.first_at) g.first_at = p.created_at;
    if (p.created_at > g.last_at) g.last_at = p.created_at;
  }

  // 2) Ordenar por timestamp más reciente del grupo, tomar limit.
  const top = Array.from(groupsMap.values())
    .sort((a, b) => b.last_at.localeCompare(a.last_at))
    .slice(0, limit);

  // 3) Enriquecer photo groups con datos del evento, avatares y contadores.
  await enrichPhotoGroups(top);

  return top;
}

async function enrichPhotoGroups(groups: FeedPhotoGroup[]) {
  if (groups.length === 0) return;
  const supabase = createSupabaseServer();

  const uploaderIds = Array.from(new Set(groups.map((g) => g.uploader_user_id)));
  const allPhotoIds = groups.flatMap((g) => g.photo_ids);

  // Título + fecha del evento (resolución compartida con admin/boletín).
  const eventMeta = await resolveEventMeta(groups);

  // Avatares de uploaders
  const avatarMap = new Map<string, string | null>();
  if (uploaderIds.length > 0) {
    const { data } = await supabase
      .from("profiles")
      .select("id, avatar_url")
      .in("id", uploaderIds);
    for (const r of (data ?? []) as Array<{
      id: string;
      avatar_url: string | null;
    }>) {
      avatarMap.set(r.id, r.avatar_url);
    }
  }

  // Contadores agregados de reactions + comments (agregados en SQL).
  const reactionsByPhoto = new Map<string, number>();
  const commentsByPhoto = new Map<string, number>();
  if (allPhotoIds.length > 0) {
    const { data: counts } = await supabase.rpc(
      "get_photo_interaction_counts",
      { photo_ids: allPhotoIds }
    );
    for (const row of (counts ?? []) as Array<{
      photo_id: string;
      reaction_count: number;
      comment_count: number;
    }>) {
      reactionsByPhoto.set(row.photo_id, Number(row.reaction_count) || 0);
      commentsByPhoto.set(row.photo_id, Number(row.comment_count) || 0);
    }
  }

  for (const g of groups) {
    g.event_title = photoTitle(eventMeta, g.event_type, g.event_id, g.caption);
    if (g.event_type === "libre" || !g.event_id) {
      g.event_when = g.taken_on ? looseWhen(g.taken_on) : null;
    } else {
      g.event_when = eventMeta.get(eventMetaKey(g.event_type, g.event_id))?.when ?? null;
    }
    g.uploader_avatar_url = avatarMap.get(g.uploader_user_id) ?? null;
    g.reaction_total = g.photo_ids.reduce(
      (sum, id) => sum + (reactionsByPhoto.get(id) ?? 0),
      0
    );
    g.comment_total = g.photo_ids.reduce(
      (sum, id) => sum + (commentsByPhoto.get(id) ?? 0),
      0
    );
  }
}

const MONTHS_ES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

/** "5 de diciembre" (con el año si no es el corriente). Solo recibe ISO. */
function looseWhen(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return "";
  const year = y !== new Date().getFullYear() ? ` de ${y}` : "";
  return `${d} de ${MONTHS_ES[m - 1]}${year}`;
}
