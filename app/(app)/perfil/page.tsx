import Link from "next/link";
import { BahaiStar } from "@/components/BahaiStar";
import { GoldHeader } from "@/components/GoldHeader";
import { IconChevronRight, IconTesoreria } from "@/components/Icons";
import { requireMember } from "@/lib/auth";
import { isPermission, permissionsSentence, type Permission } from "@/lib/delegations";
import { cancelLocalityChangeAction } from "@/app/seleccionar-localidad/actions";
import { createSupabaseServer } from "@/lib/supabase/server";
import {
  CONDITION_LABELS,
  ROLE_LABELS,
  STRUCTURE_TYPE_LABELS,
  type EventPhoto,
  type LocalityChangeRequest,
} from "@/lib/types";
import { InstallAppButton } from "@/components/InstallAppButton";
import { UiZoomControl } from "@/components/UiZoomControl";
import { UI_ZOOM_COOKIE, parseUiZoom } from "@/lib/ui-zoom";
import { UiThemeControl } from "@/components/UiThemeControl";
import { UI_THEME_COOKIE, parseUiTheme } from "@/lib/ui-theme";
import { cookies } from "next/headers";
import { PushToggle } from "@/components/PushToggle";
import { DevotionalToggle } from "@/components/DevotionalToggle";
import { getMyMemberships } from "@/lib/memberships";
import { getTerritory } from "@/lib/territory";
import { getCashBoxes } from "@/lib/treasury-cash";
import { switchLocalityAction, updateMyAgrupacionAction } from "./actions";
import { AvatarEditor } from "./avatar-editor";
import { MyPhotosSection } from "./my-photos";
import { NameForm } from "./name-form";

export const revalidate = 60;

export default async function ProfilePage() {
  const session = await requireMember("/perfil");
  const supabase = createSupabaseServer();
  // Cajas chicas a cargo de esta persona (074): la RLS devuelve solo las suyas.
  const myCashBoxes = (await getCashBoxes(supabase)).boxes.filter(
    (b) => b.holder_profile_id === session.user.id
  );

  // Comunidades a las que pertenece (055). Con una sola —el caso de
  // todo el mundo hoy— la tarjeta de abajo no cambia en nada.
  const allMemberships = await getMyMemberships(
    session.user.id,
    session.locality.id
  );
  // Las estructuras (082) no son comunidades: no se ofrecen para cambiar
  // la app del creyente, sino como entrada a su panel.
  const memberships = allMemberships.filter((m) => m.kind !== "estructura");
  const structures = allMemberships.filter(
    (m) => m.kind === "estructura" && m.role === "admin" && m.enabled
  );

  // Ayudante de la Asamblea (088): sus secciones del panel en la comunidad
  // puesta. Sin la migración, el tag viejo del Boletín sigue valiendo.
  let helperPerms: Permission[] = [];
  if (session.profile.role !== "admin") {
    const { data, error } = await supabase.rpc("my_delegations");
    helperPerms = error
      ? session.profile.can_manage_bulletin
        ? ["boletin"]
        : []
      : ((data as string[] | null) ?? []).filter(isPermission);
  }

  // La agrupación (086): la de su Asamblea Local si es de una (la más
  // vieja, igual que `person_agrupacion()`), si no la que eligió.
  const territory = await getTerritory(supabase);
  const aelAgrupacion =
    allMemberships.find((m) => m.kind === "ael" && m.agrupacionId)?.agrupacionId ?? null;
  const agrupacionName = (id: string) =>
    territory.agrupaciones.find((a) => a.id === id)?.name ?? "—";

  // Avatar de Google (de la metadata de auth.users), por si el usuario
  // quiere volver a la foto de Google después de subir una manual.
  const { data: userResp } = await supabase.auth.getUser();
  const meta = (userResp.user?.user_metadata ?? {}) as Record<string, unknown>;
  const googleAvatar =
    (typeof meta.avatar_url === "string" && meta.avatar_url) ||
    (typeof meta.picture === "string" && meta.picture) ||
    null;

  // Fotos que subió el usuario, con join al evento para mostrar a qué
  // pertenecen.
  const { data: photoRows } = await supabase
    .from("event_photos")
    .select("*")
    .eq("uploader_user_id", session.user.id)
    .order("created_at", { ascending: false });
  const myPhotos = (photoRows ?? []) as EventPhoto[];

  // Resolver nombres de eventos en una sola query por tipo.
  const calendarIds = Array.from(
    new Set(myPhotos
        .filter((p) => p.event_type === "calendar" && p.event_id)
        .map((p) => p.event_id as string))
  );
  const feastIds = Array.from(
    new Set(myPhotos
        .filter((p) => p.event_type === "feast" && p.event_id)
        .map((p) => p.event_id as string))
  );

  const [calendarRows, feastRows] = await Promise.all([
    calendarIds.length > 0
      ? supabase
          .from("calendar_events")
          .select("id, title")
          .in("id", calendarIds)
      : Promise.resolve({ data: [] as { id: string; title: string }[] }),
    feastIds.length > 0
      ? supabase
          .from("feasts")
          .select("id, bahai_month_name")
          .in("id", feastIds)
      : Promise.resolve({
          data: [] as { id: string; bahai_month_name: string }[],
        }),
  ]);

  const eventTitles = new Map<string, string>();
  for (const r of (calendarRows.data ?? []) as {
    id: string;
    title: string;
  }[]) {
    eventTitles.set(`calendar:${r.id}`, r.title);
  }
  for (const r of (feastRows.data ?? []) as {
    id: string;
    bahai_month_name: string;
  }[]) {
    eventTitles.set(`feast:${r.id}`, `Fiesta de ${r.bahai_month_name}`);
  }

  // Solicitud de cambio de localidad pendiente (si la hay).
  const { data: pendingReq } = await supabase
    .from("locality_change_requests")
    .select("*")
    .eq("user_id", session.user.id)
    .eq("status", "pending")
    .maybeSingle();
  const pendingRequest = (pendingReq as LocalityChangeRequest | null) ?? null;

  let pendingToName: string | null = null;
  if (pendingRequest) {
    const { data: toLoc } = await supabase
      .from("localities")
      .select("name")
      .eq("id", pendingRequest.to_locality_id)
      .maybeSingle();
    pendingToName = (toLoc as { name: string } | null)?.name ?? "otra comunidad";
  }

  const roleChips = buildRoleChips(session.profile);

  return (
    <>
      <GoldHeader title="Mi perfil" subtitle={session.locality.name} backHref="/" />
      <main className="scroll-area flex-1 px-4 pb-6 pt-4">
        {/* Avatar + nombre */}
        <div className="mb-5 rounded-2xl bg-card p-5 shadow-card-elevated">
          <AvatarEditor
            currentUrl={session.profile.avatar_url ?? null}
            name={session.profile.full_name}
            hasGoogleAvatar={!!googleAvatar}
          />
          <div className="mt-5 border-t border-black/[0.06] pt-4">
            <NameForm initialName={session.profile.full_name ?? ""} />
          </div>
        </div>

        {/* Acceso al panel de la Asamblea — solo para admins */}
        {session.profile.role === "admin" && (
          <Link
            href="/admin"
            className="tap mb-5 flex items-center justify-between rounded-2xl bg-terra-grad px-4 py-3.5 shadow-card-elevated"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
                <BahaiStar size={18} color="#fff" />
              </span>
              <div>
                <div className="text-[13.5px] font-semibold text-white">
                  Panel de la Asamblea
                </div>
                <div className="text-[11px] text-white/75">
                  Gestionar {session.locality.name}
                </div>
              </div>
            </div>
            <IconChevronRight size={14} className="text-white/80" />
          </Link>
        )}

        {/* Ayudante de la Asamblea (088): el panel con solo sus secciones. */}
        {helperPerms.length > 0 && (
          <Link
            href="/admin"
            className="tap mb-5 flex items-center justify-between rounded-2xl bg-terra-grad px-4 py-3.5 shadow-card-elevated"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
                <BahaiStar size={18} color="#fff" />
              </span>
              <div>
                <div className="text-[13.5px] font-semibold text-white">
                  Panel de ayudante
                </div>
                <div className="text-[11px] text-white/75">
                  {permissionsSentence(helperPerms)}
                </div>
              </div>
            </div>
            <IconChevronRight size={14} className="text-white/80" />
          </Link>
        )}

        {/* Las estructuras que integra (082): cada una abre su panel. Es la
            única puerta para quien no es de la Asamblea de su comunidad, y
            pone la estructura recién al tocar, para trabajar en ella. */}
        {structures.length > 0 && (
          <div className="mb-5 flex flex-col gap-2">
            {structures.map((m) => (
              <form key={m.localityId} action={switchLocalityAction}>
                <input type="hidden" name="locality_id" value={m.localityId} />
                <input type="hidden" name="redirect_to" value="/admin" />
                <button
                  type="submit"
                  className="tap flex w-full items-center justify-between rounded-2xl bg-terra-grad px-4 py-3.5 text-left shadow-card-elevated"
                >
                  <span className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
                      <BahaiStar size={18} color="#fff" />
                    </span>
                    <span>
                      <span className="block text-[13.5px] font-semibold text-white">
                        {m.name}
                      </span>
                      <span className="block text-[11px] text-white/75">
                        {m.structureType ? STRUCTURE_TYPE_LABELS[m.structureType] : "Estructura"} ·
                        abrir su panel
                      </span>
                    </span>
                  </span>
                  <IconChevronRight size={14} className="text-white/80" />
                </button>
              </form>
            ))}
          </div>
        )}

        {/* Datos de cuenta */}
        <div className="mb-5 rounded-2xl bg-card p-4 shadow-card-soft">
          <h3 className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-muted">
            Cuenta
          </h3>
          <div className="space-y-3">
            <Field label="Correo electrónico" value={session.user.email} />
            {roleChips.length > 0 && (
              <div>
                <div className="text-[10.5px] uppercase tracking-wide text-muted">
                  Roles
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {roleChips.map((c) => (
                    <span
                      key={c.label}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${c.className}`}
                    >
                      {c.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <Field
              label={session.profile.is_bahai ? "Creyente desde" : "En la comunidad desde"}
              value={new Date(session.profile.created_at).toLocaleDateString(
                "es-MX",
                { year: "numeric", month: "long" }
              )}
            />
          </div>
        </div>

        {/* Instalar app (se oculta si ya está instalada) */}
        <InstallAppButton />

        {/* Mis aportes: las contribuciones registradas a nombre de la
            persona, con su recibo. La lista sale de una función acotada
            (046); el libro sigue siendo del tesorero.
            Va ARRIBA de los ajustes (pantalla, avisos, devocional) porque
            es lo único de esta pantalla que se viene a CONSULTAR; el resto
            se toca una vez y no se vuelve. El fondo dorado suave es lo que
            lo separa de la fila de ajustes que sigue —es la única tarjeta
            teñida de /perfil— y el ícono se invierte a blanco para no
            perderse contra él. */}
        {session.profile.is_bahai && (
          <Link
            href="/perfil/aportes"
            className="tap mb-5 flex items-center justify-between rounded-2xl bg-gold/10 px-4 py-3.5 ring-1 ring-gold/25"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-card text-gold-dark shadow-card-soft">
                <IconTesoreria size={18} />
              </span>
              <div>
                <div className="text-[13.5px] font-semibold text-dark">Mis aportes</div>
                <div className="mt-0.5 font-body text-[11px] text-muted">
                  Tus contribuciones al Fondo y sus recibos
                </div>
              </div>
            </div>
            <IconChevronRight size={14} className="text-gold-dark" />
          </Link>
        )}

        {/* Mi caja chica (074): solo para quien es responsable de una. */}
        {myCashBoxes.length > 0 && (
          <Link
            href="/caja"
            className="tap mb-5 flex items-center justify-between rounded-2xl bg-card px-4 py-3.5 shadow-card"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gold/15 text-gold-dark">
                <IconTesoreria size={18} />
              </span>
              <div>
                <div className="text-[13.5px] font-semibold text-dark">Mi caja chica</div>
                <div className="mt-0.5 font-body text-[11px] text-muted">
                  Cargar gastos con su comprobante y rendir
                </div>
              </div>
            </div>
            <IconChevronRight size={14} className="text-gold-dark" />
          </Link>
        )}

        {/* Tamaño de letra global: por dispositivo, en cookie (lib/ui-zoom.ts) */}
        <div className="mb-5">
          <h3 className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
            Pantalla
          </h3>
          <UiZoomControl
            initial={parseUiZoom(cookies().get(UI_ZOOM_COOKIE)?.value)}
          />
          {/* Tema de color: también por dispositivo (lib/ui-theme.ts) */}
          <div className="mt-2.5">
            <UiThemeControl
              initial={parseUiTheme(cookies().get(UI_THEME_COOKIE)?.value)}
            />
          </div>
        </div>

        {/* Notificaciones push: el camino manual; la hoja de avisos
            (NotificationsSheet) es la que insiste con la app instalada. */}
        <div className="mb-5">
          <h3 className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
            Avisos
          </h3>
          <PushToggle
            title="Avisos de la comunidad"
            description="Comunicados, eventos, Lectura de hoy y respuestas del chat, aunque la app esté cerrada."
          />
        </div>

        {/* Vida devocional — recordatorios personales */}
        <div className="mb-5">
          <h3 className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
            Vida devocional
          </h3>
          <div className="space-y-2">
            <DevotionalToggle
              pref="prayer_reminder_enabled"
              initialEnabled={session.profile.prayer_reminder_enabled ?? false}
              title="Oración Obligatoria"
              description="Un aviso todos los días a las 13:00 para rezar la oración obligatoria corta."
            />
            <DevotionalToggle
              pref="daily_quote_push_enabled"
              initialEnabled={session.profile.daily_quote_push_enabled ?? true}
              title="Lectura de hoy"
              description="La cita de los Escritos Sagrados del día, cada mañana a las 8:00."
            />
          </div>
        </div>

        {/* Mis fotos */}
        <MyPhotosSection
          photos={myPhotos}
          eventTitles={eventTitles}
          currentUserId={session.user.id}
          isAdmin={session.profile.role === "admin"}
          adminLocalityId={session.locality.id}
        />

        {/* Localidad actual */}
        <div className="mt-6 rounded-2xl bg-card p-4 shadow-card-soft">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">
            Localidad actual
          </div>
          <div className="mt-0.5 font-display text-[17px] font-semibold text-dark">
            {session.locality.name}
          </div>
          {session.locality.city && (
            <div className="mt-0.5 font-body text-[11px] text-muted">
              {session.locality.city} · {session.locality.country}
            </div>
          )}

          {/* La agrupación (086). Quien es de una Asamblea Local la tiene
              por su Asamblea; quien no, la elige o la deja vacía. */}
          {territory.agrupaciones.length > 0 && (
            <div className="mt-3 border-t border-black/[0.06] pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                Agrupación
              </div>
              {aelAgrupacion ? (
                <p className="mt-0.5 font-body text-[13px] text-dark">
                  {agrupacionName(aelAgrupacion)}
                  <span className="ml-1 text-[11.5px] text-muted">(la de tu Asamblea Local)</span>
                </p>
              ) : (
                <form action={updateMyAgrupacionAction} className="mt-1.5 flex gap-2">
                  <select
                    name="agrupacion_id"
                    defaultValue={session.profile.agrupacion_id ?? ""}
                    aria-label="Tu agrupación"
                    className="min-w-0 flex-1 rounded-xl border border-black/10 bg-bg px-3 py-2 text-[13px] text-dark"
                  >
                    <option value="">Prefiero no decirlo</option>
                    {territory.agrupaciones.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="tap shrink-0 rounded-xl bg-terra px-3.5 py-2 text-[12.5px] font-semibold text-white"
                  >
                    Guardar
                  </button>
                </form>
              )}
            </div>
          )}

          {memberships.length > 1 && (
            <div className="mt-3 border-t border-black/[0.06] pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                Cambiar de comunidad
              </div>
              <p className="mt-1 font-body text-[11.5px] leading-[1.5] text-muted">
                Pertenecés a más de una. Lo que ves en la app —comunicados,
                calendario, Tesorería— es el de la comunidad que tengas puesta.
              </p>
              <div className="mt-2 flex flex-col gap-2">
                {memberships
                  .filter((m) => !m.isActive)
                  .map((m) => (
                    <form key={m.localityId} action={switchLocalityAction}>
                      <input
                        type="hidden"
                        name="locality_id"
                        value={m.localityId}
                      />
                      <button
                        type="submit"
                        className="tap flex w-full items-center justify-between rounded-xl border border-terra/20 bg-terra/[0.05] px-3.5 py-2.5 text-left"
                      >
                        <span>
                          <span className="block text-[12.5px] font-semibold text-terra">
                            {m.name}
                          </span>
                          {m.role === "admin" && (
                            <span className="mt-0.5 block font-body text-[11px] text-muted">
                              {ROLE_LABELS.admin}
                            </span>
                          )}
                        </span>
                        <IconChevronRight size={14} className="text-terra/60" />
                      </button>
                    </form>
                  ))}
              </div>
            </div>
          )}

          {pendingRequest ? (
            <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3">
              <div className="text-[12px] font-semibold text-amber-800">
                Solicitud pendiente
              </div>
              <p className="mt-0.5 text-[11.5px] text-amber-800/90">
                Pediste unirte a <strong>{pendingToName}</strong>. La Asamblea de
                esa comunidad debe aprobarla. Mientras tanto seguís en{" "}
                {session.locality.name}.
              </p>
              <form action={cancelLocalityChangeAction} className="mt-2">
                <input type="hidden" name="request_id" value={pendingRequest.id} />
                <button
                  type="submit"
                  className="text-[11.5px] font-semibold text-rose-600 hover:underline"
                >
                  Cancelar solicitud
                </button>
              </form>
            </div>
          ) : (
            <Link
              href="/seleccionar-localidad?change=1"
              className="mt-3 inline-block text-[12px] font-semibold text-terra hover:underline"
            >
              Cambiar de localidad →
            </Link>
          )}
        </div>

        {/* Cerrar sesión */}
        <form
          action="/auth/signout"
          method="post"
          className="tap mt-3 flex items-center rounded-2xl bg-card px-4 py-3.5 shadow-card-soft"
        >
          <button
            type="submit"
            className="flex w-full items-center justify-between text-left"
          >
            <div>
              <div className="text-[13.5px] font-semibold text-dark">
                Cerrar sesión
              </div>
              <div className="mt-0.5 font-body text-[11px] text-muted">
                {session.user.email}
              </div>
            </div>
            <IconChevronRight size={14} className="text-muted" />
          </button>
        </form>
      </main>
    </>
  );
}

function Field({
  label,
  value,
  extra,
  action,
}: {
  label: string;
  value: string | null | undefined;
  extra?: string | null;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="text-[10.5px] uppercase tracking-wide text-muted">
          {label}
        </div>
        <div className="truncate text-[13.5px] text-dark">
          {value || "—"}
        </div>
        {extra && (
          <div className="text-[10.5px] text-muted">{extra}</div>
        )}
      </div>
      {action}
    </div>
  );
}

function buildRoleChips(
  profile: Awaited<ReturnType<typeof requireMember>>["profile"]
) {
  const chips: { label: string; className: string }[] = [];
  if (!profile.is_bahai) {
    chips.push({
      label: CONDITION_LABELS.amigo,
      className: "bg-green/15 text-green",
    });
  }
  if (profile.is_national_admin) {
    chips.push({
      label: "Nacional",
      className: "bg-gold/15 text-gold-dark",
    });
  }
  if (profile.role === "admin") {
    chips.push({
      label: ROLE_LABELS.admin,
      className: "bg-terra/15 text-terra",
    });
  }
  if (profile.can_respond_chat) {
    chips.push({
      label: "Chat",
      className: "bg-amber/15 text-amber",
    });
  }
  if (profile.can_manage_treasury) {
    chips.push({
      label: "Tesorería",
      className: "bg-[#C4A235]/15 text-gold-dark",
    });
  }
  return chips;
}
