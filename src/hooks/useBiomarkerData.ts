/**
 * useBiomarkerData — the Dashboard's mutations over the cached biomarker and
 * insurance-plan lists (analysis F3 — Tier 2, item 7, Dashboard half).
 *
 * This hook used to own the data: two fetch effects, three state slots and
 * a per-mutation patching of local arrays — 600 lines that were the de-facto
 * store for one page. The lists now live in the query cache
 * (src/hooks/queries/biomarkers.ts) and this hook is what remains: the
 * handlers the Dashboard's modals call, each writing the server's response
 * into the cache. The public shape is unchanged so the Dashboard's props
 * are untouched.
 *
 * Demo mode and the unauthenticated preview keep a local list (the queries
 * are disabled) so the sample data never touches the network.
 */

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Biomarker, InsurancePlan } from '../types';
import { biomarkersApi, insuranceApi } from '../services/api';
import { dashboardLogger } from '../utils/logger';
import { extractErrorMessage } from '../utils/errorHelpers';
import { transformPlanForDisplay } from '../utils/insurance/insuranceUtils';
import { normalizeDateToISO } from '../utils/biomarkers/dateNormalizer';
import { todayDateOnly } from '../utils/format';
import {
  appendPlansToCache,
  biomarkerKeys,
  fetchAllBiomarkers,
  insurancePlanKeys,
  mergeBiomarkersById,
  mergeBiomarkersIntoCache,
  removePlanFromCache,
  useBiomarkersQuery,
  useInsurancePlansQuery,
} from './queries/biomarkers';

export { fetchAllBiomarkers, mergeBiomarkersById };

// Demo mode flag - only enabled in development when explicitly set
const DEMO_MODE = import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE === 'true';

// Backend rejects batch creates over 100 items (schemas.biomarker.batchCreate),
// so larger extractions must be split into sequential calls.
const BIOMARKER_BATCH_LIMIT = 100;

const TRUNCATION_WARNING =
  'Too many biomarker records to load — displayed data may be incomplete.';

interface UseBiomarkerDataOptions {
  user: { id: string; email: string; role: string } | null | undefined;
  initialBiomarkers: Biomarker[];
  onError: (message: string) => void;
}

interface UseBiomarkerDataReturn {
  biomarkers: Biomarker[];
  insurancePlans: InsurancePlan[];
  isLoading: boolean;
  /** The biomarker list could not be loaded and there is nothing cached to
   *  show. NOT the same as an empty account: the dashboard must say so
   *  instead of rendering the "no biomarkers yet" first-run state. */
  loadFailed: boolean;
  /** Try the failed load again. */
  retryLoad: () => void;
  /** A retry of the failed load is in flight. */
  isRetrying: boolean;
  handleAddMeasurement: (measurement: Partial<Biomarker>) => Promise<void>;
  handlePDFExtract: (extractedBiomarkers: Partial<Biomarker>[]) => Promise<void>;
  handleClinicalFileExtract: (extractedBiomarkers: Partial<Biomarker>[]) => void;
  handleLabOCRSuccess: (extractedBiomarkers: {
    id: string;
    name: string;
    value: number;
    unit: string;
    category: string;
    isOutOfRange: boolean;
  }[]) => void;
  handleInsurancePlanExtracted: (plan: InsurancePlan) => Promise<void>;
  handleDeleteInsurancePlan: (planId: string) => Promise<void>;
  refreshBiomarkers: () => Promise<void>;
  refreshInsurancePlans: () => Promise<void>;
}

function toBatchPayload(rows: Biomarker[]) {
  return rows.map((b) => ({
    name: b.name,
    value: b.value,
    unit: b.unit,
    date: b.date,
    category: b.category,
    normalRange: {
      min: b.normalRange.min,
      max: b.normalRange.max,
      source: b.normalRange.source,
    },
    // Without an explicit sourceType the backend defaults rows to MANUAL,
    // losing the lab-upload provenance.
    sourceType: 'LAB_UPLOAD' as const,
    sourceFile: b.sourceFile,
    extractionConfidence: b.extractionConfidence,
  }));
}

export function useBiomarkerData({
  user,
  initialBiomarkers,
  onError,
}: UseBiomarkerDataOptions): UseBiomarkerDataReturn {
  const client = useQueryClient();
  const live = !DEMO_MODE && !!user;

  // The error callback is a new reference every render; keep the latest
  // without making it a dependency of anything below.
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  // Demo / preview: a local list seeded from the sample data. Live: the cache.
  const [localBiomarkers, setLocalBiomarkers] = useState<Biomarker[]>(initialBiomarkers);
  const [localPlans, setLocalPlans] = useState<InsurancePlan[]>([]);
  useEffect(() => {
    if (!live) setLocalBiomarkers(initialBiomarkers);
  }, [initialBiomarkers, live]);

  const biomarkersQuery = useBiomarkersQuery(live);
  const plansQuery = useInsurancePlansQuery(live);

  // Load failures: reported once per failure, honestly (JC-5: an authenticated
  // user has no sample set, so never claim "showing sample data").
  const reportedBiomarkerError = useRef<unknown>(null);
  useEffect(() => {
    if (!biomarkersQuery.error || reportedBiomarkerError.current === biomarkersQuery.error) return;
    reportedBiomarkerError.current = biomarkersQuery.error;
    // The API client rejects with plain objects, not Error instances, so
    // `instanceof Error` always fell through to the generic text and the
    // server's reason was lost.
    const errorMsg = extractErrorMessage(biomarkersQuery.error, 'Failed to load biomarkers');
    dashboardLogger.error('Error fetching biomarkers', { error: errorMsg });
    onErrorRef.current(`Couldn't load your biomarkers — ${errorMsg}. Please try again.`);
  }, [biomarkersQuery.error]);

  const reportedPlansError = useRef<unknown>(null);
  useEffect(() => {
    if (!plansQuery.error || reportedPlansError.current === plansQuery.error) return;
    reportedPlansError.current = plansQuery.error;
    const errorMsg = plansQuery.error instanceof Error ? plansQuery.error.message : 'Failed to load insurance plans';
    dashboardLogger.error('Error fetching insurance plans', { error: errorMsg });
    // Non-blocking: the dashboard renders without insurance data.
    onErrorRef.current('Insurance data unavailable — some cost features may be limited');
  }, [plansQuery.error]);

  const reportedTruncation = useRef<unknown>(null);
  useEffect(() => {
    const data = biomarkersQuery.data;
    if (!data?.truncated || reportedTruncation.current === data) return;
    reportedTruncation.current = data;
    onErrorRef.current(TRUNCATION_WARNING);
  }, [biomarkersQuery.data]);

  const biomarkers = useMemo(
    () => (live ? biomarkersQuery.data?.biomarkers ?? [] : localBiomarkers),
    [live, biomarkersQuery.data, localBiomarkers]
  );
  const insurancePlans = useMemo(
    () => (live ? plansQuery.data ?? [] : localPlans),
    [live, plansQuery.data, localPlans]
  );
  const isLoading = live ? biomarkersQuery.isPending : false;
  const loadFailed = live && biomarkersQuery.isError && !biomarkersQuery.data;
  const isRetrying = loadFailed && biomarkersQuery.isFetching;
  const refetchBiomarkers = biomarkersQuery.refetch;
  const retryLoad = useCallback(() => {
    void refetchBiomarkers();
  }, [refetchBiomarkers]);

  // Writes go to whichever list is in use.
  const addBiomarkers = useCallback(
    (rows: Biomarker[]) => {
      if (live) mergeBiomarkersIntoCache(client, rows);
      else setLocalBiomarkers((prev) => mergeBiomarkersById(prev, rows));
    },
    [client, live]
  );
  const addPlans = useCallback(
    (plans: InsurancePlan[]) => {
      if (live) appendPlansToCache(client, plans);
      else setLocalPlans((prev) => [...prev, ...plans]);
    },
    [client, live]
  );

  const refreshBiomarkers = useCallback(async () => {
    if (!live) return;
    try {
      await client.refetchQueries({ queryKey: biomarkerKeys.list() }, { throwOnError: true });
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Failed to refresh biomarkers';
      dashboardLogger.error('Error refreshing biomarkers', { error: errorMsg });
      onErrorRef.current(errorMsg);
    }
  }, [client, live]);

  // e.g. after adding/editing a plan via a modal (InsuranceHub.onRefresh).
  const refreshInsurancePlans = useCallback(async () => {
    if (!live) return;
    try {
      await client.refetchQueries({ queryKey: insurancePlanKeys.list() }, { throwOnError: true });
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Failed to refresh insurance plans';
      dashboardLogger.error('Error refreshing insurance plans', { error: errorMsg });
      onErrorRef.current(errorMsg);
    }
  }, [client, live]);

  // Add single measurement
  const handleAddMeasurement = useCallback(async (measurement: Partial<Biomarker>) => {
    const newBiomarker: Biomarker = {
      ...measurement,
      id: measurement.id || crypto.randomUUID(),
      history: [],
    } as Biomarker;

    if (!live) {
      addBiomarkers([newBiomarker]);
      return;
    }

    try {
      const created = await biomarkersApi.create({
        name: newBiomarker.name,
        value: newBiomarker.value,
        unit: newBiomarker.unit,
        date: newBiomarker.date,
        category: newBiomarker.category,
        normalRange: {
          min: newBiomarker.normalRange.min,
          max: newBiomarker.normalRange.max,
          source: newBiomarker.normalRange.source,
        },
        notes: newBiomarker.notes,
      });
      // Upsert by id: a merged reading comes back with its existing series id.
      addBiomarkers([created as unknown as Biomarker]);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Failed to save measurement';
      dashboardLogger.error('Error adding measurement', { error: errorMsg });
      onErrorRef.current(`${errorMsg}. Added locally but not synced to server.`);
      addBiomarkers([newBiomarker]);
    }
  }, [addBiomarkers, live]);

  /**
   * Persist extracted rows in ≤100-item chunks (backend batch cap). Chunks
   * before a failure are already on the server; only the unsaved remainder
   * falls back to local copies.
   */
  const persistExtracted = useCallback(async (extractedBiomarkers: Partial<Biomarker>[], logLabel: string) => {
    const newBiomarkers = extractedBiomarkers.map((b) => ({
      ...b,
      // The lab parser normalizes report dates, but other extraction callers
      // may still pass raw US-format dates ("01/15/2026") — the backend only
      // accepts ISO, and ONE bad date 422s an entire batch.
      date: normalizeDateToISO(b.date) || todayDateOnly(),
      id: crypto.randomUUID(),
      history: [],
    })) as Biomarker[];

    if (!live) {
      addBiomarkers(newBiomarkers);
      return;
    }

    const createData = toBatchPayload(newBiomarkers);
    const created: Biomarker[] = [];
    for (let start = 0; start < createData.length; start += BIOMARKER_BATCH_LIMIT) {
      try {
        const chunk = await biomarkersApi.createBatch(createData.slice(start, start + BIOMARKER_BATCH_LIMIT));
        created.push(...(chunk as unknown as Biomarker[]));
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : 'Failed to save extracted data';
        dashboardLogger.error(`Error saving ${logLabel} extracted data`, { error: errorMsg });
        onErrorRef.current(`${errorMsg}. Data added locally but not synced to server.`);
        addBiomarkers([...created, ...newBiomarkers.slice(start)]);
        return;
      }
    }
    addBiomarkers(created);
  }, [addBiomarkers, live]);

  // Handle PDF extraction (batch create)
  const handlePDFExtract = useCallback(
    (extractedBiomarkers: Partial<Biomarker>[]) => persistExtracted(extractedBiomarkers, 'PDF'),
    [persistExtracted]
  );

  // Handle clinical file extraction (DEXA / EKG / lab). Persists to the server
  // via batch create — previously this wrote to LOCAL STATE ONLY, so every
  // extracted measurement vanished on refresh (L24).
  const handleClinicalFileExtract = useCallback(
    (extractedBiomarkers: Partial<Biomarker>[]) => persistExtracted(extractedBiomarkers, 'clinical file'),
    [persistExtracted]
  );

  // Handle server-side OCR upload success (Google Document AI): the rows are
  // already saved, so refetch; if that fails, at least show the returned data.
  const handleLabOCRSuccess = useCallback((extractedBiomarkers: {
    id: string;
    name: string;
    value: number;
    unit: string;
    category: string;
    isOutOfRange: boolean;
  }[]) => {
    const refreshAfterOCR = async () => {
      try {
        await client.refetchQueries({ queryKey: biomarkerKeys.list() }, { throwOnError: true });
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : 'Failed to refresh biomarkers';
        dashboardLogger.error('Error refreshing biomarkers after OCR upload', { error: errorMsg });
        const newBiomarkers = extractedBiomarkers.map((b) => ({
          ...b,
          date: todayDateOnly(),
          description: `${b.name} measurement`,
          normalRange: { min: 0, max: 100, source: 'OCR' },
          history: [],
        })) as Biomarker[];
        addBiomarkers(newBiomarkers);
      }
    };
    void refreshAfterOCR();
  }, [addBiomarkers, client]);

  // Handle insurance plan extraction
  const handleInsurancePlanExtracted = useCallback(async (plan: InsurancePlan) => {
    const transformedPlan = transformPlanForDisplay(plan);

    if (!live) {
      addPlans([transformedPlan]);
      return;
    }

    // A plan with an id was already persisted by the SBC upload endpoint (with
    // its full benefits/coverage). The client-built `plan` only carries the
    // handful of fields the upload response echoed back, so re-fetch the
    // authoritative record; fall back to the local copy if that fails. Never
    // createPlan again — that produced a duplicate, benefit-less plan.
    if (plan.id) {
      dashboardLogger.info('Plan already saved to server, re-fetching full record', { planId: plan.id });
      try {
        const fullPlan = await insuranceApi.getPlanById(plan.id);
        addPlans([transformPlanForDisplay(fullPlan)]);
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : 'unknown';
        dashboardLogger.error('Could not re-fetch saved plan; using local copy', { planId: plan.id, error: errorMsg });
        addPlans([transformedPlan]);
      }
      return;
    }

    try {
      // Extract costs from the plan's costs array (for manually entered plans)
      const cost = (type: string, appliesTo: string) =>
        plan.costs?.find((c) => c.type === type && c.appliesTo === appliesTo)?.amount || 0;
      const created = await insuranceApi.createPlan({
        planName: plan.planName,
        insurerName: plan.insurerName,
        planType: plan.planType,
        effectiveDate: plan.effectiveDate,
        // Backend expects 'deductible' and 'outOfPocketMax'.
        deductible: cost('Deductible', 'Individual'),
        deductibleFamily: cost('Deductible', 'Family'),
        outOfPocketMax: cost('Out-of-Pocket Maximum', 'Individual'),
        outOfPocketMaxFamily: cost('Out-of-Pocket Maximum', 'Family'),
      });
      addPlans([transformPlanForDisplay(created)]);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Failed to save insurance plan';
      dashboardLogger.error('Error saving insurance plan', { error: errorMsg });
      onErrorRef.current(`${errorMsg}. Plan added locally but not synced to server.`);
      addPlans([transformedPlan]);
    }
  }, [addPlans, live]);

  // Delete insurance plan
  const handleDeleteInsurancePlan = useCallback(async (planId: string) => {
    if (!live) {
      setLocalPlans((prev) => prev.filter((p) => p.id !== planId));
      return;
    }
    try {
      await insuranceApi.deletePlan(planId);
      removePlanFromCache(client, planId);
      dashboardLogger.info('Insurance plan deleted', { planId });
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Failed to delete insurance plan';
      dashboardLogger.error('Error deleting insurance plan', { error: errorMsg, planId });
      onErrorRef.current(errorMsg);
      throw error; // Re-throw so caller can handle
    }
  }, [client, live]);

  return {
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
  };
}
