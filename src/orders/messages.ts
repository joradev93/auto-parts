// Texts and keyboards of the cart checkout and orders. Customer texts exist in
// hy / ru / en; dealer and admin (Jora) texts are Armenian only.
//
// Customer-facing part lines always come from customerPartLines() /
// customerPartLine(): an analog shows the code the customer searched and our
// brand, never the dealer's article or description. The customer never sees
// the dealer, the dealer price or the exact stock.
import { createHash } from 'node:crypto';
import { InlineKeyboard, Keyboard } from 'grammy';
import { TEXTS, type Lang } from '../bot/texts.ts';
import { cartBody, type CartLineView } from '../cart/messages.ts';
import type { CarSource } from '../vin/vin-store.ts';
import type { Prompt } from './flow.ts';
import type { OrderHeader, OrderLine, ShownLine } from './order-store.ts';

export type Markup = InlineKeyboard | Keyboard | undefined;

/** Telegram's limit for one message text. */
export const MAX_MESSAGE_LENGTH = 4096;

export const ORDER_TEXTS = {
  askContact: {
    hy: 'Ուղարկեք ձեր հեռախոսահամարը ներքևի կոճակով կամ գրեք այն։',
    ru: 'Отправьте номер телефона кнопкой ниже или напишите его.',
    en: 'Send your phone number with the button below or type it.',
  },
  sendPhoneButton: {
    hy: '📱 Ուղարկել հեռախոսահամարը',
    ru: '📱 Отправить номер',
    en: '📱 Send my number',
  },
  badPhone: {
    hy: 'Սա հեռախոսահամարի նման չէ։ Ուղարկեք համարը կոճակով կամ գրեք, օրինակ՝ 091 123456։',
    ru: 'Это не похоже на номер телефона. Отправьте номер кнопкой или напишите, например: 091 123456.',
    en: "That doesn't look like a phone number. Send it with the button or type it, e.g. 091 123456.",
  },
  phoneSaved: {
    hy: 'Հեռախոս՝ {phone}',
    ru: 'Телефон: {phone}',
    en: 'Phone: {phone}',
  },
  askAddress: {
    hy: 'Գրեք առաքման հասցեն։',
    ru: 'Напишите адрес доставки.',
    en: 'Type the delivery address.',
  },
  badAddress: {
    hy: 'Գրեք հասցեն ավելի մանրամասն՝ քաղաք, փողոց, տուն։',
    ru: 'Напишите адрес подробнее: город, улица, дом.',
    en: 'Please write the address in more detail: city, street, building.',
  },
  summaryTitle: {
    hy: 'Պատվեր՝',
    ru: 'Заказ:',
    en: 'Order:',
  },
  phoneLabel: {
    hy: 'Հեռախոս',
    ru: 'Телефон',
    en: 'Phone',
  },
  addressLabel: {
    hy: 'Հասցե',
    ru: 'Адрес',
    en: 'Address',
  },
  paymentNote: {
    hy: 'Վճարում և առաքում՝ ձեզ հետ կկապվեն։',
    ru: 'Оплата и доставка: с вами свяжутся.',
    en: 'Payment and delivery: we will contact you.',
  },
  confirmButton: {
    hy: '✅ Հաստատել',
    ru: '✅ Подтвердить',
    en: '✅ Confirm',
  },
  editButton: {
    hy: '✏️ Փոխել',
    ru: '✏️ Изменить',
    en: '✏️ Edit',
  },
  cancelButton: {
    hy: '❌ Չեղարկել',
    ru: '❌ Отмена',
    en: '❌ Cancel',
  },
  editMenu: {
    hy: 'Ի՞նչ փոխել։',
    ru: 'Что изменить?',
    en: 'What do you want to change?',
  },
  editPhoneButton: {
    hy: 'Հեռախոս',
    ru: 'Телефон',
    en: 'Phone',
  },
  editAddressButton: {
    hy: 'Հասցե',
    ru: 'Адрес',
    en: 'Address',
  },
  backButton: {
    hy: 'Հետ',
    ru: 'Назад',
    en: 'Back',
  },
  cancelled: {
    hy: 'Պատվերը չեղարկվեց։',
    ru: 'Заказ отменён.',
    en: 'Order cancelled.',
  },
  oldSummary: {
    hy: 'Սա հին ամփոփումն է։ Հաստատեք վերջինը։',
    ru: 'Это старая сводка. Подтвердите последнюю.',
    en: 'This is an old summary. Please confirm the latest one.',
  },
  stale: {
    hy: 'Այս պատվերն այլևս ակտուալ չէ։',
    ru: 'Этот заказ уже неактуален.',
    en: 'This order is no longer active.',
  },
  soldOut: {
    hy: 'Այս պահեստամասն արդեն վերջացել է։',
    ru: 'Эта деталь уже закончилась.',
    en: 'This part is already sold out.',
  },
  vehicleNoAlternatives: {
    hy: 'Այլ տարբերակներ հիմա չկան։ Ուղարկեք մեքենայի VIN կոդը կամ պահեստամասի կոդը, և մենք կփնտրենք։',
    ru: 'Других вариантов сейчас нет. Пришлите VIN машины или код детали — мы поищем.',
    en: 'There are no other options right now. Send the car VIN or the part code and we will look.',
  },
  noAlternatives: {
    hy: 'Այլ տարբերակներ հիմա չկան։',
    ru: 'Других вариантов сейчас нет.',
    en: 'There are no other options right now.',
  },
  dailyLimit: {
    hy: 'Այսօրվա պատվերների սահմանաչափը սպառված է, կապվեք մեզ հետ ավելի ուշ։',
    ru: 'На сегодня лимит заказов исчерпан, свяжитесь с нами позже.',
    en: "Today's order limit is reached, please contact us later.",
  },
  error: {
    hy: 'Ինչ-որ բան սխալ գնաց, փորձեք նորից։',
    ru: 'Что-то пошло не так, попробуйте ещё раз.',
    en: 'Something went wrong, please try again.',
  },
  // Order life: placed -> paid -> confirmed / cancelled. {total} is formatAmd().
  orderPlaced: {
    hy: 'Պատվեր №{n}-ը ձևակերպված է։ Ընդամենը՝ {total}։ Մենք կկապվենք ձեզ հետ վճարման համար։',
    ru: 'Заказ №{n} оформлен. Итого {total}. Мы свяжемся с вами для оплаты.',
    en: 'Order №{n} is placed. Total {total}. We will contact you about payment.',
  },
  orderPaid: {
    hy: 'Պատվեր №{n}-ի վճարումը ստացված է։',
    ru: 'Оплата по заказу №{n} получена.',
    en: 'Payment for order №{n} received.',
  },
  orderConfirmed: {
    hy: 'Պատվեր №{n}-ը հաստատված է՝ {parts}։ Մենք կկապվենք ձեզ հետ առաքման համար։',
    ru: 'Заказ №{n} подтверждён: {parts}. Мы свяжемся с вами по доставке.',
    en: 'Order №{n} is confirmed: {parts}. We will contact you about delivery.',
  },
  orderCancelled: {
    hy: 'Պատվեր №{n}-ը չեղարկվեց։',
    ru: 'Заказ №{n} отменён.',
    en: 'Order №{n} is cancelled.',
  },
  priceOrStockChanged: {
    hy: 'Գները կամ առկայությունը փոխվել են։ Ստուգեք պատվերը նորից։',
    ru: 'Цены или наличие изменились. Проверьте заказ ещё раз.',
    en: 'Prices or stock have changed. Please check the order again.',
  },
  // Shown only when SUPPORT_PHONE is set (withSupport).
  supportLine: {
    hy: 'Հարցերի, վճարված պատվերը փոխելու կամ չեղարկելու համար զանգահարեք՝ {phone}',
    ru: 'Вопросы, изменения или отмена оплаченного заказа — звоните: {phone}',
    en: 'Questions, changes or cancelling a paid order: call {phone}',
  },
  // Order history (/orders).
  historyTitle: {
    hy: '📦 Իմ պատվերները',
    ru: '📦 Мои заказы',
    en: '📦 My orders',
  },
  historyEmpty: {
    hy: 'Դուք դեռ պատվերներ չունեք։',
    ru: 'У вас пока нет заказов.',
    en: 'You have no orders yet.',
  },
  orderTitle: {
    hy: '📦 Պատվեր №{n}',
    ru: '📦 Заказ №{n}',
    en: '📦 Order №{n}',
  },
  stateAwaitingPayment: {
    hy: 'սպասում է վճարման',
    ru: 'ждёт оплаты',
    en: 'awaiting payment',
  },
  stateAtDealers: {
    hy: 'վաճառողների մոտ',
    ru: 'у продавцов',
    en: 'with the sellers',
  },
  stateConfirmed: {
    hy: 'հաստատված է',
    ru: 'подтверждён',
    en: 'confirmed',
  },
  stateCancelled: {
    hy: 'չեղարկված է',
    ru: 'отменён',
    en: 'cancelled',
  },
  lineWaiting: {
    hy: 'սպասում է',
    ru: 'ждёт',
    en: 'waiting',
  },
  lineAtDealer: {
    hy: 'վաճառողի մոտ',
    ru: 'у продавца',
    en: 'with the seller',
  },
  lineAccepted: {
    hy: 'հաստատված է',
    ru: 'подтверждено',
    en: 'confirmed',
  },
  // A rejected line: Jora talks to the customer first, so never "out of stock".
  lineChecking: {
    hy: 'ճշտում ենք',
    ru: 'уточняем',
    en: 'checking',
  },
  lineCancelled: {
    hy: 'չեղարկված է',
    ru: 'отменено',
    en: 'cancelled',
  },
  // Part count by plural form (Intl.PluralRules): one / few / many-or-other.
  partsOne: {
    hy: '{n} պահեստամաս',
    ru: '{n} деталь',
    en: '{n} part',
  },
  partsFew: {
    hy: '{n} պահեստամաս',
    ru: '{n} детали',
    en: '{n} parts',
  },
  partsMany: {
    hy: '{n} պահեստամաս',
    ru: '{n} деталей',
    en: '{n} parts',
  },
  repeatButton: {
    hy: '🔁 Կրկնել',
    ru: '🔁 Повторить',
    en: '🔁 Repeat',
  },
  cancelOrderButton: {
    hy: '❌ Չեղարկել',
    ru: '❌ Отменить',
    en: '❌ Cancel',
  },
  repeatResult: {
    hy: 'Ավելացվեց՝ {added}, այլևս առկա չէ՝ {gone}։',
    ru: '{added} добавлено, {gone} уже нет в наличии.',
    en: '{added} added, {gone} no longer in stock.',
  },
  // repeatResult when every line of the order was still in stock.
  repeatAdded: {
    hy: 'Ավելացվեց՝ {added}։',
    ru: '{added} добавлено.',
    en: '{added} added.',
  },
} satisfies Record<string, Record<Lang, string>>;

/** Dealer and admin texts (Armenian only, the same for every staff chat). */
export const STAFF_TEXTS = {
  acceptButton: '✅ Ընդունել',
  rejectButton: '❌ Առկա չէ',
  acceptedSuffix: '✅ Ընդունված է',
  rejectedSuffix: '❌ Առկա չէ',
  carConfirmButton: '✅ Մեքենան ճիշտ է',
  carConfirmed: 'Մեքենան պահպանվեց այս VIN-ի համար։',
  noAccess: 'Թույլտվություն չկա',
  alreadyAccepted: 'Պատվերն արդեն ընդունված է',
  alreadyRejected: 'Պատվերն արդեն՝ առկա չէ',
  notActive: 'Պատվերն այլևս ակտիվ չէ',
  dealerAccepted: 'Պատվեր №{n}․ վաճառողն ընդունեց։',
  dealerRejected: 'Պատվեր №{n}․ վաճառողը պատասխանեց «առկա չէ»։',
  // One reminder per dealer of the order; {dealer} is the dealer code.
  reminder: '⏰ Պատվեր №{n}․ {dealer}-ը 30 րոպեում չի պատասխանել։',
  adminLinked: 'Այս չատը միացված է որպես ադմինիստրատոր։',
  dealerLinked: 'Այս չատը միացված է {name} վաճառողի պատվերներին։',
  // Cart orders: payment step (admin), answers per line (dealer and admin).
  paidButton: '💰 Վճարված է',
  cancelOrderButton: '❌ Չեղարկել',
  askPay: 'Ուղարկե՞լ պատվերը վաճառողներին։',
  askPayYes: 'Այո, ուղարկել',
  back: 'Հետ',
  allInStock: '✅ Ամբողջն առկա է',
  stillInStock: '✅ Այնուամենայնիվ առկա է',
  cancelLine: '🚫 Չեղարկել ապրանքը',
  // Order state in the admin message.
  awaitingPaymentMark: '⏳ Սպասում է վճարման',
  paidMark: '💰 Վճարված է',
  confirmedMark: '✅ Հաստատված է',
  cancelledMark: '❌ Չեղարկված է',
  // Line state in the staff messages.
  lineSentMark: '⏳ Սպասում է վաճառողի պատասխանին',
  lineAcceptedMark: '✅ Առկա է',
  lineRejectedMark: '❌ Առկա չէ',
  lineCancelledMark: '🚫 Չեղարկված է',
  // Notes to admins. {answer} is answerInStock / answerOutOfStock.
  lineAnswered: 'Պատվեր №{n}, ապրանք {p}․ վաճառողը պատասխանեց «{answer}»։',
  answerInStock: 'առկա է',
  answerOutOfStock: 'առկա չէ',
  lineCancelledNote: 'Պատվեր №{n}, ապրանք {p}՝ չեղարկված է։',
  customerCancelled: 'Պատվեր №{n}․ հաճախորդը չեղարկեց պատվերը։',
  // Callback answers when the button no longer fits the state.
  alreadyPaid: 'Պատվերն արդեն վճարված է',
  alreadyCancelled: 'Պատվերն արդեն չեղարկված է',
  lineAlreadyAccepted: 'Ապրանքն արդեն՝ առկա է',
  lineAlreadyRejected: 'Ապրանքն արդեն՝ առկա չէ',
  lineAlreadyCancelled: 'Ապրանքն արդեն չեղարկված է',
  cancelOnlyRejected: 'Չեղարկել կարելի է միայն այն ապրանքը, որն առկա չէ',
  allAnswered: 'Բոլոր ապրանքներին արդեն պատասխանել են',
  // An admin message part left over when a redrawn order needs fewer parts.
  continuedAbove: 'Պատվեր №{n}․ տե՛ս վերևի հաղորդագրությունը։',
} as const;

/** Buttons of a checkout draft: cancel, confirm, edit, edit phone / address, back. */
export type CheckoutAction = 'x' | 'ok' | 'ed' | 'ep' | 'ea' | 'bk';

export const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (m, key: string) => (key in values ? String(values[key]) : m));

/**
 * "Add to cart" button under a search card; carries the card language and the
 * search it came from (so the cart line knows the code the customer searched).
 */
export function cardMarkup(offerId: number, lang: Lang, searchLogId: number | null): InlineKeyboard {
  const search = searchLogId === null ? '' : `:${searchLogId}`;
  return new InlineKeyboard().text(TEXTS.cartButton[lang], `ca:${offerId}:${lang}${search}`).success();
}

/**
 * The card buttons after adding: "Add to cart" stays (it adds one more, and
 * adds the part again after it was removed or ordered), "In cart · Open" below.
 */
export function addedCardMarkup(offerId: number, lang: Lang, searchLogId: number | null): InlineKeyboard {
  return cardMarkup(offerId, lang, searchLogId).row().text(TEXTS.inCartButton[lang], `co:${lang}`);
}

export function customerData(orderId: number, a: CheckoutAction): string {
  return `o:${orderId}:${a}`;
}

/** True for the cancel label of any language, with or without the emoji. */
export function isCancelText(text: string): boolean {
  const norm = (s: string) => s.replace('❌', '').trim().toLowerCase();
  return Object.values(ORDER_TEXTS.cancelButton).some((label) => norm(label) === norm(text));
}

// --- customer part lines -------------------------------------------------------

/** What the customer-facing part lines are built from (a cart line or an order line). */
export type PartView = Pick<OrderLine, 'brand' | 'codeRaw' | 'title' | 'matchKind' | 'searchLogId' | 'searchedCode' | 'customerTitle'>;

/** Longest part name or car text shown to the customer. */
export const NAME_MAX = 100;

/** The first `max` UTF-16 units of `s`, without a lone high surrogate at the end (Telegram rejects it). */
export function safeSlice(s: string, max: number): string {
  const end = max > 0 && max < s.length && /[\uD800-\uDBFF]/.test(s[max - 1]!) ? max - 1 : max;
  return s.slice(0, end);
}

/** `s` cut to `max` units plus "…" when longer; never splits an emoji. */
export const cutText = (s: string, max: number): string => (s.length > max ? `${safeSlice(s, max)}…` : s);
const cut = cutText;

/**
 * The customer's view of a part: codes and name. The dealer article is shown
 * only for an exact match confirmed by the customer's own search, with our
 * name in the customer's language (the dealer description only when we have no
 * name). An analog shows the code the customer searched and our brand; an
 * unconfirmed line (old or stripped button) shows the brand and name only.
 * A name longer than `max` is cut; `max` 0 leaves the name out.
 */
function customerPart(p: PartView, max: number): { codes: string[]; name: string | null } {
  const named = (name: string | null) => (name && max > 0 ? cut(name, max) : null);
  if (p.matchKind === 'exact' && p.searchLogId !== null) {
    return { codes: [`${p.brand} ${p.codeRaw}`], name: named(p.customerTitle ?? p.title) };
  }
  const name = named(p.customerTitle);
  // Found by car: no code at all (the search text is for Jora, not a code).
  if (p.matchKind === 'vehicle') return { codes: [p.brand], name };
  if (p.matchKind !== 'exact' && p.searchedCode !== null) return { codes: [p.searchedCode, p.brand], name };
  return { codes: [p.brand], name };
}

/** Part lines for the customer, one item per line (name cut to NAME_MAX). */
export function customerPartLines(p: PartView): string[] {
  const { codes, name } = customerPart(p, NAME_MAX);
  return [...codes, ...(name ? [name] : [])];
}

/** The same part on one line: "4333009295 · GMB — Опора шаровая". */
export function customerPartLine(p: PartView, max = NAME_MAX): string {
  const { codes, name } = customerPart(p, max);
  return `${codes.join(' · ')}${name ? ` — ${name}` : ''}`;
}

/** The car a line is for: the VIN car, else the customer's own words in quotes. */
export function carLine(label: string | null, carText: string | null, max = NAME_MAX): string | null {
  if (label) return `🚗 ${cut(label, max)}`;
  if (carText) return `🚗 «${cut(carText, max)}»`;
  return null;
}

/**
 * One numbered line of a cart, summary or order:
 *   1. MEYLE 3003435120 — колодки задние
 *      🚗 BMW X5 2004
 *      2 × 12 000 ֏ = 24 000 ֏
 * `max` 0 leaves out the name and the car (see fitText).
 */
export function lineBlock(n: number, part: PartView, car: { label: string | null; text: string | null }, last: string, max: number): string {
  const carText = max > 0 ? carLine(car.label, car.text, max) : null;
  return [`${n}. ${customerPartLine(part, max)}`, ...(carText ? [`   ${carText}`] : []), `   ${last}`].join('\n');
}

/** Name lengths tried, longest first, until a message fits; 0 drops names and cars. */
const NAME_BUDGETS = [NAME_MAX, 50, 20, 0];

/**
 * Renders a message with shorter and shorter part names until it fits one
 * Telegram message. 20 lines with normal names fit at the first try.
 */
export function fitText(render: (max: number) => string): string {
  let text = '';
  for (const max of NAME_BUDGETS) {
    text = render(max);
    if (text.length <= MAX_MESSAGE_LENGTH) return text;
  }
  return text;
}

// --- checkout summary ----------------------------------------------------------

/** What a summary shows of the cart: the available lines with their current price. */
export function shownLines(lines: CartLineView[]): ShownLine[] {
  return lines.flatMap((l) =>
    l.unitPriceAmd === null ? [] : [{ cartItemId: l.item.id, offerId: l.item.offerId, qty: l.item.qty, customerPriceAmd: l.unitPriceAmd }],
  );
}

/**
 * Short fingerprint of what a summary shows (every line's offer, quantity and
 * unit price, phone, address). The Confirm button carries it, so Confirm on an
 * older summary does not place values the customer did not see.
 */
export function summaryKey(o: Pick<OrderHeader, 'phone' | 'address'>, shown: ShownLine[]): string {
  const data = JSON.stringify([o.phone, o.address, shown.map((l) => [l.cartItemId, l.offerId, l.qty, l.customerPriceAmd])]);
  return createHash('sha1').update(data).digest('hex').slice(0, 8);
}

function summaryText(o: OrderHeader, lines: CartLineView[], prefix: string | null): string {
  const t = ORDER_TEXTS;
  const lang = o.lang;
  const tail = [`${t.phoneLabel[lang]}: ${o.phone ?? ''}`, `${t.addressLabel[lang]}: ${o.address ?? ''}`, t.paymentNote[lang]];
  const above = prefix ? `${prefix}\n\n` : '';
  return fitText((max) => `${above}${[t.summaryTitle[lang], ...cartBody(lines, lang, max), ...tail].join('\n')}`);
}

/**
 * The message of a checkout step. `lines` (the current cart) and `prefix` (a
 * notice above the summary, inside its length budget) are used by the summary only.
 */
export function promptMessage(p: Prompt, o: OrderHeader, lines: CartLineView[], prefix: string | null = null): { text: string; markup: Markup } {
  const t = ORDER_TEXTS;
  const lang = o.lang;
  const data = (a: CheckoutAction) => customerData(o.id, a);
  const cancelOnly = () => new InlineKeyboard().text(t.cancelButton[lang], data('x')).danger();
  const contactKeyboard = () =>
    new Keyboard().requestContact(t.sendPhoneButton[lang]).row().text(t.cancelButton[lang]).resized().oneTime();

  switch (p) {
    case 'askAddress':
    case 'badAddress':
      return { text: t[p][lang], markup: cancelOnly() };
    case 'askContact':
    case 'badPhone':
      return { text: t[p][lang], markup: contactKeyboard() };
    case 'summary':
      return {
        text: summaryText(o, lines, prefix),
        markup: new InlineKeyboard()
          .text(t.confirmButton[lang], `${data('ok')}:${summaryKey(o, shownLines(lines))}`)
          .success()
          .text(t.editButton[lang], data('ed'))
          .primary()
          .text(t.cancelButton[lang], data('x'))
          .danger(),
      };
    case 'editMenu':
      return {
        text: t.editMenu[lang],
        markup: new InlineKeyboard()
          .text(t.editPhoneButton[lang], data('ep'))
          .text(t.editAddressButton[lang], data('ea'))
          .row()
          .text(t.backButton[lang], data('bk')),
      };
  }
}

/** Adds the support line ("call {phone}") when the support phone is set. */
export function withSupport(text: string, lang: Lang, phone: string | null): string {
  return phone ? `${text}\n\n${fill(ORDER_TEXTS.supportLine[lang], { phone })}` : text;
}

// --- helpers for the staff messages ---------------------------------------------

/** The chat's car from the VIN, for Jora's order message. */
export interface AdminCar {
  label: string;
  source: CarSource;
  /** The decoded car the customer said was wrong, e.g. "Toyota Camry 2012 (vpic)". */
  rejected: string | null;
}

export const CAR_SOURCE: Record<CarSource, string> = {
  vpic: 'NHTSA',
  admin: 'հաստատված',
  customers: '2 հաճախորդ',
  customer: 'հաճախորդի խոսքով',
  local: 'ստուգված չէ',
};

/** Admin line saying the customer searched another code, or which car a vehicle line was picked for. */
export function searchedLine(o: Pick<OrderLine, 'matchKind' | 'searchedCode'>, car: AdminCar | null): string[] {
  if (o.matchKind === 'analog') return [`Հաճախորդը փնտրել է՝ ${o.searchedCode} (անալոգ)`];
  if (o.matchKind === 'analog_unverified') return [`⚠️ Հաճախորդը փնտրել է՝ ${o.searchedCode} (չստուգված անալոգ — ստուգեք)`];
  if (o.matchKind === 'vehicle' && car) return [`🚗 Ընտրված է ըստ VIN-ի՝ ${car.label} (${CAR_SOURCE[car.source]})`, ...rejectedLine(car)];
  if (o.matchKind === 'vehicle') return [`⚠️ Ընտրված է ըստ մեքենայի՝ ${o.searchedCode} — ճշտեք VIN-ը`];
  return [];
}

export const rejectedLine = (car: AdminCar): string[] =>
  car.rejected ? [`⚠️ Հաճախորդն ասել է, որ վերծանումը սխալ է՝ ${car.rejected}`] : [];
