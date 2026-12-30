<?php
declare(strict_types=1);
require __DIR__ . '/db.php';

if (!isset($_SESSION['user_id'])) {
  http_response_code(401);
  echo json_encode(['error' => 'No autenticado']);
  exit;
}

$userId = $_SESSION['user_id'];

const VALID_TYPES = ['task', 'note', 'event', 'carpeta', 'suscripcion', 'gasto', 'ahorro', 'inversion', 'inversion_movimiento', 'inversion_valoracion', 'cuenta_banco', 'cuenta_movimiento', 'prestamo', 'prestamo_pago', 'alarma'];
const VALID_PRIORITIES = [1, 2, 3];
const VALID_ESTADOS = ['pendiente', 'en_curso', 'completada', 'activa', 'activo', 'pausada', 'cancelada', 'pagado', 'aporte', 'retiro', 'ingreso', 'liquidado', 'abono', ''];
const VALID_UNIDADES = ['kg', 'g', 'L', 'ml', 'pza'];

function validateItem(array $item): ?string {
  if (empty($item['id']) || !is_string($item['id'])) return 'id inválido';
  if (isset($item['type']) && !in_array($item['type'], VALID_TYPES, true)) return 'type inválido: ' . $item['type'];
  if (isset($item['priority']) && $item['priority'] !== null && !in_array((int) $item['priority'], VALID_PRIORITIES, true)) return 'priority inválido';
  if (isset($item['estado']) && $item['estado'] !== null && !in_array($item['estado'], VALID_ESTADOS, true)) return 'estado inválido: ' . $item['estado'];
  if (isset($item['monto']) && !is_numeric($item['monto'])) return 'monto debe ser numérico';
  if (isset($item['meta']) && !is_numeric($item['meta'])) return 'meta debe ser numérico';
  if (isset($item['acumulado']) && !is_numeric($item['acumulado'])) return 'acumulado debe ser numérico';
  if (isset($item['tags']) && !is_array($item['tags'])) return 'tags debe ser un array';
  if (isset($item['cantidad'])) {
    $cantidad = is_numeric($item['cantidad']) ? (float) $item['cantidad'] : NAN;
    if (!is_finite($cantidad) || $cantidad < 0.001 || $cantidad > 999999999.999 || abs(round($cantidad, 3) - $cantidad) > 1e-9) {
      return 'cantidad debe ser numérica, mayor o igual a 0.001, máximo 3 decimales y menor a 1000000000';
    }
  }
  if (isset($item['precio_unitario']) && !is_numeric($item['precio_unitario'])) return 'precio_unitario debe ser numérico';
  if (array_key_exists('unidad', $item) && $item['unidad'] !== null) {
    if (!is_string($item['unidad']) || !in_array($item['unidad'], VALID_UNIDADES, true)) return 'unidad inválida';
  }
  if (array_key_exists('total', $item) && $item['total'] !== null) {
    $total = is_numeric($item['total']) ? (float) $item['total'] : NAN;
    if (!is_finite($total) || $total < 0 || $total > 9999999999.99 || abs(round($total, 2) - $total) > 1e-9) {
      return 'total debe ser numérico, mayor o igual a 0, máximo 2 decimales y menor a 10000000000';
    }
  }
  if (array_key_exists('origen_id', $item) && $item['origen_id'] !== null) {
    if (!is_string($item['origen_id']) || strlen($item['origen_id']) === 0 || strlen($item['origen_id']) > 64) return 'origen_id inválido';
  }
  if (array_key_exists('parent_id', $item) && $item['parent_id'] !== null) {
    if (!is_string($item['parent_id']) || strlen($item['parent_id']) === 0 || strlen($item['parent_id']) > 64) return 'parent_id inválido';
    if ($item['parent_id'] === $item['id']) return 'parent_id no puede ser el mismo item';
  }
  $type = $item['type'] ?? '';
  if ($type === 'cuenta_movimiento') {
    if (!in_array($item['estado'] ?? '', ['ingreso', 'retiro'], true)) return 'estado inválido para cuenta_movimiento';
    if (!isset($item['monto']) || !is_numeric($item['monto']) || (float) $item['monto'] <= 0) return 'monto debe ser mayor a 0 para cuenta_movimiento';
  }
  if ($type === 'cuenta_banco') {
    if (isset($item['monto']) && (!is_numeric($item['monto']) || (float) $item['monto'] < 0)) return 'monto debe ser mayor o igual a 0 para cuenta_banco';
  }
  if ($type === 'prestamo') {
    if (!isset($item['monto']) || !is_numeric($item['monto']) || (float) $item['monto'] <= 0) return 'monto debe ser mayor a 0 para prestamo';
    if (array_key_exists('estado', $item) && $item['estado'] !== null && !in_array($item['estado'], ['activo', 'liquidado'], true)) return 'estado inválido para prestamo';
    if (array_key_exists('periodicidad', $item) && $item['periodicidad'] !== null && !in_array($item['periodicidad'], ['por_cobrar', 'por_pagar'], true)) return 'periodicidad inválida para prestamo';
  }
  if ($type === 'prestamo_pago') {
    if (!isset($item['monto']) || !is_numeric($item['monto']) || (float) $item['monto'] <= 0) return 'monto debe ser mayor a 0 para prestamo_pago';
    if (($item['estado'] ?? '') !== 'abono') return 'estado inválido para prestamo_pago';
  }
  if ($type === 'alarma') {
    if (!in_array($item['estado'] ?? '', ['activa', 'pausada'], true)) return 'estado inválido para alarma';
    if (!isset($item['hora']) || !is_string($item['hora']) || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $item['hora'])) return 'hora inválida para alarma';
    $dias = $item['dias'] ?? null;
    if ($dias !== null && $dias !== '') {
      if (!is_string($dias) || !preg_match('/^[1-7](,[1-7])*$/', $dias)) return 'dias inválidos para alarma';
    }
  }
  return null;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
  $header = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
  $sessionToken = $_SESSION['csrf_token'] ?? '';
  if ($header === '' || $sessionToken === '' || !hash_equals($sessionToken, $header)) {
    http_response_code(403);
    echo json_encode(['error' => 'CSRF token inválido']);
    exit;
  }

  $body = json_decode(file_get_contents('php://input'), true);
  if (!$body || !isset($body['items']) || !is_array($body['items'])) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid request body, expected { items: [...] }']);
    exit;
  }

  $lastSync = isset($body['lastSync']) ? (int) $body['lastSync'] : 0;

  $pdo->beginTransaction();
  try {
    $finanzaTypes = ['suscripcion', 'gasto', 'ahorro', 'inversion', 'inversion_movimiento', 'inversion_valoracion', 'cuenta_banco', 'cuenta_movimiento', 'prestamo', 'prestamo_pago', 'alarma'];
    $insertSql = "INSERT INTO items (id, type, title, content, parent_id, tags, priority, fecha_inicio, fecha_fin, estado, created, updated, user_id)
                  VALUES (:id, :type, :title, :content, :parent_id, :tags, :priority, :fecha_inicio, :fecha_fin, :estado, :created, :updated, :user_id)
                  ON CONFLICT (id) DO UPDATE SET
                    type = EXCLUDED.type,
                    title = EXCLUDED.title,
                    content = EXCLUDED.content,
                    parent_id = EXCLUDED.parent_id,
                    tags = EXCLUDED.tags,
                    priority = EXCLUDED.priority,
                    fecha_inicio = EXCLUDED.fecha_inicio,
                    fecha_fin = EXCLUDED.fecha_fin,
                    estado = EXCLUDED.estado,
                    updated = EXCLUDED.updated
                  WHERE items.updated < EXCLUDED.updated AND items.user_id = :user_id2";

    $fiInsertSql = "INSERT INTO items_finanza (id, monto, periodicidad, meta, acumulado, cantidad, precio_unitario, unidad, total, origen_id, hora, dias)
                    VALUES (:id, :monto, :periodicidad, :meta, :acumulado, :cantidad, :precio_unitario, :unidad, :total, :origen_id, :hora, :dias)
                    ON CONFLICT (id) DO UPDATE SET
                      monto = EXCLUDED.monto,
                      periodicidad = EXCLUDED.periodicidad,
                      meta = EXCLUDED.meta,
                      acumulado = EXCLUDED.acumulado,
                      cantidad = EXCLUDED.cantidad,
                      precio_unitario = EXCLUDED.precio_unitario,
                      unidad = EXCLUDED.unidad,
                      total = EXCLUDED.total,
                      origen_id = EXCLUDED.origen_id,
                      hora = EXCLUDED.hora,
                      dias = EXCLUDED.dias";

    $deleteSql = "DELETE FROM items WHERE id = :id AND user_id = :user_id";
    $ownerSql = "SELECT 1 FROM items WHERE id = :id AND user_id = :user_id";

    $stmt = $pdo->prepare($insertSql);
    $fiStmt = $pdo->prepare($fiInsertSql);
    $deleteStmt = $pdo->prepare($deleteSql);
    $ownerStmt = $pdo->prepare($ownerSql);

    foreach ($body['items'] as $item) {
      if (isset($item['_delete']) && $item['_delete'] === true) {
        if (empty($item['id']) || !is_string($item['id'])) {
          $pdo->rollBack();
          http_response_code(400);
          echo json_encode(['error' => 'Item con _delete tiene id inválido']);
          exit;
        }
        $deleteStmt->execute(['id' => $item['id'], 'user_id' => $userId]);
      } else {
        $error = validateItem($item);
        if ($error !== null) {
          $pdo->rollBack();
          http_response_code(400);
          echo json_encode(['error' => "Datos inválidos en item {$item['id']}: $error"]);
          exit;
        }
        if (!empty($item['parent_id'])) {
          $parentOwnerStmt = $pdo->prepare("SELECT user_id FROM items WHERE id = :id");
          $parentOwnerStmt->execute(['id' => $item['parent_id']]);
          $parentOwner = $parentOwnerStmt->fetchColumn();
          if ($parentOwner !== false && (string) $parentOwner !== (string) $userId) {
            $pdo->rollBack();
            http_response_code(400);
            echo json_encode(['error' => "parent_id ajeno en item {$item['id']}"]);
            exit;
          }
        }
        $stmt->execute([
          'id' => $item['id'],
          'type' => $item['type'] ?? 'task',
          'title' => $item['title'] ?? '',
          'content' => $item['content'] ?? '',
          'parent_id' => $item['parent_id'] ?? null,
          'tags' => '{' . implode(',', array_map(function($t) { $escaped = str_replace(['\\', '"', "\n", "\r"], ['\\\\', '\\"', '\\n', '\\r'], $t); return '"' . $escaped . '"'; }, $item['tags'] ?? [])) . '}',
          'priority' => $item['priority'] ?? 2,
          'fecha_inicio' => !empty($item['fecha_inicio']) ? $item['fecha_inicio'] : null,
          'fecha_fin' => !empty($item['fecha_fin']) ? $item['fecha_fin'] : null,
          'estado' => $item['estado'] ?? 'pendiente',
          'created' => $item['created'] ?? round(microtime(true) * 1000),
          'updated' => $item['updated'] ?? round(microtime(true) * 1000),
          'user_id' => $userId,
          'user_id2' => $userId,
        ]);

        if ($stmt->rowCount() > 0 && in_array($item['type'] ?? '', $finanzaTypes, true)) {
          $ownerStmt->execute(['id' => $item['id'], 'user_id' => $userId]);
          if ($ownerStmt->fetchColumn()) {
            $fiStmt->execute([
              'id' => $item['id'],
              'monto' => $item['monto'] ?? 0,
              'periodicidad' => $item['periodicidad'] ?? null,
              'meta' => $item['meta'] ?? 0,
              'acumulado' => $item['acumulado'] ?? 0,
              'cantidad' => $item['cantidad'] ?? 1,
              'precio_unitario' => $item['precio_unitario'] ?? 0,
              'unidad' => $item['unidad'] ?? null,
              'total' => $item['total'] ?? null,
              'origen_id' => $item['origen_id'] ?? null,
              'hora' => $item['hora'] ?? null,
              'dias' => $item['dias'] ?? null,
            ]);
          }
        }
      }
    }

    $pdo->commit();
  } catch (PDOException $e) {
    $pdo->rollBack();
    http_response_code(500);
    echo json_encode(['error' => 'Sync failed: ' . $e->getMessage()]);
    exit;
  }

  try {
    $stmt = $pdo->prepare("SELECT i.*, f.monto as fi_monto, f.periodicidad as fi_periodicidad, f.meta as fi_meta, f.acumulado as fi_acumulado, f.cantidad as fi_cantidad, f.precio_unitario as fi_precio_unitario, f.unidad as fi_unidad, f.total as fi_total, f.origen_id as fi_origen_id, f.hora as fi_hora, f.dias as fi_dias FROM items i LEFT JOIN items_finanza f ON i.id = f.id WHERE i.updated > :lastSync AND i.user_id = :user_id ORDER BY i.updated ASC");
    $stmt->execute(['lastSync' => $lastSync, 'user_id' => $userId]);
    $rows = $stmt->fetchAll();
    $changes = array_map('formatItem', $rows);
    $serverTime = round(microtime(true) * 1000);
    echo json_encode(['changes' => $changes, 'serverTime' => $serverTime]);
  } catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
  }
  exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
  try {
    $stmt = $pdo->prepare("SELECT i.*, f.monto as fi_monto, f.periodicidad as fi_periodicidad, f.meta as fi_meta, f.acumulado as fi_acumulado, f.cantidad as fi_cantidad, f.precio_unitario as fi_precio_unitario, f.unidad as fi_unidad, f.total as fi_total, f.origen_id as fi_origen_id, f.hora as fi_hora, f.dias as fi_dias FROM items i LEFT JOIN items_finanza f ON i.id = f.id WHERE i.user_id = :user_id ORDER BY i.updated DESC");
    $stmt->execute(['user_id' => $userId]);
    $rows = $stmt->fetchAll();
    $items = array_map('formatItem', $rows);
    $serverTime = round(microtime(true) * 1000);
    echo json_encode(['changes' => $items, 'serverTime' => $serverTime]);
  } catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
  }
  exit;
}

http_response_code(405);
echo json_encode(['error' => 'Method not allowed']);

function formatItem($row) {
  $tags = [];
  if ($row['tags'] && $row['tags'] !== '{}') {
    $trimmed = trim($row['tags'], '{}');
    if ($trimmed !== '') {
      $tags = explode(',', $trimmed);
      $tags = array_map(function($t) {
        return trim($t, '"');
      }, $tags);
    }
  }

  $monto = $row['fi_monto'] !== null ? (float) $row['fi_monto'] : 0;
  $periodicidad = $row['fi_periodicidad'];
  $meta = $row['fi_meta'] !== null ? (float) $row['fi_meta'] : 0;
  $acumulado = $row['fi_acumulado'] !== null ? (float) $row['fi_acumulado'] : 0;

  return [
    'id' => $row['id'],
    'type' => $row['type'],
    'title' => $row['title'],
    'content' => $row['content'],
    'parent_id' => $row['parent_id'],
    'tags' => $tags,
    'priority' => (int) $row['priority'],
    'fecha_inicio' => $row['fecha_inicio'],
    'fecha_fin' => $row['fecha_fin'],
    'estado' => $row['estado'],
    'monto' => $monto,
    'periodicidad' => $periodicidad,
    'meta' => $meta,
    'acumulado' => $acumulado,
    'cantidad' => $row['fi_cantidad'] !== null ? (float) $row['fi_cantidad'] : 1,
    'precio_unitario' => $row['fi_precio_unitario'] !== null ? (float) $row['fi_precio_unitario'] : 0,
    'unidad' => $row['fi_unidad'] ?? null,
    'total' => ($row['fi_total'] ?? null) !== null ? (float) $row['fi_total'] : null,
    'origen_id' => $row['fi_origen_id'] ?? null,
    'hora' => $row['fi_hora'] ?? null,
    'dias' => $row['fi_dias'] ?? null,
    'created' => (int) $row['created'],
    'updated' => (int) $row['updated'],
  ];
}
