<?php
declare(strict_types=1);

/**
 * OcrPlantillas — extracción declarativa de campos de un recibo de comercio.
 *
 * Cada tipo de recibo declara patrones de "comercio"; los demás campos usan
 * patrones comunes (total, fecha, RFC, folio, IVA...). Sin ML ni base de datos:
 * entra texto OCR, salen campos. Los importes se devuelven como float y las
 * fechas normalizadas a YYYY-MM-DD.
 */
final class OcrPlantillas
{
  private const MESES = [
    'ene' => 1, 'feb' => 2, 'mar' => 3, 'abr' => 4, 'may' => 5, 'jun' => 6,
    'jul' => 7, 'ago' => 8, 'sep' => 9, 'set' => 9, 'oct' => 10, 'nov' => 11, 'dic' => 12,
  ];

  /** Patrones de comercio por tipo (grupo 1 = nombre). */
  private const COMERCIO = [
    'oxxo' => ['/(?:^|\n)[ \t]*([^\n]*\bOXXO\b[^\n]*)/iu'],
    'supermercado' => ['/(?:^|\n)[ \t]*([^\n]*(?:SORIANA|WALMART|CHEDRAUI|LA\s+COMER|BODEGA\s+AURRERA|SUPERAMA|FRESKO|CASA\s+LEY)[^\n]*)/iu'],
    'gasolina' => ['/(?:^|\n)[ \t]*([^\n]*(?:PEMEX|GASOLINERA|GASOLINA)[^\n]*)/iu'],
    'luz' => [
      '/(Comisi[oó]n\s+Federal\s+de\s+Electricidad)/iu',
      '/(?:^|\n)[ \t]*((?:CFE)\b[^\n]*)/iu',
    ],
    'restaurante' => ['/(?:^|\n)[ \t]*([^\n]*RESTAURANTE[^\n]*)/iu'],
    'farmacia' => ['/(?:^|\n)[ \t]*([^\n]*(?:FARMACIA|BENAVIDES|GUADALAJARA|SIMILARES)[^\n]*)/iu'],
  ];

  /**
   * Extrae los campos del texto OCR según el tipo detectado.
   *
   * @return array{importe: ?float, fecha: ?string, hora: ?string, comercio: ?string,
   *               rfc: ?string, folio: ?string, concepto: ?string,
   *               subtotal: ?float, iva: ?float, propina: ?float}
   */
  public static function extraer(string $texto, string $tipo = 'desconocido'): array
  {
    $T = preg_replace('/[ \t]+/', ' ', str_replace(["\r\n", "\r"], "\n", $texto)) ?? $texto;

    return [
      'importe' => self::importe($T),
      'fecha' => self::fecha($T),
      'hora' => self::hora($T),
      'comercio' => self::comercio($T, $tipo),
      'rfc' => self::rfc($T),
      'folio' => self::folio($T),
      'concepto' => self::concepto($T),
      'subtotal' => self::monto($T, '/\bSUBTOTAL\s*:?\s*\$?\s*([\d][\d,]*(?:\.\d{1,2})?)/iu'),
      'iva' => self::monto($T, '/\b(?:IVA|I\.?V\.?A\.?)\b(?:\s+\d{1,2}\s*%)?\s*:?\s*\$?\s*([\d][\d,]*(?:\.\d{1,2})?)/iu'),
      'propina' => self::monto($T, '/\bPROPINA\s*:?\s*\$?\s*([\d][\d,]*(?:\.\d{1,2})?)/iu'),
    ];
  }

  private static function monto(string $T, string $patron): ?float
  {
    if (preg_match($patron, $T, $m) !== 1) {
      return null;
    }
    return (float) str_replace(',', '', $m[1]);
  }

  private static function importe(string $T): ?float
  {
    $etiquetado = '/\b(?:TOTAL(?:\s+A\s+PAGAR)?|IMPORTE\s+(?:A\s+PAGAR|TOTAL)|MONTO\s+TOTAL|GRAN\s+TOTAL)\s*:?\s*\$?\s*([\d][\d,]*(?:\.\d{1,2})?)/iu';
    if (preg_match($etiquetado, $T, $m) === 1) {
      return (float) str_replace(',', '', $m[1]);
    }
    if (preg_match_all('/\$\s*([\d][\d,]*(?:\.\d{2}))/u', $T, $mm)) {
      $max = null;
      foreach ($mm[1] as $valor) {
        $n = (float) str_replace(',', '', $valor);
        if ($max === null || $n > $max) {
          $max = $n;
        }
      }
      return $max;
    }
    return null;
  }

  private static function fecha(string $T): ?string
  {
    if (preg_match('/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/', $T, $m)) {
      if (checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
        return $m[1] . '-' . $m[2] . '-' . $m[3];
      }
    }
    if (preg_match('/(?<!\d)(\d{1,2})\s+de\s+([a-z]{3})[a-z]*\s+(?:de(?:l)?\s+)?(\d{4})/iu', $T, $m)) {
      $mes = self::MESES[strtolower(substr($m[2], 0, 3))] ?? null;
      if ($mes !== null && checkdate($mes, (int) $m[1], (int) $m[3])) {
        return sprintf('%04d-%02d-%02d', (int) $m[3], $mes, (int) $m[1]);
      }
    }
    if (preg_match('/(?<!\d)(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4}|\d{2})(?!\d)/', $T, $m)) {
      $a = (int) $m[1];
      $b = (int) $m[2];
      $anio = strlen($m[3]) === 2 ? 2000 + (int) $m[3] : (int) $m[3];
      if ($b > 12 && $a <= 12) {
        [$dia, $mes] = [$b, $a];
      } else {
        [$dia, $mes] = [$a, $b];
      }
      if (checkdate($mes, $dia, $anio)) {
        return sprintf('%04d-%02d-%02d', $anio, $mes, $dia);
      }
    }
    return null;
  }

  private static function hora(string $T): ?string
  {
    if (preg_match('/(?<!\d)(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?/iu', $T, $m)) {
      $h = (int) $m[1] % 12;
      if (strtolower($m[4]) === 'p') {
        $h += 12;
      }
      return sprintf('%02d:%s', $h, $m[2]) . (($m[3] ?? '') !== '' ? ':' . $m[3] : '');
    }
    if (preg_match('/(?<!\d)(\d{1,2}):(\d{2})(?::(\d{2}))?(?!\d)/', $T, $m)) {
      return sprintf('%02d:%s', (int) $m[1], $m[2]) . (($m[3] ?? '') !== '' ? ':' . $m[3] : '');
    }
    return null;
  }

  private static function rfc(string $T): ?string
  {
    if (preg_match('/\bRFC\s*:?\s*([A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3})\b/iu', $T, $m) === 1) {
      return strtoupper($m[1]);
    }
    return null;
  }

  private static function folio(string $T): ?string
  {
    $patron = '/\b(?:FOLIO|TICKET|NO\.?\s+DE\s+TICKET|RECIBO|COMPROBANTE)\s*(?:N[OÚU]\.?|#)?\s*:?\s*#?\s*([A-Z0-9][A-Z0-9-]{2,19})/iu';
    if (preg_match($patron, $T, $m) === 1) {
      return strtoupper($m[1]);
    }
    return null;
  }

  private static function concepto(string $T): ?string
  {
    if (preg_match('/\b(?:CONCEPTO|DESCRIPCI[OÓ]N|PERIODO)\s*:?\s*([^\n]{3,60})/iu', $T, $m) === 1) {
      $valor = self::limpiar($m[1]);
      if ($valor !== null) {
        return $valor;
      }
    }
    return null;
  }

  private static function comercio(string $T, string $tipo): ?string
  {
    foreach (self::COMERCIO[$tipo] ?? [] as $patron) {
      if (preg_match($patron, $T, $m) === 1) {
        $valor = self::limpiar($m[1]);
        if ($valor !== null) {
          return $valor;
        }
      }
    }
    if (preg_match_all('/(?:^|\n)[ \t]*([^\n]{3,60})/u', $T, $mm)) {
      foreach ($mm[1] as $linea) {
        $valor = self::limpiar($linea);
        if ($valor === null) {
          continue;
        }
        if (preg_match('/^(?:RFC|TICKET|FOLIO|FECHA|HORA|TOTAL|SUBTOTAL|IVA|CAMBIO|EFECTIVO|TEL|DIRECCI[OÓ]N)\b/iu', $valor) === 1) {
          continue;
        }
        return $valor;
      }
    }
    return null;
  }

  /** Normaliza un nombre: espacios, sufijos legales y longitud. */
  private static function limpiar(string $valor): ?string
  {
    $valor = trim((string) preg_replace('/\s+/', ' ', $valor));
    $valor = preg_replace(
      '/\s*,?\s*(?:S\.?\s*A\.?(?:\s*B\.?)?(?:\s+DE\s+C\.?\s*V\.?)?|S\.?\s*DE\s*R\.?\s*L\.?(?:\s+DE\s+C\.?\s*V\.?)?)\s*\.?\s*$/iu',
      '',
      $valor
    ) ?? $valor;
    $valor = trim($valor, " \t.,;:-");
    $largo = function_exists('mb_strlen') ? mb_strlen($valor) : strlen($valor);
    if ($largo < 2 || $largo > 60 || preg_match('/\p{L}/u', $valor) !== 1) {
      return null;
    }
    return $valor;
  }
}
