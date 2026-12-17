import { createContext, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export type User = { id: number; email: string; name: string };
export type Workspace = {
  id: number;
  name: string;
  tagline: string | null;
  stage: string;
  currency: string;
  cash: number;
  cash_on: string | null;
  role: 'owner' | 'editor' | 'viewer';
  shared?: number;
  ics?: number;
  members?: number;
};

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api.get<User>('/auth/me'), retry: false, staleTime: 60_000 });
}

const WsCtx = createContext<Workspace | null>(null);
export const WsProvider = ({ ws, children }: { ws: Workspace; children: ReactNode }) => <WsCtx.Provider value={ws}>{children}</WsCtx.Provider>;

export function useWs() {
  const ws = useContext(WsCtx);
  if (!ws) throw new Error('No workspace');
  return { ws, base: `/workspaces/${ws.id}`, canEdit: ws.role !== 'viewer', isOwner: ws.role === 'owner' };
}
