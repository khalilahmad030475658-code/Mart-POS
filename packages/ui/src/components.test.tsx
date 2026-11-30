// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Banner,
  Button,
  Dialog,
  Input,
  StatusPill,
  Table,
  type StatusVocabulary,
  type TableColumn,
} from "./index.js";

afterEach(() => {
  cleanup();
});

describe("packages/ui base components (Blueprint 7.4, 7.7, 7.8, 7.9)", () => {
  it("Button renders verb label, inline shortcut hint, and fires on keyboard Enter", async () => {
    const user = userEvent.setup();
    const onPay = vi.fn();
    render(
      <Button variant="primary" shortcut="F9" onClick={onPay}>
        Pay
      </Button>,
    );

    const btn = screen.getByRole("button", { name: /Pay/i });
    expect(btn.textContent).toContain("F9");
    expect(btn.getAttribute("data-variant")).toBe("primary");
    btn.focus();
    await user.keyboard("{Enter}");
    expect(onPay).toHaveBeenCalledTimes(1);
  });

  it("Input shows label above, hint below, replaces hint with danger error, and keeps LTR when requested", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <Input
        id="barcode"
        label="Barcode"
        hint="Scan or type item barcode"
        ltr
        defaultValue="896100"
      />,
    );

    const input = screen.getByLabelText("Barcode") as HTMLInputElement;
    expect(input.getAttribute("dir")).toBe("ltr");
    expect(screen.getByText("Scan or type item barcode")).toBeTruthy();

    rerender(
      <div>
        <Input
          id="barcode"
          label="Barcode"
          hint="Scan or type item barcode"
          error="Barcode not found. Scan again or press F2 to search."
          defaultValue="896100"
        />
        <Input id="tender" label="Tendered" numeric defaultValue="1200" />
      </div>,
    );

    expect(screen.queryByText("Scan or type item barcode")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Barcode not found");

    const numericInput = screen.getByLabelText("Tendered") as HTMLInputElement;
    await user.click(numericInput);
    expect(numericInput.selectionStart).toBe(0);
    expect(numericInput.selectionEnd).toBe(4);
  });

  it("Table aligns numeric columns right with tabular-nums, supports keyboard arrow navigation, and renders plain empty state", async () => {
    const user = userEvent.setup();
    interface Row {
      readonly id: string;
      readonly name: string;
      readonly total: string;
    }
    const columns: readonly TableColumn<Row>[] = [
      { key: "name", header: "Item", render: (r) => r.name },
      { key: "total", header: "Total", numeric: true, render: (r) => r.total },
    ];
    const rows: readonly Row[] = [
      { id: "1", name: "Basmati Rice 5kg", total: "1,450.00" },
      { id: "2", name: "Cooking Oil 1L", total: "960.00" },
    ];

    const onSelect = vi.fn();
    const { rerender } = render(
      <Table
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        selectedRowId="1"
        onSelectRow={onSelect}
        totalsRow={{ name: "Total", total: "2,410.00" }}
      />,
    );

    const numericCells = screen.getAllByText(/1,450\.00|960\.00|2,410\.00/);
    for (const cell of numericCells) {
      expect(cell.getAttribute("data-numeric")).toBe("true");
    }

    const firstRow = screen.getByText("Basmati Rice 5kg").closest("tr");
    expect(firstRow).toBeTruthy();
    firstRow?.focus();
    await user.keyboard("{ArrowDown}");
    expect(onSelect).toHaveBeenCalledWith("2");

    const onAdd = vi.fn();
    rerender(
      <Table
        columns={columns}
        rows={[]}
        getRowId={(r) => r.id}
        emptySentence="No items in this bill yet."
        emptyActionLabel="Find item"
        onEmptyAction={onAdd}
      />,
    );
    expect(screen.getByText("No items in this bill yet.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Find item" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("Dialog closes on Escape and keeps Cancel before primary/destructive action", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onConfirm = vi.fn();

    render(
      <Dialog
        open
        title="Void bill T01-2611-000482"
        description="This marks the draft bill as voided and records your reason."
        confirmLabel="Void bill"
        destructive
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Void bill T01-2611-000482");

    const buttons = screen.getAllByRole("button");
    expect(buttons[0]?.textContent).toContain("Cancel");
    expect(buttons[1]?.textContent).toContain("Void bill");
    expect(buttons[1]?.getAttribute("data-variant")).toBe("destructive");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("StatusPill renders all 7 fixed vocabulary states with icon and text", () => {
    const states: readonly StatusVocabulary[] = [
      "Online",
      "Offline",
      "Syncing",
      "Pending",
      "Confirmed",
      "Failed",
      "Locked",
    ];
    render(
      <div>
        {states.map((status) => (
          <StatusPill key={status} status={status} />
        ))}
      </div>,
    );

    for (const status of states) {
      const pill = screen.getByText(status).closest("[data-status]");
      expect(pill?.getAttribute("data-status")).toBe(status);
      expect(pill?.querySelector("svg")).toBeTruthy();
    }
  });

  it("Banner renders calm actionable message and optional Copy details action", async () => {
    const user = userEvent.setup();
    const onCopy = vi.fn();
    render(
      <Banner
        tone="warning"
        title="Printer not found."
        actionText="Check the USB cable, then press Retry."
        details="PRINTER_USB_DISCONNECTED: T01"
        onCopyDetails={onCopy}
      />,
    );

    const banner = screen.getByRole("status");
    expect(banner.textContent).toContain("Printer not found.");
    expect(banner.textContent).toContain("Check the USB cable, then press Retry.");
    await user.click(screen.getByRole("button", { name: "Copy details" }));
    expect(onCopy).toHaveBeenCalledWith("PRINTER_USB_DISCONNECTED: T01");
  });
});
