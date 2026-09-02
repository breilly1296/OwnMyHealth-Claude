/**
 * Goals query layer (F3, Tier 2 item 1): a mutation invalidates the whole
 * goals subtree, so the summary tiles are refetched after every change
 * (OF-44) and the list and summary cannot disagree.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { createQueryClient } from '../../lib/queryClient';
import {
  goalKeys,
  useCreateGoal,
  useDeleteGoal,
  useGoalsSummary,
  useHealthGoals,
  useUpdateGoalProgress,
} from '../../hooks/queries/healthGoals';
import { healthGoalsApi } from '../../services/api/healthGoals';

vi.mock('../../services/api/healthGoals', () => ({
  healthGoalsApi: {
    getAll: vi.fn(),
    getSummary: vi.fn(),
    getSuggestions: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateProgress: vi.fn(),
    delete: vi.fn(),
  },
}));

const api = vi.mocked(healthGoalsApi);

function wrapper() {
  const client = createQueryClient();
  return {
    client,
    Wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  };
}

const goal = (id: string, progress = 0) => ({ id, name: `Goal ${id}`, status: 'ACTIVE', progress });

describe('health goal queries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAll.mockResolvedValue([goal('g1')] as never);
    api.getSummary.mockResolvedValue({ active: 1, achieved: 0 } as never);
  });

  it('loads the list and the summary under distinct keys of one subtree', async () => {
    const { Wrapper, client } = wrapper();
    const list = renderHook(() => useHealthGoals(), { wrapper: Wrapper });
    const summary = renderHook(() => useGoalsSummary(), { wrapper: Wrapper });
    await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(summary.result.current.isSuccess).toBe(true));
    expect(list.result.current.data).toEqual([goal('g1')]);
    expect(client.getQueryData(goalKeys.summary())).toEqual({ active: 1, achieved: 0 });
    expect(goalKeys.list().slice(0, 1)).toEqual(goalKeys.all);
  });

  it('a progress update refetches the summary, not just the list (OF-44)', async () => {
    const { Wrapper } = wrapper();
    const hooks = renderHook(
      () => ({ list: useHealthGoals(), summary: useGoalsSummary(), progress: useUpdateGoalProgress() }),
      { wrapper: Wrapper }
    );
    await waitFor(() => expect(hooks.result.current.summary.isSuccess).toBe(true));
    expect(api.getSummary).toHaveBeenCalledTimes(1);

    api.updateProgress.mockResolvedValue(goal('g1', 50) as never);
    api.getAll.mockResolvedValue([goal('g1', 50)] as never);
    api.getSummary.mockResolvedValue({ active: 1, achieved: 0, avg: 50 } as never);
    await act(async () => {
      await hooks.result.current.progress.mutateAsync({ id: 'g1', data: { value: 50 } });
    });

    await waitFor(() => expect(api.getSummary).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(hooks.result.current.list.data).toEqual([goal('g1', 50)]));
    expect(hooks.result.current.summary.data).toEqual({ active: 1, achieved: 0, avg: 50 });
  });

  it('create and delete invalidate the subtree too', async () => {
    const { Wrapper } = wrapper();
    const hooks = renderHook(() => ({ list: useHealthGoals(), create: useCreateGoal(), del: useDeleteGoal() }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(hooks.result.current.list.isSuccess).toBe(true));

    api.create.mockResolvedValue(goal('g2') as never);
    api.getAll.mockResolvedValue([goal('g2'), goal('g1')] as never);
    await act(async () => {
      await hooks.result.current.create.mutateAsync({ name: 'x' } as never);
    });
    await waitFor(() => expect(hooks.result.current.list.data).toHaveLength(2));

    api.delete.mockResolvedValue(undefined as never);
    api.getAll.mockResolvedValue([goal('g1')] as never);
    await act(async () => {
      await hooks.result.current.del.mutateAsync('g2');
    });
    await waitFor(() => expect(hooks.result.current.list.data).toHaveLength(1));
    expect(api.getAll).toHaveBeenCalledTimes(3);
  });

  it('a failed mutation leaves the cache as it was and surfaces the error', async () => {
    const { Wrapper } = wrapper();
    const hooks = renderHook(() => ({ list: useHealthGoals(), del: useDeleteGoal() }), { wrapper: Wrapper });
    await waitFor(() => expect(hooks.result.current.list.isSuccess).toBe(true));
    api.delete.mockRejectedValue({ message: 'Forbidden', status: 403 });
    await expect(
      act(async () => {
        await hooks.result.current.del.mutateAsync('g1');
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(hooks.result.current.list.data).toEqual([goal('g1')]);
    expect(api.getAll).toHaveBeenCalledTimes(1);
  });
});
