import { tr } from './i18n';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs, type Page } from './api';
import { useWs } from './session';
import { useToast } from '../ui';
import { announce } from './sync';

export function useList<T>(module: string, params: Record<string, string | number | undefined> = {}) {
  const { ws, base } = useWs();
  return useQuery({
    queryKey: [ws.id, module, params],
    queryFn: () => api.get<Page<T>>(`${base}/${module}${qs({ pageSize: 200, ...params })}`),
    placeholderData: keepPreviousData,
  });
}

export function useGet<T>(path: string, enabled = true) {
  const { ws, base } = useWs();
  const module = path.split(/[/?]/).filter(Boolean)[0];
  return useQuery({ queryKey: [ws.id, module, path], queryFn: () => api.get<T>(`${base}${path}`), enabled });
}

export function useInvalidate() {
  const { ws } = useWs();
  const qc = useQueryClient();
  return (...modules: string[]) => {
    const all = [...modules, 'home', 'activity', 'search'];
    for (const m of all) qc.invalidateQueries({ queryKey: [ws.id, m] });
    announce(ws.id, all);
  };
}

export function useSave<T = unknown>(module: string, opts: { also?: string[]; quiet?: boolean; onDone?: (row: T) => void } = {}) {
  const { base } = useWs();
  const invalidate = useInvalidate();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ id, ...body }: { id?: number } & Record<string, unknown>) =>
      id ? api.patch<T>(`${base}/${module}/${id}`, body) : api.post<T>(`${base}/${module}`, body),
    onSuccess: (row, vars) => {
      invalidate(module, ...(opts.also ?? []));
      if (!opts.quiet) toast(vars.id ? tr('Saved') : tr('Created'));
      opts.onDone?.(row);
    },
  });
}

export function useRemove(module: string, opts: { also?: string[]; onDone?: () => void } = {}) {
  const { base } = useWs();
  const invalidate = useInvalidate();
  const toast = useToast();
  return useMutation({
    mutationFn: (id: number) => api.del(`${base}/${module}/${id}`),
    onSuccess: () => {
      invalidate(module, ...(opts.also ?? []));
      toast(tr('Deleted'));
      opts.onDone?.();
    },
  });
}
