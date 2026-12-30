CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  nombre VARCHAR(100) NOT NULL DEFAULT '',
  created BIGINT NOT NULL
);

ALTER TABLE items ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE items DROP COLUMN IF EXISTS monto;
ALTER TABLE items DROP COLUMN IF EXISTS periodicidad;
ALTER TABLE items DROP COLUMN IF EXISTS meta;
ALTER TABLE items DROP COLUMN IF EXISTS acumulado;
ALTER TABLE items DROP COLUMN IF EXISTS productos;

CREATE INDEX IF NOT EXISTS idx_items_user_id ON items(user_id);

ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token VARCHAR(64) DEFAULT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_at BIGINT DEFAULT 0;

CREATE TABLE IF NOT EXISTS items_finanza (
  id VARCHAR(36) PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  monto DECIMAL(12,2) NOT NULL DEFAULT 0,
  periodicidad VARCHAR(20) DEFAULT NULL,
  meta DECIMAL(12,2) NOT NULL DEFAULT 0,
  acumulado DECIMAL(12,2) NOT NULL DEFAULT 0,
  cantidad NUMERIC(12,3) NOT NULL DEFAULT 1,
  precio_unitario DECIMAL(12,2) NOT NULL DEFAULT 0
);

-- Soporte de cantidades decimales (3 decimales) en bases ya existentes.
ALTER TABLE items_finanza ALTER COLUMN cantidad TYPE NUMERIC(12,3);

-- Auditoría OCR: muestras confirmadas/corregidas por el usuario y plantillas declarativas.
CREATE TABLE IF NOT EXISTS ocr_muestras (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated TIMESTAMPTZ NOT NULL DEFAULT now(),
  foto_ruta TEXT NOT NULL,
  via TEXT,
  tipo_detectado TEXT,
  tipo_corregido TEXT,
  detectado JSONB,
  corregido JSONB,
  campos_cambiados TEXT[],
  texto_ocr TEXT,
  estado TEXT NOT NULL DEFAULT 'confirmada',
  item_id VARCHAR(64) NULL REFERENCES items(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_ocr_muestras_user_tipo ON ocr_muestras(user_id, tipo_detectado);
CREATE INDEX IF NOT EXISTS idx_ocr_muestras_user_estado ON ocr_muestras(user_id, estado);

CREATE TABLE IF NOT EXISTS ocr_plantillas (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NULL REFERENCES users(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  firmas JSONB,
  activa BOOLEAN NOT NULL DEFAULT true,
  created TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Los tipos de inversión (`inversion_movimiento`, `inversion_valoracion`, 20
-- caracteres) no caben en el `items.type VARCHAR(10)` original.
ALTER TABLE items ALTER COLUMN type TYPE VARCHAR(32);

-- Alinear la PK de finanzas con `items.id` para futuros identificadores largos.
ALTER TABLE items_finanza ALTER COLUMN id TYPE VARCHAR(64);

-- Cola de trabajos OCR asíncronos (los procesa api/ocr/procesar_trabajos.php por cron).
CREATE TABLE IF NOT EXISTS ocr_trabajos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated TIMESTAMPTZ NOT NULL DEFAULT now(),
  iniciado TIMESTAMPTZ NULL,
  foto_ruta TEXT NOT NULL,
  via TEXT,
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'procesando', 'listo', 'error')),
  resultado JSONB,
  error TEXT NULL,
  intentos INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_ocr_trabajos_estado_created ON ocr_trabajos(estado, created);
CREATE INDEX IF NOT EXISTS idx_ocr_trabajos_user_estado ON ocr_trabajos(user_id, estado);

-- Unidad de medida y total capturado para productos gasto (opcionales; NULL conserva el comportamiento previo).
ALTER TABLE items_finanza ADD COLUMN IF NOT EXISTS unidad VARCHAR(8) NULL;
ALTER TABLE items_finanza ADD COLUMN IF NOT EXISTS total NUMERIC(12,2) NULL;

ALTER TABLE items_finanza ADD COLUMN IF NOT EXISTS origen_id VARCHAR(64) NULL;
CREATE INDEX IF NOT EXISTS idx_items_finanza_origen ON items_finanza(origen_id);

-- Alarmas: hora local HH:MM y días de repetición (ISO 1=lunes..7=domingo; vacío = una vez en fecha_inicio).
ALTER TABLE items_finanza ADD COLUMN IF NOT EXISTS hora VARCHAR(5) NULL;
ALTER TABLE items_finanza ADD COLUMN IF NOT EXISTS dias VARCHAR(20) NULL;
