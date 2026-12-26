# UniTrack — instrucciones para agentes

Las convenciones globales de OpenCode aplican; este archivo agrega únicamente el contexto y las reglas específicas de UniTrack. No reemplaza las instrucciones globales.

## Arquitectura verificada

- Frontend JavaScript con módulos ES nativos, sin framework ni build step; CSS vanilla.
- Backend PHP 8+ procedural. La aplicación usa `localStorage` como almacenamiento offline-first y se conecta a PostgreSQL por la API PHP.
- `js/app.js`: bootstrap, navegación y consola de telemetría accesible bajo `.nav-bar`; `js/store.js`: CRUD, persistencia y sincronización. `js/views/` y `js/components/`: vistas y componentes.
- `js/treeRenderer.js` filtra el árbol por tipos: Tareas muestra `carpeta`/`task`, Notas `carpeta`/`note`; una carpeta solo aparece si está vacía o contiene elementos de la vista y los hijos ocultos se cuelgan de su ancestro visible. Timeline sigue mostrando todos los tipos con fecha.
- La consola telemétrica conserva los mensajes en una cola FIFO durante ráfagas y los presenta en orden; agrupa errores idénticos consecutivos con contador. La salida se activa después de más de 5 desplazamientos o 2 s de inactividad, con 500 ms de salida.
- Log de actividad visible en la app: `js/logger.js` emite `app-log`; `js/app.js` muestra los últimos mensajes junto al brand sin cola ni retraso y guarda el historial en el modal `#modal-log`, accesible desde el botón Log del menú de usuario. Los errores se cuentan en el badge del icono de usuario y el brand pasa a lima en éxitos, amarillo mientras haya error y azul al quedar todo bien.
- `Store.save()` emite `local-save-status-changed` sin ocultar errores; `sync-status-changed` expone `syncResult` (`success`, `error` u `offline`), relevancia, `syncInitial` y `syncAuto` para que la consola avise fallos iniciales sin repetir el sondeo automático vacío. El merge y su checkpoint solo se confirman tras persistir.
- `js/quickCaptureParser.js`: parser puro de texto para captura rápida; `js/components/quickCapture.js`: FAB móvil persistente fuera de `.view-container`, crea elementos mediante `createItem()` y `Store.add()`.
- `api/auth.php` y `api/sync.php`: endpoints de autenticación y sincronización. No deduzcas su comportamiento de seguridad ni el contrato completo de la API por sus nombres: verifica el código antes de documentarlo o modificarlo.

## Datos y configuración

- `migration.sql` modifica `items` para asociarla con `users` y crea `items_finanza`; no es el esquema inicial completo, pues presupone que `items` ya existe.
- `items_finanza.cantidad` es `NUMERIC(12,3)`: acepta cantidades decimales hasta 3 decimales. `api/sync.php` valida cantidad numérica entre `0.001` y `999999999.999` con máximo 3 decimales y la devuelve como número; el upsert de `items_finanza` solo se aplica si el item pertenece al usuario autenticado.
- Estado de gastos: un gasto producto hereda `pagado` de su padre gasto (`esGastoPagado()`), y `Store.update(item, estadoAnterior)` cascadea `pagado`/`pendiente` a los productos gasto al cambiar el estado del padre. Al crear un gasto pagado con productos, los productos nacen pagados.
- El esquema y las instrucciones de setup del `README.md` están desactualizados frente a la migración. Verifica el SQL y el código actuales antes de documentar setup o asumir el modelo.
- `api/config.php` está excluido de Git; `api/config.example.php` es la plantilla. No expongas ni agregues credenciales reales al repositorio.
- No trates el modelo de dominio como inmutable: confirma los cambios vigentes antes de modificar tablas, campos o su significado.

## Convenciones de cambios

- JavaScript: módulos nativos, indentación de 2 espacios y `camelCase`. No agregues framework, bundler ni build step sin decisión explícita. No renombres código existente por estilo.
- PHP nuevo o refactorizado: `declare(strict_types=1)`, PDO con DSN `pgsql:` y consultas SQL parametrizadas. Conserva la arquitectura existente; no migres código ajeno al alcance solo por uniformidad.
- Antes de cada commit, sincroniza las secciones pertinentes de este archivo con los cambios de arquitectura, flujos, datos, testing, seguridad o glosario, según las reglas globales.

## Pruebas

- No hay una suite ni comandos de prueba confirmados. Inspecciona el repositorio antes de elegir gates; no inventes comandos. Ejecuta las pruebas reales disponibles y reporta qué se verificó.

## Delegación

- Usa subagentes únicamente con **GPT-6 Luna** o **Big Pickle**. Si ninguno está disponible, detente y consulta al usuario; no sustituyas por otro modelo.
