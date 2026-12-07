import Link from "next/link";
import { ComunicadoListItem } from "@/components/comunicados/ComunicadoListItem";
import { ComunicadosSearch } from "@/components/comunicados/ComunicadosSearch";
import { HashRedirect } from "@/components/comunicados/HashRedirect";
import { GoldHeader } from "@/components/GoldHeader";
import { AEL_SEGMENTS, SegmentedNav } from "@/components/SegmentedNav";
import { requireMember } from "@/lib/auth";
import { isPastActivity, todayMontevideo } from "@/lib/announcement-expiry";
import { getLocalAnnouncements } from "@/lib/data";
import { getMyMessageReads, isNewForReader } from "@/lib/message-reads";
import { getMyPollVotes, getPollsForMessages } from "@/lib/polls";
import { markComunicadosSeenAction } from "./actions";

export const revalidate = 60;

/**
 * La lista de Comunicados: tarjetas compactas (imagen, título, asunto)
 * que abren el comunicado en su pantalla propia, `/comunicados/[id]`.
 * El texto completo no se muestra acá, pero el buscador sigue
 * buscando en él.
 */
export default async function ComunicadosPage({
  searchParams,
}: {
  searchParams: { ocultos?: string; pasados?: string };
}) {
  const showPast = searchParams.pasados === "1";
  const showHidden = !showPast && searchParams.ocultos === "1";
  const [session, announcements] = await Promise.all([
    requireMember("/comunicados"),
    getLocalAnnouncements(),
  ]);
  const ids = announcements.map((m) => m.id);

  // Apaga el punto de aviso de AEL — el miembro acaba de abrir Comunicados.
  // Y trae qué comunicados ya vio/confirmó esta persona (048): el badge
  // "Nuevo" y la línea "pide confirmar lectura" salen de ahí. De las
  // encuestas (051) la lista solo necesita si están abiertas y si esta
  // persona ya votó; los totales se ven al abrir.
  const [, reads, polls] = await Promise.all([
    markComunicadosSeenAction(session.user.id),
    getMyMessageReads(session.user.id, ids),
    getPollsForMessages(ids),
  ]);
  const pollIds = [...polls.values()].map((p) => p.id);
  const myVotes = await getMyPollVotes(session.user.id, pollIds);

  // 057: los nacionales que la persona ocultó salen de la lista, salvo
  // que esté mirando justamente los ocultos. Se filtra acá y no en la
  // consulta porque la marca vive en `message_reads`, que ya se trajo.
  const hiddenIds = new Set(
    [...reads.values()].filter((r) => r.hidden_at).map((r) => r.message_id)
  );
  // 095: los que anuncian una actividad que ya pasó salen solos de la
  // lista (de la AEL y de la AEN) y viven en "Comunicados pasados". El
  // link directo sigue abriendo cada uno.
  const today = todayMontevideo();
  const pastIds = new Set(
    announcements.filter((m) => isPastActivity(m, today)).map((m) => m.id)
  );
  const visible = announcements.filter((m) =>
    showPast
      ? pastIds.has(m.id)
      : !pastIds.has(m.id) &&
        (showHidden ? hiddenIds.has(m.id) : !hiddenIds.has(m.id))
  );
  const hiddenCount = [...hiddenIds].filter((id) => !pastIds.has(id)).length;
  const browsing = showHidden || showPast;

  return (
    <>
      <HashRedirect />
      <GoldHeader
        title="Institucional"
        subtitle={session.locality.name}
        backHref="/"
      />
      <SegmentedNav items={AEL_SEGMENTS} />
      {/* Buscador y lista van juntos: el filtrado es del navegador. */}
      <ComunicadosSearch
        emptyText={
          showPast
            ? "No hay comunicados de actividades pasadas."
            : showHidden
              ? "No ocultaste ningún comunicado."
              : "No hay comunicados vigentes."
        }
        items={visible.map((m, i) => {
          const read = reads.get(m.id) ?? null;
          const poll = polls.get(m.id) ?? null;
          return {
            id: m.id,
            haystack: [m.title, m.subject, m.excerpt, m.full_text, poll?.question]
              .filter(Boolean)
              .join(" "),
            card: (
              <ComunicadoListItem
                message={m}
                read={read}
                isNew={isNewForReader(m, read ?? undefined)}
                featured={i === 0}
                poll={poll}
                myVote={poll ? myVotes.get(poll.id) ?? null : null}
              />
            ),
          };
        })}
        footer={
          // La salida y la vuelta de los ocultos y de los pasados. Cada
          // link aparece solo si hay algo detrás.
          (browsing || hiddenCount > 0 || pastIds.size > 0) && (
            <div className="mt-6 flex justify-center gap-5 text-center">
              {browsing ? (
                <Link
                  href="/comunicados"
                  className="text-[12px] font-semibold text-muted hover:text-dark"
                >
                  ← Volver a mis comunicados
                </Link>
              ) : (
                <>
                  {pastIds.size > 0 && (
                    <Link
                      href="/comunicados?pasados=1"
                      className="text-[12px] font-semibold text-muted hover:text-dark"
                    >
                      Comunicados pasados ({pastIds.size})
                    </Link>
                  )}
                  {hiddenCount > 0 && (
                    <Link
                      href="/comunicados?ocultos=1"
                      className="text-[12px] font-semibold text-muted hover:text-dark"
                    >
                      Ver ocultos ({hiddenCount})
                    </Link>
                  )}
                </>
              )}
            </div>
          )
        }
      />
    </>
  );
}
