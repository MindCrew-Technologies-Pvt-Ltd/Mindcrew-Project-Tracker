import { Navigate, Outlet } from 'react-router-dom';
import { useAppSelector } from '../../hooks/useAppSelector';
import { ROLES } from '../../constants/roles';
import { ROUTES } from '../../constants/routes';
import LoadingSpinner from './LoadingSpinner';
import { isAdmin, canAccessAttendanceSheet } from '../../utils/roleGuards';

interface Props { requiredRole?: string; requireAttendanceAccess?: boolean; }

const ProtectedRoute = ({ requiredRole, requireAttendanceAccess }: Props) => {
  const { isAuthenticated, user, loading } = useAppSelector((state) => state.auth);

  if (loading) return <LoadingSpinner fullScreen />;
  if (!isAuthenticated) return <Navigate to={ROUTES.LOGIN} replace />;
  if (requiredRole === ROLES.ADMIN && !isAdmin(user)) return <Navigate to={ROUTES.DASHBOARD} replace />;
  if (requireAttendanceAccess && !canAccessAttendanceSheet(user)) {
    return <Navigate to={isAdmin(user) ? ROUTES.ADMIN_DASHBOARD : ROUTES.DASHBOARD} replace />;
  }

  return <Outlet />;
};

export default ProtectedRoute;
