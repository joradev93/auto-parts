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

export const TEXTS = {
  start: {
    hy: 'Բարև։ Գրեք պահեստամասի կոդը կամ մեքենան և թե ինչ մաս է պետք, ու ես կգտնեմ տարբերակներ և գներ։',
    ru: 'Здравствуйте! Напишите код запчасти или машину и какая деталь нужна — я найду варианты и цены.',
    en: 'Hi! Send a part code, or your car and the part you need, and I will find options and prices.',
  },
  notFound: {
    hy: 'Այս կոդով ոչինչ չգտնվեց։ Ստուգեք կոդը կամ նկարագրեք մասը։',
    ru: 'Ничего не нашли по этому коду. Проверьте код или опишите деталь.',
    en: 'Nothing found for this code. Check the code or describe the part.',
  },
  freeTextSoon: {
    hy: 'Նկարագրությամբ որոնումը շուտով կլինի։ Առայժմ ուղարկեք մասի կոդը։',
    ru: 'Поиск по описанию скоро будет. Пока пришлите код детали.',
    en: 'Search by description is coming soon. For now, send a part code.',
  },
  inStock: {
    hy: 'առկա է',
    ru: 'в наличии',
    en: 'in stock',
  },
  orderButton: {
    hy: 'Պատվիրել',
    ru: 'Заказать',
    en: 'Order',
  },
  orderSoon: {
    hy: 'Պատվերները շուտով հասանելի կլինեն։',
    ru: 'Заказы скоро будут доступны.',
    en: 'Ordering is coming soon.',
  },
  textOnly: {
    hy: 'Խնդրում ենք գրել մասի կոդը կամ մեքենայի VIN-ը տեքստով։',
    ru: 'Пожалуйста, напишите код детали или VIN машины текстом.',
    en: 'Please write the part code or the car VIN as text.',
  },
  aiUnavailable: {
    hy: 'Հիմա չեմ կարող պատասխանել։ Ուղարկեք մասի կոդը կամ փորձեք ավելի ուշ։',
    ru: 'Сейчас не могу ответить. Пришлите код детали или попробуйте позже.',
    en: "I can't answer right now. Please send the part code or try again later.",
  },
  aiLimit: {
    hy: 'Այսօրվա հաղորդագրությունների սահմանաչափը սպառված է։ Կոդով որոնումը աշխատում է։',
    ru: 'На сегодня лимит сообщений исчерпан. Поиск по коду детали работает.',
    en: "Today's message limit is reached. Search by part code still works.",
  },
} satisfies Record<string, Record<Lang, string>>;
