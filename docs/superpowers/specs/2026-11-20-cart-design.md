# Cart and order history — design

Date: 2026-11-20. Status: approved by Jora.
Builds on: `2026-11-18-orders-design.md` (order flow, dealer and admin chats),
`2026-11-18-enrichment-search-design.md` (leak rules), `2026-11-19-vin-decoding-design.md`
(VIN car per chat, "✅ Машина верная"), `2026-11-19-shop-look-design.md` (cards, colored buttons).

## Intent

Today one order is one part: the "Order" button under a card starts a draft
(quantity → phone → address → confirm) and the order goes straight to the
dealer. A customer who needs brake pads, a hose and a ball joint — maybe for
two different cars — has to go through the flow three times, gets three order
numbers and would pay three times.

Jora wants a shopping cart in the chat (option A; a Telegram Mini App is
maybe later): the customer collects many parts, from any dealers and for any
cars, places **one** order, pays **once**, and can see what they bought.

Jora also changed the order of events. Today the dealer gets the order before
any payment. From now on:

1. The customer puts parts in the cart.
2. The customer places the order (one order for everything).
3. The customer pays.
4. Only then the bot sends each dealer the lines it must deliver.
5. The dealer presses accept or reject for each line.
6. Accept: done. Reject: Jora talks to the dealer himself; if the part really
   cannot be delivered he contacts the customer and refunds if needed.

Payment is still not built into the bot. Until it is, Jora takes the money by
hand and presses **"💰 Оплачено"** in his admin chat; that press is step 3.
When online payment comes, it replaces the button and the rest stays.

Success: a customer adds several parts, sees one cart with a total, places one
order, Jora presses "Оплачено", each dealer gets one message with only their
lines, and the customer can open `/orders` and see the order and its status.

## Goals

1. "🛒 В корзину" under every card adds the offer to the chat's cart.
2. `/cart` (and the bot menu) shows the cart: one line per part with the car it
   was picked for, quantity, line total, order total, and buttons to change
   quantity, remove a line and check out.
3. Checkout asks only what is missing (phone, address — already remembered
   per customer), shows a summary, and on confirm creates one order with all
   lines, at the prices of that moment.
4. The order waits for payment. Jora gets the whole order with
   [💰 Оплачено] [❌ Отменить]. Dealers get nothing yet.
5. After "Оплачено", each dealer gets **one message** with only their lines
   and their own price, with [✅ Всё есть] and a ✅/❌ pair per line.
6. A rejected line is Jora's job: the bot tells only Jora, never the customer.
7. When every line is accepted, the customer is told the order is confirmed.
8. `/orders` (and the bot menu) shows the customer's last 10 orders; each opens
   to its lines and statuses, with "🔁 Повторить" (and "❌ Отменить" while
   unpaid).

## Non-goals

- **Online payment.** Not done yet; the "💰 Оплачено" button stands in for it.
- **Delivery.** Not done yet; Jora contacts the customer by hand.
- **Refunds in the bot.** Jora refunds by hand; the bot only records that a
  line was cancelled.
- **Automatic alternatives on reject.** Today a reject sends the customer
  other offers. That stops: Jora handles every reject himself.
- **Replacement lines inside a paid order.** Jora handles replacements by hand.
- **Cancelling after payment.** A paid order cannot be cancelled by the
  customer. Jora can cancel only a line the dealer rejected (6). Other cases
  after payment (the customer changes their mind, a dealer accepts and later
  cannot deliver) are settled by Jora outside the bot.
- **Stock reservation** between checkout and payment. The dealer confirms stock
  only after payment; a sold-out part means a refund, Jora's accepted risk.
- **AI in the cart.** The cart works only with buttons and commands; Claude
  never adds, removes or orders anything, and no cart action costs an API call.
- **Telegram Mini App.** Maybe later.

## Anti-goals

- A dealer sees the customer's phone, address, name, our customer price, or
  another dealer's lines.
- A customer sees a dealer name, a dealer price, a dealer article for an analog
  part, a dealer description that may hold that article, a cross-ref list, a
  fitment list, or the exact stock quantity.
- A dealer gets an order before Jora pressed "Оплачено".
- A cart or an order is lost because the bot restarted.
- An old button in an old message changes something the customer did not see
  (a confirm on an old summary, a "+" on an old cart that over-orders, a
  "Оплачено" pressed twice sending the order to dealers twice).
- Anyone but the dealer of a line, or an admin, answers that line; anyone but
  an admin presses "Оплачено".

## Constraints

- Node 22, TypeScript, grammY, MySQL; same structure as `src/orders/`
  (store functions never open transactions; callers use `withTransaction`).
- Telegram limits: inline keyboard of at most 100 buttons; message text at most
  4096 characters; `callback_data` at most 64 bytes.
- Customer texts in hy / ru / en; dealer and admin texts in Russian.
- Old messages in chats keep working: "Заказать" under old cards (`order:…`),
  old dealer/admin buttons `da:<id>` / `dr:<id>` / `vc:<id>`.
- Leak rules from `CLAUDE.md` ("Protect our data") apply to the cart, the
  summary, the history and every customer message.
- TDD, as in earlier steps. No paid Claude API call without Jora's approval.

## Approaches

**A. New tables — chosen by Jora.** `cart_items` for the cart; `orders`
becomes the order header (one per checkout); new `order_lines` (one per part,
with the price snapshot and the dealer answer); `order_messages` (the dealer
and admin messages of an order, so they can be redrawn). Old orders migrate
into header + one line. Clean model, one order number, a status per line,
history and the per-dealer split are plain queries. Cost: `order-store.ts` and
much of `service.ts` are rewritten, plus a data migration.

**B. Keep `orders` as the line table and add `order_groups` on top.** Cart =
`orders` rows in status `cart`. Less migration and the per-row dealer answer
already exists, but there are two numbers (group and row), and one status
column mixes cart, draft and line states. Rejected: it gets worse once payment
and history are added.

**C. Cart only in bot memory.** Rejected: lost on restart.

## Design

### 1. Data (migration `012_cart.sql`)

**`cart_items`** — the chat's cart.

| column | meaning |
|---|---|
| `id` | line id (carried by cart buttons) |
| `telegram_chat_id` | customer chat |
| `offer_id` | the offer added |
| `qty` | 1–99 |
| `search_log_id`, `searched_code`, `match_kind`, `customer_title` | what the customer searched, computed when the item is added, exactly as `draftSearch()` does for a draft today |
| `chat_vehicle_id` | the car, by today's rule in `createDraft()`: a vehicle search → the search's VIN car; otherwise the chat's confirmed VIN car |
| `car_text` | for a vehicle search without a VIN car: the customer's own words (`search_log.query`), shown as the car |
| `added_at`, `updated_at` | |

One line per (chat, offer, car): adding the same offer for the same car again
adds 1 to `qty`; the same offer for another car is a separate line, so each
line keeps its car. Lines not touched for **30 days** are dropped when the
cart is read. At most **20 lines** per cart (see 3).

**`orders`** — becomes the order header. Kept: `id` (the order number),
`telegram_chat_id`, `lang`, `phone`, `address`, `customer_name`,
`customer_username`, `last_activity_at`, `created_at`. New: `placed_at`,
`paid_at`, `paid_by_chat_id`, `cancelled_at`, `cancelled_by_chat_id`. Moved
to `order_lines`: everything about the part, prices, quantity, search, car,
answer, reminder.

Order status:

| status | meaning |
|---|---|
| `contact`, `address`, `confirm` | checkout draft (the step the customer is on; expires after 30 idle minutes, as today) |
| `awaiting_payment` | placed; Jora takes the money |
| `paid` | Jora pressed "Оплачено"; lines are with the dealers |
| `confirmed` | every line is accepted or cancelled, at least one accepted |
| `cancelled` | cancelled before payment (customer or Jora), or every line cancelled |
| `expired` | a checkout draft left idle |

**`order_lines`** — one per part. Columns from today's `orders`: `offer_id`,
`dealer_id`, `product_id`, `brand`, `code_raw`, `code_norm`, `title`, `qty`,
`dealer_price_amd`, `markup_percent`, `customer_price_amd`, `search_log_id`,
`searched_code`, `match_kind`, `customer_title`, `chat_vehicle_id`; new
`car_text`, `position` (1, 2, 3… within the order, as shown), `status`
(`pending` before payment, then `sent`, `accepted`, `rejected`, `cancelled`),
`answered_at`, `answered_by_chat_id`, `cancelled_at`.

**`order_messages`** — every message the bot sent about an order to a dealer
or an admin: `order_id`, `chat_id`, `message_id`, `role` (`dealer` / `admin`),
`dealer_id` (for a dealer message). Used to redraw those messages when any
line or the order changes (see 6).

**Migration of old orders.** Every existing `orders` row becomes a header with
the same `id` plus one line with `position = 1`:

| old status | header | line |
|---|---|---|
| `qty`, `contact`, `address`, `confirm` | `cancelled` | `cancelled` |
| `cancelled` / `expired` | same | `cancelled` |
| `sent` | `cancelled` | `sent` |
| `accepted` | `confirmed` | `accepted` |
| `rejected` | `cancelled` | `rejected` |

Old `sent` and `rejected` orders become `cancelled`: no money was taken for
them, and nothing could close them later (no `order_messages`, no new buttons
on their old messages). On 2026-11-20 the database holds 5 orders, all test
orders from one chat (2 cancelled, 1 expired, 2 rejected), so this costs
nothing; the mapping above is still complete in case more appear before the
migration runs.

Old messages of these orders are not in `order_messages`; an answer to an old
message edits only the pressed message (as today).

### 2. Card button

- `cardMarkup` shows "🛒 В корзину" (hy / ru / en) with
  `ca:<offerId>:<lang>[:<searchLogId>]` (replaces `order:`; the old
  `order:` pattern is routed to the same handler).
- On press: the offer must still be orderable (`getOfferForOrder`); if not,
  the customer gets "sold out" and, as today, other offers of the code (this is
  before ordering, so alternatives stay here).
- Added: a callback toast "Добавлено в корзину" and the card's button turns into
  "✅ В корзине · Открыть" (`co:<lang>`, opens the cart). No extra message.
- Adding never exceeds the offer's stock: at the limit the toast says "Больше
  нет в наличии" (no number).
- Cart full (20 lines): toast "Корзина полна".

### 3. Cart message (`/cart`, menu, "Открыть")

```
🛒 Корзина
1. MEYLE 3003435120 — колодки задние
   🚗 BMW X5 2004
   2 × 12 000 = 24 000 ֏
2. 4881821050 · TOYOTA — втулка стабилизатора
   🚗 «2006 тив опель астра»
   1 × 15 000 = 15 000 ֏
Итого: 39 000 ֏
[1 −] [1 +] [1 ✖]
[2 −] [2 +] [2 ✖]
[✅ Оформить]
```

- Part lines follow today's `customerPartLines()` rules (exact → dealer
  article and our name; analog → the customer's code and our brand; vehicle →
  brand and name).
- 🚗 line: the VIN car (`carLabel`) or the customer's words in quotes; no line
  when neither is known.
- Prices are **current** prices (offer + markup), read when the cart is drawn.
  A line whose offer is gone or out of stock is shown as "нет в наличии", not
  counted in the total, and has only ✖.
- Buttons: `c:<itemId>:+|-|x`, `c:go` (checkout). "−" on qty 1 removes the line.
  "+" above stock: toast "Больше нет в наличии".
- Every button press redraws **the pressed message** from the current cart, so
  an old cart message becomes correct on its first press. Buttons with an item
  id that is no longer in the cart only redraw.
- 20 lines × 3 buttons + checkout stays under Telegram's 100-button limit and
  keeps Jora's order message under 4096 characters.
- Empty cart: "Корзина пуста. Напишите код детали или что нужно."

### 4. Checkout

Same step logic as today's `flow.ts`, without the quantity step:
"Оформить" → phone (only if unknown) → address (only if unknown) → summary.

- "Оформить" creates the checkout draft (an `orders` row in status
  `contact` / `address` / `confirm`, phone and address pre-filled from
  `customers`). Any older draft of the chat is cancelled. `/start` still
  cancels the draft; it does **not** clear the cart.
- The summary lists the cart lines (as in 3), the total, phone, address and
  "Оплата и доставка: с вами свяжутся". Buttons: [✅ Подтвердить]
  [✏️ Изменить] [❌ Отмена]; "Изменить" offers phone / address (quantities
  are changed in the cart).
- The Confirm button carries `summaryKey` over everything the summary shows:
  every line (offer, qty, unit price), phone, address. A cart change after the
  summary makes it old: "Это старая сводка".
- On Confirm, in one transaction: re-read every line's offer. If an offer is
  gone, has less stock than the qty, or its price changed, the cart is fixed
  (line marked unavailable / qty lowered) and a new summary is shown with
  "Цены или наличие изменились"; nothing is placed. Otherwise: copy the cart
  into `order_lines` with the price snapshot, set the order to
  `awaiting_payment` with `placed_at`, save phone and address in `customers`,
  empty the cart.
- Daily limit: at most 10 placed orders per chat per 24 h (today's
  `MAX_SENT_ORDERS_PER_DAY`, now counted by `placed_at`).
- Customer gets: "Заказ №45 оформлен. Итого 39 000 ֏. Мы свяжемся с вами для
  оплаты."
- The checkout draft keeps a copy of what its summary showed (lines, qty, unit
  prices), so Confirm can tell "old summary" (the key does not match) from
  "price or stock changed since the summary" (the key matches, the offers do
  not).
- Stock checks (adding, "+", Confirm) count every cart line of the same offer
  together (one offer can sit in two lines for two cars).
- Rule C car learning (`learnFromCustomers`) runs at **"Оплачено"** (5), not at
  placing: a placed order is free to create and may be cancelled, and Rule C
  writes into the shared `vin_patterns` cache. It runs per line with a VIN car.
  `getPatternOrders` counts only lines of orders in `paid` or `confirmed`
  whose line is not `cancelled` (today: orders in `sent` / `accepted` /
  `rejected`, i.e. sent to a dealer — the same idea, "a real order").

### 5. Payment (Jora)

- On placing, each admin chat gets the whole order (stored in
  `order_messages`): lines grouped by dealer with the real dealer article, the
  "Клиент искал" / car lines of today's `adminOrderText`, dealer and customer
  price per line, totals (dealer total, customer total), client name,
  @username, phone, address, VIN. Buttons: [💰 Оплачено] [❌ Отменить], plus
  "✅ Машина верная" for each car that needs it (`vc:<orderId>:<chatVehicleId>`;
  old `vc:<orderId>` still works for one-line orders).
- "💰 Оплачено" (`op:<id>`) asks once: "Отправить заказ продавцам?"
  [Да] [Назад]. "Да" (`opy:<id>`) is the real action: only an admin, only an
  order in `awaiting_payment`; status → `paid`, lines → `sent`; first press
  wins (conditional UPDATE in a transaction). Then each dealer gets its message
  (6), the customer gets "Оплата по заказу №45 получена, передаём продавцам",
  and every admin message of the order is redrawn.
- "❌ Отменить" (admin, `ox:<id>`) works only before payment: status →
  `cancelled`; the customer gets "Заказ №45 отменён".
- No automatic expiry of unpaid orders: Jora cancels by hand.

### 6. Dealer message and answers

```
🆕 Заказ №45 (оплачен)
1. MEYLE 3003435120 — колодки задние
   Количество: 2 · Ваша цена: 12 000 × 2 = 24 000 ֏
2. GMB 01010675 — шаровая
   Количество: 1 · Ваша цена: 15 000 ֏
Есть в наличии?
[✅ Всё есть]
[1 ✅] [1 ❌]
[2 ✅] [2 ❌]
```

- One message per dealer per order, only that dealer's lines, its own price.
  No phone, address, customer name, customer price, other dealers' lines.
  Positions are the order's positions (a dealer may see 1 and 3).
- `la:<lineId>` / `lr:<lineId>` answer one line; `da:<orderId>:<dealerId>`
  ("Всё есть") accepts every still-`sent` line of that dealer. Old
  `da:<orderId>` / `dr:<orderId>` (messages sent before this change) answer
  all `sent` lines of that order.
- Allowed: the line's dealer chat, or an admin. First answer wins per line
  (conditional UPDATE). Stock follows the answer as today: accept lowers
  `offers.qty` by the line qty (never below 0 — after a reject it is already
  0), reject sets it to 0.
- Order status changes run in the same transaction as the line answer, with a
  conditional UPDATE, so two dealers answering at the same moment change the
  order (and message the customer) once.
- A dealer with no connected chat at payment time: Jora's message says so, as
  today ("⚠️ не подключён к боту"), and Jora answers for that dealer.
- After every answer, all messages of the order in `order_messages` are
  redrawn: answered lines show ✅ / ❌ instead of buttons; when the dealer has
  answered all its lines its message has no buttons.
- Admin side after payment: the admin message shows each line's state and,
  for `sent` lines, the same ✅/❌ buttons (Jora can answer for the dealer). A
  dealer answer also sends Jora a short note, as today ("Заказ №45, позиция 2:
  дилер ответил «нет в наличии»").
- **Reject:** the bot tells only Jora; the customer gets nothing automatic.
  Jora's message shows that line with [✅ Всё-таки есть] (`la:`) and
  [🚫 Отменить позицию] (`lx:<lineId>`, admin only, line → `cancelled`; Jora
  refunds by hand). A rejected line may still be accepted by Jora after he
  talks to the dealer.
- **Order done:** when no line is `sent` or `rejected` and at least one is
  `accepted`, the order → `confirmed` and the customer gets "Заказ №45
  подтверждён: N деталей. Мы свяжемся с вами по доставке." When every line is
  `cancelled`, the order → `cancelled` and the customer gets "Заказ №45
  отменён" (Jora has already talked to them).
- Reminder: a dealer with a `sent` line 30 minutes after `paid_at` → one
  reminder to Jora per dealer per order (today's `sendReminders`, per dealer).

### 7. History (`/orders`, menu)

```
📦 Мои заказы
№45 · 20.11 · 3 детали · 39 000 ֏ · у продавцов
№41 · 18.11 · 1 деталь · 8 500 ֏ · подтверждён
[№45] [№41]
```

- Last 10 placed orders of the chat (drafts are not shown). Status words for
  the customer: ждёт оплаты / у продавцов / подтверждён / отменён. A rejected
  line is shown as "уточняем" to the customer, never "нет в наличии" (Jora
  talks to them first).
- `oh:<orderId>` opens one order: its lines (same leak rules, with car),
  per-line state (ждёт / у продавца / подтверждено / уточняем / отменено),
  totals at the order's prices, and [🔁 Повторить]; [❌ Отменить] while
  `awaiting_payment` (customer cancel, `oc:<id>`; Jora's admin message is
  redrawn and he gets a note).
- "🔁 Повторить" (`or:<id>`) adds every line back to the cart with its search
  data and car, at today's price; lines no longer orderable are skipped and
  the reply says how many ("2 детали добавлены, 1 уже нет в наличии").
- Only the chat that owns the order can open, cancel or repeat it.
- A paid order has no cancel button; its detail shows the support line (7a).

### 7a. Support phone

A paid order cannot be changed or cancelled in the bot; for such cases the
customer calls the office. Jora asked that the office number be shown, and
that the bot give it whenever a customer asks for it.

- Setting: `SUPPORT_PHONE` in `.env` (as Jora writes it, e.g.
  `+374 XX XXXXXX`). Empty: no support line anywhere, and the bot logs a
  warning at start (as for `ADMIN_LINK_SECRET`).
- Support line (hy / ru / en): "Вопросы, изменения или отмена оплаченного
  заказа — звоните: {phone}". Shown:
  - in "Заказ №45 оформлен…" and "Оплата по заказу №45 получена…";
  - in the `/orders` detail of a paid order (instead of "❌ Отменить");
  - in the reply to `/support` (see 8).
- **The AI gives the number.** The system prompt gets the number (from the
  setting) and one rule: when the customer asks for a phone number, the
  office, support, an operator or a human, reply with the number in the
  customer's language. No new tool. Without the setting the rule is left out.
  The number is ours to share; it is not protected data.
- Dealers never get this number in their messages (they talk to Jora, not to
  the customer — no change).

### 8. Bot menu and texts

- `setMyCommands` at start, per language (`hy`, `ru`, `en` and a default):
  `/cart` — Корзина, `/orders` — Мои заказы, `/support` — Связаться с нами
  (only when `SUPPORT_PHONE` is set). `/start` stays as is.
- The AI system prompt says the card button is "Order"; it changes to the
  cart button, and gets the support rule (7a). This changes `prompt_version`, so open AI conversations are
  closed once (accepted, as with every prompt change). Any AI eval run after
  this costs money: ask Jora first.
- New texts go into `ORDER_TEXTS` / `TEXTS` (hy / ru / en) and `STAFF_TEXTS`
  (ru), covered by the existing texts test.

### 9. Code layout (proposal)

- `src/cart/cart-store.ts`, `src/cart/service.ts`, `src/cart/messages.ts` —
  cart lines, cart message, add / change / remove, repeat.
- `src/orders/` — checkout draft, placing, payment, dealer answers, history,
  reminders; `order-store.ts` split by table as the builder sees fit.
- `src/orders/flow.ts` loses the quantity step (quantity lives in the cart).
- `src/bot/bot.ts` — new routes and commands; old patterns kept and routed.
- Message rendering stays pure (state in → text and keyboard out), so each
  message is tested without Telegram and redraws are simple.

## Decided by Jora

- Option A (in-chat cart), not a Mini App.
- Order of events: cart → place order → pay → dealers → accept / reject; on
  reject Jora handles the dealer, the customer and any refund himself.
- Until online payment exists, Jora's "💰 Оплачено" button is the payment step.
- Dealer gets one message per order with "Всё есть" and per-line buttons (A).
- Cart, checkout, history and "Повторить" as shown in sections 2, 3, 4, 7.
- Data approach A (new tables).
- The office phone is shown to customers; for a paid order they call it. The
  bot gives the number whenever a customer asks for it (7a).
- A customer cannot cancel a paid order. (My reading of his answer for Jora's
  side: after payment the bot cancels only a rejected line; everything else
  is settled outside the bot.)

## My calls (Jora can override)

- Cart button toast + button change instead of an extra message.
- Same offer for the same car merges into one line; another car → another line.
- 30-day cart lifetime; prices in the cart are current, fixed at placing.
- **20 lines max** (earlier I said 30): keeps Jora's order message under
  Telegram's 4096 characters.
- 10 placed orders per chat per day, as today.
- "Оплачено" asks "Отправить заказ продавцам?" once, so a wrong tap does not
  reach dealers.
- No automatic expiry of unpaid orders.
- Customer can cancel an unpaid order from `/orders`.
- Support phone: where it is shown, the `/support` command, `SUPPORT_PHONE`
  in `.env`, the AI rule in the system prompt (7a).
- Rule C car learning runs at "Оплачено" and counts only paid orders.
- Old test orders in `sent` / `rejected` migrate as `cancelled`.
- Customer sees "уточняем" for a rejected line, never "нет в наличии".
- Jora can still accept a rejected line, or cancel it ("🚫 Отменить позицию").
- Alternatives for a sold-out card stay at "В корзину" time (before ordering);
  none after a dealer reject.

## Left to the builder

- Exact SQL of the migration and indexes; whether `order-store.ts` splits.
- Exact `callback_data` strings (within 64 bytes; the prefixes above are a
  proposal) and how old patterns map.
- Where the per-dealer reminder flag lives (`order_messages` or a column).
- Exact wording of new texts in hy / ru / en.
- Splitting an admin message if it still exceeds 4096 characters.
