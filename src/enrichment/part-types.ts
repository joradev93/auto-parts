// Part types for search by car. Each enriched product gets the first type
// whose keywords appear in its English name (else its Russian name), so more
// specific types come first ("tie rod end" before "tie rod"). The AI maps the
// customer's word (sharavo, kalodka...) to one of these names.
// Add a type or keyword when `npm run enrich:load` lists an untyped product.

export const PART_TYPES: readonly { type: string; keywords: string[] }[] = [
  { type: 'brake pad wear sensor', keywords: ['pad wear', 'wear sensor', 'wear indicator', 'датчик износа'] },
  { type: 'brake caliper piston', keywords: ['caliper piston', 'поршень тормозного суппорта', 'поршень суппорта'] },
  {
    type: 'brake caliper guide pin',
    keywords: ['caliper slide pin', 'caliper guide pin', 'направляющий болт', 'направляющая суппорта'],
  },
  { type: 'brake caliper repair kit', keywords: ['caliper repair', 'caliper kit', 'ремкомплект суппорта', 'ремкомплект тормозного суппорта'] },
  { type: 'brake pads', keywords: ['brake pad', 'колодки тормозные', 'тормозные колодки'] },
  { type: 'wheel brake cylinder', keywords: ['wheel cylinder', 'brake cylinder', 'цилиндр колесный', 'тормозной цилиндр'] },
  { type: 'cv boot', keywords: ['cv joint boot', 'boot inner cv', 'boot outer cv', 'cv boot', 'пыльник шрус'] },
  { type: 'cv joint', keywords: ['cv joint', 'шрус'] },
  { type: 'tie rod end', keywords: ['tie rod end', 'наконечник рулев', 'рулевой наконечник'] },
  { type: 'tie rod', keywords: ['tie rod', 'тяга рулев'] },
  {
    type: 'stabilizer link bushing',
    keywords: ['stabilizer bar link bush', 'stabilizer link bush', 'втулка стойки стабилизатора', 'втулка стойки переднего стабилизатора'],
  },
  { type: 'stabilizer bushing', keywords: ['stabilizer bar bushing', 'stabilizer bushing', 'sway bar bushing', 'втулка стабилизатора'] },
  {
    type: 'stabilizer link',
    keywords: ['stabilizer link', 'sway bar link', 'stabilizer connecting rod', 'тяга стабилизатора', 'стойка стабилизатора'],
  },
  { type: 'ball joint', keywords: ['ball joint', 'опора шаровая', 'шаровая опора'] },
  {
    type: 'shock absorber mount',
    keywords: ['shock absorber mounting', 'shock absorber mount', 'strut mount', 'top mount', 'опора амортизатора', 'опора стойки'],
  },
  { type: 'shock absorber bushing', keywords: ['bushing, rear shock absorber', 'bushing, front shock absorber', 'shock absorber bush', 'втулка амортизатора'] },
  {
    type: 'differential mount',
    keywords: ['differential mount', 'differential bushing', 'опора дифференциала', 'опора, дифференциал', 'подушка дифференциала'],
  },
  { type: 'engine mount', keywords: ['engine mount', 'подушка двигателя', 'опора двигателя'] },
  { type: 'leaf spring bushing', keywords: ['leaf spring bush', 'втулка листовой рессоры', 'втулка рессоры'] },
  {
    type: 'control arm bushing',
    keywords: ['control arm bushing', 'bushing, front lower control arm', 'arm bushing', 'silent block', 'сайлентблок'],
  },
  { type: 'camber adjuster', keywords: ['camber', 'eccentric', 'cam sub-assembly', 'эксцентрик'] },
  { type: 'wheel bearing', keywords: ['wheel bearing', 'ступичный подшипник', 'подшипник ступицы'] },
  { type: 'drive shaft bearing', keywords: ['drive shaft bearing', 'подшипник, приводной вал', 'подвесной подшипник'] },
  { type: 'universal joint', keywords: ['universal joint', 'cross shaft joint', 'крестовина', 'муфта кардана'] },
  { type: 'wheel hub', keywords: ['wheel hub', 'hub assembly', 'ступица'] },
  {
    type: 'belt pulley',
    keywords: ['idler pulley', 'tensioner pulley', 'tension pulley', 'ролик обводной', 'ролик натяжной', 'натяжной ролик', 'ролик паразитный'],
  },
  // After 'belt pulley': "Tension pulley, V-ribbed belt" is a pulley.
  { type: 'v-ribbed belt', keywords: ['v-ribbed belt', 'multi-v belt', 'поликлиновой ремень'] },
  { type: 'clutch release bearing', keywords: ['release bearing', 'выжимной'] },
  { type: 'air filter', keywords: ['air filter', 'фильтр воздушный', 'воздушный фильтр'] },
  { type: 'oil filter', keywords: ['oil filter', 'фильтр масляный', 'масляный фильтр'] },
];

export const PART_TYPE_NAMES: string[] = PART_TYPES.map((p) => p.type);

function match(name: string | null): string | null {
  if (!name) return null;
  const lower = name.toLowerCase();
  return PART_TYPES.find((p) => p.keywords.some((k) => lower.includes(k)))?.type ?? null;
}

/** Part type of a product from its English name, else its Russian name; null if none matches. */
export function partTypeOf(nameEn: string | null, nameRu: string | null): string | null {
  return match(nameEn) ?? match(nameRu);
}
