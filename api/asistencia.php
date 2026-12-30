<?php
declare(strict_types=1);

/**
 * GET /api/asistencia.php?meses=1 — meses disponibles del colaborador.
 * GET /api/asistencia.php?mes=YYYY-MM — días y marcas de ese mes (GTH).
 */

require __DIR__ . '/db.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');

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

$dir = dirname(__DIR__) . '/datos/asistencias/13010';
if (!is_dir($dir)) {
  responder(500, ['ok' => false, 'error' => 'Sin datos de asistencia']);
}

if (isset($_GET['meses'])) {
  $meses = [];
  foreach (glob($dir . '/*.json') ?: [] as $archivo) {
    $mes = basename($archivo, '.json');
    if (preg_match('/^\d{4}-\d{2}$/', $mes)) {
      $meses[] = $mes;
    }
  }
  sort($meses);
  responder(200, ['ok' => true, 'empleado' => '13010', 'meses' => $meses]);
}

$mes = $_GET['mes'] ?? '';
if (!is_string($mes) || !preg_match('/^\d{4}-\d{2}$/', $mes)) {
  responder(400, ['ok' => false, 'error' => 'mes inválido']);
}

$archivo = $dir . '/' . $mes . '.json';
if (!is_file($archivo)) {
  responder(404, ['ok' => false, 'error' => 'Mes sin datos']);
}

$datos = json_decode((string) file_get_contents($archivo), true);
if (!is_array($datos) || !isset($datos['dias']) || !is_array($datos['dias'])) {
  responder(500, ['ok' => false, 'error' => 'Datos del mes inválidos']);
}

responder(200, ['ok' => true] + $datos);
