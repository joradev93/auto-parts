-- Per-dealer markup in percent. NULL = use DEFAULT_MARKUP_PERCENT from env.
ALTER TABLE dealers ADD COLUMN markup_percent DECIMAL(5,2) NULL AFTER telegram_chat_id;

UPDATE dealers SET markup_percent = 5 WHERE code = 'AUTOGO';
