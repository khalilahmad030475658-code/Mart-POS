import { useState, type FormEvent, type JSX } from "react";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Dialog, Input } from "@mart-pos/ui";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";

export interface UserSwitchDialogProps {
  readonly open: boolean;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onSwitched: (name: string) => void;
}

export function UserSwitchDialog({
  open,
  t,
  onClose,
  onSwitched,
}: UserSwitchDialogProps): JSX.Element {
  const [mode, setMode] = useState<"pin" | "password">("pin");
  const [login, setLogin] = useState("owner");
  const [secret, setSecret] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setErrorText(null);
    setBusy(true);
    try {
      const api = getTerminalApi();
      const session =
        mode === "pin"
          ? await api.switchUserPin({ login: login.trim(), pin: secret.trim() })
          : await api.loginPassword({ login: login.trim(), password: secret });
      onSwitched(session.name);
      onClose();
    } catch (err) {
      setErrorText(err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"));
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} title={t("auth.switchTitle")} hideFooter onClose={onClose}>
      <form
        className="chk-form-stack"
        data-testid="switch-user-form"
        onSubmit={(e) => void handleSubmit(e)}
      >
        <div className="chk-method-row">
          <Button
            variant={mode === "pin" ? "primary" : "secondary"}
            data-testid="auth-mode-pin"
            onClick={() => {
              setMode("pin");
              setSecret("");
              setErrorText(null);
            }}
          >
            {t("auth.pinMode")}
          </Button>
          <Button
            variant={mode === "password" ? "primary" : "secondary"}
            data-testid="auth-mode-password"
            onClick={() => {
              setMode("password");
              setSecret("");
              setErrorText(null);
            }}
          >
            {t("auth.passwordMode")}
          </Button>
        </div>

        <Input
          id="switch-login"
          label={t("auth.loginLabel")}
          ltr
          required
          autoFocus
          data-testid="switch-login-input"
          value={login}
          onChange={(e) => setLogin(e.target.value)}
        />
        <Input
          id="switch-secret"
          label={mode === "pin" ? t("auth.pinLabel") : t("auth.passwordLabel")}
          type="password"
          ltr
          required
          data-testid="switch-secret-input"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
        />

        {errorText ? <Banner tone="danger" title={errorText} /> : null}

        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={busy} data-testid="switch-submit-btn">
            {t("auth.signInAction")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
