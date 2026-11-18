-- Enrichment of dealer articles (build step 5), loaded from the JSON files in
-- data/enrichment/articles by `npm run enrich:load`. One product = one file.
-- Cross-refs and fitment are used to FIND parts; they are never shown to
-- customers (see docs/superpowers/specs/2026-11-18-enrichment-search-design.md).

CREATE TABLE product_info (
  product_id    INT UNSIGNED PRIMARY KEY,
  status        VARCHAR(16)  NOT NULL,             -- done | partial | not_found
  name_en       VARCHAR(512) NULL,
  name_ru       VARCHAR(512) NULL,
  name_hy       VARCHAR(512) NULL,
  position      VARCHAR(255) NULL,
  brand_country VARCHAR(128) NULL,                 -- English, as in the file
  made_in       VARCHAR(128) NULL,                 -- English, as in the file
  is_car_maker  TINYINT(1)   NOT NULL,
  researched_at DATETIME     NOT NULL,
  file_sha256   CHAR(64)     CHARACTER SET ascii NOT NULL, -- of the JSON file; unchanged files are skipped
  loaded_at     DATETIME     NOT NULL,
  CONSTRAINT fk_product_info_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE product_cross_refs (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  type       VARCHAR(8)   NOT NULL,                                     -- oem | analog
  brand      VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,                 -- normalized
  code       VARCHAR(128) NOT NULL,                                     -- as written in the file
  code_norm  VARCHAR(64)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  verified   TINYINT(1)   NOT NULL,
  UNIQUE KEY uq_cross_refs (product_id, type, brand, code_norm),
  KEY ix_cross_refs_code (code_norm),
  CONSTRAINT fk_cross_refs_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Loaded now for the later search by car; not used by the bot yet.
CREATE TABLE product_fitment (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id   INT UNSIGNED NOT NULL,
  make         VARCHAR(128) NOT NULL,
  model        VARCHAR(255) NOT NULL,
  chassis      VARCHAR(255) NULL,                   -- may list several: "GGN155, GUN15#, ..."
  modification VARCHAR(512) NULL,
  engine_code  VARCHAR(255) NULL,
  engine_cc    INT          NULL,
  power_kw     INT          NULL,
  power_hp     INT          NULL,
  fuel         VARCHAR(64)  NULL,
  body         VARCHAR(128) NULL,
  year_from    SMALLINT     NULL,
  month_from   TINYINT      NULL,
  year_to      SMALLINT     NULL,
  month_to     TINYINT      NULL,
  position     VARCHAR(255) NULL,
  verified     TINYINT(1)   NOT NULL,
  KEY ix_fitment_product (product_id),
  CONSTRAINT fk_fitment_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE product_photos (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id       INT UNSIGNED NOT NULL,
  seq              TINYINT UNSIGNED NOT NULL,           -- order in the file, from 1
  file             VARCHAR(255) NOT NULL,               -- relative to data/enrichment/
  sha256           CHAR(64)     CHARACTER SET ascii NOT NULL,
  telegram_file_id VARCHAR(255) NULL,                   -- set after the first upload to Telegram
  UNIQUE KEY uq_photos (product_id, seq),
  CONSTRAINT fk_photos_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Brand the customer wrote next to the code (normalized), if any.
ALTER TABLE search_log
  ADD COLUMN brand VARCHAR(64) NULL AFTER code_norm;

-- What the customer searched when they pressed "Order" on a card.
ALTER TABLE orders
  ADD COLUMN search_log_id  INT UNSIGNED NULL,
  ADD COLUMN searched_code  VARCHAR(64)  NULL,                    -- as the customer wrote it
  ADD COLUMN match_kind     VARCHAR(20)  NOT NULL DEFAULT 'exact', -- exact | analog | analog_unverified
  ADD COLUMN customer_title VARCHAR(512) NULL;                    -- part name shown to the customer for an analog

-- One admin notice per chat per day when a chat hits the search limit.
CREATE TABLE search_limit_notices (
  telegram_chat_id BIGINT NOT NULL,
  day              DATE   NOT NULL,
  PRIMARY KEY (telegram_chat_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
