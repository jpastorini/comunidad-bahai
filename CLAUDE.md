# CLAUDE.md — Guía para sesiones de Claude Code

Este archivo lo lee Claude Code automáticamente al inicio de cada sesión.
Mantenerlo actualizado: es la memoria compartida entre todas las sesiones
(viaja con el repo, a diferencia de la memory local de `~/.claude`).

---

## Qué es este proyecto

PWA móvil para una Comunidad Bahá'í (multi-localidad). Centro de
comunicados, calendario, Fiestas de 19 Días, Días Sagrados, actividades,
materiales, tesorería, servicio, chat con Secretaría, y galería de fotos.

**Stack:** Next.js 14 (App Router) · React 18 · TypeScript · Tailwind ·
Supabase (Auth + Postgres + RLS + Realtime + Storage) · PWA con
`@ducanh2912/next-pwa` · deploy en Vercel.

Ver `README.md` para arranque local, estructura de carpetas y detalle del stack.

---

## ⚠️ Reglas de flujo CRÍTICAS (leer antes de tocar código)

Hubo trabajo en paralelo de varias sesiones y eso causó divergencias.
Para evitarlo:

1. **Sincronizar SIEMPRE al arrancar la sesión.** Antes de editar nada:
   ```
   git fetch origin && git rebase origin/main   # o git pull --rebase
   ```
   El branch puede haber quedado atrás de `main` desde la última sesión.

2. **No correr dos sesiones editando el mismo código en simultáneo.**
   Secuencial está bien si cada una sincroniza al empezar.

3. **Migraciones: numeración secuencial sin colisiones.**
   Antes de crear una migración nueva, mirá el número más alto en
   `supabase/migrations/` y usá el siguiente. Ya hubo una colisión de dos
   `019_*`. Si encontrás colisiones, renombrá al siguiente número libre.

4. **Type-check antes de cada commit:** `npm run type-check` (debe pasar
   limpio). En esta máquina Windows, si `npm` no está en PATH, usar
   `./node_modules/.bin/tsc --noEmit` con node en
   `/c/Program Files/nodejs`.
   ⚠️ El type-check NO detecta todo lo que rompe el build de Vercel. En
   particular, un archivo `"use server"` que exporte algo que no sea una
   función async (una constante, un tipo con valor) compila en tsc y
   falla en `next build`; pasó dos veces (Encuestas y Buscador). Si
   tocás un `actions.ts`, corré `npx next build` antes de pushear.
   Lo mismo si un componente `"use client"` importa de un módulo de
   `lib/`: si ese módulo (o algo que importa) lleva `import "server-only"`,
   tsc pasa y el build cae. Lo puro que comparten cliente y servidor va
   en un módulo aparte sin `server-only` (ej. `treasury-contributors-shared.ts`).

5. **Pushear a `main` dispara el deploy en Vercel** automáticamente.
   El usuario trabaja solo, así que se pushea directo a `main`
   (`git push origin HEAD:main`). No hay PRs por ahora.

6. **Las migraciones NO se aplican solas.** El usuario las corre
   manualmente en el SQL Editor de Supabase. Al terminar una migración,
   recordale aplicarla y pasale el link de GitHub al archivo.

7. **"Application error… Digest: NNN" en producción se reproduce en
   local sin login.** Las pantallas del panel exigen la sesión de Google,
   pero la capa `lib/*` corre sola contra la base real con service-role
   (salta la RLS, alcanza para encontrar la excepción). Molde en
   `scripts/repro-server-lib.ts`; se corre así, con `tsx` instalado sin
   guardar (`npm i --no-save tsx`), un stub de `server-only` y
   `React.cache` parcheado (el `react` de node_modules es el estable y
   no lo trae; Next usa su propia copia):
   ```
   mkdir -p node_modules/server-only && echo 'module.exports={}' > node_modules/server-only/index.js
   echo 'const R=require("react"); if(!R.cache) R.cache=(fn)=>fn;' > _patch.cjs
   node --import tsx -r ./_patch.cjs --env-file=.env.local scripts/repro-server-lib.ts
   ```
   Así se encontró el RangeError de la Guía del mes (2026-09-30): un
   `formatDate()` sobre un texto libre. Regla derivada: **`formatDate`
   solo recibe ISO**; lo que tipeó una persona (la fecha de la reunión del
   acta, por ejemplo) se muestra tal cual o se valida antes.

---

## Arquitectura esencial

- **Multi-tenancy por localidad.** Cada Asamblea Espiritual Local es un
  tenant. Las tablas de contenido tienen `locality_id` y la RLS filtra por
  `current_locality_id()`. Trigger `set_locality_from_auth()` lo auto-llena.
  Admin nacional (`is_national_admin`) ve/gestiona todas las localidades.
- **Auth:** Google OAuth (primario) + magic link (fallback), vía Supabase.
  Callback en `app/auth/callback/route.ts` (sirve para ambos). El trigger
  `handle_new_user` crea el perfil y copia nombre/avatar de Google.
- **Roles:** `profiles.role` = `member` | `admin`. Tags extra:
  `can_respond_chat`, `can_manage_treasury`, `is_national_admin`.
  Helpers de auth en `lib/auth.ts` (`requireMember`, `requireAdmin`, etc.).
- **Dos apps:** `/` (miembros, PWA) y `/admin/*` (Asamblea, panel).
  Protección en `middleware.ts` + server components.
- **Datos:** capa en `lib/data.ts`. Cae a `lib/seed-data.ts` si no hay
  Supabase configurado (modo demo).
- **Calendario unificado:** `getUnifiedCalendarItems()` fusiona
  `calendar_events` + Fiestas (+ Días Sagrados, que viven en
  `calendar_events` con `is_system_seeded=true`). Categorías visuales en
  `lib/calendar-kinds.ts`.
- **Calendario Badí':** fechas oficiales en `lib/bahai-calendar.ts`
  (Fiestas y Días Sagrados por año BE). Auto-siembra en `lib/year-seed.ts`,
  corre al abrir `/admin/calendario` y `/admin/fiestas`.
- **Dominio: `mvd.bahai.uy`** (2026-10-25; antes `mvdbahai.vercel.app`,
  que redirige con 308 desde `middleware.ts` —salvo `/api/*`: webhooks de
  Mercado Pago ya creados, el SW de la PWA vieja y los crons—; Vercel NO
  lo redirigía solo, se descubrió el 2026-11-02). La app arma sus links con
  `window.location.origin` o el host del request; los que se COMPARTEN
  (invitación, QR, boletín, informes) van por `shareOrigin()`
  (`lib/share-origin.ts`), que desde un dominio viejo usa `LEGAL.appUrl`,
  lo único escrito a mano (`lib/legal.ts`). Un dominio viejo más va a
  `OLD_HOSTS`. Cambiar de dominio NO es solo DNS:
  hay que actualizar Supabase (Auth → URL Configuration: Site URL y
  Redirect URLs, o el link mágico manda al dominio viejo) y Google Cloud
  (JavaScript origins del cliente OAuth y Authorized domains del consent
  screen). ⚠️ Para el navegador cada dominio es otro sitio: sesión,
  PWA instalada, suscripción push y `localStorage` no viajan. Todos
  vuelven a entrar, reinstalan y reactivan los avisos (las hojas de
  instalación y de avisos lo piden solas); quien deja el ícono viejo
  recibe los avisos repetidos.

---

## Rendimiento (leer antes de tocar auth o caché)

**Todas las rutas son dinámicas** (`ƒ` en el build): autentican con
cookies, así que Next no puede pre-renderizar ninguna y los
`export const revalidate = 60` que quedan en los layouts **no hacen
nada**. Lo que se paga en cada navegación no es descarga de JS (~90 kB
compartidos, que el service worker cachea con CacheFirst) sino idas y
vueltas a Supabase **en serie**. Eran cuatro; hoy es una. Tres cosas lo
sostienen:

- **El middleware no sale a la red para autenticar.** `getClaims()` lee
  el token de la cookie, lo refresca solo si está por vencer y verifica
  la **firma localmente** con WebCrypto contra el JWKS del proyecto, que
  la librería cachea 10 min en un global del isolate.
  ⚠️ Depende de que el proyecto firme con **clave asimétrica**
  (ES256/RS256, Settings → JWT Keys). Si volviera al secreto HS256
  legacy, `getClaims()` cae sola a `getUser()` —una llamada HTTP por
  request, prefetch incluidos— y se pierde el ahorro **sin que nada
  falle ni se vuelva inseguro**, que es justamente lo que lo hace difícil
  de notar. Medido: token con firma inválida rechazado en ~15 ms, contra
  ~150 ms del camino de red.
- **Lo que no cambia por request sale del caché.** `getLocality()`
  (`lib/auth.ts`) va por `unstable_cache` (entre requests, con tag
  `locality-<id>`) + `cache()` de React (dentro del render). El segundo
  no es de más: el layout y la página llaman al MISMO guard en el mismo
  render, así que la localidad se pedía dos veces por navegación.
  `getBadges()` estaba igual —el layout de `(app)` y la home, 3
  consultas cada uno— y también quedó envuelta en `cache()`.
  ⚠️ Adentro de `unstable_cache` no se puede leer `cookies()`; de ahí
  `createSupabaseAnonNoCookies()`. Vale **solo** para `localities`, cuya
  policy de lectura es `using (true)` (012). Y si se edita una
  localidad hay que llamar a `revalidateTag(localityTag(id))`, o el
  cambio tarda hasta una hora en verse.
- **Las pantallas ya visitadas viven en memoria del navegador.**
  `experimental.staleTimes` (`next.config.mjs`) más `prefetch` en los
  `<Link>` de la TabBar. El detalle que importa: en una ruta dinámica el
  prefetch por defecto trae **solo el esqueleto de `loading.tsx`** y los
  datos se piden igual al tocar; con `prefetch` completo quedan los
  datos. Lo urgente no se atrasa: `router.refresh()` (ChatNotifier) y el
  `revalidatePath` de los server actions tiran ese caché abajo al
  instante.

⚠️ **La región manda por encima de todo esto.** Las funciones de Vercel
corren en `iad1` (Washington) y Supabase está en `sa-east-1` (São
Paulo): cada consulta cruza el continente. Mientras siga así, sacar una
consulta vale ~120 ms; con las dos puntas en São Paulo (`gru1`) valdría
~5 ms, y de paso el servidor quedaría más cerca de la gente en Uruguay.

---

## Convenciones

- **UI en español** (es-UY/es-MX). Voseo aceptable en copy informal.
- **Terminología de la comunidad:** a la gente de la comunidad se le dice
  **"creyente(s)"** en todo texto visible; **"miembro(s)"** se reserva para
  los miembros de la Asamblea (AEL). Los valores internos no cambian
  (`role='member'`, rutas `/admin/miembros`, nombres de funciones). Las
  citas de Escritos no se tocan. Etiquetas centrales en `ROLE_LABELS`
  (`lib/types.ts`).
- **Charlar el diseño antes de codear** cuando hay decisiones de producto;
  el usuario prefiere alinear conceptualmente primero.
- **Pre-cargar datos conocidos** en vez de pedir que el usuario los cree
  (ej. las 19 Fiestas y los 11 Días Sagrados se auto-siembran).
- **Pre-producción:** borrar y recargar datos es aceptable cuando un
  rediseño lo justifica (confirmar con el usuario).
- **Columnas nuevas en `profiles`:** la política `profiles_update_self`
  (migración 039) congela por nombre las columnas privilegiadas y deja
  editable todo lo demás de la propia fila. Si agregás una columna
  **privilegiada** (un permiso, un estado que asigna la Asamblea), hay que
  sumarla a esa lista o queda escribible por el propio usuario vía
  PostgREST. Las preferencias personales no necesitan nada.
- **Un control `disabled` NO se envía con el formulario.** Los server
  actions no pueden derivar el valor de un campo ausente: `formData.get()`
  devuelve null y el ternario de turno lo colapsa al default. Fue
  exactamente el bug de auto-degradación en `/admin/miembros` (el
  `<Select>` de Rol viene disabled para tu propia ficha, así que guardar
  tus tags te ponía `role='member'`). Si un campo está bloqueado para
  alguien, la regla va en el action —omitir la columna del payload—, no
  solo en el markup.
- **Fechas: dd/mm/aaaa, también en los formularios.** Un `<input
  type="date">` lo dibuja el navegador con el idioma de SU interfaz (en
  un Chrome en inglés sale mm/dd/aaaa) y la página no puede cambiarlo.
  Todo campo de fecha va con `DateInput` (`components/DateInput.tsx`; en
  el panel, el de `components/admin/ui.tsx` con el estilo de
  `TextInput`): se escribe dd/mm/aaaa, trae el calendario del sistema
  en el ícono y envía "yyyy-mm-dd" en un hidden con el mismo `name`, así
  que los actions no cambian. Controlado: `value` + `onValueChange(iso)`,
  que recibe "" mientras la fecha está a medio escribir.
- **Horas: 24 horas, siempre.** Mismo problema con `<input type="time">`
  (pide AM/PM en un navegador en inglés): va `TimeInput`
  (`components/TimeInput.tsx`, o el de `ui.tsx`), sin selector del
  sistema, que envía "HH:MM". Al mostrar una hora con `Intl` o
  `toLocale*String` en "es-MX", poner `hour12: false`: es-MX sale en
  12 horas por defecto. `calendar_events.time` es texto libre con filas
  viejas en "7:00 PM": se leen por `to24h()` (`lib/format.ts`) y la 069
  las corrige en la base.
- Commits descriptivos enfocados en el "por qué". El `git log` es parte
  de la memoria compartida.

---

## Estado actual (features en producción)

Calendario con 4 categorías · Fiestas auto-sembradas (ciclo
draft→published→in_progress) · Días Sagrados auto-sembrados con horarios
especiales · Galería de fotos (con lightbox y vista full-screen) ·
Google OAuth + magic link · Perfil de usuario (avatar, nombre, mis fotos) ·
Aprobación de cambio de localidad por Asamblea destino · Notificaciones de
chat (in-app + Web Push) · Botón "Instalar App" (PWA) · Presupuesto anual
de Tesorería · Contenido nacional · Disponibilidad para reuniones (grilla
semanal por miembro AEL + consolidado/heatmap en `/admin/disponibilidad`;
además, al crear/editar un evento "Reunión AEL" se despliega el consolidado
compacto al costado del formulario, solo en PC) · Boletín local (ediciones
draft→published que compilan eventos/comunicados/fotos + editorial;
editan admins locales o designados con tag `can_manage_bulletin` — pueden
ser `role='member'`, con excepción en middleware/layout acotada a
`/admin/boletin`; push al publicar; link público compartible `/b/<token>`
resuelto con service-role, ver `lib/bulletins.ts` y migración 036) ·
Onboarding amigable (link/QR de invitación reusable por localidad en
`/admin/miembros` — quien lo abre queda incorporado automáticamente en su
primer ingreso, cookie `cb_invite` + `/auth/callback`; asistente de
bienvenida `/bienvenida` con pasos guiados: avisos push, instalar PWA y
mini-tour; ver `lib/invites.ts` y migración 037. El cambio ENTRE
localidades sigue requiriendo aprobación manual) ·
**Hoja de instalación de la PWA** (`components/InstallSheet.tsx`, montada
en el layout de `(app)`): en celular y sin la app instalada, sube una hoja
que tapa la pantalla y pide instalar. Android: solo si disparó
`beforeinstallprompt`, y con `appinstalled` pasa a la confirmación "ya
podés cerrar el navegador". iOS: pasos de Safari + botón "Ya la instalé"
(no hay evento); se saltea a los webviews sin menú Compartir. "Ahora no"
la esconde 3 días en `localStorage` (`cb-install-snooze-until`), sin
límite de veces: la tarjeta `InstallAppButton` queda en `/perfil` como
camino manual (se sacó del Inicio por redundante) ·
**Hoja de avisos** (`components/NotificationsSheet.tsx`, mismo layout): la
gemela de la anterior para el push. Sube sola cuando la app corre
**instalada** (standalone) y el permiso de notificaciones está en
"default"; con un botón grande "Activar avisos" que llama a
`subscribeToPush()`. Existe porque el paso de avisos del asistente de
bienvenida corre en el navegador, antes de instalar, y en iPhone el push
solo funciona desde la app instalada: la primera apertura desde el ícono
era justo el momento en que se podía pedir y no se pedía. Las dos hojas no
se pisan (una actúa sin instalar, la otra instalada). Permiso "denied" →
muestra cómo desbloquearlo en los ajustes del teléfono, por plataforma
(el navegador no deja volver a preguntar). Permiso concedido → no se
muestra y **repara en silencio**: `ensurePushSubscription()`
(`lib/push-client.ts`) recrea la suscripción si el navegador la perdió y
la vuelve a registrar en el servidor una vez por día
(`cb-push-synced-day`); el SW además maneja `pushsubscriptionchange`
(`worker/index.js`). "Ahora no" esconde 3 días (`cb-push-snooze-until`),
sin límite. ⚠️ **No se puede activar por defecto**: el diálogo del sistema
solo se abre desde un toque de la persona; lo único en nuestras manos es
que el pedido sea inevitable y llegue en el momento correcto. Estado de
push sin pedir nada: `getPushStatus()`. `isStandalone()` en
`lib/standalone.ts` ·
**Pinch-zoom en las fotos** (`components/gallery/ZoomableImage.tsx`,
dentro del `Lightbox` de `PhotoGrid.tsx`): el zoom del navegador sigue
bloqueado en toda la app (`userScalable: false`, rompe el layout de la
PWA), así que el gesto es propio, con Pointer Events y `touch-action:
none`. Pinch o doble toque llevan la foto a pantalla completa (modo
inmersivo, `z-[60]` sobre el lightbox) y escalan hasta 4x desde el punto
tocado; volver a 1 (doble toque, achicar, ✕, Escape) la devuelve a su
lugar con comentarios. El swipe entre fotos solo actúa a escala 1; en PC,
doble clic y rueda. ⚠️ El transform se aplica al `<img>` por ref, sin
pasar por React en cada movimiento: re-renderizar el lightbox 60 veces
por segundo se siente pegajoso en celulares viejos ·
**Tamaño de letra global** (`lib/ui-zoom.ts`, selector `UiZoomControl`
en `/perfil`, sección "Pantalla"): tres pasos (100/115/130 %) con `zoom`
en `<html>`, no font-size, porque hay ~870 clases con px fijos y porque
agrandar solo el texto dentro de botones que no crecen rompe más de lo
que arregla. Preferencia POR DISPOSITIVO en la cookie `cb_ui_zoom` (un
año), que el layout raíz lee en el servidor para renderizar ya escalado.
El control de lecturas (`ReadingSize`) se suma al global.
⚠️ **`zoom` también escala las unidades de viewport y `env()`**: `100dvh`
a zoom 1.3 mide 130 % de la pantalla. Todo vh/dvh de la app va dividido
por `var(--ui-zoom, 1)` (`calc(100dvh/var(--ui-zoom,1))`), igual que
`--safe-top/--safe-bottom`. Si agregás una altura en vh, dividila o el
shell desborda en "Grande". La barra de pestañas es la excepción que
NO escala del todo: el relleno de las píldoras va dividido por el zoom y
las etiquetas se ajustan al ancho de la barra (`cqw`), porque con "Muy
grande" en un celular de 375 px no entraban ·
**Temas de color, etapa 1** (`lib/ui-theme.ts`, selector `UiThemeControl`
en `/perfil`, sección "Pantalla"; sin migración, 2026-11-12): Clásico,
Sepia (papel cálido y tinta marrón) y Terracota (el acento azul pasa a
tierra cocida). La paleta de `tailwind.config.ts` dejó de ser hex: cada
color es una variable CSS de `globals.css` (`--c-terra`, tres canales RGB
para que `bg-terra/10` siga andando) y un tema es un bloque
`[data-theme="…"]` que redefine algunas. Preferencia POR DISPOSITIVO en la
cookie `cb_theme`, que el layout raíz lee para pintar sin parpadeo, igual
que el zoom. Reglas: el **dorado no cambia** (identidad, barra del
sistema, ícono); el acento **no puede ser verde pino** (es la Asamblea
Nacional, 057); `card` queda blanco en todos, porque hay ~360 `bg-white`
a mano. ⚠️ **Los documentos no siguen el tema**: `/i`, `/b`, `/la-fe`,
`/informe`, `/programa`, `/admin/informe` y `/admin/libro-caja` tienen un
`layout.tsx` con `data-theme="clasico"`, que repone la paleta; un documento
nuevo fuera de `(app)` y `(panel)` necesita el suyo. ⚠️ Un color de acento
escrito como hex (`#2A3F8F`, `style={{…}}`) NO cambia con el tema: usar la
clase (`text-terra`) o `rgb(var(--c-terra))`. Los colores de CATEGORÍA
(tipos de evento, íconos de Accesos rápidos, `lib/tokens.ts`) son hex a
propósito y no cambian.
**Etapa 2, el tema Oscuro** (mismo día, sin migración): vale **solo en la
app del creyente**. Su paleta se define bajo
`html[data-theme="oscuro"]:has(#app-shell)`, así que el panel, el login,
la bienvenida y los documentos siguen en clásico sin envolverlos, y un
navegador sin `:has()` muestra el clásico. Fondo noche cálida (no negro
puro) y el dorado de los encabezados apenas apagado, por sobriedad junto
a los Escritos. Reglas para no romperlo: `dark` es el TEXTO y en oscuro
se aclara —un relleno oscuro fijo es `night`, y un negro de verdad (velo
de una hoja, visor de fotos, degradé sobre una foto) es `scrim`—;
`black` de Tailwind también es variable, para que `border-black/10` y
`bg-black/[0.04]` pasen a blanco translúcido (por eso un velo NO se
escribe `bg-black/50`); una superficie es `bg-card`, nunca `bg-white`
(que sigue blanco: QR, perilla de un interruptor); los degradés
`gold-grad` y `terra-grad` tienen variables propias porque llevan texto
blanco encima; los avisos rosa/ámbar/esmeralda de Tailwind se dan vuelta
en un bloque de `globals.css`; un color de categoría en hex lleva
`data-cat` (se aclara con un filtro) y un caso suelto usa la variante
`dark:`; las tarjetas destacadas crema usan `.cb-highlight`; las siluetas
de las posturas pasan a marfil. ⚠️ Un cambio en `tailwind.config.ts` no
lo toma el dev server en caliente: reiniciarlo. Revisado en el navegador
con datos de ejemplo: Inicio, Biblioteca, Lectura de hoy, una oración
obligatoria, Calendario, Comunicados (lista y detalle), Tesorería, Chat,
Compartir (QR) y Perfil. El resto (Fiestas, Libros, Mensajes y un
mensaje, Actividades, Servicio, Buscar, Boletín, Días Sagrados,
Notificaciones, Enseñanza, Contacto, subir fotos, Mis aportes, Mi caja
chica) se pasó por una **auditoría de contraste por código** —un script
que recorre `#app-shell` y lista texto con contraste menor a 3,2 y fondos
claros—, porque con la ventana minimizada no hay capturas: lo único que
encontró fueron insignias de fecha con color de categoría sin `data-cat`
(Actividades, Calendario, Días Sagrados, Próximamente), ya marcadas.
⚠️ Esa auditoría no ve los filtros (`data-cat`) ni lo que no se
renderiza: con datos de ejemplo, Fiestas, Boletín, Mis aportes y Mi caja
salieron VACÍAS, y el visor de fotos y las hojas de instalación y de
avisos no se pudieron abrir (se miró su código: no usan colores del
tema, o los usan sobre `bg-card`). Falta verlos con datos reales en un
teléfono. Pendiente posible: opción "Automático" (seguir al teléfono) ·
**Oraciones obligatorias con guía de posturas y ornamentos persas** (sin
migración, 2026-11-11): en las tres obligatorias, `parseObligatoryPrayer()`
(`lib/obligatory-prayers.ts`, puro) CLASIFICA los párrafos de
`oraciones.json` en nota / guía / texto sin tocar una palabra; la guía va
en recuadro azul con el dibujo de la postura (`components/prayers/PostureFigure.tsx`:
siluetas de perfil generadas con Magnific —una sola lámina con las cinco
posturas, recortada a PNG transparentes de 300 px de alto en
`public/oraciones/posturas/`, todas a la misma escala— y un aguamanil SVG
para las abluciones; cuatro versiones dibujadas a mano en SVG no gustaron:
los palotes por irreverentes y las demás por falta de detalle) y las palabras de la oración con barra dorada. La
nota "* El Más Grande Nombre: «Alláh-u-Abhá»" la agrega la pantalla (el
asterisco del libro venía sin su pie). Toda oración abre con una
línea fina con una estrella de nueve puntas y cierra con una roseta de
NUEVE pétalos (`PersianOrnaments.tsx`, oro y lapislázuli); un solo
motivo, porque la versión con enredaderas y flores pareció recargada. Si cambia el texto de una indicación en el JSON, revisar
`GUIDE_START` y `posturesOf()` ·
**Vida devocional**: "Lectura de hoy" (cita de los Escritos Sagrados, la
misma para toda la comunidad cada día, determinística por fecha — sin tabla
ni estado, ver `lib/citas.ts`; corpus de 991 citas en `public/citas.json`
generado por `scripts/build-citas.mjs` desde la compilación "La Fuente de
Todo Bien") con tarjeta en Inicio, pantalla `/citas` navegable por tema y
push a las 8:00. **La de mañana se puede reemplazar a mano** (migración
081, 2026-10-23): Admin Nacional → Lectura de mañana
(`/admin/nacional/lectura`) guarda texto, referencia y título opcional en
`daily_reading_overrides`, una fila por fecha civil, que ve todo el país
en la app y en el aviso. Todo lo que muestra o avisa la Lectura de hoy pasa
por `getLecturaDelDia()` (`lib/daily-reading.ts`, caché anónimo con tag
`daily-reading`); `getCitaDelDia()` queda como la cita del corpus. La
tabla ya admite cualquier fecha: agendar fechas especiales es abrir el
formulario, que hoy fija mañana en el action. Sin la 081 todo sigue con la
cita automática · recordatorio opt-in de la **Oración Obligatoria corta** a
las 13:00, que se prende desde el perfil, el asistente de bienvenida o la
propia pantalla de la oración (migración 038) ·
**Tesorería como libro contable** (migración 040, reemplaza al Google
Sheet del tesorero): los MOVIMIENTOS son la fuente de verdad y el saldo se
calcula · **Informes de Tesorería** (migración 041): el deck que se
presenta en la Fiesta, armado desde el libro por rango de fechas, con
link público compartible · **Comprobantes de gastos** (migración 043):
las facturas adjuntas al movimiento, en bucket privado. Ver la sección
"Tesorería" más abajo. ·
**Chat con dos canales** (migración 045): Secretaría y Tesorería, con el
nombre de quien responde a la vista. Ver la sección "Chat" más abajo. ·
**Mensajes de la Casa Universal con texto completo**: 51 mensajes de
Riḍván (1967–2026) sembrados desde los txt del usuario con
`scripts/import-ridvan.mjs` → `supabase/seed_mensajes_ridvan.sql`
(idempotente: UPDATE por título + INSERT si falta; no toca `pdf_url`).
Lectura en `/mensajes/[id]` (`reader.tsx`); el admin nacional puede
cargar texto completo y/o PDF en `/admin/mensajes`. ·
**Mis aportes** (migración 046): el creyente ve sus contribuciones en
`/perfil/aportes` y baja el recibo. Ver la sección "Mis aportes" más
abajo. ·
**Amigos de la Fe** (migración 047): la app también para quien no es
bahá'í, sin Tesorería ni Fiesta de los 19 Días. Ver la sección "Amigos
de la Fe" más abajo. ·
**Lectura de comunicados** (migración 048): quién vio y quién confirmó
cada comunicado, con informe en vivo para la Asamblea y "última vez en
la app" por persona. Ver la sección "Lectura de comunicados" más abajo. ·
**Uso de la app** (migración 049): estadística por localidad en
`/admin/uso` (instalada, avisos, regularidad, secciones, persona por
persona). Ver la sección "Uso de la app" más abajo. ·
**Menú del panel anidado** (sin migración): siete grupos que se despliegan
con sus pantallas adentro. Ver la sección "Navegación del panel" más abajo. ·
**Programa de la Fiesta** (migración 050): lo cargado en la Fiesta se
proyecta como deck de diapositivas (`/programa/[id]`) y se baja como
folleto PDF (`/programa/[id]/pdf`); las noticias pasaron a ser ítems. Ver
la sección "Programa de la Fiesta" más abajo. ·
**Encuestas** (migración 051): un comunicado puede llevar una pregunta
para votar, como las de WhatsApp; un solo voto por persona, anonimato
opcional garantizado por el modelo, informe para la Asamblea dentro del
de lectura. Ver la sección "Encuestas" más abajo. ·
**Datos de la Asamblea** (migración 052): la ficha legal (RUT, BPS,
nombre registrado, fecha de registro, estatutos PDF en bucket privado)
y quiénes integran la Asamblea en cada ejercicio, con los cuatro
oficiales. Ver la sección "Datos de la Asamblea" más abajo. ·
**Buscador de pasajes** (migración 053): la persona escribe un tema y
la app le sugiere párrafos y citas de los Escritos, los mensajes de la
Casa Universal y los libros Ruhi donde se habla de eso, con Haiku
eligiendo entre lo que encuentra la base. Ver la sección "Buscador de
pasajes" más abajo. ·
**El recibo, por comunidad** (migración 060): la firma del Tesorero/a en
un bucket privado por localidad, el nombre resuelto desde la composición
de la Asamblea (052) con una sola función para las dos caras del papel, y
cuatro temas de color —la Tesorería Nacional los emite en azul oscuro—.
Ver la sección "El recibo, por comunidad" más abajo. ·
**Conciliación con el extracto** (migración 061): el archivo que exportan
Prex y el BROU contra el libro de esa cuenta; lo importado se guarda
(líneas con huella, pares con el libro, archivo original), "conciliado"
se deriva por cuenta y mes en Cierres y cada movimiento cerrado lleva su
marca en el Libro. Mercado Pago se reconoce pero todavía no se lee. Ver la
sección "Conciliación con el extracto" más abajo. ·
**Compromisos con el Fondo** (migración 063): el recordatorio del 10 de
cada mes a quien lo pidió, con una cita sobre el sacrificio, y el informe
del mes para el tesorero —a quién agradecer y a quién recordar—. Ver la
sección "Compromisos con el Fondo" más abajo. ·
**Importar los ejercicios anteriores** (migración 062): un año entero del
libro desde la planilla con que se llevaba antes, con vista previa y
deshacer. Ver la sección "Importar un ejercicio" más abajo. ·
**"Voy" en la Fiesta** (migración 065): el creyente confirma que va (y a
qué lugar), la Asamblea ve la lista y el día de la celebración sale un
aviso a toda la comunidad. Ver la sección "Voy en la Fiesta" más abajo. ·
**El estado del Fondo, calculado y compartido** (migración 066): lo que
la comunidad ve de la Tesorería —en `/tesoreria` y en la Fiesta— sale
de un solo lugar, con dos botones. Ver la sección "El estado del Fondo"
más abajo. ·
**Servicio que funciona** (migración 064): el creyente se ofrece y se
retira, y la Asamblea recibe un push. Ver la sección "Servicio y datos de ejemplo" más abajo. ·
**Tirar para actualizar** (`components/PullToRefresh.tsx`, montado en el
layout de `(app)`): en la PWA instalada no había cómo refrescar —no hay
botón de recarga y `overscroll-behavior-y: contain` apaga el gesto nativo
de Android, que además recargaría todo—. Un solo listener de toques en el
documento actúa sobre el `.scroll-area` donde empezó el gesto, así que
toda pantalla con ese contenedor lo tiene gratis; solo con la lista
arriba del todo, gesto vertical, y nunca dentro de algo `position: fixed`
(visor de fotos, hojas) ni de un campo. Para excluir una zona:
`data-no-pull`. Hace `router.refresh()` en una transición y la estrella
gira hasta que termina (mínimo 600 ms). Se mueve por ref, sin re-render
por toque. ⚠️ Una pantalla nueva que scrollee en otro contenedor que no
sea `.scroll-area` queda sin el gesto. ·
**Aviso de alguien nuevo y lista de Creyentes con buscador** (sin
migración, 2026-09-28): cuando alguien entra por primera vez a una
localidad —eligiéndola de la lista o por link de invitación— o pide
mudarse a ella, la Asamblea de ESA localidad (rol admin en la membresía)
recibe un push con el nombre y la condición, que abre
`/admin/miembros?filtro=nuevos#m-<id>`. Todo pasa por `notifyNewMember()`
(`lib/new-member-alert.ts`); si se agrega otra puerta de ingreso, que la
llame. La lista (`members-list.tsx`) busca por nombre/correo, filtra
(nuevos 30 días, Asamblea, bahá'ís, amigos, tags, "no entran hace un
mes") y ordena en el navegador; las fichas filtradas se esconden con
`hidden`, no se desmontan, para no perder lo que se estaba editando. Se
sacó el tope de 100. "Se registró" es `profiles.created_at`, no la fecha
de la membresía (`locality_members()` no la devuelve) ·
**Transiciones de nivel 1** (sin migración, todo en `globals.css` salvo
las dos marcas): movimiento sereno, solo transform/opacity, y todo apagado
con `prefers-reduced-motion`. (1) Los hijos directos de cada
`.scroll-area` de `#app-shell` entran subiendo 8 px en 405 ms,
escalonados de a ~47 ms hasta el octavo; una lista con `cb-stagger` entra
tarjeta por tarjeta. Las marcas se deslizan en 432 ms. Los tiempos
arrancaron un 35 % más cortos y el usuario los pidió así, más lentos,
porque "le dan vida a la interacción" (2026-09-24): no achicarlos sin
preguntar. ⚠️ El fill-mode es `backwards` y tiene que seguir siéndolo: con
`both` el transform final queda puesto y convierte a la tarjeta en el
contenedor de sus hijos `position: fixed` (el visor de fotos quedaría
encerrado adentro). Como corre al montar, `router.refresh()` no la
repite. (2) La barra de pestañas tiene UNA marca (barrita + píldora) que
se desliza y se mueve al TOCAR, antes de que llegue la pantalla; se mide
con offsetLeft, no con getBoundingClientRect, por el zoom global. (3) La
píldora de `SegmentedNav` recuerda en una variable del módulo dónde
estaba, porque cada pantalla monta su propio control: la nueva arranca
ahí y la lleva a su lugar. (4) Los esqueletos brillan (`cb-shimmer`) en
vez de parpadear. De paso, todos los encabezados usan `var(--safe-top)`
en lugar de `env()` crudo. ·
**Tesorería para el tesorero que entra** (2026-09-29, migraciones 072 y
073): menú en cuatro bloques · tarjetas de atención de Tesorería arriba
del Inicio del panel, ocultables por persona (072) · cambios de cargo a
mitad de ejercicio con vigencia, para que el recibo siga firmado por quien
lo emitió (073) · Guía del mes con el estado de cada paso y el traspaso ·
Legajo para el auditor (ZIP armado en el navegador, Libro de Caja en PDF)
· aviso al creyente cuando se registra su aporte · "Registrar en el libro"
prellenado desde el chat. Ver la sección "Tesorería para el tesorero que
entra" más abajo. ·
**Cajas chicas** (migración 074, 2026-09-29): fondo fijo con responsable,
rendición que el tesorero aprueba y arqueo, con "Mi caja chica" en la app
del creyente. Ver la sección "Cajas chicas" más abajo. ·
**Aportes por Mercado Pago** (migración 079, 2026-10-17): el creyente
aporta desde `/tesoreria/aportar` con el monto que desea y entra solo al
libro, con recibo y la comisión como gasto. Ver la sección "Aportes por
Mercado Pago" más abajo. ·
**Enseñanza** (migración 080, 2026-10-19): la pestaña que era Servicio pasó
a ser un hub para compartir la Fe —el folleto público «Qué es la Fe
Bahá'í», los QR para una charla y el formulario "Quiero contactarme"—;
Servicio vive en Institucional. Ver la sección "Enseñanza" más abajo. ·
**Estructuras** (migraciones 082 a 085, 2026-10-24): Comités,
Departamentos, Coordinación y Junta de Instituto, creados por la AEN o una
AEL, con su propio panel y sin creyentes. Ver la sección "Estructuras" más
abajo. ·
**Zonas y agrupaciones** (migraciones 086 y 087, 2026-10-25): el mapa del país,
País → 3 zonas electorales → 20 agrupaciones. Ver la sección "Zonas y
agrupaciones" más abajo. ·
**Ayudantes de la Asamblea** (migración 088, 2026-10-25): permisos sobre
secciones del panel para creyentes que no integran la Asamblea, con
vigencia opcional. Ver la sección "Ayudantes de la Asamblea" más abajo. ·
**Creador de invitaciones** (sin migración, 2026-11-22): la imagen de un
evento o de una Fiesta para compartir por WhatsApp. Ver la sección
"Creador de invitaciones" más abajo. ·
**Asistente de Tesorería** (migración 090, 2026-11-02): Claude dentro del
panel, que lee el libro y propone movimientos que el tesorero confirma.
Ver la sección "Asistente de Tesorería" más abajo. ·
**Fotos sin evento y Fotos de la comunidad** (migración 096, 2026-12-12):
hay actividades que la Asamblea no carga en el calendario y la gente no
tenía dónde subir sus fotos. Decidido con el usuario: fecha del MOMENTO
(no de subida), las ve toda la comunidad (Amigos de la Fe incluidos), se
publican al toque, y una pantalla nueva con todas las fotos por fecha.
- **Modelo**: la misma `event_photos`, con `event_type = 'libre'` y
  `event_id` nulo (check `event_photos_event_ref_check`), así heredan
  reacciones, comentarios, lightbox, feed, destacadas, boletín y panel.
  `taken_on` (date, not null) es la fecha del momento: en una suelta la
  elige quien sube —el flujo `/fotos/subir` la propone leyendo el EXIF del
  JPEG ANTES de comprimir (`components/gallery/exif-date.ts`), si no hoy—;
  en una de evento la pone el servidor con la fecha del evento
  (`feastCelebration()` para las Fiestas). La 096 rellenó las viejas.
  La nota es el mismo `caption`, hasta 500 caracteres en una suelta (140 en
  un evento). La comunidad es la de quien sube (`session.locality`).
- **A dónde lleva una foto** lo decide `lib/photo-links.ts` (puro):
  `photoGalleryHref`/`photoEventHref`/`photoRevalidatePaths`. Una suelta va
  a `/fotos#d-<fecha>`. ⚠️ Si agregás un link a una foto, pasá por ahí: con
  `event_id` nulo, armar `/calendario/${id}` a mano da `/calendario/null`.
  El título es `photoTitle()` (`lib/event-photos.ts`): el evento, o
  `looseTitle(nota)` / "Momento de la comunidad".
- **`/fotos`** (`app/(app)/fotos/page.tsx`, `getCommunityPhotos`): solo la
  localidad propia (la RLS también deja ver las nacionales de otras),
  ordenadas por `taken_on`, un bloque por día y adentro una tanda por
  evento o por nota suelta, cada una con su `PhotoGrid`. Páginas de 150 que
  no cortan un día (`?hasta=`). Entrada desde "Todas las fotos →" en la
  Actividad reciente del Inicio.
- `social_notifications.event_type` también acepta `'libre'` (lo copian
  los triggers de la 019). El tope de destacadas es por evento; una suelta
  no tiene tope.
⚠️ Sin la 096: subir una suelta avisa "falta aplicar la migración 096", las
de evento se suben igual (reintenta sin `taken_on`) y `/fotos` avisa.

## Asistente de Tesorería (migración 090)

Pedido el 2026-11-02 ("muchas veces yo no sé qué hacer, y eso que
desarrollé la app"). Se charló un servidor MCP para que cada tesorero
conecte su propia AI y el usuario eligió un **asistente dentro del panel**
(Tesorería → Asistente, `/admin/tesoreria/asistente`): lo tiene cualquiera
sin configurar nada. Decidido: **solo quien tiene el tag de Tesorería**,
**ve nombres** (habla con el tesorero, que ya los ve) y **puede escribir**.

- **Claude Opus 5.5** (`claude-opus-5-5`, effort `medium`, fallback de
  refusals del lado del servidor con `fallbacks: "default"`), bucle manual
  con streaming en `lib/treasury-assistant/agent.ts`. El route
  `/admin/tesoreria/asistente/api` devuelve líneas JSON (`StreamEvent`,
  `types.ts`). Probado en vivo el 2026-11-02: ~7–13 s y ~27 k tokens de
  entrada por pregunta, casi todo en la caché del prompt (tools + reglas
  + los textos de `treasury-help.ts`). Tope de 80 preguntas por persona en
  24 h (`treasury_assistant_turns`).
- **Las lecturas** (`tools.ts`) corren con el cliente del tesorero, o sea
  con la RLS, y reusan las funciones de las pantallas: `getTreasuryAttention`,
  `getTreasuryGuide`, `applyLedgerFilters`/`filteredTotals`, `balancesBy`,
  `getTreasuryProgress`, `getAccountReconciliation`, la última auditoría,
  `getCommitmentMonthReport`. Si una pantalla cambia cómo calcula algo, el
  asistente lo hereda. Si agregás una pantalla de Tesorería con datos que
  el tesorero preguntaría, sumale una herramienta.
- ⚠️ **Las escrituras no escriben.** `proponer_*` (movimiento, corrección,
  transferencia, anulación, contra-asiento) valida contra el catálogo y el
  mes cerrado, y devuelve una TARJETA con los nombres resueltos desde la
  base, no la paráfrasis del modelo. El bucle se detiene (`pending`) hasta
  que el tesorero confirma o descarta cada una; confirmar llama al MISMO
  server action del Libro (`execute.ts` → `saveEntryAction`,
  `saveTransferAction`, `voidEntryAction`, `revertEntryAction`), así que mes
  cerrado, recibo emitido, numeración y aviso al creyente son los de
  siempre. La decisión se ejecuta en el route ANTES de abrir el stream,
  porque esos actions leen la sesión de las cookies. Escribir una pregunta
  con tarjetas sin decidir las descarta.
- **Sin `strict` en las herramientas**: la API rechaza más de 16 campos con
  unión (`[tipo, "null"]`) por pedido y acá hay ~30 opcionales. Los
  opcionales quedan fuera de `required` (`nullable()` en `tools.ts`).
- **La conversación** (`treasury_assistant_threads`) guarda el historial
  tal cual lo devuelve la API —los bloques de pensamiento tienen que
  volver sin cambios— más `pending` y `decided` (las tarjetas resueltas,
  para redibujarlas). RLS: la ve solo quien la tuvo, con el tag, en esa
  comunidad. Ni la Asamblea.

⚠️ Hasta que corra la 090 la pantalla avisa y no conversa.

**Archivos adjuntos (092, 2026-11-02).** El tesorero le pasa un extracto,
la foto o el PDF de una factura, la captura de un giro o una planilla (📎,
pegar o arrastrar; hasta 5 por pregunta, 10 MB cada uno) para que lo cruce
con el libro. Decidido con el usuario: los archivos **quedan con la
conversación**, una factura se puede **colgar como comprobante** y un
extracto revisado se puede **importar a Conciliación**, las dos cosas por
tarjeta.

- **El navegador sube al bucket privado `asistente-archivos`**
  (`<localidad>/<persona>/<uuid>.<ext>`, las fotos achicadas con
  `compressImage`) y al route le llega el path, que `attachFiles()`
  (`lib/treasury-assistant/files.ts`) vuelve a verificar y registra en
  `treasury_assistant_files` (RLS de la 090: quien la tuvo, con el tag).
- **Imágenes y PDF van a la Files API** (beta `files-api-2025-04-14`, en
  `client.ts`) y entran al historial como bloque `image`/`document` por
  `file_id`: el historial los nombra sin cargar los bytes en la base.
  **Las planillas NO se mandan crudas**: el modelo recibe un resumen y el
  detalle lo piden las herramientas, que releen el archivo con los
  lectores de siempre (`parseStatement`, SheetJS).
- Cada archivo va precedido por una línea `⟦archivo id=… tipo=…
  nombre="…"⟧` (`fileNote`/`parseFileNote`): es como el modelo lo nombra
  en una herramienta y como `toDisplay` lo redibuja como chapita. El link
  de la chapita es `/admin/tesoreria/asistente/archivo/<id>` (URL firmada de
  un minuto).
- **Herramientas nuevas**: `revisar_extracto` (el motor de Conciliación,
  `reconcile()`, contra TODO el libro de la cuenta, sin importar ni mirar
  los pares guardados, más cuántas líneas ya estaban por huella),
  `leer_planilla` (por tramos), `proponer_adjuntar_comprobante` (a un
  movimiento que ya está) y `proponer_importar_extracto`; `proponer_movimiento`
  suma `comprobantes`. Al confirmar, `execute.ts` le pasa el archivo como
  `File` a `uploadAttachmentAction` o `importStatementAction`: queda una
  copia en `treasury-receipts` o en `extractos`, por el camino de siempre.
  Si el comprobante falla, el movimiento ya quedó y se avisa.

**Conciliación a mano (sin migración, 2026-11-02).** El asistente decía
"no tengo herramientas para deshacer un descarte ni para vincular líneas:
lo tenés que hacer vos". Ahora `conciliacion_de_cuenta` trae los ids y todo
el estado (descartadas con su motivo, grupos que no cierran primero,
"no pasa por el banco", candidatos) y hay seis tarjetas, todas
`kind: "conciliacion"` con `fields.op`: **vincular** (N líneas × M
movimientos; `execute.ts` arma los pares mínimos que conectan el grupo, la
primera línea con cada movimiento y cada otra línea con el primero),
**descartar**, **deshacer** (un grupo se suelta entero), **marcar** y
**quitar** "no pasa por el banco", y **volver a cruzar**. Ejecutan los
MISMOS actions de los botones de Conciliación. Un movimiento cargado en
otra cuenta no se vincula: el asistente propone corregirle la cuenta
primero. Probado en vivo contra Prex: encontró la línea atada a un recibo
anulado y un pago con un aporte marcado "no pasa por el banco" por error.

⚠️ Hasta que corra la 092, adjuntar dice "falta aplicar la migración 092"
y el asistente sigue andando sin archivos.

## Creador de invitaciones (sin migración, 2026-11-22)

La imagen de un evento para compartir por WhatsApp, armada con los datos
que ya están cargados. Decidido con el usuario: la usa la **Asamblea y
los ayudantes** del Calendario o de las Fiestas (088), sale **cuadrada**
(1080 × 1080, para un chat) o **vertical** (1080 × 1920, para los
Estados), vale para **eventos del calendario y Fiestas** (una imagen por
lugar), y **siempre** lleva título, fecha, hora y lugar: sin los cuatro
no se puede enviar (`missingFields`). Opcionales: encabezado, texto
breve, pie con el nombre de la comunidad, foto y una cita.

- **Rutas**: `/admin/calendario/[id]/invitacion` (`requirePermission("calendario")`)
  y `/admin/fiestas/[id]/invitacion?lugar=<id>` (`"fiestas"`; fecha y hora
  por `feastCelebration()`, la misma regla del calendario y del aviso).
  Se entra desde "Crear / Guardar y hacer la invitación" del formulario
  del evento (el botón manda `then=invitacion` y `upsertEventAction`
  redirige con el id del alta), desde "Invitación" en la lista del
  calendario y desde la tarjeta "Invitación" de la Fiesta.
- **Nada se guarda.** El editor (`components/invitations/InvitationEditor.tsx`)
  arranca con los datos del evento y lo que se retoca vale solo para la
  imagen. La tarjeta (`InvitationCard.tsx`) mide 360 px fijos y se
  captura al triple con `shareNodeAsImage`, que ganó `width`/`height`
  explícitos —la vista previa se achica con `transform` en un envoltorio
  y medir el nodo en pantalla daría mal— y `downloadOnly`.
- ⚠️ **Los colores de la tarjeta son hex a propósito**: es un documento
  que sale de la app y no sigue el tema. Tres estilos (Claro, Noche, Foto
  de fondo) en `PALETTES`.
- ⚠️ **La foto entra siempre como `data:` URI** (la del evento se baja
  una vez con `fetch`; la subida en el momento pasa por `compressImage`),
  por lo mismo que la firma del recibo: html-to-image deja en blanco un
  `<img>` remoto que falla, sin avisar.
- **Sin foto, la invitación lleva una ilustración** (`InvitationArt.tsx`,
  pedido el mismo día: "si no se tiene una imagen, el sistema debe crear
  una acorde"). Cuatro motivos de línea en SVG en línea —Amanecer, Libro,
  Arcos, Estrella—, que `pickInvitationArt()` (`lib/invitation.ts`) elige
  leyendo el título y el encabezado; en el editor se cambia o se quita.
  No hay generador de imágenes en la app: son dibujos fijos, sobrios, con
  los colores del estilo. Se dibujan en 360 × 232 y la cuadrada muestra
  solo la franja central (y 72–160).
- **La cita se elige, no se escribe**: el selector pide `/citas.json`
  (el corpus de la Lectura de hoy) recién al abrirlo y ofrece solo las de
  hasta 230 caracteres, que son las que entran.
- **Si el contenido no entra, se avisa** (el cuerpo de la tarjeta se mide
  contra su alto): la imagen saldría cortada sin que nadie lo note.

- **Se puede empezar por la invitación** (pedido el mismo día: lo
  probable es que nadie cargue antes la actividad). "Crear invitación"
  —hoja propia del menú, en Vida comunitaria, porque el botón del
  calendario no se encontraba— abre `/admin/calendario/invitacion`: el mismo
  editor vacío, con `create`. "Crear la actividad y la invitación" llama a
  `createEventFromInvitationAction`, que da de alta el evento con esos
  datos y guarda la imagen como la del evento (un JPEG liviano de
  `nodeToJpegFile`, no el PNG de compartir, que pesa MB y no pasa por un
  server action). El action devuelve el resultado en vez de redirigir: el
  editor sigue abierto para mandar la imagen. La casilla **"Compartir con
  la comunidad"** manda un push "Nueva actividad" que abre el evento, a
  toda la comunidad o solo a los creyentes, a elección; la actividad se ve
  en el calendario se avise o no. Con una estructura puesta (082) no hay
  aviso: la casilla es `community_visible` (085). Después de creada, lo
  que se retoque vale solo para la imagen.

**Diseño con AI (migración 094, 2026-11-22).** Pedido: que la invitación
se genere "de manera dinámica con AI a partir de los datos". Decidido con
el usuario: **la AI dibuja y la app escribe** (un modelo de imágenes se
equivoca en tildes, fechas y nombres como Bahá'í), **sin servicio de
imágenes nuevo** —Claude dibuja en SVG; la app solo tiene clave de
Anthropic—, **una invitación por hora por institución con hasta 3
intentos**, y el diseño fijo queda de respaldo.

- **"Generar con AI"** en el editor llama a `generateInvitationDesignAction`
  (`components/invitations/actions.ts`; Asamblea o ayudante de Calendario
  o Fiestas). Claude Opus 5.5 (`lib/invitation-ai.ts`, effort `medium`,
  salida estructurada por `output_config.format`, fallback de refusals)
  recibe el lienzo, las zonas en píxeles y los datos del evento, y
  devuelve dos colores de fondo, tres de texto, dónde va el texto
  (arriba / centro / abajo) y la ilustración. Tarda unos 45 segundos: las
  tres pantallas de invitación llevan `maxDuration = 120`, porque un
  server action corre con el límite de su página.
- ⚠️ **El SVG no se confía**: lo escribe un modelo a partir de texto que
  tipeó una persona y va al DOM con `dangerouslySetInnerHTML`.
  `sanitizeInvitationSvg()` (`lib/invitation-design.ts`, puro) lo
  RECONSTRUYE con una lista de etiquetas y atributos permitidos; no pasan
  `<text>`, `<image>`, `<style>`, scripts, eventos, enlaces ni el texto
  suelto. Si se permite una etiqueta nueva, que no pueda cargar nada de
  afuera.
- **Los colores del texto tampoco se le creen**: `buildInvitationDesign()`
  mide el contraste contra las dos puntas del fondo y, si no alcanza,
  cambia la tinta por un oscuro o un blanco.
- **El prompt fija la reverencia**: sin figuras humanas, sin
  representaciones de las Figuras Centrales, sin caligrafía ni el Más
  Grande Nombre, sin símbolos de otras religiones, edificios genéricos.
- **"Indicaciones de estilo"** (opcional, hasta 300 caracteres), justo
  arriba del botón: lo que la persona quiere del dibujo ("colores
  cálidos", "que haya un mate", "más sobrio"). Viaja como `styleNote` y
  manda sobre el motivo, la paleta y la composición, pero no sobre las
  reglas del prompt (sin letras, sin figuras humanas, reverencia, SVG).
- **El límite** es `invitation_generations` (094), una fila por generación
  LOGRADA (un intento que falla no gasta), sin policies: la lee y escribe
  el servidor con service-role. `invitation_key` lo arma el navegador al
  primer pedido; los intentos de la misma invitación lo comparten.
- **Un diseño vale para el formato en que se dibujó** (el lienzo cambia):
  en el otro formato la tarjeta muestra el diseño fijo y el editor lo
  avisa. Con el diseño de AI activo no hay foto, estilo ni ilustración
  fija. La imagen que se guarda en el evento es la que esté a la vista.

Probado con dos generaciones reales (una noche de oraciones: lámpara y
ramas sobre cielo nocturno; una tarde para niños: cometas y banderines).
⚠️ Hasta que corra la 094, "Generar con AI" avisa que falta la migración y
el diseño fijo sigue andando.

Probado en el navegador con datos de ejemplo, captura incluida (PNG de
1080 × 1920 con la foto adentro). Falta verlo con un evento real desde el
panel y el menú de compartir en un teléfono.

## Ayudantes de la Asamblea (migración 088)

Pedido el 2026-10-25: las Asambleas nombran ayudantes o asistentes que no
la integran, y la única forma de darles algo era el tag del Boletín, una
excepción escrita a mano en el middleware. Decidido con el usuario: se
delega **Vida comunitaria** (Calendario, Fiestas —con Sugerencias—,
Actividades, Servicio, Materiales, Fotos), **Comunicación** (Comunicados
con Encuestas, Boletín, Contactos) y el **chat de Secretaría**; la
Tesorería, Creyentes, Datos de la Asamblea, Actas y Estructuras **no**. El
nombramiento lleva un **"hasta" opcional** y lo que publica un ayudante
**sale directo**, push incluido.

- **El modelo** es `delegations`: una fila por (persona, comunidad,
  permiso), con `until`, `granted_by` y `granted_at`. El catálogo vive en
  `lib/delegations.ts` (puro; tiene que coincidir con el check de la
  columna) y el helper SQL es `has_perm(uid, perm)`: vigente, en la
  comunidad PUESTA, creyente y no deshabilitado. Vencer es comparar la
  fecha al leer (día civil de Montevideo), sin cron. Solo creyentes (pasar
  a Amigo/a borra los nombramientos, trigger) y nunca en una estructura.
- ⚠️ **Las policies de la Asamblea no se tocaron.** A cada tabla delegable
  se le SUMÓ una policy `*_delegate` con `has_perm`; Postgres combina las
  permisivas con OR. Si una sección delegable empieza a escribir en una
  tabla nueva, esa tabla necesita su policy para el ayudante o el
  ayudante va a ver un error de RLS. El Boletín no tiene policy propia:
  `has_bulletin_tag()` pasó a incluir `has_perm(uid, 'boletin')`, y la 088
  convirtió los tags `can_manage_bulletin` en nombramientos (la columna
  queda en false, sin uso).
- **Entrar al panel**: el middleware consulta `my_delegations()` SOLO
  para quien no es de la Asamblea y pide `/admin` (ni la Asamblea ni el
  creyente pagan la consulta) y pasa los permisos en el header
  `x-delegations`, que `lib/auth.ts` suma al perfil (`PanelProfile`).
  `requirePanelAccess()` abre el shell; **cada sección delegable se
  protege con `requirePermission("<permiso>")`**, que deja pasar a la
  Asamblea (con `can_respond_chat` para Secretaría y Contactos) o al
  ayudante. Las demás siguen con `requireAdmin()`.
- **El menú del ayudante es una lista de lo que sí** (`perm` en las hojas
  de `ADMIN_NAV`, `helperNav()`), y lo que no está ahí no se abre por URL:
  el layout lo manda a su primera sección (`helperAllowsPath`,
  `helperHome`), también desde el Inicio del panel, que es un tablero de la
  Asamblea. ⚠️ Una pantalla nueva en una sección delegable que no cuelgue
  del `href` de su hoja necesita su `match`, o el ayudante rebota. En la
  Comunidad Nacional no se encargan Fiestas (no hay) ni Comunicados (con
  ese sombrero hablan al país, 057): `aelOnly` en el catálogo.
- **Se nombra desde la ficha en Creyentes** (bloque plegado "Ayudante de
  la Asamblea", `setHelperAction`): casillas por grupo y un "hasta" para
  todo. Al nombrarlo le llega un push; se entra desde "Panel de ayudante"
  en `/perfil`. La lista de Creyentes filtra "Ayudantes de la Asamblea" y
  el sidebar del panel le pone la chapita "Ayudante".
- **Los avisos**: `getChatAdminIds()` suma a los ayudantes de Secretaría
  (nunca a Tesorería) y el aviso de un contacto nuevo va a quien tiene el
  tag de chat más los ayudantes de Contactos (`getDelegateIds()`,
  `lib/delegations-server.ts`).
- Un ayudante de Calendario no ve la disponibilidad de la Asamblea al
  costado del formulario de un evento.

⚠️ Hasta que corra la 088, el panel sigue igual que antes (el tag del
Boletín sigue valiendo por el fallback de `my_delegations`) y la ficha
avisa que falta la migración para nombrar ayudantes.

## Zonas y agrupaciones (migración 086)

Decidido con el usuario el 2026-10-25. País → **3 zonas electorales**
(Zona 1, 2, 3) → **20 agrupaciones**: los 19 departamentos con Canelones
partido en **Canelones Este** y **Canelones Oeste**. **Sin localidades**:
son muchas y no hacen falta. Solo vale el mapa vigente; no se guarda cómo
estaba antes. Hoy la zona es solo para agrupar; más adelante puede servir
para la Convención (delegados por zona).

- **Son territorio, no instituciones.** No son filas de `localities`, no
  tienen panel ni integrantes: `electoral_zones` y `agrupaciones`
  (`zone_id`), sembradas en la migración, legibles por cualquiera (el
  primer ingreso las ofrece antes de que la persona pertenezca a nada),
  escritas solo por el admin nacional. Datos en `lib/territory.ts`.
- **Una Asamblea Local está en una agrupación** (`localities.agrupacion_id`).
  La 086 ubicó por el nombre las que pudo; las de Canelones y el resto,
  y qué agrupación va en cada zona, los asigna la AEN a mano en Admin
  Nacional → **Zonas y agrupaciones** (`/admin/nacional/territorio`).
- **La agrupación de una persona** es la de su Asamblea Local si tiene
  una; si no —la MAYORÍA del país, que pertenece a la Comunidad Nacional—
  la que eligió (`profiles.agrupacion_id`), **opcional** ("Prefiero no
  decirlo" es el default). Una sola regla, en `person_agrupacion()`
  (SQL) y `getEffectiveAgrupaciones()` (TS, para un padrón entero). Se
  elige en el primer ingreso, junto a "No pertenezco a una Asamblea
  Local", y en `/perfil`; la AEN la carga o corrige desde la ficha en
  Creyentes con la Comunidad Nacional puesta. Es columna personal, no
  privilegiada: `profiles_update_self` no se toca.
- **El padrón de la Comunidad Nacional** (`/admin/miembros` con la AEN
  puesta) filtra por zona, agrupación o "sin agrupación".

**Etapa B, estructuras de agrupación (087, 2026-10-25):**

- **Una estructura de agrupación es una estructura de la AEN con
  `agrupacion_id`**, sin tipo nuevo: le presenta informes a la AEN, su
  recibo dice que depende de la AEN y todo lo de las 082–085 sigue igual.
  El guardián de `localities` exige que solo la AEN la cree y que no sea
  la Junta de Instituto (solo nacional). Una estructura de una AEL no
  lleva agrupación: la suya es la de su AEL.
- **Al crearla**, la AEN elige el alcance (Nacional o una agrupación) en
  Asamblea → Estructuras. Los candidatos salen agrupados: primero los de
  esa agrupación y después el resto del país (mucha gente no la
  declaró); sumar a alguien sin agrupación lo deja en esa.
- **El calendario tiene tres familias**: local (una AEL y sus
  estructuras), agrupación, nacional (la AEN y sus estructuras
  nacionales). `institutional_calendar()` se reescribió: una estructura de
  agrupación la ven las instituciones de su agrupación y la AEN, y ella ve
  a las instituciones locales de su agrupación. Una AEL NO ve a otra AEL
  de su agrupación (no se pidió). El filtro del panel es Locales /
  Agrupación / Nacionales / Todas (`SCOPE_FAMILY`).
- **"Mostrar en el calendario de la comunidad"** de una estructura de
  agrupación llega a los creyentes de esa agrupación
  (`person_agrupacion()`), no a todo el país.

⚠️ Sin la 086 la pantalla del mapa avisa, el primer ingreso y el perfil no
ofrecen agrupación y el padrón no muestra el filtro.

## Estructuras: Comités, Departamentos e Instituto (migración 082)

Pedido el 2026-10-24. Decidido con el usuario: los cuatro tipos se
comportan igual (el tipo es una etiqueta); la Asamblea que crea la
estructura es la que nombra y saca integrantes; todos los integrantes
tienen cuenta; la estructura **no** comparte su interior con la Asamblea
madre, le **presenta informes**; sus recibos son **internos, sin RUT**.

**Una estructura es una fila más de `localities`**, con `kind =
'estructura'`, `parent_id` (la AEL o la Comunidad Nacional) y
`structure_type`. Es el camino de la Comunidad Nacional (056): hereda sin
construir nada el libro, los cierres, las tareas, el calendario y la
grilla de reuniones, porque ya son por localidad. Los integrantes tienen
una membresía con `role='admin'` (es lo que les abre el panel) y el tag de
Tesorería quien la lleve. El nombre es único dentro de cada Asamblea, no
en todo el país.

- **Asamblea → Estructuras** (`/admin/estructuras`, `lib/structures.ts`):
  crear, editar, desactivar, sumar y quitar integrantes, dar o quitar la
  Tesorería. Una AEL nombra a creyentes de su comunidad; la AEN, a
  cualquiera del país. Escribe con **service-role**: la RLS de
  `profile_localities` solo deja tocar la localidad PUESTA, y la Asamblea
  madre nunca tiene puesta a su estructura; el permiso lo chequea el
  action. Con una estructura puesta, la misma ruta es "Integrantes" (solo
  lectura).
- **El menú es una lista de lo que SÍ** (`inStructure` en `ADMIN_NAV`):
  Inicio, Tareas, Reuniones, Integrantes, Calendario y Tesorería sin
  Mensajes, Publicar, Compromisos ni Mercado Pago. Lo que no está en el
  menú tampoco se abre por URL: el layout del panel lo manda al Inicio
  con `structureAllowsPath()`, leyendo la ruta del header `x-pathname`
  que pone el middleware. ⚠️ Una pantalla nueva del panel NO le aparece a
  una estructura hasta marcarla. El Inicio del panel saca Fiesta,
  comunicado, alcance del push, chat y contactos; el tablero de Tesorería
  saca Publicar, Compromisos y la carta semestral.
- ⚠️ **Una estructura se tiene puesta solo en el panel.** El sombrero es
  uno para toda la app, y con un comité puesto el Inicio del creyente, los
  Comunicados y "Aportar" le apuntarían al comité. `requireMember` manda
  a `/comunidad/volver`, que llama a `return_to_community()` (la Asamblea
  madre si la persona es de ella, si no su comunidad más vieja) y vuelve
  a la ruta pedida. El cambio lo hace el cliente **al montarse**, no el
  servidor al renderizar: si no, un prefetch de un link a la app desde el
  panel le sacaría la estructura a quien está trabajando. Por lo mismo,
  `switchLocalityAction` usa `getOptionalMember` y no `requireMember`.
- **Se entra desde `/perfil`**: cada estructura que la persona integra es
  un botón que la pone y abre `/admin`. Es la única puerta para quien no
  es de su Asamblea. El selector de comunidad del perfil ya no las lista;
  el del panel sí (son membresías con rol admin).
- **La base no deja caer el sombrero en una estructura** (082): sumarse a
  una no se lo pone a quien no tenía, y si se borra la membresía puesta se
  prefiere una comunidad. `join_locality()` las rechaza y
  `move_membership()` nunca las borra ni muda a alguien a una.
- **Filtradas de**: la lista de primer ingreso y de mudanza, el formulario
  de contacto del folleto, los links de invitación, las pantallas de
  `/admin/nacional`, la carta semestral. No siembran Fiestas ni Días
  Sagrados. El aviso de cierre del día 5 sí les llega (llevan libro).
- **La grilla de disponibilidad pasó a ser de la persona** (082): antes
  quedaba atada al sombrero con que se cargó, y quien estaba en dos
  instituciones no podía cargarla desde la segunda (el índice único es
  por persona). Ahora el consolidado busca por quiénes integran la
  institución.

**Etapa 2, la Tesorería de una estructura (083, 2026-10-24):**

- **Quién emite lo dice UN helper**, `lib/institution.ts` (puro: lo usan
  el recibo de cliente y los PDF del servidor): `institutionLine()` es la
  línea de encabezado —nombre registrado de la Asamblea, o "Comité X ·
  Asamblea Espiritual Local de los Bahá'ís de Y", o el nombre de siempre
  sin ficha—, `approverTitle()` quién aprueba (la madre, en una
  estructura) y `assemblyTitle()` el nombre de una Asamblea sin ficha,
  que en la Nacional ya no dice "Local". El Libro de Caja (hoja y PDF), la
  hoja interna, el deck, el balance, el Progreso, el acta de traspaso y el
  legajo pasan por ahí. ⚠️ Si un documento nuevo imprime quién lo emite,
  que use estos helpers y no el texto a mano.
- **`getReceiptLegal()` sabe de estructuras**: devuelve su nombre,
  `internal: true` y `dependsOn` (la Asamblea madre), sin RUT. El recibo
  dice **"Recibo interno"**, el renglón de la firma "Tesorero/a" y el pie
  "Comprobante interno, sin valor fiscal". La serie es propia sin hacer
  nada: `next_receipt_number()` ya numera por localidad.
- **La copia del creyente** sale de `my_receipt()`, que devolvía solo el
  nombre de la localidad; la 083 suma su id y tipo y la Asamblea madre,
  para armar el mismo recibo interno. Un aporte a una estructura aparece
  en "Mis aportes" como cualquier otro (`my_contributions()` no filtra).
- **Auditoría**: un alcance nuevo, `appliesTo: "asambleas"`, para
  SIN_DATOS_FISCALES, SIN_COMPOSICION, TESORERO_SIN_TAG y SIN_ESTATUTOS;
  las `"ael"` (balance, Fiesta) tampoco corren. La Guía del mes y el
  tablero sacan Publicar, Compromisos y la carta semestral.
- **El buscador de contribuyentes** de una estructura ofrece a los
  creyentes de la comunidad madre (todo el país si es nacional), con
  service-role porque con la estructura puesta la RLS solo deja ver a sus
  integrantes. Un solo lugar: `getContributorRoster()`, que usan el
  catálogo del libro y la auditoría.

⚠️ Sin la 083, la copia del creyente de un recibo de estructura sale con
el encabezado de una AEL; todo lo demás de la Etapa 2 anda igual.

**Etapa 3, informes presentados y actas (084, 2026-10-24):**

- **`structure_reports`**: lo único de una estructura que ve su Asamblea.
  Dos clases: **actividad** (título, período, texto y un archivo) y
  **tesorería**, que NO copia la hoja: apunta a `treasury_reports` y una
  policy aparte (`treasury_reports_select_presented`) deja leerla a la
  Asamblea madre mientras esté presentada. `parent_id` lo pone el trigger
  desde la estructura: nadie elige a quién presentar.
- **La estructura** (`/admin/presentar`, "Informes a la Asamblea", hoja
  `onlyInStructure` del menú): borrador → presentar (push a la Asamblea
  madre) → se puede retirar mientras no esté aprobado. La hoja de
  Tesorería la presenta solo quien tiene el tag, y tiene que estar
  emitida.
- **La Asamblea** la ve en su Registro de informes, bloque "Presentados
  por las estructuras", y en `/admin/informes/presentados/[id]` registra
  la reunión que lo aprobó. ⚠️ Aprobar va por `review_structure_report()`
  (definer): la policy de escritura de la estructura exige `approved_on`
  nulo en la fila nueva, así que no puede aprobarse sola, y una vez
  aprobado no lo puede tocar. `/admin/informe/[id]` abre la hoja de otra
  localidad solo si se la presentaron a la que mira, con el encabezado de
  quien la emitió.
- **Actas con archivo** (`/admin/actas`, para Asambleas y estructuras):
  `assembly_actas` (031) suma `file_path`, `file_name` y `notes`.
- **Un bucket privado, `institucion-docs`**, para actas
  (`<localidad>/actas/`) e informes (`<localidad>/informes/`). Se sube
  desde el navegador con `components/admin/UploadingForm.tsx` (el techo de
  4,5 MB de Vercel) y el action verifica la carpeta. La Asamblea madre lee
  el archivo de un informe presentado por una regla de la policy de
  lectura; el resto, solo la localidad dueña.

⚠️ Hasta que corra la 084, "Informes a la Asamblea" avisa y no presenta, y
las actas se listan sin poder adjuntar el archivo.

**Etapa 4, el calendario entre instituciones (085, 2026-10-24):**

- **En el calendario del panel** se ve lo propio y, con borde punteado y
  sin poder editarse, lo de las otras instituciones de las familias donde
  la persona tiene rol de Asamblea (la AEL y sus estructuras) y de la
  familia nacional (la AEN y las suyas). Filtro **Locales / Nacionales /
  Ambas** (`?ambito=`), que la grilla y la lista conservan al navegar.
  Una "familia" es `coalesce(parent_id, id)`.
- ⚠️ **Lo de otras instituciones NO entra por la RLS de
  `calendar_events`**: sale de `institutional_calendar()` (definer, sin
  Días Sagrados) y lo lee solo `/admin/calendario`
  (`lib/institutional-calendar.ts`). Si fuera por RLS, el calendario del
  creyente, el Inicio del panel y los recordatorios —que leen
  `calendar_events` confiando en la RLS— empezarían a mostrar las
  reuniones de los comités.
- **"Mostrar en el calendario de la comunidad"** (`community_visible`):
  casilla del evento, solo en una estructura, apagada por defecto. Esa SÍ
  es una policy de `calendar_events`: lo ven los creyentes de la Asamblea
  madre, o de todo el país si la estructura es nacional. En el calendario
  de la Asamblea aparece pero no se edita (`/admin/calendario/[id]` da 404
  para un evento de otra localidad).
- En una estructura, la categoría "Reunión AEL" del formulario se llama
  "Reunión". Las reuniones de la AEL siguen viéndose en el calendario de
  los creyentes, como siempre (decidido con el usuario el 2026-10-24).

⚠️ Sin la 085 el calendario del panel sigue con lo propio y guardar un
evento desde una estructura avisa que falta la migración.

**Pendiente posible:** el aviso del día anterior de un evento compartido
con la comunidad sale solo a los integrantes de la estructura, no a la
comunidad.

⚠️ Hasta que corra la 082, la pantalla de Estructuras avisa y no crea
nada; el resto del cambio funciona igual sin la migración.

## Enseñanza: folleto, QR y contacto (migración 080)

Pedido el 2026-10-19 con el objetivo de enseñar mejor la Fe. Tres piezas en
un hub nuevo, **Enseñanza**, que ocupa la pestaña que era Servicio (no se
usaba; pasó a Institucional como quinto segmento, `AEL_SEGMENTS`, y su
ruta a `AEL_ROUTES` en la TabBar). En Accesos rápidos del Inicio, Fiestas
cedió el lugar a **Compartir**, que es lo que se necesita rápido en una
charla; Fiestas sigue en el hub Calendario.

- **La Fe** (`/ensenanza`, y PÚBLICO en `/la-fe` sin login): el folleto
  «Qué es la Fe Bahá'í», seis capítulos con la estructura de bahai.org
  (una Fe para este tiempo · Bahá'u'lláh y Su Alianza · lo que creemos ·
  principios · lo que hacemos · la comunidad en Uruguay) y un séptimo con
  links y contacto. Texto propio en `lib/la-fe.ts` (el de bahai.org es de
  la Comunidad Internacional y no se copia). ⚠️ **Las citas van por id del
  corpus** (`public/citas.json`) y se resuelven en `getFolleto()`; ninguna
  se escribe a mano, y si un id falta el bloque se omite con warning. El
  reader (`components/ensenanza/FolletoReader.tsx`) muestra un capítulo
  por pantalla con el capítulo en el hash de la URL, para que un link
  compartido abra donde corresponde. El MISMO componente y contenido en
  las dos rutas: lo que practica el creyente es lo que lee el simpatizante.
  **Fotos e ilustraciones** (2026-10-19, pedido del usuario: "algo mucho
  más animado e ilustrativo que texto"): cada capítulo abre con una foto
  de portada y una ilustración SVG animada como marca de agua
  (`FolletoFigures.tsx`: estrella, Alianza, tres círculos de la unidad,
  constelación de principios, ronda de actividades, mapa del Uruguay con
  las comunidades encendiéndose; clases `cb-draw`, `cb-pop`, `cb-float`,
  `cb-spin-slow`, `cb-pulse-dot` en `globals.css`, apagadas con
  reduced-motion). Bloques nuevos: `photo`, `gallery` (las cuatro
  actividades, con swipe), `timeline` (la Alianza, se dibuja al entrar),
  `figure`; los ítems de listas llevan `icon` y pueden llevar `photo`.
  ⚠️ **Las fotos son del Banco de Medios Bahá'í** (media.bahai.org, ©
  Comunidad Internacional Bahá'í, uso no comercial; el usuario tiene
  permiso) y van en `public/la-fe/` **reducidas** a 1000–1200 px y
  calidad 66–68 (1,6 MB las diez; cada capítulo carga solo las suyas):
  las originales pesan varios MB. Se bajan del CDN con
  `?fm=jpg&fit=clip&w=1000&q=66`. Ninguna representa a Bahá'u'lláh ni al
  Báb; la de ‘Abdu'l-Bahá es una fotografía histórica, que sí se usa. El
  crédito va al pie de la pantalla pública (`PHOTO_CREDIT`).
- **Compartir** (`/ensenanza/compartir`, `ShareQr.tsx`): un QR grande por
  vez, fondo blanco pleno, toque para pantalla completa, "Enviar por
  WhatsApp" con el share nativo. Cuatro: el folleto con `?c=<localidad>`
  (prefija la comunidad del contacto), bahai.uy, bahai.org, y **la app por
  el link de invitación para Amigos de la Fe de la comunidad de quien lo
  muestra** (047): quien lo abre queda incorporado solo y la Asamblea
  recibe el aviso de alguien nuevo. Ese token lo lee `getFriendsInvitePath()`
  con service-role porque la RLS de `locality_invites` solo deja leer a la
  Asamblea y acá lo comparte cualquier creyente; el de creyentes NO se
  expone por ahí.
- **Contacto** (`contact_requests`, 080): nombre, teléfono, correo y
  mensaje. Público desde el folleto (la persona elige la comunidad; la
  Nacional aparece como "Otra ciudad del Uruguay") y desde el hub con el
  teléfono prestado (`/ensenanza/contacto`, comunidad fija, `created_by`).
  **No hay policy de insert**: escribe el servidor con service-role tras
  validar (`lib/contact-requests.ts`; honeypot `website`). Lo lee y atiende
  quien tiene `can_respond_chat` en esa comunidad —le llega el push al
  enviarse (`getChatAdminIds`)— en Comunicación → Contactos
  (`/admin/contactos`: por atender / atendidos, nota "cómo siguió", link a
  WhatsApp, eliminar con confirmación) y como tarjeta del Inicio del panel.

⚠️ Hasta que corra la 080, el formulario devuelve "falta aplicar la
migración 080" y la bandeja lo avisa; el folleto y los QR andan igual.

## Traspaso, Manual y aviso mensual de cierre (sin migración, 2026-09-30)

Tres piezas para el tesorero que entra, pedidas cuando el usuario dejó el
cargo:

- **Acta de traspaso** (`/admin/tesoreria/traspaso`, PDF en
  `/admin/tesoreria/traspaso/pdf?fecha=&entrega=&recibe=&testigo=&notas=`,
  `components/treasury/HandoverActPdf.tsx`, datos en
  `lib/treasury-handover.ts`): la foto del libro AL DÍA del acta —saldos
  por cuenta y moneda sin anulados, efectivo de las cajas con su último
  arqueo, hasta qué mes está cerrado y cuáles quedan abiertos, serie de
  recibos, auditoría pendiente, conciliación del mes anterior, última
  publicación—, una lista de lo que se entrega con casilleros para tildar
  a mano (legajo, libro de tapas duras, comprobantes, accesos al BROU /
  Prex / Mercado Pago / DGI / BPS, firma, permisos), observaciones y tres
  firmas (entrega, recibe, testigo). Nada se guarda: el papel firmado es
  el documento y la app lo regenera igual para la misma fecha si los
  meses están cerrados. La pantalla muestra la misma foto antes de
  generar y avisa si hay meses abiertos, cajas sin arqueo o hallazgos
  graves. El route está en `outputFileTracingIncludes` (pdfkit).
- **Manual del tesorero** (`/admin/tesoreria/manual`): once secciones
  con índice —**el espíritu de la Tesorería** primero (cinco principios
  con trece pasajes en `lib/treasury-quotes.ts`, copiados TEXTUALMENTE de
  la recopilación «Los Fondos y las contribuciones bahá'ís» del
  Departamento de Investigación de la Casa Universal de Justicia,
  traducción del Panel 2021, que está en `corpus_chunks`; se verificó por
  script que cada texto es subcadena exacta del corpus. ⚠️ Ninguna cita se
  escribe de memoria: se toma del corpus con su referencia, y las cartas
  escritas en nombre de Shoghi Effendi se atribuyen así), antes de empezar, cinco palabras (glosario), cómo se mueve
  la plata, el ciclo del mes (seis etapas, compromisos incluidos), las
  cajas chicas, quién ve qué, visitas y enseñanza sobre el Fondo, la
  agenda del año (`AGENDA`: mensual, cada Fiesta, la **carta semestral a
  la comunidad en marzo y octubre** con estado del Fondo, necesidades y
  agradecimiento, el 17/4, Riḍván, legajo y acta), las pantallas una por
  una, el traspaso—. La carta semestral es costumbre de la Asamblea, no
  dato: en marzo y octubre el tablero la recuerda (`letterItem`, clave
  `carta:<mes>`, ocultable), la Guía la agrega como paso manual, y el
  1.º de esos meses sale un push a quien tiene el tag
  (`sendSemiannualLetterReminders`, cron de la mañana). Los textos salen de
  `lib/treasury-help.ts` (`SCREEN_INDEX` con los campos agrupados por
  pantalla vía `FIELD_SCREEN`); si se agrega una pantalla o un campo con
  ayuda hay que sumarlo a esos dos índices o el manual no lo lista. Los
  cuatro dibujos son SVG inline en `components/treasury/ManualFigures.tsx`
  (`currentColor`, sin librerías; el rojo es el único color con
  significado: el camino prohibido de "no compensar"). Se revisaron a ojo
  renderizándolos a HTML estático con `renderToStaticMarkup` y sirviéndolos
  en localhost, porque el panel exige sesión. Botón de imprimir
  (`components/admin/PrintButton.tsx`) con CSS que oculta el shell.
- **Aviso mensual de cierre** (`sendMonthCloseReminders`,
  `lib/reminders.ts`, colgado de `/api/cron/manana`): el día 5, a quien
  tiene el tag de Tesorería en cada comunidad con libro, si el mes
  anterior no está cerrado. Solo ese día (el cron es diario, sin marca de
  enviado): si el cron falla el 5, no hay reintento, que es aceptable
  porque el tablero lo dice igual al abrir.

## Aportes por Mercado Pago (migración 079)

Pedido el 2026-10-17. El creyente aporta desde la app con el monto que
desea y el aporte entra SOLO al libro. Decidido con el usuario: solo
bahá'ís (`requireBahai()`, igual que toda la Tesorería), **fondos
dinámicos** marcados por el tesorero en el Catálogo (casilla "Se puede
aportar desde la app", `treasury_funds.online_contributions`; la 079 marca
solo el Local), el compromiso mensual a un toque como monto sugerido, y la
regla ya acordada para Mercado Pago: **aporte por el BRUTO + gasto aparte
por comisión y retención** (bruto − `net_received_amount`).

- **Cada comunidad cobra en su cuenta.** Credenciales y rubros en
  `treasury_mp_settings`, tabla **sin policies**: la leen y escriben solo
  funciones de servidor con service-role, después de chequear el tag. El
  access token no vuelve al navegador. Pantalla en Tesorería → Ajustes →
  Mercado Pago (`/admin/tesoreria/mercadopago`), con la cuenta del libro,
  el rubro del aporte y el de la comisión, y los últimos intentos.
- **El recorrido** (`lib/treasury-online.ts`, cliente sin SDK en
  `lib/mercadopago.ts`): `/tesoreria/aportar` → `startOnlineContribution()`
  guarda el intento (`treasury_online_contributions`) y crea la preferencia
  de Checkout Pro con el id del intento como `external_reference` y
  `notification_url` = `/api/mercadopago/webhook?loc=<localidad>` → la
  persona paga → el webhook Y la vuelta a `/tesoreria/aportar/gracias`
  terminan los dos en `applyPayment()`. ⚠️ **Del aviso solo se usa el
  número de pago**: estado, monto y referencia se consultan a la API con el
  token de la comunidad, así un aviso falsificado no puede registrar nada.
  La firma (`x-signature`) se verifica solo si se cargó la clave de
  Webhooks; sin ella funciona igual.
- **No se registra dos veces**: `mp_payment_id` único y el intento se
  "toma" (`claimed_at`, vence a los 5 min) antes de escribir. Si el monto
  cobrado no coincide con el pedido, no se registra y se avisa al tesorero.
- **El asiento** usa `resolveContributorForProfile()` con la localidad
  explícita (con service-role la RLS no acota), recibo de
  `next_receipt_number()` con reintento, `created_by` NULL y "pago N.º" en
  el detalle. Queda **sin emitir**: el tesorero lo revisa y lo emite como
  cualquier otro (el tablero lo muestra). Mes cerrado → fecha de hoy y la
  original en el detalle. Push al creyente con su recibo y al tesorero.
- **Devoluciones**: el libro NO se corrige solo. El intento pasa a
  "devuelto" y el tesorero recibe un push para anular o revertir (054).
- Pagos pendientes (Abitab/RedPagos) se registran recién al acreditarse.
  Mercado Pago cobra solo en pesos: un compromiso en dólares no se propone.
- Probar con credenciales `TEST-…` (la pantalla avisa "modo prueba"): los
  pagos de prueba SÍ entran al libro y hay que borrarlos después.
  `MP_PUBLIC_URL` (opcional) fuerza la URL pública de los avisos; si no,
  sale del host del request.

⚠️ Hasta que corra la 079, la pantalla avisa y no guarda, y la comunidad
no ve el botón (`getOnlineOffer` cae a "no disponible").

## Contribuyentes (migración 075)

Tesorería → Contribuyentes (`/admin/tesoreria/contribuyentes`, bloque
Ajustes). El padrón de quienes aportan se llenó por tres caminos que no se
hablaban (planilla importada, buscador del libro, a mano) y quedó con
dobles ("Carlos Cardona", "Sr Carlos Cardona", "Sr. Carlos Cardona") y con
fichas sin `profile_id`, que es lo que deja aportes invisibles en "Mis
aportes" y personas en "no se puede saber" de Compromisos. La pantalla
(`lib/treasury-contributors.ts`) lista cada ficha con sus aportes, a qué
creyente apunta, y dos sugerencias calculadas —un creyente de la app cuyo
nombre se parece (solo si es uno solo y no está vinculado a otra ficha) y
otras fichas que parecen la misma persona (`namesLookAlike`: mismo nombre
normalizado, o dos palabras en común)—. Filtros: Activos · Sin vincular ·
Posibles dobles · Inactivos. Acciones: Vincular/desvincular, Fusionar,
Editar (nombre y tipo), Eliminar si nunca se usó / Desactivar si sí.

⚠️ **Fusionar mueve asientos de meses cerrados y con recibo emitido**, y
eso está bien: no cambia el hecho contable (fecha, monto, cuenta, fondo,
recibo), solo a qué ficha del padrón apunta, y las dos fichas son la
misma persona. Va por la RPC `merge_contributors(source, target)`
(security definer), que pone la GUC `app.merge_contributor` con la ficha
origen; el guardián de la 054 (reescrito en la 075) deja pasar un UPDATE
solo si lo único que cambió es `contributor_id` desde esa ficha. Todo lo
demás sigue congelado. La que queda hereda el perfil si no tenía; dos
fichas apuntando a creyentes distintos no se fusionan hasta desvincular
una. No se puede deshacer.

⚠️ Hasta que corra la 075, todo funciona menos Fusionar ("falta aplicar
la migración 075").

## Cajas chicas (migración 074)

Pedido el 2026-09-29: la Secretaría y los coordinadores de instituto van
a manejar efectivo, y hasta acá la caja chica era una cuenta más del
catálogo que solo podía tocar quien tiene el tag de Tesorería. Decidido
con el usuario: **fondo fijo** ("imprest", lo que un auditor espera),
**los gastos del responsable entran al libro recién al aprobar la
rendición** (el libro lo sigue escribiendo solo el tesorero), **rendición
mensual y además cuando haga falta**, y la regla de **"no compensar"**:
los aportes en efectivo se depositan íntegros y la caja gasta solo lo que
se le repone. ⚠️ Es un CONSEJO, no una regla (2026-09-30): el flujo
real es que el efectivo de la Fiesta entra a la caja del tesorero y se
gasta desde ahí, que es más sencillo aunque ningún extracto lo verifique;
la app lo recomienda con una regla de auditoría leve (CAJA_RECAUDA_Y_GASTA)
y lo explica en la pantalla y en el manual, sin bloquear nada. El dibujo
del manual muestra ese flujo real con el paso por Prex punteado en dorado.

- **Modelo** (`lib/treasury-cash.ts`, server-only): `treasury_cash_boxes`
  cuelga de una cuenta del catálogo (el saldo sigue saliendo del libro
  como el de cualquier cuenta) y suma responsable, fondo fijo por moneda
  (`fixed_uyu`/`fixed_usd`), cuenta de origen y fondo por defecto.
  `treasury_cash_reports` es la rendición (`borrador → enviada →
  aprobada`, o `devuelta`; una sola abierta por caja, índice parcial),
  con el arqueo declarado al enviar (`counted_*`) contra lo esperado
  (`expected_*` = saldo del libro − gastos de la rendición, congelado al
  enviar). `treasury_cash_lines` son los gastos, con el comprobante en
  el bucket `treasury-receipts` bajo `<locality>/caja/<box>/` (policies
  nuevas para el responsable sobre esa carpeta). `treasury_cash_counts`
  son los arqueos del tesorero. `cash_box_balance(box)` (definer) le da
  al responsable el saldo de SU cuenta sin abrirle `treasury_entries`.
- **El responsable no tiene el tag.** La RLS le deja leer su caja, sus
  rendiciones y escribir líneas mientras la rendición esté en borrador o
  devuelta (`is_cash_box_holder()`). "Mi caja chica" (`/caja`, entrada
  desde `/perfil` solo si es responsable) compara lo que "debería haber"
  y deja cargar gastos con foto (comprimida en el cliente, `line-form.tsx`)
  y rendir. Al asignarlo le llega un push; al enviar, les llega a quienes
  atienden Tesorería en la comunidad de la caja.
- **Aprobar** (`reviewCashReportAction`, `cajas/actions.ts`) convierte
  cada línea en un asiento en la cuenta de la caja (gasto, rubro de la
  línea, fondo del rubro o de la caja) + una fila de `treasury_attachments`
  apuntando al MISMO archivo, y carga la reposición como transferencia
  (dos patas por moneda) desde la cuenta de origen con el rubro elegido.
  ⚠️ No hay transacción: el orden es asientos → adjuntos → `entry_id` en
  la línea → reposición → cerrar la rendición, y un reintento saltea las
  líneas que ya tienen `entry_id`. Un gasto fechado en un mes cerrado
  entra con la fecha de hoy y la original en el detalle (054). Devolver
  exige nota.
- **Arqueo** (`saveCashCountAction`): lo contado contra lo esperado (que
  descuenta los gastos de rendiciones abiertas, para no gritar un
  faltante que no es). Si no cuadra, la pantalla ofrece "Registrar el
  ajuste" que abre el Libro prellenado (`?cuenta=&moneda=&tipo=&monto=&detalle=`,
  el `prefill` de `EntryForm` ganó cuenta, moneda y tipo).
- **Dónde se ve**: Tesorería → Cajas chicas (bloque Cada mes) · tablero
  del Inicio (rendiciones por revisar, cajas sin arqueo en 35 días) ·
  Guía del mes (paso antes de cerrar) · auditoría, grupo I:
  `CAJA_SIN_ARQUEO`, `CAJA_SOBRE_FONDO_FIJO`, `RENDICION_SIN_REVISAR`,
  `CAJA_RECAUDA_Y_GASTA` (esta última es la de "no compensar", baja) ·
  la publicación (066) suma `snapshot.cashBoxes` y `PublishedTreasury`
  muestra a la comunidad cada caja con su fondo fijo y si el último arqueo
  cuadró, sin nombres.
- **Ayuda en el lugar**: `components/HelpTip.tsx`, un "?" que abre una
  explicación corta (toque, no hover). Pedido para el próximo tesorero.
  Los textos viven en UN archivo, `lib/treasury-help.ts` (`screens` y
  `fields`), y llegan por dos props: `help` en `PageHeader` (todas las
  pantallas de Tesorería y el Registro de informes) y `help` en `Field`
  (los campos que confunden: cuenta, fondo, rubro, recibo, seudónimo,
  destinatario del informe, "se mide por" de las metas, firma…). Si
  agregás una pantalla o un campo de Tesorería, el texto va ahí y no
  escrito en la pantalla.

⚠️ Hasta que corra la 074, la pantalla avisa y no crea cajas; el tablero,
la guía, la auditoría y la publicación la ignoran (todas detectan el
esquema faltante); `/caja` dice que falta la migración.

## Tesorería para el tesorero que entra (072 y 073)

Pedido el 2026-09-29: el usuario deja de ser tesorero en un mes y medio y
quiere que la Tesorería quede terminada y simple para quien sigue. Seis
piezas, todas leyendo tablas que ya existían:

- **El tablero** (`lib/treasury-attention.ts`, `components/admin/TreasuryAttention.tsx`):
  para quien tiene el tag, el Inicio del panel arranca con tarjetas
  grandes que responden las preguntas del ciclo del mes: qué mes falta
  cerrar y hace cuánto (054), qué quedó sin resolver de la última
  auditoría (059; la tarjeta reaparece con cada corrida nueva), si el
  extracto del mes pasado está conciliado por cuenta (061), si el estado
  del Fondo es posterior a la última Fiesta (066; en la Nacional, más de
  35 días), recibos con número y sin emitir, y pasado el 10 el informe de
  compromisos (063). Cada fuente falla a "nada que mostrar". **Ocultar**
  es por persona en `admin_attention_dismissals` (072), con la clave
  llevando el período o el objeto adentro (`cierre:2026-08`,
  `auditoria:<id>`): ocultar agosto no oculta setiembre. Las ocultas
  vuelven desde "N tarjetas ocultas · mostrar" (`?ocultas=1`). Hasta la
  072 se ven todas y no se ocultan.
- **Vigencia en la composición** (073): `assembly_members.since/until`.
  El nombre del recibo (060) elegía al Tesorero/a del ejercicio, y había
  uno solo por ejercicio: cargar al nuevo en noviembre reimprimía con su
  nombre los recibos de abril. Ahora `receipt_signer_name` toma al
  Tesorero/a cuyo tramo contiene la fecha del asiento; los índices únicos
  (posición, cargo) acotan solo las filas en funciones (`until is null`).
  En el editor, **"Reemplazar"** pide la fecha: quien se va queda en
  "Cambios durante el ejercicio" con su "hasta" (filas `former_*` del
  form), la fila queda para el nuevo con `since` y el mismo cargo.
  `officerOf()`, la precarga del ejercicio siguiente y la auditoría usan
  `currentMembers()`. El editor avisa si quien dejó de ser Tesorero/a
  conserva el tag.
- **Guía del mes** (`/admin/tesoreria/guia`, `lib/treasury-guide.ts`):
  nueve pasos del ciclo para el mes ANTERIOR al de hoy (cargar, recibos,
  conciliar, auditar, cerrar, Libro de Caja, publicar, informe interno,
  compromisos), con por qué, cómo, link y estado derivado ("hecho" solo
  cuando la base lo prueba; lo que la app no puede verificar es "a tu
  criterio"). Abajo, los cinco pasos del traspaso (`HANDOVER_STEPS`).
- **Legajo para el auditor** (`/admin/tesoreria/legajo`,
  `lib/treasury-dossier.ts`): un ZIP con 00-LEEME (totales, saldos,
  avisos) · 01-libro (movimientos.csv CON nombres, catálogo, saldos) ·
  02-libro-de-caja (un PDF por mes + cierres.csv) · 03-recibos (la serie,
  anulados, huecos en avisos) · 04-comprobantes (archivos del bucket por
  mes y movimiento + índice + gastos sin comprobante) · 05-extractos
  (originales + importaciones + conciliación por mes) · 06-auditoria
  (hallazgos con su despacho) · 07-informes · 08-asamblea (ficha,
  composición con vigencias, estatutos). ⚠️ **El servidor no arma el
  ZIP**: devuelve un manifiesto (`/legajo/manifest?from=&to=`, JSON con
  los CSV ya hechos y URL firmadas de una hora para lo que vive en
  buckets) y el navegador baja de a cuatro y comprime con **jszip**; una
  función de Vercel no puede devolver más de 4,5 MB y los comprobantes lo
  pasan. Lo que no baja queda en ERRORES.txt dentro del ZIP. El Libro de
  Caja en PDF es `components/treasury/CashBookPdf.tsx` (react-pdf,
  Helvetica, mismo `buildCashbook` que la hoja) servido por
  `/admin/libro-caja/[month]/pdf`; ese route está en
  `outputFileTracingIncludes` por las fuentes estándar de pdfkit. Tope de
  tres años por legajo.
- **Aviso al creyente**: al dar de alta un aporte cuyo contribuyente tiene
  `profile_id`, push "Se registró tu aporte · monto · Recibo N.º" que
  abre su copia del recibo. Solo alta, nunca al propio tesorero, y un push
  que falla no toca el asiento (`notifyContributionRegistered` en
  `libro/actions.ts`).
- **Alta prellenada desde el chat**: "Registrar en el libro" abre
  `/admin/tesoreria/libro?creyente=<id>` (también `detalle` y `monto`);
  el Libro pasa `prefill` a `EntryForm` con el creyente como perfil
  (usa o crea su contribuyente vinculado) y en el teléfono abre el
  formulario. El vínculo mensaje↔asiento sigue pendiente.

## El estado del Fondo: calcular y compartir (migración 066)

Pedido el 2026-09-24. Lo que la comunidad veía de la Tesorería salía de
cuatro lugares que podían decir cosas distintas: el tablero de
`/tesoreria` (en vivo desde el libro), el "Informe mensual" y la imagen
para WhatsApp (tabla vieja `treasury`, a mano), y las cifras de la Fiesta
(tres campos del formulario de la Fiesta, a mano). Se charló calcularlo
todo en vivo y el usuario prefirió lo contrario: **una cifra oficial,
dicha por el tesorero y con fecha**, que no se recalcula sola.

- **Tesorería → Publicar** (`/admin/tesoreria/publicar`, tag
  `can_manage_treasury`) es el ÚNICO lugar donde se arma. **Calcular**
  guarda un borrador (`treasury_publications`, uno por comunidad por
  índice único parcial; calcular de nuevo lo reemplaza) y lo muestra con
  el MISMO componente que ve la comunidad (`PublishedTreasury`), así la
  vista previa no puede diferir. **Compartir** publica ESA fila: si entre
  un paso y el otro entra un movimiento, sale lo que se revisó. Casilla
  opcional para avisar por push a los creyentes (no a los Amigos de la Fe).
- **El corte**: hasta hoy, hasta el fin del último mes bahá'í terminado
  (`lastClosedMonthEnd()`, el atajo "para la Fiesta") u otra fecha.
- **La foto** (`snapshot`, tipos en `lib/treasury-publication-content.ts`)
  trae el mes bahá'í que contiene el corte (ingresos, egresos y aportes
  por moneda, sin transferencias ni aperturas) y el `ProgressData` entero
  del ejercicio, saldos por fondo incluidos, con los nombres ya resueltos.
  Sale de `computePublicationSnapshot()` (`lib/treasury-publications.ts`)
  con la MISMA `treasury_progress()` de siempre: una llamada para el
  ejercicio y otra con el rango del mes. Sin nombres de contribuyentes.
- **Quién la lee**: `/tesoreria` y, cuando no hay informe del mes, la
  Fiesta (`/fiestas/[id]`, el deck y el folleto de `/programa/[id]`; ver
  "Programa de la Fiesta"), y nada más. Ninguna pantalla de la comunidad llama
  a `treasury_progress()` directo; si agregás una, que lea la publicación.
  El tablero del panel (`/admin/tesoreria/progreso`) SÍ sigue en vivo: el
  tesorero necesita ver el libro al día.
- **La Fiesta se queda con la foto vigente al iniciarla**
  (`getPublicationForFeast()`: la última con `published_at <=
  feasts.started_at`; antes de iniciar, la última). Publicar otra al día
  siguiente no le cambia lo que se presentó. No hizo falta columna en
  `feasts`: `started_at` alcanza. Cada publicación queda como historia.
- **Lo que se jubiló**: las cifras a mano del formulario de la Fiesta (el
  action ya no las escribe —escribir null borraría las viejas—; las
  columnas siguen y las Fiestas sin foto las muestran como antes), el
  "Informe mensual" y los dos compartibles de imagen de `/tesoreria`. Los
  medios de pago ("Cómo aportar") siguen en la tabla `treasury`: son un
  dato fijo, no un cálculo.
- **El informe de Tesorería** (deck con textos y aprobación) sigue aparte,
  y desde el 2026-11-03 es lo que manda en la Fiesta (ver "Programa de la
  Fiesta"); la foto de Publicar queda de respaldo.

⚠️ Hasta que corra la 066, `/tesoreria` dice "todavía no compartió el
estado del Fondo" (ya NO muestra el tablero en vivo), la Fiesta cae a las
cifras viejas y la pantalla de Publicar avisa y no guarda. Aplicar la
migración y compartir una primera vez apenas se despliegue.

## Servicio y datos de ejemplo (migración 064)

Hasta el 2026-09-24 la pestaña Servicio era una maqueta: el botón
"Ofrecerme como voluntario" no tenía acción, y como la comunidad no había
cargado necesidades, lo que se veía eran las del seed ("Tutores para
Libro 1", "Transporte para ancianos"). Del lado del panel, la lista de
voluntarios nunca pudo mostrar a nadie: hacía un embed a `profiles` por
una FK que apunta a `auth.users`.

- **Ofrecerse** es `setVolunteerAction(needId, offer)`
  (`app/(app)/servicio/actions.ts`): un toque para ofrecerse; retirarse
  pide confirmación en el lugar, porque alguien ya puede estar contando
  con esa persona. Las dos cosas avisan por push a la Asamblea de la
  localidad (`getLocalityAdminIds`) con link a la lista de voluntarios.
- **Quién se ofreció lo ven la persona y la Asamblea; la comunidad ve
  solo cuántos.** La 064 cambia la lectura de `service_volunteers`, que
  era `using (true)` (cualquiera, de cualquier localidad y sin sesión), y
  exige en el insert que la necesidad sea visible (antes se podía anotar
  a una de otra localidad sabiendo su id). El conteo sale por
  `service_volunteer_counts()`, security definer y solo con números.
  Datos en `lib/service.ts`.

⚠️ **El seed es solo para el modo demo.** `lib/data.ts` caía al seed
también cuando la consulta volvía VACÍA o fallaba, así que una comunidad
sin contenido veía actividades, comunicados, mensajes, materiales y
medios de pago inventados como si fueran suyos. Ahora con Supabase vacío
es vacío (cada pantalla tiene su estado vacío) y un error se loguea con
`dataFailure()` y se ve vacío. `getTreasury()` devuelve null y
`/tesoreria` esconde los medios de pago y el informe mensual viejos. Si
agregás una función de datos, el seed va solo detrás de
`!isSupabaseConfigured()`.

⚠️ Hasta que corra la 064 ofrecerse funciona igual (la policy de insert
es del schema inicial), pero no se muestra cuántos se ofrecieron y la
lectura sigue abierta.

## Buscador de pasajes (migración 053)

Biblioteca → Buscar (`/buscar`, para toda la comunidad, Amigos de la Fe
incluidos: el corpus es público). La persona escribe "la consulta" o
"¿qué dicen los Escritos sobre la muerte?" y recibe hasta diez pasajes
originales con su referencia, una frase de por qué cada uno viene al
caso, y arriba una orientación de dos o tres frases. El corpus son los
59 libros del Panel, los 7 libros Ruhi, los 51 mensajes de Riḍván y las
991 citas de la Lectura de hoy: ~1,8 M de palabras, ~16 500 pasajes.
Probado con veinte preguntas reales el 2026-09-08: todas con pasajes
pertinentes, 7–12 s y ~0,03 USD cada una.

**La base busca, Haiku elige.** Decidido con el usuario frente a la
alternativa de que el modelo lea todo el corpus en cada consulta (no
entra en una ventana de 200 k tokens; serían ~15 llamadas y ~2,50 USD
por búsqueda). Así queda en dos llamadas chicas a `claude-haiku-4-5`
(`lib/corpus-search.ts`, unos 0,03 USD por búsqueda):

1. `expandTerms()`: la pregunta → 6 a 14 términos con sinónimos del
   vocabulario bahá'í ("consulta" → "deliberar", "unanimidad"…). Si
   falla, se usan las palabras de contenido de la propia pregunta.
2. `search_corpus(p_query, p_limit)` en Postgres: full-text search con
   la configuración `es_unaccent` (español + unaccent, porque en el
   celular se escribe sin acentos), `ts_rank_cd`, como mucho 8 pasajes
   por documento para que un libro largo no llene solo la lista. Devuelve
   60 candidatos. Security invoker: corre con la RLS de quien pregunta.
3. `pickPassages()`: Haiku recibe los 60 numerados y devuelve NÚMEROS
   con un motivo cada uno, más la orientación. ⚠️ El texto que se muestra
   sale siempre de `corpus_chunks` por ese número; el modelo no
   transcribe ningún pasaje. Es lo que garantiza que no aparezca una cita
   inventada o retocada, que en este corpus es el error caro. La
   orientación sí es del modelo y la pantalla lo dice.

**El corpus se carga con `scripts/load-corpus.mjs`** desde los Markdown
de `C:\Claude\ComunidadBahai-materiales` (los que generan
`export-materiales-md.mjs` y `export-mensajes-md.mjs`) más
`public/citas.json`, con service-role (no hay policy de insert). Borra y
recarga por tipo. El troceado es lo que decide la calidad: pasajes de
40 a 300 palabras; un párrafo corto que empieza con "(" es la referencia
de la cita anterior y se pega al pasaje ANTERIOR (recopilaciones del
Panel); los demás cortos se pegan al siguiente; los largos se parten por
oraciones; en los Ruhi se descartan las líneas de ejercicio (preguntas
con puntos de relleno, viñetas de consigna). Si se agregan materiales o
mensajes, exportar a Markdown y volver a correr la carga.

**Tope de 40 búsquedas por persona en 24 h** (`MAX_SEARCHES_PER_DAY`,
`app/(app)/buscar/actions.ts`), contadas en `corpus_searches`, que
registra quién buscó qué, con qué términos y cuántos resultados. La
Asamblea puede leer las de su localidad (RLS) para ver qué busca la
gente; todavía no hay pantalla para eso.

⚠️ Hasta que corra la 053, buscar devuelve "falta aplicar la migración
053" y el resto de la app no se entera. La entrada es el cuadro de
búsqueda de la Biblioteca (`components/BibliotecaSearchBox.tsx`), ARRIBA
de los segmentos Oraciones / Mensajes / Materiales en las pantallas del
hub (`/oraciones`, `/mensajes`, `/materiales` y `/buscar`): un form GET a
`/buscar?q=`, que arranca la búsqueda sola. Se probó un segmento "Buscar"
y el usuario no lo encontró; el cuadro visible en el mismo lugar siempre
fue lo pedido.

**Oraciones es la entrada de la Biblioteca** (2026-09-24): primer
segmento y destino de la pestaña. Antes vivía en la Biblioteca solo para
iluminar la pestaña, sin segmento, y se llegaba únicamente desde
"Accesos rápidos" del Inicio. Arriba de las categorías lleva la Lectura
de hoy (`/citas?volver=oraciones`), y `/citas` también ilumina la
Biblioteca.

## Datos de la Asamblea (migración 052)

Asamblea → Datos de la Asamblea (`/admin/asamblea`): lo que la Asamblea
necesita tener a mano para un trámite y quiénes la integran. Dos
bloques en una sola pantalla, cada uno con su formulario y su action
(`app/admin/(panel)/asamblea/actions.ts`); datos en `lib/assembly.ts`.

- **La ficha legal** es `assembly_records`, una fila por localidad
  (upsert por `locality_id`): nombre registrado, RUT en DGI, N.º de
  empresa en BPS, fecha de registro, notas libres y el PDF de los
  estatutos. Es una tabla NUEVA y no columnas en `localities` a
  propósito: `localities` se lee con `using (true)` y sale de un caché
  con cliente anónimo, así que un RUT ahí quedaría legible para
  cualquiera. Acá la RLS es `is_admin` + `current_locality_id` (más el
  admin nacional), en las tres tablas.
- **Los estatutos** van al bucket PRIVADO `asamblea-docs` (paths
  `<locality_id>/estatutos/<uuid>.pdf`, policies por primera carpeta),
  mismo molde que los comprobantes de Tesorería (043): URL firmada de
  una hora emitida en el servidor al renderizar la página, nunca
  `getPublicUrl`. Subir otro reemplaza al anterior (se borra del bucket
  después del upsert, cuando la fila ya no lo nombra).
- **La composición es por ejercicio**, `assembly_terms` (localidad, año
  BE) + `assembly_members` (posición 1–9, `profile_id` opcional,
  `display_name` SIEMPRE, cargo). El ejercicio es el mismo corte que la
  Tesorería —Riḍván a Riḍván, `currentAssemblyYear()` usa
  `treasuryYearForDate`— porque la Asamblea se elige en Riḍván. El
  nombre se guarda aunque la persona esté en la app, porque la
  composición de 182 no puede cambiar porque alguien se fue o cambió su
  nombre de Google. Los cargos son Coordinador/a, Vicecoordinador/a,
  Secretario/a y Tesorero/a (`ASSEMBLY_OFFICES`, etiquetas en
  `ASSEMBLY_OFFICE_LABELS`), uno por ejercicio (índice único parcial).
  Al guardar, la lista se reescribe entera (borrar e insertar).
- **Pre-carga** (`page.tsx`): si el ejercicio pedido no tiene miembros,
  el editor arranca con la composición del ejercicio anterior más
  cercano; si no hay ninguno, con quienes hoy tienen `role='admin'` en
  la localidad. No se guarda solo: la persona revisa y guarda. Un chip
  "+ <año siguiente>" permite cargar la Asamblea nueva antes de Riḍván.
- **Es informativa.** Decidido con el usuario: los permisos siguen
  saliendo de los tags de `profiles` y la firma del recibo sigue
  deduciendo al tesorero de `can_manage_treasury`. El editor
  (`members-editor.tsx`) solo AVISA si el Tesorero/a declarado no tiene
  el tag de Tesorería, si el Secretario/a no atiende el chat, o si un
  miembro no tiene rol de Asamblea en la app. Tampoco la ve la
  comunidad: todo queda dentro del panel.

⚠️ Hasta que corra la 052, la pantalla muestra el aviso de migración
pendiente, deshabilita el botón de la ficha y cualquier guardado
devuelve "Falta aplicar la migración 052".

La ficha suma **domicilio fiscal** (054): va impreso en cada recibo y en
el encabezado de la Memoria y Balance anual, junto al nombre registrado y
el RUT.

⚠️ **El PDF de los estatutos se sube desde el navegador, no dentro del
formulario** (`record-form.tsx`, cliente). En Vercel una petición a una
función no puede pasar de **4,5 MB**, y los estatutos de Montevideo pesan
4,6 MB: con el archivo dentro del form la petición se rechazaba antes de
llegar al server action y la ficha ENTERA —RUT, BPS, todo— se perdía sin
toast ni error visible (detectado el 2026-09-12). El navegador sube al
bucket con la RLS de 052 y al action llega solo `statutes_path`, que se
vuelve a verificar contra `<locality_id>/estatutos/`. Regla general para
cualquier upload nuevo: si el archivo puede pasar de 4 MB, va directo a
Storage desde el cliente, nunca por el server action.

## Encuestas (migración 051)

Por debajo, la encuesta es **un comunicado con una pregunta**: la misma
fila de `messages` más `message_polls`. Se ve como parte de la tarjeta
en `/comunicados` (`PollBlock`) y hereda todo lo del comunicado: la
audiencia (una encuesta en un comunicado "solo creyentes" es solo para
creyentes, por la RLS de `messages`), el push al publicar ("La Asamblea
pregunta: …"), el "visto" de la 048 y el informe de lectura. Una pregunta
por comunicado, de 2 a 10 opciones, "varias opciones" sí/no, "anónima"
sí/no, cierre por fecha (fin del día civil de Montevideo) o a mano.

Para quien la arma, en cambio, es otra cosa, y por eso tiene **su propia
pantalla** en Comunicación → Encuestas (`/admin/encuestas`): lista de
preguntas con estado y participación, alta pensada desde la pregunta
(`EncuestaForm`: el título del comunicado ES la pregunta, la fecha es
hoy, un texto de acompañamiento opcional y quién vota), resultados en
`/admin/encuestas/[id]` y edición en `/editar`. La tarjeta de
Comunicados conserva "Pregunta para votar" (`PollFields`) para quien
quiere agregar una pregunta a un comunicado largo. Los dos formularios
comparten `PollFields` y `savePoll()` (`lib/polls-admin.ts`, fuera de
los actions porque un módulo "use server" solo exporta actions). Cuando
el título es igual a la pregunta, `PollBlock` no la repite
(`hideQuestion`).

Tres reglas de producto, decididas con el usuario, y cómo se sostienen:

- **Se vota una sola vez y no se cambia.** Lo único que escribe un voto
  es la RPC `cast_vote(poll_id, option_ids[])`, security definer: no hay
  policy de insert en `poll_votes` ni en `poll_participants`. La función
  comprueba que la persona pueda leer la encuesta (`can_read_poll`, que
  repite la regla de `messages_select_scope` porque la RLS no corre
  adentro de un definer), que esté abierta, que las opciones sean de esa
  encuesta y las que corresponden, y anota la participación; la PK de
  `poll_participants` es el candado contra el doble voto. Votar cuenta
  como haber visto el comunicado. En la tarjeta no se vota al toque: se
  elige y se confirma con "Votar", porque un roce no puede ser un voto
  irreversible.
- **El anonimato es una garantía del modelo, no una policy.** En una
  encuesta anónima `poll_votes.profile_id` va NULL y la fila no lleva
  hora (para que no se cruce con `voted_at`); quién votó queda solo en
  `poll_participants`, sin qué. No existe la fila que una persona y
  opción, así que nadie —ni con acceso directo a la base— la reconstruye.
  El precio: la persona no puede ver después qué eligió; la tarjeta lo
  recuerda solo en ese dispositivo (`localStorage`, `cb-poll-<id>`) para
  resaltarlo. En el informe de una anónima tampoco se lista quién falta
  votar: con pocas personas, saber quién votó ya dice mucho.
- **Los totales los ve todo el que puede leer el comunicado; los
  nombres, solo la Asamblea.** Los totales salen por `poll_results()`
  (definer, solo números) y se muestran a quien ya votó o a todos al
  cierre; antes de votar se ve solo cuántos votaron, para no arrastrar.
  "Quién votó qué" lo lee la Asamblea de `poll_votes` con la RLS de
  admin, y solo existe en encuestas no anónimas.

Con votos emitidos, la pregunta y las opciones quedan **congeladas** en
el formulario (se muestran de solo lectura y no viajan; `savePoll()` en
`actions.ts` solo toca `closes_at`). Sin votos se reescriben enteras
(las opciones se borran y se insertan) y desmarcar la casilla borra la
encuesta. El informe (`PollReportSection`, dentro de
`/admin/comunicados/[id]/lectura`) muestra barras por opción con
porcentaje sobre quienes votaron (en múltiple no suman 100),
participación sobre la audiencia del comunicado, y las dos listas con
nombre si no es anónima; se refresca solo con Realtime (`poll_votes` en
la publicación, mismo `ReadReportRefresher`). La tabla de
`/admin/comunicados` agrega "Encuesta: votaron N" bajo la barra de
lectura.

De paso quedó el **deep link del push**: el aviso de un comunicado nuevo
abre el comunicado en su pantalla (`/comunicados/<id>`, desde el
2026-10-11; antes `/comunicados#c-<id>`, que `HashRedirect` sigue
resolviendo para los avisos ya enviados).

⚠️ Hasta que corra la 051, guardar un comunicado con pregunta avisa "la
encuesta no: falta aplicar la migración 051" (el comunicado se guarda) y
las pantallas muestran los comunicados sin encuesta.

## Navegación del panel (leer antes de agregar una pantalla al admin)

El menú lateral del panel es **una sola fuente**: `lib/admin-nav.ts`.
Pocos grupos, uno por área de trabajo de la Asamblea, que se despliegan
con sus pantallas adentro. Los sub-ítems del menú SON la navegación
interna de cada sección: no hay pestañas ni hubs de botones aparte, un
solo mecanismo. Grupos: Inicio (ítem suelto) · Asamblea (Tareas,
Reuniones, Informes de Tesorería, Datos de la Asamblea) · Comunicación (Comunicados, Encuestas, Boletín,
Chat de Secretaría) · Vida comunitaria (Calendario, Fiestas, Sugerencias,
Actividades, Servicio, Materiales, Fotos) · Creyentes (Creyentes, Uso de
la app) · Tesorería, en cuatro bloques por frecuencia de uso (2026-09-29):
Empezar (Guía del mes, Manual, Traspaso) · Todos los días (Libro, Mensajes, Conciliación) ·
Cada mes (Cajas chicas, Cierres, Auditoría, Publicar, Compromisos) · El ejercicio
(Presupuesto y metas, Progreso, Informes, Legajo para el auditor) · Ajustes
(Catálogo, Contribuyentes, Recibo y medios de pago, Importar) · Admin Nacional. El bloque
es `section` en la hoja: el Sidebar dibuja el título cuando cambia; no
se pliega ni tiene ruta. "Presupuesto y metas" es un ítem con dos
pantallas (/metas es subpantalla, prende por `match`); "Recibo y medios
de pago" absorbió a "Cómo aportar" (/aportar redirige) y con eso de la
tabla `treasury` vieja solo queda `methods`. El "Registro de informes"
del grupo Asamblea se llamaba "Informes de Tesorería".

Tres reglas de comportamiento (`components/admin/Sidebar.tsx`):

- **El grupo de la pantalla actual está siempre abierto.** Se puede
  cerrar a mano, pero al navegar a otra pantalla suya vuelve a abrirse.
  El grupo activo lo decide `activeLeaf()`: la coincidencia de prefijo
  MÁS LARGA entre las hojas visibles, con `match` para rutas que prenden
  otra hoja (el recibo prende "Libro") y `exact` para las que son prefijo
  de otras (`/admin/nacional`).
- **Los demás arrancan cerrados**, se abren tocando el título, pueden
  quedar varios abiertos (sin acordeón) y lo abierto se recuerda por
  dispositivo en `localStorage` (`cb-admin-nav-open`). El servidor
  renderiza con solo el grupo activo abierto; los recordados se suman al
  montar.
- **El título del grupo no navega**, solo despliega. Un ícono por grupo,
  no por pantalla (`GROUP_ICONS`).

Los permisos siguen en `canSee()`: Tesorería con `can_manage_treasury`,
Chat con `can_respond_chat`, Nacional con `is_national_admin`; un
ayudante (088) ve solo las hojas con el `perm` que le encargaron. Un
grupo sin hijos visibles no se muestra.

Para agregar una pantalla: una hoja en `ADMIN_NAV`, y en la página
`<PageHeader eyebrow="<nombre del grupo>" ...>`. El **eyebrow es siempre
el nombre del grupo del menú** (o "Tesorería · Presupuesto" para un
detalle), para que la persona sepa dónde está parada. Las subpantallas
(nuevo, editar, detalle) llevan `back={{ href, label }}`, que dibuja el
link "← Sección" arriba del eyebrow y reemplaza a los botones "Volver"
sueltos: uno solo, siempre en el mismo lugar. Las cancelaciones de los
formularios siguen siendo del formulario.

`/admin/tesoreria` redirige al Libro. El formulario viejo de la tabla
`treasury` (medios de pago y cifra a mano) quedó en
`/admin/tesoreria/aportar` como "Cómo aportar" hasta que se jubile.

**El Inicio del panel es un tablero de ATENCIÓN**, no de totales
(`app/admin/(panel)/page.tsx`, datos en `lib/admin-attention.ts`). Cada
tarjeta responde a una pregunta que la Asamblea se hace al abrir el
panel: tareas pendientes (con vencidas en rojo y "vencen esta semana"),
chats sin responder de los canales que la persona atiende
(`getChatDuty`), la próxima Fiesta **sin importar su estado** (la que
está en borrador es justamente la que pide atención; la fecha es la
víspera de la oficial), la agenda de los próximos 7 días (eventos,
Fiestas y Días Sagrados, vía `getUnifiedCalendarItems`), el último
comunicado con su barra de lectura, quién falta cargar la disponibilidad
(con nombres: `getAvailabilityFillStats` devuelve `missing`) y el alcance
del push. El tono de cada tarjeta lo decide el dato (verde en orden,
ámbar por hacer, rojo vencido). Los contadores de "cuántas actividades /
materiales / eventos hay" se sacaron a propósito: no llevan a ninguna
acción. Si agregás una tarjeta, que responda una pregunta y que su
consulta falle a un valor neutro (el Inicio no puede romperse porque una
tabla no exista todavía).

## "Voy" en la Fiesta y su recordatorio (migración 065)

Decidido con el usuario el 2026-09-24, con cuatro reglas: **solo "Voy"**
(sin "No puedo"; se puede deshacer si fue un error), **quién va lo ve solo
la Asamblea** —el creyente ve su propia respuesta, ni siquiera el
total—, **se confirma mientras la Fiesta está publicada y no iniciada**,
y **el día de la celebración sale un recordatorio a toda la comunidad de
creyentes**, confirmada o no (el aviso es la invitación).

- **`feast_rsvps`**, una fila por (Fiesta, persona) con `location_id`
  opcional: una Fiesta puede tener varios lugares y con más de uno la
  persona elige adónde (`RsvpBlock`, `app/(app)/fiestas/[id]/`). La RLS
  lo sostiene todo: escribe solo quien es creyente, sobre su fila, en
  una Fiesta `published` que puede ver y con un lugar de esa Fiesta; al
  iniciar la Fiesta la lista queda congelada. Lee la persona y la
  Asamblea de la localidad. Datos en `lib/feast-rsvps.ts`.
- **La Asamblea ve "Quiénes van"** en `/admin/fiestas/[id]`, arriba del
  formulario, agrupado por lugar.
- **El recordatorio** es `sendFeastDayReminders()` (`lib/reminders.ts`),
  colgado del cron de la mañana (8:00), sin gastar un cron más. "El día"
  sale de `feastCelebration()` (`lib/feast-schedule.ts`): la fecha del
  primer lugar cargado o, sin lugares, la víspera. Es la MISMA regla del
  calendario unificado, a propósito: si cada uno calculara por su cuenta,
  el aviso diría "hoy" el día que la pantalla dice "mañana".
  `feasts.reminder_sent_at` frena los reintentos. Si la Fiesta todavía no
  empezó, el aviso invita a confirmar.

**Aviso al iniciar la Fiesta** (sin migración, 2026-11-03): al pasar
de publicada a iniciada, `setFeastStatusAction` manda "Comenzó la Fiesta
de …" a los creyentes de la localidad (por membresía, sin Amigos de la Fe
ni quien la inició), con el mismo tag `feast-<id>` que el recordatorio de
la mañana, así lo reemplaza. No hay marca de enviado: "Volver a Publicada"
y reiniciar vuelve a avisar.

La 065 se aplicó el 2026-09-24. Si la tabla faltara, el bloque "Voy" no
aparece (la lectura detecta el esquema faltante) y el aviso de la Fiesta
falla en el log sin tumbar los otros dos de la mañana.

**El buscador de Comunicados** (`ComunicadosSearch`, sin migración): el
cuadro de `/comunicados` era un `<span>` con "Buscar comunicado…" y nada
detrás. Ahora filtra en el navegador al escribir —título, asunto,
extracto, texto completo y la pregunta de la encuesta—, todas las
palabras, sin acentos ni mayúsculas. Busca en el texto completo aunque
la tarjeta compacta no lo muestre. Las tarjetas que no coinciden se
esconden con `hidden`, no se desmontan.

**Cada comunicado tiene su pantalla** (`/comunicados/[id]`, sin
migración, 2026-10-11). Pedido del usuario: llegaba a la lista, tocaba
el comunicado y no abría. La lista (`ComunicadoListItem`, componente de
servidor) muestra solo imagen, fecha y chapitas, título y asunto, y toda
la tarjeta es un link; al pie, solo cuando corresponde, una línea dice
qué hay para hacer adentro —"Pide confirmar lectura" / "Lectura
confirmada", "Encuesta abierta (· votaste)" / "Encuesta cerrada", "PDF
adjunto"—, porque con la tarjeta cerrada nadie se enteraría. El
comunicado completo (`ComunicadoCard`: texto, PDF, encuesta,
"Enterado/a", ocultar el nacional) vive en la pantalla propia, con "←
Comunicados" arriba; ocultar o devolver un nacional vuelve a la lista. El
"Leer comunicado" del Inicio y el push de comunicado nuevo o encuesta
apuntan a esa pantalla. Datos por `getLocalAnnouncement(id)` (la RLS
decide si existe; si no, 404).

**Los comunicados de una actividad vencen solos** (migración 095,
2026-12-07). Campo opcional "Fecha de la actividad" en el formulario
(`messages.activity_date`, el último día si dura varios). Desde el día
siguiente —día civil de Montevideo, `isPastActivity()` en
`lib/announcement-expiry.ts`— el comunicado sale de la lista del creyente
y de la tarjeta destacada del Inicio, sea de la AEL o de la AEN. No se
borra ni cambia la RLS: se lista en "Comunicados pasados"
(`/comunicados?pasados=1`), el link directo sigue abriéndolo y el panel
lo marca "Ya no se muestra en la app". Sin fecha no vence. Sin la 095,
guardar con fecha avisa y guarda el resto; las lecturas usan `select("*")`
y el Inicio reintenta sin el filtro.

## Programa de la Fiesta (migración 050)

Lo que la Asamblea carga en `/admin/fiestas/[id]` (oraciones,
profundización, noticias, comunicado, lugares) se arma solo en dos
salidas, sin que nadie escriba un HTML a mano cada 19 días:

- **El deck** (`/programa/[id]`, `components/feast/FeastDeck.tsx`): una
  diapositiva por pantalla, fondo noche y dorado, para proyectar en la
  Fiesta. Portada (mes, significado, fecha de la víspera, lugares) ·
  programa en tres porciones · divisor I · una diapositiva por oración ·
  profundización · divisor II · una por ámbito de noticias · comunicado ·
  Tesorería · cierre III. Misma mecánica que el deck de Tesorería
  (flechas, swipe, pantalla completa, todas las diapositivas en el DOM).
  Vive fuera de los grupos `(app)` y `(panel)` porque ocupa la pantalla.
- **El folleto PDF** (`/programa/[id]/pdf`, `components/feast/FeastBooklet.tsx`):
  A5 claro, para que el creyente lo baje y siga la lectura. Se genera en
  el servidor con `@react-pdf/renderer` (Node puro, sin Chromium) y se
  sirve `inline` en pestaña nueva: en la PWA de iPhone un `attachment` no
  muestra nada, y el visor del navegador trae guardar y compartir. Sin
  fotos, a propósito: una imagen remota que falle rompería el PDF.
  ⚠️ Las TTF están en `public/fonts/` y viajan a la función por
  `outputFileTracingIncludes` (`next.config.mjs`); react-pdf va en
  `serverComponentsExternalPackages`. En ese mismo include van las
  fuentes estándar de pdfkit (`node_modules/pdfkit/js/standard-fonts`):
  pdfkit las carga con un require dinámico que el trace no sigue, y sin
  ellas la función falla en Vercel con "Cannot find module
  …/Helvetica.cjs" aunque en local ande. Si react-pdf falla en
  producción y en local no, mirar primero ahí. Los nombres de meses llevan ḥ, ẕ,
  ṭ, ʻ, que Outfit no tiene: todo lo que pueda contener un nombre
  bahá'í va en Cormorant.

Las dos salidas leen la MISMA estructura, `buildFeastProgram()`
(`lib/feast-program.ts`), que no consulta nada: recibe lo que
`loadFeastProgram()` (`lib/feast-program-server.ts`) ya trajo y decide
qué secciones tienen contenido. Tres cosas del diseño:

- **Las noticias son ítems**, no texto libre: `feast_news_items`
  (ámbito `internacional`/`nacional`/`local`, posición, etiqueta de fecha
  libre, título, cuerpo, foto opcional en el bucket `comunicados`,
  carpeta `fiestas/noticias/`). Una línea de tiempo se proyecta; un
  párrafo largo no. La 050 convirtió los textos viejos de
  `international_reports` / `national_reports` / `local_reports` en un
  ítem cada uno y dejó esas columnas en NULL; siguen existiendo pero
  nada las escribe ni las lee. La plantilla ya no carga placeholders de
  noticias.
- **Quién lo ve, y cuándo.** La RLS de `feasts` decide si la Fiesta
  existe para la persona (borrador solo Asamblea, nada para un Amigo de
  la Fe; `feast_news_items` hereda con un `exists`, igual que
  `feast_prayers`). Encima, el programa de una Fiesta publicada pero NO
  iniciada sigue siendo interno salvo para la Asamblea, que lo necesita
  antes para ensayar: `loadFeastProgram()` devuelve `not-started` y la
  página redirige a `/fiestas/[id]`. Al creyente los dos botones le
  aparecen al iniciar la Fiesta.
- **La Tesorería es el último informe para la comunidad** (2026-11-03,
  pedido del usuario: el tesorero ya arma el informe para la Fiesta y no
  tiene por qué publicar las cifras aparte). En la Fiesta del mes M se
  presenta el informe del mes que termina: `pickReportForFeast()` toma el
  informe EMITIDO con audiencia `comunidad` y `period_to` más cercano por
  debajo de la fecha oficial de M (tolerancia 45 días). Se muestran las
  cifras de su snapshot congelado —ingresos, egresos, resultado, aportes y
  saldos por fondo— y el link a `/i/<token>`. Si no hay, la foto de
  Publicar vigente al iniciar la Fiesta (066); si tampoco, las cifras a
  mano (`treasury_income` etc.). La elección es UNA función,
  `feastTreasury()` (`lib/feast-program.ts`), cargada por
  `loadFeastTreasury()` (`lib/feast-program-server.ts`), que usan la
  pantalla `/fiestas/[id]`, el deck y el folleto: las tres dicen lo mismo.
  No hay `feast_id` en los informes; la coincidencia por fecha alcanza.

De paso se arregló el borrado de filas del formulario de Fiestas: la
casilla "Eliminar al guardar" de lugares y oraciones llevaba un hidden
espejo con el mismo nombre y desalineaba los índices, así que borraba
la fila SIGUIENTE. Ahora la casilla lleva el id como valor
(`*_remove_ids[]`) y el action recibe un Set.

⚠️ Hasta que corra la 050, guardar una Fiesta avisa "las noticias no"
(el resto se guarda) y las pantallas muestran la Fiesta sin noticias.

## Uso de la app (migración 049)

Cada Asamblea quiere saber cómo usa su comunidad la app. El dato es
`usage_daily`: **una fila por (persona, día, sección) con un contador**.
No se guarda cada toque ni la hora, a propósito: el día alcanza para
regularidad y secciones y es mucho menos invasivo que un registro de
navegación. Decisiones tomadas con el usuario: granularidad por día, la
lista de personas con nombre sí va (mismo criterio que el informe de
lectura: sirve para saber a quién acompañar), y la pantalla la ve toda
la Asamblea con rol admin.

- **Quién escribe.** `UsageBeacon` (layout de `(app)`, no del panel:
  el uso del panel no es uso de la comunidad) llama a la RPC
  `record_usage(section, standalone)` cuando cambia la SECCIÓN, no la
  pantalla: `sectionForPath()` (`lib/usage-sections.ts`) mapea el primer
  segmento de la ruta a una de ~20 claves (`/mensajes/[id]` es
  "biblioteca"). También al volver la PWA al frente. Va directo del
  navegador a Supabase. La función es security definer y usa
  `auth.uid()`: no hay policy de insert, nadie anota uso ajeno. El día
  es el civil de Montevideo (mismo corte que la Lectura de hoy).
- **"Instalada"** es `profiles.pwa_installed_at`, que `record_usage`
  llena la primera vez que la app corre en `display-mode: standalone`.
  Quien instaló y nunca abrió cuenta como no instalada, que para el
  propósito es la respuesta correcta. "Con avisos" sale de
  `push_subscriptions` con service-role (la RLS solo deja ver las
  propias), igual que `getLocalityPushReach`.
- **Los agregados los hace la base**: `usage_by_section`,
  `usage_by_day`, `usage_by_person` (rango de fechas), security
  **invoker** para que la RLS de `usage_daily` acote a la localidad de
  quien pregunta. Bajar filas a la app no sirve: un año de una localidad
  grande son decenas de miles y PostgREST corta en mil.
- **Regularidad** (`regularityFor`, `lib/usage.ts`) es la proporción de
  días activos sobre los días del rango: ≥ 80 % "casi todos los días",
  ≥ 3/7 "varias veces por semana", ≥ 1/7 "una vez por semana", algo
  "alguna vez", nada "no entró en el período". El rango lo elige la
  Asamblea (`?from=&to=`, atajos de 7/30/90 días y el mes bahá'í en
  curso, tope de un año). La lista de personas va de menos a más
  activa.

⚠️ Hasta que corra la 049, `/admin/uso` muestra el aviso de migración
pendiente y el beacon loguea un warning por navegación (no rompe nada).

## Lectura de comunicados (migración 048)

La Asamblea necesita saber, por comunicado, a quién NO le llegó, para
contactarlo por otro medio. Tabla `message_reads`, una fila por
(comunicado, persona), con dos marcas que significan cosas distintas:

- **`seen_at`, automático: abrió el comunicado.** Lo marca
  `ComunicadoCard` (`components/comunicados/`) al montar en la pantalla
  propia `/comunicados/[id]`, en un efecto del cliente —no en el render
  del servidor, para que un prefetch de la ruta no cuente como
  lectura—. Hasta el 2026-10-11 los comunicados no tenían página y
  "visto" era que la tarjeta hubiera quedado 1,5 s a la vista en la
  lista (IntersectionObserver); con la pantalla propia, abrir es la
  señal honesta. Quien lee el título en la lista y no entra cuenta como
  "no vio", que es justamente a quien la Asamblea quiere llamar.
- **`confirmed_at`, explícito.** El botón "Enterado/a", que aparece solo
  si el comunicado lo pide (`messages.ask_confirmation`, checkbox del
  formulario de la Asamblea). El error caro es el falso positivo —el
  informe dice que leyó, nadie lo llama—, así que el "visto" no se
  disfraza de leído y lo importante lleva confirmación.

Tres cosas más que sostienen el diseño:

- **El badge "Nuevo" es por persona.** Ya no lo marca la Asamblea a
  mano: `isNewForReader()` (`lib/message-reads.ts`) lo muestra a quien
  no tiene fila de lectura, con tope de 30 días desde la fecha del
  comunicado para que el histórico no aparezca todo como nuevo al
  estrenar la función. La columna `is_new` sigue existiendo pero el
  formulario de comunicados dejó de escribirla (el de Mensajes de la
  Casa Universal, no).
- **"Última vez en la app"** (`profiles.last_seen_at`): `PresenceBeacon`
  en el layout de `(app)` llama a `touchLastSeenAction()` al montar y
  al volver al frente; el servidor escribe a lo sumo una vez por día
  civil, frenado por la cookie `cb_last_seen_day`. En la lista de "no
  vieron" separa a quien no entra nunca (un llamado) de quien entró
  ayer y no llegó (un recordatorio). Es columna personal, no
  privilegiada: no hay que tocar `profiles_update_self`.
- **La regla vive en la RLS.** Cada persona escribe solo su fila, y
  solo sobre un comunicado que puede leer: el `exists` de la policy de
  insert corre con la RLS de `messages` del que escribe, así que un
  Amigo de la Fe no puede marcar un comunicado "solo creyentes". Lee la
  propia persona y la Asamblea de su localidad (`is_admin` +
  `current_locality_id`). Las acciones de marcar **no revalidan rutas**
  a propósito: se disparan mientras la persona scrollea y tirar el
  caché de la pantalla en cada marca recargaría la lista bajo su dedo.

El informe: columna "Lectura" en `/admin/comunicados` (vistos de total,
barra, confirmados si se pidieron) y detalle en
`/admin/comunicados/[id]/lectura` con tres listas —confirmaron, vieron
sin confirmar, no vieron todavía— que se refresca sola con Realtime
(`ReadReportRefresher`, mismo molde que `ChatListRefresher`; la tabla
está en la publicación `supabase_realtime`). La audiencia (el
denominador) son los perfiles activos de la localidad, solo creyentes si
el comunicado es `audience='creyentes'`, igual que el push. Quien se fue
de la localidad o quedó deshabilitado no cuenta en ningún lado. Un
comunicado anterior a la 048 muestra "Sin datos" en la tabla hasta que
alguien lo vea.

Decisión de producto: **no se le avisa al creyente** que la Asamblea ve
quién leyó. Se conversó y se decidió que no hace falta en una comunidad
de este tamaño.

⚠️ Hasta que corra la 048, el formulario de comunicados falla al
guardar (`ask_confirmation` no existe) y el listado de `/comunicados`
sale sin estado de lectura (el error se loguea y se sigue). No desplegar
sin aplicar la migración antes.

## Compromisos con el Fondo (migración 063)

El compromiso mensual existe desde la migración **011**, anterior a la
multi-tenencia (021), al libro contable (040) y a la Comunidad Nacional
(056). Era una declaración suelta —nombre, monto, una casilla— que nadie
volvía a mirar. La 063 lo ata a lo que ya hay y le suma las dos cosas que
pidió el usuario: el recordatorio del 10 y el informe del mes.

Lo que arregla la migración, antes que nada:

- **No tenía `locality_id`**, y su policy de lectura era
  `has_treasury_tag(auth.uid())` a secas: con la Tesorería Nacional
  andando (058), el tesorero de CUALQUIER comunidad leía los compromisos
  de todo el país. Ahora la RLS es la del libro: tag + `current_locality_id()`,
  y a propósito **sin** `is_national_admin` (ese flag abre los nombres de
  contribuyentes de todas las localidades y acá no hace falta).
- **La PK pasó a ser (user_id, locality_id)**: quien pertenece a su AEL y
  a la Comunidad Nacional (055) puede sostener un compromiso con cada
  Fondo. El upsert va con `onConflict: "user_id,locality_id"` y la
  pantalla del creyente edita el de la comunidad que tiene puesta.
- **El monto ahora declara moneda.** Se asumía UYU en toda la app; el
  informe compara contra el libro y "nunca sumar monedas distintas"
  necesita saber cuál es cuál.

### El aviso del 10 (`sendCommitmentReminders`, `lib/reminders.ts`)

Sale a las 13:00, **colgado del cron de la Oración** (`/api/cron/oracion`):
el plan Hobby de Vercel no da para un tercer cron y "a la tarde" en la
comunidad empieza a esa hora. La función se saltea sola los demás días,
así que el cron no sabe nada del calendario.

Tres cosas que conviene no romper:

- **El chequeo es positivo.** Se saltea a quien SÍ tiene un aporte
  cargado este mes; si el tesorero todavía no lo cargó, a esa persona le
  llega el recordatorio amable igual, que es inofensivo. Al revés
  —decirle "no registramos tu aporte" a quien ya dio— sería el error
  caro, y por eso el texto **no menciona montos, saldos ni deudas**: es
  un recordatorio con una cita, no un estado de cuenta.
- **La cita es fija** desde el 2026-10-16, elegida por el usuario:
  «Cualquiera que cumpla una buena acción, Dios se lo devolverá con
  creces…» (‘Abdu'l-Bahá, `generosidad-6` de `public/citas.json`, tomada
  por id para no escribirla a mano; `COMMITMENT_QUOTE` en
  `lib/reminders.ts`). Antes rotaba por mes con `getCitaDelMes()` sobre
  `sacrificio`, `desprendimiento` y `generosidad`, y salió «Cuidad, oh
  pueblo, no sea que obréis traicioneramente…», que en un recordatorio
  amable suena a reproche. La rotación queda solo de respaldo si el id
  desapareciera del corpus.
- **`last_reminder_sent_at` frena el MES, no el día.** Si el cron se
  reintenta —o si algún día el aviso cambia de hora— nadie recibe dos
  veces el mismo recordatorio.

El permiso es **la casilla que ya existía**, `want_reminder`, con el texto
reescrito para que diga las dos cosas que habilita: la app avisa el 10 y
el tesorero puede contactar si hay un retraso. Un Amigo/a de la Fe (047) y
un perfil deshabilitado quedan afuera del envío.

### El informe del mes (`/admin/tesoreria/compromisos`)

Tesorería → Compromisos, detrás del tag `can_manage_treasury`. Responde
las dos preguntas del tesorero, y por eso la pantalla son grupos y no una
tabla: **para llamar y recordar**, **para llamar y agradecer**, **no se
puede saber**, y **aportaron sin compromiso declarado** (a esos también
hay que agradecerles, y estaban en el libro pero no acá). Selector de mes
de los últimos doce y totales por moneda arriba.

- **El vínculo es `treasury_contributors.profile_id`** (046). Un
  contribuyente suelto —escrito a mano, o importado de una planilla (062)—
  no apunta a ningún perfil, así que de esa persona el informe NO puede
  decir si aportó: sale en "no se puede saber", con el camino para
  vincularla. Contarla como "no aportó" mandaría al tesorero a llamar a
  alguien que ya dio. Esta pantalla es lo que hace visible el cuello que
  "Mis aportes" ya tenía, y da la razón para ir vinculando.
- **El mes es civil**, como los cierres (054) y los extractos (061). El
  compromiso es mensual; el ejercicio contable arranca a mitad de abril y
  acá no pinta nada.
- **Cuenta cualquier aporte de la persona a esa comunidad**, sea al Fondo
  Local, a Enseñanza o al que sea, con el desglose por fondo a la vista:
  el compromiso es con el Fondo, no con un rubro. Lo que entró en otra
  moneda se informa aparte, nunca sumado. No cuentan apertura,
  transferencia ni anulado (054).
- **El cálculo vive en `lib/treasury-commitments.ts`** y es el mismo que
  decide a quién NO mandarle el aviso del 10. Si divergen, el tesorero
  llama a alguien a quien la app ya le había dicho que estaba al día.

De paso, la lista vieja de compromisos salió de "Cómo aportar" (la
pantalla que está para jubilarse) y quedó un link a la nueva.

### El tesorero también registra compromisos (migración 077)

Pedido el 2026-09-30: mucha gente no usa la app (o no esa pantalla) y le
dice el compromiso al tesorero de palabra, que tenía que llevar una
segunda lista a mano. Ahora "Registrar un compromiso" en
`/admin/tesoreria/compromisos` (`commitment-editor.tsx`, actions en
`compromisos/actions.ts`):

- **El compromiso cuelga de un perfil, de una ficha del padrón, o de las
  dos.** La 077 le da `id` como PK, `user_id` opcional, `contributor_id`
  (único), `phone` y `created_by`; `(user_id, locality_id)` sigue único
  como CONSTRAINT (no índice parcial) porque el upsert del creyente la usa
  como `onConflict`. La persona se elige con el `ContributorPicker` del
  Libro y se resuelve con `resolveContributor()`, que salió de
  `libro/actions.ts` a `lib/treasury-contributor-resolve.ts` para que las
  dos altas no creen fichas distintas para la misma persona. Un
  compromiso con ficha siempre se mide: el informe compara contra los
  aportes de las fichas del perfil MÁS la del compromiso.
- **Si la persona está en la app, es suyo**: lo ve en `/tesoreria` con
  "Registrado por Tesorería", lo corrige o lo quita (el upsert conserva la
  moneda que puso el tesorero), le llega un push al registrarlo o al
  cambiar el monto, y el aviso del 10 si lo pidió. Si la ficha se vincula
  después a un creyente, el trigger `treasury_contributor_link_commitment`
  le pasa el compromiso (salvo que ya tuviera uno propio).
  `merge_contributors()` (075, reescrita en la 077) mueve el compromiso a
  la ficha que queda; una ficha con compromiso no se elimina.
- **Si no está en la app**, el push del 10 no existe (el cron filtra
  `user_id` no nulo). En el informe aparece con "Recordar por WhatsApp"
  (solo si pidió el recordatorio) o "Agradecer por WhatsApp" cuando
  cumplió: un `wa.me` con el mensaje ya escrito y la MISMA cita del mes
  que el push (`commitmentQuoteOfMonth()` en `lib/reminders.ts`). El
  número se normaliza a formato uruguayo en `lib/commitment-whatsapp.ts`
  ("099 123 456" → 59899123456).

⚠️ Hasta que corra la 077, la pantalla avisa y no muestra el botón de
registrar; todo lo demás anda como antes.

⚠️ Hasta que corra la 063, la pantalla avisa y sale vacía, el aviso del 10
no sale (se loguea el error y el cron de la oración sigue andando), y
guardar un compromiso desde la app falla porque `locality_id` no existe.

## Amigos de la Fe (migración 047)

La comunidad tiene dos tipos de persona: el **creyente** y el **Amigo/a
de la Fe** (`profiles.is_bahai = false`), que usa la misma app menos dos
zonas: la Tesorería (tablero, chat con el tesorero, Mis aportes,
informes, presupuesto) y la Fiesta de los 19 Días (calendario, pantalla
de Fiestas, fotos de la Fiesta, Boletín, y los comunicados marcados
"solo creyentes"). Etiquetas en `CONDITION_LABELS` (`lib/types.ts`).

Cuatro cosas que sostienen el diseño:

- **La regla vive en la RLS, no en la UI.** Helper SQL `is_bahai(uid)`,
  mismo molde que `is_admin`. Un amigo no lee una Fiesta ni un informe ni
  por API directa. La UI solo esconde lo que la base no devolvería:
  `bahaiOnly` en los segmentos de `SegmentedNav` (lee `useIsBahai()` del
  contexto de `HeaderUser`), la tarjeta Fiestas del Inicio, la leyenda
  del calendario, "Mis aportes" en el perfil. Las rutas que un amigo no
  tiene usan `requireBahai()` (`lib/auth.ts`) y redirigen al Inicio.
  Las funciones security definer (`treasury_progress`,
  `my_contributions`, `my_receipt`, `mark_chat_seen`) llevan el guard
  adentro, porque saltan la RLS.
- **`is_bahai` es una condición que asigna la Asamblea**, como un tag:
  está congelada para el propio usuario en `profiles_update_self` y la
  constraint `profiles_amigo_sin_cargos` impide que un amigo sea admin o
  tenga tags. Se asigna desde la ficha en `/admin/miembros` (desplegable
  "Condición", disabled en la propia ficha y omitido del payload, igual
  que el rol) o desde el **segundo link de invitación** por localidad
  (`locality_invites.friends_token`). Por eso `applyInviteToken()` pasó
  a escribir con service-role: el cliente del usuario ya no puede tocar
  `is_bahai`. Quien entra sin invitación es **Amigo/a de la Fe** por default desde la 070 (antes, creyente): la Asamblea recibe el aviso y lo habilita como creyente. `updateMemberAction` escribe `profiles` ANTES que la membresía cuando habilita, porque el trigger de la 055 rechaza cargos para un amigo.
- **Cada comunicado declara su audiencia** (`messages.audience`:
  `'todos'` | `'creyentes'`). El default de la **columna** es `'todos'`
  (los mensajes de la Casa Universal se insertan sin decir nada y son
  para todo el mundo); el default del **formulario** de la Asamblea es
  `'creyentes'`, porque mandarle la invitación a la Fiesta a un amigo es
  el error caro y que se pierda un aviso general es el barato. El push
  respeta lo mismo: `getLocalityMemberIds(id, { bahaiOnly })`, también
  en el Boletín (que es "solo creyentes" siempre) y en el recordatorio
  de una Fiesta cargada a mano en el calendario.
- **Lo que no se puede tapar.** Los links públicos del informe
  (`/i/<token>`) y del boletín (`/b/<token>`) no tienen login: quien
  tenga el link lo ve, amigo o no. Decidido dejarlo así.

⚠️ Hasta que corra la 047, el listado de `/admin/miembros` y el panel de
comunicados fallan (`is_bahai` / `audience` no existen), y
`resolveInviteToken()` no encuentra ningún link. No desplegar sin
aplicar la migración antes.

## Mis aportes (migración 046)

El tesorero elige al contribuyente de un buscador y el creyente ve ese
aporte, con su recibo, en `/perfil/aportes` (entrada desde `/perfil`).
Cuatro cosas que sostienen el diseño:

- **El vínculo es `treasury_contributors.profile_id`**, que existía desde
  la 040 pero nadie llenaba. El buscador (`contributor-picker.tsx`) ofrece
  dos fuentes: los contribuyentes del libro y los creyentes de la
  localidad (`catalog.members`). Elegir un creyente usa o crea su
  contribuyente vinculado; si ya existe uno suelto con su mismo nombre
  (los importados de la planilla) se lo vincula en vez de duplicar. Un
  contribuyente sin perfil muestra un desplegable "¿Es un creyente de la
  app? Vincular…", que es como se van emparejando los viejos. Escribir un
  nombre que no está en ningún lado lo crea suelto: bahá'ís de otras
  comunidades, empresas, grupos. Todo en `resolveContributor()`.
- **El seudónimo es POR APORTE**, en `treasury_entries.receipt_name`
  ("Familia Pérez"), no un contribuyente aparte. El libro sigue sabiendo
  quién aportó y el recibo imprime el seudónimo (`receiptDisplayName`).
  Se eligió así porque si los dos cónyuges están en la app y se alternan,
  cada uno ve los aportes que hizo; un contribuyente "Familia X" solo
  puede apuntar a un perfil (índice único por nombre). El formulario
  propone el último seudónimo que usó ese contribuyente
  (`lastReceiptNames`, armado en `ledger-client.tsx` desde los asientos
  del año en pantalla).
- **El creyente no lee el libro.** La RLS de `treasury_entries` no
  cambió. Las filas salen por `my_contributions()` y `my_receipt()`,
  security definer con el mismo criterio que `treasury_progress()`: solo
  los aportes cuyo contribuyente apunta a `auth.uid()`, solo las columnas
  de la lista y del recibo, sin gastos, aperturas ni transferencias. La
  canasta de la Fiesta no tiene perfil y nunca aparece. El corte por
  ejercicio (Riḍván a Riḍván) lo hace el TypeScript
  (`lib/my-contributions.ts`), por defecto el corriente.
- **Una sola hoja de recibo** (`components/treasury/ReceiptSheet.tsx`)
  para el tesorero (`/admin/tesoreria/recibo/[id]`) y para la copia del
  creyente (`/perfil/aportes/recibo/[id]`). La firma de la copia lleva a
  quien emitió (`receipt_issued_by`, que llena `markReceiptIssuedAction`)
  y, si nadie lo marcó emitido, al tesorero actual de esa localidad. En
  el celular la hoja se escala con `transform` para entrar en el ancho;
  la captura PNG sale a tamaño real igual, porque se genera del nodo.

⚠️ Hasta que corra la 046, guardar un movimiento falla con PGRST204
(`receipt_name` no existe): el formulario del libro manda la columna
siempre. No desplegar sin aplicar la migración antes.

## Chat (dos canales)

La conversación NO es una por creyente: es una por **(creyente, tema)**.
La columna `topic` de `chat_messages` vale `'secretaria'` o `'tesoreria'`
(migración 045). El segundo canal existe porque mucha gente aporta al
Fondo con un giro directo a la cuenta, y un giro no le dice al tesorero
de quién es ni a qué fondo va.

Tres cosas que sostienen el diseño:

- **Quién lee y responde cada canal lo decide el TAG, no el rol.**
  `can_respond_chat` para Secretaría, `can_manage_treasury` para
  Tesorería. Un miembro de la Asamblea con tag de chat **no** lee los
  mensajes al tesorero, ni por API directa: la RLS de `chat_messages`
  parte por `topic`, igual que el libro contable. Cada bandeja tiene su
  ruta y su guard: `/admin/chat` (`ensureChatTag`) y
  `/admin/tesoreria/chat` (`ensureTreasuryTag`).
- **El nombre de quien responde se denormaliza** en `from_name`, que el
  server action llena con el `full_name` de quien contesta. No se resuelve
  por join al leer, por dos razones: el payload de Realtime llega con la
  fila y nada más, y un creyente no lee el perfil de quien le contesta.
  Además queda el registro histórico de quién respondió esa vez. En la
  pantalla el nombre sale **una vez por tanda** del mismo autor; si falta
  (respuestas anteriores a la 045) cae a la etiqueta del canal.
- **El filtro de Realtime admite una sola condición**, así que las dos
  pantallas se suscriben a `member_id=eq.<id>` y descartan el otro canal
  en el cliente. Y las dos rutas del creyente renderizan el MISMO
  componente en la misma posición del árbol: sin el `key={topic}` de
  `ChatTopicPage`, React reusaría la instancia y quedarían a la vista los
  mensajes del otro canal.

⚠️ Marcar visto va por la RPC `mark_chat_seen(p_topic)` y no por UPDATE
directo: la RLS no acota columnas, así que dejar al creyente escribir en
sus propias filas le permitiría también tocar `read` (y esconderle
mensajes sin leer a quien atiende) o el propio texto. De paso arregla un
bug que estaba desde siempre: la única policy de UPDATE exigía tag de
chat, así que el indicador "!" del home no se apagaba **nunca** para un
creyente común.

⚠️ **Ningún error de Supabase se descarta en el chat.** Todos pasan por
`chatFailure()` (`lib/chat-errors.ts`), que loguea con contexto y
devuelve el texto a mostrar. La razón es concreta: cuando se desplegó
antes de correr la 045, la lectura fallaba y se veía **igual** que una
conversación vacía, y el insert fallaba sin que el server action lo
notara —así que la burbuja optimista quedaba en pantalla como enviada y
desaparecía en la próxima navegación—. El síntoma parecía pérdida de
historial y era un 400. Los códigos de esquema (42703, 42883, PGRST202,
PGRST204) tienen mensaje propio: "falta una actualización de la base".
Si agregás una consulta al chat, mirá el `error`.

**La Asamblea también inicia** (sin migración, 2026-09-29): el botón
"Escribir desde Secretaría / Tesorería" (`ContactButtons`,
`components/admin/chat/`) abre la conversación aunque esté vacía. Está en
cada ficha de Creyentes ("Darle la bienvenida" si es nuevo), en "No lo
vieron todavía" del informe de lectura y en los grupos de Compromisos.
Cada canal exige su tag (`contactTopics()`) y Tesorería no se ofrece a un
Amigo/a de la Fe. Iniciar tiene reglas que responder no tiene, en
`contactBlockedReason()` (`lib/chat-contact.ts`), que chequean el action y
la pantalla: solo con alguien de ESTA comunidad por membresía (la RLS de
insert no mira a quién se escribe, y en un informe nacional la lista trae
gente de todo el país). Arriba de la conversación, `ContactReachNote` dice
si el mensaje va a llegar: sin push, queda esperando hasta que la persona
abra la app. El push del primer mensaje dice quién escribe.

**Los checks de WhatsApp** (migración 071, 2026-09-29): debajo de cada
mensaje propio, en las dos pantallas, `MessageTicks`
(`components/MessageTicks.tsx`) dibuja reloj (guardándose) · ✓ enviado ·
✓✓ recibido · ✓✓ verde leído. "Leído" ya existía: `read` para lo que manda
el creyente y `read_by_member` para las respuestas (que se insertan con
`read = true`, así que ahí `read` no dice nada). "Recibido" es
`delivered_at`, que escribe solo la RPC `mark_chat_delivered()` por tres
caminos: el service worker al recibir el push (`chatDelivery` en el
payload → `/api/chat/delivered`), `ChatNotifier` cuando el mensaje llega
con la app abierta, y `ChatNotifier` al abrir la app o volver al frente.
El lado de quien atiende va por MEMBRESÍA (056), igual que a quién se le
manda el push. Con la conversación delante y la pantalla visible, lo que
entra se marca leído al instante (antes solo al cargar la página), y las
dos pantallas escuchan UPDATE por Realtime para mover los checks en vivo.
Sin la 071 se ven solo ✓ y ✓✓ verde.

Puntos de entrada: pestañas Secretaría / Tesorería dentro de `/chat`
(`CHAT_SEGMENTS`), un atajo en la sección "Cómo aportar" de `/tesoreria`
—donde la persona se acuerda del giro que hizo— y, para quien atiende,
una tarjeta por canal en el Inicio (`ChatDutyCard`, `getChatDuty`) que
lleva a la bandeja del panel. Esa tarjeta exige `role='admin'` además
del tag, porque el destino es el panel y el middleware no deja entrar a
un `role='member'`.

## Tesorería (leer antes de tocarla)

### ⚠️ El año contable empieza en Riḍván, no en Naw-Rúz

Distinción que es la fuente de todos los errores de un mes en esta parte
del código:

- El año bahá'í del **calendario** empieza en **Naw-Rúz** (~21 de marzo).
  Rige Fiestas y Días Sagrados; es el de `getCurrentBahaiYear()`.
- El **ejercicio contable** de la Asamblea —la que se elige en Riḍván—
  empieza el **primer día de Riḍván** (13 de Jalál, ~21 de abril) y
  termina el día anterior al Riḍván siguiente.

Los dos se llaman "183" y se solapan casi todo el año, pero difieren en
un mes en cada punta. Para la Tesorería manda el administrativo: los
saldos de apertura del libro 183 están fechados el **2026-04-21**, que es
exactamente el primer día de Riḍván. Helpers en `lib/treasury-year.ts`
(`treasuryYearStart/End/ForDate`, `treasuryMonths`); **no usar
`bahaiYearForDate` ni `nawRuz` para nada contable.**

⚠️ **Los estatutos dicen otra cosa, y todavía no está en el código.** El
Agregado 2 del artículo XI del estatuto de la AEL de Montevideo (aprobado
por el MEC el 18/2/1998) fija "el cierre del ejercicio económico y del
balance anual tres días antes de la Convención Anual (**17 de abril** de
cada año)". Es una fecha gregoriana fija: el ejercicio legal corre del 18
de abril al 17 de abril siguiente, y los movimientos del 18 al 20 de abril
hoy caen en el ejercicio equivocado. Riḍván sigue siendo el corte que la
gente reconoce y el que divide el presupuesto en 19 meses; el 17 de abril
es el que rige balance anual, Libro de Caja y memoria. Ver "Adecuación a
la ley uruguaya" más abajo antes de tocar `treasury-year.ts`.

Ojo con `treasuryMonths()`: el ejercicio arranca en mitad de Jalál, así
que devuelve **20 tramos** con el primero y el último parciales (los dos
Jalál). El ejercicio igual tiene 19 meses, que es lo que divide el
presupuesto. Y cada tramo va del día 1 de un mes al día anterior del
siguiente, con lo cual **Mulk absorbe Ayyám-i-Há**: si los intercalares
quedaran afuera, un aporte recibido ahí desaparecería de los gráficos.

El libro vive en `/admin/tesoreria/libro`, detrás del tag
`can_manage_treasury` (no del rol admin). Migración 040; el catálogo y los
54 movimientos del año 183 entraron con `supabase/seed_tesoreria_183.sql`,
generado por `scripts/import-tesoreria.mjs` desde los CSV de la planilla.

Cuatro cosas del dominio que el modelo respeta y conviene no romper:

- **El saldo no es un número: es una matriz cuenta × moneda.** "Caja Chica
  Tesorero" tiene pesos y dólares a la vez, así que las cuentas no llevan
  moneda; la lleva el asiento. **Nunca sumar monedas distintas en un total.**
- **La plata está "coloreada" por fondo** (Local, Enseñanza, Ayuda Social,
  Retorno de Deuda AEN, Clases de Niños, Mantenimiento). Dos movimientos de
  la misma cuenta pueden ser de fondos distintos y no se suman entre sí.
- **Las transferencias** (cambio de caja, compra de divisas) son UNA
  operación con dos asientos atados por `transfer_group_id`, y pueden
  cruzar monedas: el tipo de cambio queda implícito en los dos montos.
  Borrar una pata borra las dos. Entre monedas (078), cada pata guarda
  además `bcu_rate`/`bcu_rate_date`: el dólar billete del BCU (servicio
  web público, `lib/bcu.ts`, último cierre en o antes de la fecha), que
  pide el SERVIDOR al guardar. El formulario lo muestra, propone con él el
  monto que entra y compara el cambio de los dos montos contra el BCU.
  ⚠️ Los montos siguen siendo los reales (los del extracto, 061): la
  cotización BCU es la referencia oficial, no reemplaza lo que aplicó el
  banco. Si el BCU no responde, la transferencia se guarda sin cotización.
- **Los recibos son correlativos y sin huecos.** El próximo número lo da
  `next_receipt_number()`, no la memoria de nadie. Una línea puede agrupar
  varios aportes anónimos (`contributions_count`): es la canasta de la
  Fiesta.

**Confidencialidad:** el libro y los contribuyentes son exclusivos del
tesorero; un miembro de la Asamblea sin el tag no los lee ni por API
directa. En la pantalla, los nombres arrancan ocultos y se muestran con un
botón. Los agregados para la Asamblea (cuando se hagan) tienen que salir
por funciones security definer que no expongan nombres.

Recibos en `/admin/tesoreria/recibo/[id]`: hoja A5, imprimible o
compartible como PNG por WhatsApp. Logo y firma en `public/recibo/`,
extraídos del Apps Script viejo con `scripts/extract-recibo-assets.mjs`; si
faltan, el recibo se emite igual.

⚠️ Al capturar un nodo con `lib/share-image.ts`, el nodo **no puede tener
márgenes `auto`**: `getComputedStyle` los devuelve resueltos en píxeles y
el clon sale corrido y recortado. El helper ya fuerza `margin: 0`, pero el
centrado va siempre en un envoltorio.

### Filtros y exportación del Libro (sin migración)

Pedido el 2026-09-21 con un caso concreto: los movimientos de Prex no
coincidían con el detalle del libro y no había forma de achicar la lista
para encontrar dónde. Había búsqueda por texto, filtro por fondo y
selector de año, y nada más.

Lo nuevo son tres cosas, y la separación entre ellas es el diseño:

- **El período viaja en la URL** (`?from=&to=`) y lo resuelve el
  servidor con `getLedgerEntriesByRange()`, porque cambia QUÉ se trae de
  la base. Existe por una razón que se paga cara: el ejercicio contable
  arranca el primer día de Riḍván (21 de abril), así que **un extracto
  de abril tiene sus primeras semanas en un ejercicio y el resto en el
  siguiente** — y esa sola cosa puede ser toda la diferencia que se está
  buscando. Los atajos son meses CIVILES, que es como vienen los
  extractos y como se cierra el libro (054), aunque el ejercicio no lo
  sea. ⚠️ Con un rango puesto, las tarjetas de arriba dicen **"Movimiento
  del período por cuenta"**, no "Saldo": un saldo no tiene período —es
  todo el libro hasta una fecha— y llamarle saldo a la suma de un mes
  sería el peor error posible justo en la pantalla que se usa para
  cuadrar. Por lo mismo, en un rango no se imprimen "Saldo anterior" ni
  "Saldo actual", que solo significan algo sobre un ejercicio entero.
- **Los demás filtros son estado del cliente** sobre lo ya cargado
  (cuenta, fondo, categoría, subcategoría, moneda, tipo, conciliado sí/no
  y el buscador de siempre): son instantáneos y no navegan. La lógica
  vive en `lib/treasury-ledger-filters.ts`, PURO, por la misma razón que
  `treasury-cashbook.ts`: la lista y el CSV tienen que decir lo mismo.
  El filtro **"todavía sin conciliar"** es el diagnóstico directo del
  caso Prex —lo que el libro tiene y el extracto no cerró (061)— y se
  alimenta de los mismos `reconciledIds` que ya dibujaban la chapita
  "banco ✓".
- **Los totales de lo filtrado**, por moneda, encima de la lista. Es la
  razón de ser de todo lo anterior: filtrar sin ver el total de lo
  filtrado deja al tesorero sumando a mano. El **neto** son ingresos +
  gastos y deja afuera transferencias y aperturas —no son movimiento del
  Fondo, mismo criterio que `periodTotals()` y el informe—, pero las
  informa aparte, porque una transferencia SÍ sale en el extracto de la
  cuenta que la envió. Un anulado no suma en ninguna columna pero se
  cuenta en `count`, porque está a la vista.

**El CSV es una copia de lo que se está mirando**, no una puerta lateral:
si los nombres están ocultos, el archivo dice "(nombre oculto)". Va con
BOM, separador `;` y coma decimal, porque el destino es un Excel en
es-UY: con `,` de separador Excel mete la fila entera en una celda, y con
punto decimal la columna no se puede sumar sin convertirla.

**El Libro Diario** (botón al lado de "Exportar CSV", 2026-10-02): lo
mismo que está en pantalla, en partida doble para el contador
(`lib/treasury-journal.ts`, puro). El libro es de CAJA y cada movimiento
ya tiene las dos caras: ingreso = Debe la cuenta / Haber el rubro; gasto =
al revés; apertura contra "Saldo de apertura"; una transferencia es UN
asiento con sus dos patas (si el filtro dejó afuera una, se busca entre
todo lo cargado), y entre monedas pasa por "Cambio de moneda" para que
cuadre en cada moneda sin sumar pesos con dólares, con el cambio de los
montos y el del BCU en el concepto. Sin anulados ni nombres de
contribuyentes, con totales Debe = Haber por moneda al pie.

De paso se arregló un bug latente que el rango habría hecho frecuente: el
`bahai_year` del alta salía del año EN PANTALLA, así que cargar un
movimiento del 15 de abril mirando el ejercicio siguiente lo etiquetaba
mal. Ahora sale de `treasuryYearForDate(entry_date)`, o sea de la fecha
del propio movimiento.

### Catálogo del libro (sin migración)

Tesorería → Catálogo (`/admin/tesoreria/catalogo`, tag
`can_manage_treasury`): las cuentas, los fondos, las categorías y las
subcategorías, en una sola pantalla con el mismo renglón para las cuatro
(nombre, cuánto se usa, flechas para ordenar, Editar y la acción de
quitar). Pedido el 2026-09-19 porque esas cosas cambian con las
necesidades y oportunidades de la comunidad y no había dónde tocarlas. No
hizo falta migración: las cuatro tablas de la 040 ya tenían `is_active` y
`sort_order`, y la RLS ya dejaba escribir al tesorero. Datos y conteo de
uso en `lib/treasury-catalog.ts`; reglas en `catalogo/actions.ts`.

Tres reglas, decididas con el usuario:

- **Quitar = eliminar si nunca se usó, desactivar si sí.** El uso se
  cuenta en movimientos (anulados incluidos), líneas de presupuesto,
  metas y subcategorías (las de una categoría, o las que sugieren un
  fondo). Con cero, "Eliminar" con confirmación en el mismo renglón; con
  algo, "Desactivar", que se deshace con "Reactivar". Lo inactivo deja de
  ofrecerse en los desplegables del libro (movimiento y transferencia)
  pero se sigue mostrando en el movimiento que ya lo tiene y en el filtro
  por fondo de la lista, porque el historial lo necesita. El action
  recuenta antes de borrar y la FK `restrict` es la red de abajo.
- **La categoría de una subcategoría CON movimientos no se cambia.**
  `treasury_entries.category_id` se copia al guardar cada movimiento y
  los meses cerrados están congelados por trigger (054): re-emparentar
  dejaría los informes por categoría a medio camino. El `<select>` va
  disabled y **fuera del payload** (regla de CLAUDE.md sobre controles
  disabled). El camino es crear la subcategoría nueva en la categoría
  correcta y desactivar la vieja. Nombre y fondo sugerido se cambian
  siempre.
- **Desactivar una categoría desactiva sus subcategorías**, porque el
  formulario del libro filtra por la subcategoría, no por la categoría.
  Reactivarla no las reactiva: se elige una por una.

Ordenar reescribe `sort_order` como 1..n de todo ese tipo (los huecos de
la carga inicial desaparecen la primera vez); en las subcategorías el
vecino es el más cercano de la MISMA categoría, porque se muestran
agrupadas. Una comunidad que arranca vacía (la Nacional hoy) arma el
catálogo a mano desde acá: se descartó un botón de "catálogo inicial"
porque la estructura de la AEN no la conocemos.

### Informes de Tesorería (migraciones 041 y 044)

**Dos formatos, según `audience`** (migración 044). No es cosmético:
define quién puede leer el informe.

- `comunidad` — el **deck** de diapositivas que se proyecta en la Fiesta.
  Publicado, lo lee cualquier creyente de la localidad y se comparte por
  el link público `/i/<token>`.
- `internos` — la **hoja** condensada que se adjunta al acta y la
  Asamblea aprueba en reunión. A4 vertical, sin gráficos, totales por
  rubro, con conciliación, movimientos internos, observaciones y bloque
  de aprobación. Publicada ("emitida"), la leen los miembros con rol
  admin de la localidad; **nunca** sale por el link público.

⚠️ Lo único que impide que un informe interno quede accesible sin login
es el filtro `.eq("audience", "comunidad")` de `getPublicReport()`: esa
función usa la service-role key, que ignora la RLS.

**La hoja interna viaja por WhatsApp como PDF** (sin migración,
2026-10-27): el botón "Enviar por WhatsApp" (`SharePdfButton`, en la hoja,
en la lista de informes y en el editor) baja `/admin/informe/[id]/pdf` y lo
pasa al menú de compartir del teléfono como archivo, con el link a la hoja
en el texto; en la PC lo descarga. Decidido con el usuario frente a
compartir solo el link al panel: se lee en el chat sin entrar a la app, y
la hoja no lleva nombres de contribuyentes, así que reenviarla expone
totales, como el papel que se lleva a la reunión. Sigue sin haber link
público. El PDF (`components/treasury/ReportSheetPdf.tsx`) es la MISMA hoja
sección por sección: **si se agrega una sección a `ReportSheet`, va
también ahí**. El texto va en Cormorant (tiene ḍ, ḥ, Ḥ, ṭ) y las cifras en
Outfit; Helvetica no sirve (sin ḍ ni signo menos). Un borrador sale con
marca de agua. Página y PDF comparten el guard, `loadViewableReport()`
(`lib/treasury-report-view.ts`). En iPhone, si el PDF tarda y Safari ya no
deja compartir, el botón queda en "Enviar el PDF" y el segundo toque lo
manda.

`/admin/informe/[id]` renderiza el formato que corresponda y **no exige
el tag** `can_manage_treasury`, porque un miembro de la Asamblea tiene
que poder abrir el interno para aprobarlo; quién ve qué lo decide la RLS.
Solo el tesorero ve el botón de volver al editor.

**Tres pantallas, una por rol:**

- `/admin/tesoreria/informes` — el taller del tesorero (crear, editar,
  publicar, borrar). Exige el tag.
- `/admin/informes` — **registro de solo lectura** para toda la Asamblea
  (cualquier rol admin, en el grupo "Asamblea" del menú). Lista los informes EMITIDOS con
  su fecha y su estado Aprobado / No aprobado, y nada que modifique.
  Vista en `components/treasury/ReportRegistry.tsx`, separada de la
  página para que la página se ocupe de datos y permisos.
- `/admin/informe/[id]` — el documento (hoja o deck), a pantalla completa.

**"Aprobado" se deriva, no se guarda aparte:** un informe está aprobado
cuando `editorial.approval.meetingDate` tiene algo, o sea cuando el
tesorero registró la reunión en que la Asamblea lo aprobó. Si algún día
la Asamblea tiene que poder aprobarlo desde la app, ahí sí conviene una
columna con su propia RLS.

Ninguno de los dos formatos lleva nombres de contribuyentes.

**La cita que trae un informe nuevo** la propone `suggestEditorial()`
(`lib/treasury-reports.ts`) según el destinatario: el deck de la
comunidad, «Toda alabanza y gratitud sean para la Bendita Belleza…»
(‘Abdu'l-Bahá, `gratitud-8` de `public/citas.json`, tomada por id),
elegida por el usuario el 2026-10-16; las hojas de la Asamblea, «Derrocha
Mis bienes entre Mis pobres». Es una sugerencia: el tesorero la cambia en
el editor.

El tesorero da un rango de
fechas en `/admin/tesoreria/informes/nuevo` (los atajos son los meses
bahá'ís, que es el corte natural) y, para la comunidad, sale un **deck de
diapositivas**:
portada, resumen, ingresos por recibo, egresos, fondos, cuentas, dos
gráficos del año, presupuesto vs. ejecutado, meta, destino de los fondos
y cierre. Ciclo `draft→published` como el Boletín, con link público
`/i/<token>` resuelto con service-role. Deck en
`components/treasury/ReportDeck.tsx`; vista previa full-screen en
`/admin/informe/[id]`, **fuera** del grupo `(panel)` porque el shell del
admin le comería la pantalla.

Cuatro reglas del cálculo (`lib/treasury-reports.ts`) que conviene no
romper:

- **Ingresos y egresos son del rango; los saldos son acumulados.** Un
  saldo no tiene período: es todo el libro hasta la fecha de cierre,
  arrastre incluido.
- **Las transferencias no son movimiento del Fondo.** Las dos patas
  atadas por `transfer_group_id` se cancelan; contarlas infla las dos
  columnas. Quedan fuera y el informe dice cuántas hubo. Ojo que los
  "Gastos por transferencia" (el costo del giro) NO llevan grupo: son
  gasto real y se cuentan.
- **El snapshot se congela.** Las cifras viven en la columna `snapshot`
  y se recalculan al guardar, nunca al renderizar: el informe que se
  proyectó en la Fiesta no cambia porque después se cargó un movimiento.
  La columna `editorial` guarda los textos (notas por sección, destino,
  meta, cita, firma), que el libro no puede saber.
- **Sin nombres.** El detalle de ingresos es por número de recibo, fecha
  y monto. El informe es público; el libro no.

**La hoja interna** vive en `components/treasury/ReportSheet.tsx` y lee
el MISMO snapshot que el deck. Cuatro cosas de su diseño:

- **Totales por rubro, no movimiento por movimiento.** La Asamblea
  aprueba a nivel de rubro (= subcategoría del libro), así que el
  snapshot trae `incomeByRubro` y `expenseByRubro`; el detalle asiento
  por asiento queda en el libro. ⚠️ Un informe guardado ANTES de la 044
  no tiene esos agregados: hay que volver a guardarlo para que el
  snapshot se recalcule, o las secciones 2 y 3 salen vacías.
- **La conciliación se dice, no se supone:** el total por fondos y el
  total por cuentas tienen que coincidir moneda por moneda, y si no
  coinciden la hoja lo muestra en rojo.
- **El total del presupuesto suma solo lo comparable** (las líneas con
  rubro del libro vinculado). Sumar una línea sin ejecutado conocido daría
  un "saldo" que parece sobrante y no lo es.
- **Termina en el bloque de aprobación**, con la fecha de reunión y el
  N.º de acta; si están vacíos imprime líneas de puntos para completar a
  mano, que es como se usa.

Las tablas van envueltas en `.cb-wide` (scroll horizontal en pantalla
angosta, desarmado al imprimir): una tabla de cuatro columnas no baja de
su ancho mínimo y empujaría el ancho de todo el documento.

**Presentar e imprimir:** el deck se maneja con flechas/espacio, swipe en
el celular, y tiene botón de pantalla completa (Fullscreen API; en iPhone
Safari no lo permite y el botón queda sin efecto a propósito). El botón
"PDF" es `window.print()`: **las 12 diapositivas están siempre en el DOM**
y se oculta la que no toca con `.cb-off`, justamente para que el navegador
pueda imprimir el informe entero de una pasada. El bloque `@media print`
de `DECK_CSS` desarma el centrado a pantalla, muestra las ocultas, suelta
las listas recortadas (`.cb-scroll`), fija el alto de los gráficos en mm
(`.cb-chart`, porque `vh` no significa nada en una hoja) y fuerza
`print-color-adjust: exact`, que si no el navegador tira los fondos de
color. Si agregás una sección con lista larga o gráfico, ponele esas
clases o va a salir cortada.

### Progreso: presupuesto y metas (migración 042)

Tablero en `/admin/tesoreria/progreso` (en vivo) y, con el mismo
componente, en `/tesoreria` de la comunidad (desde la 066, como parte de
la foto que comparte el tesorero, no en vivo) (reemplazó al anillo que leía el
`current_amount` a mano). Cuatro bloques: la pauta del año, mes a mes,
categorías del presupuesto, metas. Componente en
`components/treasury/ProgressBoard.tsx`, cálculo en
`lib/treasury-progress.ts`.

Tres cosas que sostienen el diseño:

- **La idea del presupuesto como meta de ingresos.** Las categorías del
  presupuesto son todas salidas o asignaciones, así que la suma de
  `planned_amount` es lo que tiene que ENTRAR al Fondo en el ejercicio.
  De ahí sale la pauta y el "necesario por mes bahá'í" (÷ 19).
- **La referencia se dibuja, no se calcula mentalmente.** Cada barra
  lleva una marca vertical en el punto del ejercicio transcurrido. Un
  43 % ejecutado no dice nada solo; un 43 % con la marca en el 65 % dice
  "vamos lentos". La pauta se mide en **días**, no en meses cerrados.
- **Los agregados salen por `treasury_progress()`**, security definer,
  porque un creyente no lee `treasury_entries` ni por API directa. La
  función devuelve solo totales (nunca un nombre, nunca una fila) y el
  panel usa la MISMA función que la comunidad, así que las dos pantallas
  no pueden divergir. El calendario queda en TypeScript: la función
  recibe `year_from` y `as_of` resueltos y no sabe de meses bahá'ís.
  ⚠️ El guard de localidad usa `coalesce(... , false)`: sin eso, un
  usuario sin localidad pasaría el chequeo (comparar contra NULL da NULL
  y un IF sobre NULL no dispara).

**Metas** (`treasury_goals`): dejaron de ser texto del informe. Una meta
declara **cómo se mide** — `direction` ('gasto' para financiar algo,
'ingreso' para juntar algo) más el vínculo al libro, que desde la 068
son **varios rubros** (`ledger_fund_ids`, `ledger_category_ids`,
`ledger_subcategory_ids`): se mide por FONDOS o por CATEGORÍAS y
SUBCATEGORÍAS, nunca mezclados, porque un gasto que está en el fondo y en
la categoría se contaría dos veces y con los agregados no hay cómo
saberlo (`goalLinks()` / `goalActual()` en `lib/budget-links.ts`; el
selector `components/admin/LedgerLinksPicker.tsx`, el mismo del
presupuesto, deja de ofrecer un grupo cuando se eligió del otro). Una meta
de **ingreso** por categoría daba siempre cero, porque la función solo
devolvía lo recibido por fondo: la 068 suma `receivedByCategory` y
`receivedBySubcategory` a `treasury_progress()`. La misma migración
repuso en esa función el guard de Amigos de la Fe de la 047, que la 054
había perdido al reescribirla — si se vuelve a reescribir, copiar la
versión de la 068 entera. `target_amount` puede ser NULL:
"conseguir un POS propio" es una meta real sin cifra y se informa por su
etiqueta de estado. Una meta `mensual` se compara contra el acumulado de
los meses transcurridos, no contra un mes suelto.

**Presupuesto vs. ejecutado:** los nombres de las categorías del
presupuesto (024) y del libro (040) no coinciden y no hay forma de
adivinar el par, así que el tesorero lo declara con el desplegable "Se
ejecuta con" en el editor del presupuesto. Una línea vincula **uno o
varios rubros** (067, pedido el 2026-09-25: "Mantenimiento" se gasta en
"Centro Bahá'í - Mantenimiento" y en "Centro Bahá'í - Gastos Fijos"), y
cada rubro puede ser una categoría entera o una subcategoría, porque la
granularidad cambia según la línea. Son dos listas en la misma fila,
`ledger_category_ids` y `ledger_subcategory_ids`; las columnas de un solo
rubro (042) se copiaron a las listas y el editor las pone en NULL al
guardar. **Leer el vínculo y sumar lo ejecutado pasa SIEMPRE por
`lib/budget-links.ts`** (`budgetLinks`, `isLinked`, `linkedActual`), que
usan el tablero, el informe, la auditoría y el catálogo: suma las
categorías y las subcategorías **sin contar dos veces** la subcategoría de
una categoría ya elegida (el editor la marca en ámbar). Los que leen el
presupuesto piden `select("*")` para andar con y sin la 067. En el editor
los rubros son chapitas con × y un desplegable que solo AGREGA: el
desplegable viejo cambiaba de rubro con la rueda del mouse, y así
quedaron las líneas del 183 vinculadas a "Contribucion creyentes" y
"Saldo anterior", que no tienen gastos. Una línea sin vincular se informa
como tal, nunca como cero.

⚠️ **Qué presupuesto es "el del ejercicio" lo decide un solo lugar:**
`findBudgetForYear()` en `lib/budget-lookup.ts`, usado por el progreso y
por el informe. Existe porque `treasury_budgets.bahai_year` era opcional
en el alta y quedó NULL: el presupuesto "183 EB" existía con $ 141.900 y
el tablero decía "Sin presupuesto cargado" (2026-09-12). El helper acepta
el año en la columna, o escrito en el período ("183 E.B."), o el activo
sin año para el ejercicio en curso. El alta ahora propone el año como
valor y lo deduce del período si queda vacío; el editor lo deja
corregir. Cualquier pantalla nueva que necesite el presupuesto del año
tiene que pasar por ahí, no por `.eq("bahai_year", …)`.

### Comprobantes de gastos (migración 043)

Las facturas del gasto, colgadas del movimiento (`treasury_attachments`).
El panel está dentro del formulario del libro y aparece cuando el
movimiento es un **gasto** —en un ingreso el comprobante lo emitimos
nosotros, así que solo se muestra si ese asiento ya tiene algo adjunto—.
Componente en `components/treasury/AttachmentsPanel.tsx`, actions en
`app/admin/(panel)/tesoreria/libro/attachment-actions.ts`.

Tres cosas que sostienen el diseño:

- **El desglose es respaldo, no contabilidad.** Un gasto de $ 3.500 por
  una Fiesta suele venir con tres facturas (arreglos, comida,
  invitaciones); el libro sigue viendo UNA línea de $ 3.500 y cada
  factura declara su `amount` y su `label`. Por eso `amount` es
  **opcional** (la mayoría de los gastos tiene una sola factura por el
  total) y **positivo** (el signo lo pone el asiento, no el papel). Que
  las facturas no sumen el total se **avisa**, no se bloquea: una puede
  traer un ítem que no corresponde y el tesorero sabe mejor que la app.
  Si algún día el desglose tiene que ser contable —rubros distintos del
  presupuesto— eso son N asientos atados, no N adjuntos.
- ⚠️ **El bucket `treasury-receipts` es PRIVADO**, a diferencia de los
  cuatro que ya existían (`event-photos`, `comunicados`, `materiales`,
  `avatars`). Una factura trae nombre, dirección y RUT del proveedor: es
  tan reservada como el libro. Se lee por **URL firmada** de una hora,
  emitida en el servidor (`signAttachments()`), nunca por `getPublicUrl`.
  Los comprobantes **no van al informe**: el deck de la Fiesta es
  público. Los paths son `<locality_id>/<entry_id>/<uuid>.<ext>` y las
  storage policies aíslan por la primera carpeta.
- **El archivo no lo borra el cascade.** La FK se lleva la fila cuando
  se borra el movimiento, pero el objeto del bucket queda huérfano; por
  eso `deleteEntryAction` llama a `purgeAttachmentFiles()` **antes** de
  borrar el asiento, que es cuando la RLS todavía deja encontrarlo.

En el alta el movimiento no existe todavía, así que los archivos quedan
en espera y `EntryForm` los sube con `uploadPending(id)` recién después
de guardar (`saveEntryAction` devuelve el `id` por eso). Si un
comprobante falla ahí, el asiento **ya quedó guardado** y se avisa sin
deshacerlo: perder el movimiento es peor que perder la foto. Las
imágenes se comprimen en el navegador con `compressImage` de la galería;
los PDF viajan tal cual (media factura llega por mail).

### Cierre mensual, anulación, recibo fiscal, Libro de Caja y Balance (migración 054)

La primera tanda de la adecuación legal (los puntos 1, 2, 3, 11 y 12 de
la lista de abajo, en su numeración original), decidida con el usuario el
2026-09-12 con cuatro reglas: cierre por **mes civil**, reapertura **solo
del último mes cerrado y con motivo**, balance sobre el **ejercicio
estatutario 18/4 → 17/4**, y un movimiento con recibo emitido **solo se
anula**. Y una quinta, que manda sobre las otras: **el alta de ingresos y
gastos no cambia.** El formulario es el mismo; todo lo nuevo son acciones
sobre la fila y una pantalla aparte.

⚠️ **No desplegar sin aplicar la 054.** `computeReportSnapshot` filtra
`voided_at is null`, así que sin la columna TODO informe se guarda vacío;
el libro sí cae con gracia (`getLedgerEntries` reintenta sin las columnas
nuevas) y los cierres devuelven "falta la migración".

**El guardián está en la base, no en la app.** El trigger
`treasury_entries_guard` (BEFORE INSERT/UPDATE/DELETE) aplica tres reglas
que ningún camino de escritura puede saltear, y sus mensajes empiezan con
un código que `friendlyDbError()` en `libro/actions.ts` traduce:
`MES_CERRADO` (nada entra, cambia ni sale de un mes cerrado; la única
excepción es marcar el recibo como emitido, porque imprimirlo después no
cambia el libro), `ANULADO` (un anulado queda congelado) y
`RECIBO_EMITIDO` (con recibo emitido no se borra ni se edita: se anula).
Un segundo trigger impide borrar comprobantes de un mes cerrado; agregar
uno que faltaba sí se puede. Los server actions chequean lo mismo ANTES
—`monthIsClosed()` vía la RPC `treasury_month_is_closed`— por dos
razones: el aviso llega en palabras y a tiempo, y `deleteEntryAction`
purga los archivos del bucket antes del DELETE, así que tiene que saber
que el DELETE va a pasar.

**El cierre es una fila en `treasury_closings`** (localidad, mes civil,
quién, cuándo, `snapshot` con los saldos por cuenta y moneda,
`entries_count`). Los cierres son **consecutivos**: `nextMonthToClose()`
en `lib/treasury-closings.ts` devuelve el único mes que se puede cerrar
—el siguiente al último cerrado, o el del primer movimiento del libro— y
solo si ya terminó. Reabrir marca la fila `reopened` con motivo (no la
borra: es historia) y solo vale para el último cerrado; el mes se puede
volver a cerrar y queda una fila nueva. El índice único parcial
`treasury_closings_open_uniq` es lo que garantiza un solo cierre vigente
por mes. El snapshot es **evidencia, no fuente**: el Libro de Caja se
recalcula desde los movimientos (que el trigger congela) y
`snapshotMismatches()` compara; si algo no coincide, la hoja lo dice en
rojo antes de imprimir. Nada se cierra solo: el tesorero cierra mes a mes
en `/admin/tesoreria/libro/cierres` desde abril de 2026.

**Corregir un mes cerrado es un contra-asiento**, `revertEntryAction`:
un movimiento con fecha de HOY, misma cuenta, moneda, rubro y fondo, monto
invertido, `adjusts_entry_id` apuntando al original y
`adjustment_reason` obligatorio. Los dos quedan a la vista —el original
tal cual se cerró y la corrección en el mes abierto—, que es exactamente
lo que el MEC quiere ver en lugar de una tachadura. Una transferencia se
revierte con sus dos patas atadas por un grupo nuevo. Un movimiento con
contra-asiento no admite un segundo. Después el tesorero carga el correcto
como siempre.

**Anular** (`voidEntryAction`) es para un movimiento con recibo en un mes
abierto: `voided_at`, `voided_by`, `void_reason`. No suma en NADA
—`balancesBy`, `periodTotals`, `computeReportSnapshot`, `treasury_progress()`
(reescrita en la 054), el Libro de Caja y `my_contributions()` lo dejan
afuera o lo marcan— y su número sigue ocupando el lugar en la serie, que
es lo que la DGI pide de una numeración correlativa. La hoja del recibo
imprime "ANULADO" cruzado y "Mis aportes" lo muestra tachado. Todo aporte
lleva número: si el campo queda vacío, `saveEntryAction` pide
`next_receipt_number()` y reintenta una vez si choca con el índice único
(dos tesoreros cargando a la vez).

**El recibo lleva los datos fiscales** (Res. DGI 688/992 num. 22):
`ReceiptSheet` recibe `legal` con nombre registrado, RUT y domicilio, que
salen de `assembly_records` (`fiscal_address` es nuevo; se carga en
Asamblea → Datos de la Asamblea) por `getReceiptLegal()` para el tesorero
y por `my_receipt()` para la copia del creyente. Sin ficha legal, el recibo
sale como antes y la pantalla del tesorero avisa. El pie dice que lo emitió
el sistema de Tesorería; qué reemplaza a los "datos de imprenta" del
numeral 18 en un recibo por sistema sigue siendo pregunta para el contador.

**El Libro Mayor de Caja** (`/admin/libro-caja/[month]`, fuera del grupo
`(panel)` como el informe, con `components/treasury/CashBookSheet.tsx`) es
el formato del instructivo del MEC: por **mes civil**, una hoja resumen
con todas las cuentas y una hoja por **cuenta y moneda** con Día /
Concepto / Ingresos / Egresos / Saldo, saldo anterior y saldo al cierre.
El cálculo es puro en `lib/treasury-cashbook.ts` (`buildCashbook`), sin
React ni queries, compartido por la hoja, la pantalla de cierres y el
snapshot del cierre. Sobre un mes cerrado imprime en limpio y con quién
cerró; sobre uno abierto imprime con marca de agua BORRADOR. **Sin nombres
de contribuyentes**: el concepto de un aporte es su recibo y su rubro,
porque es un documento que puede pedir una inspección.

**La Memoria y Balance anual es el tercer `audience` del informe,
`'balance'`** (`components/treasury/BalanceSheet.tsx`), armado con las
MISMAS piezas exportadas de `ReportSheet.tsx` y el mismo snapshot. Cubre
el ejercicio estatutario: `periodPresets()` ofrece "Ejercicio estatutario
18 abr → 17 abr" (en curso y anterior, `statutoryYears()`) sin tocar
`treasury-year.ts`, y `period-picker` lo selecciona solo al elegir el
destinatario. Lo que el libro no sabe va en `editorial.balance`: la
**memoria** en prosa, la **cotización de cierre** del dólar con fecha y
fuente —no hay tipo de cambio por movimiento todavía, así que la declara
el tesorero y la hoja la imprime como criterio de conversión (el botón
"Traer la cotización del BCU" la llena desde el servicio web público del
BCU, dólar billete código 2225, último cierre en o antes de la fecha:
`lib/bcu.ts`; sigue siendo una cifra que el tesorero guarda); sin ella no
totaliza en pesos, porque "nunca sumar monedas distintas" solo se rompe
con un tipo de cambio dicho y firmado— y las tres **firmas** (Coordinador,
Secretario, Tesorero, art. VII del estatuto), propuestas desde la
composición de la Asamblea del ejercicio (052). La RLS (054) deja que
**cualquier creyente de la localidad lea un balance publicado**, que es lo
que ordena el Agregado 3 del art. XI; el link público `/i/<token>` sigue
siendo solo del deck (`getPublicReport` filtra `comunidad`). En el
registro de la Asamblea (`/admin/informes`) el balance se lista junto a
las hojas internas porque también se aprueba en reunión.

### Conciliación con el extracto (migración 061)

Tesorería → Conciliación (`/admin/tesoreria/conciliacion?cuenta=<id>`,
tag `can_manage_treasury`): el tesorero importa el archivo que exporta
la plataforma y la pantalla muestra el estado de ESA cuenta: lo que está
en la plataforma y no en el libro, lo que está en el libro y no en la
plataforma, y los totales. Importa por qué existe: la auditoría (059)
compara el libro consigo mismo; el extracto es la única fuente
**externa** de verdad, y es la conciliación bancaria del punto 17 de la
lista legal. Arrancó sin migración el 2026-09-21 ("empezar con lo más
sencillo e ir agregando") y el mismo día, probada la lectura de Prex y
BROU, se persistió (061), con tres decisiones del usuario: guardar el
archivo original, marcar los movimientos en el Libro, y que los pares del
motor se guarden solos sin pasar por un "aceptar".

**Lo que se persiste** (`lib/treasury-statements.ts`, server-only):

- `treasury_statement_imports`: una fila por archivo (cuenta,
  plataforma, período, saldo declarado y a qué fecha, cuántas líneas y
  cuántas nuevas, quién). El archivo original va al bucket PRIVADO
  `extractos` (`<locality_id>/<account_id>/<uuid>.<ext>`), mismo molde
  que los comprobantes (043). Borrar una importación se lleva sus líneas
  y sus pares: es para el archivo subido a la cuenta equivocada.
- `treasury_statement_lines`: cada línea con **huella única por
  cuenta** (`assignFingerprints()` en `lib/bank-statements.ts`: fecha,
  importe, moneda, descripción normalizada, referencia y memo, con
  sufijo "#n" para las idénticas dentro de un archivo; FNV-1a, sin
  dependencias). Es lo que hace que el BROU funcione: cada exportación
  trae los últimos 20 y se superpone con la anterior; re-importar ignora
  las conocidas (`on conflict` por select previo) y la pantalla dice
  "12 nuevas, 8 ya estaban". Una línea puede quedar **descartada** con
  motivo (`dismissed_*`): no le corresponde asiento (devuelta por la
  plataforma, movimiento de otra cuenta). Las devoluciones las descarta
  el motor solo (`dismissed_auto`).
- `treasury_statement_matches`: línea ↔ movimiento, muchos a uno hacia
  la línea (Prex: comisión adentro = una línea, dos asientos), con
  `unique (entry_id)`: un movimiento cierra contra UNA línea. `kind`
  (exacto / comisión / suma / manual) y `matched_by` (motor /
  tesorero). Borrar el movimiento suelta el par (cascade) y la línea
  vuelve a pendiente.

**"Conciliado" se deriva, no se guarda** (`monthReconciliation()`),
como "Aprobado" en los informes: un mes de una cuenta está conciliado
cuando hay líneas que lo cubren, ninguna quedó pendiente, y ningún
movimiento del libro de esa cuenta en el mes quedó sin par. Se muestra
en **Cierres** por cuenta (`AccountMonthStatus`: conciliado / N
pendientes / sin extracto), solo para las cuentas que alguna vez
importaron (Caja Chica no tiene extracto y sería ruido), y **no bloquea
el cierre**: avisa. En el **Libro** cada movimiento con par lleva la
chapita "banco ✓" (`getReconciledEntryIds()`).

**Al importar** (`importStatementAction`): parsear · huellas y
descartar conocidas · subir el archivo (si el bucket falla, se importa
igual y se avisa) · crear importación y líneas nuevas · correr el motor
sobre TODAS las líneas pendientes de la cuenta (no solo las nuevas: un
movimiento cargado hoy puede cerrar una línea de hace dos semanas)
contra los movimientos sin par, y guardar. Lo que el motor no resuelve
lo hace el tesorero en la pantalla: **Vincular a un movimiento** (un
buscador, `EntryPicker`, sobre los movimientos sin par de la misma
moneda a ±30 días, ordenados por parecido: filtra por recibo, importe
en cualquier forma, detalle, rubro o nombre del contribuyente —el nombre
se busca pero NO se imprime, como en el Libro—), **No corresponde al
libro** (con motivo), **Deshacer**. Cuando la línea cerró contra la
transferencia pero la suma de sus movimientos no da el importe
(`LineView.diff`), aparece en pendientes como "Comisión de la
transferencia … gasto a registrar".

⚠️ **El caso más común de "no lo encuentra" es un movimiento cargado en
OTRA cuenta** (2026-10-11: un giro a Prex registrado en Caja Chica
Tesorero). Era invisible: la lista solo trae movimientos de la cuenta
del extracto y `linkLineAction` rechaza vincular entre cuentas, que está
bien —la línea ES de esta cuenta—. Ahora `getAccountReconciliation`
devuelve además `elsewhere` (los sin par de las otras cuentas de la
comunidad en la misma ventana) y el buscador los muestra en un grupo
ámbar "En otra cuenta del libro": sin escribir nada, solo los del mismo
importe (el diagnóstico sin ruido); con búsqueda, los que coincidan. No
se eligen: cada uno lleva a `/admin/tesoreria/libro?ids=<id>`, que abre
el movimiento para corregirle la cuenta; después se vincula a mano o se
vuelve a importar.

**Grupos (089, 2026-11-02).** Con el Point de Mercado Pago, la Fiesta
entra como varios cobros y el libro la tiene como UN aporte (la canasta)
y una comisión del día, así que "un movimiento cierra contra una línea"
dejó de ser cierto. La 089 cambia `unique (entry_id)` por
`unique (line_id, entry_id)`: un grupo son los pares cruzados de sus
líneas y movimientos, y la pantalla lo arma como componente conexa
(`groupMatches()`); `LineView` trae `lines`. El motor suma un paso 4,
**grupo del día**: las líneas sueltas de una fecha, más las que cerraron
por comisión sin hallar el gasto, contra la combinación de movimientos
del libro (`subsetSumming`, la de menos movimientos, tope 16) que sume lo
mismo. Al volver a correr, los pares del motor que no suman se rehacen
(los manuales nunca); "Volver a cruzar con el libro" lo corre sin
importar. Un movimiento de un grupo que no cierra se sigue ofreciendo
para vincular a mano. Sin la 089 todo sigue como antes, salvo que vincular
un movimiento ya usado falla por la constraint vieja.

**No pasa por el banco (091, 2026-11-02).** Lo simétrico del descarte de
una línea: un MOVIMIENTO del libro que nunca va a tener línea en el
extracto (un ajuste de saldo, una comisión cargada por error junto con su
contra-asiento). Pedido al conciliar Prex, con los meses cerrados: las
correcciones van con fecha de hoy y el ajuste del saldo de apertura
quedaba reclamado para siempre. Tabla aparte,
`treasury_statement_offbank` (entry_id, motivo obligatorio), y no
columnas en `treasury_entries`, porque el guardián de la 054 congela los
meses cerrados. Un marcado no lo toma el motor, no se ofrece para
vincular y no cuenta como pendiente en `monthReconciliation()` (parámetro
`offBank`, que pasan Cierres, el tablero, la Guía, el traspaso y el
legajo: ⚠️ un llamador nuevo tiene que pasarlo o el mes sale pendiente).
En la pantalla, "No pasa por el banco…" en cada movimiento sin par,
también en la lista nueva "Cargados después del último extracto", y se
deshace desde Cerradas. El Libro no lo muestra con "banco ✓": no cerró
contra el banco. Una corrección de un mes cerrado que SÍ es plata del
banco (un aporte que faltaba) no se marca: se vincula a mano a la línea
original, porque el buscador ofrece todo el período cubierto ± 30 días.
Sin la 091 marcar avisa "falta aplicar la migración 091" y lo demás sigue
igual.

**El total compara por vínculo, y las diferencias se explican (093,
2026-11-02).** Tres cosas pedidas al cerrar la conciliación de Prex:

- **El lado del libro del total son los movimientos de ESAS líneas**
  (`reconcileTotals`, opción `linked`): los vinculados cuentan con
  cualquier fecha (una corrección de un mes cerrado va con fecha de hoy) y
  los sueltos entran por fecha. `outsideLinked` dice cuántos vinieron de
  fuera del período, y la pantalla lo explica en una línea. Por eso
  `getAccountReconciliation` lee el libro entero de la cuenta.
- **Una diferencia puede estar explicada** (`explained`/`unexplained` en
  los totales; "Todo cerrado" mira `unexplained`). Dos fuentes, las dos en
  `groupAcceptance()`: la que acepta el tesorero con motivo ("La diferencia
  está bien…", columnas `accepted_*` de la primera línea del grupo, que
  valen solo mientras el grupo siga teniendo ESA diferencia), y la
  **comisión oculta de Prex**, que se reconoce sin guardar nada
  (`hiddenFeeExplains`): una salida "TRANSFERENCIA TRN" sin importe pedido
  y un gasto de comisión del grupo (`isFeeEntry`, ≤ 150) por la diferencia.
  El motor además la ata sola: paso 1b de `reconcile()` para líneas
  nuevas y, en `runMatcher`, a los pares TRN que ya estaban. Un "no pasa
  por el banco" con fecha en el período también cuenta como explicado.
  Un llamador nuevo de `reconcileTotals` tiene que pasar `linked`, o vuelve
  a comparar por fecha.
- **Reimportar un período solapado no duplica aunque cambie el formato**
  (`findKnownLines`, `lib/bank-statements.ts`): primero la huella y
  después la misma línea escrita de otra manera —misma fecha y moneda,
  importe igual al importe o al pedido de la otra, y la misma descripción
  sin números, la misma referencia o la misma primera palabra—, uno a uno.
  Es el caso del 28/09, que volvió como −17.287 en vez de −17.331,26. Lo
  usan el import y `revisar_extracto`.

Sin la 093 no se puede aceptar una diferencia a mano ("falta aplicar la
migración 093"); lo demás, la comisión de Prex incluida, anda igual.

⚠️ Hasta que corra la 061, la pantalla avisa y no importa
(`isStatementsSchemaMissing`: 42P01 / 42703 / PGRST205); Cierres y
Libro siguen andando sin la conciliación, porque las lecturas caen a
vacío.

Tres módulos puros debajo, con la misma separación que el Libro de Caja:

- `lib/bank-statements.ts`: los parsers, puros sobre una matriz de celdas
  (se prueban con un arreglo a mano; los archivos reales traen nombres y
  no viven en el repo). Ubican las columnas **por nombre de encabezado**
  normalizado, nunca por posición, y si no reconocen el archivo fallan con
  mensaje: un extracto mal leído es peor que ninguno. `detectPlatform()`
  reconoce y parsea Prex, BROU y Mercado Pago (desde 2026-11-02:
  `parseMercadoPago()` lee el informe de cobros "settlement" del Point;
  la línea es el NETO y `grossAmount` el valor de la compra, así el motor
  la cierra contra el aporte bruto + el gasto de comisión y retención,
  igual que la comisión adentro de Prex; la fecha es la de aprobación). `cellDate()` acepta el serial
  de Excel, dd/mm/yyyy e ISO con hora; `cellNumber()` decide el decimal
  por el último separador ("1,600.00", "-5058.26", "1.500,50"). El BROU
  además entrega `memo` (el Asunto) por línea y `closingBalance` (el
  saldo disponible del bloque de arriba, con la fecha de la consulta), que
  `reconcile()` compara con el saldo del libro (`balanceDiff`). El action
  avisa si el archivo no parece de la cuenta elegida (BROU contra "Cuenta
  Prex", dólares contra pesos): no bloquea, porque los nombres del
  catálogo son libres.
- `lib/bank-statements-read.ts`: el único que importa SheetJS (`xlsx`),
  server-only, con `raw: true` para que números y fechas lleguen crudos y
  no como texto formateado según el locale de quien exportó.
- `lib/treasury-reconcile.ts`: `reconcile()`, pura. Una línea cierra con
  un movimiento de la misma moneda, el mismo importe con signo y fecha a
  lo sumo 3 días (`DEFAULT_WINDOW_DAYS`), gana el más cercano, uno a uno.
  Después: **comisión adentro** (Prex, `grossAmount`) cierra contra la
  transferencia más el gasto, y si falta el gasto avisa `missingFee`;
  **dos movimientos que suman** la línea; y una salida **devuelta** por la
  plataforma (descripción con "devolución"/"rechazo") se aparea consigo
  misma y no se le pide al libro. Anulados (054) y saldos de apertura no
  cuentan. Del libro solo se reclama lo que cae DENTRO del rango del
  extracto. Totales por moneda, nunca sumadas: neto del extracto contra
  neto del libro, más el saldo del libro a la fecha final (Prex no trae
  saldo por línea, así que el saldo se coteja a mano con la app).

Lo que se aprendió de los tres archivos reales (2026-09-21):

- **Prex** ("Estado de cuenta" → Excel): tabla limpia con Fecha
  (dd/mm/yyyy, texto), Descripción, Moneda Origen, Importe Origen, Moneda,
  Importe (numérico, con signo), Estado ("Confirmado"). Origen ≠ Importe
  cuando la comisión va adentro (5.014 pedidos → 5.058,26 cobrados). La
  referencia es la tira de dígitos de la descripción. Una transferencia
  rechazada aparece como salida + "DEVOLUCIÓN TRANSFERENCIA" + salida de
  nuevo. **En octubre de 2026 Prex cambió el export** (hoja
  "Transacciones"): Estado, Fecha (serial de Excel), Detalle, Importe,
  Importe (formateado), Moneda ("Peso uruguayo (UYU) $"), sin columnas de
  origen. `parsePrex()` lee los dos; la moneda pasa por `prexCurrency()`.
  ⚠️ **El export nuevo esconde la comisión de las transferencias a otro
  banco** ("TRANSFERENCIA TRN"): el giro del 28/9 salió en el export viejo
  como −17.331,26 (origen 17.287) y en el nuevo como −17.287. El Importe
  nuevo es lo pedido, no lo debitado (44,26 por giro en 2026), así que la
  suma del extracto no da el saldo de la app y la comisión cargada en el
  libro queda sin línea. Las dos versiones de una misma transferencia
  tienen huellas distintas y entran dos veces: se descarta la repetida, y
  las descartadas no suman en los totales (2026-11-02).
- **BROU**: la pantalla "Saldos y Movimientos" de eBROU guardada como XLS
  (BIFF viejo, generado con WPS): encabezado en la fila ~33 con Fecha
  (serial de Excel), Descripción, Número de documento, Asunto (lo que
  escribió quien giró: nombre y concepto, lo más útil para reconocer un
  aporte), Dependencia, Débito y Crédito. Solo los **últimos ~20
  movimientos**, sin saldo por línea, con el saldo disponible arriba. Las
  comisiones vienen como líneas propias ("SPI - COMISIÓN"), así que
  cierran solas contra el gasto del libro. Se lee este formato tal cual
  (2026-09-21): la conciliación cubre lo que el archivo cubre y hay que
  importar cada dos semanas. Si eBROU exporta por rango de fechas con otra
  disposición, es una segunda variante dentro de `parseBrou()`. La muestra
  era la cuenta de la **AEN**, no la de Montevideo.
- **Mercado Pago**: lo que bajó el usuario es el **informe de cobros con
  Point** (el POS), no el estado de cuenta: una fila por cobro con valor,
  comisión + IVA, retención de impuestos, neto acreditado y fecha de
  liberación (ISO con -03:00). Regla contable acordada: el aporte va por
  el **bruto** (el recibo dice lo que la persona dio) más un gasto por
  comisión y retención; registrar el neto haría mentir al recibo y
  esconder el gasto. La cuenta tiene una semana de vida; lo más probable
  es que el dinero se pase a Prex.

Pasos siguientes, en este orden: "Registrar en el libro" prellenado
desde una línea suelta, que nazca ya vinculada (mismo patrón pendiente
del aviso del chat) · Mercado Pago con los dos asientos · la sección de
conciliación bancaria en la hoja interna · reglas de auditoría (059)
sobre los pares.

⚠️ `xlsx` está instalado desde el registro de npm (0.18.5, la última que
SheetJS publicó ahí); la versión mantenida vive en su CDN. Las advisories
de la 0.18 son sobre archivos armados a propósito, y acá sube archivos
solo el tesorero. Para actualizar:
`npm install https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`. Al
leer el xlsx de Mercado Pago SheetJS imprime "Bad uncompressed size" en
stderr: es ruido, lo lee bien.

### Importar un ejercicio anterior (migración 062)

Tesorería → Importar (`/admin/tesoreria/libro/importar`, tag
`can_manage_treasury`): cargar al libro un año entero desde la planilla
con que se llevaba antes. Pedido el 2026-09-22 por la **Tesorería
Nacional**, que tiene cinco años de planillas y el libro vacío, y lo
quiere adentro para correrle la auditoría (059). Reemplaza a
`scripts/import-tesoreria.mjs`, que hacía lo mismo generando SQL para el
editor de Supabase y costaba una sesión de desarrollo por año.

**La regla que manda sobre todas: la apertura la trae un solo ejercicio,
el más viejo.** `buildCashbook` acumula TODO lo anterior al mes, así que
si cada año importado trajera su propio "Saldo anterior" el saldo se
contaría dos veces — los movimientos del año anterior YA SON la apertura
del siguiente. Del segundo ejercicio en adelante la apertura declarada no
se importa: **se compara** con el cierre calculado, cuenta por cuenta y
moneda. Esa comparación es lo mejor que tiene el importador, porque es la
única verificación de que el año anterior entró completo, y por eso se
importa **del más viejo al más nuevo**: al revés la verificación no
existe y un descuadre aparece al final sin saber de qué año viene. El
modo se puede forzar ("sobreescribir") y el aviso queda guardado.

⚠️ De paso hubo que arreglar `APERTURA_FALTANTE` en la auditoría: pedía
un asiento de apertura por cada ejercicio, lo que con años importados
habría gritado por cada cuenta de cada año. Ahora no espera apertura si
el ejercicio anterior está EN el libro (el saldo se arrastra solo); la
regla sigue valiendo para el caso para el que se escribió, que es el
saldo copiado a mano sin el año anterior cargado.

Tres piezas, con la misma separación que la conciliación:

- `lib/ledger-import.ts` — PURO. `parseLedgerSheet()` ubica las columnas
  **por nombre de encabezado** (`SYNONYMS`, normalizado sin acentos), se
  queda con la fila que reconoce MÁS campos —una planilla tiene título
  arriba y a veces una fila de ejemplo— y falla con mensaje si no
  reconoce el molde. `planImport()` arma el plan: catálogo existente vs.
  nuevo, contribuyentes, transferencias atadas (misma fecha, mismo rubro
  de transferencia, signos opuestos), saldos, totales, la comparación de
  aperturas y los avisos.
  ⚠️ **`sheetNumber()` NO es `cellNumber()` de los extractos, y la
  diferencia es plata.** Un extracto lo exporta una plataforma y puede
  venir en formato inglés ("1,600.00", BROU); una planilla la escribió
  una persona en es-UY, donde el punto separa miles. `cellNumber("3.500")`
  devuelve **3,5**: un gasto de tres mil quinientos entraría como tres
  pesos con cincuenta, y no lo delata ningún total porque el total
  también saldría mal. Con punto solo, manda cuántos dígitos quedan a la
  derecha del último punto: tres es miles, uno o dos es decimal.
- `lib/treasury-imports.ts` — server-only: el lote y `buildLedgerContext()`.
  ⚠️ El catálogo se trae COMPLETO, activos e inactivos: una planilla de
  hace cinco años usa rubros dados de baja, y mirando solo los activos el
  import los crearía de nuevo y partiría el historial de ese rubro en dos.
- La pantalla, con **un solo formulario y dos pasos sobre él**. "Ver qué
  entra" no guarda nada; "Importar" vuelve a mandar el MISMO archivo y el
  servidor lo lee de nuevo. El plan no se guarda entre los dos pasos a
  propósito: el parser es puro, releer da lo mismo, y así no existe un
  estado intermedio que pueda quedar viejo entre lo que la persona aprobó
  y lo que entra al libro. Cambiar el año, el archivo o el modo de
  aperturas tira el plan.

**Deshacer es lo que hace barato equivocarse.** Los asientos llevan
`import_batch_id` y `undo_ledger_import()` borra el lote entero. Existe
porque el guard de la 054 no deja borrar un movimiento con recibo
emitido, y los aportes históricos vienen todos con el recibo emitido —que
es la verdad—. La excepción es angosta: el guard la acepta solo si el
asiento pertenece al lote nombrado en la GUC `app.undo_import`, que la
función pone con `set local` y muere con la transacción. **Un mes cerrado
sigue congelado**, así que el orden de trabajo es importar los cinco años
→ auditar → corregir → recién ahí cerrar los meses. El catálogo creado no
se borra al deshacer: es inofensivo y podría estar en uso.

Si un chunk de asientos falla, el action deshace el lote entero en vez de
dejar medio ejercicio cargado: medio libro es peor que ninguno, porque
los saldos mienten sin que nada lo delate. El catálogo nuevo se crea
**activo** (en una comunidad vacía esto ES el catálogo) y los
contribuyentes **sin `profile_id`**: vincular un nombre de hace cinco
años con un creyente de la app es decisión de persona, y se hace después
desde el libro. La planilla original va al bucket PRIVADO `planillas`.

**Lo que enseñó la planilla real de la AEN** (`Tesoreria 182.xlsx`,
2026-09-22: 2187 filas de las que 157 son movimientos, hoja "Movimientos
182" + hoja "RUBROS"). Es el molde de Montevideo, pero con cuatro cosas
que el parser no esperaba y que van a repetirse en los otros cuatro años:

- **Los encabezados llevan "N.º" adelante** ("N° Cuenta", "N° Recibo",
  "N aportes"). Con comparación exacta no matcheaba ninguno, y como la
  cuenta es obligatoria el archivo entero se rechazaba. `headerKey()`
  saca ese prefijo; exige un separador detrás (°, punto o espacio) o
  "Nombre" quedaría en "ombre". La columna del contribuyente se llama
  **"Persona"**.
- ⚠️ **La columna de recibo también se usa para el comprobante del
  proveedor.** Hay gastos con "6283" o "6131" ahí. Importado como
  `receipt_number` haría dos daños: mueve la serie correlativa
  (`next_receipt_number()` es max + 1) y abre miles de huecos que la
  auditoría reporta como recibos faltantes. La regla es que el número de
  recibo es SOLO de los aportes (importe positivo y no apertura); en los
  demás va a la descripción como "Comprobante N". Con eso la serie del
  182 queda limpia: 181 a 280.
- **Las aperturas son por (cuenta, moneda, FONDO)**: Cuenta Prex abre el
  182 con cinco, una por fondo. Por eso `APERTURA_DUPLICADA` sumó el
  fondo a su clave — sin eso, un libro bien llevado se reportaba como
  duplicado en cuanto se importa un año.
- **Un recibo anulado se escribía con importe en cero** y "Recibo
  Anulado" en la descripción (el N.º 210). El libro no guarda un
  movimiento sin importe (`amount <> 0`), así que la fila no entra y el
  número queda como hueco; el aviso lo dice con todas las letras para que
  no aparezca después en la auditoría como un vacío sin explicación.

Y dos que son de la planilla y las arregla el tesorero, no el código: el
**recibo 229 está en dos filas** (un mismo papel cubriendo un aporte en
pesos y otro en dólares, que el modelo no sabe expresar) y falta el 247
—casi seguro el mismo error de tipeo—. De ahí los `blockers`.

**La numeración de recibos sigue siendo única por localidad**, no por
ejercicio. En Montevideo la serie es continua entre años (el 183 arranca
en el 281) y en la AEN también, así que los años viejos rellenan números
más bajos. El importador lo **verifica** antes de insertar en vez de
asumirlo: si una comunidad reiniciara la serie cada año, el índice único
rechazaría la importación entera y enterarse por un error de base de
datos a mitad del segundo año es caro. Que la serie sea por ejercicio
sería otra migración.

**`blockers` es lo único que no se puede pasar por arriba.** Los avisos
se confirman igual y quedan guardados; un número de recibo repetido —en
la planilla o contra el libro— no, porque el índice único rechazaría el
lote entero y lo que volvería sería un error de clave duplicada en vez de
una frase. La pantalla los muestra en rojo, deshabilita el botón y dice
qué fila corregir; el action los vuelve a chequear antes de insertar.
Cuando hay repetidos, el plan agrega los **huecos** de la serie al mismo
bloque: un número repetido y otro faltante en el mismo archivo son casi
siempre el mismo error de tipeo, y verlos juntos lo resuelve en un minuto.

⚠️ Hasta que corra la 062, la pantalla avisa, deja ver la vista previa y
no importa.

### Adecuación a la ley uruguaya (relevamiento 2026-09-12)

Qué le pide la normativa al libro y a los informes, contrastado con lo que
el sistema hace hoy. Documento completo, con fuentes y las preguntas para
el contador, publicado en
https://claude.ai/code/artifact/643d59f1-8e98-48ba-8e47-29568e7781e3.
La primera tanda (cierre mensual e inmutabilidad, anulación de recibos,
datos fiscales en el recibo, Libro de Caja imprimible, Memoria y Balance
anual) está implementada en la 054; ver la sección anterior. El resto no
se implementa hasta que el contador valide los puntos abiertos. No es un
dictamen: lo preparó ingeniería leyendo la norma.

**Qué manda y qué no.** Manda el **MEC** (instructivo de libros sociales:
Libro Mayor de Caja con cinco columnas Día / Concepto / Ingresos /
Egresos / Saldo, cierres **mensuales** por mes civil, sin correcciones ni
tachaduras, cada asiento con comprobante; puede llevarse por computadora
pegando hojas foliadas en un libro de tapas duras; memoria y balance
anual aprobados y transcriptos al libro de actas), la **DGI** (Res.
688/992 num. 22 y Consulta 6234/019: por donaciones basta un recibo con
nombre registrado, domicilio fiscal, RUT, numeración correlativa, la
leyenda "Recibo" y datos de imprenta; se admite emisión por sistema; no
hace falta CFE para donaciones), el **Código Tributario** (arts. 38 y 68:
conservar libro y comprobantes 5 años, 10 en ciertos casos) y la **Ley
18.331** (inscribir la base de contribuyentes en la URCDP). **No aplican
por umbral** la Ley 19.574 de lavado de activos ni la declaración de
beneficiario final ante el BCU (Ley 19.484): ambas rigen desde 4.000.000
UI de ingresos anuales o 2.500.000 UI de activos.

**Lo que fijan los estatutos** (copia autenticada en OneDrive, `AEL
Montevideo/Estatutos de AEL digitalizados.pdf`; 14 páginas escaneadas sin
capa de texto): cierre del ejercicio el **17 de abril** (art. XI Agregado
2); el libro "consta de tres columnas: Contribuciones, Gastos y Saldo",
llevado diariamente; copias de la **memoria y el balance anual a
disposición de todos los bahá'ís desde el 17 de abril** en el Centro
(Agregado 3, obligación estatutaria, no cortesía); un informe financiero
de "todos los ingresos y desembolsos" en la Reunión Anual del 21 de abril
(Sección 4); **no hay Comisión Fiscal**, aprueban los nueve miembros en
reunión con quórum de cinco (art. VIII); oficiales Coordinador,
Vice-Coordinador, Secretario y Tesorero (art. VII). Nombre registrado y
sello: "Asamblea Espiritual Local de los Bahá'ís de Montevideo";
personería del 4/2/1952; reforma inscripta el 11/3/1998, Registro 5760,
Folio 36, Libro 13. Solo la Asamblea Nacional enmienda el estatuto y lo
hace para todas las AEL (art. XIV): las otras localidades casi seguro
tienen el mismo texto, confirmar con la AEN antes de generalizar la fecha.

**Cambios al libro, por etapa.** Etapa 1: (1) ejercicio estatutario 18/4 →
17/4 configurable por localidad, con saldos de apertura generados al 18/4;
(2) cierre mensual con saldos congelados y trigger que bloquee UPDATE y
DELETE sobre asientos y adjuntos de un mes cerrado, correcciones por
contra-asiento con referencia y motivo — hoy `saveEntryAction` y
`deleteEntryAction` no tienen límite y el borrado purga el comprobante;
(3) recibos que se **anulan** con motivo y conservan el número, nunca se
borran, y `receipt_number` obligatorio en todo aporte; (4) datos fiscales
en `ReceiptSheet`: nombre registrado, RUT, domicilio fiscal (columna nueva
en `assembly_records`), leyenda "Recibo". Etapa 2: (5) comprobante
estructurado en `treasury_attachments` (tipo de documento, serie y número,
RUT emisor, fecha) y motivo declarado cuando un gasto no tiene respaldo;
(6) medio de pago por asiento (efectivo / transferencia / depósito / POS /
cheque, con referencia bancaria); (7) `exchange_rate` en los asientos USD o
cotización de cierre por período, y la implícita de las transferencias
entre monedas calculada y guardada — en pantalla se sigue sin sumar
monedas, el balance legal sí totaliza en pesos con la cotización
declarada; (8) `is_restricted` en `treasury_funds`; (9) calendario civil
junto al bahá'í. Etapa 3: (10) nada de un período cerrado se borra
físicamente y exportación anual libro + comprobantes a ZIP; (11) bitácora
de cambios en mes abierto y registro de quién reveló los nombres.

**Cambios a los informes.** Etapa 1: (12) Libro Mayor de Caja imprimible
con el formato MEC, por cuenta y moneda, saldo al cierre de cada mes
civil, foliado continuo, solo sobre meses cerrados; (13) **Memoria y
Balance anual** como tercer formato con snapshot congelado: estado de
situación por cuenta y moneda con equivalente en pesos y cotización,
recursos y gastos por rubro con resultado, fondos restringidos vs. libres,
notas, bloque de aprobación con acta y firmas de Coordinador, Secretario y
Tesorero; (14) el balance aprobado visible en `/tesoreria` para la
comunidad desde el 17/4 (el pendiente "el informe no avisa" pasa a ser
cumplimiento estatutario). Etapa 2: (15) aprobación registrada por un
miembro de la Asamblea (`approved_at`, `approved_by`, acta) que bloquea el
informe y dispara el cierre; (16) encabezado legal en hoja, balance y
recibo, y datos registrales precargados en `assembly_records` (registro,
folio, libro, personería, reforma, domicilio fiscal); (17) sección de
comprobantes y conciliación bancaria en la hoja interna. Etapa 3: (18)
ingresos y activos del ejercicio en UI contra los umbrales de 4.000.000 y
2.500.000; (19) aviso de finalidad en la ficha del contribuyente e
inscripción en la URCDP (trámite, no código).

**Preguntas abiertas para el contador** (cada respuesta cambia un punto):
cierre ante DGI, ¿17/4 o año civil, y hay declaración jurada anual?; qué
reemplaza los datos de imprenta en un recibo emitido por sistema; si la
colecta anónima de la Fiesta puede ir en un recibo único; cotización por
operación o de cierre para los dólares; 5 o 10 años de retención; si
todas las localidades cierran el 17/4; si hay alguna base ya inscripta en
la URCDP; y si aparecen ventas (libros, cenas) que exijan factura o CFE,
que hoy el libro de aportes no contempla.

### El recibo, por comunidad: firma, quién firma y color (migración 060)

Hasta acá el recibo era el MISMO para todo el país, de tres maneras
distintas, y las tres se arreglan juntas en **Tesorería → Recibo**
(`/admin/tesoreria/recibo/ajustes`, detrás del tag `can_manage_treasury`,
con la hoja a la vista mientras se toca):

- **La firma era un archivo del repo**, `public/recibo/firma.png`,
  extraído del Apps Script de la planilla de Montevideo y servido igual a
  todas las localidades. Con la Comunidad Nacional (056) dejó de ser un
  detalle: la AEN imprimiría la firma del tesorero de Montevideo. Ahora va
  al bucket **privado** `recibo-firmas` (`<locality_id>/firma/<uuid>.png`)
  y se sube **desde el navegador**, por el techo de 4,5 MB de Vercel.
  **No se sube un archivo** (2026-10-28: casi nadie tiene su firma como
  PNG): `components/treasury/SignatureCapture.tsx` la **dibuja** con el
  dedo o el mouse (Pointer Events, `touch-action: none`) o la saca de una
  **foto de la firma en papel**, a la que le quita el fondo en el
  navegador comparando cada píxel contra el fondo de su zona (la misma
  foto muy borrosa: sombras y papel amarillento no cuentan como tinta),
  con un control "menos / más trazo". Los dos caminos entregan un PNG
  transparente recortado al trazo. ⚠️ El recorte de la foto busca zonas de
  tinta conectadas en una grilla gruesa y descarta las chicas; contar
  píxeles por columna recortaba las firmas de trazo fino.
  ⚠️ Al RENDERIZAR no va por URL firmada sino inlineada como `data:` URI
  (`loadSignatureImage`), y eso no es una optimización: el botón
  "Compartir por WhatsApp" captura la hoja con `html-to-image`, que para
  cada `<img>` remoto vuelve a pedir el archivo por su cuenta —le pega a
  la URL un `&<timestamp>` SIN nombre de parámetro— y si el pedido falla
  hace `dataURL = imagePlaceholder || `: deja la imagen vacía, no tira
  error y solo loguea un warning. Además la URL firmada vence a la hora,
  así que una pestaña abierta hace rato perdía la firma por otro camino.
  Si se agrega otra imagen a la hoja, va por ahí también. ⚠️ La policy de LECTURA es "cualquier autenticado", no
  por carpeta, y es el único camino que funciona: un creyente de
  Montevideo que aportó al Fondo Nacional abre una copia cuyo recibo es de
  la AEN. No se pierde nada — esa imagen va impresa en el papel que igual
  recibe. Sin firma cargada el renglón queda en blanco, para firmar a
  mano; NO hay fallback al archivo viejo, que es justamente el bug. La
  pantalla ofrece importarlo de un toque (`fetch("/recibo/firma.png")` →
  bucket) para quien sí quiera esa firma. El **logo** sigue siendo común:
  el Más Grande Nombre es de la Fe, no de una Asamblea.

- **El nombre lo ponía `session.profile.full_name`**, o sea el de quien
  tuviera el recibo abierto; la copia del creyente, en cambio, salía de
  `my_receipt()`. Las dos caras del mismo papel podían decir cosas
  distintas. Ahora lo resuelve **una sola función**,
  `receipt_signer_name(localidad, fecha, emitido_por)` (security definer),
  que usan la pantalla del tesorero por RPC y `my_receipt()` por dentro.
  ⚠️ **El nombre no es un dato nuevo**: sale del Tesorero/a declarado en
  Datos de la Asamblea (052) — duplicarlo sería el problema que ya tienen
  las metas, que viven en dos lados. La precedencia es override explícito
  → Tesorero/a **del ejercicio que contiene la fecha del asiento**
  (`assembly_terms.elected_on` es el primer día de Riḍván, o sea el corte
  exacto, así que un recibo del 183 reimpreso hoy sale con el tesorero del
  183) → el del ejercicio más reciente → `receipt_issued_by` → el tag por
  membresía (058). Quien marcó el recibo emitido pasó de PRIMERO a
  anteúltimo: imprimir un recibo no convierte a nadie en Tesorero/a.

- **Los colores eran una decena de hexadecimales terracota sueltos.** Hay
  cuatro temas —Terracota (el de siempre, default), Azul oscuro (el que
  emite la Tesorería Nacional), Verde pino, Ciruela— y el elegido es por
  comunidad. Son **presets con su juego completo de 20 tonos**
  (`lib/receipt-theme.ts`) y no un color libre: la hoja deriva tres
  paradas de degradé, dos fondos de banda, la barra de la cita, los
  subrayados y siete tonos de texto, y con un hex elegido a mano el título
  del encabezado desaparece. Medido: donde el texto realmente cae, los
  tres nuevos contrastan MEJOR que el terracota que ya estaba (7,0–7,9
  contra 4,9 en el título). ⚠️ En `ReceiptSheet` no queda ni un color
  escrito: si agregás un elemento con color propio, sumale su token al
  tema o va a quedar terracota en los cuatro. La única excepción a
  propósito es el rojo de "ANULADO", que es semántico. El bloque de
  impresión ahora fuerza `print-color-adjust: exact`, que si no el
  navegador tira el degradé —justamente lo que distingue una comunidad de
  otra.

La apariencia es la de la comunidad que **emitió** el recibo, no la de
quien lo abre: un aporte al Fondo Nacional se ve azul aunque lo mire un
creyente de Montevideo (`my_receipt()` lee `treasury_receipt_settings` por
`e.locality_id`).

⚠️ Hasta que corra la 060, la pantalla de ajustes avisa y no guarda, el
recibo sale terracota y el nombre vuelve a ser el de quien lo tiene
abierto (fallback explícito, para no dejar el renglón en blanco).

## Usuario Nacional y Comunidad Nacional (055–058)

El tesorero nacional pidió poder usar la app sin estar atado a una
Asamblea Local. Charlado con el usuario el 2026-09-16, el pedido se
separó en dos cosas que el modelo ya resuelve por caminos distintos, y
confundirlas es el error caro:

- **Lo que la AEN hace PARA TODO EL PAÍS** (comunicados nacionales,
  materiales, mensajes de la Casa Universal) va con `locality_id IS
  NULL`, que desde la 021 significa "lo ven todas las localidades". Un
  comunicado nacional **no** es del tenant nacional: es de nadie y de
  todos.
- **Lo que la AEN hace PARA SÍ MISMA** (su tesorería, su chat, su ficha
  legal, sus creyentes) vive en **su propio tenant**: una fila más en
  `localities`, con `kind='nacional'`.

Con esa regla casi todo sale gratis, porque se hereda en vez de
construirse: el chat por canal ya es `(localidad, topic)`; el módulo de
Tesorería entero es por localidad (libro, recibos, informes, cierres y
balance de la 054); `assembly_records` (052) es por localidad; el alta
por invitación (037) y la aprobación de cambio (029) también. Y
`my_contributions()` (046) **no filtra por localidad** y ya devuelve
`locality_name`, así que un aporte al Fondo Nacional le aparece solo al
creyente en `/perfil/aportes`.

### La pertenencia es un conjunto; `profiles` es el sombrero puesto

La decisión estructural (055). `profile_localities` guarda **una fila por
comunidad** a la que la persona pertenece, con su rol y sus tres `can_*`
**de esa comunidad** adentro —el tesorero nacional tiene el tag de
Tesorería en lo nacional y no en su AEL—. `profiles.locality_id`, `role`
y los tags pasan a ser la **copia de la fila activa**.

Se hizo así, y no con `locality_id in (select …)` en cada policy, porque
hay **152 policies** que comparan contra `current_locality_id()`, más
`is_admin()` / `has_chat_tag()` / `has_treasury_tag()`
(`supabase/schema.sql`, todas leen `profiles`), más el `x-profile` que el
middleware inyecta en cada request y el `role` con que protege `/admin`.
Todo eso describe UN sombrero y sigue funcionando sin tocarse: cambiar de
comunidad es un UPDATE de cinco columnas.

Tres piezas lo sostienen, todas en la 055:

- **El trigger `profile_localities_sync` es lo que impide la deriva.** Al
  INSERT le pone el sombrero a quien no tenía (primer ingreso o
  invitación); al UPDATE refleja el cambio si la fila tocada ES la del
  sombrero puesto; al DELETE lo pasa a otra membresía o lo deja en
  "todavía no eligió". Por eso la app escribe **la membresía**, nunca
  `profiles.role` — `updateMemberAction` hace upsert en
  `profile_localities` y deja en `profiles` solo el nombre y la condición.
- **`switch_locality()` y `join_locality()` son security definer** porque
  `profiles_update_self` (039) congela `locality_id`, `role` y los tags
  para el propio usuario, y tiene que seguir congelándolos. La primera
  solo abre hacia una comunidad donde ya hay membresía; la segunda solo
  cuando no hay ninguna (primer ingreso).
- **`move_membership()` existe porque la RLS no alcanza.**
  `profile_localities` solo deja tocar filas de la propia localidad, así
  que la Asamblea destino de una mudanza (029) nunca podría borrar la
  membresía de la comunidad de origen. La función saca SOLO esa: si la
  persona además pertenece a la Nacional, ahí se queda.

⚠️ **El caché del router es la trampa que no se ve.** Las pantallas ya
visitadas viven en memoria del navegador (`staleTimes`): sin el
`revalidatePath("/", "layout")` de `switchLocalityAction`, cambiás de
comunidad y seguís viendo los comunicados de la anterior.

⚠️ **`is_national_admin` NO es la Asamblea Nacional.** Ese flag aparece en
las policies de `treasury_entries`, `treasury_contributors` y los
informes: quien lo tiene lee el libro y los nombres de contribuyentes
**de todas las localidades**. Dárselo a la Secretaría o la Tesorería
nacional para que puedan publicar sería regalarles los aportes nominados
de cada comunidad del país. Queda como superadmin del sistema; la AEN va
con helper propio (`is_national_assembly()`, 056), que solo autoriza a
**escribir** contenido con `locality_id IS NULL`.

### ⚠️ El sombrero dice qué VE; la membresía dice quién PERTENECE

Detectado el 2026-09-16, al preguntar el usuario cómo se asigna el rol
de miembro de la Asamblea Nacional. Las dos preguntas parecen la misma y
no lo son:

- **Qué ve una persona ahora** → el sombrero (`current_locality_id()`).
  Las 152 policies están bien así y no se tocan.
- **Quién pertenece a una comunidad, y con qué rol** → la membresía. Y
  hoy **ocho consultas preguntan por el sombrero**, o sea por
  `profiles.locality_id` (y varias por `profiles.role`, que también es
  del sombrero).

Mientras cada persona tenga una sola membresía las dos dan lo mismo, así
que no duele. El día que alguien tenga dos —el usuario, que es de la AEN
y de su AEL— desaparece de los padrones de la comunidad cuyo sombrero no
tiene puesto. El peor es el push: falla **en silencio**, nadie se entera
de que el comunicado no le llegó a alguien.

Los que había, ya migrados a `profile_localities` en la 056 —todos
pasan por `getLocalityMembers()` (`lib/memberships.ts`), que llama a la
función `locality_members()` y cae al padrón viejo si la migración
todavía no corrió, para que el push nunca se quede sin destinatarios—:

1. `/admin/miembros` — la lista de creyentes (`page.tsx`).
2. `getLocalityMemberIds()` (`lib/push.ts`) — el push de comunicados,
   Boletín y recordatorios.
3. `getLocalityPushReach()` (`lib/push.ts`) — el alcance del push.
4. `getAudience()` (`lib/message-reads.ts`) — el denominador del informe
   de lectura y de las encuestas.
5. `lib/availability-data.ts` (dos consultas) — quiénes son los miembros
   de la AEL; filtra `role='admin'`, que pasa a ser el de la membresía.
6. `lib/usage.ts` — el total de personas de `/admin/uso`.
7. `catalog.members` (`lib/treasury-ledger.ts`) — el picker de
   contribuyentes del libro.
8. `/admin/asamblea` (`page.tsx` y `actions.ts`) — la precarga de la
   composición desde quienes tienen rol de Asamblea.
9. `getLocalityAdminIds()` y `getChatAdminIds()` (`lib/push.ts`), que
   aparecieron al migrar: el rol y los tags que deciden a quién avisar
   también son de la membresía.
10. `updateMemberLocalityAction` (`/admin/nacional`), que escribía
    `profiles.locality_id` directo y dejaba a la persona con un sombrero
    sin membresía debajo.

La regla para cualquier consulta nueva: si la pregunta es "¿quién es de
esta comunidad?", va contra `profile_localities`; si es "¿qué puede ver
quien está preguntando?", va contra `current_locality_id()`.

### La Comunidad Nacional (056)

Es `localities.kind = 'nacional'`, una fila más sembrada por la
migración ("Comunidad Bahá'í del Uruguay", una sola, garantizada por un
índice único parcial). Hereda el libro contable, los recibos, los
informes, los cierres, el balance, el chat por canal, la ficha legal, el
link de invitación y la aprobación de altas, porque todo eso ya era por
localidad. Lo único que se apagó es la **Fiesta de los 19 Días**, que se
celebra en la comunidad local: `aelOnly` en `ADMIN_NAV` y en
`SegmentedNav`, la tarjeta del Inicio, `requireFeastAccess()`
(`lib/auth.ts`), el redirect de `/admin/fiestas` y el `seedFeasts: false`
de `ensureYearSeeded()`. Los Días Sagrados sí se siembran: son del
calendario Badí' y los observa todo el mundo.

- **`is_national_assembly(uid)`** = admin **con el sombrero nacional
  puesto**. Autoriza a escribir contenido con `locality_id IS NULL` y
  nada más. Que mire el sombrero es deliberado: se publica en nombre de
  la institución con la que estás actuando en ese momento.
- **La ficha legal se siembra con el nombre registrado** ("Asamblea
  Espiritual Nacional de los Bahá'ís del Uruguay"). No es cosmético: el
  recibo, el Libro de Caja, la hoja interna, el deck y el balance
  imprimen `registered_name` y, cuando está vacío, caen a "Asamblea
  Espiritual **Local** de los Bahá'ís de <localidad>". Con la fila
  sembrada, los documentos de la AEN salen bien desde el primero.
- **No hace falta un tercer token de invitación**: `locality_invites` es
  por localidad, así que la Comunidad Nacional tiene el suyo (y el de
  Amigos de la Fe) como cualquier otra.
- **El primer ingreso** ofrece "No pertenezco a una Asamblea Local" al
  pie de la lista, separado y en dorado. La Comunidad Nacional NO va
  mezclada entre las Asambleas Locales: es una respuesta distinta, y
  mezclarla haría que alguien la eligiera creyendo que es su ciudad.
- **Cómo se asigna el rol de la AEN.** Es una membresía en la Comunidad
  Nacional con rol de Asamblea, y se marca con la casilla "Miembro de la
  Asamblea Nacional" de `/admin/nacional/miembros`. Se SUMA a la
  comunidad local, no la reemplaza. Esa pantalla es la única puerta
  —requiere `is_national_admin`— porque al principio la AEN no tiene a
  nadie que la administre; después se gestiona sola desde
  `/admin/miembros` con el sombrero nacional puesto. ⚠️ Ese action
  además dejó de escribir `profiles.locality_id` a mano: ahora la
  mudanza va por `move_membership()`, porque poner un sombrero sin la
  membresía correspondiente dejaba a la persona en una comunidad a la
  que no pertenece (y sin poder volver: `switch_locality()` no la
  dejaría).

### Comunicados nacionales (057)

Un comunicado de la AEN es **un comunicado con `locality_id IS NULL`** y
`source = 'asamblea_nacional'`: no hay tabla nueva ni pantalla aparte.
La RLS de la 021 ya lo muestra en todas las localidades y la 056 ya
autoriza a la AEN a escribirlo, así que la migración solo suma el valor
de `source`, la columna `hidden_at` y una línea de policy.

**Se escribe en la MISMA pantalla de Comunicados**, con el sombrero
nacional puesto: la institución que habla es la que tenés puesta
(`isNationalLocality(session.locality)` decide `source` y
`locality_id`). Es el mismo criterio que el menú del panel —un solo
mecanismo, no una pantalla por caso—, y el riesgo que eso trae
—publicarle al país creyendo que le hablás a tu localidad— se cubre con
un aviso ámbar arriba del formulario y el título "Nuevo comunicado
nacional". El formulario esconde "Pregunta para votar": una votación
del país entero es otra cosa que una consulta de comunidad y todavía no
está pensada.

**La tarjeta va en verde pino y dorado** (fondo `pine` #1F3A2C, chapita
"Nacional" y fecha en `gold`, título blanco, cuerpo al 80 %). ⚠️ El fondo
arrancó siendo `dark` (#2A2833) y el primer comunicado real se leyó como
un aviso de fallecimiento: ese casi-negro **no tiene croma**, y sin croma
la única lectura que queda es el luto. Si se vuelve a tocar, que sea
agregando color, no aclarando: aclarar un neutro da un gris, que es
igual de fúnebre. El azul quedó descartado porque es el acento de la
Asamblea Local. El verde se había descartado por `green` (#6A8B5F), el
salvia de los ESTADOS —"en orden", "confirmado"—, pero ese vive sobre
blanco y en la tarjeta oscura la línea de "Enterado/a" va en dorado: el
choque que se temía no existe. Es la ÚNICA tarjeta oscura de una
lista blanca: se distingue sin leer una palabra. Se descartó el rojo (es
el color de lo urgente) y el verde (`#6A8B5F` ya significa "en orden" en
toda la app, incluida la línea "Enterado/a" de esa misma tarjeta). El
prop no es un `tone` genérico sino un booleano `national` derivado de
`m.source`: la variante oscura toca el botón de PDF, la chapita "Nuevo",
el bloque de confirmación y el botón "Enterado/a", que asumían fondo
blanco.

**Dónde se ven los comunicados nacionales** (decidido el 2026-09-17): en
la lista de `/comunicados`, mezclados por fecha con los locales, y en la
tarjeta destacada del Inicio, que muestra **el más reciente de las dos
instituciones** con el rótulo diciendo cuál lo firma. Antes filtraba solo
`asamblea_local` y un comunicado nacional no asomaba nunca ahí, aunque
fuera lo más importante de la semana. Se descartó darle una tarjeta
propia en el Inicio: duplicar la destacada por institución hace que el
Inicio compita consigo mismo.

De paso, el hub que agrupa Comunicados, Boletín, Chat y Tesorería dejó de
llamarse **"Asamblea Local"** y pasó a ser **"Institucional"** (la
pestaña de la TabBar y el título de las cuatro pantallas). Desde la 057
mezcla dos instituciones, así que el nombre viejo había dejado de ser
cierto; el subtítulo con el nombre de la comunidad sigue diciendo dónde
estás parado.

Tres cosas del diseño que conviene no romper:

- **Ocultar solo existe en los nacionales.** El comunicado de tu propia
  Asamblea no se esconde; el del país no siempre te toca.
  `message_reads.hidden_at` es una marca por persona sobre la fila de
  lectura que ya existía, así que **ocultar cuenta como haberlo visto**
  —descartar es un acto de lectura— y el informe de la AEN no lo anota
  como "no vio". No hace falta constraint: `seen_at` es `not null
  default now()`, no existe una fila oculta sin vista. Se recupera desde
  "Ver ocultos (N)" al pie de `/comunicados` (`?ocultos=1`), donde la
  misma tarjeta ofrece "Devolver a mi lista".
- **La audiencia nacional se cuenta desde `profiles`, no desde las
  membresías.** Cada persona tiene UNA fila en `profiles`, así que la
  deduplicación sale gratis; recorrer `profile_localities` contaría dos
  veces a quien pertenece a su AEL y a la Comunidad Nacional, y tanto el
  denominador del informe (`getAudience(supabase, null)`) como el push
  (`getAllMemberIds()`) saldrían inflados. Es la excepción a la regla de
  los padrones de la 056, y es por la misma razón que esa regla existe.
- **Quién lo decide es el COMUNICADO, no el sombrero.** El informe de
  lectura mide un nacional contra el país aunque lo abra una Asamblea
  Local, y el editor muestra la variante nacional según
  `comunicado.source`. El sombrero solo decide qué se publica y qué
  lista se ve en el panel.

⚠️ **La policy de `message_reads` había que ampliarla o el informe
nacional salía vacío.** `message_reads` lleva la localidad de QUIEN LEE,
y la 048 solo dejaba al admin ver las filas de su propia localidad: la
AEN, parada en la Comunidad Nacional, habría visto únicamente las
lecturas de sus pocos miembros y ninguna de las 25 personas de
Montevideo que sí lo leyeron. La línea nueva es acotada a propósito:
`is_national_assembly()` lee las filas de los comunicados con
`locality_id is null` y de ningún otro.

⚠️ Hasta que corra la 057, publicar desde la Comunidad Nacional falla
(el `source` nuevo viola el check) y ocultar no anda (`hidden_at` no
existe); el listado del creyente sí sale, porque
`getMyMessageReads()` pide `select("*")` justamente para no depender de
esa columna.

### Tesorería nacional (058)

Resultó ser casi todo TypeScript. Lo que se había anotado como "una
función security definer para buscar creyentes de cualquier localidad"
**no hacía falta**: la policy de lectura de `profiles` es `using (true)`
desde el schema inicial, así que alcanza con que `getLedgerCatalog()`
reciba `nationwide: true` y traiga el padrón del país en vez del de la
comunidad. Importa por qué: si el tesorero nacional no encuentra a quien
giró desde Salto, escribe el nombre a mano y crea un contribuyente
suelto —sin `profile_id`—, y entonces ese creyente **no ve su aporte**
en "Mis aportes". El buscador ancho no es comodidad: es lo que mantiene
el vínculo.

**"Mis aportes" agrupa por comunidad SOLO si hay más de una**
(`groupByLocality`): quien aporta a un solo Fondo ve la pantalla
idéntica a antes. Con dos, el resumen del ejercicio suma una línea por
comunidad y cada fila lleva la chapita de a cuál fue —el número de
recibo y el nombre del fondo se repiten entre Asambleas y sin eso no se
distinguen—. Los datos fiscales del recibo ya salían bien: `my_receipt()`
los toma de la localidad DEL ASIENTO, así que un aporte al Fondo
Nacional imprime el nombre y el RUT de la AEN.

⚠️ **Lo que sí necesitó migración fue un arrastre de la 055.** El nombre
que firma el recibo cuando nadie lo marcó emitido salía de
`profiles.can_manage_treasury` + `locality_id`, o sea del SOMBRERO. El
tesorero nacional tiene ese tag en la Comunidad Nacional y no en su AEL,
así que mientras anduviera con el sombrero local la consulta no lo
encontraba y el recibo salía sin firma —y la firma habría dependido de
qué sombrero tuviera puesto un tercero en el momento en que el creyente
abre el papel, que no es una propiedad del recibo—. La 058 reescribe
`my_receipt()` para preguntarle a `profile_localities`. Es exactamente
la regla de la 056, en el único lugar donde había quedado sin migrar
porque vive adentro de una función security definer y no de una
consulta de la app.

### El selector de comunidad (sin migración)

Pedido el 2026-09-17, mirando el panel: el usuario no encontraba la
Tesorería Nacional ni los comunicados nacionales, y pensaba que faltaban
tags de permisos nacionales. **Las tres cosas eran el mismo problema, y
ninguna era falta de funcionalidad**: los tags son por comunidad desde la
055, y la Tesorería y los Comunicados nacionales son los MISMOS ítems del
menú vistos con el sombrero nacional puesto. Lo que fallaba es que el
sombrero era invisible.

El nombre de la comunidad en el encabezado dorado —el del panel y el del
Inicio— **no era una etiqueta**: es el control más importante de la
pantalla. Decide qué Asamblea administrás, qué comunicados ves, qué
Tesorería, y qué significan los permisos que marcás en la ficha de un
creyente. Estaba dicho en el lugar correcto y con la forma equivocada.
Ahora es `components/CommunitySwitcher.tsx`, que se disfraza del título
que reemplaza (recibe las clases por prop) y con una sola comunidad
imprime el nombre y nada más, así que para casi toda la comunidad no
cambia nada.

- **Va SOLO en el panel**, no en la app del creyente. Se probó en el
  encabezado del Inicio y se sacó el mismo día (2026-09-17): ahí le
  ofrecía a un miembro de Asamblea cambiar el contexto de toda su app de
  creyente, que no es lo que va a hacer desde el Inicio, y a cualquier
  otra persona le mostraba una decisión que no le corresponde. En el
  panel sí, porque ahí estás administrando y elegir cuál es la pregunta.
  Queda además el bloque de `/perfil`, discreto y solo con más de una
  membresía: es la única vuelta atrás para alguien que pertenece a dos
  comunidades sin ser Asamblea en ninguna.
- **En el panel lista SOLO las comunidades donde tenés rol de Asamblea.**
  Si ofreciera una donde sos creyente común, el middleware te echaría del
  panel apenas cambies.
- **Es un `<select>` nativo** a propósito: en el celular abre la rueda del
  sistema y no hay que resolver el foco ni el tap-afuera. Pierde su
  chevron con `appearance-none`, así que va uno dibujado al lado — sin
  ninguna pista visual, un título no se lee como algo que se toca.
- **`switchLocalityAction` acepta `redirect_to`** (validado: tiene que
  empezar con "/" y no con "//", o sería un redirect abierto), para
  volver al panel o al Inicio según dónde se tocó. `GoldHeader` suma
  `titleNode` para que el Inicio ponga el selector donde iba el nombre.
- En `/admin/nacional/miembros` los permisos ahora **dicen de qué
  comunidad son**: son los de la elegida en el desplegable, y los de otra
  se marcan en Creyentes → Creyentes con esa comunidad puesta. "Admin
  Nacional" sí es de la persona.

## Pendientes conocidos

- **Cerrar Cuenta Prex** (la 093 se aplicó el 2026-11-02): con el total nuevo la
  diferencia es $ 44,26, la comisión del giro del 01/06 que está dentro
  del asiento de $ 11.883. Se cierra con "La diferencia está bien…" en
  ese grupo.
- **Estrenar el asistente** (la 090 se aplicó el 2026-11-02): las lecturas y
  las propuestas se probaron en vivo contra la base con service-role; falta
  CONFIRMAR una tarjeta en producción (necesita la sesión) y ver que el
  movimiento aparezca en el Libro con su recibo. Con la 092 (archivos,
  aplicada el 2026-11-02):
  pasarle una factura real y confirmar el gasto con el comprobante, y un
  extracto de Prex o BROU para revisar e importar. Leer un PDF con la Files
  API se probó en vivo; el resto necesita la sesión.
- **Estrenar los ayudantes** (la 088 se aplicó el 2026-10-25): nombrar a alguien que no
  sea de la Asamblea (por ejemplo Fotos y Calendario, con un "hasta"),
  entrar con esa cuenta desde "Panel de ayudante" en `/perfil`, ver que el
  menú muestra solo eso y que otra ruta del panel rebota, y cargar algo.
  Quedan abiertos: los checks ✓✓ de "recibido" del chat no los mueve un
  ayudante de Secretaría (`mark_chat_delivered` va por membresía) y la
  tarjeta de chat del Inicio de la app exige rol de Asamblea.
- **Asignar el mapa** (086 y 087 aplicadas el 2026-10-25): en Admin Nacional →
  Zonas y agrupaciones, cada agrupación a su zona y cada Asamblea Local a
  su agrupación (las de Canelones seguro quedan sin asignar).
- **Estrenar las Estructuras** (de la 082 a la 085 aplicadas el 2026-10-24): crear un
  comité desde Asamblea → Estructuras, sumar a alguien que no sea de la
  Asamblea, entrar desde su `/perfil` al panel del comité, ver que el menú
  muestra solo lo suyo, y volver a la app (tiene que caer en su comunidad,
  no en el comité). Con la 083: cargar un aporte en el libro del comité,
  ver el "Recibo interno" del lado del tesorero y en "Mis aportes" del
  creyente. Con la 084: presentar un informe de actividad con archivo
  desde el comité, verlo y aprobarlo desde la AEL, y subir un acta. Con
  la 085: cargar una reunión en el comité y verla punteada en el
  calendario de la AEL; marcar un evento "Mostrar en el calendario de la
  comunidad" y verlo como creyente.
- **Probar la Lectura de mañana** (la 081 se aplicó el 2026-10-24): cargar una cita en
  `/admin/nacional/lectura` y verla al día siguiente en Inicio, `/citas`,
  Oraciones y el aviso de las 8:00. Después: agendar citas para fechas
  especiales (la tabla ya lo admite).
- **Mercado Pago en producción** (079 aplicada y probada el 2026-10-17
  con un vendedor y un comprador de PRUEBA: aporte de $ 500 con recibo,
  comisión de $ 30,45 en "Gastos por transferencia", cuenta "Mercado Libre
  Pesos"; asientos de prueba borrados). Las "credenciales de prueba" del
  panel daban error: se prueba con cuentas de prueba (vendedor + comprador,
  titular APRO). La aplicación real es "Aportes Comunidad Bahá'í
  Montevideo"; para sus credenciales de producción Mercado Pago pide un
  documento de representación de la Asamblea (la carta de autorización
  firmada por Coordinador/a y Secretario/a es la vía simple). Falta: la
  carta, cargar el token de producción y volver a marcar "Recibir
  aportes" (quedó desmarcado). Cada otra Asamblea crea su propia
  aplicación. Después: sumarlo a la Guía del mes y que la conciliación
  lea el extracto de Mercado Pago contra estos asientos.

- **Probar "Voy" con la próxima Fiesta publicada** (la 065 se aplicó el
  2026-09-24). Confirmar desde un celular, ver el nombre en `/admin/fiestas/<id>`, y
  a las 8:00 del día de la celebración mirar que llegue el aviso (y una
  sola vez). Queda abierto: un aviso solo para quienes confirmaron (hora,
  dirección), y la lista impresa para la anfitriona.
- **Aplicar la 064 y cargar las primeras necesidades de servicio.**
  Probar ofrecerse desde un celular y ver que llega el push a la
  Asamblea y que el nombre aparece en `/admin/servicio/<id>/voluntarios`.
- **Aplicar la 063 y probar los compromisos.** La migración toca la PK de
  `treasury_commitments` y borra las filas sin localidad (perfiles que
  nunca eligieron una), así que conviene mirar la tabla antes. Después:
  declarar un compromiso desde la app, abrir
  `/admin/tesoreria/compromisos` y ver que los aportes del mes aparezcan
  —lo que va a faltar es el vínculo `profile_id` de los contribuyentes
  importados de planilla—, y esperar al 10 para el primer aviso. Ver
  "Compromisos con el Fondo".
- **Aplicar la 062 e importar los cinco ejercicios de la Tesorería
  Nacional**, del más viejo al más nuevo. El parser está escrito contra el
  molde de la planilla de Montevideo y probado con una planilla sintética;
  **falta verlo contra una planilla real de la AEN**. Si el molde es otro
  —por ejemplo el libro de tres columnas que mencionan los estatutos,
  Contribuciones / Gastos / Saldo— no hay cuenta, fondo ni rubro que
  importar y hay que charlar qué se puede reconstruir antes de codear. Con
  el archivo a mano hay dos cosas más para confirmar: que la serie de
  recibos sea continua entre años (la pantalla lo verifica igual) y si el
  corte del ejercicio de la AEN es Riḍván o alguna otra fecha. Ver
  "Importar un ejercicio anterior".
- **Aplicar la 061 y probar la conciliación en producción**: importar el
  BROU y el Prex reales, ver que el segundo archivo del BROU no duplica,
  resolver a mano lo que quede suelto y mirar Cierres. Después: "Registrar
  en el libro" desde una línea suelta, y Mercado Pago (es el POS, cuenta
  de una semana; aporte bruto + gasto por comisión, cuando tengan un mes
  de uso). El BROU se lee del formato "Saldos y Movimientos" (últimos
  20); si eBROU exporta por rango, sumar la variante. Ver "Conciliación
  con el extracto".
- **Probar el Usuario Nacional en producción.** Las cuatro migraciones
  (055 a 058) están aplicadas y desplegadas (2026-09-17). Falta el primer
  uso real, y el orden importa porque cada paso habilita el siguiente:
  asignarse "Miembro de la Asamblea Nacional" en
  `/admin/nacional/miembros` · cambiar de sombrero desde `/perfil` ·
  confirmar que con el sombrero nacional puesto se sigue apareciendo en
  el padrón de la AEL (es lo que arreglan los diez padrones migrados) ·
  publicar un comunicado nacional y ver que el push llega UNA sola vez
  teniendo dos membresías · abrir su informe de lectura y confirmar que
  el denominador es todo el país · registrar un aporte al Fondo Nacional
  a nombre de un creyente de otra localidad y ver que a esa persona le
  aparece en `/perfil/aportes`, agrupado, y con la firma en el recibo.
- **Cargar el domicilio fiscal en Datos de la Asamblea y cerrar los meses
  de abril a agosto de 2026** en `/admin/tesoreria/libro/cierres`,
  imprimiendo el Libro de Caja de cada uno. La 054 ya está aplicada y
  desplegada (commit `27b7e88`, 2026-09-12).
- **El corte legal es el 17 de abril y el código usa Riḍván.** El balance
  anual ya corta el 18/4 → 17/4 por preset, pero `treasury-year.ts`, los
  saldos de apertura y "Mis aportes" siguen en Riḍván. Ver "Adecuación a
  la ley uruguaya": condiciona el cierre de período del 184.
- **El balance ya se lista en `/tesoreria`** (2026-09-30, punto 14 de la
  lista legal): junto con los informes emitidos para la comunidad, en la
  sección "Informes de Tesorería", que abre `/informe/[id]` (fuera del
  grupo `(app)`, como el programa de la Fiesta; RLS de la 054 decide, la
  hoja interna nunca aparece). Emitir por primera vez manda push: a los
  creyentes si es deck o balance, a la Asamblea si es la hoja interna;
  re-publicar no vuelve a avisar.
- **La aprobación sigue siendo texto del editor** (fecha de reunión y
  acta), también en el balance. Aprobar desde la app con `approved_at` /
  `approved_by` y bloquear el informe aprobado es el punto 13.
- **Preguntas al contador que condicionan lo hecho:** qué reemplaza los
  datos de imprenta en un recibo emitido por sistema (hoy el pie dice
  "emitido por el sistema de Tesorería"), y si la cotización del balance
  va por cierre o por operación (hoy es la de cierre, declarada).
- **Compartir el primer estado del Fondo** (la 066 se aplicó el 2026-09-24) desde
  Tesorería → Publicar; hasta entonces `/tesoreria` no muestra cifras.
  Probar con la próxima Fiesta: calcular "hasta el fin del mes",
  compartir, iniciar la Fiesta y ver la diapositiva.
- **Aplicar la 072 y la 073** (2026-09-29). Sin la 072 el tablero de
  Tesorería se ve entero y no se puede ocultar nada; sin la 073 guardar la
  composición de la Asamblea falla (`since`/`until` no existen) y el
  recibo sigue firmando con el tesorero del ejercicio, sin vigencia.
  Después: registrar el cambio de tesorero con "Reemplazar", probar que un
  recibo viejo reimpreso conserve la firma, y armar el primer legajo del
  183 para ver qué le falta al auditor.
- **Aplicar la 076** (2026-09-30): tira las columnas muertas de la tabla
  `treasury` vieja (meta, recaudado, informe mensual, período); queda solo
  `methods`. Hasta aplicarla, guardar medios de pago en una comunidad que
  nunca los cargó falla (el insert ya no manda `period`, que era not null).
  `BudgetReportShare` (la imagen del presupuesto para WhatsApp) se fue con
  el mismo commit: el estado del Fondo se comparte desde Publicar.
- **Aplicar la 074 y estrenar las cajas chicas** (2026-09-29): crear la
  caja del tesorero con su fondo fijo y hacerle el primer arqueo; crear la
  de la Secretaría con responsable y probar el ciclo entero desde un
  celular ajeno (cargar un gasto con foto → rendir → aprobar con
  reposición → ver los asientos y el comprobante en el Libro). Después,
  compartir el estado del Fondo para que la comunidad vea el bloque de
  cajas.
- **Las metas ya viven en un solo lugar** (2026-09-30): el snapshot del
  informe trae `goals` desde `treasury_goals` vía `getTreasuryProgress`
  al cierre del período, el deck las dibuja con barra (diapositiva
  "Metas de la Asamblea") y el editor perdió los campos tipeados; un
  informe guardado antes sigue mostrando su meta a mano hasta que se
  recalcule. "Destino de los Fondos" sigue siendo editorial a propósito:
  es comunicación libre (proyectos en curso), no un dato del libro.
- **Cierre de período.** Generar los asientos "Saldo anterior" del 184 a
  partir de los saldos al cierre del 183 (`is_opening_balance`), en vez
  de cargarlos a mano.
- **La Asamblea no puede aprobar desde la app.** El registro
  (`/admin/informes`) muestra el estado, pero la aprobación la tipea el
  tesorero en el editor. Si se quiere que la Asamblea marque "aprobado"
  ella misma, eso es una columna propia (`approved_at`, `approved_by`)
  con su RLS, no un campo del editorial.
- **El vínculo mensaje↔asiento del chat de Tesorería.** "Registrar en el
  libro" ya abre el alta prellenada con el creyente (2026-09-29); falta
  guardar qué mensaje originó qué asiento para no cargar dos veces el
  mismo aporte, y prellenar el monto leyéndolo del mensaje.
- **Pasar la lista manual de compromisos a la app** (la 077 se aplicó
  el 2026-09-30): registrar cada uno en Tesorería → Compromisos con su
  teléfono, y el 10 probar "Recordar por WhatsApp".
- **Aplicar la 075 y ordenar el padrón de contribuyentes** (2026-09-30):
  en Tesorería → Contribuyentes, fusionar los tres "Carlos Cardona" y los
  dos "Fabián Beramendi", vincular "Sr. Larry Gates" (la app lo sugiere),
  y vincular el resto de las 17 fichas sueltas a su creyente. Después
  Compromisos deja de decir "no se puede saber".
- **Lectura de comunicados: el informe no sabe quién se sumó a la
  localidad DESPUÉS del comunicado**: cuenta como "no vio" (y como "no
  votó") a alguien que nunca fue destinatario. El deep link del push ya
  está (051).
- **Encuestas: falta el recordatorio a quienes no votaron** (un push
  solo para ellos desde el informe; en una anónima no se puede, porque
  no se sabe quién falta) y mostrar el resultado como diapositiva en el
  programa de la Fiesta.
- **Buscador de pasajes: medir y, si hace falta, sumar embeddings.** La
  búsqueda es lexical con sinónimos; no encuentra un pasaje que trata el
  tema sin usar ninguna de las palabras. Probar con veinte preguntas
  reales (las de `corpus_searches` con 0 resultados son la lista) y, si
  falla seguido, agregar pgvector con embeddings multilingües (Voyage
  AI, recomendación de Anthropic; indexar todo cuesta menos de 1 USD) y
  fusionar los dos rankings antes de pasarle los candidatos a Haiku.
  También falta una pantalla en el panel con lo que busca la gente.
- **Uso de la app: falta el consolidado nacional.** Cada Asamblea ve su
  localidad; el admin nacional podría ver una tabla de todas (la RLS ya
  lo deja leer todo, es solo agrupar por `locality_id`). Y `usage_daily`
  crece sin poda: a este tamaño no importa, pero si algún día molesta,
  compactar lo anterior a un año en totales mensuales.
- **Buscador del libro:** encuentra por nombre de contribuyente aunque los
  nombres estén ocultos. Decidido dejarlo así por ahora; si molesta, que
  ignore los nombres mientras estén ocultos.

- **Presupuesto de crons.** El plan Hobby de Vercel permite pocos crons
  diarios, así que los dos avisos de la mañana (Lectura de hoy + eventos de
  mañana) comparten `/api/cron/manana` (11:00 UTC = 8:00 local) y el de la
  oración va en `/api/cron/oracion` (16:00 UTC = 13:00 local), del que
  cuelga también el recordatorio del compromiso con el Fondo los días 10
  (063). Si hacen falta más horarios —o granularidad menor a un día— el
  camino es pg_cron + pg_net desde Supabase pegándole a la ruta con el
  `CRON_SECRET`.
- **Abreviaturas de las referencias** (PEB, SEAB, TB, PO, MVB…). La
  compilación de origen no trae la leyenda, así que las citas muestran la
  referencia tal cual. Si se consigue la lista, conviene mostrarla en
  `/citas`.
- **Palabras Ocultas completas.** El corpus actual incluye 44 citas de PO
  vía la compilación, pero no el libro entero. Si aparece el texto oficial
  en español, se agrega como segunda fuente al mismo `citas.json` y el
  selector diario no cambia.
- **Fase 2 de fotos:** boletín nacional (los campos `visibility` y
  `featured` en `event_photos` ya están listos, sin UI todavía).
- **Verificar fechas Badí' BE 185+** (2028 en adelante) contra bahai.org
  cuando se acerque; hoy `lib/bahai-calendar.ts` tiene Fiestas hasta 185 y
  Días Sagrados hasta 184 verificados.
