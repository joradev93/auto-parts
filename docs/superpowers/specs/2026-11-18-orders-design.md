# Orders: order flow and dealer notification — design (build step 4)

Date: 2026-11-18. Status: approved by Jora.

## Intent

Today a customer finds a part (by code, or through the AI) and sees cards with
an "Order" button, but the button only answers "ordering is coming soon". This
step makes the button work: the bot collects quantity, phone and address,
saves the order, sends it to the dealer and to Jora, and the dealer confirms
availability with one button. The customer gets the result in the bot.

Why: orders are how the service earns money (markup on the dealer price).
The dealer must not talk to the customer directly, and must not see the
customer's contacts or our price — Jora keeps the customer relationship and
decides himself who delivers and how.

## Goals

- "Order" button on a card starts the order of exactly that offer.
- The bot asks, step by step: quantity → phone → address → summary with
  "Confirm". Every step has "Cancel".
- Phone and address are remembered per customer; a repeat order asks only the
  quantity and goes to the summary.
- On "Confirm": the order is saved with a number, the dealer and Jora are
  notified, the customer gets "Order №N received, waiting for the seller to
  confirm availability".
- The dealer answers with [✅ Принять] or [❌ Нет в наличии]. The customer is
  told the result. On "no stock" the bot shows other in-stock offers of the
  same code, if there are any.
- Jora sees everything about every order and the dealer's answer, and can
  answer for the dealer.
- No dealer answer in 30 minutes → Jora gets a reminder.
- Dealers and Jora connect their Telegram chat to the bot once, with a deep
  link.

## Non-goals (this step)

- **Payment — not done yet.** The customer is told "we will contact you about
  payment and delivery". Jora handles it by hand. The order still stores the
  dealer price, markup and customer price at order time, so payment can be
  added later.
- **Delivery — not done yet.** Jora decides later who delivers and how. The
  dealer gets no address and no phone in this step.
- Cart / several items in one order. One order = one offer.
- Customer cancelling an order after it was sent (they write to Jora / later).
- Order history for the customer ("my orders").
- Dealer connected through a Telegram group (only a private chat with the bot).
- Any AI involvement in the order flow (no `create_order` tool, no Claude calls).

## Anti-goals

- The dealer sees the customer's phone, address, name, or our customer price.
- The customer sees the dealer's name, the dealer price, or the exact stock
  quantity.
- A customer's free-text search ends up stored as an address, or an order is
  created twice, because of an old button pressed in an old message.
- An order is lost because the bot restarted in the middle of it, or because
  sending to the dealer failed.
- Anyone who is not the dealer or Jora can accept or reject an order.

## Decisions by Jora

1. Orders reach the dealer **through our bot**, not from Jora's personal
   account. The dealer operator connects once by a deep link; Jora connects
   with his own link whose secret is in `.env`.
2. The dealer confirms availability with buttons [✅ Принять] / [❌ Нет в
   наличии] (option B). The bot tells the customer the result. On "no stock"
   the bot offers other offers of that code if there are any.
3. Payment: skipped, marked "not done yet". Prices at order time are stored.
4. Delivery: not decided, marked "not done yet".
5. Dealer sees: order number, part (brand, code, title), quantity, **his own
   price**, the buttons. No phone, no address, no customer name, no customer
   price.
6. Jora sees everything: part, quantity, both prices, phone, address, the
   customer's Telegram name, which dealer, the dealer's answer.
7. Customer sees "Order №… received", then either "the seller confirmed
   availability, we will contact you about payment and delivery" or "out of
   stock" plus alternatives.
8. Build approach A (below).
9. Stock: "Принять" reduces the offer's `qty` by the ordered quantity;
   "Нет в наличии" sets it to 0. Nothing changes while the order waits for
   the answer (no reservation). The case "the dealer has some, but fewer than
   ordered" is answered with "Нет в наличии" for now (rare; most orders are
   1–2 pieces).

Proposals I made during the discussion that Jora did not object to (treated
as decided): quantity buttons 1 / 2 / 4 / "other"; never show the exact stock;
one item per order; address as free text; remember phone and address for
repeat orders; summary with "Confirm" and "Edit"; "Cancel" on every step;
dealer messages in Russian; Jora reminded after 30 minutes without a dealer
answer.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Order draft is a row in MySQL with a `status` that names the step (`qty → contact → address → confirm → sent → accepted/rejected`). Each update looks up the chat's active draft and handles it. | Survives bot restarts; every step is a plain function that is easy to test; the order table is also the order history Jora needs. A little more code for routing. |
| B | grammY `conversations` plugin (the flow written as one async function with `await` for each answer). | Short code, but the plugin replays the function on every update, keeps state in its own storage, and makes the "old button pressed" and restart cases harder to see and test. A new dependency. |
| C | A Claude tool `create_order`; the AI collects quantity, phone, address in the chat. | Costs money on every order step, can mis-hear a phone number, and the AI must never be the thing that decides prices or confirms an order. `CLAUDE.md` listed this tool; this step drops it. |

## Design

### Customer flow

```
card: MEYLE 3003435120 · 5 250 ֏ · в наличии   [Заказать]
  │ tap
  ▼
"Сколько штук?"                      [1] [2] [4] [Другое] [Отмена]
  │ 2   (or a typed number 1–99)
  ▼
"Отправьте номер телефона"           reply keyboard: [📱 Отправить номер] [Отмена]
  │ contact (or typed phone)
  ▼
"Напишите адрес доставки"            [Отмена]
  │ "Ереван, Комитас 5, кв 12"
  ▼
Заказ:
MEYLE 3003435120
Датчик износа колодок
2 × 5 250 ֏ = 10 500 ֏
Телефон: +37491123456
Адрес: Ереван, Комитас 5, кв 12
Оплата и доставка: с вами свяжутся.   [✅ Подтвердить] [✏️ Изменить] [❌ Отмена]
  │ confirm
  ▼
"Заказ №57 принят. Ждём подтверждения наличия от продавца."
  … later …
"Заказ №57: продавец подтвердил наличие. С вами свяжутся по оплате и доставке."
  or
"Заказ №57: к сожалению, этой детали нет в наличии." + other cards, or
"Других вариантов сейчас нет."
```

Rules:

- **Next missing field.** A draft has three fields: `qty`, `phone`,
  `address`. After any step the draft moves to the first empty field, in that
  order; when none is empty it moves to `confirm` (the summary). A new draft
  is prefilled with the phone and address saved for this chat, so a repeat
  order is: quantity → summary.
- **Edit.** "Изменить" on the summary shows [Количество] [Телефон] [Адрес]
  [Назад]. Choosing one clears that field and the "next missing field" rule
  takes the customer to its step and then back to the summary.
- **Quantity.** Buttons 1, 2, 4; "Другое" asks to type a number. A typed
  integer 1–99 is accepted in the quantity step with or without pressing
  "Другое". If the quantity is more than the offer's stock: "Столько сейчас
  нет в наличии, выберите меньше" — the exact stock is never shown.
- **Phone.** From the Telegram contact button (`message:contact`, any
  contact is accepted — the customer may order for a relative), or typed.
  Typed phone: remove spaces, `-`, `(`, `)`; the rest must match
  `^\+?\d{8,15}$`. Stored as given after that cleanup (no country-code
  rewriting).
- **Address.** Free text, 5–300 characters after trim. The summary shows it,
  so a wrong address is caught there.
- **Cancel.** Every step has it: inline [Отмена] button, and in the contact
  step the reply-keyboard button "Отмена" (arrives as text equal to the
  localized cancel label). Cancel → status `cancelled`, reply keyboard
  removed, "Заказ отменён".
- **Language.** The order uses the language of the card it was started from:
  the order button carries it (`order:<offerId>:<lang>`). Old cards without
  the language part (`order:<offerId>`) use `clientLang(ctx)`. The language is
  stored on the order and used for every later customer message about it.
- **One active draft per chat.** Tapping "Order" on any card cancels any other
  draft of this chat and starts a new one.
- **Draft expiry.** A draft with no customer action for 30 minutes is
  expired (status `expired`), checked when the chat's next update arrives (no
  timer needed). `/start` also cancels the chat's draft. This keeps a later
  search from being read as an address.
- **While a draft is active**, the chat's text and contact messages go to the
  order flow, not to the code search or the AI. Text that does not fit the
  current step gets the step's question again (with its buttons).
  Non-text messages (photo, sticker…) also get the step's question again.
- **Old buttons.** Every order button carries the order id. A button whose
  order is not this chat's active draft, or not in the step the button
  belongs to, only answers the callback with "Этот заказ уже неактуален"
  (localized) and changes nothing.

### Offer checks

- **On "Order" tap**: the offer must still exist, `qty > 0`, dealer
  `is_active = 1`. If not: "Эта деталь уже закончилась" + alternatives (see
  below). The draft snapshots: offer id, dealer id, product id, brand,
  `code_raw`, `code_norm`, title, dealer price, the markup percent used, and
  the customer unit price (`customerPriceAmd`).
- **On "Confirm"**: re-read the offer. If it is gone, out of stock, or the
  dealer is inactive → draft `cancelled`, "Эта деталь уже закончилась" +
  alternatives. If stock is now below the ordered quantity → back to the
  quantity step with the "not that many" text. If the customer unit price
  changed (a new import) → update the snapshot, show the summary again with
  "Цена изменилась" on top, and wait for a new confirm. The customer always
  confirms the price they will pay.
- **Alternatives**: `searchByCode(code_norm)` minus the offer of this order;
  shown as normal cards (with Order buttons) in the order's language. None →
  "Других вариантов сейчас нет".

### Sending the order

On a valid confirm, in one DB transaction: order status `sent`, `sent_at`,
customer name and username copied from the Telegram user, and the chat's
saved phone and address updated (`customers` row upserted). Then, outside the
transaction:

1. Customer: "Заказ №<id> принят. Ждём подтверждения наличия от продавца."
   (reply keyboard removed if still shown).
2. Dealer chat (if the dealer is connected), Russian:
   ```
   🆕 Заказ №57
   MEYLE 3003435120
   Датчик износа колодок задний
   Количество: 2
   Ваша цена: 5 000 ֏ × 2 = 10 000 ֏
   Есть в наличии?          [✅ Принять] [❌ Нет в наличии]
   ```
3. Every admin chat (Jora), Russian, same buttons:
   ```
   🆕 Заказ №57 — AUTOGO
   MEYLE 3003435120
   Датчик износа колодок задний
   Количество: 2
   Цена дилера: 5 000 ֏ × 2 = 10 000 ֏
   Цена клиенту: 5 250 ֏ × 2 = 10 500 ֏ (наценка 5%)
   Клиент: Armen Petrosyan @armen_p
   Телефон: +37491123456
   Адрес: Ереван, Комитас 5, кв 12
   Дилер: уведомлён | ⚠️ не подключён к боту | ⚠️ не удалось отправить
   ```

Failures: the order is already saved as `sent` before any message goes out.
A failed dealer send is logged and shown in Jora's message ("не удалось
отправить"); Jora answers for the dealer. A failed admin send is logged. A
failed customer message is logged. No admin connected at all → a warning in
the log at startup and on each order.

### Dealer answer

- Buttons: `da:<orderId>` (accept), `dr:<orderId>` (reject).
- **Who may press:** the chat must be the order's dealer chat
  (`dealers.telegram_chat_id` of the order's dealer) or an admin chat.
  Anyone else: callback answered with "Нет доступа", nothing changes.
- **First answer wins:** `UPDATE orders SET status = ?, answered_at = ?,
  answered_by_chat_id = ? WHERE id = ? AND status = 'sent'`. If no row
  changed: callback answered "Заказ уже: принят / нет в наличии" and nothing
  else happens.
- The pressed message is edited: buttons removed, a line added
  "✅ Принят" or "❌ Нет в наличии". The other copy (dealer's or Jora's)
  keeps its buttons; pressing them later gets "Заказ уже: …". No message ids
  are stored.
- **Stock update** happens in the same transaction as the "first answer
  wins" update, only when that update changed a row: accept →
  `UPDATE offers SET qty = GREATEST(CAST(qty AS SIGNED) - ?, 0) WHERE id = ?`
  (never below 0; `qty` is unsigned); reject → `qty = 0`. The next import of
  that dealer overwrites `qty` as usual.
- Accept → customer: "Заказ №N: продавец подтвердил наличие. С вами
  свяжутся по оплате и доставке." Admins (if the dealer pressed): "Заказ №N:
  дилер принял."
- Reject → (stock set to 0 above, so other customers stop seeing the offer
  until the next import of that dealer). Customer: "Заказ №N: к сожалению,
  этой детали нет в наличии." + alternatives. Admins (if the dealer
  pressed): "Заказ №N: дилер ответил «нет в наличии»."

### Reminder to Jora

A timer in `main.ts`, every 60 seconds: orders with status `sent`,
`sent_at` older than 30 minutes and `admin_reminded_at IS NULL` → each admin
gets "⏰ Заказ №N: дилер не ответил за 30 минут." plus the same two buttons;
`admin_reminded_at` is set. One reminder per order. The timer stops on
shutdown before the pool ends.

### Connecting dealers and Jora

- **Jora (admin):** `.env` `ADMIN_LINK_SECRET` (16–58 chars of
  `[A-Za-z0-9_-]`, checked at startup; empty = admin linking off with a log
  warning). Link: `https://t.me/<bot>?start=admin_<secret>`. On `/start
  admin_<secret>` with a matching secret (constant-time compare) the chat is
  saved in `admins`, reply "Этот чат подключён как администратор". Several
  admin chats are allowed (a partner later).
- **Dealer:** `npm run link -- dealer AUTOGO` creates a random one-time token
  (`dealers.link_token`, 24 chars `[A-Za-z0-9]`) and prints
  `https://t.me/<bot>?start=dealer_<token>`. `npm run link -- admin` prints
  the admin link. On `/start dealer_<token>`: the dealer's
  `telegram_chat_id` is set to this chat, `link_token` cleared (one-time),
  reply "Этот чат подключён к заказам дилера <name>". To move a dealer to
  another chat, Jora runs the script again.
- **Wrong or used secret/token:** treated as a plain `/start` (normal
  greeting), no hint that a secret exists.
- Deep links work only in a private chat with the bot.

### Data — migration `005_orders.sql`

```sql
ALTER TABLE dealers ADD COLUMN link_token VARCHAR(32) NULL,
                    ADD UNIQUE KEY uq_dealers_link_token (link_token);

CREATE TABLE admins (
  telegram_chat_id BIGINT PRIMARY KEY,
  created_at DATETIME NOT NULL
);

-- Contact details remembered per customer chat for repeat orders.
CREATE TABLE customers (
  telegram_chat_id BIGINT PRIMARY KEY,
  phone      VARCHAR(32)  NOT NULL,
  address    VARCHAR(300) NOT NULL,
  updated_at DATETIME     NOT NULL
);

-- One row per order, from the first "Order" tap (draft) to the dealer answer.
CREATE TABLE orders (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,  -- order number shown to people
  telegram_chat_id    BIGINT       NOT NULL,                    -- customer chat
  lang                VARCHAR(2)   NOT NULL,                    -- hy | ru | en
  status              VARCHAR(16)  NOT NULL,                    -- qty | contact | address | confirm | sent | accepted | rejected | cancelled | expired
  offer_id            INT UNSIGNED NOT NULL,
  dealer_id           INT UNSIGNED NOT NULL,
  product_id          INT UNSIGNED NOT NULL,
  brand               VARCHAR(64)  NOT NULL,                    -- snapshot at order time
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
  CONSTRAINT fk_orders_offer  FOREIGN KEY (offer_id)  REFERENCES offers (id),
  CONSTRAINT fk_orders_dealer FOREIGN KEY (dealer_id) REFERENCES dealers (id),
  CONSTRAINT fk_orders_product FOREIGN KEY (product_id) REFERENCES products (id)
);
```

All times are set by the app from an injected `now()` (UTC), like the AI
tables, so tests control time. Totals are computed (`qty × unit price`), not
stored.

### Code layout

- `src/orders/order-store.ts` — DB access: create draft, active draft of a
  chat (with expiry), update fields/status, send (transaction), answer (first
  wins), due reminders, customers, admins, dealer linking.
- `src/orders/flow.ts` — the step logic: given the draft and an input
  (button, text, contact), returns what to save and what to reply. No grammY
  types, so it is tested without Telegram.
- `src/orders/messages.ts` — customer texts (hy/ru/en) and the Russian dealer
  and admin messages, keyboards.
- `src/bot/bot.ts` — routing: `/start` payloads, order callbacks, dealer
  callbacks, and "active draft → order flow" before the code search / AI.
  New functions come in through `BotDeps`, like today.
- `src/bot/main.ts` — wiring and the reminder timer.
- `scripts/link.ts` + `npm run link`.

### Customer texts

All customer texts exist in hy, ru and en in the same style as
`src/bot/texts.ts`. The Russian ones are in this document; Jora reviews the
Armenian ones in the code review. `TEXTS.orderSoon` is removed.

### Config (`.env.example`)

```
# Secret part of Jora's admin link: https://t.me/<bot>?start=admin_<secret>
# 16-58 chars of A-Z a-z 0-9 _ -. Empty = admin linking off.
ADMIN_LINK_SECRET=
```

Constants in code (not env): draft idle 30 min, reminder after 30 min,
quantity 1–99, max 10 sent orders per customer chat per day (more → "На
сегодня лимит заказов исчерпан, свяжитесь с нами позже" — protects dealers
from spam).

### `CLAUDE.md` changes

- Core flow step 6: the dealer gets part, quantity and his price — no address,
  no phone; Jora gets everything.
- Architecture: drop `create_order` from the AI tools; orders are a bot flow.
- Payment and delivery: "not done yet".
- Open question "Customer phone visibility for dealer's courier": decided —
  the dealer does not see it (for now).

### Errors

- Any DB error in the order flow → log, reply the generic "something went
  wrong, try again" text, the draft stays as it was.
- All Telegram send errors after the order is saved are logged and never undo
  the order.

### Testing

No paid Claude calls are needed for this step.

- `flow.ts` unit tests: every step, next-missing-field, prefilled repeat
  order, edit menu, quantity bounds and stock limit, phone validation,
  address length, cancel from every step, wrong input repeats the question.
- `order-store` DB tests (rolled-back transactions, test chat ids, ZZTEST
  fixtures): draft create/replace, expiry, send transaction, first answer
  wins, accept reduces stock (and not below 0), reject sets stock to 0, a
  second answer changes no stock, reminders due, dealer link token one-time,
  admin save.
- Bot routing tests with the API transformer (like `bot-routing.test.ts`):
  order button → quantity question; active draft takes text before the AI;
  old button → "неактуален"; dealer accept/reject from the dealer chat, from
  an admin chat, from a stranger; customer and admin messages contain / do
  not contain the right fields (dealer message has no phone, address,
  customer price, customer name).
- Manual test in Telegram with Jora: connect admin link, connect AUTOGO with
  Jora's second account as the dealer, full order, accept, reject, reminder.

## Calls made by Claude (not discussed with Jora; review these)

- Draft expires after 30 minutes without customer action; `/start` cancels it.
- Price changed between the summary and "Confirm" → show the summary again
  with "Цена изменилась" and wait for a new confirm.
- Any shared contact is accepted as the phone (ordering for a relative);
  typed phone must match `^\+?\d{8,15}$` after removing spaces, `-`, `(`, `)`.
- Address: 5–300 characters.
- Limit: 10 sent orders per customer chat in the last 24 hours.
- Jora's copy of the order has the same buttons, so he can answer for a
  dealer who is not connected or does not answer.
- Only the message where a button was pressed is edited; no message ids
  stored.
- Dealer link token is one-time; admin link uses the `.env` secret and allows
  several admin chats.
- Wrong secret/token → normal greeting, no hint.

## Left to the builder

- Exact callback data names for the edit menu and quantity buttons (≤ 64
  bytes, carry the order id).
- How `flow.ts` describes replies (a small result type is fine).
- Exact wording of the English texts.
- Whether the reminder timer query and the send transaction live in one
  store file or two.
- How the reply keyboard is removed after the contact step.
- How DB tests handle the send/answer transactions inside the rolled-back test
  transaction.
