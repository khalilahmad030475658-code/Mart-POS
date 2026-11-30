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
  };
}

export function registerTerminalPreload(bridge: ElectronPreloadBridge): void {
  bridge.contextBridge.exposeInMainWorld("martPos", createPreloadApi(bridge.ipcRenderer));
}
