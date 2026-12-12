"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import {
  EVENT_PHOTOS_BUCKET,
  MAX_UPLOAD_BYTES,
  MONTHLY_UPLOAD_LIMIT,
  eventMetaKey,
  getMonthlyUploadCount,
  resolveEventMeta,
} from "@/lib/event-photos";
import { feastCelebration } from "@/lib/feast-schedule";
import {
  LOOSE_NOTE_MAX,
  PHOTO_CAPTION_MAX,
  photoRevalidatePaths,
} from "@/lib/photo-links";
import { createSupabaseServer } from "@/lib/supabase/server";
import type { PhotoEventType } from "@/lib/types";

type UploadResult = { ok: boolean; error: string | null };

type Supabase = ReturnType<typeof createSupabaseServer>;

const TZ = process.env.APP_TIMEZONE || "America/Montevideo";

function todayCivil(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Fecha del evento, la misma que muestra el calendario. */
async function eventDate(
  supabase: Supabase,
  eventType: "calendar" | "feast",
  eventId: string
): Promise<string | null> {
  const pad = (n: number) => String(n).padStart(2, "0");
  if (eventType === "calendar") {
    const { data } = await supabase
      .from("calendar_events")
      .select("day, month, year")
      .eq("id", eventId)
      .maybeSingle();
    if (!data) return null;
    return `${data.year}-${pad(data.month)}-${pad(data.day)}`;
  }
  const [{ data: feast }, { data: loc }] = await Promise.all([
    supabase.from("feasts").select("gregorian_date").eq("id", eventId).maybeSingle(),
    supabase
      .from("feast_locations")
      .select("starts_at")
      .eq("feast_id", eventId)
      .order("starts_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);
  if (!feast?.gregorian_date) return null;
  return feastCelebration(feast.gregorian_date, loc?.starts_at ?? null).date;
}

function isSchemaMissing(code: string | undefined): boolean {
  return code === "PGRST204" || code === "42703" || code === "23514";
}

export async function uploadEventPhotoAction(
  formData: FormData
): Promise<UploadResult> {
  const session = await requireMember();
  const supabase = createSupabaseServer();

  const eventType = formData.get("event_type") as string;
  const eventId = ((formData.get("event_id") as string) || "").trim();
  const caption = ((formData.get("caption") as string) || "").trim();
  const takenOnRaw = ((formData.get("taken_on") as string) || "").trim();
  const consent = formData.get("consent") === "on";
  const file = formData.get("file") as File | null;

  if (!consent) {
    return {
      ok: false,
      error: "Debes marcar el consentimiento antes de subir la foto.",
    };
  }
  if (!file || file.size === 0) {
    return { ok: false, error: "Seleccioná una foto." };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      error: `La foto supera los ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
    };
  }
  if (!file.type.startsWith("image/")) {
    return { ok: false, error: "El archivo debe ser una imagen." };
  }
  if (eventType !== "calendar" && eventType !== "feast" && eventType !== "libre") {
    return { ok: false, error: "Tipo de evento inválido." };
  }
  const loose = eventType === "libre";
  if (!loose && !eventId) {
    return { ok: false, error: "Falta el identificador del evento." };
  }
  if (caption.length > (loose ? LOOSE_NOTE_MAX : PHOTO_CAPTION_MAX)) {
    return { ok: false, error: "La nota es demasiado larga." };
  }

  // La fecha del momento: en una suelta la elige quien sube (no puede ser
  // futura); en una de evento es la del evento.
  let takenOn: string | null;
  if (loose) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(takenOnRaw) || Number.isNaN(Date.parse(takenOnRaw))) {
      return { ok: false, error: "Indicá cuándo se sacó la foto (dd/mm/aaaa)." };
    }
    if (takenOnRaw > todayCivil()) {
      return { ok: false, error: "La fecha de la foto no puede ser futura." };
    }
    if (takenOnRaw < "1950-01-01") {
      return { ok: false, error: "Revisá la fecha de la foto." };
    }
    takenOn = takenOnRaw;
  } else {
    takenOn = await eventDate(supabase, eventType, eventId);
  }

  // Límite blando mensual
  const monthlyCount = await getMonthlyUploadCount(session.user.id);
  if (monthlyCount >= MONTHLY_UPLOAD_LIMIT) {
    return {
      ok: false,
      error: `Alcanzaste el límite de ${MONTHLY_UPLOAD_LIMIT} fotos por mes.`,
    };
  }

  const extFromName = file.name.split(".").pop();
  const ext = (extFromName || (file.type.split("/")[1] ?? "jpg"))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 4) || "jpg";
  // La comunidad de la foto es la de quien la sube.
  const path = loose
    ? `${session.locality.id}/libre/${crypto.randomUUID()}.${ext}`
    : `${session.locality.id}/${eventType}/${eventId}/${crypto.randomUUID()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(EVENT_PHOTOS_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });

  if (uploadError) {
    console.error("[uploadEventPhotoAction] storage error:", uploadError);
    return { ok: false, error: `Error al subir: ${uploadError.message}` };
  }

  const { data: pub } = supabase.storage
    .from(EVENT_PHOTOS_BUCKET)
    .getPublicUrl(path);

  // Snapshot del título del evento (para mostrarlo en el boletín nacional,
  // donde la RLS no deja resolver eventos de otras localidades).
  let eventTitle: string | null = null;
  if (!loose) {
    const meta = await resolveEventMeta([{ event_type: eventType, event_id: eventId }]);
    eventTitle = meta.get(eventMetaKey(eventType, eventId))?.title ?? null;
  }

  const row: Record<string, unknown> = {
    event_type: eventType as PhotoEventType,
    event_id: loose ? null : eventId,
    uploader_user_id: session.user.id,
    uploader_name: session.profile.full_name || session.user.email || "Creyente",
    storage_path: path,
    public_url: pub.publicUrl,
    caption: caption || null,
    event_title: eventTitle,
    file_size_bytes: file.size,
    mime_type: file.type,
    locality_id: session.locality.id,
  };
  if (takenOn) row.taken_on = takenOn;

  let { error: insertError } = await supabase.from("event_photos").insert(row);
  // Sin la 096 una foto de evento se guarda igual, sin la fecha.
  if (insertError && !loose && takenOn && isSchemaMissing(insertError.code)) {
    delete row.taken_on;
    ({ error: insertError } = await supabase.from("event_photos").insert(row));
  }

  if (insertError) {
    // Limpiar storage si falló el insert.
    await supabase.storage.from(EVENT_PHOTOS_BUCKET).remove([path]);
    console.error("[uploadEventPhotoAction] insert error:", insertError);
    if (loose && isSchemaMissing(insertError.code)) {
      return {
        ok: false,
        error: "Todavía no se pueden subir fotos sin evento: falta aplicar la migración 096.",
      };
    }
    return { ok: false, error: `Error: ${insertError.message}` };
  }

  for (const p of photoRevalidatePaths(eventType as PhotoEventType, loose ? null : eventId)) {
    revalidatePath(p);
  }
  revalidatePath("/");

  return { ok: true, error: null };
}

export async function deleteEventPhotoAction(
  photoId: string
): Promise<UploadResult> {
  const session = await requireMember();
  const supabase = createSupabaseServer();

  const { data: photo } = await supabase
    .from("event_photos")
    .select("*")
    .eq("id", photoId)
    .maybeSingle();

  if (!photo) return { ok: false, error: "Foto no encontrada." };

  const isOwner = photo.uploader_user_id === session.user.id;
  const isAdmin =
    session.profile.role === "admin" &&
    photo.locality_id === session.locality.id;

  if (!isOwner && !isAdmin) {
    return { ok: false, error: "No tenés permiso para borrar esta foto." };
  }

  const { error: dbError } = await supabase
    .from("event_photos")
    .delete()
    .eq("id", photoId);
  if (dbError) return { ok: false, error: dbError.message };

  // Best-effort: borrar del storage. Si falla, queda huérfano pero no
  // bloqueamos al usuario.
  await supabase.storage.from(EVENT_PHOTOS_BUCKET).remove([photo.storage_path]);

  for (const p of photoRevalidatePaths(photo.event_type, photo.event_id)) {
    revalidatePath(p);
  }

  return { ok: true, error: null };
}
