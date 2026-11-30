import { User } from '../types/user.types';
import { ROLES } from '../constants/roles';

export const isAdmin = (user: User | null) => user?.role === ROLES.ADMIN || !!user?.jobRoles?.some(r => r.toUpperCase() === 'ADMIN');
export const isHRManager = (user: User | null) => !!user?.jobRoles?.some(r => r.toUpperCase() === 'HR') && !!user?.jobRoles?.some(r => r.toUpperCase() === 'MANAGER');
// Attendance Sheet is visible ONLY to users holding both an HR and a Manager
// job role (matched the same way as the backend attendance routes). Nobody
// else sees the tab or can open the page — not even plain admins.
export const canAccessAttendanceSheet = (user: User | null) =>
  !!user?.jobRoles?.some(r => r.toUpperCase().includes('HR')) &&
  !!user?.jobRoles?.some(r => r.toUpperCase().includes('MANAGER'));
export const isTimesheetAdmin = (user: User | null) => isAdmin(user) || isHRManager(user);
export const isEmployee = (user: User | null) => user?.role === ROLES.EMPLOYEE;

export const canEditProject = (user: User | null, projectCreatedById: string, approvedEditRequestExists: boolean) => {
  if (!user) return false;
  if (isAdmin(user)) return true;
  if (user.id === projectCreatedById) return true;
  return approvedEditRequestExists;
};
