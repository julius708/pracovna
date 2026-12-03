/**
 * "Postieľky" (Martina, 2026-12-03): 5 cots, a loan holds them from arrival to the
 * day before check-out, the mattress is never optional, a loan continuing another
 * on the same flat is a linen swap.
 */
import { describe, expect, it } from 'vitest';
import {
  CRIB_ITEMS,
  LINEN_ITEMS,
  carriedSets,
  checkNewLoan,
  cribLists,
  freeOn,
  itemsComplete,
  nextStatus,
  prevStatus,
  requiredItems,
  setsToReturn,
  usedOn,
  cribsForCard,
  type CribLoan,
} from '@/core/cribs';

const TODAY = '2026-12-03';
let n = 0;
const loan = (listing: string, arrival: string, checkout: string, sets = 1, over: Partial<CribLoan> = {}): CribLoan => ({
  id: `l${++n}`,
  listing_id: listing,
  listing_name: listing,
  arrival,
  checkout,
  sets,
  note: null,
  status: 'reported',
  picked_by: null,
  picked_on: null,
  missing: null,
  author_name: 'Zuzka',
  created_at: '2026-12-01T10:00:00Z',
  ...over,
});

describe('free cots', () => {
  it('a loan holds its cots from arrival to the day before check-out; the check-out day is free', () => {
    const loans = [loan('A', '2026-12-03', '2026-12-06', 2)];
    expect(['2026-12-02', '2026-12-03', '2026-12-05', '2026-12-06'].map((d) => usedOn(loans, d, TODAY))).toEqual([0, 2, 2, 0]);
    expect(freeOn(loans, TODAY, TODAY)).toBe(3);
  });

  it('a returned loan frees its cots; a cot past check-out and not back still counts today', () => {
    const back = loan('A', '2026-12-01', '2026-12-05', 1, { status: 'returned' });
    const late = loan('B', '2026-11-28', '2026-12-02', 2, { status: 'on_site' });
    expect(usedOn([back, late], TODAY, TODAY)).toBe(2);
    expect(usedOn([back, late], '2026-12-04', TODAY)).toBe(0);
  });

  it('a new loan is refused on the first night without a free cot (max 5 at once)', () => {
    const loans = [loan('A', '2026-12-03', '2026-12-08', 3), loan('B', '2026-12-05', '2026-12-07', 1)];
    expect(checkNewLoan(loans, '2026-12-04', '2026-12-06', 1, TODAY)).toEqual({ ok: true });
    expect(checkNewLoan(loans, '2026-12-04', '2026-12-06', 2, TODAY)).toEqual({ ok: false, problem: 'no_crib', day: '2026-12-05' });
    // check-in on another flat's check-out day: that cot is free again
    expect(checkNewLoan(loans, '2026-12-08', '2026-12-10', 5, TODAY)).toEqual({ ok: true });
    expect(checkNewLoan(loans, '2026-12-08', '2026-12-08', 1, TODAY)).toEqual({ ok: false, problem: 'bad_dates' });
    expect(checkNewLoan(loans, '2026-12-08', '2026-12-09', 6, TODAY)).toEqual({ ok: false, problem: 'bad_sets' });
  });
});

describe('the set: always with the mattress', () => {
  it('a new cot needs all six items, the mattress included', () => {
    const l = loan('A', '2026-12-03', '2026-12-06');
    expect(requiredItems(l, [l])).toEqual(CRIB_ITEMS);
    expect(itemsComplete(requiredItems(l, [l]), ['postielka', 'plachta', 'paplon', 'vankus', 'obliecky'])).toBe(false);
    expect(itemsComplete(requiredItems(l, [l]), [...CRIB_ITEMS])).toBe(true);
  });

  it('steps go one at a time, forward or back', () => {
    expect([nextStatus('reported'), nextStatus('prepared'), nextStatus('on_site'), nextStatus('returned')]).toEqual(['prepared', 'on_site', 'returned', null]);
    expect([prevStatus('reported'), prevStatus('returned')]).toEqual([null, 'on_site']);
  });
});

describe('linen swap: the cot stays for the next guests', () => {
  const first = loan('A', '2026-12-01', '2026-12-04', 1, { status: 'on_site' });
  const next = loan('A', '2026-12-04', '2026-12-08', 1);
  const all = [first, next];

  it('the next loan only needs linen, no cot and no mattress; the first brings nothing back', () => {
    expect(carriedSets(next, all)).toBe(1);
    expect(requiredItems(next, all)).toEqual(LINEN_ITEMS);
    expect(setsToReturn(first, all)).toBe(0);
  });

  it('the swap does not count the cot twice', () => {
    expect(usedOn(all, '2026-12-04', TODAY)).toBe(1);
    expect(usedOn(all, '2026-12-03', TODAY)).toBe(1);
  });

  it('more sets than before: the extra ones go out complete', () => {
    const bigger = loan('A', '2026-12-04', '2026-12-08', 2);
    expect(carriedSets(bigger, [first, bigger])).toBe(1);
    expect(requiredItems(bigger, [first, bigger])).toEqual(CRIB_ITEMS);
  });

  it('fewer sets than before: the rest comes back after check-out', () => {
    const big = loan('B', '2026-12-01', '2026-12-04', 2, { status: 'on_site' });
    const small = loan('B', '2026-12-04', '2026-12-06', 1);
    expect(setsToReturn(big, [big, small])).toBe(1);
  });

  it('another flat is not a swap', () => {
    const other = loan('C', '2026-12-04', '2026-12-06', 1);
    expect(carriedSets(other, [first, other])).toBe(0);
  });
});

describe('the screen lists', () => {
  it('sorts the loans into the steps; check-out passed without return is late', () => {
    const toPrep = loan('Prep', '2026-12-04', '2026-12-06');
    const later = loan('Later', '2026-12-10', '2026-12-12');
    const prepared = loan('Ready', '2026-12-03', '2026-12-05', 1, { status: 'prepared' });
    const there = loan('There', '2026-12-01', '2026-12-09', 1, { status: 'on_site' });
    const today = loan('Out', '2026-11-30', '2026-12-03', 1, { status: 'on_site' });
    const late = loan('Late', '2026-11-28', '2026-12-01', 1, { status: 'on_site' });
    const missing = loan('Miss', '2026-11-25', '2026-11-28', 1, { status: 'returned', missing: 'vankúš' });
    const done = loan('Done', '2026-11-25', '2026-11-28', 1, { status: 'returned' });
    const l = cribLists([toPrep, later, prepared, there, today, late, missing, done], TODAY);
    expect(l.toPrepare.map((x) => x.listing_id)).toEqual(['Prep']);
    expect(l.later.map((x) => x.listing_id)).toEqual(['Later']);
    expect(l.prepared.map((x) => x.listing_id)).toEqual(['Ready']);
    expect(l.onSite.map((x) => x.listing_id)).toEqual(['There']);
    expect(l.toReturn.map((x) => [x.loan.listing_id, x.late])).toEqual([
      ['Late', true],
      ['Out', false],
    ]);
    expect(l.missing.map((x) => x.listing_id)).toEqual(['Miss']);
  });

  it('a cot that stays for the next guests is not on the bring-back list; the swap is to prepare', () => {
    const first = loan('A', '2026-12-01', '2026-12-03', 1, { status: 'on_site' });
    const next = loan('A', '2026-12-03', '2026-12-07', 1);
    const l = cribLists([first, next], TODAY);
    expect(l.toReturn).toEqual([]);
    expect(l.toPrepare.map((x) => x.id)).toEqual([next.id]);
  });
});

describe('the flat\'s packing card shows its cots (Martina, 2026-12-03)', () => {
  it('next guests on the check-out day: 1 cot stays (linen swap), 1 more goes out complete, nothing comes back', () => {
    const out = loan('F', '2026-12-05', '2026-12-08', 2);
    const back = loan('F', '2026-11-30', '2026-12-05', 1, { status: 'on_site', picked_by: 'Max' });
    const other = loan('G', '2026-12-05', '2026-12-08', 1);
    expect(cribsForCard([out, back, other], 'F', '2026-12-05', '2026-12-05').map((c) => [c.kind, c.loan.id, c.full, c.swap, c.back])).toEqual([['out', out.id, 1, 1, 0]]);
  });

  it('nothing to bring back when the cot stays; next guests later than the card day still show', () => {
    const first = loan('H', '2026-11-30', '2026-12-05', 1, { status: 'on_site' });
    const later = loan('K', '2026-12-09', '2026-12-12', 1);
    const leaving = loan('K', '2026-12-01', '2026-12-05', 1, { status: 'on_site' });
    expect(cribsForCard([first], 'H', '2026-12-05', null).map((c) => [c.kind, c.back])).toEqual([['back', 1]]);
    expect(cribsForCard([later, leaving], 'K', '2026-12-05', '2026-12-09').map((c) => [c.kind, c.loan.id])).toEqual([
      ['out', later.id],
      ['back', leaving.id],
    ]);
    expect(cribsForCard([later], 'K', '2026-12-05', null)).toEqual([]);
  });
});
