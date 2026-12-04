'use client';

import { flatAlias } from '@/core/packing';
import { sk } from '@/core/i18n/sk';

export interface CleaningInfoProps {
  /** "Dnes 30.10." / "Zajtra 31.10.": the day the box belongs to. */
  dayTitle: string;
  /** The day's check-out flats that carry the Guesty "INFO PRE UPRATOVAČOV" note, by name. */
  flats: { listing_id: string; listing_name: string; info: string }[];
}

/**
 * "🧹 Info pre upratovačov" (Martina, 2026-10-30): a grey box on the board above
 * the packing section, for the selected day. Only what comes from Guesty (the
 * "INFO PRE UPRATOVAČOV" field of the day's check-out flats): no free text since
 * 2026-12-04 (Martina) - typed messages were mixed up with it, so everything for
 * the cleaners is written into "Dôležité info". Messages written before stay in
 * the database (cleaning_requests), they are just no longer shown.
 */
export function CleaningInfo({ dayTitle, flats }: CleaningInfoProps) {
  const t = sk.cleaning;
  if (flats.length === 0) return null;
  return (
    <section className="contact cleaning-box" aria-labelledby="cleaning-title">
      <h2 id="cleaning-title" className="contact-title cleaning-title">
        <span aria-hidden="true">🧹</span> {t.title}
        <span className="notice-day">{dayTitle}</span>
      </h2>
      <p className="cleaning-intro">{t.intro}</p>
      <ul className="cleaning-list">
        {flats.map((f) => {
          const alias = flatAlias(f.listing_id);
          return (
            <li key={f.listing_id} className="cleaning-item">
              <b className="cleaning-flat">
                {f.listing_name}
                {alias && <small> · {alias}</small>}
              </b>
              <div className="cleaning-text">{f.info}</div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
