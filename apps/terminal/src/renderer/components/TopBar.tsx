import { memo, type JSX } from "react";
import { formatShiftTime, type LocaleCode, type Translator } from "@mart-pos/i18n";
import { Button, StatusPill, type ThemeName } from "@mart-pos/ui";
import type { TerminalBootstrapWire } from "../../shared/ipc.js";

export interface TopBarProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly locale: LocaleCode;
  readonly theme: ThemeName;
  readonly t: Translator;
  readonly onToggleLocale: () => void;
  readonly onToggleTheme: () => void;
  readonly onOpenConnectivity: () => void;
  readonly onOpenFbr: () => void;
}

export const TopBar = memo(function TopBar({
  bootstrap,
  locale,
  theme,
  t,
  onToggleLocale,
  onToggleTheme,
  onOpenConnectivity,
  onOpenFbr,
}: TopBarProps): JSX.Element {
  const shiftTime = formatShiftTime(bootstrap.shift.openedAt, "24h");
  const connectivityLabel =
    bootstrap.status.connectivity === "Online"
      ? t("status.online")
      : bootstrap.status.connectivity === "Offline"
        ? t("status.offline")
        : t("status.syncing");

  const fbrLabel =
    bootstrap.status.fbrStatus === "Confirmed"
      ? t("topbar.fbrOk")
      : bootstrap.status.fbrStatus === "Pending"
        ? t("topbar.fbrPending", { count: bootstrap.status.fbrPendingCount })
        : t("topbar.fbrFailed");

  return (
    <header className="chk-topbar">
      <div className="chk-topbar-meta">
        <h1 className="chk-shop-title">{bootstrap.shopName}</h1>
        <span className="chk-sep" aria-hidden="true">
          |
        </span>
        <span className="chk-meta-item" dir="ltr">
          {t("topbar.counter", { code: bootstrap.terminalCode })}
        </span>
        <span className="chk-sep" aria-hidden="true">
          |
        </span>
        <span className="chk-meta-item">
          {t("topbar.cashier", { name: bootstrap.cashier.name })}
        </span>
        <span className="chk-sep" aria-hidden="true">
          |
        </span>
        <span className="chk-meta-item mp-tabular">
          {t("topbar.shiftOpen", { time: shiftTime })}
        </span>
      </div>

      <div className="chk-topbar-controls">
        <Button
          variant="secondary"
          shortcut="Alt+L"
          data-testid="lang-toggle"
          onClick={onToggleLocale}
        >
          {locale === "en" ? t("topbar.switchToUrdu") : t("topbar.switchToEnglish")}
        </Button>
        <Button variant="secondary" data-testid="theme-toggle" onClick={onToggleTheme}>
          {theme === "light" ? t("topbar.themeDark") : t("topbar.themeLight")}
        </Button>
        <StatusPill
          status={bootstrap.status.connectivity}
          label={connectivityLabel}
          ariaLabel={t("status.connectivityTitle")}
          onClick={onOpenConnectivity}
        />
        <StatusPill
          status={bootstrap.status.fbrStatus}
          label={fbrLabel}
          ariaLabel={t("status.fbrTitle")}
          onClick={onOpenFbr}
        />
      </div>
    </header>
  );
});
