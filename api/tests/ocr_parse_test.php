<?php
declare(strict_types=1);

/**
 * ocr_parse_test.php — prueba pura (sin BD, red ni binarios) del detector y
 * de las plantillas OCR sobre fixtures de texto de recibos de comercio.
 *
 *   php api/tests/ocr_parse_test.php
 */

require_once __DIR__ . '/../ocr/OcrDetector.php';
require_once __DIR__ . '/../ocr/OcrPlantillas.php';

$pass = 0;
$fail = 0;

function check(string $nombre, bool $ok, string $detalle = ''): void
{
  global $pass, $fail;
  if ($ok) {
    $pass++;
    echo "  ✓ $nombre\n";
  } else {
    $fail++;
    echo "  ✗ $nombre" . ($detalle !== '' ? "  [$detalle]" : '') . "\n";
  }
}

echo "\n1) Detección y campos por fixture\n";

$casos = [
  [
    'archivo' => 'oxxo.txt', 'tipo' => 'oxxo',
    'importe' => 69.60, 'fecha' => '2026-03-15', 'comercio' => 'OXXO',
    'rfc' => 'OXX050816UY6', 'folio' => '000123456', 'hora' => '14:32',
    'subtotal' => 60.00, 'iva' => 9.60, 'propina' => null,
  ],
  [
    'archivo' => 'soriana.txt', 'tipo' => 'supermercado',
    'importe' => 72.50, 'fecha' => '2026-07-22', 'comercio' => 'SORIANA',
    'rfc' => 'SOR990101ABC', 'folio' => '8877665544', 'hora' => '10:15',
    'subtotal' => 62.50, 'iva' => 10.00, 'propina' => null,
  ],
  [
    'archivo' => 'cfe.txt', 'tipo' => 'luz',
    'importe' => 986.00, 'fecha' => '2026-02-05', 'comercio' => 'Electricidad',
    'rfc' => 'CFE370814QI0', 'folio' => '112233445566', 'hora' => null,
    'subtotal' => 850.00, 'iva' => 136.00, 'propina' => null,
  ],
  [
    'archivo' => 'restaurante.txt', 'tipo' => 'restaurante',
    'importe' => 176.60, 'fecha' => '2026-11-18', 'comercio' => 'RESTAURANTE',
    'rfc' => null, 'folio' => null, 'hora' => '21:05',
    'subtotal' => 135.00, 'iva' => 21.60, 'propina' => 20.00,
  ],
];

foreach ($casos as $caso) {
  $ruta = __DIR__ . '/fixtures/ocr/' . $caso['archivo'];
  $texto = (string) file_get_contents($ruta);

  $det = OcrDetector::detectar($texto);
  check($caso['archivo'] . ' → tipo ' . $caso['tipo'], $det['tipo'] === $caso['tipo'], 'salió ' . $det['tipo']);
  check(
    $caso['archivo'] . ' confianza 0..1',
    $det['confianza'] > 0.0 && $det['confianza'] <= 1.0,
    var_export($det['confianza'], true)
  );

  $campos = OcrPlantillas::extraer($texto, $det['tipo']);

  check(
    $caso['archivo'] . ' importe ' . $caso['importe'],
    $campos['importe'] !== null && abs($campos['importe'] - $caso['importe']) < 0.001,
    var_export($campos['importe'], true)
  );
  check(
    $caso['archivo'] . ' fecha ' . $caso['fecha'],
    $campos['fecha'] === $caso['fecha'],
    var_export($campos['fecha'], true)
  );
  check(
    $caso['archivo'] . ' comercio contiene ' . $caso['comercio'],
    $campos['comercio'] !== null && mb_stripos($campos['comercio'], $caso['comercio']) !== false,
    var_export($campos['comercio'], true)
  );
  check(
    $caso['archivo'] . ' rfc',
    $campos['rfc'] === $caso['rfc'],
    var_export($campos['rfc'], true)
  );
  check(
    $caso['archivo'] . ' folio',
    $campos['folio'] === $caso['folio'],
    var_export($campos['folio'], true)
  );
  check(
    $caso['archivo'] . ' hora',
    $campos['hora'] === $caso['hora'],
    var_export($campos['hora'], true)
  );
  check(
    $caso['archivo'] . ' subtotal',
    $caso['subtotal'] === null
      ? $campos['subtotal'] === null
      : ($campos['subtotal'] !== null && abs($campos['subtotal'] - $caso['subtotal']) < 0.001),
    var_export($campos['subtotal'], true)
  );
  check(
    $caso['archivo'] . ' iva',
    $caso['iva'] === null
      ? $campos['iva'] === null
      : ($campos['iva'] !== null && abs($campos['iva'] - $caso['iva']) < 0.001),
    var_export($campos['iva'], true)
  );
  check(
    $caso['archivo'] . ' propina',
    $caso['propina'] === null
      ? $campos['propina'] === null
      : ($campos['propina'] !== null && abs($campos['propina'] - $caso['propina']) < 0.001),
    var_export($campos['propina'], true)
  );
  check(
    $caso['archivo'] . ' confiable (importe+fecha+comercio)',
    $campos['importe'] !== null && $campos['fecha'] !== null && $campos['comercio'] !== null
  );
}

echo "\n2) Caso Chedraui (OCR real con ruido)\n";

$texto = (string) file_get_contents(__DIR__ . '/fixtures/ocr/chedraui.txt');
$det = OcrDetector::detectar($texto);
check('chedraui.txt → tipo supermercado', $det['tipo'] === 'supermercado', 'salió ' . $det['tipo']);
check(
  'chedraui.txt confianza razonable',
  $det['confianza'] >= 0.5 && $det['confianza'] <= 1.0,
  var_export($det['confianza'], true)
);
$campos = OcrPlantillas::extraer($texto, $det['tipo']);
check(
  'chedraui.txt importe 623.34 (coma decimal)',
  $campos['importe'] !== null && abs($campos['importe'] - 623.34) < 0.001,
  var_export($campos['importe'], true)
);
check(
  'chedraui.txt comercio canónico CHEDRAUI',
  $campos['comercio'] === 'CHEDRAUI',
  var_export($campos['comercio'], true)
);
check(
  'chedraui.txt rfc null: OCR trunca el RFC a "CH850701-RM1" (solo 2 letras iniciales); el patrón exige 3-4 letras para no dar falsos positivos',
  $campos['rfc'] === null,
  var_export($campos['rfc'], true)
);
check(
  'chedraui.txt fecha null (solo se lee "/2026", incompleta; no se inventa)',
  $campos['fecha'] === null,
  var_export($campos['fecha'], true)
);
check(
  'chedraui.txt hora 13:45',
  $campos['hora'] === '13:45',
  var_export($campos['hora'], true)
);

echo "\n3) Casos límite del detector y plantillas\n";

$det = OcrDetector::detectar("texto sin marcas de recibo\nhola mundo\n");
check('texto genérico → desconocido', $det['tipo'] === OcrDetector::DESCONOCIDO, $det['tipo']);
check('desconocido → confianza 0.0', $det['confianza'] === 0.0, var_export($det['confianza'], true));

$det = OcrDetector::detectar("OXXO\nGasolina Premium\nMagna\nLitros 10\n");
check('veto de gasolina descarta OXXO', $det['tipo'] === 'gasolina', $det['tipo']);

$campos = OcrPlantillas::extraer("Comercio de prueba\nTotal a pagar: \$1,234.56\nFecha: 5 de octubre de 2026\n", 'desconocido');
check('importe con miles', $campos['importe'] !== null && abs($campos['importe'] - 1234.56) < 0.001, var_export($campos['importe'], true));
check('fecha textual en español', $campos['fecha'] === '2026-10-05', var_export($campos['fecha'], true));

$campos = OcrPlantillas::extraer("Ticket 7788\nFecha: 09/10/26\nTotal \$45.00\n", 'oxxo');
check('fecha dd/mm/aa', $campos['fecha'] === '2026-10-09', var_export($campos['fecha'], true));

echo "\nRESULTADO: $pass pasados, $fail fallados\n";
exit($fail === 0 ? 0 : 1);
