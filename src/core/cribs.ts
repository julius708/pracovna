import { addDays } from './packing/dates';
import type { Ymd } from './packing/types';

/**
 * "Postieľky" (Martina, 2026-12-03): the office lends cots to flats. Pure rules,
 * shared by the database checks (migration 0024 mirrors them), seed mode and the
 * screen; unit-tested.
 *
 * - The stock is CRIB_STOCK cots. One lent cot is one SET, always complete and
 *   always with its mattress (CRIB_ITEMS).
 * - A loan holds its sets from the arrival day up to the day before check-out:
 *   on the check-out day the cot is free again (check-in is at 16:00 or later on).
 * - A loan whose arrival is another loan's check-out on the same flat CONTINUES
 *   it: those cots stay in the flat, only their linen is swapped (LINEN_ITEMS).
 */
export const CRIB_STOCK = 5;

export type CribStatus = 'reported' | 'prepared' | 'on_site' | 'returned';
export const CRIB_STATUSES: readonly CribStatus[] = ['reported', 'prepared', 'on_site', 'returned'];

/** One set, in the order the office packs it; the mattress is never optional. */
export const CRIB_ITEMS = ['postielka', 'matrac', 'plachta', 'paplon', 'vankus', 'obliecky'] as const;
export type CribItem = (typeof CRIB_ITEMS)[number];
/** What a linen swap brings: no cot, no mattress. */
export const LINEN_ITEMS: readonly CribItem[] = ['plachta', 'paplon', 'vankus', 'obliecky'];

export interface CribLoan {
  id: string;
  listing_id: string;
  listing_name: string;
  arrival: Ymd;
  checkout: Ymd;
  sets: number;
  note: string | null;
  status: CribStatus;
  /** Who took it to the flat (a cleaner's name) and when ("Na byte"). */
  picked_by: string | null;
  picked_on: Ymd | null;
  /** What was missing when it came back; null = complete. */
  missing: string | null;
  author_name: string;
  created_at: string;
}

export interface CribEvent {
  id: number | string;
  loan_id: string;
  status: CribStatus | 'removed';
  actor_name: string;
  at: string;
  data: Record<string, unknown>;
}

/** The loan this one continues (same flat, arrival = its check-out), or null. */
export function previousLoan(loan: CribLoan, loans: readonly CribLoan[]): CribLoan | null {
  return loans.find((o) => o.id !== loan.id && o.listing_id === loan.listing_id && o.checkout === loan.arrival) ?? null;
}

/** The loan that continues this one, or null. */
export function nextLoan(loan: CribLoan, loans: readonly CribLoan[]): CribLoan | null {
  return loans.find((o) => o.id !== loan.id && o.listing_id === loan.listing_id && o.arrival === loan.checkout) ?? null;
}

/** Sets that stay in the flat from the previous loan: only their linen is swapped. */
export function carriedSets(loan: CribLoan, loans: readonly CribLoan[]): number {
  const prev = previousLoan(loan, loans);
  return prev ? Math.min(prev.sets, loan.sets) : 0;
}

/** Sets that come back to the office after check-out (the rest stay for the next guests). */
export function setsToReturn(loan: CribLoan, loans: readonly CribLoan[]): number {
  const next = nextLoan(loan, loans);
  return loan.sets - (next ? Math.min(loan.sets, next.sets) : 0);
}

/** What has to be ticked before "Pripravené": a whole set, or only linen when every cot stays in the flat. */
export function requiredItems(loan: CribLoan, loans: readonly CribLoan[]): readonly CribItem[] {
  return carriedSets(loan, loans) >= loan.sets ? LINEN_ITEMS : CRIB_ITEMS;
}

/** A linen swap: the guests change, the cots stay. */
export function isSwap(loan: CribLoan, loans: readonly CribLoan[]): boolean {
  return carriedSets(loan, loans) > 0;
}

/** All required items ticked (the mattress included whenever a cot goes out). */
export function itemsComplete(required: readonly CribItem[], ticked: readonly string[]): boolean {
  return required.every((i) => ticked.includes(i));
}

/** Cots a loan holds on a day: arrival .. check-out - 1, until it is back. */
export function holdsOn(loan: CribLoan, day: Ymd): number {
  if (loan.status === 'returned') return 0;
  return loan.arrival <= day && day < loan.checkout ? loan.sets : 0;
}

/**
 * Cots in use on `day` (today: also the ones whose check-out has passed and that
 * are not back yet - they are still out of the office).
 */
export function usedOn(loans: readonly CribLoan[], day: Ymd, today: Ymd): number {
  let n = 0;
  for (const l of loans) {
    n += holdsOn(l, day);
    if (day === today && l.checkout < today && l.status !== 'returned' && l.status !== 'reported') n += setsToReturn(l, loans);
  }
  return n;
}

export function freeOn(loans: readonly CribLoan[], day: Ymd, today: Ymd): number {
  return Math.max(0, CRIB_STOCK - usedOn(loans, day, today));
}

/** The first day a new loan would not fit, or null when a cot is free on every night. */
export function firstFullDay(loans: readonly CribLoan[], arrival: Ymd, checkout: Ymd, sets: number, today: Ymd): Ymd | null {
  for (let d = arrival; d < checkout; d = addDays(d, 1)) {
    if (usedOn(loans, d, today) + sets > CRIB_STOCK) return d;
  }
  return null;
}

export type NewLoanProblem = 'bad_dates' | 'bad_sets' | 'no_crib';

/** Checks a new loan before it is saved (the database runs the same checks). */
export function checkNewLoan(loans: readonly CribLoan[], arrival: Ymd, checkout: Ymd, sets: number, today: Ymd): { ok: true } | { ok: false; problem: NewLoanProblem; day?: Ymd } {
  if (!(checkout > arrival)) return { ok: false, problem: 'bad_dates' };
  if (!Number.isInteger(sets) || sets < 1 || sets > CRIB_STOCK) return { ok: false, problem: 'bad_sets' };
  const day = firstFullDay(loans, arrival, checkout, sets, today);
  return day ? { ok: false, problem: 'no_crib', day } : { ok: true };
}

/** The next step of a loan, or null at the end. */
export function nextStatus(s: CribStatus): CribStatus | null {
  const i = CRIB_STATUSES.indexOf(s);
  return i >= 0 && i < CRIB_STATUSES.length - 1 ? CRIB_STATUSES[i + 1] : null;
}

/** The step before (to undo a click), or null. */
export function prevStatus(s: CribStatus): CribStatus | null {
  const i = CRIB_STATUSES.indexOf(s);
  return i > 0 ? CRIB_STATUSES[i - 1] : null;
}

export interface CribLists {
  /** Arrivals today and tomorrow (and late ones) still to pack, linen swaps included. */
  toPrepare: CribLoan[];
  /** Reported for later days. */
  later: CribLoan[];
  /** Packed, waiting for a cleaner to take them. */
  prepared: CribLoan[];
  /** In the flats. */
  onSite: CribLoan[];
  /** Check-out today or already past, cots to bring back; `late` = the check-out has passed. */
  toReturn: { loan: CribLoan; sets: number; late: boolean }[];
  /** Came back with something missing. */
  missing: CribLoan[];
}

/** The screen's lists for `today`. */
export function cribLists(loans: readonly CribLoan[], today: Ymd): CribLists {
  const tomorrow = addDays(today, 1);
  const byArrival = (a: CribLoan, b: CribLoan) => a.arrival.localeCompare(b.arrival) || a.listing_name.localeCompare(b.listing_name, 'sk');
  const out: CribLists = { toPrepare: [], later: [], prepared: [], onSite: [], toReturn: [], missing: [] };
  for (const l of loans) {
    if (l.status === 'reported') (l.arrival <= tomorrow ? out.toPrepare : out.later).push(l);
    else if (l.status === 'prepared') out.prepared.push(l);
    else if (l.status === 'on_site') {
      const back = setsToReturn(l, loans);
      if (l.checkout <= today) {
        // everything stays for the next guests: nothing to bring back, the next loan takes over
        if (back > 0) out.toReturn.push({ loan: l, sets: back, late: l.checkout < today });
      } else out.onSite.push(l);
    } else if (l.status === 'returned' && l.missing) out.missing.push(l);
  }
  out.toPrepare.sort(byArrival);
  out.later.sort(byArrival);
  out.prepared.sort(byArrival);
  out.onSite.sort((a, b) => a.checkout.localeCompare(b.checkout) || a.listing_name.localeCompare(b.listing_name, 'sk'));
  out.toReturn.sort((a, b) => a.loan.checkout.localeCompare(b.loan.checkout) || a.loan.listing_name.localeCompare(b.loan.listing_name, 'sk'));
  out.missing.sort((a, b) => b.checkout.localeCompare(a.checkout));
  return out;
}

/** A cot for the packing card: what goes out to the flat, or what comes back from it. */
export interface CardCrib {
  loan: CribLoan;
  /** 'out': the next guests get it (pack it); 'back': the guests leave, the cleaner brings it back. */
  kind: 'out' | 'back';
  /** New sets going out: cot + mattress + linen. */
  full: number;
  /** Sets already in the flat: linen only. */
  swap: number;
  /** Sets to bring back to the office ('back'). */
  back: number;
}

/**
 * The cots a flat's packing card shows (Martina, 2026-12-03: the same as the
 * "Postieľky" screen): loans of that flat arriving on the card's day or on the next
 * guests' check-in day, and loans checking out on the card's day (bring back).
 * Not removed, not back yet.
 */
export function cribsForCard(loans: readonly CribLoan[], listingId: string, cardDate: Ymd, nextArrival: Ymd | null): CardCrib[] {
  const out: CardCrib[] = [];
  for (const l of loans) {
    if (l.listing_id !== listingId) continue;
    if (l.status !== 'returned' && l.checkout === cardDate) {
      const back = setsToReturn(l, loans);
      if (back > 0) out.push({ loan: l, kind: 'back', full: 0, swap: 0, back });
    }
    if (l.status !== 'returned' && (l.arrival === cardDate || (nextArrival !== null && l.arrival === nextArrival))) {
      const swap = carriedSets(l, loans);
      out.push({ loan: l, kind: 'out', full: l.sets - swap, swap, back: 0 });
    }
  }
  return out;
}
