<?php
declare(strict_types=1);

/**
 * procesar_trabajos.php — CLI que procesa trabajos OCR pendientes de
 * `ocr_trabajos`. Lo ejecuta cron cada 3 minutos:
 *   php api/ocr/procesar_trabajos.php
 *
 * Reclama un trabajo a la vez con FOR UPDATE SKIP LOCKED, lo lee con
 * OcrReader y guarda el resultado en `resultado` (jsonb). Si falla, reintenta
 * hasta 2 intentos y luego lo marca `error`. Recupera trabajos que quedaron
 * `procesando` más de 10 minutos (proceso caído). Sale con 0.
 */

if (PHP_SAPI !== 'cli') {
  http_response_code(403);
  exit;
}

if (!defined('UNITRACK_GUARD')) {
  define('UNITRACK_GUARD', true);
}

$config = require __DIR__ . '/../config.php';

require_once __DIR__ . '/OcrAlmacen.php';
require_once __DIR__ . '/OcrReader.php';

const MAX_POR_CORRIDA = 3;
const MAX_INTENTOS = 2;
const BYTES_TEXTO = 20000;

function logLinea(string $mensaje): void
{
  echo '[' . date('Y-m-d H:i:s') . '] ' . $mensaje . PHP_EOL;
}

try {
  $dsn = "pgsql:host={$config['host']};port={$config['port']};dbname={$config['dbname']}";
  $pdo = new PDO($dsn, $config['user'], $config['password'], [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
  ]);
} catch (PDOException $e) {
  logLinea('Error de conexión a la base: ' . $e->getMessage());
  exit(0);
}

// Recupera trabajos que quedaron en `procesando` por más de 10 minutos.
try {
  $recuperar = $pdo->prepare(
    "UPDATE ocr_trabajos
        SET estado = CASE WHEN intentos < :max THEN 'pendiente' ELSE 'error' END,
            error = CASE WHEN intentos < :max THEN error ELSE COALESCE(error, 'Proceso interrumpido') END,
            iniciado = CASE WHEN intentos < :max THEN NULL ELSE iniciado END,
            updated = now()
      WHERE estado = 'procesando' AND iniciado < now() - interval '10 minutes'
      RETURNING id"
  );
  $recuperar->execute(['max' => MAX_INTENTOS]);
  $recuperadas = $recuperar->fetchAll(PDO::FETCH_COLUMN);
  if ($recuperadas !== []) {
    logLinea('Trabajos recuperados de procesando: ' . implode(',', $recuperadas));
  }
} catch (PDOException $e) {
  logLinea('Error al recuperar trabajos atorados: ' . $e->getMessage());
}

$reclamarSql = "UPDATE ocr_trabajos
   SET estado = 'procesando', iniciado = now(), intentos = intentos + 1, updated = now()
 WHERE id = (
   SELECT id FROM ocr_trabajos
    WHERE estado = 'pendiente'
    ORDER BY created
    LIMIT 1
    FOR UPDATE SKIP LOCKED
 )
 RETURNING id, user_id, foto_ruta, intentos";
$reclamarStmt = $pdo->prepare($reclamarSql);
$okStmt = $pdo->prepare(
  "UPDATE ocr_trabajos
      SET estado = 'listo', resultado = CAST(:resultado AS jsonb), via = :via,
          error = NULL, updated = now()
    WHERE id = :id"
);
$falloStmt = $pdo->prepare(
  "UPDATE ocr_trabajos
      SET estado = :estado, error = :error,
          iniciado = CASE WHEN :estado2 = 'pendiente' THEN NULL ELSE iniciado END,
          updated = now()
    WHERE id = :id"
);

for ($n = 0; $n < MAX_POR_CORRIDA; $n++) {
  try {
    $reclamarStmt->execute();
    $trabajo = $reclamarStmt->fetch();
  } catch (PDOException $e) {
    logLinea('Error al reclamar trabajo: ' . $e->getMessage());
    break;
  }
  if (!$trabajo) {
    break;
  }

  $id = (string) $trabajo['id'];
  $fotoRuta = (string) $trabajo['foto_ruta'];
  $intentos = (int) $trabajo['intentos'];

  try {
    $resultado = (new OcrReader())->leer(OcrAlmacen::rutaDe($fotoRuta));
    $texto = (string) ($resultado['texto'] ?? '');
    if (strlen($texto) > BYTES_TEXTO) {
      $texto = mb_strcut($texto, 0, BYTES_TEXTO, 'UTF-8');
    }
    $payload = [
      'via' => $resultado['via'] ?? null,
      'tipo' => $resultado['tipo'] ?? 'desconocido',
      'confianza' => $resultado['confianza'] ?? 0,
      'confiable' => (bool) ($resultado['confiable'] ?? false),
      'campos' => $resultado['campos'] ?? [],
      'texto' => $texto,
    ];
    $json = json_encode($payload, JSON_UNESCAPED_UNICODE);
    if ($json === false) {
      throw new RuntimeException('No se pudo serializar el resultado OCR.');
    }
    $okStmt->execute([
      'resultado' => $json,
      'via' => is_string($payload['via']) ? $payload['via'] : null,
      'id' => $id,
    ]);
    logLinea("Trabajo $id listo (via {$payload['via']}, tipo {$payload['tipo']}).");
  } catch (Throwable $e) {
    $mensaje = mb_substr($e->getMessage(), 0, 1000, 'UTF-8');
    $estado = $intentos < MAX_INTENTOS ? 'pendiente' : 'error';
    try {
      $falloStmt->execute([
        'estado' => $estado,
        'estado2' => $estado,
        'error' => $mensaje,
        'id' => $id,
      ]);
    } catch (PDOException $e2) {
      logLinea("Trabajo $id falló y no se pudo actualizar el estado: " . $e2->getMessage());
      continue;
    }
    logLinea("Trabajo $id falló (intento $intentos/" . MAX_INTENTOS . ") -> $estado: $mensaje");
  }
}

exit(0);
