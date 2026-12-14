/**
 * DashboardContent - Main overview content for the dashboard
 *
 * Displays health score, biomarker summary stats, quick actions,
 * and category overview cards.
 */

import { useState } from 'react';
import {
  Activity,
  Plus,
  FileUp,
  Heart,
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  TrendingUp,
  TrendingDown,
  Minus,
} from 'lucide-react';
import type { Biomarker, BiomarkerCategory, InsurancePlan } from '../../types';
import { getIcon } from './getIcon';
import { useAuth } from '../../contexts/AuthContext';
import { useBiomarkerTrends, type BiomarkerTrends } from '../../hooks/useBiomarkerTrends';
import RecentActivity from './RecentActivity';

interface BiomarkerStats {
  totalCount: number;
  inRangeCount: number;
  outOfRangeCount: number;
  biomarkersInRangePercent: number;
  categoryCounts: Record<string, number>;
  outOfRangeBiomarkers: Biomarker[];
}

interface DashboardContentProps {
  biomarkers: Biomarker[];
  categories: BiomarkerCategory[];
  stats: BiomarkerStats;
  insurancePlans: InsurancePlan[];
  onCategorySelect: (category: string) => void;
  onOpenAddMeasurement: () => void;
  onOpenPDFUpload: () => void;
  onOpenLabUpload: () => void;
  onOpenClinicalUpload: () => void;
  /** ISO timestamp of the most recent upload, or null. Drives the "it's
   *  been a while" nudge — only shown when the user has uploaded before
   *  (null hides the banner, not show a "first upload" prompt). */
  lastLabUploadAt?: string | null;
}

const STALE_UPLOAD_THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000;

/** How many out-of-range biomarkers the overview lists before "and N more". */
const NEEDS_ATTENTION_LIMIT = 6;

/**
 * One line about movement since the previous reading. The icon carries the
 * direction, so the text has no arrow of its own (it used to read "— → Stable").
 * Returns null when no biomarker has two readings yet: with nothing to compare,
 * "Stable" would be a claim the data cannot support.
 */
function netTrendLabel(
  trends: BiomarkerTrends
): { text: string; className: string; Icon: typeof TrendingUp } | null {
  const compared = trends.improvedCount + trends.declinedCount + trends.stableCount;
  if (compared === 0) return null;
  if (trends.netDirection === 'improving') {
    return {
      text: `${trends.improvedCount} improved since last reading`,
      className: 'text-wellness-100',
      Icon: TrendingUp,
    };
  }
  if (trends.netDirection === 'declining') {
    return {
      text: `${trends.declinedCount} declined since last reading`,
      className: 'text-red-100',
      Icon: TrendingDown,
    };
  }
  if (trends.improvedCount > 0) {
    return {
      text: `Mixed: ${trends.improvedCount} improved, ${trends.declinedCount} declined`,
      className: 'text-slate-100',
      Icon: Minus,
    };
  }
  return {
    text: 'Stable since last reading',
    className: 'text-slate-100',
    Icon: Minus,
  };
}

/**
 * Month and year of the newest reading, e.g. "Jul 2026". The headline figures
 * describe the most recent value of each biomarker however old it is, so the
 * card says how recent that is. Dates are date-only strings; formatting in
 * UTC keeps the month from slipping for viewers behind UTC.
 */
function latestReadingLabel(biomarkers: Biomarker[]): string | null {
  let latest = Number.NEGATIVE_INFINITY;
  for (const b of biomarkers) {
    const t = Date.parse(b.date);
    if (!Number.isNaN(t) && t > latest) latest = t;
  }
  if (!Number.isFinite(latest)) return null;
  return new Date(latest).toLocaleDateString(undefined, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function statusSummary(stats: BiomarkerStats): string {
  if (stats.totalCount === 0) return 'No biomarkers tracked yet';
  if (stats.outOfRangeCount === 0) {
    return stats.totalCount === 1
      ? 'Your 1 biomarker is in range'
      : `All ${stats.totalCount} biomarkers in range`;
  }
  const noun = stats.outOfRangeCount === 1 ? 'biomarker needs' : 'biomarkers need';
  return `${stats.outOfRangeCount} ${noun} attention`;
}

function formatToday(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function CategoryTrendIcon({
  summary,
}: {
  summary?: { improving: number; declining: number; stable: number };
}) {
  // No second reading yet: nothing to compare, so no icon at all.
  if (!summary || summary.improving + summary.declining + summary.stable === 0) {
    return null;
  }
  if (summary.improving > summary.declining) {
    return (
      <>
        <TrendingUp className="w-3.5 h-3.5 text-wellness-600 dark:text-wellness-400" aria-hidden="true" />
        <span className="sr-only">, improving</span>
      </>
    );
  }
  if (summary.declining > summary.improving) {
    return (
      <>
        <TrendingDown className="w-3.5 h-3.5 text-red-600 dark:text-red-400" aria-hidden="true" />
        <span className="sr-only">, declining</span>
      </>
    );
  }
  return (
    <>
      <Minus className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
      <span className="sr-only">, stable</span>
    </>
  );
}

/**
 * Main dashboard overview content
 */
export function DashboardContent({
  biomarkers,
  categories,
  stats,
  insurancePlans,
  onCategorySelect,
  onOpenAddMeasurement,
  onOpenPDFUpload,
  onOpenLabUpload,
  onOpenClinicalUpload,
  lastLabUploadAt,
}: DashboardContentProps) {
  const { user } = useAuth();
  const trends = useBiomarkerTrends(biomarkers);
  const firstName = user?.email?.split('@')[0] || '';
  const greeting = firstName ? `Welcome back, ${firstName}` : 'Dashboard';
  const netTrend = netTrendLabel(trends);
  const NetTrendIcon = netTrend?.Icon;
  const latestReading = latestReadingLabel(biomarkers);
  // Categories that hold nothing are collapsed by default: for a typical
  // account that is 20-odd identical "0 biomarkers" tiles.
  const [showEmptyCategories, setShowEmptyCategories] = useState(false);

  // One range rule for the whole page: everything below is derived from the
  // stats hook's out-of-range list, not recomputed per tile.
  const outOfRangeByCategory: Record<string, number> = {};
  for (const b of stats.outOfRangeBiomarkers) {
    outOfRangeByCategory[b.category] = (outOfRangeByCategory[b.category] || 0) + 1;
  }
  const biomarkerCategories = categories.filter((cat) => cat.group === 'biomarkers');
  const categoriesWithData = biomarkerCategories.filter(
    (cat) => (stats.categoryCounts[cat.name] || 0) > 0
  );
  const emptyCategoryCount = biomarkerCategories.length - categoriesWithData.length;
  const visibleCategories = showEmptyCategories
    ? [...categoriesWithData, ...biomarkerCategories.filter((cat) => !categoriesWithData.includes(cat))]
    : categoriesWithData;
  const navigableCategories = new Set(categories.map((cat) => cat.name));
  const needsAttention = stats.outOfRangeBiomarkers.slice(0, NEEDS_ATTENTION_LIMIT);
  const allClear = stats.totalCount > 0 && stats.outOfRangeCount === 0;

  // Stale-upload nudge: only show if the user has uploaded at least once
  // (null lastLabUploadAt means "never uploaded" — that's a different
  // empty-state message handled below, not a "time to upload again" nudge).
  const showStaleUploadNudge =
    !!lastLabUploadAt &&
    Date.now() - new Date(lastLabUploadAt).getTime() > STALE_UPLOAD_THRESHOLD_MS;

  return (
    <div className="max-w-6xl mx-auto animate-fade-in">
      {showStaleUploadNudge && (
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 rounded-xl bg-brand-50 dark:bg-brand-900/20 border border-brand-200 dark:border-brand-800">
          <p className="text-sm text-brand-800 dark:text-brand-200">
            It's been a while since your last lab upload. Have new results?
          </p>
          <button
            type="button"
            onClick={onOpenPDFUpload}
            className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white bg-brand-600 rounded-xl hover:bg-brand-700 transition-colors"
          >
            Upload Now
          </button>
        </div>
      )}

      {/* Welcome Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white">{greeting}</h1>
        <p className="text-slate-500 dark:text-slate-400 mt-1">
          <span>{formatToday()}</span>
          <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
          <span>{statusSummary(stats)}</span>
        </p>
      </div>

      {/* ONB-7: at zero data, lead with the upload CTA instead of burying it
          below the stat cards, Quick Actions, and ~24 empty category cards. */}
      {biomarkers.length === 0 && (
        <div className="text-center py-16 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/60 dark:border-slate-700 mb-8">
          <Activity className="w-12 h-12 mx-auto mb-4 text-slate-300 dark:text-slate-600" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-2">
            No biomarkers tracked yet
          </h2>
          <p className="text-slate-500 dark:text-slate-400 mb-6 max-w-md mx-auto">
            Upload a lab report to see your health data at a glance.
          </p>
          <div className="flex flex-col-reverse sm:flex-row gap-2 justify-center">
            <button
              onClick={onOpenAddMeasurement}
              className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-300 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
            >
              <Plus className="w-4 h-4 mr-2" aria-hidden="true" />
              Add manually
            </button>
            <button
              onClick={onOpenPDFUpload}
              className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-brand-600 rounded-xl hover:bg-slate-800 dark:hover:bg-brand-700 transition-colors"
            >
              Upload Lab Report
            </button>
          </div>
        </div>
      )}

      {/* Stats Cards. Below `lg` the headline card takes the full row and the
          three counts share the next one, so the first phone screen is not
          four stacked full-width cards. */}
      <div className="grid grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
        {/* Biomarkers in Range. brand-700→800: white text on the old
            brand-500→600 gradient was 2.8–4.1:1, under the 4.5:1 AA minimum. */}
        <div className="col-span-3 lg:col-span-1 bg-gradient-to-br from-brand-700 to-brand-800 rounded-2xl p-5 text-white shadow-lg shadow-brand-500/20">
          <div className="flex items-center justify-between mb-3">
            <Heart className="w-8 h-8 opacity-80" aria-hidden="true" />
            <span className="text-3xl font-bold">
              {stats.biomarkersInRangePercent >= 0 ? `${stats.biomarkersInRangePercent}%` : '—'}
            </span>
          </div>
          <p className="text-sm text-white/95">Biomarkers in Range</p>
          <p className="text-xs text-white/85 mt-1">
            {stats.biomarkersInRangePercent >= 0
              ? `${stats.inRangeCount} of ${stats.totalCount} within normal range`
              : 'Add data to calculate'}
          </p>
          {latestReading && (
            <p className="text-xs text-white/85 mt-1">Latest reading: {latestReading}</p>
          )}
          {netTrend && NetTrendIcon && (
            <div className={`mt-2 flex items-center gap-1 text-xs ${netTrend.className}`}>
              <NetTrendIcon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{netTrend.text}</span>
            </div>
          )}
        </div>

        {/* Total Biomarkers */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl p-3 sm:p-5 border border-slate-200/60 dark:border-slate-700">
          <div className="flex items-center justify-between mb-2 sm:mb-3">
            <Activity className="hidden sm:block w-8 h-8 text-slate-400 dark:text-slate-500" aria-hidden="true" />
            <span className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              {stats.totalCount}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">Total Biomarkers</p>
        </div>

        {/* In Range — neutral styling at zero so an empty dataset doesn't
            read as "healthy". */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl p-3 sm:p-5 border border-slate-200/60 dark:border-slate-700">
          <div className="flex items-center justify-between mb-2 sm:mb-3">
            <div aria-hidden="true" className={`hidden sm:flex w-8 h-8 rounded-full items-center justify-center ${
              stats.totalCount > 0
                ? 'bg-wellness-100 dark:bg-wellness-900/30'
                : 'bg-slate-100 dark:bg-slate-700'
            }`}>
              <div className={`w-3 h-3 rounded-full ${
                stats.totalCount > 0 ? 'bg-wellness-500' : 'bg-slate-400 dark:bg-slate-500'
              }`} />
            </div>
            <span className={`text-2xl sm:text-3xl font-bold ${
              stats.totalCount > 0
                ? 'text-wellness-700 dark:text-wellness-400'
                : 'text-slate-400 dark:text-slate-500'
            }`}>
              {stats.totalCount > 0 ? stats.inRangeCount : '—'}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">In Range</p>
        </div>

        {/* Needs Attention — red only when something does. A red "0" beside an
            alert icon read as a warning on an all-clear account; at zero it is
            a quiet check. No data stays neutral (no data ≠ all-good). */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl p-3 sm:p-5 border border-slate-200/60 dark:border-slate-700">
          <div className="flex items-center justify-between mb-2 sm:mb-3">
            {allClear ? (
              <CheckCircle2 className="hidden sm:block w-8 h-8 text-wellness-500" aria-hidden="true" />
            ) : (
              <AlertCircle className={`hidden sm:block w-8 h-8 ${
                stats.outOfRangeCount > 0 ? 'text-red-500' : 'text-slate-400 dark:text-slate-500'
              }`} aria-hidden="true" />
            )}
            <span className={`text-2xl sm:text-3xl font-bold ${
              stats.outOfRangeCount > 0
                ? 'text-red-600 dark:text-red-400'
                : stats.totalCount > 0
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-400 dark:text-slate-500'
            }`}>
              {stats.totalCount > 0 ? stats.outOfRangeCount : '—'}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">Needs Attention</p>
        </div>
      </div>

      {/* Needs attention — WHICH biomarkers, not just how many. The count above
          used to be the only signal; finding the flagged ones meant opening
          category pages one by one. */}
      {needsAttention.length > 0 && (
        <section aria-labelledby="needs-attention-heading" className="mb-8">
          <h2 id="needs-attention-heading" className="text-lg font-semibold text-slate-900 dark:text-white mb-4">
            Needs attention
          </h2>
          <ul className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/60 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-700/60">
            {needsAttention.map((b) => {
              const direction = b.value < b.normalRange.min ? 'Below' : 'Above';
              const body = (
                <>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-slate-900 dark:text-white truncate">
                      {b.name}
                    </span>
                    <span className="block text-xs text-slate-600 dark:text-slate-400">
                      {b.value} {b.unit} · {direction} the normal range ({b.normalRange.min}–{b.normalRange.max} {b.unit})
                    </span>
                  </span>
                  <span className="flex items-center gap-2 flex-shrink-0 text-xs text-slate-600 dark:text-slate-400">
                    {b.category}
                    {navigableCategories.has(b.category) && (
                      <ChevronRight className="w-4 h-4" aria-hidden="true" />
                    )}
                  </span>
                </>
              );
              const rowClass = 'w-full flex items-center justify-between gap-4 px-4 py-3 text-left';
              return (
                <li key={b.id}>
                  {navigableCategories.has(b.category) ? (
                    <button
                      type="button"
                      onClick={() => onCategorySelect(b.category)}
                      className={`${rowClass} hover:bg-slate-50 dark:hover:bg-slate-700/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-400 transition-colors`}
                    >
                      {body}
                    </button>
                  ) : (
                    <div className={rowClass}>{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {stats.outOfRangeCount > needsAttention.length && (
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              and {stats.outOfRangeCount - needsAttention.length} more — open a category below to see them.
            </p>
          )}
        </section>
      )}

      {/* Recent Activity */}
      <RecentActivity
        biomarkers={biomarkers}
        insurancePlans={insurancePlans}
        onViewAll={() => onCategorySelect('Trends')}
        onOpenAddMeasurement={onOpenAddMeasurement}
      />

      {/* Quick Actions */}
      <div className="mb-8">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-4">
          Quick Actions
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 md:gap-3 max-w-2xl">
          <button
            type="button"
            onClick={onOpenAddMeasurement}
            className="bg-white dark:bg-slate-800 rounded-xl md:rounded-2xl border border-slate-200/60 dark:border-slate-700 p-3 md:p-4 hover:border-wellness-300 dark:hover:border-wellness-500 hover:shadow-sm transition-all group text-left min-h-[88px]"
          >
            <div className="w-8 h-8 md:w-9 md:h-9 rounded-lg bg-wellness-50 dark:bg-wellness-900/30 flex items-center justify-center mb-2 md:mb-3 group-hover:bg-wellness-100 dark:group-hover:bg-wellness-900/50 transition-colors">
              <Plus className="w-4 h-4 text-wellness-600 dark:text-slate-300" aria-hidden="true" />
            </div>
            <p className="text-xs md:text-sm font-medium text-slate-900 dark:text-white">Add a reading</p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 hidden sm:block">Type it in</p>
          </button>
          <button
            type="button"
            onClick={onOpenLabUpload}
            className="bg-white dark:bg-slate-800 rounded-xl md:rounded-2xl border border-slate-200/60 dark:border-slate-700 p-3 md:p-4 hover:border-brand-300 dark:hover:border-brand-500 hover:shadow-sm transition-all group text-left min-h-[88px]"
          >
            <div className="w-8 h-8 md:w-9 md:h-9 rounded-lg bg-brand-50 dark:bg-brand-900/30 flex items-center justify-center mb-2 md:mb-3 group-hover:bg-brand-100 dark:group-hover:bg-brand-900/50 transition-colors">
              <FileUp className="w-4 h-4 text-brand-600 dark:text-slate-300" aria-hidden="true" />
            </div>
            <p className="text-xs md:text-sm font-medium text-slate-900 dark:text-white">Scan lab results</p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 hidden sm:block">Photo or scanned PDF</p>
          </button>
          <button
            type="button"
            onClick={onOpenPDFUpload}
            className="bg-white dark:bg-slate-800 rounded-xl md:rounded-2xl border border-slate-200/60 dark:border-slate-700 p-3 md:p-4 hover:border-slate-300 dark:hover:border-slate-600 hover:shadow-sm transition-all group text-left min-h-[88px]"
          >
            <div className="w-8 h-8 md:w-9 md:h-9 rounded-lg bg-slate-100 dark:bg-slate-700 flex items-center justify-center mb-2 md:mb-3 group-hover:bg-slate-200 dark:group-hover:bg-slate-600 transition-colors">
              <FileUp className="w-4 h-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
            </div>
            <p className="text-xs md:text-sm font-medium text-slate-900 dark:text-white">Upload lab report</p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 hidden sm:block">PDF from your lab</p>
          </button>
          <button
            type="button"
            onClick={onOpenClinicalUpload}
            className="bg-white dark:bg-slate-800 rounded-xl md:rounded-2xl border border-slate-200/60 dark:border-slate-700 p-3 md:p-4 hover:border-purple-300 dark:hover:border-purple-500 hover:shadow-sm transition-all group text-left min-h-[88px]"
          >
            <div className="w-8 h-8 md:w-9 md:h-9 rounded-lg bg-purple-50 dark:bg-purple-900/30 flex items-center justify-center mb-2 md:mb-3 group-hover:bg-purple-100 dark:group-hover:bg-purple-900/50 transition-colors">
              <Activity className="w-4 h-4 text-purple-600 dark:text-slate-300" aria-hidden="true" />
            </div>
            <p className="text-xs md:text-sm font-medium text-slate-900 dark:text-white">Clinical files</p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 hidden sm:block">DEXA · EKG</p>
          </button>
        </div>
      </div>

      {/* Category Cards — hidden at zero data (ONB-7). Categories that hold
          data come first; the empty ones sit behind a toggle. */}
      {biomarkers.length > 0 && (
      <section aria-labelledby="categories-heading">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 id="categories-heading" className="text-lg font-semibold text-slate-900 dark:text-white">
            Categories
          </h2>
          {emptyCategoryCount > 0 && (
            <button
              type="button"
              onClick={() => setShowEmptyCategories((v) => !v)}
              aria-expanded={showEmptyCategories}
              aria-controls="category-grid"
              className="inline-flex items-center min-h-[24px] text-sm font-medium text-brand-700 dark:text-brand-400 hover:text-brand-800 dark:hover:text-brand-300 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              {showEmptyCategories
                ? 'Show only categories with data'
                : `Show all ${biomarkerCategories.length} categories`}
            </button>
          )}
        </div>
        <div id="category-grid" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleCategories.map((category) => {
              const count = stats.categoryCounts[category.name] || 0;
              const outOfRange = outOfRangeByCategory[category.name] || 0;
              const icon = getIcon(category.icon);
              const inRangeCount = count - outOfRange;
              const inRangePercent = count > 0 ? Math.round((inRangeCount / count) * 100) : 0;
              const trendSummary = trends.categoryTrends[category.name];

              return (
                <button
                  type="button"
                  key={category.name}
                  onClick={() => onCategorySelect(category.name)}
                  className="bg-white dark:bg-slate-800 rounded-2xl p-5 border border-slate-200/60 dark:border-slate-700 hover:border-brand-300 dark:hover:border-brand-600 hover:shadow-lg transition-all text-left group focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                >
                  <div className="flex items-start justify-between mb-3">
                    <div aria-hidden="true" className="w-10 h-10 rounded-xl flex items-center justify-center bg-brand-100 dark:bg-brand-900/30 text-brand-600 dark:text-brand-400">
                      {icon}
                    </div>
                    {count > 0 && (
                      <span
                        className={`px-2 py-0.5 text-xs font-medium rounded-full ${
                          outOfRange > 0
                            ? 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400'
                            : 'bg-wellness-100 dark:bg-wellness-900/30 text-wellness-800 dark:text-wellness-400'
                        }`}
                      >
                        {outOfRange > 0 ? `${outOfRange} of ${count} out of range` : 'All in range'}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="font-semibold text-slate-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors">
                      {category.name}
                    </h3>
                    <CategoryTrendIcon summary={trendSummary} />
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                    {count} biomarker{count !== 1 ? 's' : ''}
                  </p>

                  {/* Progress bar — % in range for this category. Decorative:
                      the badge above says the same thing in words. */}
                  {count > 0 && (
                    <div aria-hidden="true" className="mt-3 h-[3px] w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${outOfRange > 0 ? 'bg-red-500' : 'bg-wellness-500'} transition-all`}
                        style={{ width: `${inRangePercent}%` }}
                      />
                    </div>
                  )}
                </button>
              );
            })}
        </div>
      </section>
      )}
    </div>
  );
}

export default DashboardContent;
