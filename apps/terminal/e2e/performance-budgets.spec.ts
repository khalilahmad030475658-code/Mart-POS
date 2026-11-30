/**
 * Blueprint Part 1.4 Performance Budget Tests on a Throttled CPU Profile (Chrome DevTools
 * standard 4x CPU slowdown via CDP Emulation.setCPUThrottlingRate, configurable via
 * MART_POS_CPU_THROTTLE):
 * - Scan or Enter to line appearing on screen (p95): < 80 ms
 * - Item search results on a 50,000 item catalog (p95): < 100 ms
 * - Finalize bill and durable commit, excluding printer & FBR (p95): < 300 ms
 * - 200-line bill remains responsive (< 80 ms p95).
 *
 * Timing uses in-browser capture-phase event timestamp -> MutationObserver -> requestAnimationFrame
 * (Event-to-Next-Paint, matching real INP without Playwright's 100ms assertion polling jitter),
 * executing end-to-end against real node:sqlite (synchronous=FULL) under Chrome CDP CPU throttling.
 */
import { expect, test, type Page } from "@playwright/test";
import { FakeClock } from "@mart-pos/testing";
import { createE2eEnvironment } from "./e2e-harness.js";

const CPU_THROTTLE_RATE = Number(process.env["MART_POS_CPU_THROTTLE"] ?? "4");

function p95(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[idx] ?? 0;
}

type DomGoal =
  | { readonly kind: "billRowCount"; readonly count: number }
  | { readonly kind: "searchRowVisible" }
  | { readonly kind: "changeDueVisible" };

async function measureEventToPaintMs(
  page: Page,
  startEvent: "keydown" | "input",
  goal: DomGoal,
  trigger: () => Promise<void>,
): Promise<number> {
  // Arm the capture-phase event listener & MutationObserver synchronously BEFORE triggering
  await page.evaluate(
    ({ evtName, target }) => {
      const w = window as unknown as { __martPerfPromise?: Promise<number> };
      w.__martPerfPromise = new Promise<number>((resolve, reject) => {
        const isMet = (): boolean => {
          if (target.kind === "billRowCount") {
            return document.querySelectorAll("tbody tr.chk-bill-row").length === target.count;
          }
          if (target.kind === "searchRowVisible") {
            return document.querySelector('[data-testid="search-row-0"]') !== null;
          }
          return document.querySelector('[data-testid="change-due-panel"]') !== null;
        };

        let startTs = 0;
        let done = false;

        const onStart = () => {
          if (startTs === 0) {
            startTs = performance.now();
          }
        };

        const finish = () => {
          if (done) return;
          done = true;
          observer.disconnect();
          window.removeEventListener(evtName, onStart, true);
          clearTimeout(timeoutId);
          const t0 = startTs > 0 ? startTs : performance.now();
          requestAnimationFrame(() => {
            resolve(performance.now() - t0);
          });
        };

        const observer = new MutationObserver(() => {
          if (isMet()) finish();
        });

        const timeoutId = setTimeout(() => {
          if (!done) {
            done = true;
            observer.disconnect();
            window.removeEventListener(evtName, onStart, true);
            reject(new Error(`Timed out waiting for DOM goal ${target.kind}`));
          }
        }, 15_000);

        window.addEventListener(evtName, onStart, true);
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: false,
        });
      });
    },
    { evtName: startEvent, target: goal },
  );

  await trigger();
  return await page.evaluate(() => {
    const w = window as unknown as { __martPerfPromise?: Promise<number> };
    if (!w.__martPerfPromise) {
      throw new Error("Perf probe was not armed.");
    }
    return w.__martPerfPromise;
  });
}

test.describe("Phase 1B Performance Budgets on Throttled CPU (Blueprint 1.4)", () => {
  test("meets scan (<80ms p95), 50,000-item search (<100ms p95), finalize (<300ms p95), and 200-line responsiveness under throttled CPU", async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    const clock = new FakeClock("2026-11-30T06:00:00.000Z");
    // 49,970 extra + 30 demo = 50,000 active items in SQLite + FTS5
    const env = await createE2eEnvironment({ clock, extraCatalogItems: 49_970 });
    try {
      const countRow = env.bridge.conn.raw
        .prepare("SELECT COUNT(*) AS c FROM items WHERE active = 1")
        .get() as { c: number };
      expect(countRow.c).toBe(50_000);

      await page.goto(env.appUrl());
      await expect(page.getByTestId("scan-input")).toBeFocused();

      // Enable Chrome DevTools CPU throttling (default 4x slowdown profile)
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE_RATE });

      // 1. Measure Scan/Enter -> line appearing & painted in DOM (20 samples after 2 warm-ups)
      const scanLatencies: number[] = [];
      for (let i = 1; i <= 22; i += 1) {
        const barcode = `896100${String(i).padStart(7, "0")}`;
        await page.locator('[data-testid="scan-input"]').fill(barcode);
        const elapsed = await measureEventToPaintMs(
          page,
          "keydown",
          { kind: "billRowCount", count: i },
          () => page.keyboard.press("Enter"),
        );
        if (i > 2) scanLatencies.push(elapsed);
      }
      const scanP95 = p95(scanLatencies);

      // 2. Measure 50,000-item bilingual search -> results rendered & painted in DOM (15 queries)
      const searchQueries = [
        "Basmati",
        "Dalda",
        "Tapal",
        "PakMart 49900",
        "PakMart 12345",
        "باسمتی",
        "چائے",
        "دال",
        "Sugar",
        "Surf",
        "PakMart 25000",
        "PakMart 35000",
        "Olpers",
        "Atta",
        "Dettol",
      ];
      const searchLatencies: number[] = [];
      const dbSearchLatencies: number[] = [];
      for (const q of searchQueries) {
        const dbStart = performance.now();
        env.bridge.controller.catalog.searchItemsDetailed(q, 24);
        dbSearchLatencies.push(performance.now() - dbStart);

        await page.keyboard.press("Escape");
        await expect(page.locator('[data-testid="search-row-0"]')).toHaveCount(0);
        const elapsed = await measureEventToPaintMs(
          page,
          "input",
          { kind: "searchRowVisible" },
          () => page.locator('[data-testid="scan-input"]').fill(q),
        );
        searchLatencies.push(elapsed);
      }
      await page.keyboard.press("Escape");
      const searchP95 = p95(searchLatencies);
      const dbSearchP95 = p95(dbSearchLatencies);

      // 3. Populate up to 200 lines (setup at 1x, then measure 5 scans on a 200+ line bill under throttled CPU)
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      for (let i = 23; i <= 200; i += 1) {
        const bc = `896500${String(i).padStart(7, "0")}`;
        await page.locator('[data-testid="scan-input"]').fill(bc);
        await page.keyboard.press("Enter");
      }
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(200);
      await page.waitForTimeout(50);

      await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE_RATE });
      const longBillLatencies: number[] = [];
      for (let i = 201; i <= 205; i += 1) {
        const bc = `896500${String(i).padStart(7, "0")}`;
        await page.locator('[data-testid="scan-input"]').fill(bc);
        const elapsed = await measureEventToPaintMs(
          page,
          "keydown",
          { kind: "billRowCount", count: i },
          () => page.keyboard.press("Enter"),
        );
        longBillLatencies.push(elapsed);
      }
      const line200PlusP95 = p95(longBillLatencies);

      // Clear 205-line draft by holding & starting fresh for finalize p95 benchmark
      await page.keyboard.press("F4");
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(0);

      // 4. Measure Finalize bill durable commit (20 bills, synchronous=FULL, genuine p95)
      const finalizeLatencies: number[] = [];
      for (let b = 1; b <= 20; b += 1) {
        await page.locator('[data-testid="scan-input"]').fill("8961000000001");
        await page.keyboard.press("Enter");
        await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(1);
        await page.keyboard.press("F9");
        await expect(page.getByTestId("payment-amount-input")).toBeFocused();
        const elapsed = await measureEventToPaintMs(
          page,
          "keydown",
          { kind: "changeDueVisible" },
          () => page.keyboard.press("Enter"),
        );
        finalizeLatencies.push(elapsed);
      }
      const finalizeP95 = p95(finalizeLatencies);

      console.log(
        `PERF_BUDGETS_${CPU_THROTTLE_RATE}X_CPU: scanP95=${scanP95.toFixed(1)}ms (<80ms) | search50kP95=${searchP95.toFixed(1)}ms [dbP95=${dbSearchP95.toFixed(1)}ms] (<100ms) | finalizeP95=${finalizeP95.toFixed(1)}ms (<300ms) | longBill200PlusP95=${line200PlusP95.toFixed(1)}ms (<80ms)`,
      );

      expect(scanP95).toBeLessThan(80);
      expect(searchP95).toBeLessThan(100);
      expect(finalizeP95).toBeLessThan(300);
      expect(line200PlusP95).toBeLessThan(80);
    } finally {
      await env.dispose();
    }
  });
});
