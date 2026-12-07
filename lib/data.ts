/**
 * Data-access layer. Each function returns either rows from Supabase
 * (when configured) or seed data (for demo/offline).
 *
 * All functions are server-safe and async to make swapping to live data
 * a no-op for screens.
 *
 * ⚠️ El seed es SOLO para el modo demo (`!isSupabaseConfigured()`). Antes
 * también se usaba cuando la consulta volvía vacía o fallaba, y una
 * comunidad que todavía no había cargado nada veía necesidades de servicio,
 * actividades y comunicados inventados como si fueran suyos. Con Supabase,
 * vacío es vacío (cada pantalla tiene su estado vacío) y un error se loguea
 * y se muestra como vacío.
 */

import { cache } from "react";
import { chatFailure } from "./chat-errors";
import { CALENDAR_KINDS, effectiveEventColor } from "./calendar-kinds";
import { feastCelebration } from "./feast-schedule";
import { to24h } from "./format";
import { todayMontevideo } from "./announcement-expiry";
import { createSupabaseServer, isSupabaseConfigured } from "./supabase/server";
import {
  seedActivities,
  seedCalendarEvents,
  seedEscritos,
  seedFeaturedLocalAnnouncement,
  seedLocalAnnouncements,
  seedMessages,
  seedOracionesDelMes,
  seedRuhi,
  seedTreasury,
} from "./seed-data";
import type {
  Activity,
  CalendarEvent,
  ChatTopic,
  Feast,
  FeastLocation,
  FeastNewsItem,
  FeastPrayer,
  Message,
  Profile,
  StudyMaterial,
  Treasury,
} from "./types";

/** Una consulta de contenido que falló: se loguea con contexto y la
 *  pantalla la muestra vacía, nunca con datos de ejemplo. */
function dataFailure<T>(where: string, error: { message: string; code?: string }): T[] {
  console.error(`[data] ${where}: ${error.code ?? ""} ${error.message}`);
  return [];
}

export async function getMessages(): Promise<Message[]> {
  if (!isSupabaseConfigured()) return seedMessages;
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("messages")
    .select("id, date, title, excerpt, is_new, source, pdf_url")
    .eq("source", "casa_universal")
    .order("date", { ascending: false });
  if (error) return dataFailure("getMessages", error);
  return data as Message[];
}

/** Un mensaje de la Casa Universal por id, con su texto completo. */
export async function getMessage(id: string): Promise<Message | null> {
  if (!isSupabaseConfigured()) {
    return seedMessages.find((m) => m.id === id) ?? null;
  }
  const supabase = createSupabaseServer();
  const { data } = await supabase
    .from("messages")
    .select("*")
    .eq("id", id)
    .eq("source", "casa_universal")
    .maybeSingle();
  return (data as Message | null) ?? null;
}

export async function getLocalAnnouncements(): Promise<Message[]> {
  if (!isSupabaseConfigured()) return seedLocalAnnouncements;
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("messages")
    .select(
      // "*": anda con y sin la 095 (`activity_date`).
      "*"
    )
    // Los de la Asamblea Local y los de la Nacional en la misma lista
    // (057). No hace falta filtrar por localidad: la RLS de `messages`
    // ya devuelve los de esta localidad más los de `locality_id null`,
    // que es lo que significa "nacional" desde la 021.
    .in("source", ["asamblea_local", "asamblea_nacional"])
    .order("date", { ascending: false });
  if (error) return dataFailure("getLocalAnnouncements", error);
  return data as Message[];
}

/**
 * Un comunicado de la Asamblea (local o nacional) por id, para su
 * pantalla propia (`/comunicados/[id]`). La RLS decide si existe para
 * quien pregunta —audiencia, localidad, Amigo de la Fe—; si no, null y
 * la página responde 404. Mismo select que la lista.
 */
export async function getLocalAnnouncement(id: string): Promise<Message | null> {
  if (!isSupabaseConfigured()) {
    return seedLocalAnnouncements.find((m) => m.id === id) ?? null;
  }
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("messages")
    .select(
      // "*": anda con y sin la 095 (`activity_date`).
      "*"
    )
    .eq("id", id)
    .in("source", ["asamblea_local", "asamblea_nacional"])
    .maybeSingle();
  if (error) {
    dataFailure("getLocalAnnouncement", error);
    return null;
  }
  return (data as Message | null) ?? null;
}

/** Comunicado más reciente de la Asamblea Local — mostrado en la tarjeta destacada de Home. */
export async function getLatestLocalAnnouncement(): Promise<Message | null> {
  if (!isSupabaseConfigured()) return seedFeaturedLocalAnnouncement;
  const supabase = createSupabaseServer();
  // El más reciente de las DOS instituciones (057): un comunicado
  // nacional puede ser lo más importante que llegó esta semana y, si
  // esto filtrara solo los locales, no asomaría nunca en el Inicio.
  // Quién lo firma lo dice el rótulo de la tarjeta. Los que anuncian una
  // actividad que ya pasó (095) no se destacan.
  const latest = (notExpired: boolean) => {
    let q = supabase
      .from("messages")
      .select("id, date, title, excerpt, is_new, source")
      .in("source", ["asamblea_local", "asamblea_nacional"]);
    if (notExpired) {
      q = q.or(`activity_date.is.null,activity_date.gte.${todayMontevideo()}`);
    }
    return q.order("date", { ascending: false }).limit(1).maybeSingle();
  };
  let { data, error } = await latest(true);
  // Sin la 095 la columna no existe: se cae al más reciente, como antes.
  if (error) ({ data } = await latest(false));
  return (data as Message | null) ?? null;
}

export async function getActivities(): Promise<Activity[]> {
  if (!isSupabaseConfigured()) return seedActivities;
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("activities")
    .select("id, type, title, detail, starts_at, place")
    .order("starts_at", { ascending: true });
  if (error) return dataFailure("getActivities", error);
  return data as Activity[];
}

export async function getCalendarEvents(): Promise<CalendarEvent[]> {
  if (!isSupabaseConfigured()) return seedCalendarEvents;
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("calendar_events")
    // `locality_id` dice si el evento es de la institución puesta o de una
    // estructura que lo compartió con la comunidad (085): ese no se edita
    // desde acá.
    .select(
      "id, day, month, year, title, time, color, kind, location, image_url, is_system_seeded, locality_id"
    )
    .order("year", { ascending: true })
    .order("month", { ascending: true })
    .order("day", { ascending: true });
  if (error) return dataFailure("getCalendarEvents", error);
  return data as CalendarEvent[];
}

export async function getCalendarEvent(id: string): Promise<CalendarEvent | null> {
  if (!isSupabaseConfigured()) {
    return seedCalendarEvents.find((e) => e.id === id) ?? null;
  }
  const supabase = createSupabaseServer();
  const { data } = await supabase
    .from("calendar_events")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return (data as CalendarEvent | null) ?? null;
}

export async function getRuhiBooks(): Promise<StudyMaterial[]> {
  if (!isSupabaseConfigured()) return seedRuhi;
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("study_materials")
    .select("id, kind, number, title, subtitle, pdf_url, image_url, created_at")
    .eq("kind", "ruhi")
    .order("number", { ascending: true });
  if (error) return dataFailure("getRuhiBooks", error);
  return data as StudyMaterial[];
}

export async function getEscritos(): Promise<StudyMaterial[]> {
  if (!isSupabaseConfigured()) return seedEscritos;
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("study_materials")
    .select("id, kind, number, title, subtitle, pdf_url, image_url, created_at")
    .in("kind", ["escritos", "oraciones"]);
  if (error) return dataFailure("getEscritos", error);
  return data as StudyMaterial[];
}

/**
 * Libros (kind 'libros') — categoría de Materiales, normalmente nacional.
 * Devuelve nacional + local (RLS resuelve la visibilidad).
 */
export async function getLibros(): Promise<StudyMaterial[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("study_materials")
    .select("id, kind, number, title, subtitle, pdf_url, image_url, created_at")
    .eq("kind", "libros")
    .order("title", { ascending: true });
  if (error || !data) return [];
  return data as StudyMaterial[];
}

/** Lista completa de Oraciones del mes — más recientes primero. */
export async function getOracionesDelMes(): Promise<StudyMaterial[]> {
  if (!isSupabaseConfigured()) return seedOracionesDelMes;
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("study_materials")
    .select("id, kind, number, title, subtitle, pdf_url, image_url, created_at")
    .eq("kind", "oracion_del_mes")
    .order("created_at", { ascending: false });
  if (error) return dataFailure("getOracionesDelMes", error);
  return data as StudyMaterial[];
}

/** Oración del mes actual (la más reciente). */
export async function getLatestOracionDelMes(): Promise<StudyMaterial | null> {
  const all = await getOracionesDelMes();
  return all[0] ?? null;
}

/** Los medios de pago de "Cómo aportar" (tabla `treasury`, reducida a eso
 *  en la 076). Null si la comunidad nunca los cargó: la pantalla esconde la
 *  sección en vez de mostrar "Transferencia · Datos bancarios" inventados. */
export async function getTreasury(): Promise<Treasury | null> {
  if (!isSupabaseConfigured()) return seedTreasury;
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("treasury")
    .select("methods")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) console.error(`[data] getTreasury: ${error.code ?? ""} ${error.message}`);
  return (data as Treasury | null) ?? null;
}

// ─── Fiestas ────────────────────────────────────────────────────
export async function getFeasts(): Promise<Feast[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createSupabaseServer();
  const { data } = await supabase
    .from("feasts")
    .select(
      "id, bahai_month_name, bahai_month_index, bahai_year, gregorian_date, status, created_at"
    )
    .order("bahai_year", { ascending: false })
    .order("bahai_month_index", { ascending: false });
  return (data ?? []) as Feast[];
}

export async function getFeast(id: string): Promise<Feast | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = createSupabaseServer();
  const { data } = await supabase
    .from("feasts")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return (data as Feast | null) ?? null;
}

export async function getFeastLocations(feastId: string): Promise<FeastLocation[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createSupabaseServer();
  const { data } = await supabase
    .from("feast_locations")
    .select(
      "id, feast_id, name, address, starts_at, notes, participant_count, created_at"
    )
    .eq("feast_id", feastId)
    .order("starts_at", { ascending: true });
  return (data ?? []) as FeastLocation[];
}

export async function getFeastPrayers(feastId: string): Promise<FeastPrayer[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createSupabaseServer();
  const { data } = await supabase
    .from("feast_prayers")
    .select("id, feast_id, position, title, reference, body, created_at")
    .eq("feast_id", feastId)
    .order("position", { ascending: true });
  return (data ?? []) as FeastPrayer[];
}

/** Noticias del programa de la Fiesta (050), ordenadas por ámbito y posición. */
export async function getFeastNews(feastId: string): Promise<FeastNewsItem[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createSupabaseServer();
  const { data, error } = await supabase
    .from("feast_news_items")
    .select("id, feast_id, scope, position, date_label, title, body, image_url, created_at")
    .eq("feast_id", feastId)
    .order("position", { ascending: true });
  // Hasta que corra la 050 la tabla no existe: la Fiesta sigue funcionando
  // sin noticias en vez de romperse.
  if (error) {
    console.warn("[getFeastNews]", error.message);
    return [];
  }
  return (data ?? []) as FeastNewsItem[];
}

/** Próxima Fiesta a celebrar (la in_progress, o la published más próxima). */
export async function getCurrentFeast(): Promise<Feast | null> {
  const all = await getFeasts();
  const inProgress = all.find((f) => f.status === "in_progress");
  if (inProgress) return inProgress;

  const todayIso = new Date().toISOString().slice(0, 10);
  const upcoming = all
    .filter(
      (f) =>
        f.status === "published" &&
        (f.gregorian_date ?? "9999-99-99") >= todayIso
    )
    .sort((a, b) =>
      (a.gregorian_date ?? "").localeCompare(b.gregorian_date ?? "")
    );
  return upcoming[0] ?? null;
}

/**
 * Badges del home para el usuario actual.
 * - chat_has_unseen: true cuando hay respuestas de la Secretaría que
 *   este miembro aún no abrió. Apaga al visitar /chat.
 * - comunicados_has_unseen: true cuando hay comunicados de la Asamblea
 *   Local publicados después de la última vez que abrió la sección
 *   (`profiles.comunicados_seen_at`). Apaga al visitar /comunicados.
 */
/**
 * Avisos de novedades del Inicio y la TabBar.
 *
 * Envuelta en cache() de React: el layout de (app) y la home la llaman
 * las dos con el mismo userId en el mismo render, y son 3 consultas cada
 * vez. El caché es por request, así que no queda estado entre usuarios ni
 * entre navegaciones — solo evita preguntar dos veces lo mismo.
 */
export const getBadges = cache(async function getBadges(
  userId?: string | null
): Promise<{
  chat_has_unseen: boolean;
  comunicados_has_unseen: boolean;
}> {
  if (!isSupabaseConfigured() || !userId) {
    return { chat_has_unseen: false, comunicados_has_unseen: false };
  }
  const supabase = createSupabaseServer();

  const [chatRes, profileRes] = await Promise.all([
    supabase
      .from("chat_messages")
      .select("*", { count: "exact", head: true })
      .eq("member_id", userId)
      .eq("is_admin_reply", true)
      .eq("read_by_member", false),
    supabase
      .from("profiles")
      .select("comunicados_seen_at")
      .eq("id", userId)
      .maybeSingle(),
  ]);

  const seenAt =
    (profileRes.data as { comunicados_seen_at: string | null } | null)
      ?.comunicados_seen_at ?? null;

  // ¿Hay algún comunicado más nuevo que la última visita? Si nunca lo
  // abrió (seenAt null) cuenta cualquier comunicado existente.
  let comunicadosQuery = supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("source", "asamblea_local");
  if (seenAt) comunicadosQuery = comunicadosQuery.gt("created_at", seenAt);
  const { count: comunicadosCount } = await comunicadosQuery;

  return {
    chat_has_unseen: (chatRes.count ?? 0) > 0,
    comunicados_has_unseen: (comunicadosCount ?? 0) > 0,
  };
});

/**
 * Un canal del chat que este usuario atiende, con lo que tiene pendiente.
 * `pending: null` = no se pudo consultar. Es distinto de cero y hay que
 * decirlo: un "Al día" falso esconde justamente lo que hay que atender.
 */
export type ChatDuty = { topic: ChatTopic; pending: number | null };

/**
 * Canales del chat que la persona atiende y cuántos mensajes tiene sin
 * leer en cada uno. Alimenta el atajo del Inicio: quien contesta entraba
 * al panel y buscaba en el sidebar, así que el lugar para responder
 * quedaba escondido.
 *
 * Devuelve vacío para casi todo el mundo — es lo normal, la comunidad no
 * atiende nada. Exige `role='admin'` además del tag porque el destino es
 * el panel, y el middleware no deja entrar a un `role='member'`: sin eso
 * el atajo llevaría a una pared.
 *
 * Una sola consulta para los dos canales; los mensajes sin leer son
 * pocos, así que contar en JS sale más barato que dos head-counts (que
 * en esta región cuestan ~120 ms cada uno).
 */
export async function getChatDuty(profile: Profile): Promise<ChatDuty[]> {
  const topics: ChatTopic[] = [];
  if (profile.role === "admin") {
    if (profile.can_respond_chat) topics.push("secretaria");
    if (profile.can_manage_treasury) topics.push("tesoreria");
  }
  if (topics.length === 0 || !isSupabaseConfigured()) return [];

  const supabase = createSupabaseServer();
  // La RLS ya acota por localidad y por tag: un admin con tag de chat no
  // ve las filas de 'tesoreria' aunque el `in` las pida.
  const { data, error } = await supabase
    .from("chat_messages")
    .select("topic")
    .eq("read", false)
    .eq("is_admin_reply", false)
    .in("topic", topics);

  if (error) {
    chatFailure("duty", error, "");
    return topics.map((topic) => ({ topic, pending: null }));
  }

  const rows = (data ?? []) as Array<{ topic: ChatTopic }>;
  return topics.map((topic) => ({
    topic,
    pending: rows.filter((r) => r.topic === topic).length,
  }));
}

/** Próximos N eventos del calendario, ordenados por fecha. */
export async function getUpcomingCalendarEvents(
  limit = 2
): Promise<CalendarEvent[]> {
  if (!isSupabaseConfigured()) {
    const today = new Date();
    const todayKey =
      today.getFullYear() * 10000 +
      (today.getMonth() + 1) * 100 +
      today.getDate();
    return seedCalendarEvents
      .filter((e) => e.year * 10000 + e.month * 100 + e.day >= todayKey)
      .sort(
        (a, b) =>
          a.year * 10000 + a.month * 100 + a.day -
          (b.year * 10000 + b.month * 100 + b.day)
      )
      .slice(0, limit);
  }

  const supabase = createSupabaseServer();
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  const d = today.getDate();

  // Solo filas con fecha de hoy o futura:
  //   year > Y  OR  (year = Y AND (month > M OR (month = M AND day >= D)))
  const { data, error } = await supabase
    .from("calendar_events")
    .select("id, day, month, year, title, time, color, kind, location")
    .or(
      `year.gt.${y},and(year.eq.${y},month.gt.${m}),and(year.eq.${y},month.eq.${m},day.gte.${d})`
    )
    .order("year", { ascending: true })
    .order("month", { ascending: true })
    .order("day", { ascending: true })
    .limit(limit);

  if (error) return dataFailure("getUpcomingCalendarEvents", error);
  return (data ?? []) as CalendarEvent[];
}

// ─── Vista unificada del calendario ─────────────────────────────
//
// Fusiona calendar_events + Fiestas (y, a futuro, Días Sagrados) en
// una sola lista cronológica. La RLS controla qué ve cada rol:
//   - miembros (no admin) ven solo Fiestas published/in_progress
//   - admins ven todo en su localidad
//
// Para una Fiesta, la fecha que se usa en la vista es la de
// celebración (la noche anterior a la fecha oficial), porque es
// cuando los miembros efectivamente concurren.

export type UnifiedCalendarItem = {
  id: string;
  source: "calendar_event" | "feast";
  href: string;           // ruta pública (vista de miembro)
  adminHref: string;      // ruta de edición admin
  day: number;
  month: number;
  year: number;
  title: string;
  time: string;
  kind: import("./calendar-kinds").CalendarEventKind;
  color: string;          // color visual efectivo
  location: string | null;
  image_url: string | null;
  /** true para Días Sagrados auto-sembrados (no borrables). */
  isSystemSeeded: boolean;
  /** Solo para Fiestas; null en eventos del calendario. */
  feastStatus: import("./types").FeastStatus | null;
  /** De qué institución es, si no es la puesta (082/085). */
  institution?: string | null;
  /** Familia local (una AEL y sus estructuras) o nacional (085). */
  family?: "local" | "agrupacion" | "nacional";
  /** De otra institución: se ve, no se edita desde acá. */
  readOnly?: boolean;
  /** La institución dueña del evento. */
  localityId?: string | null;
};

export async function getUnifiedCalendarItems(): Promise<UnifiedCalendarItem[]> {
  const [events, feasts] = await Promise.all([getCalendarEvents(), getFeasts()]);

  // Para enriquecer la tarjeta de cada Fiesta con horario y lugar,
  // traemos también las feast_locations cargadas por la Asamblea.
  // Usamos la PRIMERA location en orden cronológico como representante
  // en el calendario; si hay más de una, lo indicamos con "+N más".
  type FeastLoc = {
    feast_id: string;
    name: string | null;
    starts_at: string;
  };
  let locationsByFeast = new Map<string, FeastLoc[]>();
  if (isSupabaseConfigured() && feasts.length > 0) {
    const supabase = createSupabaseServer();
    const { data: locs } = await supabase
      .from("feast_locations")
      .select("feast_id, name, starts_at")
      .in("feast_id", feasts.map((f) => f.id))
      .order("starts_at", { ascending: true });
    for (const row of (locs ?? []) as FeastLoc[]) {
      const arr = locationsByFeast.get(row.feast_id) ?? [];
      arr.push(row);
      locationsByFeast.set(row.feast_id, arr);
    }
  }

  const fromEvents: UnifiedCalendarItem[] = events.map((e) => ({
    id: e.id,
    source: "calendar_event",
    href: `/calendario/${e.id}`,
    adminHref: `/admin/calendario/${e.id}`,
    day: e.day,
    month: e.month,
    year: e.year,
    title: e.title,
    time: e.time,
    kind: e.kind ?? "actividad_general",
    color: effectiveEventColor(e.kind, e.color),
    location: e.location ?? null,
    image_url: e.image_url ?? null,
    isSystemSeeded: e.is_system_seeded === true,
    feastStatus: null,
    localityId: e.locality_id ?? null,
  }));

  const fromFeasts: UnifiedCalendarItem[] = feasts
    .filter((f) => f.gregorian_date)
    .map((f) => {
      const locs = locationsByFeast.get(f.id) ?? [];
      const firstLoc = locs[0];

      // Si la Asamblea cargó al menos un lugar, manda su fecha/hora (la
      // celebración puede no ser la noche anterior si la mueven). Si no,
      // la víspera + "Al atardecer". La regla vive en feast-schedule.ts
      // porque los recordatorios por push tienen que decir lo mismo.
      const celebration = feastCelebration(
        f.gregorian_date!,
        firstLoc?.starts_at
      );
      const [year, month, day] = celebration.date
        .split("-")
        .map((n) => parseInt(n, 10));
      const time = celebration.time;

      const locationLabel = firstLoc?.name
        ? locs.length > 1
          ? `${firstLoc.name} (+${locs.length - 1})`
          : firstLoc.name
        : null;

      return {
        id: f.id,
        source: "feast",
        href: `/fiestas/${f.id}`,
        adminHref: `/admin/fiestas/${f.id}`,
        day,
        month,
        year,
        title: `Fiesta de ${f.bahai_month_name}`,
        time,
        kind: "fiesta_19_dias",
        color: CALENDAR_KINDS.fiesta_19_dias.color,
        location: locationLabel,
        image_url: null,
        isSystemSeeded: true,
        feastStatus: f.status,
      } as UnifiedCalendarItem;
    });

  return [...fromEvents, ...fromFeasts].sort(
    (a, b) =>
      a.year * 10000 + a.month * 100 + a.day -
      (b.year * 10000 + b.month * 100 + b.day)
  );
}
