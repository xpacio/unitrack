<?php
declare(strict_types=1);

/**
 * POST /api/asistencia.php — consulta en vivo los marcajes de un mes en GTH.
 * Body JSON: {usuario, clave, mes:"YYYY-MM"}. Requiere sesión UniTrack.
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

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
  responder(405, ['ok' => false, 'error' => 'Method not allowed']);
}

if (($_SERVER['HTTP_X_UNITRACK_ASISTENCIA'] ?? '') !== '1') {
  responder(403, ['ok' => false, 'error' => 'Solicitud inválida']);
}

$body = json_decode((string) file_get_contents('php://input'), true);
if (!is_array($body)) {
  responder(400, ['ok' => false, 'error' => 'JSON inválido']);
}

$usuario = trim((string) ($body['usuario'] ?? ''));
$clave = (string) ($body['clave'] ?? '');
$mes = (string) ($body['mes'] ?? '');
if ($usuario === '' || $clave === '') {
  responder(400, ['ok' => false, 'error' => 'Usuario y contraseña requeridos']);
}
if (!preg_match('/^\d{4}-\d{2}$/', $mes)) {
  responder(400, ['ok' => false, 'error' => 'Mes inválido']);
}

$inicio = $mes . '-01';
$fin = date('Y-m-t', strtotime($inicio));

$url = 'https://gth.camposreyeros.com/sigth/php/controlador.php';
$cookie = '';

/**
 * @param array<string, mixed> $valores
 * @return array{0:int,1:string,2:string} status, cuerpo, cookie
 */
function gthPost(string $url, string $cookie, array $valores): array
{
  $body = json_encode(['Valores' => $valores], JSON_UNESCAPED_UNICODE);
  $cabeceras = "Content-Type: application/json\r\nX-Requested-With: XMLHttpRequest\r\nConnection: close\r\n";
  if ($cookie !== '') {
    $cabeceras = "Cookie: $cookie\r\n" . $cabeceras;
  }
  $ctx = stream_context_create([
    'http' => [
      'method' => 'POST',
      'header' => $cabeceras,
      'content' => $body,
      'timeout' => 30,
      'ignore_errors' => true,
      'follow_location' => 0,
    ],
    'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
  ]);
  $resp = @file_get_contents($url, false, $ctx);
  if ($resp === false) {
    throw new RuntimeException('Sin conexión con GTH');
  }
  $status = 0;
  $nuevaCookie = $cookie;
  foreach ($http_response_header ?? [] as $h) {
    if (preg_match('#^HTTP/\S+\s+(\d{3})#', $h, $mm)) {
      $status = (int) $mm[1];
    } elseif (stripos($h, 'Set-Cookie:') === 0) {
      $par = trim(explode(';', substr($h, 11))[0]);
      if ($par !== '') {
        $nuevaCookie = $par;
      }
    }
  }
  return [$status, $resp, $nuevaCookie];
}

try {
  [$stLogin, $login, $cookie] = gthPost($url, $cookie, ['Accion' => 'login', 'Usuario' => $usuario, 'Clave' => $clave, 'tabla' => 'sigth_usuario']);
  if (strpos($login, 'Error-autentificacion') !== false) {
    responder(401, ['ok' => false, 'error' => 'Credenciales GTH inválidas']);
  }
  if ($stLogin !== 200 || strpos($login, 'Correcto') === false) {
    responder(502, ['ok' => false, 'error' => 'Respuesta de login GTH inesperada']);
  }

  [$stLectura, $crudo] = gthPost($url, $cookie, [
    'Accion' => 'leerCompletos',
    'datos' => [
      'nombre' => '',
      'status' => '',
      'f_inicio' => $inicio,
      'f_fin' => $fin,
      'tabla' => 'sigth_reistro_ausencia_l_ver2',
      'u_consulta' => '',
    ],
    'tabla' => 'tablas_gral',
  ]);
  if ($stLectura !== 200) {
    responder(502, ['ok' => false, 'error' => 'GTH respondió ' . $stLectura]);
  }
} catch (RuntimeException $e) {
  responder(502, ['ok' => false, 'error' => $e->getMessage()]);
}

$datos = json_decode($crudo, true);
if (!is_array($datos) || !isset($datos['datos']['q_a']) || !is_array($datos['datos']['q_a'])) {
  responder(502, ['ok' => false, 'error' => 'Respuesta de GTH sin datos de asistencia']);
}

$dias = [];
$empleado = '';
foreach ($datos['datos']['q_a'] as $d) {
  if (!is_array($d)) {
    continue;
  }
  $horas = is_array($d['horas'] ?? null) ? $d['horas'] : [];
  $marcas = [];
  foreach ($horas as $h) {
    if ($empleado === '' && !empty($h['id_empleado'])) {
      $empleado = (string) $h['id_empleado'];
    }
    if (!empty($h['hora'])) {
      $marcas[] = (string) $h['hora'];
    }
  }
  $dias[] = [
    'f' => (string) ($d['fecha'] ?? ''),
    'h' => (string) ($d['horario'] ?? ''),
    'm' => $marcas,
    'i' => is_array($d['incidencia_del_dia'] ?? null) ? array_values($d['incidencia_del_dia']) : [],
    'e' => [$d['estilo_inicio'] ?? null, $d['estilo_final'] ?? null],
    'n' => (int) ($d['numero_registros_horas'] ?? 0),
    'r' => (string) ($d['hubo_registros'] ?? ''),
  ];
}

responder(200, ['ok' => true, 'empleado' => $empleado ?: '13010', 'inicio' => $inicio, 'fin' => $fin, 'mes' => $mes, 'dias' => $dias]);
