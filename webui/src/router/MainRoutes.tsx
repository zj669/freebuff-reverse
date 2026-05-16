import { Navigate, type RouteObject } from 'react-router-dom';
import { MainLayout } from '@/components/layout/MainLayout';
import { ProtectedRoute } from './ProtectedRoute';
import { LoginPage } from '@/pages/LoginPage';
import { FreeBuffPage } from '@/pages/FreeBuffPage';
import { ApiKeysPage } from '@/pages/ApiKeysPage';
import { OverviewPage } from '@/pages/OverviewPage';
import { MonitoringPage } from '@/pages/MonitoringPage';
import { ChannelsPage } from '@/pages/ChannelsPage';
import { AccountsPage } from '@/pages/AccountsPage';
import { SessionsPage } from '@/pages/SessionsPage';
import { LogsPage } from '@/pages/LogsPage';

export const mainRoutes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  {
    path: '/',
    element: (
      <ProtectedRoute>
        <MainLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Navigate to="/freebuff" replace /> },
      { path: 'freebuff', element: <FreeBuffPage /> },
      { path: 'api-keys', element: <ApiKeysPage /> },
      { path: 'overview', element: <OverviewPage /> },
      { path: 'monitoring', element: <MonitoringPage /> },
      { path: 'channels', element: <ChannelsPage /> },
      { path: 'accounts', element: <AccountsPage /> },
      { path: 'sessions', element: <SessionsPage /> },
      { path: 'logs', element: <LogsPage /> },
      { path: '*', element: <Navigate to="/freebuff" replace /> },
    ],
  },
];
