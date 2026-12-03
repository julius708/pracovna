'use server';

import { revalidatePath } from 'next/cache';
import { BASE } from '@/lib/base';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isTransientAuthError, loginErrorKey } from '@/db/auth-errors';
import type { MemoryRepo } from '@/db/memory-repo';
import { createServerSupabase } from '@/db/server';
import { env } from '@/env';
import { createLogger } from '@/guesty/log';
import { todayInTz } from '@/core/packing';
import { createRepoFromEnv } from '@/sync/context';
import { pushEarlyArrivals } from '@/sync/push';
import { loadBoard, type BoardData } from './board';
import {
  memoryAddBoardNote,
  memoryAddBoardReply,
  memoryAddCleaningReply,
  memoryAddCleaningRequest,
  memoryAddDelivery,
  memoryAddEarlyArrival,
  memoryAddEarlyDeparture,
  memoryCheck,
  memoryEditBoardNote,
  memoryNote,
  memoryPack,
  memoryRemoveBoardNote,
  memoryRemoveCleaningRequest,
  memoryEditCleaningRequest,
  memoryRemoveDelivery,
  memoryRemoveEarlyArrival,
  memoryRemoveEarlyDeparture,
  memorySetCleaningDone,
  memorySetDelivered,
  memoryUnpack,
  type StaffResult,
} from './memory-staff';
import { memoryAddCribLoan, memoryRemoveCribLoan, memorySetCribStatus } from './memory-cribs';
import { DEV_ROLE_COOKIE, devLoginAllowed, getViewer, supabaseConfigured } from './viewer';

export interface ActionResult extends StaffResult {
  error?: 'unauthorized' | 'failed' | 'not_found';
}

async function withViewer<T>(fn: (viewer: NonNullable<Awaited<ReturnType<typeof getViewer>>>) => Promise<T>): Promise<T | ActionResult> {
  const viewer = await getViewer();
  if (!viewer || !viewer.active) return { ok: false, error: 'unauthorized' };
  return fn(viewer);
}

async function rpc(name: string, args: Record<string, unknown>): Promise<ActionResult> {
  const db = await createServerSupabase();
  if (!db) return { ok: false, error: 'failed' };
  const { data, error } = await db.rpc(name, args);
  if (error) {
    if (error.code === '42501') return { ok: false, error: 'unauthorized' };
    if (error.code === 'P0002') return { ok: false, error: 'not_found' };
    return { ok: false, error: 'failed' };
  }
  return (data ?? { ok: true }) as ActionResult;
}

function memoryRepo(): MemoryRepo {
  return createRepoFromEnv(env()).repo as MemoryRepo;
}

export async function packAction(packageId: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('pack_package', { p_id: packageId, p_action_id: actionId });
    return memoryPack(memoryRepo(), viewer, packageId, actionId);
  });
}

export async function unpackAction(packageId: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('unpack_package', { p_id: packageId, p_action_id: actionId });
    return memoryUnpack(memoryRepo(), viewer, packageId, actionId);
  });
}

export async function noteAction(packageId: string, note: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('set_note', { p_id: packageId, p_note: note, p_action_id: actionId });
    return memoryNote(memoryRepo(), viewer, packageId, note, actionId);
  });
}

export async function checkAction(packageId: string, item: string, checked: boolean, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('toggle_check', { p_id: packageId, p_item: item, p_checked: checked, p_action_id: actionId });
    return memoryCheck(memoryRepo(), viewer, packageId, item, checked, actionId);
  });
}

/** Fresh board data for the live-update refetch. */
/** "Dôležité info": adds a note for one board day under the viewer's name. */
export async function addBoardNoteAction(text: string, date: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('add_board_note', { p_text: text, p_date: date, p_action_id: actionId });
    return memoryAddBoardNote(memoryRepo(), viewer, text, date, actionId);
  });
}

/** "Dôležité info": a reply under a note, on the note's day, under the viewer's name. */
export async function addBoardReplyAction(parentId: string, text: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('add_board_reply', { p_parent: parentId, p_text: text, p_action_id: actionId });
    return memoryAddBoardReply(memoryRepo(), viewer, parentId, text, actionId);
  });
}

/** Rewrites a notice-board note (author only). */
export async function editBoardNoteAction(id: string, text: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('edit_board_note', { p_id: id, p_text: text, p_action_id: actionId });
    return memoryEditBoardNote(memoryRepo(), viewer, id, text);
  });
}

/** Removes a notice-board note (author or admin). */
export async function removeBoardNoteAction(id: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('remove_board_note', { p_id: id, p_action_id: actionId });
    return memoryRemoveBoardNote(memoryRepo(), viewer, id);
  });
}

/**
 * "Skoré príchody" (typed in since 2026-10-19): records a guest arriving at
 * `arrival` ("HH:MM") on `date` at the flat, under the viewer's name; the other
 * people's devices get a notification.
 */
export async function addEarlyArrivalAction(listingId: string, date: string, arrival: string, note: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    const res: ActionResult = supabaseConfigured()
      ? await rpc('add_early_arrival', { p_listing_id: listingId, p_date: date, p_arrival: arrival, p_note: note, p_action_id: actionId })
      : await memoryAddEarlyArrival(memoryRepo(), viewer, listingId, date, arrival, note, actionId);
    if (res.ok && !res.replayed) await notifyEarlyArrival(viewer.id, viewer.name, listingId, date, arrival);
    return res;
  });
}

/** Removes an early-arrival entry (author or admin). */
export async function removeEarlyArrivalAction(id: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('remove_early_arrival', { p_id: id, p_action_id: actionId });
    return memoryRemoveEarlyArrival(memoryRepo(), viewer, id);
  });
}

/** "Skoré odchody" (Martina, 2026-10-22): guests leaving the flat at `departure` ("HH:MM") on `date`; no push. */
export async function addEarlyDepartureAction(listingId: string, date: string, departure: string, note: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('add_early_departure', { p_listing_id: listingId, p_date: date, p_departure: departure, p_note: note, p_action_id: actionId });
    return memoryAddEarlyDeparture(memoryRepo(), viewer, listingId, date, departure, note, actionId);
  });
}

/** Removes an early-departure entry (author or admin). */
export async function removeEarlyDepartureAction(id: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('remove_early_departure', { p_id: id, p_action_id: actionId });
    return memoryRemoveEarlyDeparture(memoryRepo(), viewer, id);
  });
}

/** "Info pre upratovačov" (Martina, 2026-10-30): a message for the cleaners on `date`, optionally about one flat. */
export async function addCleaningRequestAction(date: string, listingId: string | null, text: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('add_cleaning_request', { p_date: date, p_listing_id: listingId, p_text: text, p_action_id: actionId });
    return memoryAddCleaningRequest(memoryRepo(), viewer, date, listingId, text, actionId);
  });
}

/** A reply under a message for the cleaners. */
export async function addCleaningReplyAction(parentId: string, text: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('add_cleaning_reply', { p_parent: parentId, p_text: text, p_action_id: actionId });
    return memoryAddCleaningReply(memoryRepo(), viewer, parentId, text, actionId);
  });
}

/** Ticks a message for the cleaners as done (or takes the tick back). */
export async function setCleaningDoneAction(id: string, done: boolean): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('set_cleaning_request_done', { p_id: id, p_done: done });
    return memorySetCleaningDone(memoryRepo(), viewer, id, done);
  });
}

/** Removes a message or reply for the cleaners (author or app admin). */
/** Edits a message or reply in "Info pre upratovačov" (its author only). */
export async function editCleaningRequestAction(id: string, text: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('edit_cleaning_request', { p_id: id, p_text: text });
    return memoryEditCleaningRequest(memoryRepo(), viewer, id, text);
  });
}

export async function removeCleaningRequestAction(id: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('remove_cleaning_request', { p_id: id });
    return memoryRemoveCleaningRequest(memoryRepo(), viewer, id);
  });
}

/** "Pre Angeliku" (Martina, 2026-11-09): items to bring to a flat on `date`. */
export async function addDeliveryAction(date: string, listingId: string, text: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('add_delivery_request', { p_date: date, p_listing_id: listingId, p_text: text, p_action_id: actionId });
    return memoryAddDelivery(memoryRepo(), viewer, date, listingId, text, actionId);
  });
}

/** Ticks "Dodané" (or takes it back); the tick feeds "Vyúčtovanie". */
export async function setDeliveredAction(id: string, done: boolean): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('set_delivery_done', { p_id: id, p_done: done });
    return memorySetDelivered(memoryRepo(), viewer, id, done);
  });
}

/** Removes a "Pre Angeliku" request (author or admin). */
export async function removeDeliveryAction(id: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('remove_delivery_request', { p_id: id });
    return memoryRemoveDelivery(memoryRepo(), viewer, id);
  });
}

/** The push for a new early arrival; a failure is logged and never fails the saved entry. */
async function notifyEarlyArrival(userId: string, userName: string, listingId: string, date: string, arrival: string): Promise<void> {
  const log = createLogger({ level: env().LOG_LEVEL });
  try {
    const { repo } = createRepoFromEnv(env());
    const listing = (await repo.getListings()).find((l) => l.guesty_id === listingId);
    const row = { listing_id: listingId, listing_name: listing?.name ?? listingId, date, arrival, note: '', author_name: userName, source: 'manual', reservation_id: null };
    await pushEarlyArrivals(repo, [row], todayInTz(new Date()), log, undefined, userId);
  } catch (e) {
    log.warn('push.early_arrival_failed', { error: String(e) });
  }
}

export async function refreshBoard(): Promise<BoardData | null> {
  const viewer = await getViewer();
  if (!viewer || !viewer.active) return null;
  return loadBoard(viewer);
}

export async function loginAction(_prev: { error: string | null }, formData: FormData): Promise<{ error: string | null }> {
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  const db = await createServerSupabase();
  if (!db) return { error: 'offline' };
  const { data, error } = await db.auth.signInWithPassword({ email, password });
  if (error) return { error: loginErrorKey(error) };
  // a deactivated account gets no session (RLS lets every user read their own profile row)
  if (data.user) {
    const { data: profile } = await db.from('profiles').select('active').eq('id', data.user.id).maybeSingle();
    if (profile && !(profile as { active: boolean }).active) {
      await db.auth.signOut();
      return { error: 'deactivated' };
    }
  }
  redirect('/');
}

/** Public origin for links in e-mails: APP_URL, else the request's own origin. */
async function requestOrigin(): Promise<string> {
  const configured = env().APP_URL;
  if (configured) return configured.replace(/\/$/, '');
  const h = await headers();
  const origin = h.get('origin');
  if (origin) return origin;
  const host = h.get('x-forwarded-host') ?? h.get('host');
  return host ? `${h.get('x-forwarded-proto') ?? 'https'}://${host}` : '';
}

export interface ForgotState {
  sent: boolean;
  error: 'email' | 'tooMany' | 'offline' | 'failed' | null;
}

/** Supabase answers these when the project cannot send e-mail at all or the address is malformed. */
const SEND_CONFIG_ERRORS = new Set(['email_address_not_authorized', 'email_provider_disabled', 'smtp_error', 'email_address_invalid', 'validation_failed']);

/**
 * "Zabudnuté heslo": asks Supabase to e-mail a recovery link that lands on
 * /auth/callback and then /nove-heslo. Whether the e-mail exists is never
 * revealed: unknown addresses get the same "sent" answer, and the per-address
 * send limit (which only an existing account can hit) is reported as sent too,
 * because a link really was sent a moment earlier.
 */
export async function forgotPasswordAction(_prev: ForgotState, formData: FormData): Promise<ForgotState> {
  const email = String(formData.get('email') ?? '').trim();
  if (!email) return { sent: false, error: 'email' };
  const db = await createServerSupabase();
  if (!db) return { sent: false, error: 'offline' };
  const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: `${await requestOrigin()}${BASE}/auth/callback?next=/nove-heslo` });
  if (!error) return { sent: true, error: null };
  createLogger({ level: env().LOG_LEVEL, bindings: { job: 'auth' } }).warn('auth.recover.failed', { code: error.code ?? null, status: error.status ?? null });
  if (error.code === 'over_email_send_rate_limit') return { sent: true, error: null };
  if (error.status === 429 || error.code === 'over_request_rate_limit') return { sent: false, error: 'tooMany' };
  if (isTransientAuthError(error)) return { sent: false, error: 'offline' };
  if (SEND_CONFIG_ERRORS.has(error.code ?? '')) return { sent: false, error: 'failed' };
  return { sent: true, error: null };
}

export async function devLoginAction(role: 'admin' | 'staff'): Promise<void> {
  if (!devLoginAllowed()) redirect('/login');
  (await cookies()).set(DEV_ROLE_COOKIE, role, { httpOnly: true, sameSite: 'lax', path: '/' });
  redirect('/');
}

export async function logoutAction(): Promise<void> {
  if (supabaseConfigured()) {
    const db = await createServerSupabase();
    await db?.auth.signOut();
  } else {
    (await cookies()).delete(DEV_ROLE_COOKIE);
  }
  revalidatePath('/');
  redirect('/login');
}

/** "Postieľky" (migration 0024): report a loan; refused when a cot is missing on some night. */
export async function addCribLoanAction(listingId: string, arrival: string, checkout: string, sets: number, note: string, actionId: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('add_crib_loan', { p_listing_id: listingId, p_arrival: arrival, p_checkout: checkout, p_sets: sets, p_note: note, p_action_id: actionId });
    return memoryAddCribLoan(memoryRepo(), viewer, listingId, arrival, checkout, sets, note, actionId);
  });
}

/** "Postieľky": one step forward (with the ticked items, the cleaner, what is missing) or one step back. */
export async function setCribStatusAction(id: string, status: string, items: string[], pickedBy: string, pickedOn: string | null, missing: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('set_crib_status', { p_id: id, p_status: status, p_items: items, p_picked_by: pickedBy, p_picked_on: pickedOn, p_missing: missing });
    return memorySetCribStatus(memoryRepo(), viewer, id, status, items, pickedBy, pickedOn, missing);
  });
}

/** "Postieľky": remove a loan reported by mistake. */
export async function removeCribLoanAction(id: string): Promise<ActionResult> {
  return withViewer(async (viewer) => {
    if (supabaseConfigured()) return rpc('remove_crib_loan', { p_id: id });
    return memoryRemoveCribLoan(memoryRepo(), viewer, id);
  });
}
