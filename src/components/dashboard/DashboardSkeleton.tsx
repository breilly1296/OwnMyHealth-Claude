/**
 * DashboardSkeleton - placeholder for the main area while the first data load
 * is in flight.
 *
 * The header and sidebar render immediately; this stands in for the content
 * so the page keeps its shape instead of being replaced by a full-screen
 * spinner (there used to be up to four of those in a row on a reload).
 * Announced once to assistive technology; the grey blocks are decorative.
 */
export function DashboardSkeleton() {
  const block = 'bg-slate-200/80 dark:bg-slate-700/60 rounded-2xl';
  return (
    <div role="status" className="max-w-6xl mx-auto">
      <span className="sr-only">Loading your health data…</span>
      <div aria-hidden="true" className="animate-pulse">
        <div className={`h-9 w-64 max-w-full mb-3 ${block}`} />
        <div className={`h-4 w-80 max-w-full mb-8 ${block}`} />
        <div className="grid grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
          <div className={`col-span-3 lg:col-span-1 h-32 ${block}`} />
          <div className={`h-24 lg:h-32 ${block}`} />
          <div className={`h-24 lg:h-32 ${block}`} />
          <div className={`h-24 lg:h-32 ${block}`} />
        </div>
        <div className={`h-6 w-40 mb-4 ${block}`} />
        <div className={`h-48 mb-8 ${block}`} />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className={`h-28 ${block}`} />
          <div className={`h-28 ${block}`} />
          <div className={`h-28 ${block}`} />
        </div>
      </div>
    </div>
  );
}

export default DashboardSkeleton;
