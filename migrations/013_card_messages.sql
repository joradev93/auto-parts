-- Which part each sent search card showed: a reply to a card tells the AI the
-- exact part, and check_fit works only for parts shown in that chat.
-- The offer, not the text: the AI gets only the safe fields of the part.
CREATE TABLE card_messages (
  telegram_chat_id BIGINT       NOT NULL,
  message_id       INT UNSIGNED NOT NULL,
  offer_id         INT UNSIGNED NOT NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (telegram_chat_id, message_id),
  KEY ix_card_messages_offer (telegram_chat_id, offer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
