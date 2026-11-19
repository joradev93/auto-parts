-- VIN -> car (docs/superpowers/specs/2026-11-19-vin-decoding-design.md).

-- Decoded cars by VIN pattern: VIN characters 1-8 + 10-11 (no check digit, no
-- serial number), so one decode serves every car of that model/year/plant.
-- Holds no personal data. source: vpic | admin | customers | vpic_none
-- (vpic answered without a usable model; asked again after 30 days).
CREATE TABLE vin_patterns (
  pattern    CHAR(10)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  make       VARCHAR(64)  NULL,
  model      VARCHAR(128) NULL,
  year       SMALLINT     NULL,
  engine     VARCHAR(64)  NULL,
  chassis    VARCHAR(255) NULL,
  fuel       VARCHAR(64)  NULL,
  body       VARCHAR(64)  NULL,
  source     VARCHAR(16)  NOT NULL,
  checked_at DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One row per VIN a chat sent: the car shown to the customer and its state.
-- `vin` is personal data (like part_requests.vin).
-- source: vpic | admin | customers | customer (this chat said so) | local (make/year only)
-- status: asked | confirmed | need_model (model unknown, or the decoded car was rejected)
CREATE TABLE chat_vehicles (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  telegram_chat_id BIGINT       NOT NULL,
  vin              CHAR(17)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  pattern          CHAR(10)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  make             VARCHAR(64)  NULL,
  model            VARCHAR(128) NULL,
  year             SMALLINT     NULL,
  engine           VARCHAR(64)  NULL,
  chassis          VARCHAR(255) NULL,
  fuel             VARCHAR(64)  NULL,
  body             VARCHAR(64)  NULL,
  source           VARCHAR(16)  NOT NULL,
  status           VARCHAR(16)  NOT NULL,
  pending_text     TEXT         NULL,
  pending_used     TINYINT      NOT NULL DEFAULT 0,
  rejected         VARCHAR(255) NULL,
  created_at       DATETIME     NOT NULL,
  confirmed_at     DATETIME     NULL,
  KEY ix_chat_vehicles_chat (telegram_chat_id, created_at),
  KEY ix_chat_vehicles_pattern (pattern)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The confirmed car of the chat when the order was drafted.
ALTER TABLE orders
  ADD COLUMN chat_vehicle_id INT UNSIGNED NULL,
  ADD CONSTRAINT fk_orders_chat_vehicle FOREIGN KEY (chat_vehicle_id) REFERENCES chat_vehicles (id);
