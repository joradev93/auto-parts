// Texts and keyboards of the order flow. Customer texts exist in hy / ru / en;
import type { CarSource } from '../vin/vin-store.ts';
// dealer and admin (Jora) texts are Russian only.
//
// The dealer message must never contain the customer's phone, address, name or
// our customer price; the customer never sees the dealer or the dealer price.
import { createHash } from 'node:crypto';
import { InlineKeyboard, Keyboard } from 'grammy';
import type { ReplyKeyboardRemove } from 'grammy/types';
import { formatAmd } from '../bot/format.ts';
import { TEXTS, type Lang } from '../bot/texts.ts';
import type { Prompt } from './flow.ts';
import type { Order } from './order-store.ts';

export type Markup = InlineKeyboard | Keyboard | ReplyKeyboardRemove | undefined;
export const REMOVE_KEYBOARD: ReplyKeyboardRemove = { remove_keyboard: true };

export const ORDER_TEXTS = {
  askQty: {
    hy: 'Քանի՞ հատ է պետք։',
    ru: 'Сколько штук нужно?',
    en: 'How many pieces do you need?',
  },
  qtyOtherButton: {
    hy: 'Այլ',
    ru: 'Другое',
    en: 'Other',
  },
  askQtyNumber: {
    hy: 'Գրեք քանակը թվով՝ 1-ից 99։',
    ru: 'Напишите количество числом, от 1 до 99.',
    en: 'Type the quantity as a number, 1 to 99.',
  },
  qtyTooMany: {
    hy: 'Այդքան հիմա առկա չէ, ընտրեք ավելի քիչ։',
    ru: 'Столько сейчас нет в наличии, выберите меньше.',
    en: "We don't have that many right now, please choose fewer.",
  },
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
  priceChanged: {
    hy: 'Գինը փոխվել է։',
    ru: 'Цена изменилась.',
    en: 'The price has changed.',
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
  editQtyButton: {
    hy: 'Քանակ',
    ru: 'Количество',
    en: 'Quantity',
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
  received: {
    hy: 'Պատվեր №{n}-ն ընդունված է։ Սպասում ենք վաճառողի հաստատմանը, որ պահեստամասը առկա է։',
    ru: 'Заказ №{n} принят. Ждём подтверждения наличия от продавца.',
    en: 'Order №{n} received. Waiting for the seller to confirm availability.',
  },
  accepted: {
    hy: 'Պատվեր №{n}՝ վաճառողը հաստատեց, որ պահեստամասը առկա է։ Ձեզ հետ կկապվեն վճարման և առաքման համար։',
    ru: 'Заказ №{n}: продавец подтвердил наличие. С вами свяжутся по оплате и доставке.',
    en: 'Order №{n}: the seller confirmed availability. We will contact you about payment and delivery.',
  },
  rejected: {
    hy: 'Պատվեր №{n}՝ ցավոք, այս պահեստամասը առկա չէ։',
    ru: 'Заказ №{n}: к сожалению, этой детали нет в наличии.',
    en: 'Order №{n}: unfortunately, this part is out of stock.',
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
} satisfies Record<string, Record<Lang, string>>;

/** Dealer and admin texts (Russian). */
export const STAFF_TEXTS = {
  acceptButton: '✅ Принять',
  rejectButton: '❌ Нет в наличии',
  acceptedSuffix: '✅ Принят',
  rejectedSuffix: '❌ Нет в наличии',
  carConfirmButton: '✅ Машина верная',
  carConfirmed: 'Машина сохранена для этого VIN.',
  noAccess: 'Нет доступа',
  alreadyAccepted: 'Заказ уже: принят',
  alreadyRejected: 'Заказ уже: нет в наличии',
  notActive: 'Заказ неактуален',
  dealerAccepted: 'Заказ №{n}: дилер принял.',
  dealerRejected: 'Заказ №{n}: дилер ответил «нет в наличии».',
  reminder: '⏰ Заказ №{n}: дилер не ответил за 30 минут.',
  adminLinked: 'Этот чат подключён как администратор.',
  dealerLinked: 'Этот чат подключён к заказам дилера {name}.',
} as const;

export type CustomerAction = 'q1' | 'q2' | 'q4' | 'qo' | 'x' | 'ok' | 'ed' | 'eq' | 'ep' | 'ea' | 'bk';

export const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (m, key: string) => (key in values ? String(values[key]) : m));

/**
 * "Order" button under a search card; carries the card language and the
 * search it came from (so the order knows the code the customer searched).
 */
export function cardMarkup(offerId: number, lang: Lang, searchLogId: number | null): InlineKeyboard {
  const search = searchLogId === null ? '' : `:${searchLogId}`;
  return new InlineKeyboard().text(TEXTS.orderButton[lang], `order:${offerId}:${lang}${search}`).success();
}

export function customerData(orderId: number, a: CustomerAction): string {
  return `o:${orderId}:${a}`;
}

export function dealerAnswerMarkup(orderId: number): InlineKeyboard {
  return new InlineKeyboard()
    .text(STAFF_TEXTS.acceptButton, `da:${orderId}`)
    .success()
    .text(STAFF_TEXTS.rejectButton, `dr:${orderId}`)
    .danger();
}

/**
 * Buttons of an order message for the dealer or an admin: accept / out of
 * stock while the order waits for an answer, plus "car is right" for an admin
 * when the car from the VIN is only the customer's word. Undefined: no buttons.
 */
export function staffMarkup(o: Pick<Order, 'id' | 'status'>, forAdmin: boolean, needsCarConfirm: boolean): InlineKeyboard | undefined {
  const sent = o.status === 'sent';
  const car = forAdmin && needsCarConfirm;
  if (!sent && !car) return undefined;
  const kb = sent ? dealerAnswerMarkup(o.id) : new InlineKeyboard();
  if (car) kb.row().text(STAFF_TEXTS.carConfirmButton, `vc:${o.id}`).success();
  return kb;
}

/** True for the cancel label of any language, with or without the emoji. */
export function isCancelText(text: string): boolean {
  const norm = (s: string) => s.replace('❌', '').trim().toLowerCase();
  return Object.values(ORDER_TEXTS.cancelButton).some((label) => norm(label) === norm(text));
}

/** Part lines for the dealer and admin: the real dealer article. */
const partLines = (o: Order): string[] => [`${o.brand} ${o.codeRaw}`, ...(o.title ? [o.title] : [])];

/**
 * Part lines for the customer. The dealer article is shown only for an exact
 * match confirmed by the customer's own search, with our name in the order
 * language (the dealer description only when we have no name). An analog
 * shows the code the customer searched and our brand; an unconfirmed order
 * (old or stripped button) shows the brand and name only.
 */
function customerPartLines(o: Order): string[] {
  if (o.matchKind === 'exact' && o.searchLogId !== null) {
    const name = o.customerTitle ?? o.title;
    return [`${o.brand} ${o.codeRaw}`, ...(name ? [name] : [])];
  }
  const title = o.customerTitle ? [o.customerTitle] : [];
  // Found by car: no code at all (the search text is for Jora, not a code).
  if (o.matchKind === 'vehicle') return [o.brand, ...title];
  if (o.matchKind !== 'exact' && o.searchedCode !== null) return [o.searchedCode, o.brand, ...title];
  return [o.brand, ...title];
}

/** The chat's car from the VIN, for Jora's order message. */
export interface AdminCar {
  label: string;
  source: CarSource;
  /** The decoded car the customer said was wrong, e.g. "Toyota Camry 2012 (vpic)". */
  rejected: string | null;
}

const CAR_SOURCE: Record<CarSource, string> = {
  vpic: 'NHTSA',
  admin: 'подтверждено',
  customers: '2 клиента',
  customer: 'со слов клиента',
  local: 'не проверено',
};

/** Admin line saying the customer searched another code, or which car a vehicle order was picked for. */
function searchedLine(o: Order, car: AdminCar | null): string[] {
  if (o.matchKind === 'analog') return [`Клиент искал: ${o.searchedCode} (аналог)`];
  if (o.matchKind === 'analog_unverified') return [`⚠️ Клиент искал: ${o.searchedCode} (непроверенный аналог — проверьте)`];
  if (o.matchKind === 'vehicle' && car) return [`🚗 Подобрано по VIN: ${car.label} (${CAR_SOURCE[car.source]})`, ...rejectedLine(car)];
  if (o.matchKind === 'vehicle') return [`⚠️ Подобрано по машине: ${o.searchedCode} — уточните VIN`];
  return [];
}

const rejectedLine = (car: AdminCar): string[] =>
  car.rejected ? [`⚠️ Клиент сказал, что расшифровка неверна: ${car.rejected}`] : [];
const lineTotal = (unit: number, qty: number) => `${formatAmd(unit)} × ${qty} = ${formatAmd(unit * qty)}`;

export function summaryText(o: Order): string {
  const t = ORDER_TEXTS;
  const qty = o.qty ?? 0;
  return [
    t.summaryTitle[o.lang],
    ...customerPartLines(o),
    `${qty} × ${formatAmd(o.customerPriceAmd)} = ${formatAmd(o.customerPriceAmd * qty)}`,
    `${t.phoneLabel[o.lang]}: ${o.phone ?? ''}`,
    `${t.addressLabel[o.lang]}: ${o.address ?? ''}`,
    t.paymentNote[o.lang],
  ].join('\n');
}

/**
 * Short fingerprint of what a summary shows (quantity, phone, address, unit
 * price). The Confirm button carries it, so Confirm on an older summary does
 * not send values the customer did not see.
 */
export function summaryKey(o: Order): string {
  const shown = [o.qty, o.phone, o.address, o.customerPriceAmd].join('|');
  return createHash('sha1').update(shown).digest('hex').slice(0, 8);
}

export function promptMessage(p: Prompt, o: Order): { text: string; markup: Markup } {
  const t = ORDER_TEXTS;
  const lang = o.lang;
  const data = (a: CustomerAction) => customerData(o.id, a);
  const cancelOnly = () => new InlineKeyboard().text(t.cancelButton[lang], data('x')).danger();
  const qtyKeyboard = () =>
    new InlineKeyboard()
      .text('1', data('q1'))
      .text('2', data('q2'))
      .text('4', data('q4'))
      .text(t.qtyOtherButton[lang], data('qo'))
      .row()
      .text(t.cancelButton[lang], data('x'))
      .danger();
  const contactKeyboard = () =>
    new Keyboard().requestContact(t.sendPhoneButton[lang]).row().text(t.cancelButton[lang]).resized().oneTime();

  switch (p) {
    case 'askQty':
    case 'qtyTooMany':
      return { text: t[p][lang], markup: qtyKeyboard() };
    case 'askQtyNumber':
    case 'askAddress':
    case 'badAddress':
      return { text: t[p][lang], markup: cancelOnly() };
    case 'askContact':
    case 'badPhone':
      return { text: t[p][lang], markup: contactKeyboard() };
    case 'summary':
      return {
        text: summaryText(o),
        markup: new InlineKeyboard()
          .text(t.confirmButton[lang], `${data('ok')}:${summaryKey(o)}`)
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
          .text(t.editQtyButton[lang], data('eq'))
          .text(t.editPhoneButton[lang], data('ep'))
          .text(t.editAddressButton[lang], data('ea'))
          .row()
          .text(t.backButton[lang], data('bk')),
      };
  }
}

/** Order for the dealer: his own price only, no customer data. */
export function dealerOrderText(o: Order): string {
  const qty = o.qty ?? 0;
  return [
    `🆕 Заказ №${o.id}`,
    ...partLines(o),
    `Количество: ${qty}`,
    `Ваша цена: ${lineTotal(o.dealerPriceAmd, qty)}`,
    'Есть в наличии?',
  ].join('\n');
}

/** Order for Jora: everything. */
export function adminOrderText(
  o: Order,
  dealerCode: string,
  delivery: 'notified' | 'not_connected' | 'failed',
  vin: string | null = null,
  car: AdminCar | null = null,
): string {
  const qty = o.qty ?? 0;
  const client = [o.customerName ?? '—', ...(o.customerUsername ? [`@${o.customerUsername}`] : [])].join(' ');
  const dealer = { notified: 'уведомлён', not_connected: '⚠️ не подключён к боту', failed: '⚠️ не удалось отправить' }[delivery];
  return [
    `🆕 Заказ №${o.id} — ${dealerCode}`,
    ...partLines(o),
    ...searchedLine(o, car),
    `Количество: ${qty}`,
    `Цена дилера: ${lineTotal(o.dealerPriceAmd, qty)}`,
    `Цена клиенту: ${lineTotal(o.customerPriceAmd, qty)} (наценка ${Number(o.markupPercent)}%)`,
    `Клиент: ${client}`,
    `Телефон: ${o.phone ?? ''}`,
    `Адрес: ${o.address ?? ''}`,
    ...(vin ? [`VIN: ${vin}`] : []),
    ...(car && o.matchKind !== 'vehicle' ? [`🚗 По VIN: ${car.label} (${CAR_SOURCE[car.source]})`, ...rejectedLine(car)] : []),
    `Дилер: ${dealer}`,
  ].join('\n');
}
