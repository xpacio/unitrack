<?php
declare(strict_types=1);

/**
 * GET /api/gastos_ocr_estado.php?id=<uuid> — estado del trabajo OCR del
 * usuario autenticado. Si está `listo` devuelve `resultado`; si terminó en
 * `error` devuelve `error`; nunca expone trabajos de otro usuario (404).
 */

require __DIR__ . '/db.php';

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

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
  responder(405, ['ok' => false, 'error' => 'Method not allowed']);
}

$id = (string) ($_GET['id'] ?? '');
if (!preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $id)) {
  responder(400, ['ok' => false, 'error' => 'id inválido']);
}

$userId = (int) $_SESSION['user_id'];

try {
  $stmt = $pdo->prepare(
    "SELECT estado, resultado, error, foto_ruta FROM ocr_trabajos WHERE id = :id AND user_id = :user_id"
  );
  $stmt->execute(['id' => $id, 'user_id' => $userId]);
  $trabajo = $stmt->fetch();
} catch (PDOException $e) {
  responder(500, ['ok' => false, 'error' => 'No se pudo consultar el trabajo OCR']);
}

if (!$trabajo) {
  responder(404, ['ok' => false, 'error' => 'Trabajo OCR no encontrado']);
}

$respuesta = [
  'ok' => true,
  'estado' => (string) $trabajo['estado'],
];

if ($trabajo['estado'] === 'listo' && $trabajo['resultado'] !== null) {
  $resultado = is_string($trabajo['resultado'])
    ? json_decode($trabajo['resultado'], true)
    : $trabajo['resultado'];
  $respuesta['resultado'] = is_array($resultado) ? $resultado : null;
  $respuesta['foto_id'] = (string) $trabajo['foto_ruta'];
}

if ($trabajo['estado'] === 'error') {
  $respuesta['error'] = (string) ($trabajo['error'] ?? 'No se pudo leer el recibo');
}

responder(200, $respuesta);
