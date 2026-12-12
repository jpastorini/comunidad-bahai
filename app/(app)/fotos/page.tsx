import Link from "next/link";
import { GoldHeader } from "@/components/GoldHeader";
import { PhotoGrid } from "@/components/gallery/PhotoGrid";
import { requireMember } from "@/lib/auth";
import { eventMetaKey, getCommunityPhotos } from "@/lib/event-photos";
import { getPhotosInteractions } from "@/lib/photo-interactions";
import {
  LOOSE_PHOTO_TITLE,
  photoDayAnchor,
  photoEventHref,
} from "@/lib/photo-links";
import type { EventPhoto } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Fotos de la comunidad (096): todas las fotos de la localidad, de eventos
 * y sueltas, por la fecha del momento. Cada día se parte en tandas —un
 * evento, o una nota de quien subió fotos sueltas— con su propia grilla.
 */
export default async function FotosPage({
  searchParams,
}: {
  searchParams: { hasta?: string };
}) {
  const session = await requireMember("/fotos");
  const page = await getCommunityPhotos(session.locality.id, searchParams.hasta);
  const { reactions, comments } = await getPhotosInteractions(
    page.photos.map((p) => p.id),
    session.user.id
  );

  const days = groupByDay(page.photos, page.eventTitles);

  return (
    <>
      <GoldHeader
        title="Fotos de la comunidad"
        subtitle={session.locality.name}
        backHref="/"
      />
      <main className="scroll-area flex-1 px-4 pb-28 pt-3.5">
        <Link
          href="/fotos/subir"
          className="tap mb-4 flex items-center justify-center gap-2 rounded-xl bg-terra px-4 py-3 text-[13.5px] font-semibold text-white shadow-card-soft"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
            <circle cx="12" cy="13" r="4" />
          </svg>
          Compartir fotos
        </Link>

        {!page.ready && (
          <div className="mb-4 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-[12.5px] text-amber-900">
            Falta aplicar la migración 096 para ver las fotos por fecha.
          </div>
        )}

        {page.ready && days.length === 0 && (
          <div className="rounded-2xl border border-dashed border-black/10 bg-card/50 px-4 py-12 text-center text-[13px] text-muted">
            Todavía no hay fotos. Compartí las de una actividad, aunque no esté
            en el calendario.
          </div>
        )}

        <div className="flex flex-col gap-6">
          {days.map((day) => (
            <section key={day.date} id={photoDayAnchor(day.date)} className="scroll-mt-4">
              <h2 className="mb-2 font-display text-[16px] font-semibold capitalize text-dark">
                {dayLabel(day.date)}
              </h2>
              <div className="flex flex-col gap-4">
                {day.groups.map((g) => (
                  <div key={g.key}>
                    <div className="mb-1.5">
                      {g.href ? (
                        <Link
                          href={g.href}
                          className="text-[13px] font-semibold text-terra hover:underline"
                        >
                          {g.title}
                        </Link>
                      ) : (
                        <div className="text-[13px] font-semibold text-dark">
                          {g.title}
                        </div>
                      )}
                      {g.note && (
                        <p className="mt-0.5 whitespace-pre-line text-[12.5px] leading-snug text-dark/80">
                          {g.note}
                        </p>
                      )}
                      <div className="mt-0.5 text-[10.5px] text-muted">
                        {g.uploaders.join(", ")} · {g.photos.length}{" "}
                        {g.photos.length === 1 ? "foto" : "fotos"}
                      </div>
                    </div>
                    <PhotoGrid
                      photos={g.photos}
                      currentUserId={session.user.id}
                      currentUserName={session.profile.full_name ?? null}
                      isAdmin={session.profile.role === "admin"}
                      adminLocalityId={session.locality.id}
                      variant="full"
                      reactionsMap={reactions}
                      commentsMap={comments}
                    />
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        {page.olderFrom && (
          <Link
            href={`/fotos?hasta=${page.olderFrom}`}
            className="tap mt-6 block rounded-xl border border-black/[0.1] bg-card px-4 py-3 text-center text-[13px] font-semibold text-terra"
          >
            Ver fotos anteriores
          </Link>
        )}
        {searchParams.hasta && (
          <Link
            href="/fotos"
            className="mt-3 block text-center text-[12px] font-semibold text-muted hover:text-terra"
          >
            ← Volver a las más recientes
          </Link>
        )}
      </main>
    </>
  );
}

type PhotoGroup = {
  key: string;
  title: string;
  /** Al evento; una tanda suelta no tiene a dónde ir. */
  href: string | null;
  /** La nota completa de una tanda suelta (la de un evento va por foto). */
  note: string | null;
  uploaders: string[];
  photos: EventPhoto[];
};

type PhotoDay = { date: string; groups: PhotoGroup[] };

function groupByDay(
  photos: EventPhoto[],
  eventTitles: Record<string, string>
): PhotoDay[] {
  const days: PhotoDay[] = [];
  const byDay = new Map<string, Map<string, PhotoGroup>>();
  for (const p of photos) {
    const date = p.taken_on ?? p.created_at.slice(0, 10);
    let groups = byDay.get(date);
    if (!groups) {
      groups = new Map();
      byDay.set(date, groups);
      days.push({ date, groups: [] });
    }
    const loose = p.event_type === "libre" || !p.event_id;
    const key = loose
      ? `libre:${p.caption ?? ""}`
      : eventMetaKey(p.event_type, p.event_id);
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        title: loose
          ? LOOSE_PHOTO_TITLE
          : eventTitles[key] ?? p.event_title ?? "Evento",
        href: loose ? null : photoEventHref(p.event_type, p.event_id),
        note: loose ? p.caption : null,
        uploaders: [],
        photos: [],
      };
      groups.set(key, g);
    }
    if (!g.uploaders.includes(p.uploader_name)) g.uploaders.push(p.uploader_name);
    g.photos.push(p);
  }
  for (const d of days) d.groups = Array.from(byDay.get(d.date)!.values());
  return days;
}

const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** "sábado 5 de diciembre" (con el año si no es el corriente). Solo ISO. */
function dayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const year = y !== new Date().getFullYear() ? ` de ${y}` : "";
  return `${WEEKDAYS[wd]} ${d} de ${MONTHS[m - 1]}${year}`;
}
