import { memo, type JSX } from "react";
import { formatShiftTime, type LocaleCode, type Translator } from "@mart-pos/i18n";
import { Button, StatusPill, type ThemeName } from "@mart-pos/ui";
import type { TerminalBootstrapWire } from "../../shared/ipc.js";

import type { TerminalViewId } from "../store/checkout-store.js";

export interface TopBarProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly activeView: TerminalViewId;
  readonly locale: LocaleCode;
  readonly theme: ThemeName;
  readonly t: Translator;
  readonly onSelectView: (view: TerminalViewId) => void;
  readonly onSwitchUser: () => void;
  readonly onToggleLocale: () => void;
  readonly onToggleTheme: () => void;
  readonly onOpenConnectivity: () => void;
  readonly onOpenFbr: () => void;
}

export const TopBar = memo(function TopBar({
  bootstrap,
  activeView,
  locale,
  theme,
  t,
  onSelectView,
  onSwitchUser,
  onToggleLocale,
  onToggleTheme,
  onOpenConnectivity,
  onOpenFbr,
}: TopBarProps): JSX.Element {
  const perms = new Set(bootstrap.cashier.permissions);
  const canPurchasing =
    perms.has("manage_purchases") || perms.has("receive_goods") || perms.has("manage_suppliers");
  const canStock =
    perms.has("adjust_stock") ||
    perms.has("approve_stock_take") ||
    perms.has("view_inventory_reports");
  const canCustomers = perms.has("manage_customers");
  const canExpenses = perms.has("record_expenses") || perms.has("view_finance_reports");
  const canImport = perms.has("bulk_import_items");
  const canViewReports =
    perms.has("view_sales_reports") ||
    perms.has("view_inventory_reports") ||
    perms.has("view_finance_reports") ||
    perms.has("view_compliance_reports") ||
    perms.has("view_control_reports");
  const canManageUsers = perms.has("manage_users") || perms.has("manage_roles");
  const canManageBackups = perms.has("manage_backups") || perms.has("export_full_data");
  const canHardware = perms.has("configure_hardware") || perms.has("sell");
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
        <nav aria-label="Workspace" className="chk-nav-group">
          <Button
            variant={activeView === "checkout" ? "primary" : "secondary"}
            data-testid="nav-checkout"
            onClick={() => onSelectView("checkout")}
          >
            {t("nav.checkout")}
          </Button>
          <Button
            variant={activeView === "shifts" ? "primary" : "secondary"}
            data-testid="nav-shifts"
            onClick={() => onSelectView("shifts")}
          >
            {t("nav.shifts")}
          </Button>
          {canPurchasing ? (
            <Button
              variant={activeView === "purchasing" ? "primary" : "secondary"}
              data-testid="nav-purchasing"
              onClick={() => onSelectView("purchasing")}
            >
              {t("nav.purchasing")}
            </Button>
          ) : null}
          {canStock ? (
            <Button
              variant={activeView === "stock" ? "primary" : "secondary"}
              data-testid="nav-stock"
              onClick={() => onSelectView("stock")}
            >
              {t("nav.stock")}
            </Button>
          ) : null}
          {canCustomers ? (
            <Button
              variant={activeView === "customers" ? "primary" : "secondary"}
              data-testid="nav-customers"
              onClick={() => onSelectView("customers")}
            >
              {t("nav.customers")}
            </Button>
          ) : null}
          {canExpenses ? (
            <Button
              variant={activeView === "expenses" ? "primary" : "secondary"}
              data-testid="nav-expenses"
              onClick={() => onSelectView("expenses")}
            >
              {t("nav.expenses")}
            </Button>
          ) : null}
          {canImport ? (
            <Button
              variant={activeView === "import" ? "primary" : "secondary"}
              data-testid="nav-import"
              onClick={() => onSelectView("import")}
            >
              {t("nav.import")}
            </Button>
          ) : null}
          {canViewReports ? (
            <Button
              variant={activeView === "reports" ? "primary" : "secondary"}
              data-testid="nav-reports"
              onClick={() => onSelectView("reports")}
            >
              {t("nav.reports")}
            </Button>
          ) : null}
          {canManageUsers ? (
            <Button
              variant={activeView === "users" ? "primary" : "secondary"}
              data-testid="nav-users"
              onClick={() => onSelectView("users")}
            >
              {t("nav.users")}
            </Button>
          ) : null}
          {canManageBackups ? (
            <Button
              variant={activeView === "backup" ? "primary" : "secondary"}
              data-testid="nav-backup"
              onClick={() => onSelectView("backup")}
            >
              {t("nav.backup")}
            </Button>
          ) : null}
          {canHardware ? (
            <Button
              variant={activeView === "hardware" ? "primary" : "secondary"}
              data-testid="nav-hardware"
              onClick={() => onSelectView("hardware")}
            >
              {t("nav.hardware")}
            </Button>
          ) : null}
        </nav>
        <Button variant="secondary" data-testid="switch-user-btn" onClick={onSwitchUser}>
          {t("nav.switchUser")}
        </Button>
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
