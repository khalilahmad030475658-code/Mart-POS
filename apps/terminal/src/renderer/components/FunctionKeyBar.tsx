import { memo, type JSX } from "react";
import type { Translator } from "@mart-pos/i18n";

export interface FunctionKeyBarProps {
  readonly hasLines: boolean;
  readonly heldCount: number;
  readonly hasLastFinalized: boolean;
  readonly t: Translator;
  readonly onHelp: () => void;
  readonly onFind: () => void;
  readonly onCustomer: () => void;
  readonly onHold: () => void;
  readonly onRecall: () => void;
  readonly onDiscount: () => void;
  readonly onPriceCheck: () => void;
  readonly onReturn: () => void;
  readonly onManager: () => void;
  readonly onDrawer: () => void;
  readonly onReprint: () => void;
}

export const FunctionKeyBar = memo(function FunctionKeyBar({
  hasLines,
  heldCount,
  hasLastFinalized,
  t,
  onHelp,
  onFind,
  onCustomer,
  onHold,
  onRecall,
  onDiscount,
  onPriceCheck,
  onReturn,
  onManager,
  onDrawer,
  onReprint,
}: FunctionKeyBarProps): JSX.Element {
  const keys: readonly {
    readonly code: string;
    readonly label: string;
    readonly disabled?: boolean;
    readonly testId: string;
    readonly onClick: () => void;
  }[] = [
    { code: "F1", label: t("fkey.help"), testId: "fkey-f1", onClick: onHelp },
    { code: "F2", label: t("fkey.find"), testId: "fkey-f2", onClick: onFind },
    { code: "F3", label: t("fkey.customer"), testId: "fkey-f3", onClick: onCustomer },
    { code: "F4", label: t("fkey.hold"), disabled: !hasLines, testId: "fkey-f4", onClick: onHold },
    {
      code: "F5",
      label: heldCount > 0 ? `${t("fkey.recall")} (${heldCount})` : t("fkey.recall"),
      disabled: heldCount === 0,
      testId: "fkey-f5",
      onClick: onRecall,
    },
    {
      code: "F6",
      label: t("fkey.discount"),
      disabled: !hasLines,
      testId: "fkey-f6",
      onClick: onDiscount,
    },
    { code: "F7", label: t("fkey.priceCheck"), testId: "fkey-f7", onClick: onPriceCheck },
    { code: "F8", label: t("fkey.return"), testId: "fkey-f8", onClick: onReturn },
    { code: "F10", label: t("fkey.manager"), testId: "fkey-f10", onClick: onManager },
    { code: "F12", label: t("fkey.drawer"), testId: "fkey-f12", onClick: onDrawer },
    {
      code: "Ctrl+P",
      label: t("fkey.reprint"),
      disabled: !hasLastFinalized,
      testId: "fkey-reprint",
      onClick: onReprint,
    },
  ];

  return (
    <footer className="chk-fkey-bar" aria-label={t("help.title")}>
      {keys.map((k) => (
        <button
          key={k.code}
          type="button"
          className="chk-fkey-btn"
          disabled={k.disabled}
          data-testid={k.testId}
          onClick={k.onClick}
        >
          <kbd className="chk-fkey-code" dir="ltr">
            {k.code}
          </kbd>
          <span>{k.label}</span>
        </button>
      ))}
    </footer>
  );
});
