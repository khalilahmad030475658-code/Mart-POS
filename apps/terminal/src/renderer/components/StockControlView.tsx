import { useCallback, useEffect, useState, type JSX } from "react";
import { formatQuantity, Quantity } from "@mart-pos/domain";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Input, StatusPill } from "@mart-pos/ui";
import {
  bigintFromWire,
  type StockControlDashboardWire,
  type TerminalBootstrapWire,
} from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";

function parseSignedQtyMilli(raw: string): string | null {
  const s = raw.trim();
  if (!/^-?\d+(\.\d{1,3})?$/.test(s)) return null;
  const neg = s.startsWith("-");
  const abs = neg ? s.slice(1) : s;
  const parts = abs.split(".");
  const whole = BigInt(parts[0] ?? "0");
  const frac = BigInt((parts[1] ?? "").padEnd(3, "0"));
  const milli = whole * 1000n + frac;
  if (milli === 0n) return null;
  return (neg ? -milli : milli).toString(10);
}

function parseNonNegQtyMilli(raw: string): string | null {
  const s = raw.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return null;
  const parts = s.split(".");
  const whole = BigInt(parts[0] ?? "0");
  const frac = BigInt((parts[1] ?? "").padEnd(3, "0"));
  return (whole * 1000n + frac).toString(10);
}

export interface StockControlViewProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onNotify: (message: string) => void;
}

export function StockControlView({ bootstrap, t, onNotify }: StockControlViewProps): JSX.Element {
  const [data, setData] = useState<StockControlDashboardWire | null>(null);
  const [banner, setBanner] = useState<{
    readonly tone: "success" | "danger" | "info";
    readonly title: string;
  } | null>(null);

  // Adjustment state
  const [adjItemId, setAdjItemId] = useState("");
  const [adjReason, setAdjReason] = useState<
    "damage" | "expiry" | "theft" | "count_correction" | "other"
  >("damage");
  const [adjDelta, setAdjDelta] = useState("-1");
  const [adjNote, setAdjNote] = useState("");

  // Stock take state
  const [takeScope, setTakeScope] = useState("Cycle Count");
  const [activeTakeId, setActiveTakeId] = useState<string | null>(null);
  const [countDrafts, setCountDrafts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const res = await getTerminalApi().getStockControlDashboard(bootstrap.cashier.userId);
      setData(res);
      if (res.itemOptions[0]) {
        setAdjItemId((cur) => cur || res.itemOptions[0]?.itemId || "");
      }
      const openTake = res.stockTakes.find(
        (st) => st.status !== "APPROVED" && st.status !== "CANCELLED",
      );
      if (openTake) {
        setActiveTakeId(openTake.id);
        setCountDrafts((prev) => {
          const next = { ...prev };
          for (const l of openTake.lines) {
            if (next[l.id] === undefined) {
              next[l.id] = formatQuantity(Quantity.fromMilli(bigintFromWire(l.countedMilli)));
            }
          }
          return next;
        });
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

  const activeTake =
    data?.stockTakes.find((st) => st.id === activeTakeId) ?? data?.stockTakes[0] ?? null;

  async function handlePostAdjustment(): Promise<void> {
    const qtyDeltaMilli = parseSignedQtyMilli(adjDelta);
    if (!adjItemId || !qtyDeltaMilli) {
      setBanner({ tone: "danger", title: "Select an item and enter a non-zero quantity delta." });
      return;
    }
    setBanner(null);
    try {
      const res = await getTerminalApi().createStockAdjustment({
        actorId: bootstrap.cashier.userId,
        reasonCode: adjReason,
        note: adjNote.trim() || null,
        lines: [{ itemId: adjItemId, qtyDeltaMilli }],
      });
      setAdjNote("");
      setBanner({ tone: "success", title: `Stock adjustment posted (${res.lineCount} line).` });
      onNotify("Stock adjustment posted.");
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.permissionDenied"),
      });
    }
  }

  async function handleStartStockTake(): Promise<void> {
    setBanner(null);
    try {
      const firstFive = (data?.itemOptions ?? []).slice(0, 5).map((i) => i.itemId);
      const created = await getTerminalApi().createStockTake({
        actorId: bootstrap.cashier.userId,
        scope: takeScope.trim() || "Cycle Count",
        itemIds: firstFive,
      });
      setActiveTakeId(created.id);
      const initial: Record<string, string> = {};
      for (const l of created.lines) {
        initial[l.id] = formatQuantity(Quantity.fromMilli(bigintFromWire(l.countedMilli)));
      }
      setCountDrafts(initial);
      setBanner({
        tone: "success",
        title: `Stock take '${created.scope}' started (${created.lines.length} items).`,
      });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.permissionDenied"),
      });
    }
  }

  async function handleSaveCounts(): Promise<void> {
    if (!activeTake) return;
    setBanner(null);
    const counts: { lineId: string; countedMilli: string }[] = [];
    for (const l of activeTake.lines) {
      const parsed = parseNonNegQtyMilli(countDrafts[l.id] ?? "0");
      if (parsed === null) {
        setBanner({ tone: "danger", title: `Invalid count for ${l.itemCode}.` });
        return;
      }
      counts.push({ lineId: l.id, countedMilli: parsed });
    }
    try {
      await getTerminalApi().recordStockTakeCounts({
        actorId: bootstrap.cashier.userId,
        stockTakeId: activeTake.id,
        counts,
      });
      setBanner({ tone: "success", title: "Stock take counts saved for review." });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleApproveStockTake(): Promise<void> {
    if (!activeTake) return;
    setBanner(null);
    try {
      const res = await getTerminalApi().approveStockTake({
        actorId: bootstrap.cashier.userId,
        stockTakeId: activeTake.id,
      });
      setBanner({
        tone: "success",
        title: `Stock take approved. Posted ${res.movementsPosted} immutable variance adjustment(s).`,
      });
      onNotify(`Stock take approved (${res.movementsPosted} adjustments).`);
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.permissionDenied"),
      });
    }
  }

  return (
    <main className="hw-layout" data-testid="stock-view" aria-label={t("stock.title")}>
      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <div className="hw-card-head">
            <h2 className="hw-heading">{t("stock.title")}</h2>
            <StatusPill
              status={(data?.reconciliationMismatchCount ?? 0) === 0 ? "Confirmed" : "Failed"}
              label={
                (data?.reconciliationMismatchCount ?? 0) === 0
                  ? "Stock ledger reconciled"
                  : `${data?.reconciliationMismatchCount ?? 0} mismatches`
              }
              ariaLabel="Stock reconciliation"
            />
          </div>
          {banner ? <Banner tone={banner.tone} title={banner.title} /> : null}

          <h3 className="hw-subheading">{t("stock.stockTakeSection")}</h3>
          <div className="chk-form-grid">
            <Input
              id="stock-take-scope"
              label="Stock take scope"
              data-testid="stock-take-scope"
              value={takeScope}
              onChange={(e) => setTakeScope(e.target.value)}
            />
          </div>
          <div className="chk-method-row">
            <Button
              variant="primary"
              data-testid="create-stock-take-btn"
              onClick={() => void handleStartStockTake()}
            >
              {t("stock.createTakeAction")}
            </Button>
            {activeTake && activeTake.status !== "APPROVED" ? (
              <>
                <Button
                  variant="secondary"
                  data-testid="save-counts-btn"
                  onClick={() => void handleSaveCounts()}
                >
                  {t("stock.saveCountsAction")}
                </Button>
                <Button
                  variant="primary"
                  data-testid="approve-stock-take-btn"
                  onClick={() => void handleApproveStockTake()}
                >
                  {t("stock.approveTakeAction")}
                </Button>
              </>
            ) : null}
          </div>

          {activeTake ? (
            <div
              tabIndex={0}
              role="region"
              aria-label="Stock take lines"
              className="bo-table-wrapper"
            >
              <table className="bo-table" data-testid="stock-take-table">
                <thead>
                  <tr>
                    <th scope="col">SKU</th>
                    <th scope="col">Item</th>
                    <th scope="col" data-numeric="true">
                      System
                    </th>
                    <th scope="col" data-numeric="true">
                      Counted
                    </th>
                    <th scope="col" data-numeric="true">
                      Variance
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {activeTake.lines.map((l, idx) => (
                    <tr key={l.id}>
                      <th scope="row">
                        <bdi dir="ltr">{l.itemCode}</bdi>
                      </th>
                      <td>{l.itemName}</td>
                      <td data-numeric="true">
                        <bdi dir="ltr">
                          {formatQuantity(Quantity.fromMilli(bigintFromWire(l.systemMilli)))}
                        </bdi>
                      </td>
                      <td data-numeric="true">
                        {activeTake.status === "APPROVED" ? (
                          <bdi dir="ltr">
                            {formatQuantity(Quantity.fromMilli(bigintFromWire(l.countedMilli)))}
                          </bdi>
                        ) : (
                          <input
                            className="mp-input"
                            style={{ inlineSize: "88px", textAlign: "end" }}
                            data-testid={`stock-count-input-${idx}`}
                            value={countDrafts[l.id] ?? ""}
                            onChange={(e) =>
                              setCountDrafts((prev) => ({ ...prev, [l.id]: e.target.value }))
                            }
                          />
                        )}
                      </td>
                      <td data-numeric="true">
                        <bdi dir="ltr">
                          {formatQuantity(Quantity.fromMilli(bigintFromWire(l.varianceMilli)))}
                        </bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        <section className="chk-pane hw-card">
          <h3 className="hw-subheading">{t("stock.adjustmentSection")}</h3>
          <div className="chk-form-grid">
            <label className="chk-field">
              <span className="mp-label">Item</span>
              <select
                className="chk-select"
                data-testid="adj-item"
                value={adjItemId}
                onChange={(e) => setAdjItemId(e.target.value)}
              >
                {(data?.itemOptions ?? []).map((it) => (
                  <option key={it.itemId} value={it.itemId}>
                    {it.code} — {it.nameEn}
                  </option>
                ))}
              </select>
            </label>
            <label className="chk-field">
              <span className="mp-label">Reason code</span>
              <select
                className="chk-select"
                data-testid="adj-reason"
                value={adjReason}
                onChange={(e) =>
                  setAdjReason(
                    e.target.value as "damage" | "expiry" | "theft" | "count_correction" | "other",
                  )
                }
              >
                <option value="damage">Damage</option>
                <option value="expiry">Expiry</option>
                <option value="theft">Theft / shrinkage</option>
                <option value="count_correction">Count correction</option>
                <option value="other">Other</option>
              </select>
            </label>
            <Input
              id="adj-delta"
              label="Qty delta (+/-)"
              data-testid="adj-delta"
              value={adjDelta}
              onChange={(e) => setAdjDelta(e.target.value)}
            />
            <Input
              id="adj-note"
              label="Note"
              value={adjNote}
              onChange={(e) => setAdjNote(e.target.value)}
              placeholder="Damaged packet"
            />
          </div>
          <Button
            variant="secondary"
            data-testid="post-adjustment-btn"
            onClick={() => void handlePostAdjustment()}
          >
            {t("stock.postAdjustmentAction")}
          </Button>
        </section>
      </div>

      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <h3 className="hw-subheading" id="expiry-heading">
            {t("stock.expirySection")}
          </h3>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="expiry-heading"
            className="bo-table-wrapper"
          >
            <table className="bo-table" data-testid="expiry-table">
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Item</th>
                  <th scope="col">Batch</th>
                  <th scope="col">Expiry</th>
                  <th scope="col">Bucket</th>
                  <th scope="col" data-numeric="true">
                    On hand
                  </th>
                </tr>
              </thead>
              <tbody>
                {(data?.expiryBuckets ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={6}>No expiry-tracked batches recorded yet.</td>
                  </tr>
                ) : (
                  (data?.expiryBuckets ?? []).map((b) => (
                    <tr key={b.batchId}>
                      <th scope="row">
                        <bdi dir="ltr">{b.itemCode}</bdi>
                      </th>
                      <td>{b.itemName}</td>
                      <td>
                        <bdi dir="ltr">{b.batchNo}</bdi>
                      </td>
                      <td>
                        <bdi dir="ltr">{b.expiryDate}</bdi>
                      </td>
                      <td>
                        <StatusPill
                          status={
                            b.bucket === "expired" || b.bucket === "30d" ? "Failed" : "Pending"
                          }
                          label={b.bucket}
                          ariaLabel={b.bucket}
                        />
                      </td>
                      <td data-numeric="true">
                        <bdi dir="ltr">
                          {formatQuantity(Quantity.fromMilli(bigintFromWire(b.onHandMilli)))}
                        </bdi>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="chk-pane hw-card">
          <h3 className="hw-subheading" id="reorder-heading">
            {t("stock.reorderSection")}
          </h3>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="reorder-heading"
            className="bo-table-wrapper"
          >
            <table className="bo-table">
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Item</th>
                  <th scope="col" data-numeric="true">
                    On hand
                  </th>
                  <th scope="col" data-numeric="true">
                    Reorder
                  </th>
                  <th scope="col" data-numeric="true">
                    Suggested
                  </th>
                </tr>
              </thead>
              <tbody>
                {(data?.reorderSuggestions ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5}>All items are above reorder levels.</td>
                  </tr>
                ) : (
                  (data?.reorderSuggestions ?? []).map((r) => (
                    <tr key={r.itemId}>
                      <th scope="row">
                        <bdi dir="ltr">{r.itemCode}</bdi>
                      </th>
                      <td>{r.itemName}</td>
                      <td data-numeric="true">
                        <bdi dir="ltr">
                          {formatQuantity(Quantity.fromMilli(bigintFromWire(r.onHandMilli)))}{" "}
                          {r.baseUnit}
                        </bdi>
                      </td>
                      <td data-numeric="true">
                        <bdi dir="ltr">
                          {formatQuantity(Quantity.fromMilli(bigintFromWire(r.reorderLevelMilli)))}
                        </bdi>
                      </td>
                      <td data-numeric="true">
                        <bdi dir="ltr">
                          {formatQuantity(
                            Quantity.fromMilli(bigintFromWire(r.suggestedOrderMilli)),
                          )}
                        </bdi>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}
