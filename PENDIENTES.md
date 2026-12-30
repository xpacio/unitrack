# UniTrack — pendientes y plan de trabajo

Actualizado: 2026-12-30 (alta genérica de inversión/cuenta/préstamo desde el formulario `+` y alarmas con sonido). Base del plan: `e7146b9 feat(ui): pantalla de carga inicial y ocultar botón de captura rápida`; últimos commits: `2c70a95` (tags), `6330176` (carga diferida), `e745729` (archivo), `2364e74` (inversiones). Estado: los puntos 1-6 están implementados y publicados (punto 5, cuentas de banco, en `5614a83`; punto 6, préstamo simple, en `64fc2ba`); el loader se sustituyó por una línea bajo el nav.

Este archivo conserva el análisis y las decisiones propuestas para no depender del historial de la conversación. Cuando se implemente un punto, mover el resultado a `AGENTS.md` y marcar aquí lo que siga pendiente.

## Pendientes vigentes

- **Alarmas programables con sonido:** el usuario proporcionará el archivo de sonido; sin análisis aún (detalle al final de este archivo).
- **Cuentas de banco, fase 2:** transferencias entre cuentas.
- **Préstamo simple:** edición de abonos no incluida (solo alta y eliminación).
- **Productos de gasto (análisis 2026-12-27):** el commit `3e91c50` cubrió `U1` (modos `cantidad_precio`/`cantidad_total`/`total_precio`), la unidad de medida (`D4`) y un cotizador efímero; `V2` queda cubierto con la columna `total` propia y `formatearProductoGasto()`. Siguen pendientes: `U2` (sugerencias de nombre), `U3` (precios más usados), `U4` (formulario de recompra; hoy `fz-detail-rebuy` sigue clonando directo) y `V1` (inputs numéricos nacen con `0`/`1` en `itemForm.js`/`finanzaView.js`). `V3` no tiene pruebas versionadas en el repo.

## Estado verificado del entorno

- Repo local/dev: `/var/www/unitrack`, rama `main`, remoto `git@github.com:xpacio/unitrack.git`.
- Dev: `http://127.0.0.1:8090/` (`unitrack-dev.service`, PHP built-in server como `www-data`).
- Producción: `root@74.208.224.176:/var/www/unitrack`, `https://unitrack.alvar3z.nl/`, lighttpd 1.4.79 + PHP 8.4 FPM.
- `api/config.php` es local de cada entorno y está excluido de Git. **Nunca copiarlo entre dev y prod.** MD5 de producción al último control: `efb91ba5230d62181e5e4f8cb9db67`.
- Política de caché: sin `?v=`; lighttpd envía `Cache-Control: no-cache, must-revalidate` para `.js` y `.css`, con `ETag`/`Last-Modified`.
- Publicación por defecto: commit en español `tipo(alcance): descripción` + push + rsync con `-R` de los archivos modificados (sin `api/config.php`) + verificación MD5/HTTP. Respaldar producción antes.
- Subagentes: estrategia full DeepSeek (`orchestrator` #none, `planner` #high, `worker` #low, `auditor` #max con `deepseek/deepseek-flash`); detalle en el `AGENTS.md` global. `free-budget` solo cuenta modelos `opencode/*-free`; el modelo de paga no lo vigila.
- No hay navegador headless: se verifica con `node --input-type=module --check`, pruebas Node con mocks/extracción y HTTP/MD5 contra dev/prod.
- Certificados SSL de producción ya instalados en `/etc/ssl/private/unitrack.alvar3z.nl.bundle.pem` y configurados en lighttpd (fuera de Git).

## Orden recomendado

1. Corregir el bug de clic en tags (pequeño, alto impacto).
2. Carga diferida de vistas + loader visual (mismo flujo de arranque).
3. Archivo automático de más de 3 meses (visible solo desde búsqueda).
4. Sección de inversión (requiere API/sync; paso propio).

## 1. Bug de clic en tags — RESUELTO (2026-12-26)

### Causa raíz verificada

- `index.html` tenía `<div id="tag-results" class="view-container hidden"></div>` **fuera de `#app`**.
- `showTagResults()` en `js/app.js` ocultaba todas las `.view-container` y quitaba `hidden` a `#tag-results`. Como `#tag-results` era hermano posterior de `#app` (que ocupa `100vh`) y `body { overflow: hidden }`, quedaba debajo del viewport: el usuario no veía resultados.
- Bug secundario: el listener de `#tag-results` mapeaba `task → tasks`, `note → notes` y **cualquier otro tipo → timeline**. Los tipos de finanzas (`suscripcion`, `gasto`, `ahorro`) debían abrir Finanzas.

### Arreglo aplicado

- `#tag-results` se movió dentro de `#app` como una vista más (junto a `#view-*`).
- El clic de un resultado mapea el tipo a su vista real (`task → tasks`, `note → notes`, `event → timeline`, `suscripcion/gasto/ahorro → finanzas`) y llama `openDetail()` de esa vista.
- `← Volver` oculta el panel y vuelve a renderizar la vista activa (`getActiveView()` / `currentView.render()`).
- Al implementar carga diferida, el clic de resultado y `showTagResults()` deberán esperar la carga de la vista destino antes de `openDetail()`.

## 2. Carga diferida + loader visual — RESUELTO (2026-12-26)

### Análisis previo

- `index.html` cargaba un solo módulo `js/app.js`; `app.js` importaba estáticamente los 17 módulos (~193 KB de JS crudo; prod no sirve gzip/brotli).
- Núcleo + tareas (~107 KB): `app.js`, `auth.js`, `authUI.js`, `helpers.js`, `logger.js`, `store.js`, `persistence.js`, `syncEngine.js`, `clipboard.js`, `treeRenderer.js`, `views/taskView.js`.
- Diferibles (~76.5 KB): `views/finanzaView.js` (29.8 KB), `components/itemForm.js` (20.4 KB), `views/timelineView.js` (14.1 KB), `views/noteView.js` (12.2 KB).
- No necesario al inicio: `components/quickCapture.js` + `quickCaptureParser.js` (~9.4 KB). El FAB está oculto en HTML/CSS.

### Implementación aplicada

- `js/app.js` importa estáticamente solo el núcleo y `TaskView`. `NoteView`, `TimelineView`, `FinanzaView` e `ItemForm` se cargan con `import()` dinámico al primer uso (`ensureView()`, `ensureForm()`); `lazyForm` es el facade síncrono que usan las vistas para abrir el formulario cuando el módulo termine de cargar.
- `switchView()` es asíncrono, muestra `Cargando vista…` en el contenedor destino mientras carga el módulo, usa `viewSwitchToken` para descartar cargas viejas si el usuario cambia de vista y devuelve la vista lista o `null`. Los clics de resultados de búsqueda y de tags esperan la vista antes de `openDetail()`. Si el módulo falla, muestra `No se pudo cargar la vista.` y registra el error en el log.
- `prefetchModules()` precarga en tiempo libre (`requestIdleCallback` con fallback a timeout) los módulos diferidos después del primer render.
- `QuickCapture` dejó de importarse e instanciarse en el arranque; el FAB sigue oculto y los archivos se conservan.
- El loader de boot se simplificó a `#boot-line`: línea de progreso animada de 3 px debajo del nav dentro de `#app`, conectada a los mismos pasos reales (`setBootStage`). Ya no hay pantalla `#boot-screen` ni iconos. `onAuthenticated()` muestra `#app` con la línea activa durante `initApp()` y `showApp()` la oculta al terminar. CSS en `css/auth.css`, con `prefers-reduced-motion`.
- `css/base.css`: estilos de `.view-loading` y `.view-load-error`.

## 3. Archivo de más de 3 meses — RESUELTO (2026-12-26)

### Regla aplicada

- Filtro **calculado** (sin columna ni migración): `fechaCorteArchivo()` = hoy menos 3 meses calendario (ajustado a fin de mes) y `esElementoArchivado(item, now)` = tarea en estado `completada` con fecha de referencia anterior al corte. Fecha de referencia: `fecha_fin || fecha_inicio || updated`.
- Tareas activas (`pendiente`, `en_curso`, `pausada`) siempre visibles aunque sean viejas. Solo se archivan tareas completadas; notas, eventos y finanzas quedan igual (se puede extender después si hace falta).
- `TreeRenderer` acepta un tercer argumento `itemFilter`; `TaskView` lo usa para ocultar archivadas. Los hijos activos de un padre archivado se reanclan a su ancestro visible. Carpetas vacías se conservan; una carpeta cuyos únicos hijos son archivados se oculta.
- Los archivados no aparecen en el árbol normal de Tareas. `Store.search()` sigue recorriendo todos los `this.items`; resultados de búsqueda, resultados de tags y el detalle de tarea muestran la insignia `Archivado`.
- El árbol muestra un aviso discreto con el número de tareas archivadas y el detalle vacío indica que se consulten con la lupa.

### Pendiente / posible extensión

- Si se quiere archivar también notas/eventos, extender `esElementoArchivado()` y pasar el filtro a `NoteView`/`TimelineView`.
- Confirmar si el usuario prefiere otra fecha de referencia (p. ej. fecha de finalización) o 90 días fijos en lugar de 3 meses calendario.

## 4. Sección de inversión — RESUELTO (2026-12-26)

### Resultado implementado

- Ubicación: bloque/sección `Inversiones` dentro de `FinanzaView` (sin nuevo tab). Alta con `+ Nueva inversión` en el panel de detalle; acciones `+ Aporte`, `− Retiro`, `↻ Valor`, editar y eliminar; cada inversión muestra valor actual, capital neto, ganancia, rendimiento, tasa diaria y proyecciones, con historial de valoraciones y movimientos.
- Datos: sin migración. `inversion` (monto = valor actual) con hijos `inversion_movimiento` (`estado` `aporte`/`retiro`, `monto`, `fecha_inicio`) e `inversion_valoracion` (`monto`, una por fecha con upsert). `api/sync.php` agrega los tipos a `VALID_TYPES`, `aporte`/`retiro` a `VALID_ESTADOS` y los tres a `$finanzaTypes`. Los hijos internos se excluyen de `Store.search()`.
- `Store.crearInversion()` crea valoración inicial y aporte inicial si el capital es mayor a 0. `registrarMovimientoInversion()` ajusta el valor actual y valida que el retiro no supere ese valor. `actualizarValorInversion()` actualiza el valor actual y hace upsert de la valoración de la fecha. Los movimientos no crean valoración por sí solos; la siguiente actualización de valor la registra.
- `calcularMetricasInversion()` en `helpers.js`: capital neto = aportes − retiros; ganancia = valor actual − capital neto; rendimiento simple = ganancia / capital neto; tasa diaria por TWR encadenando valoraciones y flujos netos (sin contar aportes/retiros como rendimiento); proyección compuesta a 30/90/365 días con tasa constante. Sin al menos dos fechas de valoración la tasa y las proyecciones se muestran `—`.
- Verificado con `node --input-type=module --check`, `php -l api/sync.php` y prueba Node `/tmp/test_unitrack_inversion.mjs` (`INVERSION_OK`: métricas con aportes/retiros, TWR, proyecciones, métodos Store, búsqueda sin hijos internos y validación de retiro).

### Análisis previo (histórico)

- `api/sync.php` solo aceptaba `['task','note','event','carpeta','suscripcion','gasto','ahorro']`; los datos financieros se guardan en `items_finanza` (`monto DECIMAL(12,2)`, `periodicidad`, `meta`, `acumulado`, `cantidad NUMERIC(12,3)`, `precio_unitario`). Se optó por reutilizar `items` + `items_finanza` con tipos nuevos, sin tablas adicionales.

### Métricas propuestas

- Capital neto aportado = suma de aportes − suma de retiros.
- Valor actual = última valoración registrada.
- Ganancia no realizada = valor actual − capital neto aportado.
- Rendimiento simple = ganancia / capital neto aportado.
- Tasa diaria: calcular entre valoraciones consecutivas ajustando por el flujo neto del día: `r = (V_t − V_anterior − flujo_neto) / V_anterior`; encadenar tasas para rendimiento acumulado (TWR) si hay varios días.
- Proyección compuesta: `valor_futuro = valor_actual × (1 + tasa_diaria)^días`. Mostrar supuesto y permitir 30/90/365 días.
- Separar siempre aportes/retiros del rendimiento: si se suman al rendimiento, la tasa se distorsiona.

### Decisiones tomadas

- Ubicación: bloque/sección dentro de Finanzas (sin nuevo tab).
- Frecuencia de valoración: una por día (upsert por fecha).
- La valoración inicial y el aporte inicial se registran al crear la inversión (este último si el capital es mayor a 0). Un aporte o retiro actualiza el valor actual; la siguiente actualización de valor registra la valoración del día.
- Alternativa no implementada: tablas propias `inversiones`, `inversion_movimientos`, `inversion_valoraciones`; pospuesta salvo que se requiera historial masivo o consultas SQL.

## Registro de avances

- 2026-12-26: documentado el análisis anterior; pendiente implementar los puntos 2-4.
- 2026-12-26: resuelto el punto 1 (bug de tags): `#tag-results` movido dentro de `#app` y mapeo de tipos a su vista real, incluido Finanzas.
- 2026-12-26: resuelto el punto 2: carga diferida de Notas/Timeline/Finanzas/ItemForm, switchView asíncrono con token de carrera, y loader de boot de 4 pasos ligado a eventos reales.
- 2026-12-26: resuelto el punto 3: archivo calculado de tareas completadas con más de 3 meses; ocultas del árbol, buscables y marcadas como `Archivado` en búsqueda/tags/detalle.
- 2026-12-26: resuelto el punto 4: sección de inversiones dentro de Finanzas con alta, aportes, retiros, actualización de valor, historial, proyección y tasa diaria TWR; sync actualizado sin migración.
- 2026-12-26: breadcrumb de ancestros en detalle de Finanzas (gastos/productos y demás ítems) y loader lineal bajo el nav en lugar de pantalla de cuatro pasos.
- 2026-12-26: Timeline ordenado con fechas más recientes primero; clic en tarjeta corregido y tareas pueden cambiar de estado (finalizar) desde detalle y edición.
- 2026-12-26: corregido el falso «Atrasado» en Timeline: el conteo ahora es por días calendario (`calcularEstadoTimeline` en `helpers.js`) y respeta estado de tarea (`Completada`, `En curso`, `Pausada`); una tarea pendiente solo es `Atrasada` si su `fecha_fin` venció. Tipo correcto para Suscripción y Gasto; gastos pagados y pagos vencidos con etiquetas propias.
- 2026-12-26: corregido fallo al guardar inversiones: `items.type` era `VARCHAR(10)` y los tipos `inversion_movimiento`/`inversion_valoracion` (20) provocaban 500 en sync. `migration.sql` amplía `items.type` a `VARCHAR(32)` y `items_finanza.id` a `VARCHAR(64)`; migración aplicada en producción.
- 2026-12-27: Finanzas e Inversiones convertidos en acordeones exclusivos: Inversiones arriba (cerrado por defecto, con `+ Nueva inversión` en el encabezado) y Finanzas abajo (abierto por defecto, con resumen, suscripciones, gastos y ahorros). Abrir uno cierra el otro para evitar scroll entre secciones.
- 2026-12-30: resuelto el punto 6 (préstamo simple sin intereses): `prestamo` con hijos `prestamo_pago`, saldo = monto − Σ abonos, liquidación automática y reapertura, abono mayor al saldo bloqueado, cuenta de banco opcional con `origen_id` y reversión al eliminar, sección "Préstamos" en Finanzas, sync actualizado sin migración. Prueba `/tmp/test_unitrack_prestamo.mjs`. Queda pendiente la edición de abonos (no incluida).
- 2026-12-30: resuelto el punto 5 (cuentas de banco): `cuenta_banco` con movimientos hijos `cuenta_movimiento`, saldo calculado (inicial + ingresos − retiros) con sobregiro bloqueado, migración `items_finanza.origen_id` + índice, soporte en `api/sync.php` y `Store`, gasto raíz pagado/suscripción pagada/aportes y retiros de inversión con selector de cuenta obligatorio, sección "Cuentas de banco" en Finanzas y reversión/limpieza de movimientos al editar o eliminar. Queda pendiente fase 2: transferencias entre cuentas.

## Análisis: productos de gasto (2026-12-27)

Solicitud: capturar productos por cantidad + costo total (ej. 50 g / 1.5 kg por $10) con precio unitario calculado y modo unitario/total; sugerencias al escribir (lazy o precarga); recompra con precio editable y opciones de precios más usados; inputs numéricos vacíos en lugar de `0`. Sin implementar aún.

### Hallazgos (15: 4 de estado actual, 4 de modelo/datos, 4 de UX/flujo, 3 de validación)

**Estado actual / contradicciones (`C`)**

- `C1` `itemForm.js:109-116` solo ofrece `+ Agregar producto` dentro del alta de un gasto. Al editar un gasto existente (`itemForm.js:421-425`) la tabla de productos arranca vacía y `childrenData` se ignora; no hay botón para agregar producto desde el detalle de un gasto ya creado (`finanzaView.js:650-676` solo lista productos).
- `C2` El monto del producto se recalcula como `cantidad × precio_unitario` (`helpers.js:132-145`, `itemForm.js:381-383`) y `monto` solo es respaldo cuando el P.U. es 0. El total capturado no sobrevive si el P.U. se redondea.
- `C3` `items_finanza.precio_unitario` es `DECIMAL(12,2)` y `cantidad` `NUMERIC(12,3)` (`migration.sql:25-32`). Ejemplo: $10 / 1.5 kg = 6.666… → 6.67 → 1.5 × 6.67 = $10.005 → $10.01, se pierde el total exacto.
- `C4` `fz-detail-rebuy` (`finanzaView.js:390-403`) clona ítem e hijos de inmediato con el mismo precio/cantidad; no pide precio nuevo. Además, recomprar un producto crea la copia como gasto raíz (`parent_id: null`), no como producto del mismo padre.

**Modelo / datos (`D`)**

- `D1` Un producto por total no necesita un tipo nuevo: sigue siendo `gasto` hijo con `cantidad`, `precio_unitario` y `monto`. Opción mínima sin migración: guardar `monto` = total exacto y `precio_unitario = 0`; `importeGasto()` ya respeta `monto` cuando P.U. es 0 (`helpers.js:141-145`) y el P.U. mostrado se deriva como `monto / cantidad`. Alternativa: ampliar `precio_unitario` a `NUMERIC(18,6)` o agregar columna de modo; requiere migración + `sync.php`.
- `D2` `montoGastoArbol()` usa `propioGasto()` para nodos con hijos (`helpers.js:168-173`); un producto hoja en modo total sí funciona con el respaldo de `monto`, pero un gasto padre en modo total necesitaría ajustar la suma para no contar 0. Revisar antes de permitir modo total en padres con productos.
- `D3` No existe catálogo de productos ni endpoint: los productos son gastos hijos ya presentes en `store.items` (cargados completos en local/sync). El “lazy loader” no requiere red: es construir un índice local al primer foco/escritura y cachearlo; una carga por servidor sería innecesaria.
- `D4` Unidad de medida (g, kg, ml, L, pieza): `cantidad` es solo número; no hay campo `unidad`. Sin unidad, “$6.67” no dice si es por kg o por pieza y comparar presentaciones (50 g vs 1.5 kg) requiere normalizar o al menos mostrar la unidad. Fase 1 puede llevar la unidad en el título; fase 2 requeriría columna `unidad` (migración + sync + formulario).

**UX / flujo (`U`)**

- `U1` Dos modos por fila de producto: “Por unidad” (cantidad + P.U., como hoy) y “Por total” (cantidad + costo total; P.U. calculado y mostrado en solo lectura). El botón de agregar puede ofrecer ambas variantes: `+ Producto` y `+ Producto por total`.
- `U2` Sugerencias al escribir nombre: índice normalizado (trim, minúsculas, sin acentos) por título de producto, ordenado por uso reciente/frecuencia; al elegir una sugerencia rellenar nombre y, si aplica, última presentación/precio. Mostrar máximo 6-8 opciones y escapar HTML.
- `U3` Precio con opciones más usadas: para el producto escrito, agrupar precios históricos normalizados y ordenar por frecuencia y luego por uso más reciente; mostrar 3-5 opciones con contexto (`$25 · 1 L · usado 4 veces`). En modo total, la opción debe indicar si rellena total o P.U. y la cantidad/presentación.
- `U4` Recompra: sustituir el clon directo por un formulario breve precargado (productos del gasto padre o campos del producto solo) que permita cambiar cantidad y precio/total antes de crear la copia pendiente. Decidir si la copia de un producto sigue naciendo como gasto raíz (comportamiento actual) o se puede colgar de un padre.

**Validación / higiene (`V`)**

- `V1` Inputs numéricos actualmente nacen con `0`/`1` (`itemForm.js:78,93,98,296-297`; `finanzaView.js:776,834,838,857,863`) y el guardado usa `parseFloat(...) || 0` o `|| 1` (`itemForm.js:370-371,379,417-418`; `finanzaView.js:561,577-578,586-587`). Un vacío se convierte silenciosamente en 0 o 1. Deben renderizarse vacíos con `placeholder`, y validar requeridos (cantidad > 0) en lugar de asumir 1.
- `V2` El precio unitario derivado puede tener más de 2 decimales; si se muestra en tabla/detalle hay que formatearlo (p. ej. 4 decimales) sin redondear el total guardado.
- `V3` Pruebas disponibles al implementar: `node --check`, pruebas Node con stubs para cálculo de total/P.U., índice de sugerencias (frecuencia/orden/normalización), parseo de inputs vacíos y clonación de recompra; `php -l api/sync.php` solo si se toca sync/migración.

### Recomendación de arranque

1. `D1`/`U1`: modo por total usando campos existentes (`monto` exacto, `precio_unitario = 0`, P.U. derivado) y dos botones de alta; sin migración mientras no se pida unidad explícita.
2. `D3`/`U2`/`U3`: índice local perezoso de productos + autocompletado de nombre y precios frecuentes, reutilizable en alta y recompra.
3. `U4`: formulario de recompra precargado con precio editable.
4. `V1`: inputs numéricos vacíos con placeholder y validación de vacíos.

## 5. Cuentas de banco — RESUELTO (2026-12-30)

### Resultado implementado

- Datos: `cuenta_banco` (nombre en `title`, banco en `content`, `monto` = saldo inicial, estado `activa`, sin prioridad) con hijos internos `cuenta_movimiento` (`estado` `ingreso`/`retiro`, `monto` > 0, `fecha_inicio`, `title` = referencia, `origen_id` = ítem que lo generó). Sin tablas nuevas: reutiliza `items`/`items_finanza`.
- Saldo calculado: `calcularSaldoCuenta()` (`helpers.js`) y `Store.saldoCuenta()` = saldo inicial + ingresos − retiros. El sobregiro está bloqueado: la operación lanza error antes de mutar nada.
- Migración aplicada en dev: `items_finanza.origen_id VARCHAR(64) NULL` e índice `idx_items_finanza_origen` (verificado contra `information_schema` y `pg_indexes`).
- `api/sync.php`: tipos `cuenta_banco`/`cuenta_movimiento` en `VALID_TYPES` y `$finanzaTypes`, estado `ingreso` en `VALID_ESTADOS`; validación por tipo (`cuenta_movimiento`: `ingreso`/`retiro` y `monto` > 0; `cuenta_banco`: `monto` ≥ 0); `origen_id` rechaza vacío o > 64; `origen_id` en upsert, `SELECT` y `formatItem`; el upsert de `items_finanza` solo corre si el de `items` aplicó fila.
- Store: `getCuentasBanco`, `getCuentaMovimientos`, `getMovimientoPorOrigen`, `crearCuenta`, `registrarMovimientoCuenta`, `eliminarMovimientoInversion`; `createItem(data)` con `cuentaId` local no enumerable y `update(item, estadoAnterior, {cuentaId})`, `paySubscription(item, {cuentaId})`, `crearInversion`/`registrarMovimientoInversion` con `cuentaId`.

### Reglas aplicadas

- Solo el gasto raíz pagado genera un retiro por `montoGastoArbol()`; los productos hijos no mueven cuenta. Pasar a pendiente, cambiar monto o cuenta, o eliminar revierte el movimiento.
- Inversión: el aporte retira de la cuenta elegida y el retiro ingresa a la cuenta elegida; eliminar un movimiento de inversión revierte también el de cuenta.
- `delete()` borra los `cuenta_movimiento` generados por lo eliminado, encola en post-orden (hijos y movimientos antes que padres) y bloquea quitar ingresos que dejen el saldo negativo.
- `cuenta_movimiento` excluido de `Store.search()`; `cuenta_banco` abre Finanzas en búsqueda y tags.
- UI: sección "Cuentas de banco" al inicio del acordeón Finanzas con alta, detalle con saldo/movimientos/origen, edición y ajustes manuales `+ Ingreso`/`− Retiro`; selector de cuenta obligatorio (si ya hay cuentas) en gasto raíz pagado, suscripción pagada y aportes/retiros de inversión; los productos hijos no lo piden.

### Verificación

- `php -l api/sync.php` y `node --check` en `js/store.js`, `js/helpers.js`, `js/app.js`, `js/components/itemForm.js`, `js/views/finanzaView.js`.
- Pruebas Node: `/tmp/test_unitrack_cuentas.mjs` (`CUENTAS_OK`), `/tmp/test_unitrack_inversion.mjs` (`INVERSION_OK`), `/tmp/test_unitrack_changes.mjs` (`CAMBIOS_UNITRACK_OK`).
- Auditoría: 7 hallazgos corregidos.

### Pendiente (fase 2)

- Transferencias entre cuentas.

## 6. Préstamo simple — RESUELTO (2026-12-30)

### Resultado implementado

- Datos: sin migración; reutiliza `items`/`items_finanza`. `prestamo` es el ítem padre (`monto` original > 0, `content` = contraparte, `periodicidad` reutilizada como dirección `por_cobrar`|`por_pagar`, estado `activo`|`liquidado`, `fecha_inicio`, tags) con hijos internos `prestamo_pago` (`monto` = abono > 0, `fecha_inicio`, `estado` = `abono`, `title` = referencia).
- `api/sync.php`: tipos `prestamo`/`prestamo_pago` en `VALID_TYPES` y `$finanzaTypes`; estados `activo`, `liquidado` y `abono` en `VALID_ESTADOS`; validación por tipo (`prestamo`: `monto` > 0, `estado` ∈ {`activo`,`liquidado`}, `periodicidad` ∈ {`por_cobrar`,`por_pagar`}; `prestamo_pago`: `monto` > 0 y `estado` = `abono`).
- Store: `getPrestamos()`, `getPrestamoPagos()`, `crearPrestamo({title, content, tags, direccion, monto, fechaInicio, cuentaId})`, `registrarPagoPrestamo(prestamoId, monto, fecha, cuentaId, referencia)`, `eliminarPagoPrestamo(pagoId)`. `helpers.js`: `calcularSaldoPrestamo()` y `esPrestamoPorCobrar()`.
- `prestamo_pago` excluido de `Store.search()`; `prestamo` abre Finanzas en búsqueda y tags (`js/app.js`).
- UI: sección "Préstamos" dentro del acordeón Finanzas con alta (`+ Nuevo préstamo`), detalle con saldo, abonos y eliminar, y edición que restringe monto/dirección si ya hay abonos.

### Reglas aplicadas

- Saldo pendiente = `monto` original − Σ abonos, sin intereses.
- Liquidación automática al saldo 0 (tolerancia 0.005) y reapertura a `activo` al eliminar un abono.
- Un abono mayor al saldo pendiente se bloquea.
- Cuenta de banco OPCIONAL con `origen_id`: un préstamo `por_cobrar` al crear genera retiro y uno `por_pagar` ingreso; cada abono mueve la cuenta al sentido opuesto (ingreso al cobrar, retiro al pagar). Default de cuenta al abonar = cuenta del préstamo; sobregiro bloqueado; eliminar un pago o el préstamo revierte sus movimientos (`delete()` borra hijos y `cuenta_movimiento` con `origen_id`).

### Verificación

- `php -l api/sync.php` y `node --check` en `js/store.js`, `js/helpers.js`, `js/app.js`, `js/views/finanzaView.js`.
- Prueba Node `/tmp/test_unitrack_prestamo.mjs`.

### Pendientes

- Sin intereses por diseño.
- Edición de abonos no incluida (solo alta y eliminación).

## Alarmas con sonido — RESUELTO (2026-12-30)

Requerimiento del usuario: alertas a ciertas horas con alarmas programables y un sonido proporcionado por el usuario. Implementado con tipo `alarma` bajo carpeta canónica `Alarmas`, `hora`/`dias` en `items_finanza` (migración), sincronización validada, vista `Alarmas` (crear, pausar/activar, editar, eliminar), y `js/alarmas.js` que revisa cada 15 s y suena `sounds/alarm.mp3` en loop con aviso Detener (solo con la app abierta; sin PWA/Service Worker). Prueba Node `/tmp/test_unitrack_alarmas.mjs` (`ALARMAS_OK`).

- 2026-12-30: paso 2 del formulario `+`: `TIPOS_FORM` incluye `inversion`, `cuenta_banco` y `prestamo`; el alta usa adaptadores a `Store.crearInversion/crearCuenta/crearPrestamo`, con campos condicionales (banco, dirección, cuenta opcional, etiqueta de monto y fecha). Edición de estos tipos sigue en el detalle de Finanzas.
