<?php
declare(strict_types=1);

/**
 * GET /api/gastos_ocr_bandeja.php?estado=&limit=&offset= — lista las muestras
 * de auditoría OCR del usuario autenticado, ordenadas por fecha descendente.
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

$userId = (int) $_SESSION['user_id'];

$estadoRaw = $_GET['estado'] ?? '';
$estado = is_string($estadoRaw) ? trim($estadoRaw) : '';
$estadosValidos = ['pendiente', 'confirmada', 'ajustado'];
if ($estado !== '' && !in_array($estado, $estadosValidos, true)) {
  responder(400, ['ok' => false, 'error' => 'estado inválido']);
}

$limitRaw = $_GET['limit'] ?? null;
$limit = ($limitRaw !== null && is_numeric($limitRaw)) ? (int) $limitRaw : 50;
if ($limit < 1) {
  $limit = 1;
} elseif ($limit > 100) {
  $limit = 100;
}

$offsetRaw = $_GET['offset'] ?? null;
$offset = ($offsetRaw !== null && is_numeric($offsetRaw)) ? (int) $offsetRaw : 0;
if ($offset < 0) {
  $offset = 0;
}

$condiciones = ['user_id = :user_id'];
$parametros = [':user_id' => [$userId, PDO::PARAM_INT]];
if ($estado !== '') {
  $condiciones[] = 'estado = :estado';
  $parametros[':estado'] = [$estado, PDO::PARAM_STR];
}
$where = implode(' AND ', $condiciones);

try {
  $stmtTotal = $pdo->prepare("SELECT COUNT(*) FROM ocr_muestras WHERE $where");
  foreach ($parametros as $nombre => [$valor, $tipo]) {
    $stmtTotal->bindValue($nombre, $valor, $tipo);
  }
  $stmtTotal->execute();
  $total = (int) $stmtTotal->fetchColumn();

  $sql = "SELECT id, created, foto_ruta, via, tipo_detectado, tipo_corregido, estado,
                 to_json(campos_cambiados)::text AS campos_cambiados,
                 item_id, detectado, corregido
          FROM ocr_muestras
          WHERE $where
          ORDER BY created DESC
          LIMIT :limit OFFSET :offset";
  $stmt = $pdo->prepare($sql);
  foreach ($parametros as $nombre => [$valor, $tipo]) {
    $stmt->bindValue($nombre, $valor, $tipo);
  }
  $stmt->bindValue(':limit', $limit, PDO::PARAM_INT);
  $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
  $stmt->execute();
  $filas = $stmt->fetchAll();
} catch (PDOException $e) {
  responder(500, ['ok' => false, 'error' => 'No se pudo leer la bandeja']);
}

$muestras = [];
foreach ($filas as $fila) {
  $campos = $fila['campos_cambiados'] !== null
    ? json_decode((string) $fila['campos_cambiados'], true)
    : [];
  $muestras[] = [
    'id' => $fila['id'],
    'created' => $fila['created'],
    'foto_ruta' => $fila['foto_ruta'],
    'via' => $fila['via'],
    'tipo_detectado' => $fila['tipo_detectado'],
    'tipo_corregido' => $fila['tipo_corregido'],
    'estado' => $fila['estado'],
    'campos_cambiados' => is_array($campos) ? $campos : [],
    'item_id' => $fila['item_id'],
    'detectado' => $fila['detectado'] !== null ? json_decode((string) $fila['detectado'], true) : null,
    'corregido' => $fila['corregido'] !== null ? json_decode((string) $fila['corregido'], true) : null,
  ];
}

responder(200, ['ok' => true, 'total' => $total, 'muestras' => $muestras]);
