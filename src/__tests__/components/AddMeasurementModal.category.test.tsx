/**
 * AddMeasurementModal opened from the dashboard (OF-41).
 *
 * The dashboard passes its NAV category ("Overview"), which is not a catalog
 * category, so the biomarker dropdown was empty and a new user had no way to
 * enter data from the dashboard. When the incoming category isn't in the
 * catalog the modal now asks for one first.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AddMeasurementModal from '../../components/biomarkers/AddMeasurementModal';

vi.mock('../../data/measurementOptions', () => ({
  measurementOptions: {
    Blood: [
      {
        name: 'Glucose',
        unit: 'mg/dL',
        normalRange: { min: 70, max: 100, source: 'Standard Reference' },
        description: 'Blood sugar level',
      },
    ],
    Lipids: [
      {
        name: 'Total Cholesterol',
        unit: 'mg/dL',
        normalRange: { min: 100, max: 200, source: 'Standard Reference' },
        description: 'Total cholesterol',
      },
    ],
  },
  normalRangeSources: ['Standard Reference', 'Lab Specific', 'Personal'],
}));

const props = { isOpen: true, onClose: vi.fn(), onAdd: vi.fn() };

describe('AddMeasurementModal — non-catalog category (dashboard "Add manually")', () => {
  it('offers a category picker and populates biomarkers once one is chosen', () => {
    render(<AddMeasurementModal {...props} category="Overview" />);

    const categorySelect = screen.getByLabelText('Category');
    expect(categorySelect).toBeInTheDocument();
    // No catalog category yet → no biomarkers to choose from.
    expect(screen.queryByRole('option', { name: 'Total Cholesterol' })).not.toBeInTheDocument();

    fireEvent.change(categorySelect, { target: { value: 'Lipids' } });

    expect(screen.getByRole('option', { name: 'Total Cholesterol' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Glucose' })).not.toBeInTheDocument();
  });

  it('does not show the category picker when opened with a real catalog category', () => {
    render(<AddMeasurementModal {...props} category="Blood" />);

    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Glucose' })).toBeInTheDocument();
  });
});
