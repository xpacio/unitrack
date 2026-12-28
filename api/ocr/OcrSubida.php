<?php
declare(strict_types=1);

/**
 * OcrSubida — validación de la foto de recibo que llega por multipart.
 *
 * El MIME real y la extensión destino se deciden por el contenido
 * (finfo + getimagesize), nunca por el nombre o la extensión del cliente.
 */
final class OcrSubida
{
  public const MAX_BYTES = 8 * 1024 * 1024;

  /** MIME real permitido → extensión destino. */
  private const MIMES = [
    'image/jpeg' => 'jpg',
    'image/png' => 'png',
    'image/webp' => 'webp',
  ];

  /** Extensión destino si el archivo es una imagen permitida; null si no. */
  public static function extensionParaMime(string $ruta): ?string
  {
    if (!is_file($ruta) || !is_readable($ruta)) {
      return null;
    }
    $mime = (new finfo(FILEINFO_MIME_TYPE))->file($ruta);
    if (!is_string($mime) || !isset(self::MIMES[$mime])) {
      return null;
    }
    $info = @getimagesize($ruta);
    if ($info === false || ($info['mime'] ?? null) !== $mime) {
      return null;
    }
    return self::MIMES[$mime];
  }
}
