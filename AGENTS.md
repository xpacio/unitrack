# UniTrack — instrucciones para agentes

Las convenciones globales de OpenCode aplican; este archivo agrega únicamente el contexto y las reglas específicas de UniTrack. No reemplaza las instrucciones globales.

## Arquitectura verificada

- Frontend JavaScript con módulos ES nativos, sin framework ni build step; CSS vanilla.
- Backend PHP 8+ procedural. La aplicación usa `localStorage` como almacenamiento offline-first y se conecta a PostgreSQL por la API PHP.
- `js/app.js`: bootstrap, navegación, estado visual del brand y log de actividad en el menú de usuario; `js/store.js`: CRUD, persistencia y sincronización. `js/views/` y `js/components/`: vistas y componentes.
- `js/treeRenderer.js` filtra el árbol por tipos: Tareas muestra `carpeta`/`task`, Notas `carpeta`/`note`; una carpeta solo aparece si está vacía o contiene elementos de la vista y los hijos ocultos se cuelgan de su ancestro visible. Timeline sigue mostrando todos los tipos con fecha.
- Búsqueda global en `js/app.js` (`searchState`): conserva consulta, resultados, posición de scroll y `Set` de IDs vistos. Al abrir un resultado se marca con `*` en el título; al pulsar de nuevo la lupa se reabre la misma sesión sin reiniciar. Cambiar la consulta actualiza resultados conservando las marcas de vistos; el botón `#search-back-btn` (✕ Cerrar) cierra la sesión, limpia marcas y vuelve a la vista anterior. Iniciar búsqueda nueva o vaciar la consulta también limpia las marcas de vistos.
- Resultados por tag: `#tag-results` vive dentro de `#app` como una `.view-container` más y se muestra al pulsar un `.tag-clickable`. Al abrir un resultado, el tipo se mapea a su vista real (`tasks`, `notes`, `timeline` o `finanzas` para suscripción/gasto/ahorro) y se invoca `openDetail()` de esa vista; `← Volver` cierra el panel y vuelve a renderizar la vista activa.
- El log de actividad se renderiza de forma síncrona (sin cola ni retraso) y agrupa mensajes consecutivos con la misma `groupKey` con contador.
- Los recursos estáticos se enlazan e importan con rutas planas, sin query strings `?v=`: los módulos ES comparten una sola URL por archivo. El cache se revalida con `Cache-Control: no-cache, must-revalidate` para `.js` y `.css` en lighttpd, apoyado en `ETag`/`Last-Modified`.
- Log de actividad en el menú de usuario: `js/logger.js` emite `app-log`; `js/app.js` guarda el historial en el modal `#modal-log`, accesible desde el botón Log debajo de Cambiar clave. No hay mensajes de log en el nav: el brand conserva su badge de pendientes y sus animaciones/colores (lima en éxitos, amarillo mientras haya error y azul al quedar todo bien). Los errores se cuentan en el badge del icono de usuario.
- `Store.save()` emite `local-save-status-changed` sin ocultar errores; `sync-status-changed` expone `syncResult` (`success`, `error` u `offline`), relevancia, `syncInitial` y `syncAuto` para que el log avise fallos iniciales sin repetir el sondeo automático vacío. El merge y su checkpoint solo se confirman tras persistir.
- Arranque y sesión: `index.html` inicia con `#boot-screen` visible: un loader de cuatro pasos con iconos Tabler (`session`, `local`, `view`, `ready`) y el texto `UniTrack`. Los pasos se encienden con eventos reales de `js/app.js` (`setBootStage`: sesión en `DOMContentLoaded`, datos locales al crear `Store`, vista al construir/renderizar Tareas, listo al mostrar la app). Al resolver `auth.checkSession()`, si hay sesión `onAuthenticated()` ejecuta `initApp()` y solo al terminar `showApp()` oculta el boot y muestra la app; si no hay sesión `showAuth()` oculta el boot y recién entonces muestra el login. `showResetPw()` también oculta el boot. El login nunca se muestra mientras se verifica la sesión. Respeta `prefers-reduced-motion`.
- Carga diferida: `js/app.js` importa estáticamente solo el núcleo y `TaskView`; `NoteView`, `TimelineView`, `FinanzaView` e `ItemForm` se cargan con `import()` dinámico al primer uso (`ensureView()`, `ensureForm()` vía el facade `lazyForm`). Tras el primer render se precargan en tiempo libre (`requestIdleCallback`/timeout). `switchView()` es asíncrono, muestra `Cargando vista…` en el contenedor destino, protege contra carreras con `viewSwitchToken` y devuelve la vista lista o `null`; los resultados de búsqueda/tags esperan la vista antes de `openDetail()`. Si falla la carga se registra error y muestra aviso. `QuickCapture` ya no se importa ni se instancia al arranque (el FAB sigue oculto).
- `js/quickCaptureParser.js`: parser puro de texto para captura rápida; `js/components/quickCapture.js` existe pero su FAB móvil `#quick-capture-toggle` está oculto (`hidden` en HTML y `display: none !important` en CSS), por lo que la captura rápida no está expuesta en la UI.
- `PENDIENTES.md` guarda el análisis y plan de mejoras pendientes (tags, carga diferida/loader, archivo de 3 meses e inversión). Al implementar un punto, mover el resultado verificado a este archivo y actualizar `PENDIENTES.md`.
- `api/auth.php` y `api/sync.php`: endpoints de autenticación y sincronización. No deduzcas su comportamiento de seguridad ni el contrato completo de la API por sus nombres: verifica el código antes de documentarlo o modificarlo.

## Datos y configuración

- `migration.sql` modifica `items` para asociarla con `users` y crea `items_finanza`; no es el esquema inicial completo, pues presupone que `items` ya existe.
- `items_finanza.cantidad` es `NUMERIC(12,3)`: acepta cantidades decimales hasta 3 decimales. `api/sync.php` valida cantidad numérica entre `0.001` y `999999999.999` con máximo 3 decimales y la devuelve como número; el upsert de `items_finanza` solo se aplica si el item pertenece al usuario autenticado.
- Estado de gastos: un gasto producto hereda `pagado` de su padre gasto (`esGastoPagado()`), y `Store.update(item, estadoAnterior)` cascadea `pagado`/`pendiente` a los productos gasto al cambiar el estado del padre. Al crear un gasto pagado con productos, los productos nacen pagados. `fecha_inicio` es la fecha de registro para todo gasto; `fecha_fin` es la fecha límite de pago y solo aplica a gastos pendientes: al marcar `pagado` se limpia en `createItem`, `Store.update` y la cascada a productos; el formulario y el detalle de edición la ocultan/omiten si está pagado. Los gastos generados por `paySubscription()` nacen `pagado` y sin `fecha_fin`.
- Suscripciones: al crear una nueva se elige `Pagado` (prepago) o `Pendiente (pago al final del periodo)` (postpago). Si nace pagada se registra un gasto inicial pagado del periodo; si nace pendiente no se registra gasto inicial. `fecha_inicio` de la suscripción representa el próximo pago; si se deja vacía al crear se calcula como hoy + periodo con `avanzarPeriodoSuscripcion()` (30 días mensual, 60 bimestral). `Store.paySubscription()` avanza el próximo pago con el mismo helper y registra el gasto pagado. El ciclo de vida existente (`activa`, `pausada`, `cancelada`) se conserva para edición y filtrado de suscripciones.
- Iconos: `helpers.js` usa los SVG Tabler para tipos (`clipboard-check`, `notes`, `calendar-event`, `calendar-repeat`, `basket-dollar`, `pig-money`) y estados de tarea/gasto (`player-stop`, `player-play`, `player-pause`, check y `cash-banknote-check` para pagado). La prioridad se refleja por color en el icono de tipo de filas, búsqueda, tags y detalle (`tree-type-icon.p-1/2/3`); no se muestran chips/badges de prioridad en filas. El detalle usa texto plano coloreado (`priority-inline`).
- Formularios: las etiquetas de fecha dependen del tipo: tarea/evento/gasto usan `Fecha inicio` (gasto: fecha de registro); suscripción usa `Próximo pago`; `fecha_fin` se etiqueta `Fecha fin` en tarea/evento/suscripción y `Fecha límite de pago` en gasto pendiente. Gasto y suscripción nueva usan botones de estado/pago inicial en lugar de `<select>`.
- Estado de tareas: `pendiente`, `en_curso`, `pausada` y `completada`. La UI usa botones con icono/color (`renderTaskStateButtons()` en `helpers.js`) en el detalle, edición y formulario; la fila del árbol conserva un botón que cicla los cuatro estados. El estado del padre se deriva de sus hijas directas tipo `task` en `Store` (`_calcularEstadoTareaPadre`): todas completadas → completada; alguna en curso → en curso; alguna pausada → pausada; mezcla de completadas y pendientes → en curso; todas pendientes → pendiente. La cascada sube recursivamente por los ancestros tarea al cambiar estado, agregar, mover o eliminar hijas; las carpetas no tienen estado y no participan.
- El esquema y las instrucciones de setup del `README.md` están desactualizados frente a la migración. Verifica el SQL y el código actuales antes de documentar setup o asumir el modelo.
- `api/config.php` está excluido de Git; `api/config.example.php` es la plantilla. No expongas ni agregues credenciales reales al repositorio.
- No trates el modelo de dominio como inmutable: confirma los cambios vigentes antes de modificar tablas, campos o su significado.

## Despliegue

- Publicación por defecto: cada cambio aprobado, commiteado y pusheado se publica a producción (`root@74.208.224.176:/var/www/unitrack`, lighttpd sobre PHP 8.4 FPM) sin esperar una petición adicional, salvo que el usuario indique lo contrario. Después de publicar, verifica `https://unitrack.alvar3z.nl/`.
- Antes de publicar, respalda los archivos vigentes de producción y verifica que `api/config.php` no se copie ni se sobrescriba entre entornos. No publiques `.git`.

## Convenciones de cambios

- JavaScript: módulos nativos, indentación de 2 espacios y `camelCase`. No agregues framework, bundler ni build step sin decisión explícita. No renombres código existente por estilo.
- PHP nuevo o refactorizado: `declare(strict_types=1)`, PDO con DSN `pgsql:` y consultas SQL parametrizadas. Conserva la arquitectura existente; no migres código ajeno al alcance solo por uniformidad.
- Antes de cada commit, sincroniza las secciones pertinentes de este archivo con los cambios de arquitectura, flujos, datos, testing, seguridad o glosario, según las reglas globales.

## Pruebas

- No hay una suite ni comandos de prueba confirmados. Inspecciona el repositorio antes de elegir gates; no inventes comandos. Ejecuta las pruebas reales disponibles y reporta qué se verificó.

## Delegación

- Usa subagentes únicamente con **GPT-6 Luna** o **Big Pickle**. Si ninguno está disponible, detente y consulta al usuario; no sustituyas por otro modelo.
