'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BASE } from '@/lib/base';
import { addBoardNoteAction, addBoardReplyAction, addCleaningReplyAction, addCleaningRequestAction, addDeliveryAction, removeDeliveryAction, setDeliveredAction, addEarlyArrivalAction, addEarlyDepartureAction, checkAction, editBoardNoteAction, noteAction, packAction, removeBoardNoteAction, removeCleaningRequestAction, editCleaningRequestAction, removeEarlyArrivalAction, setCleaningDoneAction, removeEarlyDepartureAction, unpackAction, type ActionResult } from '@/app/_lib/actions';
import type { BoardData, BoardNote, BoardPackage, EarlyArrival, EarlyDeparture } from '@/app/_lib/board';
import { cleaningInfoFlats, type CleaningRequest } from '@/app/_lib/cleaning';
import type { DeliveryRequest } from '@/app/_lib/delivery';
import type { Viewer } from '@/app/_lib/viewer';
import { addDays, formatDM, type PackingResult } from '@/core/packing';
import { cribsForCard } from '@/core/cribs';
import { CribReturnReminder } from './CribReturnReminder';
import { CLEANING_AHEAD_DAYS, NOTE_AHEAD_DAYS } from '@/app/_lib/ahead';
import { dayLabel, dayWord, packedOf, sk } from '@/core/i18n/sk';
import { useRouter } from 'next/navigation';
import { newActionId } from './action-id';
import { isRecoveryHash } from './recovery';
import { angelikaNumbers, applyCleaner, arrivalFor, arrivalNotices, boardNotices, cleanerOptions, cleanedFor, counts, dayJobs, FILTER_KEYS, noteNotices, departureFor, extraNoteLine, sortArrivals, sortDepartures, summaryLines, visibleJobs, type Filter } from './board-model';
import { CleaningInfo } from './CleaningInfo';
import { DeliveryRequests } from './DeliveryRequests';
import { EarlyArrivals } from './EarlyArrivals';
import { EarlyDepartures } from './EarlyDepartures';
import { Header } from './Header';
import { NoticeBoard } from './NoticeBoard';
import { PackageCard, type CardHandlers } from './PackageCard';
import { Summary } from './Summary';
import { useLiveBoard } from './useLiveBoard';

const AV = `${BASE}/assets/angelika.jpg`;
const CHEER_MS = 3500;
const NOTICE_MS = 7000;
/** How long a package this device changed itself is exempt from "someone else changed it" notices. */
const OWN_CHANGE_MS = 15_000;

function readStored(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode: ignore
  }
}

export function Board({ initial, viewer }: { initial: BoardData; viewer: Viewer }) {
  const { data, setData, refresh, connected, track } = useLiveBoard(initial);
  const [sel, setSel] = useState(0);
  // default "Všetko": packed cards stay in place (green, sorted after the open ones) across reloads and devices;
  // the chosen filter is remembered per device below
  const [filter, setFilter] = useState<Filter>('all');
  const [cleaner, setCleaner] = useState('');
  const [keep, setKeep] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<Set<string>>(() => new Set());
  const [cheer, setCheer] = useState<{ id: string; msg: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [notices, setNotices] = useState<{ id: number; text: string }[]>([]);
  // seeded from the server's instant so the hydrated header matches the SSR markup
  const [now, setNow] = useState(() => new Date(initial.loadedAt));
  const cheerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevPackages = useRef(initial.packages);
  const prevNotes = useRef(initial.notes);
  const prevArrivals = useRef(initial.arrivals);
  const [noteBusy, setNoteBusy] = useState(false);
  const [arrivalBusy, setArrivalBusy] = useState(false);
  const [departureBusy, setDepartureBusy] = useState(false);
  const [cleaningBusy, setCleaningBusy] = useState(false);
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  /** Early arrivals this device removed itself: no "odstránený" notice for them. */
  const ownArrivalIds = useRef(new Set<string>());
  const ownChanges = useRef(new Map<string, number>());
  const noticeSeq = useRef(0);
  const router = useRouter();
  const dates = data.dates;

  // notices about changes made elsewhere: other devices' packs/undos and Guesty updates (spec: everyone sees the same board)
  useEffect(() => {
    const prev = prevPackages.current;
    const prevN = prevNotes.current;
    const prevA = prevArrivals.current;
    prevPackages.current = data.packages;
    prevNotes.current = data.notes;
    prevArrivals.current = data.arrivals;
    if (prev === data.packages && prevN === data.notes && prevA === data.arrivals) return;
    const cutoff = Date.now() - OWN_CHANGE_MS;
    for (const [id, at] of ownChanges.current) if (at < cutoff) ownChanges.current.delete(id);
    const texts = [
      ...(prev === data.packages ? [] : boardNotices(prev, data.packages, viewer.name, new Set(ownChanges.current.keys()), (d) => dayWord(dates.indexOf(d as (typeof dates)[number]), d))),
      ...(prevN === data.notes ? [] : noteNotices(prevN, data.notes, viewer.name, (d) => `${dayWord(dates.indexOf(d as (typeof dates)[number]), d)} ${formatDM(d)}`)),
      ...(prevA === data.arrivals ? [] : arrivalNotices(prevA, data.arrivals, viewer.name, ownArrivalIds.current, dates, (d) => `${dayWord(dates.indexOf(d as (typeof dates)[number]), d)} ${formatDM(d)}`)),
    ];
    if (texts.length === 0) return;
    const items = texts.map((text) => ({ id: ++noticeSeq.current, text }));
    const show = setTimeout(() => {
      setNotices((n) => [...n, ...items].slice(-4));
      try {
        navigator.vibrate?.(80);
      } catch {
        // not supported
      }
    }, 0);
    const hide = setTimeout(() => setNotices((n) => n.filter((x) => !items.some((i) => i.id === x.id))), NOTICE_MS);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [data.packages, data.notes, data.arrivals, dates, viewer.name]);

  useEffect(() => {
    // a password-recovery link opened while signed in lands here with the session in the fragment
    if (isRecoveryHash(window.location.hash)) {
      router.replace(`/nove-heslo${window.location.hash}`);
      return;
    }
    // restore the per-device filter after hydration (the server always renders "Všetko")
    const restore = setTimeout(() => {
      const f = readStored('pr-filter');
      if (f === 'todo' || f === 'packed' || f === 'all') setFilter(f);
      setCleaner(readStored('pr-cleaner'));
    }, 0);
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => {
      clearTimeout(restore);
      clearInterval(t);
    };
  }, [router]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  const date = data.dates[sel];
  /** "Zajtra 19.11." for the extra-cleaning line under a message; a day outside the board shows its weekday. */
  const lastDay = data.dates[data.dates.length - 1];
  const extraDayLabel = (d: string) => `${dayWord(dates.indexOf(d as (typeof dates)[number]), d)} ${formatDM(d)}`;
  const allJobs = useMemo(() => dayJobs(data.packages, date), [data.packages, date]);
  const cleaners = useMemo(() => cleanerOptions(allJobs, data.cleaners, sk.cleaners), [allJobs, data.cleaners]);
  // a remembered company that has no card today falls back to "all" without changing the stored choice
  const effectiveCleaner = cleaner && cleaner !== '_none' && !cleaners.some((c) => c.key === cleaner) ? '' : cleaner;
  const jobs = useMemo(() => applyCleaner(allJobs, data.cleaners, effectiveCleaner), [allJobs, data.cleaners, effectiveCleaner]);
  const c = counts(jobs);
  const numbers = angelikaNumbers(jobs);
  const lines = useMemo(
    () => summaryLines(jobs, { generic: sk.capsuleGeneric, typed: (t) => `Kapsule ${t}`, unsure: sk.capsuleUnsure, missing: sk.capsuleMissing }),
    [jobs],
  );
  const list = useMemo(() => visibleJobs(jobs, filter, keep), [jobs, filter, keep]);
  const hasData = data.status.lastOkSyncAt !== null || data.packages.length > 0;

  const patch = (id: string, fn: (p: BoardPackage) => BoardPackage) => {
    ownChanges.current.set(id, Date.now());
    setData((d) => ({ ...d, packages: d.packages.map((p) => (p.id === id ? fn(p) : p)) }));
  };
  const setBusyFor = (id: string, on: boolean) =>
    setBusy((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  const handleResult = (res: ActionResult, revert: () => void, onOk?: () => void) => {
    if (res.ok) {
      onOk?.();
      void refresh();
      return;
    }
    revert();
    if (res.already_packed) showToast(`Už zabalil(a) ${res.packed_by_name ?? '—'}.`);
    else if (res.error === 'unauthorized') showToast(sk.toasts.noPermission);
    else showToast(sk.toasts.notSaved);
    void refresh();
  };

  const handlers: CardHandlers = {
    onPack: async (p) => {
      const before = p;
      const t = new Date().toISOString();
      setBusyFor(p.id, true);
      patch(p.id, (x) => ({ ...x, status: 'packed', packed_by_name: viewer.name, packed_at: t, packed_hash: x.computed_hash }));
      setKeep((k) => new Set(k).add(p.id));
      let res: ActionResult;
      try {
        res = await track(() => packAction(p.id, newActionId()));
      } catch {
        res = { ok: false, error: 'failed' };
      }
      setBusyFor(p.id, false);
      handleResult(
        res,
        () => patch(p.id, () => before),
        () => {
          setCheer({ id: p.id, msg: sk.cheers[Math.floor(Math.random() * sk.cheers.length)] });
          if (cheerTimer.current) clearTimeout(cheerTimer.current);
          cheerTimer.current = setTimeout(() => setCheer(null), CHEER_MS);
        },
      );
    },
    onUndo: async (p) => {
      const before = p;
      setBusyFor(p.id, true);
      patch(p.id, (x) => ({ ...x, status: 'todo', packed_by_name: null, packed_at: null, packed_hash: null }));
      setKeep((k) => new Set(k).add(p.id));
      let res: ActionResult;
      try {
        res = await track(() => unpackAction(p.id, newActionId()));
      } catch {
        res = { ok: false, error: 'failed' };
      }
      setBusyFor(p.id, false);
      handleResult(res, () => patch(p.id, () => before));
    },
    onNote: async (p, text) => {
      const before = p;
      const clean = text.trim();
      patch(p.id, (x) => ({ ...x, note: clean, note_by_name: clean ? viewer.name : null, note_at: clean ? new Date().toISOString() : null }));
      let res: ActionResult;
      try {
        res = await track(() => noteAction(p.id, clean, newActionId()));
      } catch {
        res = { ok: false, error: 'failed' };
      }
      if (res.ok) {
        showToast(sk.toasts.noteSaved);
        void refresh();
      } else {
        patch(p.id, () => before);
        showToast(res.error === 'unauthorized' ? sk.toasts.noPermission : sk.toasts.noteNotSaved);
      }
    },
    onCheck: async (p, item, checked) => {
      const before = p;
      patch(p.id, (x) => {
        const map = { ...(x.checklist?.checked ?? {}) };
        if (checked) map[item] = true;
        else delete map[item];
        return { ...x, checklist: { items: x.checklist?.items ?? [], checked: map } };
      });
      let res: ActionResult;
      try {
        res = await track(() => checkAction(p.id, item, checked, newActionId()));
      } catch {
        res = { ok: false, error: 'failed' };
      }
      if (!res.ok) {
        patch(p.id, () => before);
        showToast(res.error === 'unauthorized' ? sk.toasts.noPermission : sk.toasts.checkNotSaved);
      }
    },
  };

  /** A note for the shown day, or (Martina, 2026-11-20) written ahead for another day. */
  const addNote = async (text: string, day: string | null = null) => {
    const on = day ?? date;
    const temp: BoardNote = { id: `temp-${newActionId()}`, text, date: on, author: viewer.id, author_name: viewer.name, created_at: new Date().toISOString(), edited_at: null, parent_id: null };
    setNoteBusy(true);
    setData((d) => ({ ...d, notes: [temp, ...d.notes] }));
    let res: ActionResult;
    try {
      res = await track(() => addBoardNoteAction(text, on, newActionId()));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setNoteBusy(false);
    if (res.ok) {
      if (res.id) setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === temp.id ? { ...n, id: res.id as string } : n)) }));
      if (on !== date) showToast(sk.ahead.savedFor(extraDayLabel(on)));
      void refresh();
    } else {
      setData((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== temp.id) }));
      showToast(res.error === 'unauthorized' ? sk.toasts.noPermission : sk.noticeBoard.notSaved);
    }
  };

  /** A reply under a note (on the note's day); true when it was saved. */
  const addReply = async (parent: BoardNote, text: string): Promise<boolean> => {
    const temp: BoardNote = { id: `temp-${newActionId()}`, text, date: parent.date, author: viewer.id, author_name: viewer.name, created_at: new Date().toISOString(), edited_at: null, parent_id: parent.id };
    setNoteBusy(true);
    setData((d) => ({ ...d, notes: [temp, ...d.notes] }));
    let res: ActionResult;
    try {
      res = await track(() => addBoardReplyAction(parent.id, text, newActionId()));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setNoteBusy(false);
    if (res.ok) {
      if (res.id) setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === temp.id ? { ...n, id: res.id as string } : n)) }));
      void refresh();
      return true;
    }
    setData((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== temp.id) }));
    showToast(res.error === 'unauthorized' ? sk.toasts.noPermission : res.status === 'removed' ? sk.noticeBoard.replyParentGone : sk.noticeBoard.replyNotSaved);
    return false;
  };

  /** Records an early arrival for the selected day; true when it was saved (the form then clears). */
  const addArrival = async (listingId: string, arrival: string, note: string): Promise<boolean> => {
    const name = data.listings.find((l) => l.id === listingId)?.name ?? listingId;
    const temp: EarlyArrival = { id: `temp-${newActionId()}`, listing_id: listingId, listing_name: name, date, arrival, note, author: viewer.id, author_name: viewer.name, created_at: new Date().toISOString() };
    setArrivalBusy(true);
    setData((d) => ({ ...d, arrivals: sortArrivals([...d.arrivals, temp]) }));
    let res: ActionResult;
    try {
      res = await track(() => addEarlyArrivalAction(listingId, date, arrival, note, newActionId()));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setArrivalBusy(false);
    if (res.ok) {
      if (res.id) setData((d) => ({ ...d, arrivals: d.arrivals.map((a) => (a.id === temp.id ? { ...a, id: res.id as string } : a)) }));
      void refresh();
      return true;
    }
    setData((d) => ({ ...d, arrivals: d.arrivals.filter((a) => a.id !== temp.id) }));
    const t = sk.earlyArrivals;
    const why: Record<string, string> = { bad_time: t.badTime, bad_listing: t.badListing, bad_date: t.badDate, duplicate: t.duplicate };
    showToast(res.error === 'unauthorized' ? sk.toasts.noPermission : (res.status && why[res.status]) || t.notSaved);
    return false;
  };

  const removeArrival = async (a: EarlyArrival) => {
    const before = data.arrivals;
    ownArrivalIds.current.add(a.id);
    setArrivalBusy(true);
    setData((d) => ({ ...d, arrivals: d.arrivals.filter((x) => x.id !== a.id) }));
    let res: ActionResult;
    try {
      res = await track(() => removeEarlyArrivalAction(a.id, newActionId()));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setArrivalBusy(false);
    if (res.ok) {
      void refresh();
    } else {
      ownArrivalIds.current.delete(a.id);
      setData((d) => ({ ...d, arrivals: before }));
      showToast(res.status === 'not_author' ? sk.earlyArrivals.notAuthor : res.error === 'unauthorized' ? sk.toasts.noPermission : sk.earlyArrivals.notRemoved);
    }
  };

  /** Records an early departure for the selected day; true when it was saved (the form then clears). */
  const addDeparture = async (listingId: string, departure: string, note: string): Promise<boolean> => {
    const name = data.listings.find((l) => l.id === listingId)?.name ?? listingId;
    const temp: EarlyDeparture = { id: `temp-${newActionId()}`, listing_id: listingId, listing_name: name, date, departure, note, author: viewer.id, author_name: viewer.name, created_at: new Date().toISOString() };
    setDepartureBusy(true);
    setData((d) => ({ ...d, departures: sortDepartures([...d.departures, temp]) }));
    let res: ActionResult;
    try {
      res = await track(() => addEarlyDepartureAction(listingId, date, departure, note, newActionId()));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setDepartureBusy(false);
    if (res.ok) {
      if (res.id) setData((d) => ({ ...d, departures: d.departures.map((x) => (x.id === temp.id ? { ...x, id: res.id as string } : x)) }));
      void refresh();
      return true;
    }
    setData((d) => ({ ...d, departures: d.departures.filter((x) => x.id !== temp.id) }));
    const t = sk.earlyDepartures;
    const why: Record<string, string> = { bad_time: t.badTime, bad_listing: t.badListing, bad_date: t.badDate, duplicate: t.duplicate };
    showToast(res.error === 'unauthorized' ? sk.toasts.noPermission : (res.status && why[res.status]) || t.notSaved);
    return false;
  };

  const removeDeparture = async (x: EarlyDeparture) => {
    const before = data.departures;
    setDepartureBusy(true);
    setData((d) => ({ ...d, departures: d.departures.filter((y) => y.id !== x.id) }));
    let res: ActionResult;
    try {
      res = await track(() => removeEarlyDepartureAction(x.id, newActionId()));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setDepartureBusy(false);
    if (res.ok) {
      void refresh();
    } else {
      setData((d) => ({ ...d, departures: before }));
      showToast(res.status === 'not_author' ? sk.earlyDepartures.notAuthor : res.error === 'unauthorized' ? sk.toasts.noPermission : sk.earlyDepartures.notRemoved);
    }
  };

  /** "Info pre upratovačov": a message (or a reply) for the cleaners on the selected day; true when saved. */
  const saveCleaning = async (temp: CleaningRequest, call: () => Promise<ActionResult>, failText: string): Promise<boolean> => {
    setCleaningBusy(true);
    setData((d) => ({ ...d, cleaning: { ...d.cleaning, requests: [...d.cleaning.requests, temp] } }));
    let res: ActionResult;
    try {
      res = await track(call);
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setCleaningBusy(false);
    if (res.ok) {
      if (res.id) setData((d) => ({ ...d, cleaning: { ...d.cleaning, requests: d.cleaning.requests.map((x) => (x.id === temp.id ? { ...x, id: res.id as string } : x)) } }));
      void refresh();
      return true;
    }
    setData((d) => ({ ...d, cleaning: { ...d.cleaning, requests: d.cleaning.requests.filter((x) => x.id !== temp.id) } }));
    showToast(res.error === 'unauthorized' ? sk.toasts.noPermission : res.status === 'removed' ? sk.cleaning.gone : failText);
    return false;
  };

  const cleaningTemp = (over: Partial<CleaningRequest>): CleaningRequest => ({
    id: `temp-${newActionId()}`,
    date,
    listing_id: null,
    listing_name: null,
    text: '',
    author: viewer.id,
    author_name: viewer.name,
    created_at: new Date().toISOString(),
    parent_id: null,
    done_at: null,
    done_by_name: null,
    ...over,
  });

  /** A message for the shown day, or (Martina, 2026-11-20) written ahead for another day. */
  const addCleaning = async (text: string, day: string | null = null) => {
    const on = day ?? date;
    const ok = await saveCleaning(cleaningTemp({ text, date: on }), () => addCleaningRequestAction(on, null, text, newActionId()), sk.cleaning.notSaved);
    if (ok && on !== date) showToast(sk.ahead.savedFor(extraDayLabel(on)));
    return ok;
  };

  const replyCleaning = (parent: CleaningRequest, text: string) =>
    saveCleaning(cleaningTemp({ date: parent.date, listing_id: parent.listing_id, listing_name: parent.listing_name, parent_id: parent.id, text }), () => addCleaningReplyAction(parent.id, text, newActionId()), sk.cleaning.replyNotSaved);

  /** Ticks a message as done (or takes it back); the change shows at once and is undone when it fails. */
  const tickCleaning = async (r: CleaningRequest, done: boolean) => {
    const before = data.cleaning.requests;
    setCleaningBusy(true);
    setData((d) => ({ ...d, cleaning: { ...d.cleaning, requests: d.cleaning.requests.map((x) => (x.id === r.id ? { ...x, done_at: done ? new Date().toISOString() : null, done_by_name: done ? viewer.name : null } : x)) } }));
    let res: ActionResult;
    try {
      res = await track(() => setCleaningDoneAction(r.id, done));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setCleaningBusy(false);
    if (res.ok) {
      void refresh();
    } else {
      setData((d) => ({ ...d, cleaning: { ...d.cleaning, requests: before } }));
      showToast(res.error === 'unauthorized' ? sk.toasts.noPermission : sk.cleaning.notDone);
    }
  };

  /** "Pre Angeliku": items for a flat on the selected day; true when saved. */
  const addDelivery = async (listingId: string, text: string): Promise<boolean> => {
    const temp: DeliveryRequest = { id: `temp-${newActionId()}`, date, listing_id: listingId, listing_name: data.listings.find((l) => l.id === listingId)?.name ?? listingId, text, author: viewer.id, author_name: viewer.name, created_at: new Date().toISOString(), delivered_at: null, delivered_by_name: null };
    setDeliveryBusy(true);
    setData((d) => ({ ...d, deliveries: [...d.deliveries, temp] }));
    let res: ActionResult;
    try {
      res = await track(() => addDeliveryAction(date, listingId, text, newActionId()));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setDeliveryBusy(false);
    if (res.ok) {
      if (res.id) setData((d) => ({ ...d, deliveries: d.deliveries.map((x) => (x.id === temp.id ? { ...x, id: res.id as string } : x)) }));
      void refresh();
      return true;
    }
    setData((d) => ({ ...d, deliveries: d.deliveries.filter((x) => x.id !== temp.id) }));
    showToast(res.error === 'unauthorized' ? sk.toasts.noPermission : res.status === 'bad_listing' ? sk.delivery.badListing : sk.delivery.notSaved);
    return false;
  };

  /** "Dodané" (or taken back): shows at once, undone when it fails. */
  const tickDelivery = async (r: DeliveryRequest, done: boolean) => {
    const before = data.deliveries;
    setDeliveryBusy(true);
    setData((d) => ({ ...d, deliveries: d.deliveries.map((x) => (x.id === r.id ? { ...x, delivered_at: done ? new Date().toISOString() : null, delivered_by_name: done ? viewer.name : null } : x)) }));
    let res: ActionResult;
    try {
      res = await track(() => setDeliveredAction(r.id, done));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setDeliveryBusy(false);
    if (res.ok) {
      void refresh();
    } else {
      setData((d) => ({ ...d, deliveries: before }));
      showToast(res.error === 'unauthorized' ? sk.toasts.noPermission : sk.delivery.notDone);
    }
  };

  const removeDelivery = async (r: DeliveryRequest) => {
    const before = data.deliveries;
    setDeliveryBusy(true);
    setData((d) => ({ ...d, deliveries: d.deliveries.filter((x) => x.id !== r.id) }));
    let res: ActionResult;
    try {
      res = await track(() => removeDeliveryAction(r.id));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setDeliveryBusy(false);
    if (res.ok) {
      void refresh();
    } else {
      setData((d) => ({ ...d, deliveries: before }));
      showToast(res.status === 'not_author' ? sk.delivery.notAuthor : res.error === 'unauthorized' ? sk.toasts.noPermission : sk.delivery.notRemoved);
    }
  };

  const removeCleaning = async (r: CleaningRequest) => {
    const before = data.cleaning.requests;
    setCleaningBusy(true);
    setData((d) => ({ ...d, cleaning: { ...d.cleaning, requests: d.cleaning.requests.filter((x) => x.id !== r.id && x.parent_id !== r.id) } }));
    let res: ActionResult;
    try {
      res = await track(() => removeCleaningRequestAction(r.id));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setCleaningBusy(false);
    if (res.ok) {
      void refresh();
    } else {
      setData((d) => ({ ...d, cleaning: { ...d.cleaning, requests: before } }));
      showToast(res.status === 'not_author' ? sk.cleaning.notAuthor : res.error === 'unauthorized' ? sk.toasts.noPermission : sk.cleaning.notRemoved);
    }
  };

  const editCleaning = async (r: CleaningRequest, text: string) => {
    const before = data.cleaning.requests;
    setCleaningBusy(true);
    setData((d) => ({ ...d, cleaning: { ...d.cleaning, requests: d.cleaning.requests.map((x) => (x.id === r.id ? { ...x, text, edited_at: new Date().toISOString() } : x)) } }));
    let res: ActionResult;
    try {
      res = await track(() => editCleaningRequestAction(r.id, text));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setCleaningBusy(false);
    if (res.ok) {
      void refresh();
    } else {
      setData((d) => ({ ...d, cleaning: { ...d.cleaning, requests: before } }));
      showToast(res.status === 'not_author' ? sk.cleaning.notAuthorEdit : res.status === 'removed' ? sk.cleaning.gone : res.error === 'unauthorized' ? sk.toasts.noPermission : sk.cleaning.notEdited);
    }
  };

  const editNote = async (note: BoardNote, text: string) => {
    const before = data.notes;
    setNoteBusy(true);
    setData((d) => ({ ...d, notes: d.notes.map((n) => (n.id === note.id ? { ...n, text, edited_at: new Date().toISOString() } : n)) }));
    let res: ActionResult;
    try {
      res = await track(() => editBoardNoteAction(note.id, text, newActionId()));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setNoteBusy(false);
    if (res.ok) {
      void refresh();
    } else {
      setData((d) => ({ ...d, notes: before }));
      showToast(res.status === 'not_author' ? sk.noticeBoard.notAuthorEdit : res.error === 'unauthorized' ? sk.toasts.noPermission : sk.noticeBoard.notEdited);
    }
  };

  const removeNote = async (note: BoardNote) => {
    const before = data.notes;
    setNoteBusy(true);
    setData((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== note.id) }));
    let res: ActionResult;
    try {
      res = await track(() => removeBoardNoteAction(note.id, newActionId()));
    } catch {
      res = { ok: false, error: 'failed' };
    }
    setNoteBusy(false);
    if (res.ok) {
      void refresh();
    } else {
      setData((d) => ({ ...d, notes: before }));
      showToast(res.status === 'not_author' ? sk.noticeBoard.notAuthor : res.error === 'unauthorized' ? sk.toasts.noPermission : sk.noticeBoard.notRemoved);
    }
  };

  // seven day tabs: keep the chosen one in view on narrow screens (the row scrolls sideways)
  useEffect(() => {
    document.querySelector('.day[aria-pressed="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [sel]);

  const selectDay = (i: number) => {
    setSel(i);
    setKeep(new Set());
  };
  const selectFilter = (f: Filter) => {
    setFilter(f);
    setKeep(new Set());
    store('pr-filter', f);
  };
  const selectCleaner = (k: string) => {
    setCleaner(k);
    store('pr-cleaner', k);
  };

  const filterLabels: Record<Filter, string> = { todo: sk.filters.todo, packed: sk.filters.packed, all: sk.filters.all };
  const filterCount = (f: Filter) => (f === 'all' ? jobs.length : f === 'todo' ? c.todo : c.packed);

  return (
    <div className="wrap li-laundry-board">
      <header className="top">
        <Header viewer={viewer} lastOkSyncAt={data.status.lastOkSyncAt} now={now} connected={connected} />
        <nav className="days" id="days" aria-label="Deň">
          {data.dates.map((d, i) => {
            const dj = dayJobs(data.packages, d);
            const dc = counts(dj);
            const pct = dc.total ? Math.round((dc.packed / dc.total) * 100) : 0;
            return (
              <button key={d} type="button" className="day" aria-pressed={sel === i} onClick={() => selectDay(i)}>
                <div className="d">
                  {dayLabel(i, d)} <span style={{ fontWeight: 600, opacity: 0.6 }}>{formatDM(d)}</span>
                </div>
                <div className="n">
                  {data.arrivals.some((a) => a.date === d) && (
                    <span className="day-arrival" title={sk.earlyArrivals.title}>
                      ⏰<span className="sr-only"> {sk.earlyArrivals.title}</span>
                    </span>
                  )}
                  {hasData ? packedOf(dc.packed, dc.total) : sk.noDataDash}
                </div>
                <div className="bar">
                  <i style={{ width: `${pct}%` }} />
                </div>
              </button>
            );
          })}
        </nav>
      </header>

      {/* cots past check-out not ticked back yet: on top, so customer service checks with the cleaners (Martina, 2026-12-03) */}
      <CribReturnReminder loans={data.cribs ?? []} today={data.today} />
      {/* no "Dnes v práčovni" overview (Martina, 2026-10-30); only the filter note stays */}
      {effectiveCleaner && <p className="li-selection-note">Prehľad je filtrovaný podľa vybranej upratovacej služby.</p>}
      <section className="contact" aria-label={sk.contact.title}>
        <span className="contact-title">
          <span aria-hidden="true">📞</span> {sk.contact.title}
        </span>
        {sk.contact.phones.map((p) => (
          <a key={p} className="contact-phone" href={`tel:${p.replace(/\s+/g, '')}`}>
            {p}
          </a>
        ))}
      </section>

      <div className="li-shift-info">
      {/* the day's departures above its arrivals: the departure comes first on a turnover day (Martina, 2026-10-22) */}
      <div className="early-grid">
        <EarlyDepartures
          departures={data.departures.filter((x) => x.date === date)}
          listings={data.listings}
          dayTitle={`${dayWord(sel, date)} ${formatDM(date)}`}
          viewer={viewer}
          now={now}
          busy={departureBusy}
          onAdd={addDeparture}
          onRemove={(x) => void removeDeparture(x)}
        />
        <EarlyArrivals
          arrivals={data.arrivals.filter((a) => a.date === date)}
          listings={data.listings}
          dayTitle={`${dayWord(sel, date)} ${formatDM(date)}`}
          viewer={viewer}
          now={now}
          busy={arrivalBusy}
          onAdd={addArrival}
          onRemove={(a) => void removeArrival(a)}
        />
      </div>

      </div>
      {/* Dôležité info right above the cleaners' box (Martina, 2026-10-30) */}
      <NoticeBoard
        notes={data.notes.filter((n) => n.date === date)}
        dayTitle={`${dayWord(sel, date)} ${formatDM(date)}`}
        viewer={viewer}
        now={now}
        busy={noteBusy}
        onAdd={(t, day) => void addNote(t, day)}
        onReply={addReply}
        onEdit={(n, t) => void editNote(n, t)}
        extraLine={(t, d) => extraNoteLine(t, d, null, data.listings, data.dates, extraDayLabel)}
        planned={data.notes.filter((n) => n.date > lastDay)}
        aheadMin={data.today}
        aheadMax={addDays(data.today, NOTE_AHEAD_DAYS)}
        dayLabelOf={extraDayLabel}
        onRemove={(n) => void removeNote(n)}
      />

      {/* the cleaners' box sits right above the packing section, for the same day (Martina, 2026-10-30) */}
      {data.cleaning.rights.read && (
        <CleaningInfo
          dayTitle={`${dayWord(sel, date)} ${formatDM(date)}`}
          flats={cleaningInfoFlats(data.packages, data.cleaning.info, date)}
          requests={data.cleaning.requests.filter((r) => r.date === date)}
          rights={data.cleaning.rights}
          viewer={viewer}
          now={now}
          busy={cleaningBusy}
          onAdd={addCleaning}
          extraLine={(t, listingId, d) => extraNoteLine(t, d, listingId, data.listings, data.dates, extraDayLabel)}
          planned={data.cleaning.requests.filter((r) => r.date > lastDay)}
          aheadMin={data.today}
          aheadMax={addDays(data.today, CLEANING_AHEAD_DAYS)}
          dayLabelOf={extraDayLabel}
          onReply={replyCleaning}
          onEdit={(r, t) => void editCleaning(r, t)}
          onTick={(r, done) => void tickCleaning(r, done)}
          onRemove={(r) => void removeCleaning(r)}
        />
      )}

      {/* "Pre Angeliku" right above the packing section, for the same day (Martina, 2026-11-09) */}
      <DeliveryRequests
        dayTitle={`${dayWord(sel, date)} ${formatDM(date)}`}
        requests={data.deliveries.filter((r) => r.date === date)}
        dayFlats={[...new Map(allJobs.map((p) => [p.listing_id, { id: p.listing_id, name: p.listing_name }])).values()].sort((a, b) => a.name.localeCompare(b.name, 'sk'))}
        viewer={viewer}
        now={now}
        busy={deliveryBusy}
        onAdd={addDelivery}
        onTick={(r, done) => void tickDelivery(r, done)}
        onRemove={(r) => void removeDelivery(r)}
      />

      <Summary dayWord={dayWord(sel, date)} hasData={hasData} numbers={numbers} lines={lines} hasJobs={jobs.length > 0} />

      <section className="li-package-controls" aria-label="Výber balíkov">
      {/* no "Balíky na …" heading and no search over the cards (Martina, 2026-10-30) */}
      {cleaners.length > 0 && (
        <div className="filters" id="cleaners" role="toolbar" aria-label="Upratovacia služba">
          {cleaners.map((o) => (
            <button key={o.key} type="button" className="chip svc" aria-pressed={effectiveCleaner === o.key} onClick={() => selectCleaner(o.key)}>
              {o.label}
              <span className="c">{o.n}</span>
            </button>
          ))}
        </div>
      )}
      <div className="filters" id="filters" role="toolbar" aria-label="Filter">
        {FILTER_KEYS.map((f) => (
          <button key={f} type="button" className="chip" aria-pressed={filter === f} onClick={() => selectFilter(f)}>
            {filterLabels[f]}
            <span className="c">{filterCount(f)}</span>
          </button>
        ))}
      </div>

      <p className="li-results-count" role="status">Zobrazené balíky: {list.length}</p>
      </section>
      <main className="jobs" id="jobs">
        {list.map((p) => (
          <PackageCard
            key={p.id}
            p={p}
            cleaner={data.cleaners[p.listing_id] ?? null}
            arrival={arrivalFor(data.arrivals, p)}
            departure={departureFor(data.departures, p)}
            noCapsules={data.noCapsules.includes(p.listing_id)}
            cleaned={cleanedFor(data.cleaned, p)}
            cribs={cribsForCard(data.cribs ?? [], p.listing_id, p.date, (p.computed_items as PackingResult).next?.date ?? null)}
            viewer={viewer}
            busy={busy.has(p.id)}
            cheer={cheer?.id === p.id ? cheer.msg : null}
            handlers={handlers}
          />
        ))}
      </main>

      {jobs.length > 0 && list.length === 0 && (
        <div className="state" id="state">
          {filter === 'todo' && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img className="av2" src={AV} alt="" />
          )}
          <strong>{filter === 'todo' ? sk.empty.allPacked : sk.empty.nothing}</strong>
          {filter === 'todo' ? sk.empty.allPackedHint : sk.empty.nothingHint}
        </div>
      )}

      {notices.length > 0 && (
        <div className="notices" role="status" aria-live="polite">
          {notices.map((n) => (
            <div className="notice" key={n.id}>
              {n.text}
            </div>
          ))}
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
