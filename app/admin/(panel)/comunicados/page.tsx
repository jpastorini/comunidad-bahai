import Link from "next/link";
import { Banner, Button, DataTable, PageHeader } from "@/components/admin/ui";
import { requirePermission } from "@/lib/auth";
import { getReadCountsForMessages } from "@/lib/message-reads";
import { getPollCountsForMessages } from "@/lib/polls";
import { getLocalityPushReach } from "@/lib/push";
import { createSupabaseServer } from "@/lib/supabase/server";
import { formatMessageDate } from "@/lib/format";
import { isPastActivity } from "@/lib/announcement-expiry";
import type { Message } from "@/lib/types";
import { isNationalLocality } from "@/lib/types";
import { deleteComunicadoAction } from "./actions";

export default async function AdminComunicadosPage() {
  const session = await requirePermission("comunicados");
  const supabase = createSupabaseServer();
  // 057: la Asamblea Nacional gestiona los comunicados nacionales; una
  // Asamblea Local, los suyos. Es la misma pantalla y lo que cambia es
  // la comunidad que tenés puesta.
  const national = isNationalLocality(session.locality);
  const [{ data }, pushReach] = await Promise.all([
    supabase
      .from("messages")
      .select("*")
      .eq("source", national ? "asamblea_nacional" : "asamblea_local")
      .order("date", { ascending: false }),
    getLocalityPushReach(session.locality.id),
  ]);

  const rows = (data ?? []) as Message[];
  // Quién vio cada comunicado (048) y cuántos votaron su encuesta (051).
  // `null` = la tabla no existe todavía. La audiencia de un comunicado
  // nacional es todo el país, y por eso va `null` como localidad.
  const [readCounts, pollCounts] = await Promise.all([
    getReadCountsForMessages(rows, national ? null : session.locality.id),
    getPollCountsForMessages(rows.map((m) => m.id)),
  ]);

  return (
    <>
      <PageHeader
        eyebrow="Comunicación"
        title="Comunicados"
        description="Comunicados de la Asamblea Local con texto, imagen de invitación y PDF adjunto."
        actions={
          <Button href="/admin/comunicados/nuevo">+ Nuevo comunicado</Button>
        }
      />

      <div className="mb-4">
        <Banner tone="info">
          {pushReach.total === 0 ? (
            "Aún no hay creyentes en la comunidad."
          ) : pushReach.withPush === 0 ? (
            <>
              Al publicar, la notificación push <strong>no llega a nadie</strong>{" "}
              todavía: ninguno de los {pushReach.total} creyentes activó las
              notificaciones.
            </>
          ) : (
            <>
              Al publicar, la notificación push llega a{" "}
              <strong>
                {pushReach.withPush} de {pushReach.total}
              </strong>{" "}
              creyentes con notificaciones activas.
            </>
          )}
        </Banner>
      </div>

      <DataTable
        rows={rows}
        rowKey={(m) => m.id}
        empty="Aún no hay comunicados publicados."
        columns={[
          {
            key: "date",
            label: "Fecha",
            width: "130px",
            render: (m) => (
              <span className="font-medium text-terra">
                {formatMessageDate(m.date)}
              </span>
            ),
          },
          {
            key: "title",
            label: "Comunicado",
            render: (m) => (
              <div>
                <div className="font-display text-[15px] font-semibold text-dark">
                  {m.title}
                </div>
                {m.subject && (
                  <div className="mt-0.5 text-[11px] font-medium uppercase tracking-wide text-amber">
                    {m.subject}
                  </div>
                )}
                {m.activity_date && (
                  <div className="mt-0.5 text-[11px] text-muted">
                    Actividad: {formatMessageDate(m.activity_date)}
                    {isPastActivity(m) && (
                      <span className="ml-1.5 rounded bg-black/[0.06] px-1.5 py-0.5 font-semibold">
                        Ya no se muestra en la app
                      </span>
                    )}
                  </div>
                )}
                <div className="mt-0.5 line-clamp-1 text-[12px] text-muted">
                  {m.excerpt}
                </div>
              </div>
            ),
          },
          {
            key: "attachments",
            label: "Adjuntos",
            width: "110px",
            render: (m) => {
              const tags: string[] = [];
              if (m.image_url) tags.push("IMG");
              if (m.pdf_url) tags.push("PDF");
              return tags.length === 0 ? (
                <span className="text-[11px] text-muted">—</span>
              ) : (
                <div className="flex gap-1">
                  {tags.map((t) => (
                    <span
                      key={t}
                      className="rounded bg-gold/15 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-gold-dark"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              );
            },
          },
          {
            key: "audience",
            label: "Audiencia",
            width: "110px",
            render: (m) =>
              m.audience === "todos" ? (
                <span className="rounded bg-green/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-green">
                  Todos
                </span>
              ) : (
                <span className="text-[11px] text-muted">Creyentes</span>
              ),
          },
          {
            key: "reads",
            label: "Lectura",
            width: "150px",
            render: (m) => {
              const c = readCounts?.get(m.id);
              if (!c) return <span className="text-[11px] text-muted">Sin datos</span>;
              const pct = c.total === 0 ? 0 : Math.round((c.seen / c.total) * 100);
              return (
                <Link
                  href={`/admin/comunicados/${m.id}/lectura`}
                  className="block hover:underline"
                  title="Ver quién lo leyó y a quién falta contactar"
                >
                  <div className="text-[13px] font-semibold text-dark">
                    {c.seen} de {c.total}
                    <span className="ml-1 text-[11px] font-normal text-muted">({pct} %)</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06]">
                    <div
                      className="h-full rounded-full bg-green"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  {m.ask_confirmation && (
                    <div className="mt-0.5 text-[10px] text-muted">
                      {c.confirmed} confirmaron
                    </div>
                  )}
                  {(() => {
                    const p = pollCounts?.get(m.id);
                    if (!p) return null;
                    return (
                      <div className="mt-0.5 text-[10px] font-semibold text-gold-dark">
                        Encuesta{p.open ? "" : " cerrada"}: votaron {p.participants}
                      </div>
                    );
                  })()}
                </Link>
              );
            },
          },
          {
            key: "actions",
            label: "",
            width: "150px",
            render: (m) => (
              <div className="flex items-center justify-end gap-2">
                <Link
                  href={`/admin/comunicados/${m.id}`}
                  className="text-[12px] font-semibold text-terra hover:underline"
                >
                  Editar
                </Link>
                <form action={deleteComunicadoAction}>
                  <input type="hidden" name="id" value={m.id} />
                  <button
                    type="submit"
                    className="text-[12px] font-semibold text-rose-600 hover:underline"
                  >
                    Borrar
                  </button>
                </form>
              </div>
            ),
          },
        ]}
      />
    </>
  );
}
