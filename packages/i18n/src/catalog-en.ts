/**
 * English (LTR) ICU message catalog for Mart POS Platform (Blueprint 7.8 & Appendix E).
 * Rules:
 * - Plain calm words; error copy states what happened and what to do next.
 * - Zero exclamation marks, zero "Oops", no concatenated sentences.
 */
export const EN_CATALOG = {
  // Top bar & status
  "topbar.counter": "Counter {code}",
  "topbar.cashier": "Cashier: {name}",
  "topbar.shiftOpen": "Shift open {time}",
  "topbar.switchToUrdu": "اردو",
  "topbar.switchToEnglish": "English",
  "topbar.themeDark": "Dark",
  "topbar.themeLight": "Light",
  "topbar.fbrOk": "FBR OK",
  "topbar.fbrPending": "FBR Pending ({count})",
  "topbar.fbrFailed": "FBR Failed",
  "status.online": "Online",
  "status.offline": "Offline",
  "status.syncing": "Syncing",
  "status.pending": "Pending",
  "status.confirmed": "Confirmed",
  "status.failed": "Failed",
  "status.locked": "Locked",
  "status.connectivityTitle": "Connectivity and sync status",
  "status.connectivityBody":
    "Terminal is operating locally. Pending outbox events: {outboxCount}. Last sync: {lastSync}.",
  "status.fbrTitle": "FBR fiscal status",
  "status.fbrBody":
    "Fiscal profile mode: {mode}. Pending offline queue: {pendingCount}. Billing continues offline without interruption.",

  // Scan & search pane
  "checkout.loading": "Loading counter...",
  "checkout.title": "Checkout",
  "checkout.scanLabel": "Scan barcode or type name / code",
  "checkout.scanPlaceholder": "Scan barcode or type name / code (always focused, F2)",
  "checkout.scanHint": "Tip: type 3* before scanning to add 3 units. Press F2 to search by name.",
  "checkout.multiplierActive": "Next scan quantity: {qty}x",
  "checkout.tabFrequent": "Frequent",
  "checkout.tabWeighed": "Weighed",
  "checkout.tabCategories": "Categories",
  "checkout.tabQuickKeys": "Quick keys",
  "checkout.searchResultsHeading": "Search results ({count})",
  "checkout.searchNoResults": "No matching items found. Clear search or add a new item.",
  "checkout.clearSearch": "Clear search",
  "checkout.allCategories": "All categories",
  "checkout.stockShort": "Stock: {qty}",
  "checkout.unitTag": "{unit}",

  // Bill pane
  "checkout.billNumber": "Bill {number}",
  "checkout.draftBill": "Draft bill",
  "checkout.walkInCustomer": "Walk-in customer",
  "checkout.customerAttached": "{name}",
  "checkout.customerKhata": "Khata {balance} / Limit {limit}",
  "checkout.emptyBillTitle":
    "No items on this bill yet. Scan a barcode or press F2 to find an item.",
  "checkout.emptyBillAction": "Find item",
  "checkout.colItem": "Item",
  "checkout.colQty": "Qty",
  "checkout.colRate": "Rate",
  "checkout.colTotal": "Total",
  "checkout.lineDiscountBadge": "Disc -{amount}",
  "checkout.priceOverrideBadge": "Override",
  "checkout.subtotal": "Subtotal",
  "checkout.discount": "Discount",
  "checkout.taxIncluded": "Tax included",
  "checkout.taxAdded": "Sales tax",
  "checkout.rounding": "Cash rounding",
  "checkout.total": "TOTAL",
  "checkout.pay": "Pay",
  "checkout.heldCount": "{count, plural, one {# held bill} other {# held bills}}",

  // Post-payment change due
  "checkout.billSavedTitle": "Bill {number} saved",
  "checkout.changeDueLabel": "Change due",
  "checkout.nextScanReady": "Scan the next item to start a new bill immediately.",
  "checkout.reprintAction": "Reprint receipt",
  "checkout.receiptQueuedToast": "Receipt for bill {number} queued for printing.",

  // Function-key bar (Blueprint 7.6)
  "fkey.help": "Help",
  "fkey.find": "Find",
  "fkey.customer": "Cust",
  "fkey.hold": "Hold",
  "fkey.recall": "Recall",
  "fkey.discount": "Disc",
  "fkey.priceCheck": "Price",
  "fkey.return": "Return",
  "fkey.manager": "Manager",
  "fkey.drawer": "Drawer",
  "fkey.reprint": "Reprint",

  // Common actions
  "action.cancel": "Cancel",
  "action.confirm": "Confirm",
  "action.apply": "Apply",
  "action.close": "Close",
  "action.save": "Save",
  "action.add": "Add",
  "action.remove": "Remove",
  "action.copyDetails": "Copy details",
  "action.resume": "Resume bill",
  "action.discard": "Discard draft",
  "action.addItem": "Add item",

  // Payment dialog
  "payment.title": "Take payment",
  "payment.dueAmount": "Amount due",
  "payment.remaining": "Remaining",
  "payment.changeDue": "Change due",
  "payment.methodCash": "Cash",
  "payment.methodCard": "Card",
  "payment.methodWallet": "Wallet / QR",
  "payment.methodCredit": "Credit (Khata)",
  "payment.tenderedLabel": "Tendered (Rs)",
  "payment.amountLabel": "Amount (Rs)",
  "payment.referenceLabel": "Reference / Last 4 digits",
  "payment.exactCash": "Exact",
  "payment.addSplit": "Add split payment",
  "payment.splitLines": "Payment lines",
  "payment.applyRounding": "Round cash portion to nearest rupee",
  "payment.confirmPay": "Complete payment",
  "payment.processing": "Saving bill...",
  "payment.creditRequiresCustomer":
    "Attach a customer with F3 before taking a credit (khata) payment.",
  "payment.creditOverLimit":
    "Credit amount exceeds {name}'s remaining limit ({available}). Enter manager PIN to override.",
  "payment.insufficientTender":
    "Payment total is short by {shortfall}. Enter the remaining amount or add a split tender.",

  // Discount dialog (F6)
  "discount.title": "Apply discount",
  "discount.scopeLine": "Selected line",
  "discount.scopeBill": "Whole bill",
  "discount.modeAmount": "Fixed amount (Rs)",
  "discount.modePercent": "Percent (%)",
  "discount.valueLabel": "Discount value",
  "discount.reasonLabel": "Reason",
  "discount.capNotice":
    "Discounts above {maxPercent}% or {maxAmount} require manager PIN approval.",
  "discount.noLineSelected": "Select a bill line first to apply a line discount.",

  // Unknown barcode & Quick add (Scenario 4)
  "quickAdd.title": "Add unknown item",
  "quickAdd.description": "This item will be flagged for review in the catalog after saving.",
  "quickAdd.barcodeLabel": "Barcode",
  "quickAdd.nameEnLabel": "Item name (English)",
  "quickAdd.nameUrLabel": "Item name (Urdu, optional)",
  "quickAdd.unitLabel": "Base unit",
  "quickAdd.priceLabel": "Price (Rs)",
  "quickAdd.taxCodeLabel": "Tax category",
  "quickAdd.saveAndAdd": "Save and add to bill",

  // Customer dialog (F3)
  "customer.title": "Attach customer",
  "customer.searchLabel": "Search by phone or name",
  "customer.searchPlaceholder": "Type phone number or customer name...",
  "customer.useWalkIn": "Use Walk-in customer",
  "customer.noMatches": "No customer found. Clear search or continue as Walk-in.",

  // Hold & Recall (F4 / F5)
  "hold.heldToast": "Bill held. Start scanning the next customer.",
  "recall.title": "Recall held bill",
  "recall.empty": "There are no held bills on this counter.",
  "recall.billMeta": "{lineCount} items · {age}",
  "recall.ageMinutes": "{minutes, plural, =0 {Just now} one {1 min ago} other {# mins ago}}",
  "recall.selectAction": "Recall bill",

  // Manager PIN approval & menu (F10)
  "approval.title": "Manager approval required",
  "approval.description": "Action: {action}. Enter manager login, PIN and reason.",
  "approval.loginLabel": "Manager login",
  "approval.pinLabel": "Manager PIN",
  "approval.reasonLabel": "Reason code or note",
  "approval.approveAction": "Approve",
  "manager.title": "Manager actions",
  "manager.priceOverride": "Override selected line price",
  "manager.groupingLabel": "Number grouping",
  "manager.groupingInternational": "1,250,000 (International)",
  "manager.groupingSouthAsian": "12,50,000 (Lakh / Crore)",
  "manager.numeralsLabel": "Digits",
  "manager.numeralsLatin": "Latin (0-9)",
  "manager.numeralsUrdu": "Arabic-Indic (۰-۹)",
  "manager.densityLabel": "Density",
  "manager.densityComfortable": "Comfortable (36 px)",
  "manager.densityCompact": "Compact (32 px)",
  "manager.densityTouch": "Touch (44 px)",

  // Price override & weighed entry & quantity guard & void reason
  "priceOverride.title": "Override line price",
  "priceOverride.newPriceLabel": "New unit price (Rs)",
  "weighed.title": "Enter weight",
  "weighed.titleForItem": "Enter weight: {item}",
  "weighed.weightLabel": "Weight ({unit})",
  "qtyGuard.title": "Confirm large quantity",
  "qtyGuard.description":
    "Quantity {qty} exceeds the guard threshold ({limit}). Confirm if this quantity is intentional.",
  "voidLine.title": "Void line after payment started",
  "voidLine.description":
    "Removing {item} after payment has started will be recorded in the audit log.",
  "voidLine.reasonLabel": "Void reason",

  // Price check (F7) & Help (F1)
  "priceCheck.title": "Price check (no line added)",
  "priceCheck.inputLabel": "Scan barcode or enter code",
  "priceCheck.notFound": "Barcode {barcode} was not found in the catalog.",
  "help.title": "Keyboard shortcuts",

  // Recovered draft banner
  "recovery.title": "Unfinished bill recovered",
  "recovery.body":
    "Found an autosaved bill with {count} items ({total}) from before restart. Resume it or discard it.",

  // Warnings & calm errors (no exclamation marks, no "Oops")
  "warning.negativeStock":
    "Stock for {item} will go below zero ({onHand} on hand). Sale is allowed by shop policy.",
  "warning.zeroPrice": "Unit price for {item} is Rs 0.00. Verify before completing payment.",
  "warning.returnsNotReady":
    "Returns workflow (F8) opens in the next release. Use Manager menu for draft voids.",
  "warning.drawerLogged": "No-sale cash drawer request logged in audit trail.",
  "error.unknownBarcode": "Barcode {barcode} was not found. Add the item inline or ask a manager.",
  "error.emptyBillHold": "Add at least one item before holding a bill.",
  "error.emptyBillPay": "Add at least one item before opening payment.",
  "error.invalidInput": "Check the highlighted value and try again.",
  "error.permissionDenied":
    "Your account does not have permission for this action. Ask a manager to approve with PIN.",
  "error.serviceUnavailable":
    "Could not save changes to the local database. Check terminal health and retry.",

  // Navigation & Hardware Diagnostics (Phase 1C)
  "nav.checkout": "Checkout",
  "nav.hardware": "Hardware",
  "print.savedPrinterProblemTitle": "Bill {number} saved. Printer problem.",
  "print.retryAction": "Retry print",
  "print.reprintSuccess": "Receipt for bill {number} sent to printer.",
  "print.reprintFailed": "Could not print bill {number}. Check printer cable or paper, then retry.",
  "hw.title": "Hardware diagnostics and receipts",
  "hw.subtitle":
    "Configure receipt printer, test barcode scanner and drawer, and manage local print queue.",
  "hw.printerSection": "Receipt printer",
  "hw.profileLabel": "Printer model profile",
  "hw.transportLabel": "Connection",
  "hw.paperWidthLabel": "Paper width",
  "hw.renderModeLabel": "Print mode",
  "hw.languageLabel": "Receipt language",
  "hw.deviceTargetLabel": "Device path / host",
  "hw.saveConfig": "Save hardware settings",
  "hw.savedToast": "Hardware settings saved.",
  "hw.testPrint": "Test print",
  "hw.testDrawer": "Test cash drawer",
  "hw.supportBundle": "Export diagnostics bundle",
  "hw.supportBundleHint":
    "Diagnostics bundle contains device and database health only. Zero sales or customer data.",
  "hw.statusReady": "Printer ready",
  "hw.statusProblem": "Printer problem",
  "hw.scannerSection": "Barcode scanner and weighing scale test",
  "hw.scannerPrompt": "Scan any barcode here to check speed and prefix/suffix",
  "hw.scannerResult": "Captured: {code} ({source}, avg {ms} ms between keys)",
  "hw.scalePrompt": "Test weighing scale EAN-13 barcode (prefix 20 weight / 21 price)",
  "hw.scaleTestAction": "Decode scale barcode",
  "hw.queueSection": "Local print queue",
  "hw.queueEmpty": "No print jobs recorded yet.",
  "hw.colDoc": "Document",
  "hw.colMode": "Format",
  "hw.colStatus": "Status",
  "hw.colAttempts": "Attempts",
  "hw.colError": "Details",
  "hw.colActions": "Action",
  "hw.previewSection": "Thermal receipt preview",
  "hw.previewEn": "English (LTR)",
  "hw.previewUr": "Urdu (RTL)",
  "hw.previewBilingual": "Bilingual",
  "hw.drawerSuccess": "Cash drawer kick pulse sent.",
  "hw.testPrintSuccess": "Test receipt printed.",
  "hw.testPrintFailed": "Test print failed. Check cable or paper and retry.",
} as const;

export type MessageKey = keyof typeof EN_CATALOG;
