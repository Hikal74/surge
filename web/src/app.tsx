import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { registerSW } from 'virtual:pwa-register';
import { ApiError } from './lib/api';
import { listen, desktop } from './lib/sync';
import { ToastProvider } from './ui';
import { WorkspaceLayout } from './Layout';
import { Crash } from './pages/Crash';
import { Join, Login, Register, RequireAuth, Workspaces } from './pages/Auth';

if (!desktop) registerSW({ immediate: true });

const qc = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 },
  },
});

listen(qc);
addEventListener('online', () => qc.invalidateQueries());

const router = createBrowserRouter([{ errorElement: <Crash />, children: [
  { path: '/login', element: <Login /> },
  { path: '/register', element: <Register /> },
  { path: '/privacy', lazy: () => import('./pages/Privacy').then((m) => ({ Component: m.Privacy })) },
  { path: '/s/:token', lazy: () => import('./pages/Shared').then((m) => ({ Component: m.Shared })) },
  {
    element: <RequireAuth />,
    children: [
      { path: '/', element: <Navigate to="/w" replace /> },
      { path: '/w', element: <Workspaces /> },
      { path: '/join/:token', element: <Join /> },
      { path: '/quick', lazy: () => import('./pages/Quick').then((m) => ({ Component: m.Quick })) },
      {
        path: '/w/:wid',
        element: <WorkspaceLayout />,
        children: [
          { index: true, lazy: () => import('./pages/Home').then((m) => ({ Component: m.Home })) },
          { path: 'desk', lazy: () => import('./pages/Desk').then((m) => ({ Component: m.Desk })) },
          { path: 'apps', lazy: () => import('./pages/Apps').then((m) => ({ Component: m.Apps })) },
          { path: 'inbox', lazy: () => import('./pages/Inbox').then((m) => ({ Component: m.Inbox })) },
          { path: 'team', lazy: () => import('./pages/Team').then((m) => ({ Component: m.Team })) },
          { path: 'automations', lazy: () => import('./pages/Automations').then((m) => ({ Component: m.Automations })) },
          { path: 'graph', lazy: () => import('./pages/Graph').then((m) => ({ Component: m.Graph })) },
          { path: 'hub', lazy: () => import('./pages/Hub').then((m) => ({ Component: m.Hub })) },
          { path: 'studio', lazy: () => import('./pages/Studio').then((m) => ({ Component: m.Studio })) },
          { path: 'connect', lazy: () => import('./pages/Connect').then((m) => ({ Component: m.Connect })) },
          { path: 'insights', lazy: () => import('./pages/Insights').then((m) => ({ Component: m.Insights })) },
          { path: 'apps/:aid', lazy: () => import('./pages/AppView').then((m) => ({ Component: m.AppView })) },
          { path: 'ideas', lazy: () => import('./pages/Ideas').then((m) => ({ Component: m.Ideas })) },
          { path: 'canvas', lazy: () => import('./pages/Canvas').then((m) => ({ Component: m.Canvas })) },
          { path: 'canvas/:id', lazy: () => import('./pages/Canvas').then((m) => ({ Component: m.Canvas })) },
          { path: 'discovery', lazy: () => import('./pages/Discovery').then((m) => ({ Component: m.Discovery })) },
          { path: 'experiments', lazy: () => import('./pages/Experiments').then((m) => ({ Component: m.Experiments })) },
          { path: 'roadmap', lazy: () => import('./pages/Roadmap').then((m) => ({ Component: m.Roadmap })) },
          { path: 'calendar', lazy: () => import('./pages/Calendar').then((m) => ({ Component: m.Calendar })) },
          { path: 'metrics', lazy: () => import('./pages/Metrics').then((m) => ({ Component: m.Metrics })) },
          { path: 'finance', lazy: () => import('./pages/Finance').then((m) => ({ Component: m.Finance })) },
          { path: 'investors', lazy: () => import('./pages/Investors').then((m) => ({ Component: m.Investors })) },
          { path: 'pitch', lazy: () => import('./pages/Pitch').then((m) => ({ Component: m.Pitch })) },
          { path: 'playbooks', lazy: () => import('./pages/Playbooks').then((m) => ({ Component: m.Playbooks })) },
          { path: 'docs', lazy: () => import('./pages/Docs').then((m) => ({ Component: m.Docs })) },
          { path: 'docs/:id', lazy: () => import('./pages/Docs').then((m) => ({ Component: m.Docs })) },
          { path: 'activity', lazy: () => import('./pages/Activity').then((m) => ({ Component: m.Activity })) },
          { path: 'settings', lazy: () => import('./pages/Settings').then((m) => ({ Component: m.Settings })) },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]}]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <MotionConfig reducedMotion="user">
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
