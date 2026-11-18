-- Search by car (docs/superpowers/specs/2026-11-18-vehicle-search-design.md).
-- Both columns are derived by `npm run enrich:load` from the enrichment data.

-- Part type from a keyword dictionary (src/enrichment/part-types.ts); NULL = no type found.
ALTER TABLE product_info
  ADD COLUMN part_type VARCHAR(64) NULL,
  ADD KEY ix_product_info_part_type (part_type);

-- Clean model names of a fitment row ("4 RUNNER III" -> 4RUNNER, "RX330/350" -> RX330, RX350),
-- see src/search/model-family.ts. A customer's model is cleaned the same way and compared exactly.
CREATE TABLE product_fitment_models (
  fitment_id   INT UNSIGNED NOT NULL,
  model_family VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (fitment_id, model_family),
  KEY ix_fitment_models_family (model_family),
  CONSTRAINT fk_fitment_models_fitment FOREIGN KEY (fitment_id) REFERENCES product_fitment (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
