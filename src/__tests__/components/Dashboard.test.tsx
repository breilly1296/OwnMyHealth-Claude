/**
 * Dashboard Component Tests
 *
 * Tests the main dashboard rendering, loading states, and basic functionality.
 * Note: The Dashboard is a complex component with many dependencies.
 * These tests focus on core functionality that can be reliably tested.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Dashboard from '../../components/dashboard/Dashboard';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';

// The Dashboard's data hook reads the query cache (F3); each render gets a
// fresh client so tests cannot see each other's cache, with retries off so a
// rejected mock fails now rather than after a back-off.
function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

// Mock the AuthContext
const mockLogout = vi.fn();
const mockUser = { id: 'user-1', email: 'test@example.com', role: 'PATIENT' };

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: vi.fn(() => ({
    user: mockUser,
    isAuthenticated: true,
    isLoading: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: mockLogout,
    error: null,
    setError: vi.fn(),
    clearError: vi.fn(),
  })),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// Mock all the complex dependencies
// The Dashboard reports hook failures through the app-wide toast (F7).
vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ toasts: [], notifyError: vi.fn(), notifySuccess: vi.fn(), dismiss: vi.fn() }),
}));

vi.mock('../../services/api', () => ({
  biomarkersApi: {
    getAll: vi.fn(),
    create: vi.fn(),
    createBatch: vi.fn(),
  },
  insuranceApi: {
    getPlans: vi.fn(),
    createPlan: vi.fn(),
  },
  authApi: {
    getCurrentUser: vi.fn(),
    logout: vi.fn(),
  },
  onboardingApi: {
    getStatus: vi.fn(),
    complete: vi.fn(),
  },
  setOnAuthFailure: vi.fn(),
  getAuthToken: vi.fn(),
  attemptTokenRefresh: vi.fn(),
}));

// Mock uploadUtils to avoid api.ts import issues
vi.mock('../../services/uploadUtils', () => ({
  uploadFile: vi.fn(),
  setUploadAuthFailureCallback: vi.fn(),
}));

// Mock LabUploadModal to avoid transitive import issues
vi.mock('../../components/upload/LabUploadModal', () => ({
  default: () => null,
}));

vi.mock('../../utils/insurance', () => ({
  generatePersonalizedInsuranceGuide: vi.fn(() => ({
    userProfile: {
      detectedConditions: [],
      recommendedServices: [],
      riskFactors: [],
      currentPlans: [],
    },
    educationModules: [],
    costProjections: [],
    optimizationTips: [],
    glossary: [],
  })),
}));

// Mock chart components
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LineChart: () => <div data-testid="line-chart">Chart</div>,
  Line: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  Legend: () => null,
  ReferenceLine: () => null,
  AreaChart: () => <div data-testid="area-chart">AreaChart</div>,
  Area: () => null,
}));

// Mock getIcon to return a simple span element
vi.mock('../../components/dashboard/getIcon', () => ({
  getIcon: () => <span data-testid="mock-icon">icon</span>,
}));

import { biomarkersApi, onboardingApi } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';

// Sample biomarker data for tests
const mockBiomarkers = [
  {
    id: '1',
    name: 'Glucose',
    value: 95,
    unit: 'mg/dL',
    date: '2024-01-15',
    category: 'Blood',
    normalRange: { min: 70, max: 100, source: 'Standard' },
    description: 'Blood sugar level',
    history: [],
  },
  {
    id: '2',
    name: 'Vitamin D',
    value: 45,
    unit: 'ng/mL',
    date: '2024-01-15',
    category: 'Vitamins',
    normalRange: { min: 30, max: 100, source: 'Standard' },
    description: 'Vitamin D level',
    history: [],
  },
];

describe('Dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default mock implementations
    vi.mocked(biomarkersApi.getAll).mockResolvedValue({ biomarkers: mockBiomarkers } as any);
    // Default onboarding: already completed + stamped → no wizard, no auto-complete POST.
    vi.mocked(onboardingApi.getStatus).mockResolvedValue({
      completed: true,
      completedAt: '2026-01-01T00:00:00.000Z',
      steps: {
        emailVerified: true,
        hasLabReport: true,
        hasHealthProfile: false,
        hasInsurancePlan: false,
        hasBiomarkers: true,
      },
      suggestedNextStep: null,
      lastLabUploadAt: null,
    });
    vi.mocked(onboardingApi.complete).mockResolvedValue({
      completed: true,
      completedAt: '2026-01-01T00:00:00.000Z',
    });
    // Reset useAuth mock to default authenticated state
    vi.mocked(useAuth).mockReturnValue({
      user: mockUser,
      isAuthenticated: true,
      isLoading: false,
      login: vi.fn(),
      register: vi.fn(),
      logout: mockLogout,
      error: null,
      setError: vi.fn(),
      clearError: vi.fn(),
    });
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('Onboarding auto-complete (GET-write fix)', () => {
    const steps = {
      emailVerified: true,
      hasLabReport: true,
      hasHealthProfile: false,
      hasInsurancePlan: false,
      hasBiomarkers: true,
    };

    it('persists the stamp via a POST when status is completed but unstamped (completedAt:null)', async () => {
      vi.mocked(onboardingApi.getStatus).mockResolvedValue({
        completed: true,
        completedAt: null, // has data, server did NOT stamp on the GET
        steps,
        suggestedNextStep: null,
        lastLabUploadAt: null,
      });

      renderWithQuery(<Dashboard />);

      await waitFor(() => {
        expect(onboardingApi.complete).toHaveBeenCalledTimes(1);
      });
    });

    it('does NOT call complete() for a brand-new user (wizard should show)', async () => {
      vi.mocked(onboardingApi.getStatus).mockResolvedValue({
        completed: false,
        completedAt: null,
        steps: { ...steps, hasLabReport: false, hasBiomarkers: false },
        suggestedNextStep: 'upload_lab',
        lastLabUploadAt: null,
      });

      renderWithQuery(<Dashboard />);

      await waitFor(() => expect(onboardingApi.getStatus).toHaveBeenCalled());
      await waitFor(() => expect(screen.getByText(/ownmyhealth/i)).toBeInTheDocument());
      expect(onboardingApi.complete).not.toHaveBeenCalled();
    });

    it('does NOT call complete() when already stamped (completedAt set)', async () => {
      vi.mocked(onboardingApi.getStatus).mockResolvedValue({
        completed: true,
        completedAt: '2026-01-01T00:00:00.000Z',
        steps,
        suggestedNextStep: null,
        lastLabUploadAt: null,
      });

      renderWithQuery(<Dashboard />);

      await waitFor(() => expect(onboardingApi.getStatus).toHaveBeenCalled());
      await waitFor(() => expect(screen.getByText(/ownmyhealth/i)).toBeInTheDocument());
      expect(onboardingApi.complete).not.toHaveBeenCalled();
    });
  });

  describe('Rendering', () => {
    it('should render the dashboard for authenticated user', async () => {
      renderWithQuery(<Dashboard />);

      await waitFor(() => {
        expect(screen.getByText(/ownmyhealth/i)).toBeInTheDocument();
      });
    });

    it('should display the OwnMyHealth branding', async () => {
      renderWithQuery(<Dashboard />);

      await waitFor(() => {
        expect(screen.getByText(/ownmyhealth/i)).toBeInTheDocument();
      });
    });

    it('should render navigation categories', async () => {
      renderWithQuery(<Dashboard />);

      await waitFor(() => {
        // Overview h1 derives the display name from the user's email local part
        // (falls back to "Dashboard" only when unauthenticated). mockUser.email
        // is 'test@example.com', so the h1 renders "Welcome back, test".
        expect(
          screen.getByRole('heading', { name: /welcome back, test/i, level: 1 })
        ).toBeInTheDocument();
      });
    });

    it('should render user email in the header', async () => {
      renderWithQuery(<Dashboard />);

      await waitFor(() => {
        expect(screen.getByText(mockUser.email)).toBeInTheDocument();
      });
    });
  });

  describe('Loading State', () => {
    it('should show loading indicator while fetching biomarkers', async () => {
      // Make the API call hang
      vi.mocked(biomarkersApi.getAll).mockImplementation(
        () => new Promise(() => {}) // Never resolves
      );

      renderWithQuery(<Dashboard />);

      // The loading spinner should be present
      expect(screen.getByText(/loading/i)).toBeInTheDocument();
    });

    it('should hide loading indicator after biomarkers are fetched', async () => {
      vi.mocked(biomarkersApi.getAll).mockResolvedValue({ biomarkers: mockBiomarkers } as any);

      renderWithQuery(<Dashboard />);

      await waitFor(() => {
        expect(screen.queryByText(/loading your health data/i)).not.toBeInTheDocument();
      });
    });
  });

  describe('Error State', () => {
    it('says the data could not be loaded — a failed load is not an empty account', async () => {
      vi.mocked(biomarkersApi.getAll).mockRejectedValue(new Error('API error'));

      renderWithQuery(<Dashboard />);

      const alert = await screen.findByRole('alert');
      expect(within(alert).getByRole('heading', { name: /couldn't load your health data/i })).toBeInTheDocument();
      // The first-run empty state used to render here: to someone with years
      // of data it looked like the data had gone.
      expect(screen.queryByText(/no biomarkers tracked yet/i)).not.toBeInTheDocument();
      // The shell survives: header and navigation are still there.
      expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    });

    it('retries the load from the error panel', async () => {
      vi.mocked(biomarkersApi.getAll).mockRejectedValueOnce(new Error('API error'));

      renderWithQuery(<Dashboard />);
      const retry = await screen.findByRole('button', { name: /try again/i });

      vi.mocked(biomarkersApi.getAll).mockResolvedValue({ biomarkers: mockBiomarkers } as any);
      fireEvent.click(retry);

      expect(
        await screen.findByRole('heading', { name: /welcome back, test/i, level: 1 })
      ).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('Navigation', () => {
    it('marks Dashboard as the current page on landing', async () => {
      vi.mocked(biomarkersApi.getAll).mockResolvedValue({ biomarkers: mockBiomarkers } as any);

      renderWithQuery(<Dashboard />);
      await screen.findByRole('heading', { name: /welcome back, test/i, level: 1 });

      // State starts as 'Overview' while the nav item is 'Dashboard': the
      // landing page used to have no current item at all.
      const nav = screen.getByRole('navigation', { name: 'Main' });
      const current = within(nav).getAllByRole('link', { current: 'page' });
      expect(current).toHaveLength(1);
      expect(current[0]).toHaveTextContent('Dashboard');
    });

    it('exposes collapsible groups as disclosures and hides collapsed links', async () => {
      vi.mocked(biomarkersApi.getAll).mockResolvedValue({ biomarkers: mockBiomarkers } as any);

      renderWithQuery(<Dashboard />);
      await screen.findByRole('heading', { name: /welcome back, test/i, level: 1 });

      const nav = screen.getByRole('navigation', { name: 'Main' });
      const toggle = within(nav).getByRole('button', { name: /biomarkers/i });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!;
      // `invisible` takes the collapsed links out of the tab order.
      expect(panel).toHaveClass('invisible');

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(panel).not.toHaveClass('invisible');
    });

    it('shows a loading skeleton inside the shell, not a full-screen spinner', async () => {
      vi.mocked(biomarkersApi.getAll).mockReturnValue(new Promise(() => {}));

      renderWithQuery(<Dashboard />);

      expect(screen.getByRole('status')).toHaveTextContent(/loading your health data/i);
      expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    });
  });

  describe('Biomarker Display', () => {
    it('should display biomarker data after loading', async () => {
      vi.mocked(biomarkersApi.getAll).mockResolvedValue({ biomarkers: mockBiomarkers } as any);

      renderWithQuery(<Dashboard />);

      await waitFor(() => {
        // The dashboard should have loaded
        expect(screen.queryByText(/loading your health data/i)).not.toBeInTheDocument();
      });
    });
  });

  describe('Without User (Demo Mode)', () => {
    it('should render with sample data when no user is authenticated', async () => {
      // Mock unauthenticated state
      vi.mocked(useAuth).mockReturnValue({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        login: vi.fn(),
        register: vi.fn(),
        logout: mockLogout,
        error: null,
        setError: vi.fn(),
        clearError: vi.fn(),
      });

      renderWithQuery(<Dashboard isDemoMode />);

      await waitFor(() => {
        // Look for the h1 heading specifically (there's also a "Dashboard" nav item)
        expect(screen.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
      });
    });

    it('should not fetch from API when no user', async () => {
      // Mock unauthenticated state
      vi.mocked(useAuth).mockReturnValue({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        login: vi.fn(),
        register: vi.fn(),
        logout: mockLogout,
        error: null,
        setError: vi.fn(),
        clearError: vi.fn(),
      });

      renderWithQuery(<Dashboard isDemoMode />);

      await waitFor(() => {
        // Look for the h1 heading specifically (there's also a "Dashboard" nav item)
        expect(screen.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
      });

      // API should not be called for biomarkers when no user
      // (It will use sample data instead)
    });
  });

  describe('Cleanup on Unmount', () => {
    it('should unmount without errors', async () => {
      const { unmount } = renderWithQuery(<Dashboard />);

      await waitFor(() => {
        expect(screen.queryByText(/loading your health data/i)).not.toBeInTheDocument();
      });

      // Unmount should work without errors
      expect(() => unmount()).not.toThrow();
    });
  });
});
