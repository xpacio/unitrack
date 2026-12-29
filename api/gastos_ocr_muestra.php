<?php
declare(strict_types=1);

/**
 * POST /api/gastos_ocr_muestra.php — registra una muestra de auditoría OCR
 * (foto, tipo detectado, campos detectados y corregidos) o actualiza la
 * corrección de una muestra existente del usuario autenticado.
 */

require __DIR__ . '/db.php';
require __DIR__ . '/ocr/OcrAlmacen.php';

header('Content-Type: application/json');

/** @param array<string, mixed> $datos */
function responder(int $codigo, array $datos): never
{
  http_response_code($codigo);
  echo json_encode($datos, JSON_UNESCAPED_UNICODE);
  exit;
}

if (!isset($_SESSION['user_id'])) {
  responder(401, ['ok' => false, 'error' => 'No autenticado']);
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
  responder(405, ['ok' => false, 'error' => 'Method not allowed']);
}

$userId = (int) $_SESSION['user_id'];
const MAX_BODY_BYTES = 32768;

$header = (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
$sessionToken = (string) ($_SESSION['csrf_token'] ?? '');
if ($header === '' || $sessionToken === '' || !hash_equals($sessionToken, $header)) {
  responder(403, ['ok' => false, 'error' => 'CSRF token inválido']);
}

$raw = (string) file_get_contents('php://input');
if (strlen($raw) > MAX_BODY_BYTES) {
  responder(413, ['ok' => false, 'error' => 'El cuerpo excede 32 KB']);
}

$body = json_decode($raw, true);
if (!is_array($body)) {
  responder(400, ['ok' => false, 'error' => 'JSON inválido']);
}

/** Limpia un tipo textual; vacío o no-string queda null. */
function tipoLimpio(mixed $valor): ?string
{
  if (!is_string($valor)) {
    return null;
  }
  $texto = trim($valor);
  return $texto === '' ? null : $texto;
}

/** Estado según el tipo final: desconocido o vacío queda pendiente. */
function estadoPara(?string $tipo): string
{
  if ($tipo === null || strcasecmp($tipo, 'desconocido') === 0) {
    return 'pendiente';
  }
  return 'confirmada';
}

/** Lista de llaves cuyo valor difiere entre detectado y corregido. */
function camposCambiados(array $detectado, array $corregido): array
{
  $claves = array_unique(array_merge(array_keys($detectado), array_keys($corregido)));
  $cambiados = [];
  foreach ($claves as $clave) {
    if (!array_key_exists($clave, $detectado)
      || !array_key_exists($clave, $corregido)
      || $detectado[$clave] !== $corregido[$clave]) {
      $cambiados[] = (string) $clave;
    }
  }
  sort($cambiados);
  return $cambiados;
}

/** Construye un literal text[] de PostgreSQL con elementos escapados. */
function pgTextArray(array $valores): string
{
  if ($valores === []) {
    return '{}';
  }
  $partes = array_map(
    static fn (string $v): string => '"' . str_replace(
      ['\\', '"', "\n", "\r"],
      ['\\\\', '\\"', '\\n', '\\r'],
      $v
    ) . '"',
    $valores
  );
  return '{' . implode(',', $partes) . '}';
}

// Actualización de una muestra existente del usuario.
if (isset($body['id']) && is_string($body['id']) && $body['id'] !== '') {
  $id = trim($body['id']);
  if (!preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $id)) {
    responder(400, ['ok' => false, 'error' => 'id inválido']);
  }

  $tipoCorregido = array_key_exists('tipo_corregido', $body)
    ? tipoLimpio($body['tipo_corregido'])
    : null;
  $estado = estadoPara($tipoCorregido);

  try {
    $stmt = $pdo->prepare(
      'UPDATE ocr_muestras
       SET tipo_corregido = :tipo_corregido, estado = :estado, updated = now()
       WHERE id = :id AND user_id = :user_id
       RETURNING id, estado'
    );
    $stmt->execute([
      'tipo_corregido' => $tipoCorregido,
      'estado' => $estado,
      'id' => $id,
      'user_id' => $userId,
    ]);
    $fila = $stmt->fetch();
  } catch (PDOException $e) {
    responder(500, ['ok' => false, 'error' => 'No se pudo actualizar la muestra']);
  }

  if (!$fila) {
    responder(404, ['ok' => false, 'error' => 'Muestra no encontrada']);
  }

  responder(200, ['ok' => true, 'id' => $fila['id'], 'estado' => $fila['estado']]);
}

// Creación de una nueva muestra.
$fotoId = $body['foto_id'] ?? null;
if (!is_string($fotoId) || !preg_match('/^[0-9]{4}\/[A-Za-z0-9][A-Za-z0-9._-]*\.[A-Za-z0-9]+$/', $fotoId)) {
  responder(400, ['ok' => false, 'error' => 'foto_id inválido']);
}

$rutaFoto = OcrAlmacen::rutaDe($fotoId);
$baseReal = realpath(OcrAlmacen::BASE);
$fotoReal = realpath($rutaFoto);
if ($baseReal === false || $fotoReal === false
  || !str_starts_with($fotoReal, $baseReal . DIRECTORY_SEPARATOR)
  || !is_file($fotoReal)) {
  responder(404, ['ok' => false, 'error' => 'La foto no existe']);
}

$via = tipoLimpio($body['via'] ?? null);
$tipoDetectado = tipoLimpio($body['tipo_detectado'] ?? null);
$tipoCorregido = array_key_exists('tipo_corregido', $body)
  ? tipoLimpio($body['tipo_corregido'])
  : $tipoDetectado;
$estado = estadoPara($tipoCorregido);

$detectado = $body['detectado'] ?? [];
$corregido = $body['corregido'] ?? [];
if (!is_array($detectado) || !is_array($corregido)) {
  responder(400, ['ok' => false, 'error' => 'detectado y corregido deben ser objetos']);
}

$textoOcr = $body['texto_ocr'] ?? null;
if ($textoOcr !== null) {
  if (!is_string($textoOcr)) {
    responder(400, ['ok' => false, 'error' => 'texto_ocr inválido']);
  }
  if (strlen($textoOcr) > MAX_BODY_BYTES) {
    responder(413, ['ok' => false, 'error' => 'texto_ocr excede 32 KB']);
  }
  if (trim($textoOcr) === '') {
    $textoOcr = null;
  }
}

$itemId = $body['item_id'] ?? null;
if ($itemId !== null && $itemId !== '') {
  if (!is_string($itemId)) {
    responder(400, ['ok' => false, 'error' => 'item_id inválido']);
  }
  try {
    $stmtItem = $pdo->prepare('SELECT 1 FROM items WHERE id = :id AND user_id = :user_id');
    $stmtItem->execute(['id' => $itemId, 'user_id' => $userId]);
    if (!$stmtItem->fetchColumn()) {
      responder(404, ['ok' => false, 'error' => 'Item no encontrado']);
    }
  } catch (PDOException $e) {
    responder(500, ['ok' => false, 'error' => 'No se pudo validar el item']);
  }
} else {
  $itemId = null;
}

$campos = camposCambiados($detectado, $corregido);
$jsonDetectado = json_encode((object) $detectado, JSON_UNESCAPED_UNICODE);
$jsonCorregido = json_encode((object) $corregido, JSON_UNESCAPED_UNICODE);

try {
  $stmt = $pdo->prepare(
    'INSERT INTO ocr_muestras
       (user_id, foto_ruta, via, tipo_detectado, tipo_corregido, detectado, corregido,
        campos_cambiados, texto_ocr, estado, item_id)
     VALUES
       (:user_id, :foto_ruta, :via, :tipo_detectado, :tipo_corregido, CAST(:detectado AS jsonb),
        CAST(:corregido AS jsonb), CAST(:campos AS text[]), :texto_ocr, :estado, :item_id)
     RETURNING id'
  );
  $stmt->execute([
    'user_id' => $userId,
    'foto_ruta' => $fotoId,
    'via' => $via,
    'tipo_detectado' => $tipoDetectado,
    'tipo_corregido' => $tipoCorregido,
    'detectado' => $jsonDetectado,
    'corregido' => $jsonCorregido,
    'campos' => pgTextArray($campos),
    'texto_ocr' => $textoOcr,
    'estado' => $estado,
    'item_id' => $itemId,
  ]);
  $nuevaId = (string) $stmt->fetchColumn();
} catch (PDOException $e) {
  responder(500, ['ok' => false, 'error' => 'No se pudo guardar la muestra']);
}

responder(200, ['ok' => true, 'id' => $nuevaId]);
