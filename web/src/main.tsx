import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { registerSW } from 'virtual:pwa-register';
import './styles.css';
import { ApiError } from './lib/api';
import { listen, desktop } from './lib/sync';
import { ToastProvider } from './ui';
import { WorkspaceLayout } from './Layout';
import { Crash } from './pages/Crash';
import { Join, Login, Register, RequireAuth, Workspaces } from './pages/Auth';
import { Home } from './pages/Home';
import { Ideas } from './pages/Ideas';
import { Canvas } from './pages/Canvas';
import { Discovery } from './pages/Discovery';
import { Experiments } from './pages/Experiments';
import { Roadmap } from './pages/Roadmap';
import { Calendar } from './pages/Calendar';
import { Metrics } from './pages/Metrics';
import { Finance } from './pages/Finance';
import { Investors } from './pages/Investors';
import { Pitch } from './pages/Pitch';
import { Playbooks } from './pages/Playbooks';
import { Docs } from './pages/Docs';
import { Activity } from './pages/Activity';
import { Settings } from './pages/Settings';
import { Shared } from './pages/Shared';
import { Desk } from './pages/Desk';
import { Apps } from './pages/Apps';
import { AppView } from './pages/AppView';
import { Inbox } from './pages/Inbox';
import { Team } from './pages/Team';
import { Automations } from './pages/Automations';
import { Graph } from './pages/Graph';
import { Studio } from './pages/Studio';
import { Connect } from './pages/Connect';
import { Insights } from './pages/Insights';
import { Quick } from './pages/Quick';
import { Privacy } from './pages/Privacy';

try {
  document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'light';
} catch {}

if (!desktop) registerSW({ immediate: true });

const qc = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 },
  },
});

listen(qc);

const router = createBrowserRouter([{ errorElement: <Crash />, children: [
  { path: '/login', element: <Login /> },
  { path: '/register', element: <Register /> },
  { path: '/privacy', element: <Privacy /> },
  { path: '/s/:token', element: <Shared /> },
  {
    element: <RequireAuth />,
    children: [
      { path: '/', element: <Navigate to="/w" replace /> },
      { path: '/w', element: <Workspaces /> },
      { path: '/join/:token', element: <Join /> },
      { path: '/quick', element: <Quick /> },
      {
        path: '/w/:wid',
        element: <WorkspaceLayout />,
        children: [
          { index: true, element: <Home /> },
          { path: 'desk', element: <Desk /> },
          { path: 'apps', element: <Apps /> },
          { path: 'inbox', element: <Inbox /> },
          { path: 'team', element: <Team /> },
          { path: 'automations', element: <Automations /> },
          { path: 'graph', element: <Graph /> },
          { path: 'studio', element: <Studio /> },
          { path: 'connect', element: <Connect /> },
          { path: 'insights', element: <Insights /> },
          { path: 'apps/:aid', element: <AppView /> },
          { path: 'ideas', element: <Ideas /> },
          { path: 'canvas', element: <Canvas /> },
          { path: 'canvas/:id', element: <Canvas /> },
          { path: 'discovery', element: <Discovery /> },
          { path: 'experiments', element: <Experiments /> },
          { path: 'roadmap', element: <Roadmap /> },
          { path: 'calendar', element: <Calendar /> },
          { path: 'metrics', element: <Metrics /> },
          { path: 'finance', element: <Finance /> },
          { path: 'investors', element: <Investors /> },
          { path: 'pitch', element: <Pitch /> },
          { path: 'playbooks', element: <Playbooks /> },
          { path: 'docs', element: <Docs /> },
          { path: 'docs/:id', element: <Docs /> },
          { path: 'activity', element: <Activity /> },
          { path: 'settings', element: <Settings /> },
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
