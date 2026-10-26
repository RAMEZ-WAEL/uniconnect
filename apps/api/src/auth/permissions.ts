export const PERMISSIONS = [
  'dashboard:read',
  'integrations:read',
  'integrations:check',
  'integrations:manage',
  'syncs:read',
  'syncs:run',
  'failures:read',
  'failures:retry',
  'failures:dismiss',
  'records:read',
  'system:read',
  'users:manage',
  'audit:read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  permissions: Permission[];
}

export function hasPermission(user: AuthUser | null | undefined, permission: Permission): boolean {
  return !!user && user.permissions.includes(permission);
}
