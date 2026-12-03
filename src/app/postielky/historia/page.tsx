import Link from 'next/link';
import { redirect } from 'next/navigation';
import { loadCribHistory } from '@/app/_lib/cribs-data';
import { isYearMonth, monthRange } from '@/app/_lib/delivery';
import { getViewer } from '@/app/_lib/viewer';
import { formatDM, formatHM, todayInTz, weekdayShort } from '@/core/packing';
import { sk } from '@/core/i18n/sk';
import { AdminShell } from '@/ui/AdminShell';

export const dynamic = 'force-dynamic';

const t = sk.cribs;
const dm = (d: string) => `${weekdayShort(d)} ${formatDM(d)}`;

/** "História postieliek" (Martina, 2026-12-03): where every cot went, month by month; for everyone with access. */
export default async function CribHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (!viewer || !viewer.active) redirect('/login');
  const sp = await searchParams;
  const asked = typeof sp.mesiac === 'string' ? sp.mesiac : null;
  const ym = isYearMonth(asked) ? asked : todayInTz(new Date()).slice(0, 7);
  const byt = typeof sp.byt === 'string' && sp.byt ? sp.byt : undefined;
  const { from, to } = monthRange(ym);
  const h = await loadCribHistory(from, to, byt);
  const sets = h.loans.reduce((n, l) => n + l.sets, 0);

  return (
    <AdminShell viewer={viewer}>
      <section className="sheet cribs">
        <h2>{t.historyTitle}</h2>
        <p className="cribs-intro">
          <Link href="/postielky">{t.backToCribs}</Link>
        </p>
        <form method="get" className="crib-form-row" style={{ alignItems: 'flex-end', marginBottom: 12 }}>
          <div className="form-row">
            <label htmlFor="mesiac">{t.month}</label>
            <input id="mesiac" name="mesiac" type="month" defaultValue={ym} />
          </div>
          <div className="form-row">
            <label htmlFor="byt">{t.form.flat}</label>
            <select id="byt" name="byt" defaultValue={byt ?? ''}>
              <option value="">{t.allFlats}</option>
              {h.flats.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-row">
            <button className="btn primary" type="submit" style={{ minHeight: 44 }}>
              {t.show}
            </button>
          </div>
        </form>
        <p className="crib-hint">{t.historySummary(h.loans.length, sets)}</p>
        {h.loans.length === 0 ? (
          <div className="empty-note">{t.historyEmpty}</div>
        ) : (
          <ul className="crib-list">
            {h.loans.map((l) => {
              const ev = h.events.filter((e) => e.loan_id === l.id);
              return (
                <li key={l.id} className={`crib-card${l.missing ? ' is-late' : ''}`}>
                  <div className="crib-head">
                    <b>{l.listing_name}</b>
                    <span className="crib-status">{l.status === 'returned' ? (l.missing ? t.returnedMissingShort : t.returnedComplete) : t.status[l.status]}</span>
                  </div>
                  <div className="crib-meta">
                    {t.dates(dm(l.arrival), dm(l.checkout))} · {t.setsCount(l.sets)}
                  </div>
                  {l.note && <div className="crib-note">{l.note}</div>}
                  {l.picked_by && <div className="crib-meta">{t.pickedBy(l.picked_by, l.picked_on ? dm(l.picked_on) : '')}</div>}
                  {l.missing && (
                    <div className="crib-missing">
                      <b>{t.missingLabel}</b> {l.missing}
                    </div>
                  )}
                  <div className="crib-foot">
                    <span>{t.reportedBy(l.author_name)}</span>
                  </div>
                  {ev.length > 0 && (
                    <details className="crib-history">
                      <summary>{t.history}</summary>
                      <ul>
                        {ev.map((e) => (
                          <li key={e.id}>
                            {dm(todayInTz(new Date(e.at)))} {formatHM(new Date(e.at))} · {t.status[e.status] ?? e.status}
                            {e.data?.back ? ' (krok späť)' : ''} · {e.actor_name}
                            {typeof e.data?.picked_by === 'string' ? ` · zobral(a) ${e.data.picked_by}` : ''}
                            {typeof e.data?.missing === 'string' ? ` · ${t.missingLabel} ${e.data.missing}` : ''}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </AdminShell>
  );
}
