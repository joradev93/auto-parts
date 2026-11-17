-- AI conversations with a customer chat. A conversation ends after inactivity,
-- /start, or a message limit; history inside it is append-only.
CREATE TABLE ai_conversations (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  telegram_chat_id BIGINT   NOT NULL,
  started_at       DATETIME NOT NULL,
  last_activity_at DATETIME NOT NULL,
  closed_at        DATETIME NULL,
  KEY ix_ai_conversations_chat (telegram_chat_id, closed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Exact Claude API message history. `content` is JSON text exactly as sent or
-- received (LONGTEXT, not JSON: the JSON type reorders object keys, and
-- thinking blocks must go back to the API unchanged).
CREATE TABLE ai_messages (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  conversation_id INT UNSIGNED NOT NULL,
  seq             INT UNSIGNED NOT NULL,
  kind            VARCHAR(16)  NOT NULL,   -- user_text | assistant | tool_results
  role            VARCHAR(16)  NOT NULL,   -- user | assistant
  content         LONGTEXT     NOT NULL,
  created_at      DATETIME     NOT NULL,
  UNIQUE KEY uq_ai_messages_seq (conversation_id, seq),
  CONSTRAINT fk_ai_messages_conversation FOREIGN KEY (conversation_id) REFERENCES ai_conversations (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- What customers asked for, one row per request (updated as the dialogue
-- adds details). Raw material for enrichment and fitment research.
CREATE TABLE part_requests (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  conversation_id  INT UNSIGNED NOT NULL,
  telegram_chat_id BIGINT       NOT NULL,
  raw_text         TEXT         NOT NULL,
  language         VARCHAR(2)   NOT NULL,
  part             VARCHAR(255) NULL,   -- normalized English name, e.g. "brake pads"
  part_as_written  VARCHAR(255) NULL,
  position         VARCHAR(64)  NULL,
  make             VARCHAR(64)  NULL,
  model            VARCHAR(128) NULL,
  chassis          VARCHAR(32)  NULL,   -- e.g. F30, E53
  year             SMALLINT     NULL,
  engine           VARCHAR(64)  NULL,
  vin              VARCHAR(32)  NULL,
  part_code        VARCHAR(64)  NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_part_requests_conversation (conversation_id),
  CONSTRAINT fk_part_requests_conversation FOREIGN KEY (conversation_id) REFERENCES ai_conversations (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Every code search, found or not, from the direct path and from the AI.
CREATE TABLE search_log (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  telegram_chat_id BIGINT       NOT NULL,
  source           VARCHAR(8)   NOT NULL,   -- direct | ai
  query            VARCHAR(255) NOT NULL,
  code_norm        VARCHAR(64)  NOT NULL,
  results_count    INT UNSIGNED NOT NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_search_log_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
