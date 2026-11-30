import { useCallback, useEffect, useState, type JSX } from "react";
import { formatPkr, formatQuantity, Money, Quantity } from "@mart-pos/domain";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Input, StatusPill } from "@mart-pos/ui";
import {
  bigintFromWire,
  type BarcodeLabelWire,
  type PurchasingDashboardWire,
  type SupplierStatementWire,
  type TerminalBootstrapWire,
} from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";

function parseRsToPaisaString(raw: string): string | null {
  const s = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const parts = s.split(".");
  const whole = BigInt(parts[0] ?? "0");
  const frac = BigInt((parts[1] ?? "").padEnd(2, "0"));
  return (whole * 100n + frac).toString(10);
}

function parseQtyToMilliString(raw: string): string | null {
  const s = raw.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return null;
  const parts = s.split(".");
  const whole = BigInt(parts[0] ?? "0");
  const frac = BigInt((parts[1] ?? "").padEnd(3, "0"));
  const milli = whole * 1000n + frac;
  return milli > 0n ? milli.toString(10) : null;
}

export interface PurchasingViewProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onNotify: (message: string) => void;
}

export function PurchasingView({ bootstrap, t, onNotify }: PurchasingViewProps): JSX.Element {
  const [data, setData] = useState<PurchasingDashboardWire | null>(null);
  const [banner, setBanner] = useState<{
    readonly tone: "success" | "danger" | "info";
    readonly title: string;
  } | null>(null);

  // Add Supplier state
  const [supName, setSupName] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supTerms, setSupTerms] = useState("15");

  // Receive Goods (GRN) state
  const [grnSupplierId, setGrnSupplierId] = useState("");
  const [grnInvoiceNo, setGrnInvoiceNo] = useState("");
  const [grnItemId, setGrnItemId] = useState("");
  const [grnUnitId, setGrnUnitId] = useState("");
  const [grnQty, setGrnQty] = useState("10");
  const [grnFreeQty, setGrnFreeQty] = useState("0");
  const [grnUnitCost, setGrnUnitCost] = useState("250");
  const [grnBatchNo, setGrnBatchNo] = useState("");
  const [grnExpiryDate, setGrnExpiryDate] = useState("");
  const [grnPoId, setGrnPoId] = useState("");

  // Quick PO state
  const [poSupplierId, setPoSupplierId] = useState("");
  const [poItemId, setPoItemId] = useState("");
  const [poUnitId, setPoUnitId] = useState("");
  const [poQty, setPoQty] = useState("5");
  const [poCost, setPoCost] = useState("250");

  // Supplier payment state
  const [paySupplierId, setPaySupplierId] = useState("");
  const [payRs, setPayRs] = useState("");
  const [payMethod, setPayMethod] = useState("cash");
  const [payRef, setPayRef] = useState("");

  // Statement / Labels / WhatsApp preview
  const [statement, setStatement] = useState<SupplierStatementWire | null>(null);
  const [labels, setLabels] = useState<readonly BarcodeLabelWire[]>([]);
  const [whatsAppText, setWhatsAppText] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await getTerminalApi().getPurchasingDashboard(bootstrap.cashier.userId);
      setData(res);
      const firstSup = res.suppliers.find((s) => s.active);
      if (firstSup) {
        setGrnSupplierId((cur) => cur || firstSup.id);
        setPoSupplierId((cur) => cur || firstSup.id);
        setPaySupplierId((cur) => cur || firstSup.id);
      }
      const firstItem = res.itemOptions[0];
      if (firstItem) {
        setGrnItemId((cur) => cur || firstItem.itemId);
        setPoItemId((cur) => cur || firstItem.itemId);
        const firstUnit = firstItem.units[0];
        if (firstUnit) {
          setGrnUnitId((cur) => cur || firstUnit.unitId);
          setPoUnitId((cur) => cur || firstUnit.unitId);
        }
      }
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.permissionDenied"),
      });
    }
  }, [bootstrap.cashier.userId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedGrnItem = data?.itemOptions.find((i) => i.itemId === grnItemId);
  const selectedPoItem = data?.itemOptions.find((i) => i.itemId === poItemId);

  async function handleCreateSupplier(): Promise<void> {
    if (!supName.trim()) return;
    setBanner(null);
    try {
      const created = await getTerminalApi().createSupplier({
        actorId: bootstrap.cashier.userId,
        name: supName.trim(),
        phone: supPhone.trim() || null,
        termsDays: Number.parseInt(supTerms, 10) || 0,
      });
      setSupName("");
      setSupPhone("");
      setBanner({ tone: "success", title: `Supplier ${created.name} added.` });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleCreatePo(): Promise<void> {
    const qtyMilli = parseQtyToMilliString(poQty);
    const costPaisa = parseRsToPaisaString(poCost);
    if (!poSupplierId || !poItemId || !poUnitId || !qtyMilli || !costPaisa) return;
    setBanner(null);
    try {
      const po = await getTerminalApi().createPurchaseOrder({
        actorId: bootstrap.cashier.userId,
        supplierId: poSupplierId,
        approveImmediately: true,
        lines: [
          {
            itemId: poItemId,
            unitId: poUnitId,
            orderedMilli: qtyMilli,
            unitCostPaisa: costPaisa,
          },
        ],
      });
      setBanner({ tone: "success", title: `Purchase order ${po.poNumber} created and approved.` });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleReceiveGoods(): Promise<void> {
    const qtyMilli = parseQtyToMilliString(grnQty);
    const freeMilli =
      grnFreeQty.trim() && grnFreeQty.trim() !== "0" ? parseQtyToMilliString(grnFreeQty) : "0";
    const costPaisa = parseRsToPaisaString(grnUnitCost);
    if (
      !grnSupplierId ||
      !grnInvoiceNo.trim() ||
      !grnItemId ||
      !grnUnitId ||
      !qtyMilli ||
      !costPaisa
    ) {
      setBanner({
        tone: "danger",
        title: "Enter supplier, invoice number, item, quantity and cost.",
      });
      return;
    }
    setBanner(null);
    try {
      const grn = await getTerminalApi().receiveGoods({
        actorId: bootstrap.cashier.userId,
        supplierId: grnSupplierId,
        supplierInvoiceNo: grnInvoiceNo.trim(),
        poId: grnPoId || null,
        lines: [
          {
            itemId: grnItemId,
            unitId: grnUnitId,
            receivedMilli: qtyMilli,
            ...(freeMilli ? { freeQtyMilli: freeMilli } : {}),
            unitCostPaisa: costPaisa,
            batchNo: grnBatchNo.trim() || null,
            expiryDate: grnExpiryDate.trim() || null,
          },
        ],
      });
      setGrnInvoiceNo("");
      setGrnBatchNo("");
      setGrnExpiryDate("");
      setBanner({
        tone: "success",
        title: `Goods receipt ${grn.grnNumber} posted (${formatPkr(Money.fromPaisa(bigintFromWire(grn.totalPaisa)))}).`,
      });
      onNotify(`GRN ${grn.grnNumber} posted.`);
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleSupplierPayment(): Promise<void> {
    const amountPaisa = parseRsToPaisaString(payRs);
    if (!paySupplierId || !amountPaisa || amountPaisa === "0") return;
    setBanner(null);
    try {
      const res = await getTerminalApi().recordSupplierPayment({
        actorId: bootstrap.cashier.userId,
        supplierId: paySupplierId,
        amountPaisa,
        method: payMethod,
        reference: payRef.trim(),
      });
      setPayRs("");
      setPayRef("");
      setBanner({
        tone: "success",
        title: `Supplier payment recorded. New payable balance: ${formatPkr(Money.fromPaisa(bigintFromWire(res.newBalancePaisa)))}.`,
      });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleViewStatement(supplierId: string): Promise<void> {
    try {
      const stmt = await getTerminalApi().getSupplierStatement({
        actorId: bootstrap.cashier.userId,
        supplierId,
      });
      setStatement(stmt);
      setLabels([]);
      setWhatsAppText(null);
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleViewLabels(grnId: string): Promise<void> {
    try {
      const res = await getTerminalApi().generateGrnLabels({
        actorId: bootstrap.cashier.userId,
        grnId,
      });
      setLabels(res);
      setStatement(null);
      setWhatsAppText(null);
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handlePoWhatsApp(poId: string): Promise<void> {
    try {
      const res = await getTerminalApi().formatPurchaseOrderWhatsApp({
        actorId: bootstrap.cashier.userId,
        poId,
      });
      setWhatsAppText(res.text);
      setStatement(null);
      setLabels([]);
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  return (
    <main className="hw-layout" data-testid="purchasing-view" aria-label={t("purchasing.title")}>
      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <h2 className="hw-heading">{t("purchasing.title")}</h2>
          {banner ? <Banner tone={banner.tone} title={banner.title} /> : null}

          <h3 className="hw-subheading">{t("purchasing.grnSection")}</h3>
          <div className="chk-form-grid">
            <label className="chk-field">
              <span className="mp-label">Supplier</span>
              <select
                className="chk-select"
                data-testid="grn-supplier"
                value={grnSupplierId}
                onChange={(e) => setGrnSupplierId(e.target.value)}
              >
                {(data?.suppliers ?? [])
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
            <Input
              id="grn-invoice-no"
              label="Supplier invoice no."
              data-testid="grn-invoice-no"
              value={grnInvoiceNo}
              onChange={(e) => setGrnInvoiceNo(e.target.value)}
              placeholder="INV-2026-001"
            />
            <label className="chk-field">
              <span className="mp-label">Linked PO (optional)</span>
              <select
                className="chk-select"
                value={grnPoId}
                onChange={(e) => setGrnPoId(e.target.value)}
              >
                <option value="">Direct invoice (no PO)</option>
                {(data?.purchaseOrders ?? [])
                  .filter((p) => p.status === "APPROVED" || p.status === "PARTIALLY_RECEIVED")
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.poNumber} ({p.supplierName})
                    </option>
                  ))}
              </select>
            </label>
            <label className="chk-field">
              <span className="mp-label">Item</span>
              <select
                className="chk-select"
                data-testid="grn-item"
                value={grnItemId}
                onChange={(e) => {
                  const id = e.target.value;
                  setGrnItemId(id);
                  const found = data?.itemOptions.find((i) => i.itemId === id);
                  if (found?.units[0]) setGrnUnitId(found.units[0].unitId);
                }}
              >
                {(data?.itemOptions ?? []).map((it) => (
                  <option key={it.itemId} value={it.itemId}>
                    {it.code} — {it.nameEn}
                  </option>
                ))}
              </select>
            </label>
            <label className="chk-field">
              <span className="mp-label">Unit</span>
              <select
                className="chk-select"
                data-testid="grn-unit"
                value={grnUnitId}
                onChange={(e) => setGrnUnitId(e.target.value)}
              >
                {(selectedGrnItem?.units ?? []).map((u) => (
                  <option key={u.unitId} value={u.unitId}>
                    {u.unitName}
                  </option>
                ))}
              </select>
            </label>
            <Input
              id="grn-qty"
              label="Received qty"
              data-testid="grn-qty"
              value={grnQty}
              onChange={(e) => setGrnQty(e.target.value)}
            />
            <Input
              id="grn-free-qty"
              label="Free qty"
              value={grnFreeQty}
              onChange={(e) => setGrnFreeQty(e.target.value)}
            />
            <Input
              id="grn-cost"
              label="Unit cost (Rs)"
              data-testid="grn-cost"
              value={grnUnitCost}
              onChange={(e) => setGrnUnitCost(e.target.value)}
            />
            <Input
              id="grn-batch"
              label="Batch no. (optional)"
              data-testid="grn-batch"
              value={grnBatchNo}
              onChange={(e) => setGrnBatchNo(e.target.value)}
              placeholder="B-2026-11"
            />
            <Input
              id="grn-expiry"
              label="Expiry date (YYYY-MM-DD)"
              data-testid="grn-expiry"
              value={grnExpiryDate}
              onChange={(e) => setGrnExpiryDate(e.target.value)}
              placeholder="2027-01-15"
            />
          </div>
          <Button
            variant="primary"
            data-testid="grn-submit-btn"
            onClick={() => void handleReceiveGoods()}
          >
            {t("purchasing.receiveGoodsAction")}
          </Button>
        </section>

        <section className="chk-pane hw-card">
          <h3 className="hw-subheading" id="grn-history-heading">
            Recent goods receipts (GRN)
          </h3>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="grn-history-heading"
            className="bo-table-wrapper"
          >
            <table className="bo-table" data-testid="grn-history-table">
              <thead>
                <tr>
                  <th scope="col">GRN</th>
                  <th scope="col">Supplier</th>
                  <th scope="col">Invoice</th>
                  <th scope="col" data-numeric="true">
                    Total
                  </th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {(data?.goodsReceipts ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5}>No goods receipts recorded yet.</td>
                  </tr>
                ) : (
                  (data?.goodsReceipts ?? []).map((g) => (
                    <tr key={g.id}>
                      <th scope="row">
                        <bdi dir="ltr">{g.grnNumber}</bdi>
                      </th>
                      <td>{g.supplierName}</td>
                      <td>
                        <bdi dir="ltr">{g.supplierInvoiceNo}</bdi>
                      </td>
                      <td data-numeric="true">
                        <bdi dir="ltr">
                          {formatPkr(Money.fromPaisa(bigintFromWire(g.totalPaisa)))}
                        </bdi>
                      </td>
                      <td>
                        <Button variant="secondary" onClick={() => void handleViewLabels(g.id)}>
                          {t("purchasing.labelsAction")}
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="chk-pane hw-card">
          <h3 className="hw-subheading">{t("purchasing.poSection")}</h3>
          <div className="chk-form-grid">
            <label className="chk-field">
              <span className="mp-label">Supplier</span>
              <select
                className="chk-select"
                value={poSupplierId}
                onChange={(e) => setPoSupplierId(e.target.value)}
              >
                {(data?.suppliers ?? [])
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="chk-field">
              <span className="mp-label">Item</span>
              <select
                className="chk-select"
                value={poItemId}
                onChange={(e) => {
                  const id = e.target.value;
                  setPoItemId(id);
                  const found = data?.itemOptions.find((i) => i.itemId === id);
                  if (found?.units[0]) setPoUnitId(found.units[0].unitId);
                }}
              >
                {(data?.itemOptions ?? []).map((it) => (
                  <option key={it.itemId} value={it.itemId}>
                    {it.code} — {it.nameEn}
                  </option>
                ))}
              </select>
            </label>
            <label className="chk-field">
              <span className="mp-label">Unit</span>
              <select
                className="chk-select"
                value={poUnitId}
                onChange={(e) => setPoUnitId(e.target.value)}
              >
                {(selectedPoItem?.units ?? []).map((u) => (
                  <option key={u.unitId} value={u.unitId}>
                    {u.unitName}
                  </option>
                ))}
              </select>
            </label>
            <Input
              id="po-qty"
              label="Order qty"
              value={poQty}
              onChange={(e) => setPoQty(e.target.value)}
            />
            <Input
              id="po-cost"
              label="Unit cost (Rs)"
              value={poCost}
              onChange={(e) => setPoCost(e.target.value)}
            />
          </div>
          <Button
            variant="secondary"
            data-testid="create-po-btn"
            onClick={() => void handleCreatePo()}
          >
            {t("purchasing.createPoAction")}
          </Button>

          <div tabIndex={0} role="region" aria-label="Purchase orders" className="bo-table-wrapper">
            <table className="bo-table">
              <thead>
                <tr>
                  <th scope="col">PO</th>
                  <th scope="col">Supplier</th>
                  <th scope="col">Status</th>
                  <th scope="col" data-numeric="true">
                    Total
                  </th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {(data?.purchaseOrders ?? []).map((po) => (
                  <tr key={po.id}>
                    <th scope="row">
                      <bdi dir="ltr">{po.poNumber}</bdi>
                    </th>
                    <td>{po.supplierName}</td>
                    <td>
                      <StatusPill
                        status={po.status === "RECEIVED" ? "Confirmed" : "Pending"}
                        label={po.status}
                        ariaLabel={po.status}
                      />
                    </td>
                    <td data-numeric="true">
                      <bdi dir="ltr">
                        {formatPkr(Money.fromPaisa(bigintFromWire(po.totalPaisa)))}
                      </bdi>
                    </td>
                    <td>
                      <Button variant="secondary" onClick={() => void handlePoWhatsApp(po.id)}>
                        WhatsApp
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <h3 className="hw-subheading" id="suppliers-heading">
            {t("purchasing.suppliersSection")}
          </h3>
          <div className="chk-form-grid">
            <Input
              id="supplier-name-input"
              label="Supplier name"
              data-testid="supplier-name-input"
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
            />
            <Input
              id="supplier-phone-input"
              label="Phone"
              value={supPhone}
              onChange={(e) => setSupPhone(e.target.value)}
            />
            <Input
              id="supplier-terms-input"
              label="Terms (days)"
              value={supTerms}
              onChange={(e) => setSupTerms(e.target.value)}
            />
          </div>
          <Button
            variant="secondary"
            data-testid="add-supplier-btn"
            onClick={() => void handleCreateSupplier()}
          >
            {t("purchasing.addSupplierAction")}
          </Button>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="suppliers-heading"
            className="bo-table-wrapper"
          >
            <table className="bo-table" data-testid="suppliers-table">
              <thead>
                <tr>
                  <th scope="col">Supplier</th>
                  <th scope="col">Terms</th>
                  <th scope="col" data-numeric="true">
                    Payable
                  </th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {(data?.suppliers ?? []).map((s) => (
                  <tr key={s.id}>
                    <th scope="row">
                      {s.name} {!s.active ? "(Inactive)" : ""}
                    </th>
                    <td>{s.termsDays}d</td>
                    <td data-numeric="true">
                      <bdi dir="ltr">
                        {formatPkr(Money.fromPaisa(bigintFromWire(s.balancePaisa)))}
                      </bdi>
                    </td>
                    <td>
                      <Button variant="secondary" onClick={() => void handleViewStatement(s.id)}>
                        {t("purchasing.statementAction")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="chk-pane hw-card">
          <h3 className="hw-subheading">{t("purchasing.paySupplierAction")}</h3>
          <div className="chk-form-grid">
            <label className="chk-field">
              <span className="mp-label">Supplier</span>
              <select
                className="chk-select"
                value={paySupplierId}
                onChange={(e) => setPaySupplierId(e.target.value)}
              >
                {(data?.suppliers ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <Input
              id="supplier-pay-amount"
              label="Amount (Rs)"
              data-testid="supplier-pay-amount"
              value={payRs}
              onChange={(e) => setPayRs(e.target.value)}
            />
            <label className="chk-field">
              <span className="mp-label">Method</span>
              <select
                className="chk-select"
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
              >
                <option value="cash">Cash</option>
                <option value="bank">Bank transfer</option>
                <option value="cheque">Cheque</option>
              </select>
            </label>
            <Input
              id="supplier-pay-ref"
              label="Reference"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="CHQ-1042"
            />
          </div>
          <Button
            variant="primary"
            data-testid="supplier-pay-btn"
            onClick={() => void handleSupplierPayment()}
          >
            {t("purchasing.paySupplierAction")}
          </Button>
        </section>

        {statement ? (
          <section className="chk-pane hw-card">
            <h3 className="hw-subheading">Statement: {statement.supplier.name}</h3>
            <pre className="hw-bundle-pre">{statement.statementText}</pre>
          </section>
        ) : null}

        {whatsAppText ? (
          <section className="chk-pane hw-card">
            <h3 className="hw-subheading">WhatsApp PO text</h3>
            <pre className="hw-bundle-pre">{whatsAppText}</pre>
          </section>
        ) : null}

        {labels.length > 0 ? (
          <section className="chk-pane hw-card">
            <h3 className="hw-subheading">GRN Barcode Labels ({labels.length} SKU, ZPL ready)</h3>
            <pre className="hw-bundle-pre">
              {labels
                .map(
                  (l) =>
                    `${l.itemCode} | ${l.itemName} | ${l.barcode} | ${l.priceText} | Copies: ${l.copies}\n${l.zpl}`,
                )
                .join("\n\n")}
            </pre>
          </section>
        ) : null}
      </div>
    </main>
  );
}

void formatQuantity;
void Quantity;
