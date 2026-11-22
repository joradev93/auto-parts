-- Cart and multi-line orders (see docs/superpowers/specs/2026-11-20-cart-design.md).
-- orders becomes the order header; the part, price, search and answer columns
-- move to order_lines. Existing orders become a header plus one line.

-- The chat's cart. One line per (chat, offer, car).
CREATE TABLE cart_items (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,   -- carried by the cart buttons
  telegram_chat_id BIGINT            NOT NULL,                -- customer chat
  offer_id         INT UNSIGNED      NOT NULL,
  qty              SMALLINT UNSIGNED NOT NULL,                -- 1-99
  -- What the customer searched, computed when the item is added
  search_log_id    INT UNSIGNED NULL,
  searched_code    VARCHAR(64)  NULL,                         -- as the customer wrote it
  match_kind       VARCHAR(20)  NOT NULL DEFAULT 'exact',     -- exact | analog | analog_unverified
  customer_title   VARCHAR(512) NULL,                         -- part name shown to the customer for an analog
  -- The car of this line
  chat_vehicle_id  INT UNSIGNED NULL,
  car_text         VARCHAR(255) NULL,                         -- customer's own words when there is no VIN car
  added_at         DATETIME     NOT NULL,
  updated_at       DATETIME     NOT NULL,
  KEY ix_cart_items_chat_offer (telegram_chat_id, offer_id),
  CONSTRAINT fk_cart_items_offer   FOREIGN KEY (offer_id)        REFERENCES offers (id),
  CONSTRAINT fk_cart_items_vehicle FOREIGN KEY (chat_vehicle_id) REFERENCES chat_vehicles (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One row per part of an order. Part and prices are a snapshot at order time.
CREATE TABLE order_lines (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id            INT UNSIGNED NOT NULL,
  position            TINYINT UNSIGNED NOT NULL,              -- 1, 2, 3... within the order, as shown
  status              VARCHAR(16)  NOT NULL,                  -- pending | sent | accepted | rejected | cancelled
  offer_id            INT UNSIGNED NOT NULL,
  dealer_id           INT UNSIGNED NOT NULL,
  product_id          INT UNSIGNED NOT NULL,
  brand               VARCHAR(64)  NOT NULL,
  code_raw            VARCHAR(64)  NOT NULL,
  code_norm           VARCHAR(64)  NOT NULL,
  title               VARCHAR(512) NULL,
  qty                 SMALLINT UNSIGNED NULL,
  dealer_price_amd    INT UNSIGNED NOT NULL,                  -- per unit
  markup_percent      DECIMAL(5,2) NOT NULL,
  customer_price_amd  INT UNSIGNED NOT NULL,                  -- per unit
  -- What the customer searched
  search_log_id       INT UNSIGNED NULL,
  searched_code       VARCHAR(64)  NULL,
  match_kind          VARCHAR(20)  NOT NULL DEFAULT 'exact',  -- exact | analog | analog_unverified
  customer_title      VARCHAR(512) NULL,
  -- The car of this line
  chat_vehicle_id     INT UNSIGNED NULL,
  car_text            VARCHAR(255) NULL,
  -- Dealer answer, reminder, cancellation
  answered_at         DATETIME     NULL,
  answered_by_chat_id BIGINT       NULL,
  reminded_at         DATETIME     NULL,
  cancelled_at        DATETIME     NULL,
  UNIQUE KEY uq_order_lines_position (order_id, position),
  KEY ix_order_lines_status_dealer (status, dealer_id),
  CONSTRAINT fk_order_lines_order    FOREIGN KEY (order_id)        REFERENCES orders (id),
  CONSTRAINT fk_order_lines_offer    FOREIGN KEY (offer_id)        REFERENCES offers (id),
  CONSTRAINT fk_order_lines_dealer   FOREIGN KEY (dealer_id)       REFERENCES dealers (id),
  CONSTRAINT fk_order_lines_product  FOREIGN KEY (product_id)      REFERENCES products (id),
  CONSTRAINT fk_order_lines_vehicle  FOREIGN KEY (chat_vehicle_id) REFERENCES chat_vehicles (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Every message the bot sent about an order to a dealer or an admin,
-- so that it can be redrawn when a line or the order changes.
CREATE TABLE order_messages (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id   INT UNSIGNED NOT NULL,
  chat_id    BIGINT       NOT NULL,
  message_id BIGINT       NOT NULL,
  role       VARCHAR(8)   NOT NULL,                           -- dealer | admin
  dealer_id  INT UNSIGNED NULL,                               -- for a dealer message
  UNIQUE KEY uq_order_messages_msg (chat_id, message_id),
  KEY ix_order_messages_order (order_id),
  CONSTRAINT fk_order_messages_order  FOREIGN KEY (order_id)  REFERENCES orders (id),
  CONSTRAINT fk_order_messages_dealer FOREIGN KEY (dealer_id) REFERENCES dealers (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Every old order becomes line 1 of the same order id.
INSERT INTO order_lines
  (order_id, position, status, offer_id, dealer_id, product_id, brand, code_raw, code_norm, title, qty,
   dealer_price_amd, markup_percent, customer_price_amd,
   search_log_id, searched_code, match_kind, customer_title, chat_vehicle_id,
   answered_at, answered_by_chat_id, reminded_at)
SELECT
  id, 1,
  CASE status
    WHEN 'sent'     THEN 'sent'
    WHEN 'accepted' THEN 'accepted'
    WHEN 'rejected' THEN 'rejected'
    ELSE 'cancelled'
  END,
  offer_id, dealer_id, product_id, brand, code_raw, code_norm, title, qty,
  dealer_price_amd, markup_percent, customer_price_amd,
  search_log_id, searched_code, match_kind, customer_title, chat_vehicle_id,
  answered_at, answered_by_chat_id, admin_reminded_at
FROM orders;

-- Order header: new columns, then the status of the old rows.
ALTER TABLE orders
  ADD COLUMN placed_at            DATETIME NULL,
  ADD COLUMN paid_at              DATETIME NULL,
  ADD COLUMN paid_by_chat_id      BIGINT   NULL,
  ADD COLUMN cancelled_at         DATETIME NULL,
  ADD COLUMN cancelled_by_chat_id BIGINT   NULL,
  ADD COLUMN summary_shown        JSON     NULL;               -- the order summary message(s) shown to the customer

UPDATE orders SET
  placed_at = sent_at,
  status = CASE status
    WHEN 'accepted'  THEN 'confirmed'
    WHEN 'cancelled' THEN 'cancelled'
    WHEN 'expired'   THEN 'expired'
    ELSE 'cancelled'                                           -- qty, contact, address, confirm, sent, rejected
  END;

-- Drop the part, price, search, answer and reminder columns (now in order_lines).
ALTER TABLE orders
  DROP FOREIGN KEY fk_orders_offer,
  DROP FOREIGN KEY fk_orders_dealer,
  DROP FOREIGN KEY fk_orders_product,
  DROP FOREIGN KEY fk_orders_chat_vehicle;

ALTER TABLE orders
  DROP INDEX ix_orders_status_sent,
  DROP INDEX fk_orders_offer,
  DROP INDEX fk_orders_dealer,
  DROP INDEX fk_orders_product,
  DROP INDEX fk_orders_chat_vehicle,
  DROP COLUMN offer_id,
  DROP COLUMN dealer_id,
  DROP COLUMN product_id,
  DROP COLUMN brand,
  DROP COLUMN code_raw,
  DROP COLUMN code_norm,
  DROP COLUMN title,
  DROP COLUMN qty,
  DROP COLUMN dealer_price_amd,
  DROP COLUMN markup_percent,
  DROP COLUMN customer_price_amd,
  DROP COLUMN sent_at,
  DROP COLUMN answered_at,
  DROP COLUMN answered_by_chat_id,
  DROP COLUMN admin_reminded_at,
  DROP COLUMN search_log_id,
  DROP COLUMN searched_code,
  DROP COLUMN match_kind,
  DROP COLUMN customer_title,
  DROP COLUMN chat_vehicle_id,
  ADD KEY ix_orders_status_placed (status, placed_at);
