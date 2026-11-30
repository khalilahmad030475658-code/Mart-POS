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
    switchUserPin: (input) => invokeLoopbackRpc(IPC_CHANNELS.switchUserPin, input),
    loginPassword: (input) => invokeLoopbackRpc(IPC_CHANNELS.loginPassword, input),
    getUsersAndRoles: (actorId) => invokeLoopbackRpc(IPC_CHANNELS.getUsersAndRoles, { actorId }),
    createRole: (input) => invokeLoopbackRpc(IPC_CHANNELS.createRole, input),
    updateRolePermissions: (input) => invokeLoopbackRpc(IPC_CHANNELS.updateRolePermissions, input),
    createUser: (input) => invokeLoopbackRpc(IPC_CHANNELS.createUser, input),
    updateUser: (input) => invokeLoopbackRpc(IPC_CHANNELS.updateUser, input),
    getShiftsDashboard: (actorId) =>
      invokeLoopbackRpc(IPC_CHANNELS.getShiftsDashboard, { actorId }),
    openShift: (input) => invokeLoopbackRpc(IPC_CHANNELS.openShift, input),
    recordCashMovement: (input) => invokeLoopbackRpc(IPC_CHANNELS.recordCashMovement, input),
    generateXReport: (input) => invokeLoopbackRpc(IPC_CHANNELS.generateXReport, input),
    blindCloseShift: (input) => invokeLoopbackRpc(IPC_CHANNELS.blindCloseShift, input),
    printShiftReport: (input) => invokeLoopbackRpc(IPC_CHANNELS.printShiftReport, input),
    closeBusinessDay: (input) => invokeLoopbackRpc(IPC_CHANNELS.closeBusinessDay, input),
    runReport: (input) => invokeLoopbackRpc(IPC_CHANNELS.runReport, input),
    exportReport: (input) => invokeLoopbackRpc(IPC_CHANNELS.exportReport, input),
    listBackups: (actorId) => invokeLoopbackRpc(IPC_CHANNELS.listBackups, { actorId }),
    createBackup: (input) => invokeLoopbackRpc(IPC_CHANNELS.createBackup, input),
    verifyBackupDrill: (input) => invokeLoopbackRpc(IPC_CHANNELS.verifyBackupDrill, input),
    exportFullShopData: (input) => invokeLoopbackRpc(IPC_CHANNELS.exportFullShopData, input),
    getPurchasingDashboard: (actorId) =>
      invokeLoopbackRpc(IPC_CHANNELS.getPurchasingDashboard, { actorId }),
    createSupplier: (input) => invokeLoopbackRpc(IPC_CHANNELS.createSupplier, input),
    deactivateSupplier: (input) => invokeLoopbackRpc(IPC_CHANNELS.deactivateSupplier, input),
    getSupplierStatement: (input) => invokeLoopbackRpc(IPC_CHANNELS.getSupplierStatement, input),
    recordSupplierPayment: (input) => invokeLoopbackRpc(IPC_CHANNELS.recordSupplierPayment, input),
    createPurchaseOrder: (input) => invokeLoopbackRpc(IPC_CHANNELS.createPurchaseOrder, input),
    approvePurchaseOrder: (input) => invokeLoopbackRpc(IPC_CHANNELS.approvePurchaseOrder, input),
    formatPurchaseOrderWhatsApp: (input) =>
      invokeLoopbackRpc(IPC_CHANNELS.formatPurchaseOrderWhatsApp, input),
    receiveGoods: (input) => invokeLoopbackRpc(IPC_CHANNELS.receiveGoods, input),
    createSupplierReturn: (input) => invokeLoopbackRpc(IPC_CHANNELS.createSupplierReturn, input),
    generateGrnLabels: (input) => invokeLoopbackRpc(IPC_CHANNELS.generateGrnLabels, input),
    getStockControlDashboard: (actorId) =>
      invokeLoopbackRpc(IPC_CHANNELS.getStockControlDashboard, { actorId }),
    createStockAdjustment: (input) => invokeLoopbackRpc(IPC_CHANNELS.createStockAdjustment, input),
    createStockTake: (input) => invokeLoopbackRpc(IPC_CHANNELS.createStockTake, input),
    recordStockTakeCounts: (input) => invokeLoopbackRpc(IPC_CHANNELS.recordStockTakeCounts, input),
    approveStockTake: (input) => invokeLoopbackRpc(IPC_CHANNELS.approveStockTake, input),
    listCustomersFull: (actorId) => invokeLoopbackRpc(IPC_CHANNELS.listCustomersFull, { actorId }),
    createCustomer: (input) => invokeLoopbackRpc(IPC_CHANNELS.createCustomer, input),
    updateCustomer: (input) => invokeLoopbackRpc(IPC_CHANNELS.updateCustomer, input),
    deactivateCustomer: (input) => invokeLoopbackRpc(IPC_CHANNELS.deactivateCustomer, input),
    recordCustomerPayment: (input) => invokeLoopbackRpc(IPC_CHANNELS.recordCustomerPayment, input),
    getCustomerStatement: (input) => invokeLoopbackRpc(IPC_CHANNELS.getCustomerStatement, input),
    getExpensesDashboard: (input) => invokeLoopbackRpc(IPC_CHANNELS.getExpensesDashboard, input),
    recordExpense: (input) => invokeLoopbackRpc(IPC_CHANNELS.recordExpense, input),
    createRecurringExpense: (input) =>
      invokeLoopbackRpc(IPC_CHANNELS.createRecurringExpense, input),
    postRecurringExpense: (input) => invokeLoopbackRpc(IPC_CHANNELS.postRecurringExpense, input),
    exportDayBook: (input) => invokeLoopbackRpc(IPC_CHANNELS.exportDayBook, input),
    getImportDashboard: (actorId) =>
      invokeLoopbackRpc(IPC_CHANNELS.getImportDashboard, { actorId }),
    downloadImportTemplate: (input) =>
      invokeLoopbackRpc(IPC_CHANNELS.downloadImportTemplate, input),
    previewImport: (input) => invokeLoopbackRpc(IPC_CHANNELS.previewImport, input),
    applyImport: (input) => invokeLoopbackRpc(IPC_CHANNELS.applyImport, input),
    undoImport: (input) => invokeLoopbackRpc(IPC_CHANNELS.undoImport, input),
  };
}
