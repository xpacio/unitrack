<?php
declare(strict_types=1);

/**
 * propone una plantilla OCR a partir de las muestras confirmadas de un tipo.
 *
 *   php api/ocr/proponer_plantilla.php <tipo>
 *
 * Solo lectura: consulta `ocr_muestras` (PDO pgsql, config de api/config.php)
 * y reporta el acuerdo entre `detectado` y `corregido` por campo. No escribe
 * en BD ni en archivos. Exit code 0 salvo uso incorrecto (1).
 */

if (PHP_SAPI !== 'cli') {
  exit(1);
}

$tipo = isset($argv[1]) ? trim((string) $argv[1]) : '';
if ($tipo === '') {
  fwrite(STDERR, "Uso: php api/ocr/proponer_plantilla.php <tipo>\n");
  exit(1);
}

if (!defined('UNITRACK_GUARD')) {
  define('UNITRACK_GUARD', true);
}
$config = require __DIR__ . '/../config.php';

/** Normaliza importe: número redondeado a 2 decimales; null si no es numérico. */
function normImporte(mixed $v): ?string
{
  if (is_int($v) || is_float($v)) {
    return number_format((float) $v, 2, '.', '');
  }
  if (is_string($v)) {
    $s = trim(str_replace([',', ' '], ['', ''], $v));
    $s = preg_replace('/[^0-9.\-]/', '', $s) ?? '';
    if ($s === '' || !is_numeric($s)) {
      return null;
    }
    return number_format((float) $s, 2, '.', '');
  }
  return null;
}

/** Normaliza fecha: solo YYYY-MM-DD; null si no cumple. */
function normFecha(mixed $v): ?string
{
  if (!is_string($v)) {
    return null;
  }
  $s = trim($v);
  return preg_match('/^\d{4}-\d{2}-\d{2}$/', $s) ? $s : null;
}

/** Normaliza comercio: trim + uppercase. */
function normComercio(mixed $v): ?string
{
  if (!is_string($v)) {
    return null;
  }
  $s = trim($v);
  return $s === '' ? null : mb_strtoupper($s, 'UTF-8');
}

$normalizadores = [
  'importe' => 'normImporte',
  'fecha' => 'normFecha',
  'comercio' => 'normComercio',
];

try {
  $dsn = "pgsql:host={$config['host']};port={$config['port']};dbname={$config['dbname']}";
  $pdo = new PDO($dsn, $config['user'], $config['password'], [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
  ]);
  $stmt = $pdo->prepare(
    "SELECT detectado, corregido, texto_ocr
     FROM ocr_muestras
     WHERE estado = 'confirmada'
       AND COALESCE(tipo_corregido, tipo_detectado) = :tipo
     ORDER BY created"
  );
  $stmt->execute(['tipo' => $tipo]);
  $muestras = $stmt->fetchAll();
} catch (PDOException $e) {
  echo "No se pudo consultar la BD: {$e->getMessage()}\n";
  exit(0);
}

$n = count($muestras);
echo "Tipo: {$tipo}\n";
echo "Muestras confirmadas: {$n}\n\n";

$acuerdo = [];
foreach ($normalizadores as $campo => $normalizar) {
  $total = 0;
  $coincidencias = 0;
  foreach ($muestras as $muestra) {
    $detectado = is_array($muestra['detectado']) ? $muestra['detectado'] : [];
    $corregido = is_array($muestra['corregido']) ? $muestra['corregido'] : [];
    $valorCorregido = $normalizar($corregido[$campo] ?? null);
    if ($valorCorregido === null) {
      continue;
    }
    $total++;
    $valorDetectado = $normalizar($detectado[$campo] ?? null);
    if ($valorDetectado !== null && $valorDetectado === $valorCorregido) {
      $coincidencias++;
    }
  }
  $porcentaje = $total > 0 ? round(($coincidencias / $total) * 100, 1) : 0.0;
  $acuerdo[$campo] = [
    'total' => $total,
    'coincidencias' => $coincidencias,
    'porcentaje' => $porcentaje,
  ];
}

printf("%-10s %6s %12s %10s\n", 'Campo', 'Total', 'Coinciden', 'Acuerdo');
foreach ($acuerdo as $campo => $a) {
  printf(
    "%-10s %6d %12d %9.1f%%\n",
    $campo,
    $a['total'],
    $a['coincidencias'],
    $a['porcentaje']
  );
}

echo "\n";
$hayTexto = false;
foreach ($muestras as $muestra) {
  if (is_string($muestra['texto_ocr'] ?? null) && trim($muestra['texto_ocr']) !== '') {
    $hayTexto = true;
    break;
  }
}

echo "Ejemplos de texto OCR por campo:\n";
if (!$hayTexto) {
  echo "  sin texto_ocr almacenado\n";
} else {
  foreach ($normalizadores as $campo => $normalizar) {
    $ejemplos = [];
    foreach ($muestras as $muestra) {
      if (count($ejemplos) >= 2) {
        break;
      }
      $texto = $muestra['texto_ocr'] ?? null;
      if (!is_string($texto) || trim($texto) === '') {
        continue;
      }
      $corregido = is_array($muestra['corregido']) ? $muestra['corregido'] : [];
      $valor = $normalizar($corregido[$campo] ?? null);
      if ($valor === null) {
        continue;
      }
      $buscados = [$valor];
      if ($campo === 'importe') {
        $num = (float) $valor;
        $buscados[] = number_format($num, 2, '.', ',');
        $buscados[] = number_format($num, 2, ',', '.');
        $buscados[] = number_format($num, 2, ',', '');
      } elseif ($campo === 'fecha' && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $valor, $m)) {
        $buscados[] = "{$m[3]}/{$m[2]}/{$m[1]}";
        $buscados[] = "{$m[3]}/{$m[2]}/" . substr($m[1], 2);
      }
      $lineas = preg_split('/\R/', $texto) ?: [];
      foreach ($lineas as $linea) {
        if (count($ejemplos) >= 2) {
          break;
        }
        $linea = trim($linea);
        if ($linea === '') {
          continue;
        }
        foreach ($buscados as $buscado) {
          $encontrado = $campo === 'comercio'
            ? mb_stripos($linea, $buscado, 0, 'UTF-8') !== false
            : str_contains(mb_strtolower($linea, 'UTF-8'), mb_strtolower($buscado, 'UTF-8'));
          if ($encontrado) {
            $ejemplos[] = $linea;
            break;
          }
        }
      }
    }
    echo "  {$campo}:\n";
    if ($ejemplos === []) {
      echo "    (sin líneas de ejemplo en texto_ocr)\n";
    } else {
      foreach ($ejemplos as $linea) {
        echo "    {$linea}\n";
      }
    }
  }
}

echo "\n";
if ($n < 5) {
  echo "Veredicto: insuficiente (se requieren al menos 5 muestras; hay {$n})\n";
} else {
  $listo = true;
  foreach ($acuerdo as $a) {
    if ($a['total'] === 0 || $a['porcentaje'] < 90.0) {
      $listo = false;
      break;
    }
  }
  if ($listo) {
    echo "Veredicto: listo (N={$n}, acuerdo >=90% en todos los campos)\n";
  } else {
    echo "Veredicto: revisar (N={$n}, algún campo con acuerdo <90%)\n";
  }
}

exit(0);
