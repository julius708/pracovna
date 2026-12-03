import 'server-only';
import type { CribEvent, CribLoan } from '@/core/cribs';
import { addDays, todayInTz, type Ymd } from '@/core/packing';
import type { MemoryRepo } from '@/db/memory-repo';
import { createServerSupabase } from '@/db/server';
import { env } from '@/env';
import { createRepoFromEnv } from '@/sync/context';
import { supabaseConfigured } from './viewer';

/** Returned loans stay on the screen (history, "chýba") this many days after check-out. */
export const CRIB_KEEP_DAYS = 30;

export interface CribData {
  today: Ymd;
  /** Loans not removed: everything still open, and the ones back within CRIB_KEEP_DAYS. */
  loans: CribLoan[];
  /** Their history, oldest first. */
  events: CribEvent[];
  /** The flats to pick from (in scope, by name). */
  listings: { id: string; name: string }[];
}

const LOAN_COLUMNS = 'id, listing_id, listing_name, arrival, checkout, sets, note, status, picked_by, picked_on, missing, author_name, created_at';
const day = (d: unknown) => String(d).slice(0, 10);

/** "Postieľky" (migration 0024), read with the viewer's rights. */
export async function loadCribs(): Promise<CribData> {
  const today = todayInTz(new Date());
  const since = addDays(today, -CRIB_KEEP_DAYS);
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'sk');
  if (supabaseConfigured(env())) {
    const db = await createServerSupabase();
    if (!db) throw new Error('Supabase client unavailable');
    const [ln, ls] = await Promise.all([
      db.from('crib_loans').select(LOAN_COLUMNS).or(`status.neq.returned,checkout.gte.${since}`).order('arrival'),
      db.from('listings').select('guesty_id, name').eq('in_scope', true),
    ]);
    if (ln.error) throw new Error(`crib_loans: ${ln.error.message}`);
    const loans = ((ln.data ?? []) as CribLoan[]).map((l) => ({ ...l, arrival: day(l.arrival), checkout: day(l.checkout), picked_on: l.picked_on ? day(l.picked_on) : null }));
    let events: CribEvent[] = [];
    if (loans.length) {
      const ev = await db.from('crib_loan_events').select('id, loan_id, status, actor_name, at, data').in('loan_id', loans.map((l) => l.id)).order('at');
      if (ev.error) throw new Error(`crib_loan_events: ${ev.error.message}`);
      events = (ev.data ?? []) as CribEvent[];
    }
    const listings = ((ls.data ?? []) as { guesty_id: string; name: string }[]).map((l) => ({ id: l.guesty_id, name: l.name })).sort(byName);
    return { today, loans, events, listings };
  }
  const repo = createRepoFromEnv(env()).repo as MemoryRepo;
  const loans = repo.cribLoans
    .filter((l) => !l.removed_at && (l.status !== 'returned' || l.checkout >= since))
    .map((l): CribLoan => ({ id: l.id, listing_id: l.listing_id, listing_name: l.listing_name, arrival: l.arrival, checkout: l.checkout, sets: l.sets, note: l.note, status: l.status, picked_by: l.picked_by, picked_on: l.picked_on, missing: l.missing, author_name: l.author_name, created_at: l.created_at }))
    .sort((a, b) => a.arrival.localeCompare(b.arrival));
  const ids = new Set(loans.map((l) => l.id));
  const listings = (await repo.getListings()).filter((l) => l.in_scope).map((l) => ({ id: l.guesty_id, name: l.name })).sort(byName);
  return { today, loans, events: repo.cribEvents.filter((e) => ids.has(e.loan_id)), listings };
}

export interface CribHistory {
  /** Every loan that touched the month (arrival before its end, check-out on or after its start), newest arrival first. */
  loans: CribLoan[];
  events: CribEvent[];
  /** Flats that had a cot in the month, for the filter. */
  flats: { id: string; name: string }[];
}

/** "História postieliek" (Martina, 2026-12-03): where the cots went in a month; nothing is ever deleted. */
export async function loadCribHistory(from: Ymd, to: Ymd, listingId?: string): Promise<CribHistory> {
  let loans: CribLoan[];
  let events: CribEvent[] = [];
  if (supabaseConfigured(env())) {
    const db = await createServerSupabase();
    if (!db) throw new Error('Supabase client unavailable');
    const ln = await db.from('crib_loans').select(LOAN_COLUMNS).lt('arrival', to).gte('checkout', from).order('arrival', { ascending: false });
    if (ln.error) throw new Error(`crib_loans: ${ln.error.message}`);
    loans = ((ln.data ?? []) as CribLoan[]).map((l) => ({ ...l, arrival: day(l.arrival), checkout: day(l.checkout), picked_on: l.picked_on ? day(l.picked_on) : null }));
    const ids = loans.filter((l) => !listingId || l.listing_id === listingId).map((l) => l.id);
    if (ids.length) {
      const ev = await db.from('crib_loan_events').select('id, loan_id, status, actor_name, at, data').in('loan_id', ids).order('at');
      if (ev.error) throw new Error(`crib_loan_events: ${ev.error.message}`);
      events = (ev.data ?? []) as CribEvent[];
    }
  } else {
    const repo = createRepoFromEnv(env()).repo as MemoryRepo;
    loans = repo.cribLoans
      .filter((l) => !l.removed_at && l.arrival < to && l.checkout >= from)
      .map((l): CribLoan => ({ id: l.id, listing_id: l.listing_id, listing_name: l.listing_name, arrival: l.arrival, checkout: l.checkout, sets: l.sets, note: l.note, status: l.status, picked_by: l.picked_by, picked_on: l.picked_on, missing: l.missing, author_name: l.author_name, created_at: l.created_at }))
      .sort((a, b) => b.arrival.localeCompare(a.arrival));
    const ids = new Set(loans.map((l) => l.id));
    events = repo.cribEvents.filter((e) => ids.has(e.loan_id));
  }
  const flats = [...new Map(loans.map((l) => [l.listing_id, { id: l.listing_id, name: l.listing_name }])).values()].sort((a, b) => a.name.localeCompare(b.name, 'sk'));
  return { loans: listingId ? loans.filter((l) => l.listing_id === listingId) : loans, events, flats };
}
