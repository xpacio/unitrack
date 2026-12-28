<?php
declare(strict_types=1);

/**
 * OcrAlmacen — guarda fotos de recibos fuera del docroot y controla los
 * límites por usuario sin tablas (la migración va en fase 2).
 *
 * Estructura: /var/www/unitrack-data/ocr/YYMM/<aleatorio>-<md5>.<ext>
 * Control:    /var/www/unitrack-data/ocr/.control/
 *             - concurrente_<hash>.lock  (flock no bloqueante por usuario)
 *             - tasa_<hash>.json         (timestamps de la última hora)
 * Permisos: directorios 0750, archivos 0640. El proceso PHP corre como www-data.
 */
final class OcrAlmacen
{
  public const BASE = '/var/www/unitrack-data/ocr';
  public const MAX_POR_HORA = 20;
  private const VENTANA = 3600;
  private const CONTROL = self::BASE . '/.control';
  private const EXTENSIONES = ['jpg', 'png', 'webp'];

  /** Crea las carpetas base si no existen (idempotente). */
  public static function asegurarBase(): void
  {
    self::crearDir(self::BASE);
    self::crearDir(self::CONTROL);
  }

  private static function crearDir(string $dir): void
  {
    if (is_dir($dir)) {
      return;
    }
    if (!@mkdir($dir, 0750, true) && !is_dir($dir)) {
      throw new RuntimeException('No se pudo crear el directorio de datos OCR.');
    }
    @chmod($dir, 0750);
  }

  private static function clave(string $usuario): string
  {
    return substr(hash('sha256', $usuario), 0, 16);
  }

  /**
   * Toma el candado no bloqueante por usuario. Devuelve el recurso flock o
   * null si ya hay un OCR en curso para ese usuario (concurrencia = 1).
   *
   * @return resource|null
   */
  public static function bloquear(string $usuario)
  {
    self::asegurarBase();
    $ruta = self::CONTROL . '/concurrente_' . self::clave($usuario) . '.lock';
    $fp = @fopen($ruta, 'c');
    if ($fp === false) {
      throw new RuntimeException('No se pudo abrir el candado de OCR.');
    }
    if (!flock($fp, LOCK_EX | LOCK_NB)) {
      fclose($fp);
      return null;
    }
    @chmod($ruta, 0640);
    return $fp;
  }

  /** @param resource|null $fp */
  public static function liberar($fp): void
  {
    if (is_resource($fp)) {
      flock($fp, LOCK_UN);
      fclose($fp);
    }
  }

  /**
   * Cuenta los OCR de la última hora y poda los timestamps viejos. Devuelve
   * false si el usuario ya alcanzó el máximo. Se llama con el candado tomado.
   */
  public static function permitirTasa(string $usuario): bool
  {
    $ruta = self::CONTROL . '/tasa_' . self::clave($usuario) . '.json';
    $ahora = time();
    $previos = [];
    if (is_file($ruta)) {
      $datos = json_decode((string) @file_get_contents($ruta), true);
      if (is_array($datos)) {
        foreach ($datos as $marca) {
          if (is_int($marca)) {
            $previos[] = $marca;
          } elseif (is_string($marca) && ctype_digit($marca)) {
            $previos[] = (int) $marca;
          }
        }
      }
    }
    $vigentes = array_values(array_filter(
      $previos,
      static fn (int $t): bool => $t > $ahora - self::VENTANA
    ));
    if (count($vigentes) >= self::MAX_POR_HORA) {
      return false;
    }
    $vigentes[] = $ahora;
    if (@file_put_contents($ruta, json_encode($vigentes), LOCK_EX) === false) {
      throw new RuntimeException('No se pudo registrar el límite de OCR.');
    }
    @chmod($ruta, 0640);
    return true;
  }

  /**
   * Mueve la foto subida a YYMM/<archivo> y devuelve el foto_id relativo.
   * Si el OCR falla, el llamador puede borrarla con borrar().
   */
  public static function guardar(string $tmp, string $ext): string
  {
    if (!in_array($ext, self::EXTENSIONES, true)) {
      throw new RuntimeException('Extensión destino inválida.');
    }
    self::asegurarBase();
    $sub = date('ym');
    $dir = self::BASE . '/' . $sub;
    self::crearDir($dir);

    $md5 = @md5_file($tmp);
    if (!is_string($md5) || $md5 === '') {
      throw new RuntimeException('No se pudo leer la foto subida.');
    }
    $sufijo = bin2hex(random_bytes(8)) . '-' . substr($md5, 0, 12);
    $nombre = $sufijo . '.' . $ext;
    $destino = $dir . '/' . $nombre;

    if (!@move_uploaded_file($tmp, $destino)) {
      throw new RuntimeException('No se pudo guardar la foto.');
    }
    @chmod($destino, 0640);
    return $sub . '/' . $nombre;
  }

  public static function rutaDe(string $fotoId): string
  {
    return self::BASE . '/' . $fotoId;
  }

  public static function borrar(string $fotoId): void
  {
    @unlink(self::rutaDe($fotoId));
  }
}
