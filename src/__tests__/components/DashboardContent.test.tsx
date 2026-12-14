/**
 * DashboardContent — what the overview says about the data it is given.
 *
 * Every assertion here is a statement the page makes to the user: counts,
 * wording, which biomarkers are flagged, which categories are shown.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DashboardContent } from '../../components/dashboard/DashboardContent';
import { useBiomarkerStats } from '../../hooks/useBiomarkerStats';
import { categories } from '../../data/sampleData';
import type { Biomarker } from '../../types';

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'test@example.com', role: 'PATIENT' } }),
}));

const biomarker = (over: Partial<Biomarker>): Biomarker => ({
  id: 'b1',
  name: 'Glucose',
  value: 90,
  unit: 'mg/dL',
  date: '2026-07-13',
  category: 'Diabetes',
  normalRange: { min: 70, max: 100, source: 'Standard' },
  history: [],
  ...over,
});

const onCategorySelect = vi.fn();

function Harness({ biomarkers }: { biomarkers: Biomarker[] }) {
  const stats = useBiomarkerStats(biomarkers);
  return (
    <DashboardContent
      biomarkers={biomarkers}
      categories={categories}
      stats={stats}
      insurancePlans={[]}
      onCategorySelect={onCategorySelect}
      onOpenAddMeasurement={vi.fn()}
      onOpenPDFUpload={vi.fn()}
      onOpenLabUpload={vi.fn()}
      onOpenClinicalUpload={vi.fn()}
    />
  );
}

const categoriesSection = () =>
  screen.getByRole('region', { name: 'Categories' });

describe('DashboardContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('one healthy reading', () => {
    it('uses the singular, and does not call a single reading "stable"', () => {
      render(<Harness biomarkers={[biomarker({})]} />);

      expect(screen.getByText('Your 1 biomarker is in range')).toBeInTheDocument();
      expect(screen.queryByText(/all 1 biomarkers/i)).not.toBeInTheDocument();
      // One reading has nothing to be compared with.
      expect(screen.queryByText(/stable/i)).not.toBeInTheDocument();
    });

    it('says how recent the figures are', () => {
      render(<Harness biomarkers={[biomarker({ date: '2026-07-13' })]} />);

      expect(screen.getByText(/latest reading: jul 2026/i)).toBeInTheDocument();
    });

    it('labels a healthy category "All in range", not "0/1 out of range"', () => {
      render(<Harness biomarkers={[biomarker({})]} />);

      const tile = within(categoriesSection()).getByRole('button', { name: /diabetes/i });
      expect(tile).toHaveTextContent('All in range');
      expect(tile).not.toHaveTextContent(/out of range/i);
    });

    it('has no "Needs attention" section', () => {
      render(<Harness biomarkers={[biomarker({})]} />);

      expect(screen.queryByRole('heading', { name: 'Needs attention' })).not.toBeInTheDocument();
    });
  });

  describe('categories', () => {
    it('shows only categories that hold data until asked for the rest', () => {
      render(<Harness biomarkers={[biomarker({})]} />);

      const total = categories.filter((c) => c.group === 'biomarkers').length;
      const grid = () => within(categoriesSection()).getAllByRole('heading', { level: 3 });
      expect(grid()).toHaveLength(1);

      const toggle = screen.getByRole('button', { name: `Show all ${total} categories` });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(toggle);

      expect(grid()).toHaveLength(total);
      // The one with data stays first.
      expect(grid()[0]).toHaveTextContent('Diabetes');
      expect(
        screen.getByRole('button', { name: 'Show only categories with data' }),
      ).toHaveAttribute('aria-expanded', 'true');
    });
  });

  describe('out-of-range readings', () => {
    const flagged = [
      biomarker({}),
      biomarker({ id: 'b2', name: 'LDL Cholesterol', value: 180, category: 'Lipids', normalRange: { min: 0, max: 100, source: 'Standard' } }),
      biomarker({ id: 'b3', name: 'Vitamin D', value: 12, unit: 'ng/mL', category: 'Vitamins', normalRange: { min: 30, max: 100, source: 'Standard' } }),
    ];

    it('names the biomarkers that need attention and which way they are off', () => {
      render(<Harness biomarkers={flagged} />);

      const section = screen.getByRole('region', { name: 'Needs attention' });
      const rows = within(section).getAllByRole('listitem');
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent('LDL Cholesterol');
      expect(rows[0]).toHaveTextContent(/above the normal range/i);
      expect(rows[1]).toHaveTextContent('Vitamin D');
      expect(rows[1]).toHaveTextContent(/below the normal range/i);
      expect(within(section).queryByText('Glucose')).not.toBeInTheDocument();
    });

    it('takes the user to the category of a flagged biomarker', () => {
      render(<Harness biomarkers={flagged} />);

      const section = screen.getByRole('region', { name: 'Needs attention' });
      fireEvent.click(within(section).getByRole('button', { name: /vitamin d/i }));

      expect(onCategorySelect).toHaveBeenCalledWith('Vitamins');
    });

    it('counts the category badge from the same list', () => {
      render(<Harness biomarkers={flagged} />);

      const tile = within(categoriesSection()).getByRole('button', { name: /lipids/i });
      expect(tile).toHaveTextContent('1 of 1 out of range');
    });

    it('does not make a row clickable when its category has no page', () => {
      render(
        <Harness
          biomarkers={[
            biomarker({ id: 'b9', name: 'Unmapped Marker', value: 5, category: 'Other' as Biomarker['category'], normalRange: { min: 10, max: 20, source: 'Standard' } }),
          ]}
        />,
      );

      const section = screen.getByRole('region', { name: 'Needs attention' });
      expect(within(section).getByText('Unmapped Marker')).toBeInTheDocument();
      expect(within(section).queryByRole('button')).not.toBeInTheDocument();
    });
  });

  describe('trend line', () => {
    it('reports movement only once a biomarker has a previous reading', () => {
      render(
        <Harness
          biomarkers={[
            biomarker({
              value: 90,
              history: [
                { date: '2026-01-10', value: 130 },
                { date: '2026-07-13', value: 90 },
              ] as Biomarker['history'],
            }),
          ]}
        />,
      );

      expect(screen.getByText(/1 improved since last reading/i)).toBeInTheDocument();
    });
  });

  describe('no data', () => {
    it('leads with the upload prompt and shows no category grid', () => {
      render(<Harness biomarkers={[]} />);

      expect(screen.getByRole('heading', { name: 'No biomarkers tracked yet', level: 2 })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Categories' })).not.toBeInTheDocument();
    });
  });
});
