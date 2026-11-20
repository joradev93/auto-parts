import type { Context } from 'grammy';

export type Lang = 'hy' | 'ru' | 'en';

// Until the AI layer detects the language from message text, fall back to the
// Telegram client language. This is an Armenian product: only Russian clients
// get Russian, everyone else gets Armenian. English texts are kept for the
// AI layer, which will pick the language from the message itself.
export function clientLang(ctx: Context): Lang {
  const code = ctx.from?.language_code ?? '';
  return code.startsWith('ru') ? 'ru' : 'hy';
}

// Common English words: Latin text with one of them is English; other Latin
// text is Armenian written in Latin letters ("sharavoy unes?").
const ENGLISH_WORDS = new Set([
  'a', 'an', 'the', 'need', 'needs', 'want', 'have', 'has', 'do', 'does', 'you', 'i', 'my', 'for', 'is', 'are',
  'please', 'with', 'and', 'or', 'of', 'to', 'it', 'this', 'that', 'what', 'how', 'can', 'front', 'rear', 'left', 'right',
]);

/**
 * The language of a short customer text, or null when it has no words.
 * Armenian letters -> hy, Cyrillic -> ru, Latin with an English word -> en,
 * other Latin -> hy (Armenian in Latin letters).
 */
export function textLang(text: string): Lang | null {
  if (/[\u0531-\u058F]/.test(text)) return 'hy';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length === 0) return null;
  return words.some((w) => ENGLISH_WORDS.has(w)) ? 'en' : 'hy';
}

export const TEXTS = {
  start: {
    hy: 'Բարև։ Գրեք պահեստամասի կոդը կամ մեքենան և թե ինչ պահեստամաս է պետք, ու ես կգտնեմ տարբերակներ և գներ։',
    ru: 'Здравствуйте! Напишите код запчасти или машину и какая деталь нужна — я найду варианты и цены.',
    en: 'Hi! Send a part code, or your car and the part you need, and I will find options and prices.',
  },
  notFound: {
    hy: 'Այս կոդով ոչինչ չգտնվեց։ Ստուգեք կոդը կամ նկարագրեք պահեստամասը։',
    ru: 'Ничего не нашли по этому коду. Проверьте код или опишите деталь.',
    en: 'Nothing found for this code. Check the code or describe the part.',
  },
  freeTextSoon: {
    hy: 'Նկարագրությամբ որոնումը շուտով կլինի։ Առայժմ ուղարկեք պահեստամասի կոդը։',
    ru: 'Поиск по описанию скоро будет. Пока пришлите код детали.',
    en: 'Search by description is coming soon. For now, send a part code.',
  },
  inStock: {
    hy: 'առկա է',
    ru: 'в наличии',
    en: 'in stock',
  },
  brandCountry: {
    hy: 'Բրենդի երկիր',
    ru: 'Страна бренда',
    en: 'Brand country',
  },
  madeIn: {
    hy: 'Արտադրված է',
    ru: 'Сделано в',
    en: 'Made in',
  },
  // Card of an analog found through an unverified cross-reference.
  /** Short form of unverifiedBadge for the card image (the full sentence goes in the caption). */
  unverifiedShort: {
    hy: 'չհաստատված',
    ru: 'не подтверждено',
    en: 'not confirmed',
  },
  /** Card image placeholder when the product has no photo. */
  noPhoto: {
    hy: 'լուսանկար չկա',
    ru: 'нет фото',
    en: 'no photo',
  },
  unverifiedBadge: {
    hy: '⚠️ Ձեր կոդի հետ համապատասխանությունը հաստատված չէ։ Կճշտենք, երբ զանգենք պատվերի համար։',
    ru: '⚠️ Совпадение с вашим кодом не подтверждено. Мы уточним, когда позвоним по заказу.',
    en: '⚠️ The match with your code is not confirmed. We will confirm it when we call you about the order.',
  },
  searchLimit: {
    hy: 'Չափազանց շատ որոնումներ։ Խնդրում ենք փորձել ավելի ուշ։',
    ru: 'Слишком много поисков. Пожалуйста, попробуйте позже.',
    en: 'Too many searches. Please try again later.',
  },
  // After cards found by car (no code from the customer).
  vehicleAlert: {
    hy: '⚠️ Որպեսզի համոզվենք, որ պահեստամասը համապատասխանում է ձեր մեքենային, ուղարկեք VIN կոդը կամ պահեստամասի կոդը։',
    ru: '⚠️ Чтобы точно подобрать деталь к вашей машине, пришлите VIN или код детали.',
    en: '⚠️ To make sure the part fits your car, send the VIN or the part code.',
  },
  // After cards found for the customer's VIN car.
  vehicleAlertVin: {
    hy: 'Պահեստամասը ընտրված է ըստ VIN-ի։ Ուղարկելուց առաջ կստուգենք, որ այն համապատասխանում է։',
    ru: 'Деталь подобрана по VIN. Перед отправкой мы проверим, что она подходит.',
    en: 'The part was picked by your VIN. We will check that it fits before sending.',
  },
  // VIN decoding (src/vin/service.ts). {car} = "Toyota Camry 2012, 2AR-FE".
  vinConfirm: {
    hy: '🚗 {car}\nՍա՞ է ձեր մեքենան։',
    ru: '🚗 {car}\nЭто ваша машина?',
    en: '🚗 {car}\nIs this your car?',
  },
  vinYes: {
    hy: '✅ Այո',
    ru: '✅ Да',
    en: '✅ Yes',
  },
  vinNo: {
    hy: '✏️ Ոչ',
    ru: '✏️ Нет',
    en: '✏️ No',
  },
  vinAskModel: {
    hy: '🚗 {car}։ Ո՞ր մոդելն է։',
    ru: '🚗 {car}. Какая это модель?',
    en: '🚗 {car}. Which model is it?',
  },
  vinAskModelYear: {
    hy: '🚗 {car}։ Ո՞ր մոդելն է և ո՞ր տարվա։',
    ru: '🚗 {car}. Какая это модель и какого года?',
    en: '🚗 {car}. Which model and which year is it?',
  },
  vinAskCar: {
    hy: 'Գրեք մեքենայի մակնիշը, մոդելը և տարին։',
    ru: 'Напишите марку, модель и год машины.',
    en: 'Please write the make, model and year of the car.',
  },
  vinWrongAskCar: {
    hy: 'Գրեք ձեր մեքենայի մակնիշը, մոդելը և տարին։',
    ru: 'Напишите марку, модель и год вашей машины.',
    en: 'Please write the make, model and year of your car.',
  },
  vinBadCheck: {
    hy: 'Կարծես VIN-ում սխալ կա։ Խնդրում ենք ստուգել այն։',
    ru: 'Похоже, в VIN опечатка. Проверьте его, пожалуйста.',
    en: 'The VIN seems to have a typo. Please check it.',
  },
  moreResults: {
    hy: 'Կա ևս {n} տարբերակ։ Գրեք «ևս», որպեսզի տեսնեք հաջորդ 10-ը։',
    ru: 'Ещё {n} вариантов. Напишите «ещё», чтобы увидеть следующие 10.',
    en: '{n} more options. Write "more" to see the next 10.',
  },
  // Shown while the AI works; deleted when the answer is sent.
  thinking: {
    hy: '🤔 ...',
    ru: '🤔 ...',
    en: '🤔 ...',
  },
  orderButton: {
    hy: 'Պատվիրել',
    ru: 'Заказать',
    en: 'Order',
  },
  textOnly: {
    hy: 'Խնդրում ենք գրել պահեստամասի կոդը կամ մեքենայի VIN-ը տեքստով։',
    ru: 'Пожалуйста, напишите код детали или VIN машины текстом.',
    en: 'Please write the part code or the car VIN as text.',
  },
  aiUnavailable: {
    hy: 'Հիմա չեմ կարող պատասխանել։ Ուղարկեք պահեստամասի կոդը կամ փորձեք ավելի ուշ։',
    ru: 'Сейчас не могу ответить. Пришлите код детали или попробуйте позже.',
    en: "I can't answer right now. Please send the part code or try again later.",
  },
  aiLimit: {
    hy: 'Այսօրվա հաղորդագրությունների սահմանաչափը սպառված է։ Կոդով որոնումը աշխատում է։',
    ru: 'На сегодня лимит сообщений исчерпан. Поиск по коду детали работает.',
    en: "Today's message limit is reached. Search by part code still works.",
  },
} satisfies Record<string, Record<Lang, string>>;
