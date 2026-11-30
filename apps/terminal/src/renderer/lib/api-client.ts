/**
 * Renderer API client (AGENTS.md Rule 13):
 * - Uses Electron preload bridge (window.martPos) when running in Electron.
 * - Falls back to the loopback HTTP-RPC bridge (/api/rpc or ?bridge=http://127.0.0.1:PORT)
 *   for Vite development and Playwright E2E/performance suites.
 */
import { IPC_CHANNELS, type TerminalApi } from "../../shared/ipc.js";

export class ApiClientError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
  }
}

function resolveBridgeBaseUrl(): string {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("bridge");
    if (fromQuery && /^http:\/\/127\.0\.0\.1:\d+$/.test(fromQuery)) {
      return fromQuery;
    }
    if (window.__MART_POS_BRIDGE_URL__) {
      return window.__MART_POS_BRIDGE_URL__;
    }
  }
  return "";
}

async function invokeLoopbackRpc<TResult>(channel: string, payload?: unknown): Promise<TResult> {
  const baseUrl = resolveBridgeBaseUrl();
  const res = await fetch(`${baseUrl}/api/rpc`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ channel, payload: payload ?? {} }),
  });

  const body = (await res.json()) as
    { ok: true; data: TResult } | { ok: false; code?: string; message?: string };

  if (!res.ok || !body.ok) {
    const errBody = body as { code?: string; message?: string };
    throw new ApiClientError(
      errBody.code ?? "RPC_ERROR",
      errBody.message ?? "Could not complete request against local database.",
    );
  }
  return body.data;
}

export function getTerminalApi(): TerminalApi {
  if (typeof window !== "undefined" && window.martPos) {
    return window.martPos;
  }

  return {
    bootstrap: () => invokeLoopbackRpc(IPC_CHANNELS.bootstrap),
    lookupBarcode: (code) => invokeLoopbackRpc(IPC_CHANNELS.lookupBarcode, { code }),
    searchItems: (query, limit) => invokeLoopbackRpc(IPC_CHANNELS.searchItems, { query, limit }),
    listQuickTab: (tab, categoryId, limit) =>
      invokeLoopbackRpc(IPC_CHANNELS.listQuickTab, { tab, categoryId, limit }),
    searchCustomers: (query) => invokeLoopbackRpc(IPC_CHANNELS.searchCustomers, { query }),
    saveDraft: (input) => invokeLoopbackRpc(IPC_CHANNELS.saveDraft, input),
    holdBill: (input) => invokeLoopbackRpc(IPC_CHANNELS.holdBill, input),
    listHeldBills: () => invokeLoopbackRpc(IPC_CHANNELS.listHeldBills),
    recallHeldBill: (draftId) => invokeLoopbackRpc(IPC_CHANNELS.recallHeldBill, { draftId }),
    discardDraft: (draftId) => invokeLoopbackRpc(IPC_CHANNELS.discardDraft, { draftId }),
    quickAddItem: (input) => invokeLoopbackRpc(IPC_CHANNELS.quickAddItem, input),
    verifyManagerApproval: (input) => invokeLoopbackRpc(IPC_CHANNELS.verifyManagerApproval, input),
    finalizeBill: (input) => invokeLoopbackRpc(IPC_CHANNELS.finalizeBill, input),
    logPostPaymentLineVoid: (input) =>
      invokeLoopbackRpc(IPC_CHANNELS.logPostPaymentLineVoid, input),
    openNoSaleDrawer: (input) => invokeLoopbackRpc(IPC_CHANNELS.openNoSaleDrawer, input),
    getHardwareState: () => invokeLoopbackRpc(IPC_CHANNELS.getHardwareState),
    updatePrinterConfig: (patch) => invokeLoopbackRpc(IPC_CHANNELS.updatePrinterConfig, patch),
    runTestPrint: (input) => invokeLoopbackRpc(IPC_CHANNELS.runTestPrint, input ?? {}),
    runDrawerTest: (input) => invokeLoopbackRpc(IPC_CHANNELS.runDrawerTest, input),
    listPrintJobs: () => invokeLoopbackRpc(IPC_CHANNELS.listPrintJobs),
    retryPrintJob: (jobId) => invokeLoopbackRpc(IPC_CHANNELS.retryPrintJob, { jobId }),
    reprintSale: (input) => invokeLoopbackRpc(IPC_CHANNELS.reprintSale, input),
    previewReceipt: (input) => invokeLoopbackRpc(IPC_CHANNELS.previewReceipt, input ?? {}),
    generateSupportBundle: () => invokeLoopbackRpc(IPC_CHANNELS.generateSupportBundle),
    setSimulatedPrinterFault: (mode) =>
      invokeLoopbackRpc(IPC_CHANNELS.setSimulatedPrinterFault, { mode }),
    testScaleBarcode: (barcode) => invokeLoopbackRpc(IPC_CHANNELS.testScaleBarcode, { barcode }),
  };
}
