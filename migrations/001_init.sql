-- Dealers who send us stock exports.
CREATE TABLE dealers (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code             VARCHAR(32)  NOT NULL,          -- short stable id, e.g. AUTOGO
  name             VARCHAR(255) NOT NULL,
  telegram_chat_id BIGINT       NULL,              -- where order notifications go
  is_active        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_dealers_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- A part as identified by manufacturer brand + article number.
-- The same product can be stocked by several dealers (see offers).
CREATE TABLE products (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  brand       VARCHAR(64)  COLLATE utf8mb4_bin NOT NULL,            -- normalized: trimmed, uppercase; binary so the unique key matches normalizeBrand() exactly
  code_norm   VARCHAR(64)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL, -- normalized article, see normalizeCode()
  code_raw    VARCHAR(64)  NOT NULL,                                -- article as first seen in a dealer file
  description VARCHAR(512) NULL,                                    -- Russian description from dealer data
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_products_brand_code (brand, code_norm),
  KEY ix_products_code_norm (code_norm)                             -- search by code without brand
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Dealer stock and price for a product. Updated by each import.
CREATE TABLE offers (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dealer_id    INT UNSIGNED NOT NULL,
  product_id   INT UNSIGNED NOT NULL,
  qty          INT UNSIGNED NOT NULL,
  price_amd    INT UNSIGNED NOT NULL,                               -- dealer price, AMD
  dealer_title VARCHAR(512) NULL,                                   -- dealer's own description of the item
  synced_at    DATETIME     NOT NULL,                               -- last import that contained this row
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_offers_dealer_product (dealer_id, product_id),
  KEY ix_offers_product (product_id),
  CONSTRAINT fk_offers_dealer  FOREIGN KEY (dealer_id)  REFERENCES dealers (id),
  CONSTRAINT fk_offers_product FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
