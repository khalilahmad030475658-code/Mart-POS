import { useCallback, useEffect, useState, type JSX } from "react";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, StatusPill } from "@mart-pos/ui";
import type { BackupRunWire, TerminalBootstrapWire } from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";

function downloadBase64Zip(filename: string, zipBase64: string): void {
  const bytes = Uint8Array.from(atob(zipBase64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface BackupRestoreViewProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onNotify: (message: string) => void;
}

export function BackupRestoreView({ bootstrap, t, onNotify }: BackupRestoreViewProps): JSX.Element {
  const [backupDir, setBackupDir] = useState("");
  const [backups, setBackups] = useState<readonly BackupRunWire[]>([]);
  const [banner, setBanner] = useState<{
    readonly tone: "success" | "warning" | "danger" | "info";
    readonly title: string;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await getTerminalApi().listBackups(bootstrap.cashier.userId);
      setBackupDir(res.backupDir);
      setBackups(res.backups);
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

  async function handleCreateBackup(): Promise<void> {
    setBanner(null);
    try {
      const created = await getTerminalApi().createBackup({
        actorId: bootstrap.cashier.userId,
        retentionTier: "daily",
      });
      setBanner({
        tone: "success",
        title: `Encrypted backup created (${Math.max(1, Math.round(created.sizeBytes / 1024))} KB, integrity: ${created.integrityStatus}).`,
      });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleVerifyDrill(backupId: string): Promise<void> {
    setBanner(null);
    try {
      const drill = await getTerminalApi().verifyBackupDrill({
        actorId: bootstrap.cashier.userId,
        backupId,
      });
      setBanner({
        tone: drill.ok ? "success" : "danger",
        title: `Restore drill ${drill.ok ? "passed" : "failed"}: integrity ${drill.integrityStatus}, ${drill.itemsCount} items, ${drill.salesCount} sales.`,
      });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleFullExport(): Promise<void> {
    setBanner(null);
    try {
      const res = await getTerminalApi().exportFullShopData({
        actorId: bootstrap.cashier.userId,
        licenseState: "ACTIVE",
      });
      downloadBase64Zip(res.filename, res.zipBase64);
      onNotify(`Exported ${res.filename} (${res.fileCount} files).`);
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.permissionDenied"),
      });
    }
  }

  return (
    <main className="bo-single-col" data-testid="backup-view" aria-label={t("backup.title")}>
      <section className="chk-pane hw-card">
        <div className="hw-card-head">
          <div>
            <h2 className="hw-heading">{t("backup.title")}</h2>
            <p className="mp-hint" style={{ margin: 0 }}>
              {t("backup.restoreNotice")}
            </p>
          </div>
          <div className="chk-method-row">
            <Button
              variant="primary"
              data-testid="create-backup-btn"
              onClick={() => void handleCreateBackup()}
            >
              {t("backup.createNow")}
            </Button>
            <Button
              variant="secondary"
              data-testid="full-export-btn"
              onClick={() => void handleFullExport()}
            >
              {t("backup.fullExport")}
            </Button>
          </div>
        </div>

        <p className="mp-hint" style={{ margin: 0 }}>
          {t("backup.fullExportHint")} {backupDir ? `Folder: ${backupDir}` : ""}
        </p>

        {banner ? <Banner tone={banner.tone} title={banner.title} /> : null}

        <h3 className="hw-subheading" id="backup-history-heading">
          {t("backup.historyTitle")}
        </h3>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="backup-history-heading"
          className="bo-table-wrapper"
        >
          <table className="bo-table" data-testid="backup-history-table">
            <thead>
              <tr>
                <th scope="col">Created</th>
                <th scope="col">Trigger</th>
                <th scope="col">Tier</th>
                <th scope="col" data-numeric="true">
                  Size
                </th>
                <th scope="col">Integrity</th>
                <th scope="col">Restore drill</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {backups.length === 0 ? (
                <tr>
                  <td colSpan={7}>No encrypted backups created yet.</td>
                </tr>
              ) : (
                backups.map((bk) => (
                  <tr key={bk.id}>
                    <th scope="row">
                      <bdi dir="ltr">{bk.createdAt.slice(0, 19).replace("T", " ")}</bdi>
                    </th>
                    <td>{bk.triggerKind}</td>
                    <td>{bk.retentionTier}</td>
                    <td data-numeric="true">
                      <bdi dir="ltr">{Math.max(1, Math.round(bk.sizeBytes / 1024))} KB</bdi>
                    </td>
                    <td>
                      <StatusPill
                        status={bk.integrityStatus === "ok" ? "Confirmed" : "Failed"}
                        label={bk.integrityStatus}
                        ariaLabel={bk.integrityStatus}
                      />
                    </td>
                    <td>{bk.restoreDrillOk ? "Verified" : "Pending"}</td>
                    <td>
                      <Button
                        variant="secondary"
                        data-testid={`drill-backup-${bk.id}`}
                        onClick={() => void handleVerifyDrill(bk.id)}
                      >
                        {t("backup.verifyDrill")}
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
