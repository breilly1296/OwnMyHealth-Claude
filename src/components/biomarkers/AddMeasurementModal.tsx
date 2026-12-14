import React, { useState } from 'react';
import { X, Edit2 } from 'lucide-react';
import type { Biomarker, NormalRange } from '../../types';
import { measurementOptions, normalRangeSources } from '../../data/measurementOptions';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { todayDateOnly } from '../../utils/format';

/**
 * Props for the AddMeasurementModal component.
 * @property isOpen - Controls modal visibility
 * @property onClose - Callback to close the modal
 * @property category - The health category for filtering available biomarkers
 * @property onAdd - Async callback fired when a new measurement is submitted;
 *   resolves once the measurement has been persisted (or rejects on failure)
 */
interface AddMeasurementModalProps {
  isOpen: boolean;
  onClose: () => void;
  category: string;
  onAdd: (measurement: Partial<Biomarker>) => Promise<void>;
}

/**
 * AddMeasurementModal - A form modal for manually entering biomarker measurements.
 *
 * Allows users to:
 * - Select a biomarker from a category-filtered dropdown
 * - Enter a numeric value with the appropriate unit
 * - Optionally customize the normal range (with source citation)
 * - Set the measurement date
 * - Add optional notes
 *
 * The modal pre-populates normal ranges based on the selected biomarker from
 * measurementOptions data, but allows users to override with custom ranges
 * (e.g., from their lab's specific reference ranges).
 *
 * @param props - The component props
 * @returns A modal dialog with the measurement entry form, or null if closed
 */
/** Is `category` one of the catalog's real categories (vs. a nav label like "Overview")? */
const isCatalogCategory = (category: string): boolean =>
  Object.prototype.hasOwnProperty.call(measurementOptions, category);

export default function AddMeasurementModal({ isOpen, onClose, category, onAdd }: AddMeasurementModalProps) {
  // The dashboard opens this modal with its NAV category ("Overview"), which is
  // not a catalog category — so the biomarker list was empty and a new user
  // had no way to enter data from the dashboard (QA 2026-09-01 D-4, OF-41).
  // When the incoming category isn't in the catalog, let the user pick one.
  const [activeCategory, setActiveCategory] = useState(isCatalogCategory(category) ? category : '');
  const [selectedBiomarker, setSelectedBiomarker] = useState('');
  const [value, setValue] = useState('');
  const [date, setDate] = useState(todayDateOnly());
  const [notes, setNotes] = useState('');
  const [isEditingRange, setIsEditingRange] = useState(false);
  // Guard against double-click duplicates. The parent's onAdd triggers an
  // async save; isSubmitting stays true across the await so the disabled
  // 'Adding…' state renders and a fast second click is blocked.
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [normalRange, setNormalRange] = useState<NormalRange>({
    min: 0,
    max: 0,
    source: normalRangeSources[0]
  });

  // WAI-ARIA dialog behavior (Escape, focus trap, focus restore, scroll-lock).
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen, onClose);

  const categoryBiomarkers = measurementOptions[activeCategory] || [];

  const handleCategoryChange = (next: string) => {
    setActiveCategory(next);
    setSelectedBiomarker('');
    setIsEditingRange(false);
    setNormalRange({ min: 0, max: 0, source: normalRangeSources[0] });
  };

  const handleBiomarkerChange = (name: string) => {
    setSelectedBiomarker(name);
    const biomarker = categoryBiomarkers.find(b => b.name === name);
    if (biomarker) {
      setNormalRange(biomarker.normalRange);
      setIsEditingRange(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const biomarker = categoryBiomarkers.find(b => b.name === selectedBiomarker);
    if (!biomarker || !value) return;

    setIsSubmitting(true);
    setError(null);
    try {
      // Keep the modal open and isSubmitting=true until the async save resolves
      // so the disabled 'Adding…' state renders and a second click is blocked.
      await onAdd({
        id: crypto.randomUUID(),
        name: biomarker.name,
        value: parseFloat(value),
        unit: biomarker.unit,
        date,
        category: activeCategory as Biomarker['category'],
        notes: notes.trim() || undefined,
        normalRange: isEditingRange ? normalRange : biomarker.normalRange,
        description: biomarker.description
      });
      // Success: reset the form and close.
      onClose();
      setSelectedBiomarker('');
      setValue('');
      setDate(todayDateOnly());
      setNotes('');
      setIsEditingRange(false);
      setNormalRange({ min: 0, max: 0, source: normalRangeSources[0] });
    } catch {
      // Failure: keep the modal open and surface an inline error.
      setError('Failed to add measurement. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-end md:items-center justify-center z-50">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-measurement-title"
        tabIndex={-1}
        className="bg-white dark:bg-slate-800 rounded-t-2xl md:rounded-lg p-4 md:p-6 w-full md:max-w-md max-h-[90vh] md:max-h-[85vh] overflow-y-auto"
      >
        <div className="flex justify-between items-center mb-4">
          <h2 id="add-measurement-title" className="text-lg md:text-xl font-semibold text-gray-900 dark:text-white">Add New Measurement</h2>
          <button onClick={onClose} className="p-2 -mr-2 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-slate-700 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          {!isCatalogCategory(category) && (
            <div className="mb-4">
              <label
                htmlFor="add-measurement-category"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
              >
                Category
              </label>
              <select
                id="add-measurement-category"
                value={activeCategory}
                onChange={(e) => handleCategoryChange(e.target.value)}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md shadow-sm p-2 bg-white dark:bg-slate-700 text-gray-900 dark:text-white"
                required
              >
                <option value="">Select a category</option>
                {Object.keys(measurementOptions).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Biomarker
            </label>
            <select
              value={selectedBiomarker}
              onChange={(e) => handleBiomarkerChange(e.target.value)}
              className="w-full border border-gray-300 dark:border-gray-600 rounded-md shadow-sm p-2 bg-white dark:bg-slate-700 text-gray-900 dark:text-white"
              required
            >
              <option value="">Select a biomarker</option>
              {categoryBiomarkers.map((biomarker) => (
                <option key={biomarker.name} value={biomarker.name}>
                  {biomarker.name}
                </option>
              ))}
            </select>
          </div>
          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Value
            </label>
            <input
              type="number"
              step="any"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="w-full border border-gray-300 dark:border-gray-600 rounded-md shadow-sm p-2 bg-white dark:bg-slate-700 text-gray-900 dark:text-white"
              required
            />
          </div>
          <div className="mb-4">
            <div className="flex justify-between items-center mb-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Normal Range
              </label>
              <button
                type="button"
                onClick={() => setIsEditingRange(!isEditingRange)}
                className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 text-sm flex items-center"
              >
                <Edit2 className="w-4 h-4 mr-1" />
                {isEditingRange ? 'Cancel Edit' : 'Edit Range'}
              </button>
            </div>
            {isEditingRange ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Min</label>
                    <input
                      type="number"
                      step="any"
                      value={normalRange.min}
                      onChange={(e) => setNormalRange(prev => ({ ...prev, min: parseFloat(e.target.value) }))}
                      className="w-full border border-gray-300 dark:border-gray-600 rounded-md shadow-sm p-2 bg-white dark:bg-slate-700 text-gray-900 dark:text-white"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Max</label>
                    <input
                      type="number"
                      step="any"
                      value={normalRange.max}
                      onChange={(e) => setNormalRange(prev => ({ ...prev, max: parseFloat(e.target.value) }))}
                      className="w-full border border-gray-300 dark:border-gray-600 rounded-md shadow-sm p-2 bg-white dark:bg-slate-700 text-gray-900 dark:text-white"
                      required
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Source</label>
                  <select
                    value={normalRange.source}
                    onChange={(e) => setNormalRange(prev => ({ ...prev, source: e.target.value }))}
                    className="w-full border border-gray-300 dark:border-gray-600 rounded-md shadow-sm p-2 bg-white dark:bg-slate-700 text-gray-900 dark:text-white"
                    required
                  >
                    {normalRangeSources.map(source => (
                      <option key={source} value={source}>{source}</option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="text-sm text-gray-600 dark:text-gray-400">
                {normalRange.min} - {normalRange.max} ({normalRange.source})
              </div>
            )}
          </div>
          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full border border-gray-300 dark:border-gray-600 rounded-md shadow-sm p-2 bg-white dark:bg-slate-700 text-gray-900 dark:text-white"
              required
            />
          </div>
          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Notes
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full border border-gray-300 dark:border-gray-600 rounded-md shadow-sm p-2 min-h-[100px] bg-white dark:bg-slate-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
              placeholder="Add any relevant notes about this measurement..."
            />
          </div>
          {error && (
            <p role="alert" className="mt-4 text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 mt-6">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-3 sm:py-2 text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-slate-700 rounded-xl sm:rounded-md hover:bg-gray-200 dark:hover:bg-slate-600 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full sm:w-auto px-4 py-3 sm:py-2 bg-blue-600 text-white rounded-xl sm:rounded-md hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed font-medium"
            >
              {isSubmitting ? 'Adding…' : 'Add Measurement'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}