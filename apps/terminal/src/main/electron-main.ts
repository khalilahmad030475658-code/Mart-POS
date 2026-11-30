/**
 * Hardened Electron main-process window configuration & CSP (AGENTS.md Rule 13 & Blueprint 3.7).
 *
 * Invariants:
 * - contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true.
 * - Strict Content-Security-Policy with zero remote/CDN origins and zero unsafe-inline scripts.
 * - Navigation and new-window creation are blocked on the renderer webContents.
 */

export const ELECTRON_STRICT_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:*; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

export interface HardenedWindowConfig {
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
  readonly title: string;
  readonly webPreferences: {
    readonly preload: string;
    readonly contextIsolation: true;
    readonly nodeIntegration: false;
    readonly sandbox: true;
    readonly webSecurity: true;
    readonly allowRunningInsecureContent: false;
    readonly navigateOnDragDrop: false;
  };
}

export function buildElectronWindowConfig(preloadPath: string): HardenedWindowConfig {
  return {
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 700,
    title: "Mart POS Terminal",
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false,
    },
  };
}

export function isNavigationAllowed(targetUrl: string, allowedOrigin: string): boolean {
  try {
    const parsed = new URL(targetUrl);
    return parsed.origin === allowedOrigin || parsed.protocol === "file:";
  } catch {
    return false;
  }
}
