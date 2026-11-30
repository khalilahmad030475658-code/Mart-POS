/**
 * Hardened Electron preload bridge (AGENTS.md Rule 13 & Blueprint 3.7).
 * Exposes ONLY typed IPC channel invokers on window.martPos; never exposes ipcRenderer or Node APIs.
 */
import type { TerminalApi } from "../shared/ipc.js";
import { IPC_CHANNELS } from "../shared/ipc.js";

export interface ElectronPreloadBridge {
  readonly contextBridge: {
    exposeInMainWorld(apiKey: string, api: TerminalApi): void;
  };
  readonly ipcRenderer: {
    invoke<TResult>(channel: string, payload?: unknown): Promise<TResult>;
  };
}

export function createPreloadApi(ipcRenderer: ElectronPreloadBridge["ipcRenderer"]): TerminalApi {
  return {
    bootstrap: () => ipcRenderer.invoke(IPC_CHANNELS.bootstrap),
    lookupBarcode: (code) => ipcRenderer.invoke(IPC_CHANNELS.lookupBarcode, { code }),
    searchItems: (query, limit) => ipcRenderer.invoke(IPC_CHANNELS.searchItems, { query, limit }),
    listQuickTab: (tab, categoryId, limit) =>
      ipcRenderer.invoke(IPC_CHANNELS.listQuickTab, { tab, categoryId, limit }),
    searchCustomers: (query) => ipcRenderer.invoke(IPC_CHANNELS.searchCustomers, { query }),
    saveDraft: (input) => ipcRenderer.invoke(IPC_CHANNELS.saveDraft, input),
    holdBill: (input) => ipcRenderer.invoke(IPC_CHANNELS.holdBill, input),
    listHeldBills: () => ipcRenderer.invoke(IPC_CHANNELS.listHeldBills),
    recallHeldBill: (draftId) => ipcRenderer.invoke(IPC_CHANNELS.recallHeldBill, { draftId }),
    discardDraft: (draftId) => ipcRenderer.invoke(IPC_CHANNELS.discardDraft, { draftId }),
    quickAddItem: (input) => ipcRenderer.invoke(IPC_CHANNELS.quickAddItem, input),
    verifyManagerApproval: (input) => ipcRenderer.invoke(IPC_CHANNELS.verifyManagerApproval, input),
    finalizeBill: (input) => ipcRenderer.invoke(IPC_CHANNELS.finalizeBill, input),
    logPostPaymentLineVoid: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.logPostPaymentLineVoid, input),
    openNoSaleDrawer: (input) => ipcRenderer.invoke(IPC_CHANNELS.openNoSaleDrawer, input),
    getHardwareState: () => ipcRenderer.invoke(IPC_CHANNELS.getHardwareState),
    updatePrinterConfig: (patch) => ipcRenderer.invoke(IPC_CHANNELS.updatePrinterConfig, patch),
    runTestPrint: (input) => ipcRenderer.invoke(IPC_CHANNELS.runTestPrint, input ?? {}),
    runDrawerTest: (input) => ipcRenderer.invoke(IPC_CHANNELS.runDrawerTest, input),
    listPrintJobs: () => ipcRenderer.invoke(IPC_CHANNELS.listPrintJobs),
    retryPrintJob: (jobId) => ipcRenderer.invoke(IPC_CHANNELS.retryPrintJob, { jobId }),
    reprintSale: (input) => ipcRenderer.invoke(IPC_CHANNELS.reprintSale, input),
    previewReceipt: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewReceipt, input ?? {}),
    generateSupportBundle: () => ipcRenderer.invoke(IPC_CHANNELS.generateSupportBundle),
    setSimulatedPrinterFault: (mode) =>
      ipcRenderer.invoke(IPC_CHANNELS.setSimulatedPrinterFault, { mode }),
    testScaleBarcode: (barcode) => ipcRenderer.invoke(IPC_CHANNELS.testScaleBarcode, { barcode }),
    switchUserPin: (input) => ipcRenderer.invoke(IPC_CHANNELS.switchUserPin, input),
    loginPassword: (input) => ipcRenderer.invoke(IPC_CHANNELS.loginPassword, input),
    getUsersAndRoles: (actorId) => ipcRenderer.invoke(IPC_CHANNELS.getUsersAndRoles, { actorId }),
    createRole: (input) => ipcRenderer.invoke(IPC_CHANNELS.createRole, input),
    updateRolePermissions: (input) => ipcRenderer.invoke(IPC_CHANNELS.updateRolePermissions, input),
    createUser: (input) => ipcRenderer.invoke(IPC_CHANNELS.createUser, input),
    updateUser: (input) => ipcRenderer.invoke(IPC_CHANNELS.updateUser, input),
    getShiftsDashboard: (actorId) =>
      ipcRenderer.invoke(IPC_CHANNELS.getShiftsDashboard, { actorId }),
    openShift: (input) => ipcRenderer.invoke(IPC_CHANNELS.openShift, input),
    recordCashMovement: (input) => ipcRenderer.invoke(IPC_CHANNELS.recordCashMovement, input),
    generateXReport: (input) => ipcRenderer.invoke(IPC_CHANNELS.generateXReport, input),
    blindCloseShift: (input) => ipcRenderer.invoke(IPC_CHANNELS.blindCloseShift, input),
    printShiftReport: (input) => ipcRenderer.invoke(IPC_CHANNELS.printShiftReport, input),
    closeBusinessDay: (input) => ipcRenderer.invoke(IPC_CHANNELS.closeBusinessDay, input),
    runReport: (input) => ipcRenderer.invoke(IPC_CHANNELS.runReport, input),
    exportReport: (input) => ipcRenderer.invoke(IPC_CHANNELS.exportReport, input),
    listBackups: (actorId) => ipcRenderer.invoke(IPC_CHANNELS.listBackups, { actorId }),
    createBackup: (input) => ipcRenderer.invoke(IPC_CHANNELS.createBackup, input),
    verifyBackupDrill: (input) => ipcRenderer.invoke(IPC_CHANNELS.verifyBackupDrill, input),
    exportFullShopData: (input) => ipcRenderer.invoke(IPC_CHANNELS.exportFullShopData, input),
    getPurchasingDashboard: (actorId) =>
      ipcRenderer.invoke(IPC_CHANNELS.getPurchasingDashboard, { actorId }),
    createSupplier: (input) => ipcRenderer.invoke(IPC_CHANNELS.createSupplier, input),
    deactivateSupplier: (input) => ipcRenderer.invoke(IPC_CHANNELS.deactivateSupplier, input),
    getSupplierStatement: (input) => ipcRenderer.invoke(IPC_CHANNELS.getSupplierStatement, input),
    recordSupplierPayment: (input) => ipcRenderer.invoke(IPC_CHANNELS.recordSupplierPayment, input),
    createPurchaseOrder: (input) => ipcRenderer.invoke(IPC_CHANNELS.createPurchaseOrder, input),
    approvePurchaseOrder: (input) => ipcRenderer.invoke(IPC_CHANNELS.approvePurchaseOrder, input),
    formatPurchaseOrderWhatsApp: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.formatPurchaseOrderWhatsApp, input),
    receiveGoods: (input) => ipcRenderer.invoke(IPC_CHANNELS.receiveGoods, input),
    createSupplierReturn: (input) => ipcRenderer.invoke(IPC_CHANNELS.createSupplierReturn, input),
    generateGrnLabels: (input) => ipcRenderer.invoke(IPC_CHANNELS.generateGrnLabels, input),
    getStockControlDashboard: (actorId) =>
      ipcRenderer.invoke(IPC_CHANNELS.getStockControlDashboard, { actorId }),
    createStockAdjustment: (input) => ipcRenderer.invoke(IPC_CHANNELS.createStockAdjustment, input),
    createStockTake: (input) => ipcRenderer.invoke(IPC_CHANNELS.createStockTake, input),
    recordStockTakeCounts: (input) => ipcRenderer.invoke(IPC_CHANNELS.recordStockTakeCounts, input),
    approveStockTake: (input) => ipcRenderer.invoke(IPC_CHANNELS.approveStockTake, input),
    listCustomersFull: (actorId) => ipcRenderer.invoke(IPC_CHANNELS.listCustomersFull, { actorId }),
    createCustomer: (input) => ipcRenderer.invoke(IPC_CHANNELS.createCustomer, input),
    updateCustomer: (input) => ipcRenderer.invoke(IPC_CHANNELS.updateCustomer, input),
    deactivateCustomer: (input) => ipcRenderer.invoke(IPC_CHANNELS.deactivateCustomer, input),
    recordCustomerPayment: (input) => ipcRenderer.invoke(IPC_CHANNELS.recordCustomerPayment, input),
    getCustomerStatement: (input) => ipcRenderer.invoke(IPC_CHANNELS.getCustomerStatement, input),
    getExpensesDashboard: (input) => ipcRenderer.invoke(IPC_CHANNELS.getExpensesDashboard, input),
    recordExpense: (input) => ipcRenderer.invoke(IPC_CHANNELS.recordExpense, input),
    createRecurringExpense: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.createRecurringExpense, input),
    postRecurringExpense: (input) => ipcRenderer.invoke(IPC_CHANNELS.postRecurringExpense, input),
    exportDayBook: (input) => ipcRenderer.invoke(IPC_CHANNELS.exportDayBook, input),
    getImportDashboard: (actorId) =>
      ipcRenderer.invoke(IPC_CHANNELS.getImportDashboard, { actorId }),
    downloadImportTemplate: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.downloadImportTemplate, input),
    previewImport: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewImport, input),
    applyImport: (input) => ipcRenderer.invoke(IPC_CHANNELS.applyImport, input),
    undoImport: (input) => ipcRenderer.invoke(IPC_CHANNELS.undoImport, input),
  };
}

export function registerTerminalPreload(bridge: ElectronPreloadBridge): void {
  bridge.contextBridge.exposeInMainWorld("martPos", createPreloadApi(bridge.ipcRenderer));
}
