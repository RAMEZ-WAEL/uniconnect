-- Reference data: roles and their permissions. Deterministic and environment-independent.
INSERT INTO roles (name, description) VALUES
  ('admin', 'Full access: integrations, users, audit log and all operations'),
  ('operator', 'Runs synchronisations and retries failures; read access to everything else'),
  ('viewer', 'Read-only access to dashboards, records and synchronisation history');

INSERT INTO role_permissions (role_id, permission)
SELECT r.id, p.permission
FROM roles r
JOIN (VALUES
  ('viewer', 'dashboard:read'), ('viewer', 'integrations:read'), ('viewer', 'syncs:read'),
  ('viewer', 'failures:read'), ('viewer', 'records:read'), ('viewer', 'system:read'),

  ('operator', 'dashboard:read'), ('operator', 'integrations:read'), ('operator', 'syncs:read'),
  ('operator', 'failures:read'), ('operator', 'records:read'), ('operator', 'system:read'),
  ('operator', 'syncs:run'), ('operator', 'failures:retry'), ('operator', 'integrations:check'),

  ('admin', 'dashboard:read'), ('admin', 'integrations:read'), ('admin', 'syncs:read'),
  ('admin', 'failures:read'), ('admin', 'records:read'), ('admin', 'system:read'),
  ('admin', 'syncs:run'), ('admin', 'failures:retry'), ('admin', 'integrations:check'),
  ('admin', 'integrations:manage'), ('admin', 'failures:dismiss'), ('admin', 'users:manage'),
  ('admin', 'audit:read')
) AS p (role_name, permission) ON p.role_name = r.name;
