import { StrictMode, useState, type JSX } from "react";
import { createRoot } from "react-dom/client";
import "../src/fonts.css";
import "../src/tokens.css";
import "../src/components.css";
import "./demo.css";
import {
  Banner,
  Button,
  Dialog,
  Input,
  StatusPill,
  Table,
  THEME_TOKENS,
  type DensityMode,
  type StatusVocabulary,
  type TableColumn,
  type ThemeName,
} from "../src/index.js";

interface SampleLine {
  readonly id: string;
  readonly itemEn: string;
  readonly itemUr: string; // needs-review
  readonly qty: string;
  readonly rate: string;
  readonly total: string;
}

const SAMPLE_LINES: readonly SampleLine[] = [
  {
    id: "1",
    itemEn: "Basmati Rice 5kg",
    itemUr: "باسمتی چاول 5 کلو", // needs-review
    qty: "1",
    rate: "1,450.00",
    total: "1,450.00",
  },
  {
    id: "2",
    itemEn: "Cooking Oil 1L",
    itemUr: "کوکنگ آئل 1 لیٹر", // needs-review
    qty: "2",
    rate: "480.00",
    total: "960.00",
  },
];

const STATUSES: readonly StatusVocabulary[] = [
  "Online",
  "Offline",
  "Syncing",
  "Pending",
  "Confirmed",
  "Failed",
  "Locked",
];

function DemoApp(): JSX.Element {
  const [theme, setTheme] = useState<ThemeName>("light");
  const [rtl, setRtl] = useState(false);
  const [density, setDensity] = useState<DensityMode>("comfortable");
  const [selectedId, setSelectedId] = useState("1");
  const [dialogOpen, setDialogOpen] = useState(false);

  const tokens = THEME_TOKENS[theme];
  const swatches: readonly [string, string][] = [
    ["bg.page", tokens.bg.page],
    ["bg.surface", tokens.bg.surface],
    ["bg.subtle", tokens.bg.subtle],
    ["border.default", tokens.border.default],
    ["text.primary", tokens.text.primary],
    ["text.muted", tokens.text.muted],
    ["brand.default", tokens.brand.default],
    ["brand.strong", tokens.brand.strong],
    ["status.success", tokens.status.success],
    ["status.warning", tokens.status.warning],
    ["status.danger", tokens.status.danger],
    ["status.info", tokens.status.info],
  ];

  const columns: readonly TableColumn<SampleLine>[] = [
    {
      key: "item",
      header: rtl ? "آئٹم" : "Item", // needs-review
      render: (r) => (rtl ? r.itemUr : r.itemEn),
    },
    { key: "qty", header: rtl ? "مقدار" : "Qty", numeric: true, render: (r) => r.qty }, // needs-review
    { key: "rate", header: rtl ? "قیمت" : "Rate", numeric: true, render: (r) => r.rate }, // needs-review
    { key: "total", header: rtl ? "کل" : "Total", numeric: true, render: (r) => r.total }, // needs-review
  ];

  return (
    <div className="mp-root" data-theme={theme} data-density={density} dir={rtl ? "rtl" : "ltr"}>
      <main className="demo-shell">
        <header className="demo-header">
          <div>
            <h1>Mart POS Design System (Blueprint Part 7)</h1>
            <p className="demo-mono">
              Radius 6px / 8px · 4px grid · Tabular numerals · WCAG AA light and dark
            </p>
          </div>
          <div className="demo-controls">
            <Button
              variant="secondary"
              onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            >
              {theme === "light" ? "Switch to dark" : "Switch to light"}
            </Button>
            <Button variant="secondary" onClick={() => setRtl(!rtl)}>
              {rtl ? "Switch to English LTR" : "Switch to Urdu RTL"}
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                setDensity(
                  density === "comfortable"
                    ? "compact"
                    : density === "compact"
                      ? "touch"
                      : "comfortable",
                )
              }
            >
              Density: {density}
            </Button>
          </div>
        </header>

        <section className="demo-section">
          <h2>Color Tokens ({theme})</h2>
          <div className="demo-swatches">
            {swatches.map(([name, hex]) => (
              <div key={name} className="demo-swatch">
                <div className="demo-swatch-chip" style={{ backgroundColor: hex }} />
                <span>{name}</span>
                <span className="demo-mono" dir="ltr">
                  {hex}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="demo-section">
          <h2>Buttons &amp; Status Pills</h2>
          <div className="demo-row">
            <Button variant="primary" shortcut="F9">
              Pay
            </Button>
            <Button variant="secondary" shortcut="F4">
              Hold bill
            </Button>
            <Button variant="secondary" onClick={() => setDialogOpen(true)}>
              Open confirmation
            </Button>
          </div>
          <div className="demo-row">
            {STATUSES.map((status) => (
              <StatusPill key={status} status={status} />
            ))}
          </div>
        </section>

        <section className="demo-section">
          <h2>Inputs</h2>
          <div className="demo-row">
            <Input
              id="demo-barcode"
              label="Barcode"
              hint="Scan or type item code"
              ltr
              defaultValue="8961003025012"
            />
            <Input
              id="demo-tender"
              label="Cash tendered (Rs)"
              numeric
              defaultValue="2,500.00"
              hint="Selects full value on focus"
            />
            <Input
              id="demo-error"
              label="Discount"
              numeric
              defaultValue="5000"
              error="Discount exceeds cashier limit. Ask a manager to approve."
            />
          </div>
        </section>

        <section className="demo-section">
          <h2>Table (Keyboard Arrow Navigation &amp; Sticky Totals)</h2>
          <Table
            columns={columns}
            rows={SAMPLE_LINES}
            getRowId={(r) => r.id}
            selectedRowId={selectedId}
            onSelectRow={setSelectedId}
            totalsRow={{ item: "Total", qty: "3", rate: "", total: "Rs 2,410.00" }}
          />
        </section>

        <section className="demo-section">
          <h2>Actionable Banners</h2>
          <Banner
            tone="warning"
            title="Printer not found."
            actionText="Check the USB cable, then press Retry."
            details="T01 / PRINTER_USB_DISCONNECTED"
            onCopyDetails={() => undefined}
          />
          <Banner
            tone="danger"
            title="Offline FBR queue older than 12 hours."
            actionText="Check internet connectivity so pending bills submit within 24 hours."
          />
        </section>

        <Dialog
          open={dialogOpen}
          title="Void draft bill T01-2611-000482"
          description="This marks the draft as voided and logs your reason code."
          confirmLabel="Void draft"
          destructive
          onClose={() => setDialogOpen(false)}
          onConfirm={() => setDialogOpen(false)}
        />
      </main>
    </div>
  );
}

const mount = document.getElementById("root");
if (mount) {
  createRoot(mount).render(
    <StrictMode>
      <DemoApp />
    </StrictMode>,
  );
}
