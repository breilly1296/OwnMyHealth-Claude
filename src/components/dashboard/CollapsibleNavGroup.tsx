import React, { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { BiomarkerCategory, NavGroup } from '../../types';
import CategoryTab from './CategoryTab';
import { getIcon } from './getIcon';
import { categoryToPathMap } from './categoryRouting';

interface CollapsibleNavGroupProps {
  group: NavGroup;
  categories: BiomarkerCategory[];
  selectedCategory: string;
  onCategorySelect: (category: string) => void;
  defaultExpanded?: boolean;
  categoryCounts?: Record<string, number>;
}

/**
 * CollapsibleNavGroup - A collapsible navigation group for the sidebar.
 *
 * Groups related navigation items together with an expandable/collapsible header.
 * Non-collapsible groups (like Overview) always show their items.
 */
export default function CollapsibleNavGroup({
  group,
  categories,
  selectedCategory,
  onCategorySelect,
  defaultExpanded = true,
  categoryCounts = {},
}: CollapsibleNavGroupProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const panelId = useId();

  // Check if any category in this group is currently selected
  const hasActiveChild = categories.some(cat => cat.name === selectedCategory);

  // Auto-expand if a child is selected (intentionally not including isExpanded to avoid loop)
  React.useEffect(() => {
    if (hasActiveChild && !isExpanded) {
      setIsExpanded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasActiveChild]);

  const toggleExpanded = () => {
    if (group.collapsible) {
      setIsExpanded(!isExpanded);
    }
  };

  // For non-collapsible groups with single item (like Dashboard), render directly
  if (!group.collapsible && categories.length === 1) {
    return (
      <div className="mb-2">
        {categories.map((category) => (
          <CategoryTab
            key={category.name}
            category={category.name}
            icon={getIcon(category.icon)}
            isActive={selectedCategory === category.name}
            onClick={() => onCategorySelect(category.name)}
            count={categoryCounts[category.name]}
            href={categoryToPathMap[category.name]}
          />
        ))}
      </div>
    );
  }

  const headerLabel = (
    <div className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className={`transition-colors duration-200 ${hasActiveChild ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 dark:text-slate-300'}`}
      >
        {getIcon(group.icon)}
      </span>
      <span>{group.label}</span>
      {!isExpanded && hasActiveChild && (
        <>
          <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-brand-500 animate-pulse" />
          <span className="sr-only">(contains the current page)</span>
        </>
      )}
    </div>
  );
  const headerClass =
    'w-full flex items-center justify-between px-4 py-2.5 text-xs font-semibold uppercase tracking-wider rounded-lg';

  return (
    <div className="mb-2">
      {/* Group Header. A group that cannot collapse is a label, not a control:
          it used to be a focusable button that did nothing. */}
      {group.collapsible ? (
        <button
          type="button"
          onClick={toggleExpanded}
          aria-expanded={isExpanded}
          aria-controls={panelId}
          className={`${headerClass} transition-all duration-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
            hasActiveChild && !isExpanded
              ? 'text-brand-700 dark:text-brand-400 bg-brand-50 dark:bg-brand-900/30'
              : 'text-slate-500 dark:text-slate-300'
          }`}
        >
          {headerLabel}
          <span aria-hidden="true" className="text-slate-500 dark:text-slate-400 transition-transform duration-200">
            {isExpanded ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
          </span>
        </button>
      ) : (
        <div className={`${headerClass} text-slate-500 dark:text-slate-300`}>{headerLabel}</div>
      )}

      {/* Group Items. `invisible` when collapsed takes the links out of the tab
          order and the accessibility tree — max-height and opacity alone left
          every collapsed link focusable but unseen (25 invisible tab stops for
          a patient). Visibility flips at the end of the collapse transition. */}
      <div
        id={panelId}
        className={`overflow-hidden transition-all duration-300 ease-in-out ${
          isExpanded ? 'max-h-[2000px] opacity-100 visible' : 'max-h-0 opacity-0 invisible'
        }`}
      >
        <div className="mt-1 ml-2 space-y-1 border-l-2 border-slate-100 dark:border-slate-700 pl-2">
          {categories.map((category) => (
            <CategoryTab
              key={category.name}
              category={category.name}
              icon={getIcon(category.icon)}
              isActive={selectedCategory === category.name}
              onClick={() => onCategorySelect(category.name)}
              count={categoryCounts[category.name]}
              href={categoryToPathMap[category.name]}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
