import { useCallback, useEffect, useState, type ChangeEvent, type JSX } from "react";
import { formatPkr, Money } from "@mart-pos/domain";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, StatusPill } from "@mart-pos/ui";
import {
  bigintFromWire,
  type ImportBatchWire,
  type ImportPreviewWire,
  type TerminalBootstrapWire,
} from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";

function downloadBase64File(filename: string, mimeType: string, dataBase64: string): void {
  const bytes = Uint8Array.from(atob(dataBase64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) {
    bin += String.fromCharCode(b);
  }
  return btoa(bin);
}

export interface ItemImportViewProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onNotify: (message: string) => void;
}

export function ItemImportView({ bootstrap, t, onNotify }: ItemImportViewProps): JSX.Element {
  const [batches, setBatches] = useState<readonly ImportBatchWire[]>([]);
  const [filename, setFilename] = useState("items-upload.csv");
  const [format, setFormat] = useState<"csv" | "xlsx">("csv");
  const [csvText, setCsvText] = useState(
    "code,name_en,name_ur,base_unit,tax_code,price_rs,barcode,category,reorder_level\n" +
      "BULK-101,Shan Biryani Masala 50g,شان بریانی مصالحہ,pcs,STD_18,145.00,8964001001012,Spices,10\n" +
      "BULK-102,Bad Row Missing Price,,pcs,UNKNOWN_TAX,-50,,Spices,5\n",
  );
  const [binaryBase64, setBinaryBase64] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreviewWire | null>(null);
  const [banner, setBanner] = useState<{
    readonly tone: "success" | "danger" | "info";
    readonly title: string;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await getTerminalApi().getImportDashboard(bootstrap.cashier.userId);
      setBatches(res.batches);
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

  function currentPayloadBase64(): string {
    return binaryBase64 ?? encodeUtf8Base64(csvText);
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0];
    if (!file) return;
    const isXlsx = file.name.toLowerCase().endsWith(".xlsx");
    setFilename(file.name);
    setFormat(isXlsx ? "xlsx" : "csv");
    const reader = new FileReader();
    reader.onload = () => {
      if (isXlsx && reader.result instanceof ArrayBuffer) {
        const bytes = new Uint8Array(reader.result);
        let bin = "";
        for (const b of bytes) bin += String.fromCharCode(b);
        setBinaryBase64(btoa(bin));
      } else if (typeof reader.result === "string") {
        setBinaryBase64(null);
        setCsvText(reader.result);
      }
      setPreview(null);
    };
    if (isXlsx) {
      reader.readAsArrayBuffer(file);
    } else {
      reader.readAsText(file);
    }
  }

  async function handleDownloadTemplate(fmt: "csv" | "xlsx"): Promise<void> {
    try {
      const res = await getTerminalApi().downloadImportTemplate({
        actorId: bootstrap.cashier.userId,
        format: fmt,
      });
      downloadBase64File(res.filename, res.mimeType, res.dataBase64);
      onNotify(`Downloaded ${res.filename}.`);
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.permissionDenied"),
      });
    }
  }

  async function handlePreview(): Promise<void> {
    setBanner(null);
    try {
      const res = await getTerminalApi().previewImport({
        actorId: bootstrap.cashier.userId,
        filename,
        format,
        contentBase64: currentPayloadBase64(),
      });
      setPreview(res);
      setBanner({
        tone: res.errorCount > 0 ? "info" : "success",
        title: `Validated ${res.totalRows} rows: ${res.validCount} valid, ${res.errorCount} with errors.`,
      });
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleApply(): Promise<void> {
    setBanner(null);
    try {
      const res = await getTerminalApi().applyImport({
        actorId: bootstrap.cashier.userId,
        filename,
        format,
        contentBase64: currentPayloadBase64(),
      });
      setPreview(null);
      setBanner({
        tone: "success",
        title: `Imported ${res.appliedCount} valid items (${res.errorCount} skipped due to validation errors).`,
      });
      onNotify(`Imported ${res.appliedCount} items.`);
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleUndo(batchId: string): Promise<void> {
    setBanner(null);
    try {
      const res = await getTerminalApi().undoImport({
        actorId: bootstrap.cashier.userId,
        batchId,
      });
      setBanner({
        tone: "success",
        title: `Import batch undone cleanly: ${res.deletedCount} removed, ${res.deactivatedCount} deactivated.`,
      });
      onNotify("Import batch undone.");
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  return (
    <main className="hw-layout" data-testid="import-view" aria-label={t("import.title")}>
      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <div className="hw-card-head">
            <h2 className="hw-heading">{t("import.title")}</h2>
            <div className="chk-method-row">
              <Button variant="secondary" onClick={() => void handleDownloadTemplate("csv")}>
                {t("import.templateCsv")}
              </Button>
              <Button variant="secondary" onClick={() => void handleDownloadTemplate("xlsx")}>
                {t("import.templateXlsx")}
              </Button>
            </div>
          </div>

          {banner ? <Banner tone={banner.tone} title={banner.title} /> : null}

          <label className="chk-field">
            <span className="mp-label">Upload CSV or Excel (.xlsx) file</span>
            <input type="file" accept=".csv,.xlsx" onChange={handleFileChange} />
          </label>

          {format === "csv" && binaryBase64 === null ? (
            <label className="chk-field">
              <span className="mp-label">CSV content (editable for quick paste)</span>
              <textarea
                className="mp-input"
                rows={6}
                data-testid="import-csv-textarea"
                value={csvText}
                onChange={(e) => {
                  setCsvText(e.target.value);
                  setPreview(null);
                }}
              />
            </label>
          ) : (
            <p className="mp-hint">Loaded binary file: {filename}</p>
          )}

          <div className="chk-method-row">
            <Button
              variant="secondary"
              data-testid="import-preview-btn"
              onClick={() => void handlePreview()}
            >
              {t("import.previewAction")}
            </Button>
            <Button
              variant="primary"
              data-testid="import-apply-btn"
              onClick={() => void handleApply()}
            >
              {t("import.applyAction")}
            </Button>
          </div>

          {preview ? (
            <div data-testid="import-preview-summary">
              <p className="mp-hint">
                Total: {preview.totalRows} | Valid: {preview.validCount} | Errors:{" "}
                {preview.errorCount}
              </p>
              {preview.errors.length > 0 ? (
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Import validation errors"
                  className="bo-table-wrapper"
                >
                  <table className="bo-table" data-testid="import-errors-table">
                    <thead>
                      <tr>
                        <th scope="col">Row</th>
                        <th scope="col">SKU</th>
                        <th scope="col">Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.errors.slice(0, 50).map((e) => (
                        <tr key={`${e.rowNumber}-${e.code}`}>
                          <th scope="row">{e.rowNumber}</th>
                          <td>
                            <bdi dir="ltr">{e.code || "-"}</bdi>
                          </td>
                          <td>{e.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {preview.sampleValid.length > 0 ? (
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Valid sample items"
                  className="bo-table-wrapper"
                >
                  <table className="bo-table">
                    <thead>
                      <tr>
                        <th scope="col">SKU</th>
                        <th scope="col">Name</th>
                        <th scope="col">Barcode</th>
                        <th scope="col" data-numeric="true">
                          Price
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.sampleValid.map((s) => (
                        <tr key={s.code}>
                          <th scope="row">
                            <bdi dir="ltr">{s.code}</bdi>
                          </th>
                          <td>{s.nameEn}</td>
                          <td>
                            <bdi dir="ltr">{s.barcode}</bdi>
                          </td>
                          <td data-numeric="true">
                            <bdi dir="ltr">
                              {formatPkr(Money.fromPaisa(bigintFromWire(s.pricePaisa)))}
                            </bdi>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <h3 className="hw-subheading" id="import-history-heading">
            {t("import.historySection")}
          </h3>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="import-history-heading"
            className="bo-table-wrapper"
          >
            <table className="bo-table" data-testid="import-batches-table">
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col" data-numeric="true">
                    Applied
                  </th>
                  <th scope="col" data-numeric="true">
                    Errors
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {batches.length === 0 ? (
                  <tr>
                    <td colSpan={5}>No bulk item imports yet.</td>
                  </tr>
                ) : (
                  batches.map((b) => (
                    <tr key={b.id}>
                      <th scope="row">{b.filename}</th>
                      <td data-numeric="true">{b.appliedRows}</td>
                      <td data-numeric="true">{b.errorRows}</td>
                      <td>
                        <StatusPill
                          status={b.status === "APPLIED" ? "Confirmed" : "Pending"}
                          label={b.status}
                          ariaLabel={b.status}
                        />
                      </td>
                      <td>
                        {b.status === "APPLIED" ? (
                          <Button
                            variant="secondary"
                            data-testid={`undo-import-${b.id}`}
                            onClick={() => void handleUndo(b.id)}
                          >
                            {t("import.undoAction")}
                          </Button>
                        ) : (
                          <span>Undone</span>
                        )}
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
