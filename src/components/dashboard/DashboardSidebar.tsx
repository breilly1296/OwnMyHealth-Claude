/**
 * DashboardSidebar - Navigation sidebar for the dashboard
 *
 * Renders both mobile (drawer overlay) and desktop (fixed) sidebars.
 * Uses CollapsibleNavGroup for organized category navigation.
 */

import { useEffect } from 'react';
import { Heart, Zap, X, Shield, AlertCircle, TrendingUp, FileUp, Settings } from 'lucide-react';
import CollapsibleNavGroup from './CollapsibleNavGroup';
import CategoryTab from './CategoryTab';
import { categoryToPathMap } from './categoryRouting';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import type { BiomarkerCategory, Biomarker, InsurancePlan, NavGroup } from '../../types';

interface SidebarStats {
  outOfRangeCount: number;
}

interface DashboardSidebarProps {
  navGroups: NavGroup[];
  categories: BiomarkerCategory[];
  selectedCategory: string;
  onCategorySelect: (category: string) => void;
  categoryCounts: Record<string, number>;
  showMobileSidebar: boolean;
  onCloseMobileSidebar: () => void;
  /** Data for contextual Pro Tip. Optional — falls back to generic tip. */
  biomarkers?: Biomarker[];
  insurancePlans?: InsurancePlan[];
  stats?: SidebarStats;
}

type ProTipIcon = 'upload' | 'shield' | 'alert' | 'trend' | 'zap';

interface ProTip {
  message: string;
  icon: ProTipIcon;
}

function getProTip(
  biomarkers: Biomarker[] | undefined,
  insurancePlans: InsurancePlan[] | undefined,
  stats: SidebarStats | undefined
): ProTip {
  const bio = biomarkers ?? [];
  const plans = insurancePlans ?? [];
  const outOfRangeCount = stats?.outOfRangeCount ?? 0;

  if (bio.length === 0) {
    return { message: 'Upload your lab reports to start tracking biomarkers.', icon: 'upload' };
  }
  if (outOfRangeCount > 0) {
    const noun = outOfRangeCount === 1 ? 'biomarker' : 'biomarkers';
    return {
      message: `You have ${outOfRangeCount} out-of-range ${noun} — tap any to see AI guidance.`,
      icon: 'alert',
    };
  }
  if (plans.length === 0) {
    return {
      message: 'Add your insurance plan to see coverage for your biomarkers.',
      icon: 'shield',
    };
  }
  const hasHistory = bio.some((b) => (b.history?.length ?? 0) > 0);
  if (!hasHistory) {
    return {
      message: 'Upload another lab report to start seeing trends over time.',
      icon: 'trend',
    };
  }
  return {
    message: 'All biomarkers in range! Keep tracking to maintain your health profile.',
    icon: 'zap',
  };
}

function ProTipIconFor({ icon }: { icon: ProTipIcon }) {
  switch (icon) {
    case 'upload':
      return <FileUp className="w-4 h-4 text-white" />;
    case 'shield':
      return <Shield className="w-4 h-4 text-white" />;
    case 'alert':
      return <AlertCircle className="w-4 h-4 text-white" />;
    case 'trend':
      return <TrendingUp className="w-4 h-4 text-white" />;
    case 'zap':
    default:
      return <Zap className="w-4 h-4 text-white" />;
  }
}

/**
 * Dashboard sidebar with mobile drawer and desktop fixed variants
 *
 * @example
 * <DashboardSidebar
 *   navGroups={navGroups}
 *   categories={categories}
 *   selectedCategory={selectedCategory}
 *   onCategorySelect={(cat) => {
 *     setSelectedCategory(cat);
 *     setSelectedBiomarker(null);
 *   }}
 *   categoryCounts={categoryCounts}
 *   showMobileSidebar={modals.isOpen('mobileSidebar')}
 *   onCloseMobileSidebar={() => modals.close('mobileSidebar')}
 * />
 */
export function DashboardSidebar({
  navGroups,
  categories,
  selectedCategory,
  onCategorySelect,
  categoryCounts,
  showMobileSidebar,
  onCloseMobileSidebar,
  biomarkers,
  insurancePlans,
  stats,
}: DashboardSidebarProps) {
  const proTip = getProTip(biomarkers, insurancePlans, stats);
  // A11Y: treat the mobile drawer as a modal dialog — Escape-to-close, Tab focus
  // trap, initial focus into the panel, focus restoration to the opener, and body
  // scroll-lock. The hook owns all of those, so the panel only needs the dialog ref
  // + ARIA attributes below.
  const drawerRef = useFocusTrap<HTMLElement>(showMobileSidebar, onCloseMobileSidebar);
  // The drawer exists only below the `lg` breakpoint. If the window is widened
  // past it while the drawer is open, CSS hides the overlay but the focus trap
  // and the body scroll lock would stay on — close it instead.
  useEffect(() => {
    if (!showMobileSidebar || typeof window.matchMedia !== 'function') return;
    const wide = window.matchMedia('(min-width: 1024px)');
    if (wide.matches) {
      onCloseMobileSidebar();
      return;
    }
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) onCloseMobileSidebar();
    };
    wide.addEventListener('change', onChange);
    return () => wide.removeEventListener('change', onChange);
  }, [showMobileSidebar, onCloseMobileSidebar]);

  const handleMobileCategorySelect = (category: string) => {
    onCategorySelect(category);
    onCloseMobileSidebar();
  };

  const renderNavigation = (onSelect: (category: string) => void) => (
    <nav aria-label="Main" className="space-y-1">
      {navGroups.map((group) => {
        const groupCategories = categories.filter(cat => cat.group === group.id);
        return (
          <CollapsibleNavGroup
            key={group.id}
            group={group}
            categories={groupCategories}
            selectedCategory={selectedCategory}
            onCategorySelect={onSelect}
            defaultExpanded={group.id === 'overview' || group.id === 'insurance'}
            categoryCounts={categoryCounts}
          />
        );
      })}

      {/* Settings — pinned to the bottom of the sidebar so it's reachable
          without opening the avatar dropdown. The avatar menu still works;
          this is the secondary path users naturally look for first. */}
      <div className="pt-2 mt-2 border-t border-slate-200/60 dark:border-slate-700/60">
        <CategoryTab
          category="Settings"
          icon={<Settings className="w-4 h-4" />}
          isActive={selectedCategory === 'Account Settings'}
          onClick={() => onSelect('Account Settings')}
          href={categoryToPathMap['Account Settings']}
        />
      </div>
    </nav>
  );

  return (
    <>
      {/* Mobile Sidebar Overlay */}
      {showMobileSidebar && (
        <div className="fixed inset-0 z-50 lg:hidden">
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={onCloseMobileSidebar}
          />
          {/* Drawer */}
          <aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            tabIndex={-1}
            className="absolute left-0 top-0 h-full w-72 max-w-[85vw] bg-white dark:bg-slate-900 shadow-xl animate-slide-in-left overflow-y-auto"
          >
            <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <div className="w-8 h-8 bg-gradient-to-br from-brand-500 to-brand-600 rounded-xl flex items-center justify-center">
                  <Heart className="w-4 h-4 text-white" />
                </div>
                <span className="text-lg font-bold text-slate-900 dark:text-white">Menu</span>
              </div>
              <button
                onClick={onCloseMobileSidebar}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Close menu"
              >
                <X className="w-5 h-5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
              </button>
            </div>
            <div className="p-4">
              {renderNavigation(handleMobileCategorySelect)}
            </div>
          </aside>
        </div>
      )}

      {/* Desktop Sidebar — docked from `lg` (1024px) up. At 768px it used to
          stay docked and take more than a third of the width. */}
      <aside className="hidden lg:block w-72 bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm border-r border-slate-200/60 dark:border-slate-700/60 h-[calc(100vh-4rem)] sticky top-16 overflow-y-auto sidebar-scroll">
        <div className="p-5 pb-8">
          {renderNavigation(onCategorySelect)}

          {/* Pro Tip Card */}
          <div className="mt-6 p-4 bg-gradient-to-br from-brand-50 to-brand-100/50 dark:from-slate-800 dark:to-slate-800 rounded-2xl border border-brand-200/50 dark:border-slate-700">
            <div className="flex items-center space-x-3 mb-3">
              <div className="w-8 h-8 bg-brand-500 rounded-lg flex items-center justify-center">
                <ProTipIconFor icon={proTip.icon} />
              </div>
              <span className="text-sm font-semibold text-brand-900 dark:text-white">Pro Tip</span>
            </div>
            <p className="text-xs text-brand-700 dark:text-slate-300 leading-relaxed">
              {proTip.message}
            </p>
          </div>
        </div>
      </aside>
    </>
  );
}

export default DashboardSidebar;
