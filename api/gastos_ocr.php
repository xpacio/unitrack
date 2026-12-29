<?php
declare(strict_types=1);

/**
 * POST /api/gastos_ocr.php — lee una FOTO de recibo (campo multipart `foto`),
 * la guarda fuera del docroot, corre OcrReader y devuelve campos prellenados
 * para un gasto. No toca base de datos: el OCR es solo lectura del recibo.
 */

require __DIR__ . '/db.php';
require __DIR__ . '/ocr/OcrSubida.php';
require __DIR__ . '/ocr/OcrAlmacen.php';
require __DIR__ . '/ocr/OcrReader.php';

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

$userId = (string) $_SESSION['user_id'];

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

try {
  $candado = OcrAlmacen::bloquear($userId);
} catch (RuntimeException $e) {
  responder(500, ['ok' => false, 'error' => 'No se pudo iniciar el OCR']);
}
if ($candado === null) {
  responder(429, ['ok' => false, 'error' => 'Ya hay un OCR en curso para este usuario']);
}

try {
  if (!OcrAlmacen::permitirTasa($userId)) {
    OcrAlmacen::liberar($candado);
    responder(429, ['ok' => false, 'error' => 'Límite de 20 OCR por hora alcanzado']);
  }
  $fotoId = OcrAlmacen::guardar($tmp, $ext);
} catch (RuntimeException $e) {
  OcrAlmacen::liberar($candado);
  responder(500, ['ok' => false, 'error' => 'No se pudo almacenar la foto']);
}

try {
  $resultado = (new OcrReader())->leer(OcrAlmacen::rutaDe($fotoId));
} catch (Throwable $e) {
  // Decisión: si el OCR falla se borra la foto recién guardada para no dejar
  // recibos huérfanos ocupando disco; el usuario vuelve a intentar con otra foto.
  OcrAlmacen::borrar($fotoId);
  OcrAlmacen::liberar($candado);
  responder(422, ['ok' => false, 'error' => 'No se pudo leer el recibo: ' . $e->getMessage()]);
}
OcrAlmacen::liberar($candado);

// El texto OCR puede ser largo; se recorta a ~20 000 bytes (sin partir UTF-8)
// para mantener la respuesta razonable al enviarlo luego en la muestra.
$texto = (string) ($resultado['texto'] ?? '');
if (strlen($texto) > 20000) {
  $texto = mb_strcut($texto, 0, 20000, 'UTF-8');
}

responder(200, [
  'ok' => true,
  'foto_id' => $fotoId,
  'campos' => $resultado['campos'],
  'tipo' => $resultado['tipo'],
  'confianza' => $resultado['confianza'],
  'confiable' => $resultado['confiable'],
  'via' => $resultado['via'],
  'texto' => $texto,
]);
