# UniTrack — pendientes y plan de trabajo

Actualizado: 2026-12-26. Base: `e7146b9 feat(ui): pantalla de carga inicial y ocultar botón de captura rápida` (pusheado y desplegado).

Este archivo conserva el análisis y las decisiones propuestas para no depender del historial de la conversación. Cuando se implemente un punto, mover el resultado a `AGENTS.md` y marcar aquí lo que siga pendiente.

## Estado verificado del entorno

- Repo local/dev: `/var/www/unitrack`, rama `main`, remoto `git@github.com:xpacio/unitrack.git`.
- Dev: `http://127.0.0.1:8090/` (`unitrack-dev.service`, PHP built-in server como `www-data`).
- Producción: `root@74.208.224.176:/var/www/unitrack`, `https://unitrack.alvar3z.nl/`, lighttpd 1.4.79 + PHP 8.4 FPM.
- `api/config.php` es local de cada entorno y está excluido de Git. **Nunca copiarlo entre dev y prod.** MD5 de producción al último control: `efb91ba5230d62181e5e4f8cb9db67`.
- Política de caché: sin `?v=`; lighttpd envía `Cache-Control: no-cache, must-revalidate` para `.js` y `.css`, con `ETag`/`Last-Modified`.
- Publicación por defecto: commit en español `tipo(alcance): descripción` + push + rsync con `-R` de los archivos modificados (sin `api/config.php`) + verificación MD5/HTTP. Respaldar producción antes.
- Subagentes: solo GPT-6 Luna o Big Pickle; no están disponibles, así que no se usan.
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

## 2. Carga diferida + loader visual

### Análisis actual

- `index.html` carga un solo módulo `js/app.js`; `app.js` importa estáticamente los 17 módulos (~193 KB de JS crudo; prod no sirve gzip/brotli).
- Núcleo + tareas (~107 KB): `app.js`, `auth.js`, `authUI.js`, `helpers.js`, `logger.js`, `store.js`, `persistence.js`, `syncEngine.js`, `clipboard.js`, `treeRenderer.js`, `views/taskView.js`.
- Diferibles (~76.5 KB): `views/finanzaView.js` (29.8 KB), `components/itemForm.js` (20.4 KB), `views/timelineView.js` (14.1 KB), `views/noteView.js` (12.2 KB).
- No necesario al inicio: `components/quickCapture.js` + `quickCaptureParser.js` (~9.4 KB). El FAB está oculto en HTML/CSS; `initApp()` aún lo construye.

### Propuesta

- Cargar núcleo + Tareas primero; mantener el boot actual mientras `auth.checkSession()` y la carga local terminan.
- Convertir a `import()` dinámico las vistas Notas, Timeline y Finanzas; cargar `ItemForm` bajo demanda. Pasar `form`/dependencias a las vistas al construirlas.
- Hacer `switchView()`, resultados de búsqueda y tags tolerantes a carga asíncrona (esperar módulo antes de `openDetail()`; evitar carreras si el usuario cambia de vista rápido).
- Quitar `QuickCapture` del arranque o cargarlo solo si se vuelve a habilitar.
- Alternativa: precargar con `requestIdleCallback` después del primer render, sin bloquear el arranque.

### Loader visual (idea del usuario, no copiar demo)

- El archivo `/tmp/opencode/deepseek_html_20261226_047851.html` (~8.9 KB con demo/controles) es solo una referencia visual; CSS/JS limpio sería ~2-3 KB inline.
- Es barato como capa visual, pero solo vale la pena si los iconos/etapas se ligan a eventos reales: sesión, datos locales, sincronización y vista inicial lista. Sin loop falso, sin controles de demo y sin promesas de progreso que no existan.
- Si al integrar carga diferida no aporta información real, descartarlo y conservar la cinta de boot actual (`#boot-screen`).

## 3. Archivo de más de 3 meses

### Regla propuesta

- Filtro **calculado** (sin columna ni migración): un elemento se considera archivado cuando es antiguo respecto a hoy (3 meses calendario) y ya no está activo.
- Tareas activas (`pendiente`, `en_curso`, `pausada`) siempre visibles aunque sean viejas; se archivan tareas terminadas (`completada`) antiguas. Evaluar incluir después notas/eventos; no aplica a finanzas.
- Fecha de referencia propuesta para tareas: `fecha_fin || fecha_inicio || updated`; para notas/eventos: `fecha_inicio || updated` (confirmar al implementar).
- Los archivados no aparecen en el árbol normal de Tareas. `TreeRenderer` ya reancla hijos visibles de padres ocultos, por lo que un hijo activo de un padre archivado sigue visible.
- `Store.search()` ya recorre todos los `this.items`; los archivados siguen siendo encontrables y se marcan con “Archivado” en el resultado/detalle. El clic en tags que incluya archivados también debe mostrar la marca.
- Posible sección/aviso “Archivado” en el detalle y contador de archivados; no crear una vista de navegación aparte si solo se consulta por búsqueda.

### Pendiente de confirmar

- Si “3 meses” es calendario o 90 días. Se propone calendario.
- Si el archivo aplica solo a tareas (mínimo recomendado) o también a notas/eventos/timeline.

## 4. Sección de inversión

### Alcance y restricción técnica

- No es solo UI: `api/sync.php` acepta solo `VALID_TYPES = ['task','note','event','carpeta','suscripcion','gasto','ahorro']`; los datos financieros se guardan en `items_finanza` (`monto DECIMAL(12,2)`, `periodicidad`, `meta`, `acumulado`, `cantidad NUMERIC(12,3)`, `precio_unitario`).
- Para no romper el sync offline, el MVP más simple es reutilizar `items` + `items_finanza`:
  - Inversión: tipo `inversion`.
  - Aportes/retiros y valoraciones: ítems hijos con `parent_id` de la inversión, `monto` en `items_finanza`, `fecha_inicio` como fecha del movimiento/valoración y un campo existente (p. ej. `periodicidad`) o tipos separados para distinguir aporte/retiro/valoración.
  - Agregar los tipos nuevos a `VALID_TYPES` y `$finanzaTypes` en `api/sync.php`; sin tabla nueva para el MVP. Actualizar `Store`/búsqueda para no mezclar registros internos con resultados normales.
- Alternativa más estructurada (más costo): tablas nuevas `inversiones`, `inversion_movimientos`, `inversion_valoraciones` y extender el contrato de sync. Posponer salvo que se requiera historial masivo o consultas SQL.

### Métricas propuestas

- Capital neto aportado = suma de aportes − suma de retiros.
- Valor actual = última valoración registrada.
- Ganancia no realizada = valor actual − capital neto aportado.
- Rendimiento simple = ganancia / capital neto aportado.
- Tasa diaria: calcular entre valoraciones consecutivas ajustando por el flujo neto del día: `r = (V_t − V_anterior − flujo_neto) / V_anterior`; encadenar tasas para rendimiento acumulado (TWR) si hay varios días.
- Proyección compuesta: `valor_futuro = valor_actual × (1 + tasa_diaria)^días`. Mostrar supuesto y permitir 30/90/365 días.
- Separar siempre aportes/retiros del rendimiento: si se suman al rendimiento, la tasa se distorsiona.

### Decisiones por confirmar al implementar

- Ubicación: bloque/sección dentro de Finanzas (recomendado para no sumar otro tab) o quinto elemento de navegación.
- Frecuencia de valoración: una por día (recomendado para tasa diaria) o cada actualización del usuario.
- Si la valoración inicial se registra automáticamente al crear la inversión y si un aporte/retiro también actualiza el valor actual o solo el capital.

## Registro de avances

- 2026-12-26: documentado el análisis anterior; pendiente implementar los puntos 2-4.
- 2026-12-26: resuelto el punto 1 (bug de tags): `#tag-results` movido dentro de `#app` y mapeo de tipos a su vista real, incluido Finanzas.
