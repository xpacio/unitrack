<?php
declare(strict_types=1);

/**
 * OcrPreprocesador — mejora la imagen antes del OCR usando GD.
 *
 * - Rota según la orientación EXIF (fotos de celular).
 * - Escala el lado mayor a ~1800 px.
 * - Convierte a gris y sube el contraste.
 *
 * Si GD no está disponible o algo falla, devuelve la ruta original:
 * el OCR siempre puede intentarse con el archivo tal cual.
 */
final class OcrPreprocesador
{
  private const LADO_OBJETIVO = 1800;
  private const MAX_PIXELES = 40000000;

  /** Devuelve la ruta de la imagen procesada; si no se pudo, la original. */
  public static function preparar(string $ruta): string
  {
    if (!function_exists('imagecreatefromstring')) {
      return $ruta;
    }
    $info = @getimagesize($ruta);
    if ($info === false) {
      return $ruta;
    }
    [$ancho, $alto] = $info;
    if ($ancho <= 0 || $alto <= 0 || $ancho * $alto > self::MAX_PIXELES) {
      return $ruta;
    }
    $bytes = @file_get_contents($ruta);
    if ($bytes === false) {
      return $ruta;
    }
    $im = @imagecreatefromstring($bytes);
    if (!$im instanceof GdImage) {
      return $ruta;
    }

    $im = self::rotarPorExif($im, $ruta, (string) ($info['mime'] ?? ''));
    $im = self::escalar($im);
    if (!@imagefilter($im, IMG_FILTER_GRAYSCALE)) {
      return $ruta;
    }
    @imagefilter($im, IMG_FILTER_CONTRAST, -20);

    $temporal = sys_get_temp_dir() . '/unitrack_ocr_' . bin2hex(random_bytes(6)) . '.png';
    if (!@imagepng($im, $temporal)) {
      @unlink($temporal);
      return $ruta;
    }
    return $temporal;
  }

  private static function rotarPorExif(GdImage $im, string $ruta, string $mime): GdImage
  {
    if (!function_exists('exif_read_data') || stripos($mime, 'jpeg') === false) {
      return $im;
    }
    $exif = @exif_read_data($ruta);
    $orientacion = (int) ($exif['Orientation'] ?? 1);
    $angulo = match ($orientacion) {
      3 => 180,
      6 => -90,
      8 => 90,
      default => 0,
    };
    if ($angulo === 0) {
      return $im;
    }
    $girada = @imagerotate($im, $angulo, 0);
    return $girada instanceof GdImage ? $girada : $im;
  }

  private static function escalar(GdImage $im): GdImage
  {
    $ancho = imagesx($im);
    $alto = imagesy($im);
    $mayor = max($ancho, $alto);
    if ($mayor === 0) {
      return $im;
    }
    if ($mayor <= self::LADO_OBJETIVO && $mayor >= 1000) {
      return $im;
    }
    $factor = self::LADO_OBJETIVO / $mayor;
    $nuevoAncho = max(1, (int) round($ancho * $factor));
    $nuevoAlto = max(1, (int) round($alto * $factor));
    $escalada = @imagescale($im, $nuevoAncho, $nuevoAlto, IMG_BICUBIC);
    return $escalada instanceof GdImage ? $escalada : $im;
  }
}
