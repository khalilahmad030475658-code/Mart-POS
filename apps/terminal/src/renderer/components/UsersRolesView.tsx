import { useCallback, useEffect, useState, type FormEvent, type JSX } from "react";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Input, StatusPill } from "@mart-pos/ui";
import type { TerminalBootstrapWire, UsersAndRolesStateWire } from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";

export interface UsersRolesViewProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onNotify: (message: string) => void;
}

export function UsersRolesView({ bootstrap, t, onNotify }: UsersRolesViewProps): JSX.Element {
  const [state, setState] = useState<UsersAndRolesStateWire | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState<string>("");
  const [rolePerms, setRolePerms] = useState<Set<string>>(new Set());
  const [newRoleName, setNewRoleName] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserLogin, setNewUserLogin] = useState("");
  const [newUserPin, setNewUserPin] = useState("");
  const [newUserRoleId, setNewUserRoleId] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErrorText(null);
    try {
      const res = await getTerminalApi().getUsersAndRoles(bootstrap.cashier.userId);
      setState(res);
      if (res.roles.length > 0) {
        const target = res.roles.find((r) => r.id === selectedRoleId) ?? res.roles[0];
        if (target) {
          setSelectedRoleId(target.id);
          setRolePerms(new Set(target.permissions));
        }
        if (!newUserRoleId && res.roles[0]) {
          setNewUserRoleId(res.roles[0].id);
        }
      }
    } catch (err) {
      setErrorText(err instanceof ApiClientError ? err.message : t("error.permissionDenied"));
    }
  }, [bootstrap.cashier.userId, newUserRoleId, selectedRoleId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSaveRolePerms(): Promise<void> {
    if (!selectedRoleId) return;
    setErrorText(null);
    try {
      await getTerminalApi().updateRolePermissions({
        actorId: bootstrap.cashier.userId,
        roleId: selectedRoleId,
        permissions: [...rolePerms],
      });
      onNotify("Role permissions updated.");
      await load();
    } catch (err) {
      setErrorText(err instanceof ApiClientError ? err.message : t("error.permissionDenied"));
    }
  }

  async function handleCreateRole(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!newRoleName.trim()) return;
    setErrorText(null);
    try {
      const created = await getTerminalApi().createRole({
        actorId: bootstrap.cashier.userId,
        name: newRoleName.trim(),
        permissions: ["sell"],
      });
      setNewRoleName("");
      setSelectedRoleId(created.id);
      onNotify(`Role ${created.name} created.`);
      await load();
    } catch (err) {
      setErrorText(err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"));
    }
  }

  async function handleCreateUser(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!newUserRoleId) return;
    setErrorText(null);
    try {
      await getTerminalApi().createUser({
        actorId: bootstrap.cashier.userId,
        name: newUserName.trim(),
        login: newUserLogin.trim(),
        pin: newUserPin.trim(),
        roleId: newUserRoleId,
      });
      setNewUserName("");
      setNewUserLogin("");
      setNewUserPin("");
      onNotify("Staff account created.");
      await load();
    } catch (err) {
      setErrorText(err instanceof ApiClientError ? err.message : t("error.invalidInput"));
    }
  }

  async function handleToggleUserActive(userId: string, active: boolean): Promise<void> {
    setErrorText(null);
    try {
      await getTerminalApi().updateUser({
        actorId: bootstrap.cashier.userId,
        userId,
        active: !active,
      });
      onNotify(active ? "User deactivated." : "User reactivated.");
      await load();
    } catch (err) {
      setErrorText(err instanceof ApiClientError ? err.message : t("error.permissionDenied"));
    }
  }

  return (
    <main className="hw-layout" data-testid="users-view" aria-label={t("users.title")}>
      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <h2 className="hw-heading">{t("users.title")}</h2>
          {errorText ? <Banner tone="danger" title={errorText} /> : null}

          {state ? (
            <>
              <h3 className="hw-subheading">{t("users.usersSection")}</h3>
              <div
                tabIndex={0}
                role="region"
                aria-label={t("users.usersSection")}
                className="bo-table-wrapper"
              >
                <table className="bo-table" data-testid="users-table">
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Login</th>
                      <th scope="col">Role</th>
                      <th scope="col">Status</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.users.map((u) => (
                      <tr key={u.id}>
                        <th scope="row">{u.name}</th>
                        <td>
                          <bdi dir="ltr">{u.login}</bdi>
                        </td>
                        <td>{u.roleName}</td>
                        <td>
                          <StatusPill
                            status={u.active ? "Confirmed" : "Failed"}
                            label={u.active ? "Active" : "Inactive"}
                            ariaLabel={u.active ? "Active" : "Inactive"}
                          />
                        </td>
                        <td>
                          <Button
                            variant="secondary"
                            onClick={() => void handleToggleUserActive(u.id, u.active)}
                          >
                            {u.active ? "Deactivate" : "Reactivate"}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form className="chk-form-stack" onSubmit={(e) => void handleCreateUser(e)}>
                <div className="chk-form-row">
                  <Input
                    id="new-user-name"
                    label="Full name"
                    required
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                  />
                  <Input
                    id="new-user-login"
                    label="Login"
                    ltr
                    required
                    value={newUserLogin}
                    onChange={(e) => setNewUserLogin(e.target.value)}
                  />
                </div>
                <div className="chk-form-row">
                  <Input
                    id="new-user-pin"
                    label="4-8 digit PIN"
                    ltr
                    required
                    value={newUserPin}
                    onChange={(e) => setNewUserPin(e.target.value)}
                  />
                  <div className="mp-field">
                    <label className="mp-label" htmlFor="new-user-role">
                      Role
                    </label>
                    <select
                      id="new-user-role"
                      className="chk-select"
                      value={newUserRoleId}
                      onChange={(e) => setNewUserRoleId(e.target.value)}
                    >
                      {state.roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <Button type="submit" variant="primary" data-testid="create-user-btn">
                    {t("users.addUserAction")}
                  </Button>
                </div>
              </form>
            </>
          ) : null}
        </section>

        {state ? (
          <section className="chk-pane hw-card">
            <h3 className="hw-subheading">{t("users.auditSection")}</h3>
            <div
              tabIndex={0}
              role="region"
              aria-label={t("users.auditSection")}
              className="bo-table-wrapper"
            >
              <table className="bo-table" data-testid="audit-table">
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Action</th>
                    <th scope="col">Entity</th>
                    <th scope="col">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {state.recentAudit.map((a) => (
                    <tr key={a.id}>
                      <th scope="row">
                        <bdi dir="ltr">{a.createdAt.slice(0, 19).replace("T", " ")}</bdi>
                      </th>
                      <td>
                        <bdi dir="ltr">{a.action}</bdi>
                      </td>
                      <td>{a.entity}</td>
                      <td>{a.reason ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </div>

      <aside className="chk-pane hw-preview-col">
        <h3 className="hw-subheading">{t("users.rolesSection")}</h3>
        {state ? (
          <div className="chk-form-stack">
            <form className="chk-form-row" onSubmit={(e) => void handleCreateRole(e)}>
              <Input
                id="new-role-name"
                label="Custom role name"
                value={newRoleName}
                onChange={(e) => setNewRoleName(e.target.value)}
              />
              <div style={{ display: "flex", alignItems: "flex-end" }}>
                <Button type="submit" variant="secondary">
                  {t("users.addRoleAction")}
                </Button>
              </div>
            </form>

            <div className="chk-method-row">
              {state.roles.map((r) => (
                <Button
                  key={r.id}
                  variant={r.id === selectedRoleId ? "primary" : "secondary"}
                  onClick={() => {
                    setSelectedRoleId(r.id);
                    setRolePerms(new Set(r.permissions));
                  }}
                >
                  {r.name} ({r.permissions.length})
                </Button>
              ))}
            </div>

            <div className="bo-perm-list">
              {state.permissionsCatalog.map((perm) => (
                <label key={perm.key} className="chk-checkbox-row">
                  <input
                    type="checkbox"
                    checked={rolePerms.has(perm.key)}
                    onChange={(e) => {
                      const next = new Set(rolePerms);
                      if (e.target.checked) next.add(perm.key);
                      else next.delete(perm.key);
                      setRolePerms(next);
                    }}
                  />
                  <span>
                    <strong dir="ltr">{perm.key}</strong> — {perm.label}
                  </span>
                </label>
              ))}
            </div>

            <div>
              <Button
                variant="primary"
                data-testid="save-role-perms-btn"
                onClick={() => void handleSaveRolePerms()}
              >
                {t("users.savePermissions")}
              </Button>
            </div>
          </div>
        ) : null}
      </aside>
    </main>
  );
}
