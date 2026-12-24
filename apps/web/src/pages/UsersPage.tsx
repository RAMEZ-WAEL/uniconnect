import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../api/client';
import type { Page, Role, User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import {
  Button,
  ConfirmDialog,
  ErrorState,
  Loading,
  Notice,
  PageHeader,
  RefreshError,
  Pagination,
  StatusBadge,
} from '../components/ui';
import { formatDateTime, humanize } from '../lib/format';

type Pending = { user: User; patch: Partial<Pick<User, 'role' | 'isActive'>>; text: string } | null;

function CreateUserForm({ roles, onDone }: { roles: Role[]; onDone: (msg: string) => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ email: '', displayName: '', role: 'viewer', password: '' });
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api<User>('/users', { method: 'POST', body: form }),
    onSuccess: (u) => {
      setForm({ email: '', displayName: '', role: 'viewer', password: '' });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
      onDone(`Created ${u.email} as ${u.role}.`);
    },
    onError: (err) => setError(errorMessage(err)),
  });
  return (
    <form
      className="panel"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        setError(null);
        create.mutate();
      }}
      aria-labelledby="new-user-h"
    >
      <h2 id="new-user-h">Add a user</h2>
      {error ? (
        <Notice tone="bad" onClose={() => setError(null)}>
          {error}
        </Notice>
      ) : null}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="nu-email">Email</label>
          <input
            id="nu-email"
            type="email"
            required
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="nu-name">Display name</label>
          <input
            id="nu-name"
            required
            maxLength={100}
            value={form.displayName}
            onChange={(e) => setForm({ ...form, displayName: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="nu-role">Role</label>
          <select
            id="nu-role"
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
          >
            {roles.map((r) => (
              <option key={r.name} value={r.name}>
                {humanize(r.name)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="nu-pass">Initial password</label>
          <input
            id="nu-pass"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            aria-describedby="nu-pass-h"
          />
          <small id="nu-pass-h" className="muted">
            At least 12 characters. Share it with the user securely.
          </small>
        </div>
      </div>
      <div className="form-actions">
        <Button type="submit" variant="primary" busy={create.isPending}>
          Create user
        </Button>
      </div>
    </form>
  );
}

export function UsersPage() {
  const { user: me } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<Pending>(null);
  const [notice, setNotice] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const users = useQuery({
    queryKey: ['users', page],
    queryFn: () => api<Page<User>>('/users', { query: { page, pageSize: 25 } }),
    placeholderData: (prev) => prev, // keeps the page, and a half-filled form on it, while paging
  });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<{ data: Role[] }>('/roles') });
  const update = useMutation({
    mutationFn: (p: NonNullable<Pending>) =>
      api<User>(`/users/${p.user.id}`, { method: 'PATCH', body: p.patch }),
    onSuccess: (u) => {
      setPending(null);
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
      setNotice({ tone: 'good', text: `Updated ${u.email}.` });
    },
    onError: (err) => {
      setPending(null);
      setNotice({ tone: 'bad', text: errorMessage(err) });
    },
  });

  if (users.isPending || roles.isPending) return <Loading />;
  if (users.isLoadingError)
    return <ErrorState error={users.error} onRetry={() => users.refetch()} />;
  if (roles.isLoadingError)
    return <ErrorState error={roles.error} onRetry={() => roles.refetch()} />;

  return (
    <>
      <PageHeader
        title="Users & roles"
        description="Accounts and what each role is allowed to do. Permissions are enforced by the API."
      />
      <RefreshError query={users} />
      {notice ? (
        <Notice tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      ) : null}
      <section className="panel" aria-labelledby="users-h">
        <h2 id="users-h">Users</h2>
        <div className="table-wrap stack">
          <table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Email</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
                <th scope="col">Last sign-in</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {users.data.data.map((u) => {
                const self = u.id === me?.id;
                return (
                  <tr key={u.id}>
                    <td data-label="Name">
                      {u.displayName}
                      {self ? <span className="muted small"> (you)</span> : null}
                    </td>
                    <td data-label="Email">{u.email}</td>
                    <td data-label="Role">
                      <label className="sr-only" htmlFor={`role-${u.id}`}>
                        Role for {u.email}
                      </label>
                      <select
                        id={`role-${u.id}`}
                        value={u.role}
                        disabled={self}
                        onChange={(e) =>
                          setPending({
                            user: u,
                            patch: { role: e.target.value as User['role'] },
                            text: `Change ${u.email} from ${u.role} to ${e.target.value}? Their current sessions will be signed out.`,
                          })
                        }
                      >
                        {roles.data.data.map((r) => (
                          <option key={r.name} value={r.name}>
                            {humanize(r.name)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td data-label="Status">
                      <StatusBadge
                        value={u.isActive ? 'active' : 'dismissed'}
                        label={u.isActive ? 'Active' : 'Deactivated'}
                      />
                    </td>
                    <td data-label="Last sign-in">{formatDateTime(u.lastLoginAt)}</td>
                    <td data-label="Actions">
                      {self ? null : (
                        <Button
                          variant={u.isActive ? 'danger' : 'secondary'}
                          onClick={() =>
                            setPending({
                              user: u,
                              patch: { isActive: !u.isActive },
                              text: u.isActive
                                ? `Deactivate ${u.email}? They will be signed out and unable to sign in.`
                                : `Reactivate ${u.email}?`,
                            })
                          }
                        >
                          {u.isActive ? 'Deactivate' : 'Reactivate'}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Pagination {...users.data.pagination} onPage={setPage} label="users" />
      </section>

      <CreateUserForm
        roles={roles.data.data}
        onDone={(text) => setNotice({ tone: 'good', text })}
      />

      <section className="panel" aria-labelledby="roles-h">
        <h2 id="roles-h">Roles</h2>
        <div className="cards">
          {roles.data.data.map((r) => (
            <article key={r.name} className="card">
              <header className="card-header">
                <h3>{humanize(r.name)}</h3>
                <span className="muted small">
                  {r.userCount} {r.userCount === 1 ? 'user' : 'users'}
                </span>
              </header>
              <p className="muted">{r.description}</p>
              <ul className="perm-list">
                {r.permissions.map((p) => (
                  <li key={p}>
                    <code>{p}</code>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <ConfirmDialog
        open={!!pending}
        title="Confirm change"
        variant={pending?.patch.isActive === false ? 'danger' : 'primary'}
        confirmLabel="Confirm"
        busy={update.isPending}
        onConfirm={() => pending && update.mutate(pending)}
        onCancel={() => setPending(null)}
      >
        <p>{pending?.text}</p>
      </ConfirmDialog>
    </>
  );
}
