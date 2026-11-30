import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type JSX,
  type KeyboardEvent,
} from "react";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Input, StatusPill } from "@mart-pos/ui";
import type {
  HardwareDiagnosticsStateWire,
  PrinterConfigWire,
  TerminalBootstrapWire,
} from "../../shared/ipc.js";
import { getTerminalApi } from "../lib/api-client.js";

export interface HardwareDiagnosticsViewProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onNotify: (message: string) => void;
}

export function HardwareDiagnosticsView({
  bootstrap,
  t,
  onNotify,
}: HardwareDiagnosticsViewProps): JSX.Element {
  const [state, setState] = useState<HardwareDiagnosticsStateWire | null>(null);
  const [draftConfig, setDraftConfig] = useState<PrinterConfigWire | null>(null);
  const [previewLang, setPreviewLang] = useState<"en" | "ur" | "bilingual">("en");
  const [previewHtml, setPreviewHtml] = useState<string>("");
  const [scannerInput, setScannerInput] = useState("");
  const [scannerReport, setScannerReport] = useState<string | null>(null);
  const [scaleInput, setScaleInput] = useState("2000105012508");
  const [scaleResult, setScaleResult] = useState<string | null>(null);
  const [bundleJson, setBundleJson] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    readonly tone: "success" | "warning" | "danger" | "info";
    readonly title: string;
  } | null>(null);
  const keyTimingsRef = useRef<number[]>([]);

  const loadAll = useCallback(
    async (langOverride?: "en" | "ur" | "bilingual") => {
      const api = getTerminalApi();
      const hw = await api.getHardwareState();
      setState(hw);
      setDraftConfig(hw.config);
      const effectiveLang = langOverride ?? previewLang;
      const preview = await api.previewReceipt({
        language: effectiveLang,
        paperWidthMm: hw.config.paperWidthMm,
      });
      setPreviewHtml(preview.html);
    },
    [previewLang],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleSaveConfig(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!draftConfig) return;
    const api = getTerminalApi();
    await api.updatePrinterConfig(draftConfig);
    onNotify(t("hw.savedToast"));
    await loadAll(previewLang);
  }

  async function handleTestPrint(): Promise<void> {
    const api = getTerminalApi();
    const res = await api.runTestPrint({ language: previewLang });
    if (res.printed) {
      setStatusBanner({ tone: "success", title: t("hw.testPrintSuccess") });
    } else {
      setStatusBanner({
        tone: "danger",
        title: res.errorMessage ?? t("hw.testPrintFailed"),
      });
    }
    await loadAll(previewLang);
  }

  async function handleTestDrawer(): Promise<void> {
    const api = getTerminalApi();
    const res = await api.runDrawerTest({
      actorId: bootstrap.cashier.userId,
      reason: "Hardware diagnostics drawer kick test",
    });
    if (res.kicked) {
      setStatusBanner({ tone: "success", title: t("hw.drawerSuccess") });
    } else {
      setStatusBanner({
        tone: "danger",
        title: res.errorMessage ?? t("hw.statusProblem"),
      });
    }
  }

  async function handleRetryJob(jobId: string): Promise<void> {
    const api = getTerminalApi();
    const res = await api.retryPrintJob(jobId);
    if (res.printed) {
      setStatusBanner({
        tone: "success",
        title: t("print.reprintSuccess", { number: res.job.docNumber }),
      });
    } else {
      setStatusBanner({ tone: "danger", title: res.errorMessage ?? t("hw.statusProblem") });
    }
    await loadAll(previewLang);
  }

  async function handlePreviewLangChange(nextLang: "en" | "ur" | "bilingual"): Promise<void> {
    setPreviewLang(nextLang);
    const preview = await getTerminalApi().previewReceipt({
      language: nextLang,
      paperWidthMm: draftConfig?.paperWidthMm ?? 80,
    });
    setPreviewHtml(preview.html);
  }

  async function handleSupportBundle(): Promise<void> {
    const bundle = await getTerminalApi().generateSupportBundle();
    const serialized = JSON.stringify(bundle, null, 2);
    setBundleJson(serialized);
    onNotify(t("hw.supportBundle"));
  }

  function handleScannerKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    const now = performance.now();
    if (event.key === "Enter") {
      event.preventDefault();
      const timings = keyTimingsRef.current;
      let avgMs = 0;
      if (timings.length >= 2) {
        let sum = 0;
        for (let i = 1; i < timings.length; i += 1) {
          sum += (timings[i] ?? 0) - (timings[i - 1] ?? 0);
        }
        avgMs = Math.round(sum / (timings.length - 1));
      }
      const threshold = draftConfig?.scannerMaxInterKeyMs ?? 35;
      const source = timings.length >= 4 && avgMs <= threshold ? "USB HID Scanner" : "Keyboard";
      setScannerReport(
        t("hw.scannerResult", {
          code: scannerInput.trim() || "(empty)",
          source,
          ms: avgMs,
        }),
      );
      setScannerInput("");
      keyTimingsRef.current = [];
      return;
    }
    if (event.key.length === 1) {
      keyTimingsRef.current.push(now);
    }
  }

  async function handleTestScale(): Promise<void> {
    const res = await getTerminalApi().testScaleBarcode(scaleInput);
    if (!res.matched) {
      setScaleResult("No scale pattern matched. Verify 13-digit prefix (20 weight / 21 price).");
      return;
    }
    setScaleResult(`Mode: ${res.mode} | PLU: ${res.itemCode} | Value: ${res.valueString}`);
  }

  if (!state || !draftConfig) {
    return (
      <main className="hw-layout" data-testid="hardware-view">
        <p className="mp-hint">{t("checkout.loading")}</p>
      </main>
    );
  }

  return (
    <main className="hw-layout" data-testid="hardware-view" aria-label={t("hw.title")}>
      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <div className="hw-card-head">
            <div>
              <h2 className="hw-heading">{t("hw.title")}</h2>
              <p className="mp-hint" style={{ margin: 0 }}>
                {t("hw.subtitle")}
              </p>
            </div>
            <StatusPill
              status={state.probe.online ? "Confirmed" : "Failed"}
              label={state.probe.online ? t("hw.statusReady") : t("hw.statusProblem")}
              ariaLabel={state.probe.message}
            />
          </div>

          {statusBanner ? <Banner tone={statusBanner.tone} title={statusBanner.title} /> : null}
          {!state.probe.online ? <Banner tone="warning" title={state.probe.message} /> : null}

          <form className="chk-form-stack" onSubmit={(e) => void handleSaveConfig(e)}>
            <div className="chk-form-row">
              <div className="mp-field">
                <label className="mp-label" htmlFor="hw-profile">
                  {t("hw.profileLabel")}
                </label>
                <select
                  id="hw-profile"
                  className="chk-select"
                  data-testid="hw-profile-select"
                  value={draftConfig.profileId}
                  onChange={(e) => {
                    const nextId = e.target.value as PrinterConfigWire["profileId"];
                    const matched = state.availableProfiles.find((p) => p.id === nextId);
                    setDraftConfig({
                      ...draftConfig,
                      profileId: nextId,
                      paperWidthMm: matched?.paperWidthMm ?? draftConfig.paperWidthMm,
                    });
                  }}
                >
                  {state.availableProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mp-field">
                <label className="mp-label" htmlFor="hw-transport">
                  {t("hw.transportLabel")}
                </label>
                <select
                  id="hw-transport"
                  className="chk-select"
                  data-testid="hw-transport-select"
                  value={draftConfig.transport}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      transport: e.target.value as PrinterConfigWire["transport"],
                    })
                  }
                >
                  <option value="fake">Simulated ESC/POS (Test / Offline)</option>
                  <option value="usb">USB Thermal Printer (Windows Share / Device)</option>
                  <option value="serial">Serial COM Port</option>
                  <option value="lan">LAN Network (TCP 9100)</option>
                </select>
              </div>
            </div>

            <div className="chk-form-row">
              <div className="mp-field">
                <label className="mp-label" htmlFor="hw-width">
                  {t("hw.paperWidthLabel")}
                </label>
                <select
                  id="hw-width"
                  className="chk-select"
                  value={String(draftConfig.paperWidthMm)}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      paperWidthMm: e.target.value === "58" ? 58 : 80,
                    })
                  }
                >
                  <option value="80">80 mm (576 dots / 48 cols)</option>
                  <option value="58">58 mm (384 dots / 32 cols)</option>
                </select>
              </div>

              <div className="mp-field">
                <label className="mp-label" htmlFor="hw-mode">
                  {t("hw.renderModeLabel")}
                </label>
                <select
                  id="hw-mode"
                  className="chk-select"
                  value={draftConfig.renderMode}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      renderMode: e.target.value === "text" ? "text" : "raster",
                    })
                  }
                >
                  <option value="raster">Raster Bitmap GS v 0 (Urdu + English + Logo)</option>
                  <option value="text">Fast ESC/POS Text (English only)</option>
                </select>
              </div>
            </div>

            <div className="chk-form-row">
              <div className="mp-field">
                <label className="mp-label" htmlFor="hw-lang">
                  {t("hw.languageLabel")}
                </label>
                <select
                  id="hw-lang"
                  className="chk-select"
                  value={draftConfig.language}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      language: e.target.value as PrinterConfigWire["language"],
                    })
                  }
                >
                  <option value="en">English</option>
                  <option value="ur">Urdu (RTL)</option>
                  <option value="bilingual">Bilingual (English + Urdu)</option>
                </select>
              </div>

              {draftConfig.transport === "lan" ? (
                <Input
                  id="hw-lan-host"
                  label={t("hw.deviceTargetLabel")}
                  ltr
                  required
                  value={draftConfig.lanHost}
                  onChange={(e) => setDraftConfig({ ...draftConfig, lanHost: e.target.value })}
                />
              ) : draftConfig.transport === "serial" ? (
                <Input
                  id="hw-serial-port"
                  label={t("hw.deviceTargetLabel")}
                  ltr
                  required
                  value={draftConfig.serialPortPath}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, serialPortPath: e.target.value })
                  }
                />
              ) : (
                <Input
                  id="hw-usb-path"
                  label={t("hw.deviceTargetLabel")}
                  ltr
                  value={draftConfig.usbDevicePath}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, usbDevicePath: e.target.value })
                  }
                />
              )}
            </div>

            <div className="chk-method-row">
              <Button type="submit" variant="primary" data-testid="hw-save-btn">
                {t("hw.saveConfig")}
              </Button>
              <Button
                variant="secondary"
                data-testid="hw-test-print-btn"
                onClick={() => void handleTestPrint()}
              >
                {t("hw.testPrint")}
              </Button>
              <Button
                variant="secondary"
                data-testid="hw-test-drawer-btn"
                onClick={() => void handleTestDrawer()}
              >
                {t("hw.testDrawer")}
              </Button>
              <Button
                variant="secondary"
                data-testid="hw-support-bundle-btn"
                onClick={() => void handleSupportBundle()}
              >
                {t("hw.supportBundle")}
              </Button>
            </div>
            <p className="mp-hint" style={{ margin: 0 }}>
              {t("hw.supportBundleHint")}
            </p>
          </form>
        </section>

        <section className="chk-pane hw-card">
          <h3 className="hw-subheading">{t("hw.scannerSection")}</h3>
          <div className="chk-form-row">
            <Input
              id="hw-scanner-box"
              label={t("hw.scannerPrompt")}
              ltr
              data-testid="hw-scanner-input"
              value={scannerInput}
              onChange={(e) => setScannerInput(e.target.value)}
              onKeyDown={handleScannerKeyDown}
            />
            <div className="chk-form-stack">
              <Input
                id="hw-scale-box"
                label={t("hw.scalePrompt")}
                ltr
                data-testid="hw-scale-input"
                value={scaleInput}
                onChange={(e) => setScaleInput(e.target.value)}
              />
              <Button
                variant="secondary"
                data-testid="hw-scale-test-btn"
                onClick={() => void handleTestScale()}
              >
                {t("hw.scaleTestAction")}
              </Button>
            </div>
          </div>
          {scannerReport ? (
            <p className="mp-hint" data-testid="hw-scanner-result">
              {scannerReport}
            </p>
          ) : null}
          {scaleResult ? (
            <p className="mp-hint" dir="ltr" data-testid="hw-scale-result">
              {scaleResult}
            </p>
          ) : null}
        </section>

        <section className="chk-pane hw-card">
          <h3 className="hw-subheading" id="print-queue-heading">
            {t("hw.queueSection")}
          </h3>
          {state.printJobs.length === 0 ? (
            <p className="mp-hint">{t("hw.queueEmpty")}</p>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="print-queue-heading"
              className="bo-table-wrapper"
              data-testid="print-queue-table"
            >
              <table className="bo-table">
                <thead>
                  <tr>
                    <th scope="col">{t("hw.colDoc")}</th>
                    <th scope="col">{t("hw.colMode")}</th>
                    <th scope="col">{t("hw.colStatus")}</th>
                    <th scope="col" data-numeric="true">
                      {t("hw.colAttempts")}
                    </th>
                    <th scope="col">{t("hw.colError")}</th>
                    <th scope="col">{t("hw.colActions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {state.printJobs.map((job) => (
                    <tr key={job.id} data-testid={`print-job-${job.id}`}>
                      <th scope="row">
                        <bdi dir="ltr">{job.docNumber}</bdi>
                      </th>
                      <td>
                        <bdi dir="ltr">
                          {job.paperWidthMm}mm / {job.renderMode} / {job.language}
                        </bdi>
                      </td>
                      <td>
                        <StatusPill
                          status={
                            job.status === "PRINTED"
                              ? "Confirmed"
                              : job.status === "FAILED"
                                ? "Failed"
                                : "Pending"
                          }
                          label={job.status}
                          ariaLabel={job.status}
                        />
                      </td>
                      <td data-numeric="true">
                        <bdi dir="ltr">{job.attempts}</bdi>
                      </td>
                      <td>{job.lastError ?? "-"}</td>
                      <td>
                        {job.status !== "PRINTED" ? (
                          <Button
                            variant="secondary"
                            data-testid={`retry-job-${job.id}`}
                            onClick={() => void handleRetryJob(job.id)}
                          >
                            {t("print.retryAction")}
                          </Button>
                        ) : (
                          "-"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {bundleJson ? (
            <pre className="hw-bundle-pre" dir="ltr" data-testid="hw-support-bundle-output">
              {bundleJson}
            </pre>
          ) : null}
        </section>
      </div>

      <aside className="chk-pane hw-preview-col" aria-label={t("hw.previewSection")}>
        <div className="hw-card-head">
          <h3 className="hw-subheading">{t("hw.previewSection")}</h3>
          <div className="chk-method-row">
            <Button
              variant={previewLang === "en" ? "primary" : "secondary"}
              data-testid="preview-lang-en"
              onClick={() => void handlePreviewLangChange("en")}
            >
              {t("hw.previewEn")}
            </Button>
            <Button
              variant={previewLang === "ur" ? "primary" : "secondary"}
              data-testid="preview-lang-ur"
              onClick={() => void handlePreviewLangChange("ur")}
            >
              {t("hw.previewUr")}
            </Button>
            <Button
              variant={previewLang === "bilingual" ? "primary" : "secondary"}
              data-testid="preview-lang-bilingual"
              onClick={() => void handlePreviewLangChange("bilingual")}
            >
              {t("hw.previewBilingual")}
            </Button>
          </div>
        </div>
        <div className="hw-preview-stage" data-testid="receipt-preview-stage">
          <div
            data-testid="receipt-preview-paper"
            dangerouslySetInnerHTML={{ __html: previewHtml }}
          />
        </div>
      </aside>
    </main>
  );
}
