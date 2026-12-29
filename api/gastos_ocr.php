<?php
declare(strict_types=1);

/**
 * POST /api/gastos_ocr.php — valida una FOTO de recibo (campo multipart
 * `foto`), la guarda fuera del docroot y encola un trabajo en `ocr_trabajos`.
 * El OCR corre después por cron (api/ocr/procesar_trabajos.php); la respuesta
 * es 202 con `trabajo_id` y el estado se consulta en gastos_ocr_estado.php.
 */

require __DIR__ . '/db.php';
require __DIR__ . '/ocr/OcrSubida.php';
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

$header = (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
$sessionToken = (string) ($_SESSION['csrf_token'] ?? '');
if ($header === '' || $sessionToken === '' || !hash_equals($sessionToken, $header)) {
  responder(403, ['ok' => false, 'error' => 'CSRF token inválido']);
}

if (!isset($_FILES['foto']) || !is_array($_FILES['foto'])) {
  responder(400, ['ok' => false, 'error' => 'Falta el archivo foto']);
}

$archivo = $_FILES['foto'];
$errorSubida = (int) ($archivo['error'] ?? UPLOAD_ERR_NO_FILE);
if ($errorSubida !== UPLOAD_ERR_OK) {
  responder(400, ['ok' => false, 'error' => 'Error al recibir la foto']);
}

$tmp = (string) ($archivo['tmp_name'] ?? '');
if ($tmp === '' || !is_uploaded_file($tmp)) {
  responder(400, ['ok' => false, 'error' => 'Archivo de foto inválido']);
}

$tamano = @filesize($tmp);
if ($tamano === false || $tamano <= 0 || $tamano > OcrSubida::MAX_BYTES) {
  responder(422, ['ok' => false, 'error' => 'La foto debe pesar como máximo 8 MB']);
}

$ext = OcrSubida::extensionParaMime($tmp);
if ($ext === null) {
  responder(422, ['ok' => false, 'error' => 'Solo se aceptan fotos JPEG, PNG o WebP']);
}

const MAX_TRABAJOS_ACTIVOS = 3;

try {
  $activosStmt = $pdo->prepare(
    "SELECT COUNT(*) FROM ocr_trabajos WHERE user_id = :user_id AND estado IN ('pendiente', 'procesando')"
  );
  $activosStmt->execute(['user_id' => $userId]);
  $activos = (int) $activosStmt->fetchColumn();
} catch (PDOException $e) {
  responder(500, ['ok' => false, 'error' => 'No se pudo iniciar el OCR']);
}
if ($activos >= MAX_TRABAJOS_ACTIVOS) {
  responder(429, ['ok' => false, 'error' => 'Ya hay demasiados OCR en curso para este usuario']);
}

try {
  if (!OcrAlmacen::permitirTasa((string) $userId)) {
    responder(429, ['ok' => false, 'error' => 'Límite de 20 OCR por hora alcanzado']);
  }
  $fotoId = OcrAlmacen::guardar($tmp, $ext);
} catch (RuntimeException $e) {
  responder(500, ['ok' => false, 'error' => 'No se pudo almacenar la foto']);
}

try {
  $insertStmt = $pdo->prepare(
    "INSERT INTO ocr_trabajos (user_id, foto_ruta) VALUES (:user_id, :foto_ruta) RETURNING id"
  );
  $insertStmt->execute(['user_id' => $userId, 'foto_ruta' => $fotoId]);
  $trabajoId = (string) $insertStmt->fetchColumn();
  if ($trabajoId === '') {
    throw new RuntimeException('No se obtuvo el identificador del trabajo.');
  }
} catch (Throwable $e) {
  // Si falla el encolado se borra la foto recién guardada para no dejar
  // recibos huérfanos ocupando disco.
  OcrAlmacen::borrar($fotoId);
  responder(500, ['ok' => false, 'error' => 'No se pudo encolar el OCR']);
}

responder(202, [
  'ok' => true,
  'trabajo_id' => $trabajoId,
  'estado' => 'pendiente',
  'foto_id' => $fotoId,
]);
