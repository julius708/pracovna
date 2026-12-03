import type { Counts, WarningCode } from './types';

/**
 * What Angelika knows about particular flats and Guesty does not say (or says
 * differently). Keyed by the Guesty listing id, so a renamed listing keeps
 * its facts. Entries come from the owner (relayed from Angelika) and win over
 * the Guesty data they replace; the card shows "podľa Angeliky" where that
 * happens. Code constants on purpose, like the other packing rules.
 */
export interface FlatFacts {
  /** The name Angelika knows the flat by ("č. bytu 606", "Eurovea"); shown under the Guesty name. */
  alias?: string;
  /** The flat's beds as Angelika counts them; replaces the Guesty bed list (same type keys). */
  beds?: Record<string, number>;
  /** How many guests the flat really takes when full; replaces the Guesty accommodates (Mestská: 4, Guesty says 2). */
  capacity?: number;
  /** The flat's full duvet set; replaces "Paplón veľký/malý" from Guesty. */
  duvets?: { large: number; small: number };
  /**
   * Sheet of a made single bed when Angelika confirmed the size: 'small' packs a
   * small sheet. Without it a single bed gets a large sheet and the card asks
   * her (owner, 2026-10-04).
   */
  singleSheet?: 'small';
  /**
   * Sheets packed for this flat every time, whatever the guest count (Martina, 2026-11-24): guests may want to sleep
   * apart, so the flat always gets its full set of sheets. Replaces the calculated sheets (large, small; no 140 cm).
   */
  sheets?: { large: number; small?: number };
  /** Items packed in a fixed number every time for this flat (Floriánska: 4 large bin bags, Martina, 2026-11-24). */
  fixedItems?: Record<string, number>;
  /** Shown on the card ("Info o byte: …"). */
  note?: string;
  /** A must-not-miss instruction, shown in red on every card of the flat (Martina, 2026-10-21). */
  alert?: string;
  /** Items never packed for this flat (the flat has its own stock); their rows leave the card and the day totals. */
  skipItems?: string[];
  /** No coffee capsules are packed for this flat, whatever Guesty says (the owners bring their own). */
  noCapsules?: boolean;
  /** Questions Angelika has already settled for this flat; never shown on its card. */
  settled?: WarningCode[];
}

/** A 140 cm bed (Vajnorská): sleeps one, takes its own 140 cm sheet. */
export const BED_140 = 'BED_140';

export const FLAT_FACTS: Record<string, FlatFacts> = {
  // Poštová, Heart
  '69e7584bd6397b001423638a': { alias: 'č. bytu 606' },
  // Poštová, Shopping
  '69a7f976a4c8180015e47e98': { alias: 'č. bytu 310' },
  // Pribinová, Luxury
  '68592546458130001380dfc6': { alias: 'Eurovea' },
  // Skypark, Luxury I
  '68d3da344f45f70012accb1a': { alias: 'byt 190' },
  // Skypark, Modern
  '68ecfcd30c0b51002237bdda': { alias: 'byt 187' },
  // Moyzesova, Spacious (owner, 2026-10-10): 1 small bed, 3 large double beds, a sofa that does not unfold;
  // the full flat gets 3 large + 2 small duvets (Guesty says 4 large). 8 guests happen (the 8th sleeps on the
  // sofa), so the bed-capacity question is settled
  '694aa0c5b0f9ec001691d05d': {
    duvets: { large: 3, small: 2 },
    note: '1 malá posteľ, 3 veľké manželské, gauč sa nedá rozložiť · plný byt: 3× veľký + 2× malý paplón',
    // the small bed takes a small sheet (Martina, 2026-10-21)
    singleSheet: 'small',
    settled: ['beds_insufficient'],
    // no coffee machine in the flat (Martina, 2026-12-03): no capsules, said in red on every card
    alert: 'NEDÁVAŤ kapsule do kávy – v byte nie je kávovar.',
    noCapsules: true,
  },
  // Skalická 3A, Bright (owner, 2026-10-10): 2 small beds + 3 large; full flat = 2 small + 3 large sheets.
  // Martina, 2026-11-24: 3 large + 2 small sheets go with EVERY packing, whatever the guest count
  '688b6dfc3abd4d0010ae4542': {
    beds: { DOUBLE_BED: 3, SINGLE_BED: 2 },
    singleSheet: 'small',
    sheets: { large: 3, small: 2 },
    note: '2 malé postele + 3 veľké · plachty vždy: 3 veľké + 2 malé (pri každom balení)',
  },
  // Tomášikova, Family (owner, 2026-10-10): the same as Skalická
  '68b84c169c4f710012f3984f': {
    beds: { DOUBLE_BED: 3, SINGLE_BED: 2 },
    singleSheet: 'small',
    note: '2 malé postele + 3 veľké · plný byt: 2 malé + 3 veľké plachty',
  },
  // Mestská, Modern (owner, 2026-10-11): Guesty says 2 guests, but the flat is full at 4 (king + sofa, 4 small
  // duvets in Guesty) and that is what is packed - the "more duvets than capacity" question is answered
  '689c97f1ebf8060016d60895': {
    capacity: 4,
    note: 'Hoci je v Guesty kapacita 2 osoby, plný počet sú 4 a na to balíme (king + gauč, 4 malé paplóny).',
  },
  // Vajnorská, Terrazzo (owner, 2026-10-10): packed as it is - king bed + a 140 cm bed for the third guest,
  // 1 large sheet + 1 sheet 140 cm; the one large duvet from Guesty covers both beds, so no duvet question on
  // the card (the bed warning stays for a reservation with more than 3 guests)
  // Owner, 2026-10-16: the flat (the office calls it Vajnorská 32A; the card keeps the Guesty name) has a large stock of toilet paper and dishwasher tablets in the
  // wardrobe drawer, so neither is packed for now; the card says so every time
  '685925a3458130001380e80a': {
    beds: { KING_BED: 1, [BED_140]: 1 },
    settled: ['duvets_short'],
    note: 'Nenosiť tablety do umývačky riadu a zatiaľ ani toaletný papier – v zásuvke v skrini je veľká zásoba.',
    skipItems: ['myckaKaps', 'toaletak'],
  },
  // Modrá Guľa 3, Bright (Martina, 2026-10-21): the owner complained about Tchibo capsules
  '6a8d58f50566cf002a7d2acf': {
    alert: 'Pozor – kapsule baliť malé Nespresso, nie Tchibo.',
  },
  // Antolská, Studio (Martina, 2026-10-22): no dishwasher, and the owners bring their own coffee capsules
  '6ad9eddc12036300315cbcd3': {
    alert: 'NEBALIŤ tablety do umývačky (v byte nie je umývačka) ani kapsule do kávovaru – majitelia si ich nosia sami.',
    skipItems: ['myckaKaps'],
    noCapsules: true,
  },
  // Ventúrska A, Charming (Martina, 2026-10-21): the flat has no dishwasher, so no dishwasher tablets; the card says so
  // in red every time
  '6859255a167a6d001324a29a': {
    alert: 'Nebaliť tablety do umývačky – v byte nie je umývačka.',
    skipItems: ['myckaKaps'],
  },
  // Dunajská A, Danube (Martina, 2026-11-24): always 3 large sheets, whatever the guest count - even 3 guests may
  // want to sleep apart
  '691d8ca9a43f320023b40e41': {
    sheets: { large: 3 },
    note: 'Plachty vždy 3 veľké – bez ohľadu na počet hostí (môžu spať oddelene).',
  },
  // Obchodná B, Romantic (Obchodná 4; Martina, 2026-11-24): 1 double bed + 1 fold-out sofa; always 2 large sheets,
  // the guests may want to sleep apart
  '6a8577e4ff9336003ceeae80': {
    sheets: { large: 2 },
    note: 'Plachty vždy 2 veľké – 1 manželská posteľ + rozkladací gauč, hostia môžu spať oddelene.',
  },
  // Floriánska, Castle (Martina, 2026-11-24): 4 large bin bags with every packing
  '68f644d35dd39b0012f6e6ac': {
    fixedItems: { vreckoV: 4 },
  },
  // Ivanská, Airport (Martina, 2026-11-20): one white cloth kitchen towel goes in the bag (2026-11-20: 1 is enough); a note only, not counted
  '694aa1282620770015016c06': {
    note: 'Baliť aj bielu látkovú utierku do kuchyne – 1 ks.',
  },
  // Pionierska C, Large (Martina, 2026-11-20): one white cloth kitchen towel goes in the bag (2026-11-20: 1 is enough); a note only, not counted
  '6a748768067fda0013c70290': {
    note: 'Baliť aj bielu látkovú utierku do kuchyne – 1 ks.',
  },
};

export function flatFacts(guestyId: string | null | undefined): FlatFacts | null {
  return (guestyId && FLAT_FACTS[guestyId]) || null;
}

/** Angelika's name of a flat, or null. */
export function flatAlias(guestyId: string | null | undefined): string | null {
  return flatFacts(guestyId)?.alias ?? null;
}

/** Sheet key of a made bed of `type` (see FlatFacts.singleSheet): large by default, a small one when confirmed, 140 cm for a 140 cm bed. */
export function sheetKeyFor(type: string, group: 'dvoj' | 'jedno' | 'gauc', facts: FlatFacts | null): keyof SheetKeys {
  if (group !== 'jedno') return 'plachta';
  if (type === BED_140) return 'plachta140';
  return facts?.singleSheet === 'small' ? 'plachtaM' : 'plachta';
}

export type SheetKeys = Pick<Counts, 'plachta' | 'plachtaM' | 'plachta140'>;
