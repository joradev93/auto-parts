// Clean model names ("families") for search by car. Fitment data writes one
// car many ways: "4 RUNNER III", "4Runner", "CAMRY (JPP)", "RX330/350 (NAP)",
// "HIGHLANDER/KLUGER". The loader stores the families of every fitment row;
// the customer's model is cleaned the same way and compared exactly, so
// "LAND CRUISER" and "LAND CRUISER PRADO" stay different cars.
// Families are ASCII only (the column is ascii): Cyrillic is transliterated,
// accents are dropped, other letters are removed.

// Body and platform words that do not change which car it is.
const BODY_WORDS = new Set([
  'SALOON', 'SEDAN', 'HATCHBACK', 'ESTATE', 'WAGON', 'COMBI', 'TOURING', 'PICKUP', 'PICK-UP', 'PLATFORM', 'CHASSIS',
  'VAN', 'BUS', 'COUPE', 'CONVERTIBLE', 'CABRIO', 'CABRIOLET', 'SUV', 'OFF-ROAD', 'MPV', 'LIFTBACK', 'ROADSTER',
]);
const ROMAN = /^(?:I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)$/;
// Names whose Roman numeral is part of the name, not a generation.
const NAME_WITH_NUMERAL = new Set(['MARK II', 'MARK X', 'PRIUS V', 'PRIUS C']);

// Short names customers use -> the family the data uses. Grow it when real queries miss.
const MODEL_ALIASES: Record<string, string> = {
  PRADO: 'LANDCRUISERPRADO',
  LANDCRUISERPRADO120: 'LANDCRUISERPRADO',
  LANDCRUISERPRADO150: 'LANDCRUISERPRADO',
  PRADO120: 'LANDCRUISERPRADO',
  PRADO150: 'LANDCRUISERPRADO',
  LANDCRUISER90: 'LANDCRUISERPRADO', // the J90 Land Cruiser is a Prado
  LC: 'LANDCRUISER',
  LC100: 'LANDCRUISER100',
  LC200: 'LANDCRUISER200',
  LC300: 'LANDCRUISER300',
  MARK2: 'MARKII',
};

const CYRILLIC: Record<string, string> = {
  А: 'A', Б: 'B', В: 'V', Г: 'G', Д: 'D', Е: 'E', Ё: 'E', Ж: 'ZH', З: 'Z', И: 'I', Й: 'Y', К: 'K', Л: 'L', М: 'M',
  Н: 'N', О: 'O', П: 'P', Р: 'R', С: 'S', Т: 'T', У: 'U', Ф: 'F', Х: 'KH', Ц: 'TS', Ч: 'CH', Ш: 'SH', Щ: 'SHCH',
  Ъ: '', Ы: 'Y', Ь: '', Э: 'E', Ю: 'YU', Я: 'YA',
};

/** Uppercase ASCII: Cyrillic transliterated, accents dropped, text in parentheses and other letters removed. */
function toAscii(model: string): string {
  return model
    .toUpperCase()
    .replace(/[А-ЯЁ]/g, (ch) => CYRILLIC[ch] ?? '')
    .normalize('NFKD')
    .replace(/\([^)]*\)?/g, ' ')
    .replace(/[^A-Z0-9 /+\-]/g, '');
}

const squash = (s: string) => s.replace(/[\s-]+/g, '');

function familyOf(words: string[]): string {
  const kept = words.filter((w) => w !== '' && !BODY_WORDS.has(w));
  while (kept.length > 1 && ROMAN.test(kept.at(-1)!) && !NAME_WITH_NUMERAL.has(kept.slice(-2).join(' '))) kept.pop();
  const family = squash(kept.join(' '));
  return MODEL_ALIASES[family] ?? family;
}

/** Model families of one model name; [] when nothing usable is left. */
export function modelFamilies(model: string): string[] {
  // "PLATFORM/CHASSIS" is one body word, not two names.
  const pieces = toAscii(model).replace(/PLATFORM\/CHASSIS/g, 'PLATFORM').split('/');
  const families: string[] = [];
  let previous: string[] = [];
  for (const piece of pieces) {
    let words = piece.trim().split(/\s+/).filter(Boolean);
    // "RX330/350": a piece that starts with a digit reuses the words and letters before it.
    if (words.length > 0 && /^\d/.test(words[0]!) && previous.length > 0) {
      const letters = previous.at(-1)!.match(/^[A-Z]*/)?.[0] ?? '';
      words = [...previous.slice(0, -1), letters + words.join(' ')];
    }
    if (words.length === 0) continue;
    previous = words;
    const family = familyOf(words);
    if (family) families.push(family);
  }
  return [...new Set(families)];
}

// Land Cruiser rows that list a Prado chassis (J90/J120/J150: GRJ150, KDJ120, GDJ15#, _J15_).
const PRADO_CHASSIS = /J(?:9|12|15)[0-9#_]/;

/** Families of a fitment row: the model's, with Land Cruiser rows on a Prado chassis moved to the Prado. */
export function fitmentFamilies(model: string, chassis: string | null): string[] {
  const families = modelFamilies(model);
  if (chassis && PRADO_CHASSIS.test(chassis.toUpperCase())) {
    return [...new Set(families.map((f) => (f === 'LANDCRUISER' || f === 'LANDCRUISERVAN' ? 'LANDCRUISERPRADO' : f)))];
  }
  return families;
}
