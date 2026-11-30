import { useCallback, useEffect, useState, type JSX } from "react";
import { formatPkr, Money } from "@mart-pos/domain";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Input, StatusPill } from "@mart-pos/ui";
import {
  bigintFromWire,
  type CustomerFullWire,
  type CustomerStatementWire,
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

export interface CustomersKhataViewProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onNotify: (message: string) => void;
}

export function CustomersKhataView({
  bootstrap,
  t,
  onNotify,
}: CustomersKhataViewProps): JSX.Element {
  const [customers, setCustomers] = useState<readonly CustomerFullWire[]>([]);
  const [banner, setBanner] = useState<{
    readonly tone: "success" | "danger" | "info";
    readonly title: string;
  } | null>(null);

  // Add customer state
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [limitRs, setLimitRs] = useState("5000");

  // Payment state
  const [payCustomerId, setPayCustomerId] = useState("");
  const [payRs, setPayRs] = useState("");
  const [payMethod, setPayMethod] = useState("cash");
  const [payRef, setPayRef] = useState("");

  // Statement / Receipt preview
  const [statement, setStatement] = useState<CustomerStatementWire | null>(null);
  const [lastReceiptLines, setLastReceiptLines] = useState<readonly string[]>([]);

  const load = useCallback(async () => {
    try {
      const list = await getTerminalApi().listCustomersFull(bootstrap.cashier.userId);
      setCustomers(list);
      const firstActive = list.find((c) => c.active);
      if (firstActive) {
        setPayCustomerId((cur) => cur || firstActive.id);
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

  async function handleCreateCustomer(): Promise<void> {
    const creditLimitPaisa = parseRsToPaisaString(limitRs || "0");
    if (!name.trim() || !creditLimitPaisa) return;
    setBanner(null);
    try {
      const created = await getTerminalApi().createCustomer({
        actorId: bootstrap.cashier.userId,
        name: name.trim(),
        phone: phone.trim() || null,
        creditLimitPaisa,
      });
      setName("");
      setPhone("");
      setBanner({ tone: "success", title: `Customer ${created.name} created.` });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleRecordPayment(): Promise<void> {
    const amountPaisa = parseRsToPaisaString(payRs);
    if (!payCustomerId || !amountPaisa || amountPaisa === "0") {
      setBanner({
        tone: "danger",
        title: "Select a customer and enter a positive payment amount.",
      });
      return;
    }
    setBanner(null);
    try {
      const res = await getTerminalApi().recordCustomerPayment({
        actorId: bootstrap.cashier.userId,
        customerId: payCustomerId,
        amountPaisa,
        method: payMethod,
        reference: payRef.trim() || null,
        printReceipt: true,
      });
      setPayRs("");
      setPayRef("");
      setLastReceiptLines(res.paymentReceiptLines);
      setBanner({
        tone: "success",
        title: `Received ${formatPkr(Money.fromPaisa(bigintFromWire(res.amountPaisa)))} from ${res.customerName}. New balance: ${formatPkr(Money.fromPaisa(bigintFromWire(res.newBalancePaisa)))}.`,
      });
      onNotify(`Khata payment recorded for ${res.customerName}.`);
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleViewStatement(customerId: string): Promise<void> {
    try {
      const stmt = await getTerminalApi().getCustomerStatement({
        actorId: bootstrap.cashier.userId,
        customerId,
      });
      setStatement(stmt);
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleDeactivate(customerId: string): Promise<void> {
    try {
      await getTerminalApi().deactivateCustomer({
        actorId: bootstrap.cashier.userId,
        customerId,
      });
      setBanner({
        tone: "info",
        title: "Customer deactivated. Khata balance and ledger history remain preserved.",
      });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  return (
    <main className="hw-layout" data-testid="customers-view" aria-label={t("customers.title")}>
      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <h2 className="hw-heading">{t("customers.title")}</h2>
          {banner ? <Banner tone={banner.tone} title={banner.title} /> : null}

          <div
            tabIndex={0}
            role="region"
            aria-label="Customers and khata balances"
            className="bo-table-wrapper"
          >
            <table className="bo-table" data-testid="customers-table">
              <thead>
                <tr>
                  <th scope="col">Customer</th>
                  <th scope="col">Phone</th>
                  <th scope="col" data-numeric="true">
                    Credit limit
                  </th>
                  <th scope="col" data-numeric="true">
                    Balance due
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id}>
                    <th scope="row">{c.name}</th>
                    <td>
                      <bdi dir="ltr">{c.phone ?? "-"}</bdi>
                    </td>
                    <td data-numeric="true">
                      <bdi dir="ltr">
                        {formatPkr(Money.fromPaisa(bigintFromWire(c.creditLimitPaisa)))}
                      </bdi>
                    </td>
                    <td data-numeric="true">
                      <bdi dir="ltr">
                        {formatPkr(Money.fromPaisa(bigintFromWire(c.balancePaisa)))}
                      </bdi>
                    </td>
                    <td>
                      <StatusPill
                        status={c.active ? "Confirmed" : "Pending"}
                        label={c.active ? "Active" : "Inactive"}
                        ariaLabel={c.active ? "Active" : "Inactive"}
                      />
                    </td>
                    <td>
                      <div className="chk-method-row">
                        <Button
                          variant="secondary"
                          data-testid={`customer-stmt-${c.id}`}
                          onClick={() => void handleViewStatement(c.id)}
                        >
                          {t("customers.statementAction")}
                        </Button>
                        {c.active ? (
                          <Button variant="secondary" onClick={() => void handleDeactivate(c.id)}>
                            {t("customers.deactivateAction")}
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="chk-pane hw-card">
          <h3 className="hw-subheading">{t("customers.addAction")}</h3>
          <div className="chk-form-grid">
            <Input
              id="new-customer-name"
              label="Customer name"
              data-testid="new-customer-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Input
              id="new-customer-phone"
              label="Phone"
              data-testid="new-customer-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0300-1122334"
            />
            <Input
              id="new-customer-limit"
              label="Credit limit (Rs)"
              data-testid="new-customer-limit"
              value={limitRs}
              onChange={(e) => setLimitRs(e.target.value)}
            />
          </div>
          <Button
            variant="secondary"
            data-testid="create-customer-btn"
            onClick={() => void handleCreateCustomer()}
          >
            {t("customers.addAction")}
          </Button>
        </section>
      </div>

      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <h3 className="hw-subheading">{t("customers.paymentSection")}</h3>
          <div className="chk-form-grid">
            <label className="chk-field">
              <span className="mp-label">Customer</span>
              <select
                className="chk-select"
                data-testid="khata-pay-customer"
                value={payCustomerId}
                onChange={(e) => setPayCustomerId(e.target.value)}
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({formatPkr(Money.fromPaisa(bigintFromWire(c.balancePaisa)))})
                  </option>
                ))}
              </select>
            </label>
            <Input
              id="khata-pay-amount"
              label="Amount received (Rs)"
              data-testid="khata-pay-amount"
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
                <option value="wallet">Mobile wallet</option>
              </select>
            </label>
            <Input
              id="khata-pay-ref"
              label="Reference"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="RCPT-01"
            />
          </div>
          <Button
            variant="primary"
            data-testid="khata-pay-submit-btn"
            onClick={() => void handleRecordPayment()}
          >
            {t("customers.receivePaymentAction")}
          </Button>
        </section>

        {lastReceiptLines.length > 0 ? (
          <section className="chk-pane hw-card">
            <h3 className="hw-subheading">Khata payment receipt</h3>
            <pre className="hw-bundle-pre" data-testid="khata-receipt-preview">
              {lastReceiptLines.join("\n")}
            </pre>
          </section>
        ) : null}

        {statement ? (
          <section className="chk-pane hw-card">
            <h3 className="hw-subheading">Khata statement: {statement.customer.name}</h3>
            <pre className="hw-bundle-pre" data-testid="customer-statement-text">
              {statement.statementText}
            </pre>
          </section>
        ) : null}
      </div>
    </main>
  );
}
