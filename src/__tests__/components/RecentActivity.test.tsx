/**
 * RecentActivity range badge tri-state (OF-30).
 *
 * A biomarker with no reference range must read "Range unknown", not
 * "Out of range" — the red badge is a clinical statement the data cannot back.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import RecentActivity from '../../components/dashboard/RecentActivity';
import type { Biomarker } from '../../types';
import { todayDateOnly, dateOnlyPlusDays } from '../../utils/format';

const biomarker = (over: Partial<Biomarker>): Biomarker =>
  ({
    id: 'b1',
    name: 'Total Cholesterol',
    value: 150,
    unit: 'mg/dL',
    date: '2026-08-01',
    category: 'Lipids',
    normalRange: { min: 100, max: 200, source: 'test' },
    ...over,
  }) as unknown as Biomarker;

const props = {
  insurancePlans: [],
  onViewAll: vi.fn(),
  onOpenAddMeasurement: vi.fn(),
};

describe('RecentActivity — range badge (OF-30)', () => {
  it('shows "In range" for a value inside its reference range', () => {
    render(<RecentActivity {...props} biomarkers={[biomarker({})]} />);
    // The badge is rendered in more than one layout slot, so match all.
    expect(screen.getAllByText('In range').length).toBeGreaterThan(0);
  });

  it('shows "Out of range" for a value outside it', () => {
    render(<RecentActivity {...props} biomarkers={[biomarker({ value: 260 })]} />);
    expect(screen.getAllByText('Out of range').length).toBeGreaterThan(0);
  });

  it('shows "Range unknown" — not "Out of range" — when no reference range exists', () => {
    const noRange = biomarker({ normalRange: undefined });
    render(<RecentActivity {...props} biomarkers={[noRange]} />);
    expect(screen.getAllByText('Range unknown').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Out of range')).toHaveLength(0);
  });
});

describe('RecentActivity — date-only readings are labelled by LOCAL calendar day (OF-39)', () => {
  const props = { insurancePlans: [], onViewAll: vi.fn(), onOpenAddMeasurement: vi.fn() };

  it('a reading dated today reads "today", never "yesterday"', () => {
    // Under UTC-midnight parsing, a viewer behind UTC saw "yesterday" for a
    // reading they entered that same evening (QA 2026-09-01 D-10).
    render(<RecentActivity {...props} biomarkers={[biomarker({ date: todayDateOnly() })]} />);
    expect(screen.getAllByText(/^today$/i).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/yesterday/i)).toHaveLength(0);
  });

  it('a reading dated yesterday reads "yesterday"', () => {
    render(<RecentActivity {...props} biomarkers={[biomarker({ date: dateOnlyPlusDays(-1) })]} />);
    expect(screen.getAllByText(/^yesterday$/i).length).toBeGreaterThan(0);
  });
});
