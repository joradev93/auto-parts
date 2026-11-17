-- One-time token for the dealer's deep link (t.me/<bot>?start=dealer_<token>).
-- Cleared when used; NULL means no link is pending.
ALTER TABLE dealers
  ADD COLUMN link_token VARCHAR(32) NULL,
  ADD UNIQUE KEY uq_dealers_link_token (link_token);

-- Telegram chats that receive every order (Jora). Connected with the admin link.
CREATE TABLE admins (
  telegram_chat_id BIGINT   PRIMARY KEY,
  created_at       DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Contact details remembered per customer chat for repeat orders.
CREATE TABLE customers (
  telegram_chat_id BIGINT       PRIMARY KEY,
  phone            VARCHAR(32)  NOT NULL,
  address          VARCHAR(300) NOT NULL,
  updated_at       DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One row per order, from the first "Order" tap (draft) to the dealer answer.
-- Part and prices are a snapshot at order time; totals are qty x unit price.
CREATE TABLE orders (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,  -- order number shown to people
  telegram_chat_id    BIGINT       NOT NULL,                    -- customer chat
  lang                VARCHAR(2)   NOT NULL,                    -- hy | ru | en
  status              VARCHAR(16)  NOT NULL,                    -- qty | contact | address | confirm | sent | accepted | rejected | cancelled | expired
  offer_id            INT UNSIGNED NOT NULL,
  dealer_id           INT UNSIGNED NOT NULL,
  product_id          INT UNSIGNED NOT NULL,
  brand               VARCHAR(64)  NOT NULL,
  code_raw            VARCHAR(64)  NOT NULL,
  code_norm           VARCHAR(64)  NOT NULL,
  title               VARCHAR(512) NULL,
  qty                 SMALLINT UNSIGNED NULL,
  dealer_price_amd    INT UNSIGNED NOT NULL,                    -- per unit
  markup_percent      DECIMAL(5,2) NOT NULL,
  customer_price_amd  INT UNSIGNED NOT NULL,                    -- per unit
  phone               VARCHAR(32)  NULL,
  address             VARCHAR(300) NULL,
  customer_name       VARCHAR(255) NULL,                        -- Telegram first + last name
  customer_username   VARCHAR(64)  NULL,
  last_activity_at    DATETIME     NOT NULL,                    -- draft expiry
  sent_at             DATETIME     NULL,
  answered_at         DATETIME     NULL,
  answered_by_chat_id BIGINT       NULL,
  admin_reminded_at   DATETIME     NULL,
  created_at          DATETIME     NOT NULL,
  KEY ix_orders_chat_status (telegram_chat_id, status),
  KEY ix_orders_status_sent (status, sent_at),
  CONSTRAINT fk_orders_offer   FOREIGN KEY (offer_id)   REFERENCES offers (id),
  CONSTRAINT fk_orders_dealer  FOREIGN KEY (dealer_id)  REFERENCES dealers (id),
  CONSTRAINT fk_orders_product FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
