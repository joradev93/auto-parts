// World Manufacturer Identifier (VIN characters 1-3) -> car make, spelled as
// our fitment data spells it. Covers the makes sold in Armenia; an unknown WMI
// gives null and the bot asks the customer for the make.
// Source: Wikibooks "Vehicle Identification Numbers (VIN codes)/World
// Manufacturer Identifier (WMI)" and maker VIN guides (checked 2026-11-19).
// L6T (Geely, Lynk & Co and Zeekr share it) is left out on purpose: the make
// cannot be told from the WMI.

const MAKES: Record<string, string[]> = {
  TOYOTA: ['JTD', 'JTE', 'JTF', 'JTK', 'JTL', 'JTM', 'JTN', 'JT2', 'JT3', 'JT4', 'JT5', 'JT7', 'JT8', '2T1', '2T3', '4T1', '4T3', '4T4', '5TD', '5TE', '5TF', '5TB', '5TN', '3TM', '3TY', 'MR0', 'MR2', 'NMT', 'SB1', 'VNK', 'AHT', 'LVG', 'LFM', 'LTV'],
  LEXUS: ['JTH', 'JTJ', 'JT6', '2T2', '58A', '58B'],
  HONDA: ['JHM', 'JHL', 'JHG', '1HG', '2HG', '2HK', '5FN', '5J6', '5KB', 'SHH', 'SHS', 'LHG', 'LUC'],
  ACURA: ['JH4', '19U', '19V', '5J8'],
  NISSAN: ['JN1', 'JN6', 'JN8', '1N4', '1N6', '3N1', '3N6', '5N1', 'SJN', 'VSK', 'LGB'],
  INFINITI: ['JNK', 'JNR', '5N3'],
  MAZDA: ['JM1', 'JM3', 'JMZ', '3MZ', '3MV', '4F2', 'LVR'],
  MITSUBISHI: ['JA3', 'JA4', 'JA7', 'JMB', 'JMY', 'ML3', 'MMB', 'MMC', 'XMC', '4A3', '4A4'],
  SUBARU: ['JF1', 'JF2', '4S3', '4S4', '4S6'],
  SUZUKI: ['JS1', 'JS2', 'JS3', 'JSA', 'TSM', 'MA3', 'KL5'],
  DAIHATSU: ['JDA'],
  HYUNDAI: ['KMH', 'KM8', '5NM', '5NP', '5XY', 'TMA', 'NLH', 'MAL', 'LBE'],
  KIA: ['KNA', 'KND', 'KNM', '5XX', '3KP', 'U5Y', 'U6Y', 'LJD'],
  GENESIS: ['KMT'],
  FORD: ['1FA', '1FB', '1FC', '1FD', '1FM', '1FT', '1FU', '1FV', '2FA', '2FM', '2FT', '3FA', '3FE', '3FM', '3FT', 'WF0', 'NM0', 'MAJ', 'LVS', 'PE1'],
  LINCOLN: ['1LN', '2LM', '5LM', '5LT', '3LN'],
  CHEVROLET: ['1G1', '1GB', '1GC', '1GN', '2G1', '3G1', '3GN', '3GC', 'KL1', 'KL7', 'XUF'],
  GMC: ['1GT', '1GK', '2GT', '3GT'],
  CADILLAC: ['1G6', '1GY'],
  BUICK: ['1G4', '2G4', '5GA', 'LRB'],
  CHRYSLER: ['1C3', '2C3', '2C4', '3C3'],
  DODGE: ['1B3', '1D3', '1D7', '2B3', '2D3', '3D7', '2C3'],
  JEEP: ['1C4', '1J4', '1J8', '3C4', 'ZAC'],
  RAM: ['1C6', '3C6'],
  TESLA: ['5YJ', '7SA', 'LRW', 'XP7'],
  BMW: ['WBA', 'WBS', 'WBX', 'WBY', '4US', '5UX', '5UJ', '5YM', 'LBV'],
  MINI: ['WMW'],
  'MERCEDES-BENZ': ['WDB', 'WDC', 'WDD', 'WDF', 'WMX', 'W1K', 'W1N', 'W1V', 'W1W', '4JG', '55S', 'LE4'],
  VOLKSWAGEN: ['WVW', 'WV1', 'WV2', 'WVG', '1VW', '3VW', '3VV', '9BW', 'LFV', 'LSV'],
  AUDI: ['WAU', 'WA1', 'WUA', 'TRU'],
  PORSCHE: ['WP0', 'WP1'],
  SKODA: ['TMB'],
  SEAT: ['VSS'],
  OPEL: ['W0L', 'W0V'],
  PEUGEOT: ['VF3', 'VR3'],
  CITROEN: ['VF7', 'VR7'],
  RENAULT: ['VF1', 'VF6', 'X7L'],
  DACIA: ['UU1'],
  FIAT: ['ZFA', 'ZFC'],
  'ALFA ROMEO': ['ZAR'],
  VOLVO: ['YV1', 'YV4', 'LYV', '7JR', '7JD'],
  'LAND ROVER': ['SAL'],
  JAGUAR: ['SAJ'],
  LADA: ['XTA'],
  GAZ: ['X96', 'X9L'],
  UAZ: ['XTT'],
  BYD: ['LC0', 'LGX', 'LPE'],
  'LI AUTO': ['LW4', 'HLX'],
  XPENG: ['L1N'],
  NIO: ['LJ1', 'HJN'],
  LEAPMOTOR: ['LFZ'],
  VOYAH: ['LDP'],
  HONGQI: ['LFB', 'LFP'],
  CHERY: ['LVV', 'LNN'],
  'GREAT WALL': ['LGW'],
  CHANGAN: ['LS5', 'LS4'],
  LIFAN: ['LLV'],
  XIAOMI: ['HXM'],
  ARCFOX: ['LNB'],
  'GAC AION': ['HAC'],
};

// A WMI listed under two makes (e.g. 2C3: Chrysler and Dodge) gives no make:
// the customer names it, like for L6T.
const BY_WMI = new Map<string, string | null>();
for (const [make, wmis] of Object.entries(MAKES)) {
  for (const wmi of wmis) BY_WMI.set(wmi, BY_WMI.has(wmi) && BY_WMI.get(wmi) !== make ? null : make);
}

/** The make for the VIN's first 3 characters, or null when we do not know it. */
export function makeFromWmi(vin: string): string | null {
  return BY_WMI.get(vin.slice(0, 3)) ?? null;
}
