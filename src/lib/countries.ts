import type { Lang } from '../bot/texts.ts';

// Country names as the enrichment files write them (English), in hy/ru/en.
// Keys are lowercase. An unknown country is shown as written.
const COUNTRIES: Record<string, { hy: string; ru: string; en: string }> = {
  germany: { hy: 'Գերմանիա', ru: 'Германия', en: 'Germany' },
  china: { hy: 'Չինաստան', ru: 'Китай', en: 'China' },
  japan: { hy: 'Ճապոնիա', ru: 'Япония', en: 'Japan' },
  'south korea': { hy: 'Հարավային Կորեա', ru: 'Южная Корея', en: 'South Korea' },
  belarus: { hy: 'Բելառուս', ru: 'Беларусь', en: 'Belarus' },
  indonesia: { hy: 'Ինդոնեզիա', ru: 'Индонезия', en: 'Indonesia' },
  taiwan: { hy: 'Թայվան', ru: 'Тайвань', en: 'Taiwan' },
  turkey: { hy: 'Թուրքիա', ru: 'Турция', en: 'Turkey' },
  italy: { hy: 'Իտալիա', ru: 'Италия', en: 'Italy' },
  france: { hy: 'Ֆրանսիա', ru: 'Франция', en: 'France' },
  spain: { hy: 'Իսպանիա', ru: 'Испания', en: 'Spain' },
  poland: { hy: 'Լեհաստան', ru: 'Польша', en: 'Poland' },
  'czech republic': { hy: 'Չեխիա', ru: 'Чехия', en: 'Czech Republic' },
  usa: { hy: 'ԱՄՆ', ru: 'США', en: 'USA' },
  russia: { hy: 'Ռուսաստան', ru: 'Россия', en: 'Russia' },
  india: { hy: 'Հնդկաստան', ru: 'Индия', en: 'India' },
  thailand: { hy: 'Թաիլանդ', ru: 'Таиланд', en: 'Thailand' },
  sweden: { hy: 'Շվեդիա', ru: 'Швеция', en: 'Sweden' },
  'united kingdom': { hy: 'Մեծ Բրիտանիա', ru: 'Великобритания', en: 'United Kingdom' },
  austria: { hy: 'Ավստրիա', ru: 'Австрия', en: 'Austria' },
  hungary: { hy: 'Հունգարիա', ru: 'Венгрия', en: 'Hungary' },
  malaysia: { hy: 'Մալայզիա', ru: 'Малайзия', en: 'Malaysia' },
  vietnam: { hy: 'Վիետնամ', ru: 'Вьетнам', en: 'Vietnam' },
  mexico: { hy: 'Մեքսիկա', ru: 'Мексика', en: 'Mexico' },
  brazil: { hy: 'Բրազիլիա', ru: 'Бразилия', en: 'Brazil' },
  ukraine: { hy: 'Ուկրաինա', ru: 'Украина', en: 'Ukraine' },
};

const ALIASES: Record<string, string> = {
  korea: 'south korea',
  'republic of korea': 'south korea',
  'united states': 'usa',
  'united states of america': 'usa',
  us: 'usa',
  uk: 'united kingdom',
  'great britain': 'united kingdom',
  czechia: 'czech republic',
  türkiye: 'turkey',
  turkiye: 'turkey',
};

/** Country name in the customer's language; unknown names are returned as written. */
export function countryName(english: string, lang: Lang): string {
  const key = english.trim().toLowerCase();
  const entry = COUNTRIES[ALIASES[key] ?? key];
  return entry ? entry[lang] : english.trim();
}
