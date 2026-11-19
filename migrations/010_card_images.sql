-- Telegram file_id of generated card images
-- (docs/superpowers/specs/2026-11-19-shop-look-design.md, section 1).
-- A file_id works only for the bot that uploaded it, hence bot_id in the key.
CREATE TABLE card_images (
  bot_id BIGINT NOT NULL,
  content_hash CHAR(64) NOT NULL,
  telegram_file_id VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (bot_id, content_hash)
);
