/**
 * Explicit RBAC permission catalog & built-in role presets (Blueprint M11 & 8.2 Scenario 15).
 *
 * Invariants:
 * - Permissions are checked exclusively via explicit rows in role_permissions.
 * - Never hardcode role names in authorization checks; always check explicit permission keys.
 */

export interface PermissionDefinition {
  readonly key: string;
  readonly group: "checkout" | "shifts" | "reports" | "inventory" | "parties" | "admin";
  readonly label: string;
}

export const ALL_PERMISSIONS: readonly PermissionDefinition[] = [
  // Checkout
  { key: "sell", group: "checkout", label: "Create and finalize sales" },
  { key: "hold", group: "checkout", label: "Hold and recall bills" },
  { key: "discount_line", group: "checkout", label: "Apply line discounts within cap" },
  { key: "discount_bill", group: "checkout", label: "Apply bill discounts within cap" },
  { key: "discount_unlimited", group: "checkout", label: "Approve discounts above cashier cap" },
  { key: "price_override", group: "checkout", label: "Override item price at counter" },
  { key: "void_line", group: "checkout", label: "Void line after payment started" },
  { key: "void_bill", group: "checkout", label: "Void draft or authorize bill reversal" },
  { key: "return_with_bill", group: "checkout", label: "Process return with receipt" },
  { key: "return_no_bill", group: "checkout", label: "Approve no-bill return" },
  { key: "credit_override", group: "checkout", label: "Override customer credit limit" },
  { key: "no_sale_drawer_open", group: "checkout", label: "Open cash drawer without a sale" },
  { key: "reprint_receipt", group: "checkout", label: "Reprint past receipts" },

  // Shifts & Cash Control
  { key: "open_shift", group: "shifts", label: "Open counter shift" },
  { key: "close_shift", group: "shifts", label: "Submit blind cash count to close shift" },
  { key: "cash_in_out", group: "shifts", label: "Record cash in, cash out, safe drop, payout" },
  { key: "approve_shift_variance", group: "shifts", label: "Approve shift cash variance" },
  { key: "view_x_report", group: "shifts", label: "View and print interim X report" },
  { key: "view_z_report", group: "shifts", label: "View and print closing Z report" },
  { key: "close_business_day", group: "shifts", label: "Close branch business day" },
  {
    key: "override_closed_day",
    group: "shifts",
    label: "Post adjustment to a closed business day",
  },

  // Reports & Audit
  { key: "view_sales_reports", group: "reports", label: "View sales and tax reports" },
  {
    key: "view_inventory_reports",
    group: "reports",
    label: "View stock, expiry and reorder reports",
  },
  {
    key: "view_finance_reports",
    group: "reports",
    label: "View cash book, day book, aging and P&L",
  },
  {
    key: "view_cost_and_margin",
    group: "reports",
    label: "View item purchase cost and profit margins",
  },
  {
    key: "view_compliance_reports",
    group: "reports",
    label: "View FBR status and sequence gap reports",
  },
  {
    key: "view_control_reports",
    group: "reports",
    label: "View overrides, voids and control logs",
  },
  { key: "view_audit_log", group: "reports", label: "View immutable audit trail" },
  { key: "export_reports", group: "reports", label: "Export reports to CSV, Excel and PDF" },

  // Catalog, Inventory & Purchasing (Phase 2 ready)
  { key: "edit_items", group: "inventory", label: "Create and edit catalog items" },
  { key: "change_prices", group: "inventory", label: "Change selling prices" },
  {
    key: "bulk_import_items",
    group: "inventory",
    label: "Import items from CSV/Excel and undo batch",
  },
  { key: "manage_purchases", group: "inventory", label: "Create and approve purchase orders" },
  { key: "receive_goods", group: "inventory", label: "Receive goods (GRN) and supplier returns" },
  { key: "adjust_stock", group: "inventory", label: "Post stock adjustments" },
  { key: "approve_stock_take", group: "inventory", label: "Approve stock take variances" },

  // Parties & Expenses
  { key: "manage_suppliers", group: "parties", label: "Manage suppliers and payables ledger" },
  {
    key: "manage_customers",
    group: "parties",
    label: "Manage customers, credit limits and khata payments",
  },
  {
    key: "record_expenses",
    group: "parties",
    label: "Record shop expenses and recurring templates",
  },

  // Administration, Hardware & Backups
  { key: "manage_users", group: "admin", label: "Create, edit and deactivate users" },
  { key: "manage_roles", group: "admin", label: "Create and edit custom role permissions" },
  {
    key: "configure_hardware",
    group: "admin",
    label: "Configure printer, scanner and diagnostics",
  },
  {
    key: "manage_backups",
    group: "admin",
    label: "Create encrypted backups and run restore drills",
  },
  { key: "restore_backup", group: "admin", label: "Restore shop database from backup" },
  { key: "export_full_data", group: "admin", label: "Export full shop data archive" },
] as const;

export const ALL_PERMISSION_KEYS: readonly string[] = ALL_PERMISSIONS.map((p) => p.key);

export const BUILTIN_ROLE_PERMISSIONS: Readonly<Record<string, readonly string[]>> = {
  Owner: ALL_PERMISSION_KEYS,
  Manager: ALL_PERMISSION_KEYS.filter(
    (p) => p !== "restore_backup" && p !== "manage_roles" && p !== "override_closed_day",
  ),
  Cashier: [
    "sell",
    "hold",
    "open_shift",
    "close_shift",
    "discount_line",
    "discount_bill",
    "return_with_bill",
    "reprint_receipt",
  ],
  "Stock keeper": [
    "edit_items",
    "bulk_import_items",
    "manage_purchases",
    "receive_goods",
    "adjust_stock",
    "view_inventory_reports",
  ],
  Accountant: [
    "view_x_report",
    "view_z_report",
    "view_sales_reports",
    "view_inventory_reports",
    "view_finance_reports",
    "view_cost_and_margin",
    "view_compliance_reports",
    "view_control_reports",
    "view_audit_log",
    "export_reports",
    "record_expenses",
    "manage_suppliers",
    "manage_customers",
    "export_full_data",
  ],
};
