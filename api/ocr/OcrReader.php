<?php
declare(strict_types=1);

require_once __DIR__ . '/OcrPreprocesador.php';
require_once __DIR__ . '/OcrDetector.php';
require_once __DIR__ . '/OcrPlantillas.php';

/**
 * OcrReader — lectura de recibos de comercio EN EL SERVIDOR.
 *
 *   PDF con texto  → pdftotext  (exacto, sin OCR)
 *   PDF escaneado  → pdftoppm + tesseract
 *   Imagen         → preprocesar con GD + tesseract
 *
 * Los binarios corren como subproceso con argv (nunca por shell), con timeout
 * y sobre temporales propios: el archivo viene de afuera y no se confía en él.
 * Antes del OCR la imagen se rota por EXIF, escala a ~2400 px y pasa a gris.
 * Devuelve tipo, confianza y los campos de un recibo de gasto (sin datos
 * bancarios: no hay CLABE, cuentas ni catálogo de bancos).
 */
final class OcrReader
{
  /**
   * Segundos antes de matar el subproceso de OCR/PDF. En prod el FPM corta la
   * petición a los 60 s (request_terminate_timeout): 30 s por paso y 50 s de
   * presupuesto total dejan margen para preprocesado y respuesta.
   */
  private const TIMEOUT = 30;
  /** Solo la primera página: un recibo es de una hoja (y acota el bombeo). */
  private const PAGINAS = 1;
  /** Resolución del rasterizado para OCR: más no mejora y pesa. */
  private const DPI = 200;
  /** Lado largo máximo al rasterizar: A4 a 200 dpi (11.69 in × 200). */
  private const MAX_PX = 2339;
  /** Techo total de la lectura (rasterizar + pase principal y respaldo de OCR). */
  private const PRESUPUESTO = 50;
  /** Debajo de esto el PDF se considera escaneo y va a OCR. */
  private const MIN_TEXTO = 40;

  /** Instante (microtime) en que se agota el presupuesto; null fuera de `leer()`. */
  private ?float $deadline = null;

  /**
   * @return array{via: string, texto: string, campos: array<string, mixed>,
   *               tipo: string, confianza: float, confiable: bool}
   */
  public function leer(string $ruta): array
  {
    if (!is_file($ruta) || !is_readable($ruta)) {
      throw new RuntimeException('Recibo ilegible: ' . $ruta);
    }

    $this->deadline = microtime(true) + self::PRESUPUESTO;
    try {
      [$texto, $via] = $this->extraerTexto($ruta);
    } finally {
      $this->deadline = null;
    }

    $det = OcrDetector::detectar($texto);
    $campos = OcrPlantillas::extraer($texto, $det['tipo']);

    return [
      'via' => $via,
      'texto' => $texto,
      'campos' => $campos,
      'tipo' => $det['tipo'],
      'confianza' => $det['confianza'],
      'confiable' => $campos['importe'] !== null
        && $campos['fecha'] !== null
        && $campos['comercio'] !== null,
    ];
  }

  /** Elige la ruta según el contenido real del archivo, no su extensión. */
  private function extraerTexto(string $ruta): array
  {
    $cabecera = (string) file_get_contents($ruta, false, null, 0, 8);

    if (strncmp($cabecera, '%PDF', 4) === 0) {
      $texto = $this->pdftotext($ruta);
      if (strlen(preg_replace('/\s+/', '', $texto) ?? '') >= self::MIN_TEXTO) {
        return [$texto, 'pdf-texto'];
      }
      $imagen = $this->pdftoppm($ruta);
      if ($imagen === null) {
        throw new RuntimeException('El PDF no tiene texto y no se pudo rasterizar.');
      }
      $prep = OcrPreprocesador::preparar($imagen);
      try {
        return [$this->ocrConHora($prep), 'pdf-ocr'];
      } finally {
        @unlink($imagen);
        if ($prep !== $imagen) {
          @unlink($prep);
        }
      }
    }

    if (@getimagesize($ruta) !== false) {
      $prep = OcrPreprocesador::preparar($ruta);
      try {
        return [$this->ocrConHora($prep), 'imagen-ocr'];
      } finally {
        if ($prep !== $ruta) {
          @unlink($prep);
        }
      }
    }

    throw new RuntimeException('Formato no soportado (ni PDF ni imagen).');
  }

  private function pdftotext(string $pdf): string
  {
    return $this->ejecutar(['pdftotext', '-layout', '-enc', 'UTF-8', $pdf, '-']);
  }

  /**
   * DPI para rasterizar: el nominal, salvo que la página declarada sea enorme
   * (fotos de iOS, escáneres a tamaño plano) — entonces se baja para acercar
   * el lado largo a MAX_PX, con 72 dpi como piso de legibilidad.
   */
  private function dpiPara(string $pdf): int
  {
    $info = '';
    try {
      $info = $this->ejecutar(['pdfinfo', $pdf], 3);
    } catch (RuntimeException $e) {
      return 72;
    }
    if (!preg_match('/Page size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts/', $info, $m)) {
      return self::DPI;
    }
    $pulgadas = max((float) $m[1], (float) $m[2]) / 72;
    if ($pulgadas <= 0) {
      return self::DPI;
    }
    $cabe = (int) floor(self::MAX_PX / $pulgadas);
    return max(72, min(self::DPI, $cabe));
  }

  /** Rasteriza solo la primera página a PNG en un temporal propio. */
  private function pdftoppm(string $pdf): ?string
  {
    $dir = sys_get_temp_dir() . '/unitrack_ocr_' . bin2hex(random_bytes(6));
    if (!@mkdir($dir, 0700, true)) {
      throw new RuntimeException('No se pudo crear el temporal de OCR.');
    }
    $this->ejecutar([
      'pdftoppm', '-r', (string) $this->dpiPara($pdf), '-png',
      '-f', '1', '-l', (string) self::PAGINAS, $pdf, $dir . '/pagina',
    ]);

    $salida = glob($dir . '/pagina*.png') ?: [];
    if ($salida === []) {
      @rmdir($dir);
      return null;
    }
    $destino = $dir . '.png';
    rename($salida[0], $destino);
    @rmdir($dir);

    return $destino;
  }

  /**
   * OCR de una imagen con `--psm` explícito (4 principal, 11 de respaldo):
   * el papel imprime fecha y hora en celdas contiguas y el pase normal
   * (psm 3) atrapa una u otra.
   */
  private function ocr(string $imagen, int $psm = 4, bool $unHilo = false): string
  {
    $cmd = ['tesseract', $imagen, '-', '-l', 'spa+eng'];
    if ($psm > 0) {
      $cmd[] = '--psm';
      $cmd[] = (string) $psm;
    }
    // psm 11 (sparse) con OMP por default cuesta ~34 s en prod contra ~17 s
    // con un hilo; en el pase normal no aporta y se deja el default.
    $env = $unHilo ? array_merge(getenv(), ['OMP_THREAD_LIMIT' => '1']) : null;
    return $this->ejecutar($cmd, null, $env);
  }

  /**
   * Texto de una imagen: pase principal psm 4 (rápido y conserva la hora) y
   * respaldo sparse (psm 11) solo si el texto no alcanza MIN_TEXTO o faltan
   * hora/importe. Si el presupuesto se agota antes del respaldo, se conserva
   * lo que el pase principal ya leyó.
   */
  private function ocrConHora(string $imagen): string
  {
    $principal = $this->ocr($imagen, 4);
    if (!$this->necesitaRespaldo($principal)) {
      return $principal;
    }
    $quedan = $this->deadline !== null ? $this->deadline - microtime(true) : null;
    if ($quedan !== null && $quedan < 6) {
      if ($principal !== '') {
        return $principal;
      }
      throw new RuntimeException('Tiempo de lectura agotado (' . self::PRESUPUESTO . 's)');
    }
    try {
      $sparse = $this->ocr($imagen, 11, true);
    } catch (RuntimeException $e) {
      if ($principal !== '') {
        return $principal;
      }
      throw $e;
    }
    if ($principal === '') {
      return $sparse;
    }
    return $sparse === '' ? $principal : $principal . "\n" . $sparse;
  }

  /** true si el pase principal no bastó (poco texto o falta hora/importe). */
  private function necesitaRespaldo(string $texto): bool
  {
    if (strlen(preg_replace('/\s+/', '', $texto) ?? '') < self::MIN_TEXTO) {
      return true;
    }
    $det = OcrDetector::detectar($texto);
    $campos = OcrPlantillas::extraer($texto, $det['tipo']);
    return $campos['hora'] === null || $campos['importe'] === null;
  }

  /**
   * Ejecuta sin shell (argv en array, así no hay inyección por nombre de
   * archivo) y con timeout duro: un archivo hostil no puede colgar el pool.
   *
   * @param array<int, string> $cmd
   */
  private function ejecutar(array $cmd, ?int $timeout = null, ?array $env = null): string
  {
    $limite = $timeout ?? self::TIMEOUT;
    if ($this->deadline !== null) {
      $restante = (int) ceil($this->deadline - microtime(true));
      if ($restante <= 0) {
        throw new RuntimeException('Tiempo de lectura agotado (' . self::PRESUPUESTO . 's)');
      }
      $limite = min($limite, $restante);
    }
    $tuberias = [];
    $proceso = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $tuberias, null, $env);
    if (!is_resource($proceso)) {
      throw new RuntimeException('No se pudo ejecutar ' . $cmd[0]);
    }

    stream_set_blocking($tuberias[1], false);
    stream_set_blocking($tuberias[2], false);

    $salida = '';
    $error = '';
    $inicio = microtime(true);

    while (true) {
      $salida .= (string) stream_get_contents($tuberias[1]);
      $error .= (string) stream_get_contents($tuberias[2]);

      $estado = proc_get_status($proceso);
      if (!$estado['running']) {
        break;
      }
      if (microtime(true) - $inicio > $limite) {
        proc_terminate($proceso, 9);
        fclose($tuberias[1]);
        fclose($tuberias[2]);
        proc_close($proceso);
        throw new RuntimeException('Timeout de ' . $limite . 's en ' . $cmd[0]);
      }
      usleep(50000);
    }

    fclose($tuberias[1]);
    fclose($tuberias[2]);
    $codigo = proc_close($proceso);

    if ($codigo !== 0 && trim($salida) === '') {
      throw new RuntimeException(
        sprintf('%s fallo (codigo %d): %s', $cmd[0], $codigo, trim($error))
      );
    }

    return $salida;
  }
}
