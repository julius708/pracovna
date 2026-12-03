import { randomUUID } from 'node:crypto';
import { checkNewLoan, CRIB_STATUSES, itemsComplete, requiredItems, type CribStatus } from '@/core/cribs';
import { isYmd, todayInTz, addDays } from '@/core/packing';
import type { MemoryRepo } from '@/db/memory-repo';
import type { StaffResult } from './memory-staff';
import type { Viewer } from './viewer';

/**
 * Seed mode's "Postieľky" (migration 0024 as in Postgres): every active user
 * reports a loan and moves it a step forward or back; the same checks as the RPCs.
 */
const live = (repo: MemoryRepo) => repo.cribLoans.filter((l) => !l.removed_at);

function event(repo: MemoryRepo, viewer: Viewer, loanId: string, status: CribStatus | 'removed', data: Record<string, unknown> = {}) {
  repo.cribEvents.push({ id: repo.cribEvents.length + 1, loan_id: loanId, status, actor_name: viewer.name, at: repo.now().toISOString(), data });
}

export async function memoryAddCribLoan(repo: MemoryRepo, viewer: Viewer, listingId: string, arrival: string, checkout: string, sets: number, note: string, actionId: string | null): Promise<StaffResult> {
  const existing = actionId ? repo.cribLoans.find((l) => l.client_action_id === actionId) : undefined;
  if (existing) return { ok: true, replayed: true, id: existing.id };
  const today = todayInTz(repo.now());
  if (!isYmd(arrival) || !isYmd(checkout) || arrival < addDays(today, -30) || checkout > addDays(today, 400)) return { ok: false, status: 'bad_dates' };
  const l = repo.listings.get(listingId);
  const check = checkNewLoan(live(repo), arrival, checkout, sets, today);
  if (!check.ok && check.problem !== 'no_crib') return { ok: false, status: check.problem };
  if (!l || !l.in_scope) return { ok: false, status: 'bad_listing' };
  if (!check.ok) return { ok: false, status: 'no_crib', day: check.day };
  const clean = note.trim().slice(0, 500);
  const row = {
    id: randomUUID(),
    listing_id: listingId,
    listing_name: l.name,
    arrival,
    checkout,
    sets,
    note: clean || null,
    status: 'reported' as const,
    picked_by: null,
    picked_on: null,
    missing: null,
    author_name: viewer.name,
    created_at: repo.now().toISOString(),
    removed_at: null,
    client_action_id: actionId,
  };
  repo.cribLoans.push(row);
  event(repo, viewer, row.id, 'reported', { sets, arrival, checkout });
  return { ok: true, id: row.id };
}

export async function memorySetCribStatus(repo: MemoryRepo, viewer: Viewer, id: string, status: string, items: string[], pickedBy: string, pickedOn: string | null, missing: string): Promise<StaffResult> {
  const row = live(repo).find((l) => l.id === id);
  if (!row) throw new Error('loan not found');
  const cur = CRIB_STATUSES.indexOf(row.status);
  const nxt = CRIB_STATUSES.indexOf(status as CribStatus);
  if (nxt < 0) return { ok: false, status: 'bad_status' };
  if (nxt === cur) return { ok: true, replayed: true };
  if (Math.abs(nxt - cur) !== 1) return { ok: false, status: 'bad_step' };
  const who = pickedBy.trim().slice(0, 80);
  const miss = missing.trim().slice(0, 500);
  if (nxt > cur) {
    if (status === 'prepared' && !itemsComplete(requiredItems(row, live(repo)), items)) return { ok: false, status: 'items_missing' };
    if (status === 'on_site') {
      if (!who) return { ok: false, status: 'who_missing' };
      row.picked_by = who;
      row.picked_on = pickedOn && isYmd(pickedOn) ? pickedOn : todayInTz(repo.now());
    }
    if (status === 'returned') row.missing = miss || null;
  } else {
    if (status === 'reported' || status === 'prepared') {
      row.picked_by = null;
      row.picked_on = null;
    }
    row.missing = null;
  }
  row.status = status as CribStatus;
  event(repo, viewer, id, row.status, { back: nxt < cur, items, picked_by: who || undefined, missing: miss || undefined });
  return { ok: true };
}

export async function memoryRemoveCribLoan(repo: MemoryRepo, viewer: Viewer, id: string): Promise<StaffResult> {
  const row = repo.cribLoans.find((l) => l.id === id);
  if (!row) throw new Error('loan not found');
  if (row.removed_at) return { ok: true, replayed: true };
  row.removed_at = repo.now().toISOString();
  event(repo, viewer, id, 'removed');
  return { ok: true };
}
