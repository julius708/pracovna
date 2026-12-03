import { redirect } from 'next/navigation';
import { loadCribs } from '@/app/_lib/cribs-data';
import { getViewer } from '@/app/_lib/viewer';
import { AdminShell } from '@/ui/AdminShell';
import { Cribs } from '@/ui/Cribs';

export const dynamic = 'force-dynamic';

/** "Postieľky" (Martina, 2026-12-03): every active user of the app sees and uses it. */
export default async function CribsPage() {
  const viewer = await getViewer();
  if (!viewer || !viewer.active) redirect('/login');
  return (
    <AdminShell viewer={viewer}>
      <Cribs data={await loadCribs()} />
    </AdminShell>
  );
}
