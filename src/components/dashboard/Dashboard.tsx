/**
 * Dashboard Component
 *
 * The main application interface for OwnMyHealth. This component serves as the central hub
 * where users can:
 * - View their health score and biomarker overview
 * - Navigate between different health categories (Blood Work, Vitamins, etc.)
 * - Upload lab reports (PDF) or manually enter biomarker data
 * - View AI-powered health insights and recommendations
 * - Access insurance information
 * - Manage their account and logout
 *
 * Data Flow:
 * - In production: Fetches data from backend API with authentication
 * - In demo mode: Uses sample data for development/testing
 *
 * @module components/dashboard/Dashboard
 */

import React, { useState, useCallback, lazy, Suspense, useEffect, useRef } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import type { Biomarker } from '../../types';
import { onboardingApi } from '../../services/api';
import type { OnboardingStatus } from '../../services/api';
import { dashboardLogger } from '../../utils/logger';
import {
  useModals,
  useBiomarkerStats,
  useBiomarkerData,
  useFilteredBiomarkers,
} from '../../hooks';

// Extracted dashboard components
import { DashboardHeader } from './DashboardHeader';
import { DashboardSidebar } from './DashboardSidebar';
import { DashboardContent } from './DashboardContent';
import { DashboardSkeleton } from './DashboardSkeleton';
import { DashboardModals } from './DashboardModals';
import { useToast } from '../../contexts/ToastContext';
import { ErrorBoundary } from '../common';

// Lazy-loaded pages (only loaded when navigating to them)
const InsuranceHub = lazy(() => import('../insurance/InsuranceHub'));
const InsuranceKnowledgeBase = lazy(() => import('../insurance/InsuranceKnowledgeBase'));
const FilesPage = lazy(() => import('../files/FilesPage'));
const TrendsPage = lazy(() => import('../trends/TrendsPage'));
const AccountSettingsPage = lazy(() => import('../settings/AccountSettingsPage'));
const GoalTrackerPanel = lazy(() => import('../analytics/GoalTrackerPanel'));
const HealthNeedsPage = lazy(() => import('../health/HealthNeedsPage'));
const HealthGuidePage = lazy(() => import('../health/HealthGuidePage'));
const OnboardingWizard = lazy(() => import('../onboarding/OnboardingWizard'));
const CareTeamPage = lazy(() => import('../provider/CareTeamPage'));
const MyPatientsPage = lazy(() => import('../provider/MyPatientsPage'));
const AdminPage = lazy(() => import('../admin/AdminPage'));

// Data (for demo mode / fallback)
import { initialBiomarkers as sampleBiomarkers, navGroups, categories } from '../../data/sampleData';

// Auth
import { useAuth } from '../../contexts/AuthContext';

// URL <-> category sync. Maps live in categoryRouting.ts so the sidebar
// can compute proper link `href` values without duplicating the table.
import { pathToCategoryMap, categoryToPathMap } from './categoryRouting';
import { ignoreError } from '../../utils/errorHelpers';

/** Loading fallback for lazy-loaded pages */
// Lazy: the category view draws sparklines, which pull in the charting
// library (~350 KB). Imported statically it rode along in the dashboard chunk,
// so the overview — which draws no chart — paid for it on every sign-in.
const CategoryContent = lazy(() => import('./CategoryContent'));

function PageLoadSpinner() {
  return (
    <div role="status" className="flex items-center justify-center min-h-[60vh]">
      <div className="text-center">
        <Loader2 className="w-8 h-8 animate-spin text-brand-500 mx-auto mb-3" aria-hidden="true" />
        <p className="text-sm text-slate-500 dark:text-slate-400">Loading...</p>
      </div>
    </div>
  );
}

interface DashboardProps {
  isDemoMode?: boolean;
}

/**
 * Main Dashboard component
 *
 * Orchestrates the health tracking interface using extracted sub-components:
 * - DashboardHeader: Navigation bar with user menu
 * - DashboardSidebar: Category navigation (mobile drawer + desktop fixed)
 * - DashboardContent: Main stats overview
 * - CategoryContent: Biomarker category detail view
 * - DashboardModals: All modal dialogs
 */
export function Dashboard({ isDemoMode = false }: DashboardProps) {
  const { user, logout: authLogout } = useAuth();
  const modals = useModals();
  // Failures surface through the app-wide toast (analysis F7); the hook
  // reports the ones the API client does not already announce.
  const { notifyError } = useToast();

  // Navigation state — initialize from URL so deep links land on the right
  // page instead of always defaulting to Overview.
  const [selectedCategory, setSelectedCategory] = useState<string>(
    () => pathToCategoryMap[window.location.pathname] || 'Overview'
  );
  const [selectedBiomarker, setSelectedBiomarker] = useState<Biomarker | null>(null);
  const [trendBiomarker, setTrendBiomarker] = useState<Biomarker | null>(null);
  const [selectedBiomarkerForInsurance, setSelectedBiomarkerForInsurance] = useState<Biomarker | null>(null);

  // Data fetching and management
  // NOTE: useBiomarkerData uses useRef internally for initialBiomarkers and onError
  // to prevent infinite loops. Only user?.id triggers re-fetches.
  const {
    biomarkers,
    insurancePlans,
    isLoading,
    loadFailed,
    retryLoad,
    isRetrying,
    handleAddMeasurement,
    handlePDFExtract,
    handleClinicalFileExtract,
    handleLabOCRSuccess,
    handleInsurancePlanExtracted,
    handleDeleteInsurancePlan,
    refreshBiomarkers,
    refreshInsurancePlans,
  } = useBiomarkerData({
    user,
    initialBiomarkers: isDemoMode ? sampleBiomarkers : [],
    onError: notifyError,
  });

  // Computed stats
  const stats = useBiomarkerStats(biomarkers);
  const filteredBiomarkers = useFilteredBiomarkers(biomarkers, selectedCategory);

  // Role-gated navigation: hide provider/admin sections from patients, and
  // drop any nav group left empty after filtering (e.g. Admin for non-admins).
  const role = user?.role ?? 'PATIENT';
  const visibleCategories = categories.filter((c) => !c.roles || c.roles.includes(role));
  const visibleNavGroups = navGroups.filter((g) =>
    visibleCategories.some((c) => c.group === g.id)
  );

  // Onboarding state. Unknown until the first fetch resolves; the wizard
  // renders only when we've confirmed `completed: false`. Demo mode skips
  // onboarding entirely — the sample dataset already makes the app useful.
  const [onboardingStatus, setOnboardingStatus] = useState<OnboardingStatus | null>(null);
  const [onboardingChecked, setOnboardingChecked] = useState(isDemoMode);
  // Guards the one-time auto-complete POST below so a re-running effect (e.g.
  // when user?.id settles) can't fire it more than once per session.
  const onboardingAutoCompletedRef = useRef(false);
  useEffect(() => {
    if (isDemoMode || !user?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const status = await onboardingApi.getStatus();
        if (cancelled) return;
        setOnboardingStatus(status);
        // GET /status is now a pure read. When the account already has data
        // (completed:true) but the durable stamp hasn't been persisted yet
        // (completedAt:null), write it via the CSRF-protected POST — once per
        // session, fire-and-forget. On failure the column stays null and the
        // backend heuristic simply re-derives completed:true on the next read.
        if (
          status.completed &&
          status.completedAt === null &&
          !onboardingAutoCompletedRef.current
        ) {
          onboardingAutoCompletedRef.current = true;
          void onboardingApi.complete().catch(() => {
            onboardingAutoCompletedRef.current = false;
          });
        }
      } catch (err) {
        // Non-fatal — if the check fails, fall through to the normal
        // dashboard rather than trap the user behind a broken wizard.
        ignoreError(err, 'onboarding status check failed; showing the dashboard instead of the wizard');
      } finally {
        if (!cancelled) setOnboardingChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isDemoMode, user?.id]);

  // The landing page goes by two names: state starts as 'Overview' (the URL map
  // has no entry for '/') while the nav item is called 'Dashboard'.
  const isHome = selectedCategory === 'Overview' || selectedCategory === 'Dashboard';

  // The wizard belongs to the landing page only. It used to be chosen before
  // the page switch, so for a new account every nav click and every deep link
  // (/settings, /insurance) changed the URL and the highlight while the main
  // area kept showing the wizard — remounted, with its progress reset.
  const showOnboarding = !!onboardingStatus && !onboardingStatus.completed && isHome;

  // Event handlers
  const handleLogout = useCallback(async () => {
    try {
      await authLogout();
    } catch (error) {
      dashboardLogger.error('Logout failed', {
        error: error instanceof Error ? error.message : 'Unknown',
      });
    }
  }, [authLogout]);

  const handleCategorySelect = useCallback((category: string) => {
    setSelectedCategory(category);
    setSelectedBiomarker(null);
    const newPath = categoryToPathMap[category] || '/';
    if (window.location.pathname !== newPath) {
      window.history.pushState(null, '', newPath);
    }
  }, []);

  // Browser back/forward — keep selectedCategory in sync with URL.
  useEffect(() => {
    const handlePopState = () => {
      setSelectedCategory(pathToCategoryMap[window.location.pathname] || 'Overview');
      setSelectedBiomarker(null);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Reflect the current page in the tab title.
  useEffect(() => {
    document.title = `${isHome ? 'Dashboard' : selectedCategory} — OwnMyHealth`;
  }, [selectedCategory, isHome]);

  const handleTrendClick = useCallback((biomarker: Biomarker, e: React.MouseEvent) => {
    e.stopPropagation();
    setTrendBiomarker(biomarker);
    modals.open('trend');
  }, [modals]);

  const handleInsuranceClick = useCallback((biomarker: Biomarker, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedBiomarkerForInsurance(biomarker);
  }, []);

  const handleCloseTrendModal = useCallback(() => {
    modals.close('trend');
    setTrendBiomarker(null);
  }, [modals]);

  // Render special pages (non-biomarker categories)
  const renderSpecialPage = () => {
    // Defensive role recheck for provider/admin pages (My Patients, Admin).
    // This is INDEPENDENT of the inline nav filter (visibleCategories) above:
    // the nav filter only hides links, so a patient reaching /admin or
    // /my-patients via a deep link, browser back/forward, or a hand-typed URL
    // would otherwise mount the restricted page shell. Here we re-evaluate the
    // category's `roles` against the live user role and show an access notice
    // instead. NOTE: this is cosmetic UI hygiene only — the backend RBAC
    // middleware is the real authorization boundary and independently 403s the
    // underlying data regardless of what the UI renders.
    const cat = categories.find((c) => c.name === selectedCategory);
    if (cat?.roles && !cat.roles.includes(role)) {
      return (
        <div className="flex items-center justify-center min-h-[60vh]">
          <div className="max-w-md text-center">
            <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-200 mb-2">
              You don&apos;t have access to this page
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
              This section is restricted to {cat.roles.join(' / ').toLowerCase()} accounts.
            </p>
            <button
              onClick={() => handleCategorySelect('Overview')}
              className="px-4 py-2 bg-brand-600 text-white rounded-lg hover:bg-brand-700 transition-colors text-sm font-medium"
            >
              Back to dashboard
            </button>
          </div>
        </div>
      );
    }
    switch (selectedCategory) {
      case 'Insurance':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <InsuranceHub
              insurancePlans={insurancePlans}
              onUploadSBC={() => modals.open('sbcUpload')}
              onSmartUpload={() => modals.open('enhancedUpload')}
              onViewPlanDetails={() => modals.open('insuranceViewer')}
              onDeletePlan={handleDeleteInsurancePlan}
              onRefresh={refreshInsurancePlans}
            />
          </Suspense>
        );
      case 'Knowledge Base':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <InsuranceKnowledgeBase plans={insurancePlans} />
          </Suspense>
        );
      case 'Files':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <FilesPage onUploadClick={() => modals.open('pdfUpload')} />
          </Suspense>
        );
      case 'Trends':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <TrendsPage biomarkers={biomarkers} onUploadLab={() => modals.open('pdfUpload')} />
          </Suspense>
        );
      case 'Health Guide':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <HealthGuidePage
              biomarkers={biomarkers}
              insurancePlans={insurancePlans}
              onNavigateToSettings={() => handleCategorySelect('Account Settings')}
              onOpenLabUpload={() => modals.open('pdfUpload')}
            />
          </Suspense>
        );
      case 'Goals':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <GoalTrackerPanel
              biomarkers={biomarkers}
              onBiomarkerClick={(b) => {
                setTrendBiomarker(b);
                modals.open('trend');
              }}
            />
          </Suspense>
        );
      case 'Needs':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <HealthNeedsPage biomarkers={biomarkers} />
          </Suspense>
        );
      case 'Care Team':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <CareTeamPage onBack={() => handleCategorySelect('Overview')} />
          </Suspense>
        );
      case 'My Patients':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <MyPatientsPage />
          </Suspense>
        );
      case 'Admin':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <AdminPage />
          </Suspense>
        );
      case 'Account Settings':
        return (
          <Suspense fallback={<PageLoadSpinner />}>
            <AccountSettingsPage
              onBack={() => handleCategorySelect('Overview')}
              onLabSynced={refreshBiomarkers}
            />
          </Suspense>
        );
      default:
        return null;
    }
  };

  // Determine if showing a special page or biomarker content
  const specialPages = ['Insurance', 'Knowledge Base', 'Files', 'Trends', 'Goals', 'Needs', 'Health Guide', 'Care Team', 'My Patients', 'Admin', 'Account Settings'];
  const isSpecialPage = specialPages.includes(selectedCategory);

  // First load: the header and sidebar render straight away and the main area
  // shows a skeleton. (This used to be a full-screen spinner that replaced the
  // whole shell until every biomarker page had arrived.)
  const isFirstLoad = (isLoading && biomarkers.length === 0) || !onboardingChecked;
  // A failed load is not an empty account. Pages that are built from the
  // biomarker list say so and offer a retry; the others render as usual.
  const showLoadError = loadFailed && !isSpecialPage;

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-slate-100 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
      {/* Error Toast */}

      {/* Header */}
      <DashboardHeader
        user={user}
        onLogout={handleLogout}
        onOpenMobileSidebar={() => modals.open('mobileSidebar')}
        onOpenAccountSettings={() => handleCategorySelect('Account Settings')}
      />

      {/* Main Layout */}
      <div className="flex">
        {/* Sidebar */}
        <DashboardSidebar
          navGroups={visibleNavGroups}
          categories={visibleCategories}
          // 'Overview' and 'Dashboard' are the same page; the nav item is
          // 'Dashboard'. Without this the landing page had NO current item —
          // no highlight, no aria-current — on the most-visited screen.
          selectedCategory={isHome ? 'Dashboard' : selectedCategory}
          onCategorySelect={handleCategorySelect}
          categoryCounts={stats.categoryCounts}
          showMobileSidebar={modals.isOpen('mobileSidebar')}
          onCloseMobileSidebar={() => modals.close('mobileSidebar')}
          biomarkers={biomarkers}
          insurancePlans={insurancePlans}
          stats={{ outOfRangeCount: stats.outOfRangeCount }}
        />

        {/* Main Content */}
        <main id="main-content" className="flex-1 min-w-0 p-4 md:p-8">
          {/* Granular boundary: a render error in one page must not unmount
              the whole app (header/sidebar stay alive). Keyed by category so
              navigating to another section remounts and recovers. */}
          <ErrorBoundary
            key={selectedCategory}
            fallback={
              <div className="flex items-center justify-center min-h-[60vh]">
                <div className="max-w-md text-center">
                  <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-200 mb-2">
                    This section ran into a problem
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Try selecting a different section from the menu, or reload the
                    page. Your data is safe.
                  </p>
                </div>
              </div>
            }
          >
          {isFirstLoad ? (
            <DashboardSkeleton />
          ) : showLoadError ? (
            <div
              role="alert"
              className="max-w-xl mx-auto mt-8 text-center py-12 px-6 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/60 dark:border-slate-700"
            >
              <AlertCircle className="w-10 h-10 mx-auto mb-4 text-amber-500" aria-hidden="true" />
              <h1 className="text-lg font-semibold text-slate-900 dark:text-white mb-2">
                We couldn&apos;t load your health data
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 mb-6">
                Nothing has been lost — this is a connection or server problem, not an
                empty account. Try again in a moment.
              </p>
              <button
                type="button"
                onClick={retryLoad}
                disabled={isRetrying}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-brand-700 rounded-xl hover:bg-brand-800 disabled:opacity-60 transition-colors"
              >
                {isRetrying && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {isRetrying ? 'Trying again…' : 'Try again'}
              </button>
            </div>
          ) : showOnboarding && onboardingStatus ? (
            <Suspense fallback={<PageLoadSpinner />}>
              <OnboardingWizard
                status={onboardingStatus}
                onComplete={() => {
                  // Mark completed but keep the rest of the status so the
                  // stale-upload banner below can still read lastLabUploadAt.
                  setOnboardingStatus((prev) =>
                    prev ? { ...prev, completed: true, completedAt: new Date().toISOString() } : prev
                  );
                  refreshBiomarkers();
                }}
                onOpenHealthProfile={() => handleCategorySelect('Account Settings')}
              />
            </Suspense>
          ) : isSpecialPage ? (
            renderSpecialPage()
          ) : isHome ? (
            <DashboardContent
              biomarkers={biomarkers}
              categories={categories}
              stats={stats}
              insurancePlans={insurancePlans}
              onCategorySelect={handleCategorySelect}
              onOpenAddMeasurement={() => modals.open('addMeasurement')}
              onOpenPDFUpload={() => modals.open('pdfUpload')}
              onOpenLabUpload={() => modals.open('labUpload')}
              onOpenClinicalUpload={() => modals.open('clinicalUpload')}
              lastLabUploadAt={onboardingStatus?.lastLabUploadAt ?? null}
            />
          ) : (
            <Suspense fallback={<PageLoadSpinner />}>
            <CategoryContent
              selectedCategory={selectedCategory}
              categories={categories}
              biomarkers={biomarkers}
              filteredBiomarkers={filteredBiomarkers}
              insurancePlans={insurancePlans}
              selectedBiomarker={selectedBiomarker}
              onSelectBiomarker={setSelectedBiomarker}
              onTrendClick={handleTrendClick}
              onInsuranceClick={handleInsuranceClick}
              onOpenAddMeasurement={() => modals.open('addMeasurement')}
              onOpenPDFUpload={() => modals.open('pdfUpload')}
            />
            </Suspense>
          )}
          </ErrorBoundary>
        </main>
      </div>

      {/* Modals — wrapped so a modal render error can't take down the shell. */}
      <ErrorBoundary fallback={null}>
        <DashboardModals
        isOpen={modals.isOpen}
        close={modals.close}
        selectedCategory={selectedCategory}
        insurancePlans={insurancePlans}
        trendBiomarker={trendBiomarker}
        selectedBiomarkerForInsurance={selectedBiomarkerForInsurance}
        onAddMeasurement={handleAddMeasurement}
        onPDFExtract={handlePDFExtract}
        onClinicalFileExtract={handleClinicalFileExtract}
        onLabOCRSuccess={handleLabOCRSuccess}
        onInsurancePlanExtracted={handleInsurancePlanExtracted}
        onCloseTrendModal={handleCloseTrendModal}
        onCloseInsurancePanel={() => setSelectedBiomarkerForInsurance(null)}
        />
      </ErrorBoundary>
    </div>
  );
}

export default Dashboard;
