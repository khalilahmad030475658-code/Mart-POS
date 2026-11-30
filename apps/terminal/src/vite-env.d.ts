/// <reference types="vite/client" />
import type { TerminalApi } from "./shared/ipc.js";

declare global {
  interface Window {
    martPos?: TerminalApi;
    __MART_POS_BRIDGE_URL__?: string;
  }
}
