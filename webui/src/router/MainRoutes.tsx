import { Navigate, type RouteObject } from 'react-router-dom';
import { MainLayout } from '@/components/layout/MainLayout';
import { ProtectedRoute } from './ProtectedRoute';
import { LoginPage } from '@/pages/LoginPage';
import { FreeBuffPage as DashboardPage } from '@/pages/FreeBuffPage';
import { AccountsPage as AccountPoolsPage } from '@/pages/AccountsPage';
import { SessionsPage } from '@/pages/SessionsPage';
import { MonitoringPage as TrafficPage } from '@/pages/MonitoringPage';
import { ApiKeysPage as SettingsPage } from '@/pages/ApiKeysPage';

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
      { index: true, element: <Navigate to="/dashboard" replace /> },
      { path: 'dashboard', element: <DashboardPage /> },
      { path: 'account-pools', element: <AccountPoolsPage /> },
      { path: 'sessions', element: <SessionsPage /> },
      { path: 'traffic', element: <TrafficPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <Navigate to="/dashboard" replace /> },
    ],
  },
];
