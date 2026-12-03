'use client';

import { useMemo, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { addCribLoanAction, removeCribLoanAction, setCribStatusAction, type ActionResult } from '@/app/_lib/actions';
import type { CribData } from '@/app/_lib/cribs-data';
import {
  CRIB_ITEMS,
  CRIB_STOCK,
  carriedSets,
  checkNewLoan,
  cribLists,
  freeOn,
  isSwap,
  itemsComplete,
  prevStatus,
  requiredItems,
  setsToReturn,
  type CribLoan,
} from '@/core/cribs';
import { addDays, formatDM, formatHM, todayInTz, weekdayShort } from '@/core/packing';
import { sk } from '@/core/i18n/sk';
import { BASE } from '@/lib/base';
import { newActionId } from './action-id';
import { CribReturnReminder } from './CribReturnReminder';

const t = sk.cribs;
const dm = (d: string) => `${weekdayShort(d)} ${formatDM(d)}`;

/**
 * "Postieľky" (Martina, 2026-12-03): cots lent to flats. Everyone with access to
 * the app reports a loan and moves it on: Nahlásené -> Pripravené (every item of
 * the set ticked, the mattress always) -> Na byte (which cleaner took it) ->
 * Vrátené (checked complete, or what is missing). A loan that continues another on
 * the same flat is a linen swap: the cot stays, only the linen goes.
 */
export function Cribs({ data }: { data: CribData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { loans, today } = data;
  const lists = useMemo(() => cribLists(loans, today), [loans, today]);
  const free = freeOn(loans, today, today);

  const run = (call: () => Promise<ActionResult>, okText?: string) =>
    new Promise<boolean>((resolve) =>
      start(async () => {
        let res: ActionResult;
        try {
          res = await call();
        } catch {
          res = { ok: false, error: 'failed' };
        }
        if (res.ok) {
          setMsg(okText ? { ok: true, text: okText } : null);
          router.refresh();
          resolve(true);
          return;
        }
        setMsg({ ok: false, text: problemText(res) });
        resolve(false);
      }),
    );

  const card = (l: CribLoan, extra?: React.ReactNode, tone?: 'late') => <LoanCard key={l.id} loan={l} loans={loans} events={data.events} pending={pending} run={run} tone={tone} extra={extra} today={today} />;

  return (
    <section className="sheet cribs">
      <h2>{t.title}</h2>
      <p className="cribs-intro">{t.intro}</p>
      <p>
        <a className="crib-history-link" href={`${BASE}/postielky/historia`}>
          {t.historyLink}
        </a>
      </p>
      <div className={`cribs-free${free === 0 ? ' is-out' : ''}`} role="status">
        {t.free(free, CRIB_STOCK)}
      </div>
      {msg && (
        <p className={msg.ok ? 'cribs-ok' : 'cribs-err'} role="alert">
          {msg.text}
        </p>
      )}

      <CribReturnReminder loans={loans} today={today} link={false} />

      <NewLoan data={data} pending={pending} run={run} />

      <Group title={t.lists.toPrepare} hint={t.lists.toPrepareHint} count={lists.toPrepare.length}>
        {lists.toPrepare.map((l) => card(l))}
      </Group>
      <Group title={t.lists.prepared} count={lists.prepared.length}>
        {lists.prepared.map((l) => card(l))}
      </Group>
      <Group title={t.lists.toReturn} count={lists.toReturn.length} alert={lists.toReturn.some((r) => r.late)}>
        {lists.toReturn.map((r) => card(r.loan, null, r.late ? 'late' : undefined))}
      </Group>
      <Group title={t.lists.onSite} count={lists.onSite.length}>
        {lists.onSite.map((l) => card(l, <div className="crib-back">{t.backBy(dm(l.checkout))}</div>))}
      </Group>
      <Group title={t.lists.later} count={lists.later.length}>
        {lists.later.map((l) => card(l))}
      </Group>
      {lists.missing.length > 0 && (
        <Group title={t.lists.missing} count={lists.missing.length} alert>
          {lists.missing.map((l) => card(l))}
        </Group>
      )}
    </section>
  );
}

function problemText(res: ActionResult): string {
  if (res.error === 'unauthorized') return t.problems.noPermission;
  switch (res.status) {
    case 'bad_dates':
    case 'bad_sets':
    case 'bad_listing':
    case 'items_missing':
    case 'who_missing':
      return t.problems[res.status];
    case 'no_crib':
      return t.problems.no_crib(res.day ? dm(res.day) : '—');
    default:
      return t.problems.failed;
  }
}

function Group({ title, hint, count, alert, children }: { title: string; hint?: string; count: number; alert?: boolean; children: React.ReactNode }) {
  return (
    <div className={`crib-group${alert ? ' is-alert' : ''}`}>
      <h3>
        {title} <span className="crib-count">{count}</span>
      </h3>
      {hint && <p className="crib-hint">{hint}</p>}
      {count === 0 ? <p className="notice-empty">{t.lists.empty}</p> : <ul className="crib-list">{children}</ul>}
    </div>
  );
}

function NewLoan({ data, pending, run }: { data: CribData; pending: boolean; run: (call: () => Promise<ActionResult>, okText?: string) => Promise<boolean> }) {
  const [listing, setListing] = useState('');
  const [arrival, setArrival] = useState(data.today);
  const [checkout, setCheckout] = useState(addDays(data.today, 1));
  const [sets, setSets] = useState(1);
  const [note, setNote] = useState('');
  const check = checkNewLoan(data.loans, arrival, checkout, sets, data.today);
  const warning = check.ok ? null : check.problem === 'no_crib' ? t.problems.no_crib(check.day ? dm(check.day) : '—') : t.problems[check.problem];

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!listing || !check.ok) return;
    const ok = await run(() => addCribLoanAction(listing, arrival, checkout, sets, note, newActionId()), t.form.saved);
    if (ok) {
      setListing('');
      setNote('');
      setSets(1);
    }
  };

  return (
    <form className="crib-form" onSubmit={(e) => void submit(e)}>
      <h3>{t.form.title}</h3>
      <label>
        {t.form.flat}
        <select value={listing} onChange={(e) => setListing(e.target.value)} required disabled={pending}>
          <option value="">{t.form.pickFlat}</option>
          {data.listings.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      <div className="crib-form-row">
        <label>
          {t.form.arrival}
          <input type="date" value={arrival} onChange={(e) => setArrival(e.target.value)} required disabled={pending} />
        </label>
        <label>
          {t.form.checkout}
          <input type="date" value={checkout} min={addDays(arrival, 1)} onChange={(e) => setCheckout(e.target.value)} required disabled={pending} />
        </label>
        <label>
          {t.form.sets}
          <select value={sets} onChange={(e) => setSets(Number(e.target.value))} disabled={pending}>
            {Array.from({ length: CRIB_STOCK }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        {t.form.note}
        <input value={note} maxLength={500} placeholder={t.form.notePlaceholder} onChange={(e) => setNote(e.target.value)} disabled={pending} />
      </label>
      {warning && <p className="cribs-err">{warning}</p>}
      <button className="btn primary" type="submit" disabled={pending || !listing || !check.ok}>
        {t.form.add}
      </button>
    </form>
  );
}

function LoanCard({
  loan: l,
  loans,
  events,
  pending,
  run,
  tone,
  extra,
  today,
}: {
  loan: CribLoan;
  loans: CribLoan[];
  events: CribData['events'];
  pending: boolean;
  run: (call: () => Promise<ActionResult>, okText?: string) => Promise<boolean>;
  tone?: 'late';
  extra?: React.ReactNode;
  today: string;
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [who, setWho] = useState('');
  const [when, setWhen] = useState(today);
  const [missing, setMissing] = useState('');
  const swap = isSwap(l, loans);
  const carried = carriedSets(l, loans);
  const required = requiredItems(l, loans);
  const back = setsToReturn(l, loans);
  const history = events.filter((e) => e.loan_id === l.id);
  const toggle = (i: string) => setTicked((x) => (x.includes(i) ? x.filter((y) => y !== i) : [...x, i]));
  const step = (status: string, items: string[] = [], pickedBy = '', pickedOn: string | null = null, miss = '') => run(() => setCribStatusAction(l.id, status, items, pickedBy, pickedOn, miss));
  const undo = prevStatus(l.status);

  const checklist = (items: readonly string[]) => (
    <ul className="crib-items">
      {items.map((i) => (
        <li key={i}>
          <label className={i === 'matrac' ? 'is-must' : undefined}>
            <input type="checkbox" checked={ticked.includes(i)} onChange={() => toggle(i)} disabled={pending} /> {t.items[i]}
          </label>
        </li>
      ))}
    </ul>
  );

  return (
    <li className={`crib-card${tone === 'late' ? ' is-late' : ''}${swap && l.status === 'reported' ? ' is-swap' : ''}`}>
      <div className="crib-head">
        <b>{l.listing_name}</b>
        <span className="crib-status">{t.status[l.status]}</span>
      </div>
      {swap && l.status !== 'returned' && (
        <div className="crib-swap">
          <b>{t.swap}</b> – {t.swapHint(carried)}
          {l.sets > carried && <div>{t.swapPlus(l.sets - carried)}</div>}
        </div>
      )}
      <div className="crib-meta">
        {t.dates(dm(l.arrival), dm(l.checkout))} · {t.setsCount(l.sets)}
      </div>
      {l.note && <div className="crib-note">{l.note}</div>}
      {l.picked_by && <div className="crib-meta">{t.pickedBy(l.picked_by, l.picked_on ? dm(l.picked_on) : '')}</div>}
      {tone === 'late' && <div className="crib-late">{t.late}</div>}
      {l.status === 'on_site' && back < l.sets && l.checkout <= today && <div className="crib-meta">{t.stays(l.sets - back)}</div>}
      {l.missing && (
        <div className="crib-missing">
          <b>{t.missingLabel}</b> {l.missing}
        </div>
      )}
      {extra}

      {l.status === 'reported' && (
        <div className="crib-step">
          {checklist(required)}
          <button className="btn primary" type="button" disabled={pending || !itemsComplete(required, ticked)} onClick={() => void step('prepared', ticked)}>
            {required.length < CRIB_ITEMS.length ? t.prepareSwap : t.prepare}
          </button>
        </div>
      )}
      {l.status === 'prepared' && (
        <div className="crib-step">
          <div className="crib-form-row">
            <label>
              {t.who}
              <input value={who} maxLength={80} placeholder={t.whoPlaceholder} onChange={(e) => setWho(e.target.value)} disabled={pending} />
            </label>
            <label>
              {t.when}
              <input type="date" value={when} onChange={(e) => setWhen(e.target.value)} disabled={pending} />
            </label>
          </div>
          <button className="btn primary" type="button" disabled={pending || !who.trim()} onClick={() => void step('on_site', [], who, when)}>
            {t.onSiteBtn}
          </button>
        </div>
      )}
      {l.status === 'on_site' && l.checkout <= today && back > 0 && (
        <div className="crib-step">
          <p className="crib-return-hint">{t.returnHint}</p>
          <p className="crib-hint">{t.checkReturn}</p>
          {checklist(CRIB_ITEMS)}
          <label>
            {t.missingNote}
            <input value={missing} maxLength={400} onChange={(e) => setMissing(e.target.value)} disabled={pending} />
          </label>
          {(() => {
            const notBack = CRIB_ITEMS.filter((i) => !ticked.includes(i)).map((i) => t.items[i].replace(' (povinne)', ''));
            const text = [notBack.length ? notBack.join(', ') : '', missing.trim()].filter(Boolean).join(' – ');
            return (
              <button className={`btn ${text ? 'ghost' : 'primary'}`} type="button" disabled={pending} onClick={() => void step('returned', ticked, '', null, text)}>
                {text ? t.returnedMissing : t.returned}
              </button>
            );
          })()}
        </div>
      )}

      <div className="crib-foot">
        <span>{t.reportedBy(l.author_name)}</span>
        {undo && (
          <button type="button" className="notice-remove" disabled={pending} onClick={() => void step(undo)}>
            {t.back}
          </button>
        )}
        {l.status !== 'returned' && (
          <button type="button" className="notice-remove" disabled={pending} onClick={() => window.confirm(t.removeConfirm) && void run(() => removeCribLoanAction(l.id))}>
            {t.remove}
          </button>
        )}
      </div>
      {history.length > 0 && (
        <details className="crib-history">
          <summary>{t.history}</summary>
          <ul>
            {history.map((e) => (
              <li key={e.id}>
                {dm(todayInTz(new Date(e.at)))} {formatHM(new Date(e.at))} · {t.status[e.status] ?? e.status}
                {e.data?.back ? ' (krok späť)' : ''} · {e.actor_name}
                {typeof e.data?.picked_by === 'string' ? ` · ${t.pickedBy(e.data.picked_by, '').replace(/ · $/, '')}` : ''}
                {typeof e.data?.missing === 'string' ? ` · ${t.missingLabel} ${e.data.missing}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}
