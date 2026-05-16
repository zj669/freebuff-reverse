import { useEffect, type PropsWithChildren } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useAuthStore } from '@/stores';

export function ProtectedRoute({ children }: PropsWithChildren) {
  const location = useLocation();
  const authenticated = useAuthStore((s) => s.authenticated);
  const initialized = useAuthStore((s) => s.initialized);
  const checking = useAuthStore((s) => s.checking);
  const check = useAuthStore((s) => s.check);

  useEffect(() => {
    if (!initialized && !checking) {
      check().catch(() => undefined);
    }
  }, [check, checking, initialized]);

  if (!initialized || checking) {
    return <LoadingSpinner />;
  }

  if (!authenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return children;
}
