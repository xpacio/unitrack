<?php
declare(strict_types=1);

/**
 * OcrDetector — detector de tipo de recibo de comercio por firmas ponderadas.
 *
 * Cada tipo suma el peso de sus firmas que calzan y tiene vetos que lo
 * descartan por completo. Gana el puntaje más alto; si empata, no alcanza el
 * mínimo o un patrón falla, devuelve `desconocido` (nunca decide el orden de
 * la tabla). `confianza` se normaliza a 0..1 según la ventaja sobre el
 * segundo lugar.
 */
final class OcrDetector
{
  public const DESCONOCIDO = 'desconocido';
  private const MINIMO = 4;

  /**
   * @var array<string, array{firmas: array<int, array{0: string, 1: int}>, excluye: array<int, string>}>
   */
  private const TIPOS = [
    'oxxo' => [
      'firmas' => [
        ['/\bOXXO\b/iu', 6],
        ['/tienda\s+de\s+conveniencia/iu', 3],
        ['/\b(?:botana|refresco|hielo)\b/iu', 1],
      ],
      'excluye' => ['/(?:gasolina|\bmagna\b|\bpremium\b|\bdiesel\b|\bkwh\b)/iu'],
    ],
    'supermercado' => [
      'firmas' => [
        ['/\b(?:SORIANA|WALMART|chedr?a?u[ti]?|LA\s+COMER|BODEGA\s+AURRERA|SUPERAMA|FRESKO|CASA\s+LEY)\b/iu', 6],
        ['/\bsupermercado\b/iu', 4],
        ['/\b(?:abarrotes|carrito\s+de\s+compra|ticket\s+de\s+compra)\b/iu', 1],
      ],
      'excluye' => ['/(?:gasolina|\bmagna\b|\bpremium\b|\bdiesel\b|\bkwh\b)/iu'],
    ],
    'gasolina' => [
      'firmas' => [
        ['/\bPEMEX\b/iu', 5],
        ['/\bgasolinera\b/iu', 5],
        ['/\bgasolina\b/iu', 4],
        ['/\b(?:magna|premium|diesel)\b/iu', 3],
        ['/\blitros?\b/iu', 3],
      ],
      'excluye' => ['/(?:\bCFE\b|Comisi[oó]n\s+Federal\s+de\s+Electricidad|\bkwh\b)/iu'],
    ],
    'luz' => [
      'firmas' => [
        ['/\bCFE\b/iu', 6],
        ['/Comisi[oó]n\s+Federal\s+de\s+Electricidad/iu', 6],
        ['/\bkwh\b/iu', 4],
        ['/\b(?:recibo\s+de\s+luz|energ[ií]a\s+el[eé]ctrica)\b/iu', 4],
        ['/\bperiodo\s+facturado\b/iu', 3],
      ],
      'excluye' => ['/(?:gasolina|\bmagna\b|\bpremium\b|\bdiesel\b)/iu'],
    ],
    'restaurante' => [
      'firmas' => [
        ['/\brestaurante\b/iu', 6],
        ['/\b(?:mesa|mesero|comanda)\b/iu', 3],
        ['/\b(?:alimentos|bebidas|platillos?)\b/iu', 2],
        ['/\bpropina\b/iu', 2],
      ],
      'excluye' => ['/(?:gasolina|\bkwh\b|\bCFE\b|\bfarmacia\b)/iu'],
    ],
    'farmacia' => [
      'firmas' => [
        ['/\bfarmacia\b/iu', 6],
        ['/\bBENAVIDES\b/iu', 5],
        ['/\bFARMACIAS\s+GUADALAJARA\b/iu', 6],
        ['/\bSIMILARES\b/iu', 5],
        ['/\bmedicamentos?\b/iu', 3],
      ],
      'excluye' => ['/(?:gasolina|\bkwh\b|\bCFE\b)/iu'],
    ],
  ];

  /**
   * @return array{tipo: string, puntaje: int, confianza: float, evidencia: array<int, string>, puntajes: array<string, int>}
   */
  public static function detectar(string $texto): array
  {
    $puntajes = [];
    $evidencia = [];
    $fallo = false;

    foreach (self::TIPOS as $id => $tipo) {
      $suma = 0;
      $veta = false;

      foreach ($tipo['excluye'] as $patron) {
        $r = preg_match($patron, $texto);
        if ($r === false) {
          $fallo = true;
          continue;
        }
        if ($r === 1) {
          $veta = true;
          break;
        }
      }
      if ($veta) {
        continue;
      }

      foreach ($tipo['firmas'] as [$patron, $peso]) {
        $r = preg_match($patron, $texto);
        if ($r === false) {
          $fallo = true;
          continue;
        }
        if ($r === 1) {
          $suma += $peso;
          $evidencia[] = sprintf('%s: %s (+%d)', $id, self::legible($patron), $peso);
        }
      }

      if ($suma > 0) {
        $puntajes[$id] = $suma;
      }
    }

    if ($fallo) {
      return self::resultado(self::DESCONOCIDO, 0, 0.0, [], []);
    }

    arsort($puntajes);
    $ids = array_keys($puntajes);

    if ($ids === [] || $puntajes[$ids[0]] < self::MINIMO) {
      return self::resultado(self::DESCONOCIDO, 0, 0.0, [], $puntajes);
    }

    if (isset($ids[1]) && $puntajes[$ids[1]] === $puntajes[$ids[0]]) {
      return self::resultado(self::DESCONOCIDO, 0, 0.0, [], $puntajes);
    }

    $ganador = $ids[0];
    $puntaje = $puntajes[$ganador];
    $segundo = isset($ids[1]) ? $puntajes[$ids[1]] : 0;
    $confianza = round($puntaje / ($puntaje + $segundo), 2);

    $delGanador = array_values(array_filter(
      $evidencia,
      static fn (string $e): bool => str_starts_with($e, $ganador . ':')
    ));

    return self::resultado($ganador, $puntaje, $confianza, $delGanador, $puntajes);
  }

  /**
   * @param array<int, string> $evidencia
   * @param array<string, int> $puntajes
   * @return array{tipo: string, puntaje: int, confianza: float, evidencia: array<int, string>, puntajes: array<string, int>}
   */
  private static function resultado(string $tipo, int $puntaje, float $confianza, array $evidencia, array $puntajes): array
  {
    return [
      'tipo' => $tipo,
      'puntaje' => $puntaje,
      'confianza' => $confianza,
      'evidencia' => $evidencia,
      'puntajes' => $puntajes,
    ];
  }

  private static function legible(string $patron): string
  {
    $s = preg_replace('#^/|/[a-z]*$#', '', $patron) ?? $patron;
    return str_replace(
      ['\\s+', '[oó]', '[uú]', '[eé]', '[ií]', '\\d+', '\\d', '\\b', '?:', '|'],
      [' ', 'o', 'u', 'e', 'i', 'N', 'N', '', '', '/'],
      $s
    );
  }
}
