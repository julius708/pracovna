import { cribLists, type CribLoan } from '@/core/cribs';
import { formatDM, weekdayShort } from '@/core/packing';
import { sk } from '@/core/i18n/sk';
import { BASE } from '@/lib/base';

/**
 * "Odklikni vrátenie" (Martina, 2026-12-03): cots whose check-out is today or past
 * and that nobody has ticked as back yet. Shown on top of the board and of
 * "Postieľky", so customer service checks with the cleaners and ticks them. Red
 * every day until someone (Angelika or customer service) ticks it back (Martina, 2026-12-03).
 */
export function CribReturnReminder({ loans, today, link = true }: { loans: CribLoan[]; today: string; link?: boolean }) {
  const due = cribLists(loans, today).toReturn;
  if (!due.length) return null;
  const t = sk.cribs.reminder;
  return (
    <section className="crib-reminder is-late" role="alert" aria-label={t.title(due.length)}>
      <b>🧸 {t.title(due.length)}</b>
      <div>{t.hint}</div>
      <ul>
        {due.map(({ loan, sets, late: l }) => (
          <li key={loan.id}>
            <b>{loan.listing_name}</b> · {t.line(sets, `${weekdayShort(loan.checkout)} ${formatDM(loan.checkout)}`)}
            {loan.picked_by ? ` · ${t.who(loan.picked_by)}` : ''}
            {l && <b className="crib-reminder-late"> · {t.late}</b>}
          </li>
        ))}
      </ul>
      {link && (
        <a href={`${BASE}/postielky`} className="crib-reminder-link">
          {t.open}
        </a>
      )}
    </section>
  );
}
