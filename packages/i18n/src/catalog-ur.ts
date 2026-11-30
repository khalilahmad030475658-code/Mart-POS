/**
 * Urdu (RTL) ICU message catalog for Mart POS Platform (Blueprint 7.8 & Appendix E).
 * Invariant: EVERY machine-drafted Urdu string MUST carry status: "needs-review"
 * until reviewed and signed off by a native Urdu speaker before pilot release.
 */
import type { MessageKey } from "./catalog-en.js";

export interface UrduCatalogEntry {
  readonly message: string;
  readonly status: "needs-review" | "reviewed";
}

function nr(message: string): UrduCatalogEntry {
  return { message, status: "needs-review" };
}

export const UR_CATALOG: Readonly<Record<MessageKey, UrduCatalogEntry>> = {
  // Top bar & status
  "topbar.counter": nr("کاؤنٹر {code}"),
  "topbar.cashier": nr("کیشیئر: {name}"),
  "topbar.shiftOpen": nr("شفٹ آغاز {time}"),
  "topbar.switchToUrdu": nr("اردو"),
  "topbar.switchToEnglish": nr("English"),
  "topbar.themeDark": nr("تاریک"),
  "topbar.themeLight": nr("روشن"),
  "topbar.fbrOk": nr("FBR درست"),
  "topbar.fbrPending": nr("FBR زیر التواء ({count})"),
  "topbar.fbrFailed": nr("FBR ناکام"),
  "status.online": nr("آن لائن"),
  "status.offline": nr("آف لائن"),
  "status.syncing": nr("ہم آہنگی جاری"),
  "status.pending": nr("زیر التواء"),
  "status.confirmed": nr("تصدیق شدہ"),
  "status.failed": nr("ناکام"),
  "status.locked": nr("مقفل"),
  "status.connectivityTitle": nr("کنکشن اور ہم آہنگی کی صورتحال"),
  "status.connectivityBody": nr(
    "ٹرمینل مقامی طور پر کام کر رہا ہے۔ زیر التواء آؤٹ باکس اندراجات: {outboxCount}۔ آخری ہم آہنگی: {lastSync}۔",
  ),
  "status.fbrTitle": nr("FBR ٹیکس صورتحال"),
  "status.fbrBody": nr(
    "فِسکل پروفائل موڈ: {mode}۔ آف لائن قطار: {pendingCount}۔ بلنگ آف لائن بھی بلا تعطل جاری رہتی ہے۔",
  ),

  // Scan & search pane
  "checkout.loading": nr("کاؤنٹر لوڈ ہو رہا ہے..."),
  "checkout.title": nr("بلنگ"),
  "checkout.scanLabel": nr("بارکوڈ اسکین کریں یا نام / کوڈ لکھیں"),
  "checkout.scanPlaceholder": nr("بارکوڈ اسکین کریں یا نام / کوڈ لکھیں (ہمیشہ فوکس، F2)"),
  "checkout.scanHint": nr(
    "مشورہ: 3 یونٹ شامل کرنے کے لیے اسکین سے پہلے 3* لکھیں۔ نام سے تلاش کے لیے F2 دبائیں۔",
  ),
  "checkout.multiplierActive": nr("اگلے اسکین کی مقدار: {qty}x"),
  "checkout.tabFrequent": nr("عام آئٹمز"),
  "checkout.tabWeighed": nr("وزن والے"),
  "checkout.tabCategories": nr("اقسام"),
  "checkout.tabQuickKeys": nr("فوری بٹن"),
  "checkout.searchResultsHeading": nr("تلاش کے نتائج ({count})"),
  "checkout.searchNoResults": nr("کوئی آئٹم نہیں ملا۔ تلاش صاف کریں یا نیا آئٹم شامل کریں۔"),
  "checkout.clearSearch": nr("تلاش صاف کریں"),
  "checkout.allCategories": nr("تمام اقسام"),
  "checkout.stockShort": nr("اسٹاک: {qty}"),
  "checkout.unitTag": nr("{unit}"),

  // Bill pane
  "checkout.billNumber": nr("بل {number}"),
  "checkout.draftBill": nr("مسودہ بل"),
  "checkout.walkInCustomer": nr("عام گاہک"),
  "checkout.customerAttached": nr("{name}"),
  "checkout.customerKhata": nr("کھاتہ {balance} / حد {limit}"),
  "checkout.emptyBillTitle": nr(
    "اس بل میں ابھی کوئی آئٹم نہیں ہے۔ بارکوڈ اسکین کریں یا تلاش کے لیے F2 دبائیں۔",
  ),
  "checkout.emptyBillAction": nr("آئٹم تلاش کریں"),
  "checkout.colItem": nr("آئٹم"),
  "checkout.colQty": nr("مقدار"),
  "checkout.colRate": nr("نرخ"),
  "checkout.colTotal": nr("کل"),
  "checkout.lineDiscountBadge": nr("رعایت -{amount}"),
  "checkout.priceOverrideBadge": nr("تبدیل شدہ قیمت"),
  "checkout.subtotal": nr("ذیلی کل"),
  "checkout.discount": nr("رعایت"),
  "checkout.taxIncluded": nr("ٹیکس شامل"),
  "checkout.taxAdded": nr("سیلز ٹیکس"),
  "checkout.rounding": nr("نقد راؤنڈنگ"),
  "checkout.total": nr("کل رقم"),
  "checkout.pay": nr("ادائیگی"),
  "checkout.heldCount": nr("{count, plural, one {# روکا ہوا بل} other {# روکے ہوئے بل}}"),

  // Post-payment change due
  "checkout.billSavedTitle": nr("بل {number} محفوظ ہو گیا"),
  "checkout.changeDueLabel": nr("واپسی بقایا"),
  "checkout.nextScanReady": nr("نیا بل شروع کرنے کے لیے اگلا آئٹم فوری اسکین کریں۔"),
  "checkout.reprintAction": nr("رسید دوبارہ پرنٹ کریں"),
  "checkout.receiptQueuedToast": nr("بل {number} کی رسید پرنٹ قطار میں شامل کر دی گئی۔"),

  // Function-key bar
  "fkey.help": nr("مدد"),
  "fkey.find": nr("تلاش"),
  "fkey.customer": nr("گاہک"),
  "fkey.hold": nr("بل روک لیں"),
  "fkey.recall": nr("بل کھولیں"),
  "fkey.discount": nr("رعایت"),
  "fkey.priceCheck": nr("قیمت چیک"),
  "fkey.return": nr("واپسی"),
  "fkey.manager": nr("مینیجر"),
  "fkey.drawer": nr("دراز"),
  "fkey.reprint": nr("دوبارہ پرنٹ"),

  // Common actions
  "action.cancel": nr("منسوخ"),
  "action.confirm": nr("تصدیق کریں"),
  "action.apply": nr("لاگو کریں"),
  "action.close": nr("بند کریں"),
  "action.save": nr("محفوظ کریں"),
  "action.add": nr("شامل کریں"),
  "action.remove": nr("ہٹائیں"),
  "action.copyDetails": nr("تفصیلات کاپی کریں"),
  "action.resume": nr("بل جاری رکھیں"),
  "action.discard": nr("مسودہ ختم کریں"),
  "action.addItem": nr("آئٹم شامل کریں"),

  // Payment dialog
  "payment.title": nr("ادائیگی وصول کریں"),
  "payment.dueAmount": nr("واجب الادا رقم"),
  "payment.remaining": nr("بقایا"),
  "payment.changeDue": nr("واپسی رقم"),
  "payment.methodCash": nr("نقد"),
  "payment.methodCard": nr("کارڈ"),
  "payment.methodWallet": nr("والٹ / QR"),
  "payment.methodCredit": nr("ادھار / کھاتہ"),
  "payment.tenderedLabel": nr("وصول شدہ رقم (روپے)"),
  "payment.amountLabel": nr("رقم (روپے)"),
  "payment.referenceLabel": nr("حوالہ نمبر / آخری 4 ہندسے"),
  "payment.exactCash": nr("پوری رقم"),
  "payment.addSplit": nr("تقسیم ادائیگی شامل کریں"),
  "payment.splitLines": nr("ادائیگی کی تفصیل"),
  "payment.applyRounding": nr("نقد حصے کو قریبی روپے پر راؤنڈ کریں"),
  "payment.confirmPay": nr("ادائیگی مکمل کریں"),
  "payment.processing": nr("بل محفوظ ہو رہا ہے..."),
  "payment.creditRequiresCustomer": nr("ادھار / کھاتہ کے لیے پہلے F3 سے گاہک منتخب کریں۔"),
  "payment.creditOverLimit": nr(
    "ادھار رقم {name} کی بقایا حد ({available}) سے زیادہ ہے۔ اجازت کے لیے مینیجر پن درج کریں۔",
  ),
  "payment.insufficientTender": nr(
    "ادائیگی {shortfall} کم ہے۔ باقی رقم درج کریں یا تقسیم ادائیگی شامل کریں۔",
  ),

  // Discount dialog
  "discount.title": nr("رعایت لاگو کریں"),
  "discount.scopeLine": nr("منتخب آئٹم"),
  "discount.scopeBill": nr("پورا بل"),
  "discount.modeAmount": nr("مقررہ رقم (روپے)"),
  "discount.modePercent": nr("فیصد (%)"),
  "discount.valueLabel": nr("رعایت کی مقدار"),
  "discount.reasonLabel": nr("وجہ"),
  "discount.capNotice": nr(
    "{maxPercent}% یا {maxAmount} سے زیادہ رعایت کے لیے مینیجر پن کی منظوری ضروری ہے۔",
  ),
  "discount.noLineSelected": nr("آئٹم رعایت کے لیے پہلے بل سے آئٹم منتخب کریں۔"),

  // Quick add
  "quickAdd.title": nr("نامعلوم آئٹم شامل کریں"),
  "quickAdd.description": nr("محفوظ ہونے کے بعد یہ آئٹم کیٹلاگ میں نظرثانی کے لیے نشان زد رہے گا۔"),
  "quickAdd.barcodeLabel": nr("بارکوڈ"),
  "quickAdd.nameEnLabel": nr("آئٹم کا نام (انگریزی)"),
  "quickAdd.nameUrLabel": nr("آئٹم کا نام (اردو، اختیاری)"),
  "quickAdd.unitLabel": nr("بنیادی اکائی"),
  "quickAdd.priceLabel": nr("قیمت (روپے)"),
  "quickAdd.taxCodeLabel": nr("ٹیکس زمرہ"),
  "quickAdd.saveAndAdd": nr("محفوظ کریں اور بل میں شامل کریں"),

  // Customer dialog
  "customer.title": nr("گاہک منتخب کریں"),
  "customer.searchLabel": nr("فون یا نام سے تلاش کریں"),
  "customer.searchPlaceholder": nr("فون نمبر یا گاہک کا نام لکھیں..."),
  "customer.useWalkIn": nr("عام گاہک منتخب کریں"),
  "customer.noMatches": nr("کوئی گاہک نہیں ملا۔ تلاش صاف کریں یا عام گاہک جاری رکھیں۔"),

  // Hold & Recall
  "hold.heldToast": nr("بل روک دیا گیا۔ اگلے گاہک کا اسکین شروع کریں۔"),
  "recall.title": nr("روکا ہوا بل کھولیں"),
  "recall.empty": nr("اس کاؤنٹر پر کوئی روکا ہوا بل موجود نہیں۔"),
  "recall.billMeta": nr("{lineCount} آئٹمز · {age}"),
  "recall.ageMinutes": nr("{minutes, plural, =0 {ابھی} one {1 منٹ پہلے} other {# منٹ پہلے}}"),
  "recall.selectAction": nr("بل کھولیں"),

  // Manager approval & menu
  "approval.title": nr("مینیجر کی منظوری درکار ہے"),
  "approval.description": nr("عمل: {action}۔ مینیجر لاگ ان، پن اور وجہ درج کریں۔"),
  "approval.loginLabel": nr("مینیجر لاگ ان"),
  "approval.pinLabel": nr("مینیجر پن"),
  "approval.reasonLabel": nr("وجہ"),
  "approval.approveAction": nr("منظوری دیں"),
  "manager.title": nr("مینیجر سیٹنگز اور اختیارات"),
  "manager.priceOverride": nr("منتخب آئٹم کی قیمت تبدیل کریں"),
  "manager.groupingLabel": nr("اعداد کی گروپنگ"),
  "manager.groupingInternational": nr("1,250,000 (بین الاقوامی)"),
  "manager.groupingSouthAsian": nr("12,50,000 (لاکھ / کروڑ)"),
  "manager.numeralsLabel": nr("ہندسے"),
  "manager.numeralsLatin": nr("انگریزی (0-9)"),
  "manager.numeralsUrdu": nr("اردو / عربی (۰-۹)"),
  "manager.densityLabel": nr("ڈسپلے ڈینسٹی"),
  "manager.densityComfortable": nr("آرام دہ (36 px)"),
  "manager.densityCompact": nr("کمپیکٹ (32 px)"),
  "manager.densityTouch": nr("ٹچ (44 px)"),

  // Price override, weighed, qty guard, void
  "priceOverride.title": nr("آئٹم کی قیمت تبدیل کریں"),
  "priceOverride.newPriceLabel": nr("نئی قیمت فی یونٹ (روپے)"),
  "weighed.title": nr("وزن درج کریں"),
  "weighed.titleForItem": nr("وزن درج کریں: {item}"),
  "weighed.weightLabel": nr("وزن ({unit})"),
  "qtyGuard.title": nr("بڑی مقدار کی تصدیق کریں"),
  "qtyGuard.description": nr(
    "مقدار {qty} مقررہ حد ({limit}) سے زیادہ ہے۔ اگر درست ہو تو تصدیق کریں۔",
  ),
  "voidLine.title": nr("ادائیگی شروع ہونے کے بعد آئٹم ہٹانا"),
  "voidLine.description": nr(
    "ادائیگی شروع ہونے کے بعد {item} کو ہٹانے کا اندراج آڈٹ لاگ میں محفوظ ہو گا۔",
  ),
  "voidLine.reasonLabel": nr("ہٹانے کی وجہ"),

  // Price check & Help
  "priceCheck.title": nr("قیمت چیک (بل میں شامل نہیں ہو گا)"),
  "priceCheck.inputLabel": nr("بارکوڈ اسکین کریں یا کوڈ لکھیں"),
  "priceCheck.notFound": nr("بارکوڈ {barcode} کیٹلاگ میں نہیں ملا۔"),
  "help.title": nr("کی بورڈ شارٹ کٹس"),

  // Recovery
  "recovery.title": nr("ادھورا بل بازیاب ہوا"),
  "recovery.body": nr(
    "ری اسٹارٹ سے پہلے کا محفوظ شدہ بل ملا ہے ({count} آئٹمز، {total})۔ اسے جاری رکھیں یا ختم کریں۔",
  ),

  // Warnings & calm errors
  "warning.negativeStock": nr(
    "{item} کا اسٹاک صفر سے کم ہو جائے گا (موجودہ {onHand})۔ دکان کی پالیسی کے تحت فروخت کی اجازت ہے۔",
  ),
  "warning.zeroPrice": nr("{item} کی قیمت Rs 0.00 ہے۔ ادائیگی سے پہلے تصدیق کریں۔"),
  "warning.returnsNotReady": nr(
    "واپسی کی اسکرین (F8) اگلے مرحلے میں دستیاب ہو گی۔ مسودہ منسوخی کے لیے مینیجر مینو استعمال کریں۔",
  ),
  "warning.drawerLogged": nr("بغیر فروخت دراز کھولنے کی درخواست آڈٹ لاگ میں محفوظ ہو گئی۔"),
  "error.unknownBarcode": nr(
    "بارکوڈ {barcode} نہیں ملا۔ یہ آئٹم یہیں شامل کریں یا مینیجر سے رابطہ کریں۔",
  ),
  "error.emptyBillHold": nr("بل روکنے سے پہلے کم از کم ایک آئٹم شامل کریں۔"),
  "error.emptyBillPay": nr("ادائیگی شروع کرنے سے پہلے کم از کم ایک آئٹم شامل کریں۔"),
  "error.invalidInput": nr("نشان زدہ قدر چیک کریں اور دوبارہ کوشش کریں۔"),
  "error.permissionDenied": nr("آپ کے اکاؤنٹ کو اس عمل کی اجازت نہیں ہے۔ مینیجر پن سے منظوری لیں۔"),
  "error.serviceUnavailable": nr(
    "مقامی ڈیٹابیس میں تبدیلی محفوظ نہ ہو سکی۔ ٹرمینل کی حالت چیک کر کے دوبارہ کوشش کریں۔",
  ),

  // Navigation & Hardware Diagnostics (Phase 1C)
  "nav.checkout": nr("بلنگ"),
  "nav.hardware": nr("ہارڈویئر"),
  "print.savedPrinterProblemTitle": nr("بل {number} محفوظ ہو گیا۔ پرنٹر میں مسئلہ ہے۔"),
  "print.retryAction": nr("دوبارہ پرنٹ کریں"),
  "print.reprintSuccess": nr("بل {number} کی رسید پرنٹر کو بھیج دی گئی۔"),
  "print.reprintFailed": nr(
    "بل {number} پرنٹ نہ ہو سکا۔ پرنٹر کیبل یا کاغذ چیک کر کے دوبارہ کوشش کریں۔",
  ),
  "hw.title": nr("ہارڈویئر تشخیص اور رسیدیں"),
  "hw.subtitle": nr(
    "رسید پرنٹر سیٹ کریں، بارکوڈ اسکینر اور کیش دراز ٹیسٹ کریں، اور مقامی پرنٹ قطار دیکھیں۔",
  ),
  "hw.printerSection": nr("رسید پرنٹر"),
  "hw.profileLabel": nr("پرنٹر ماڈل پروفائل"),
  "hw.transportLabel": nr("کنکشن"),
  "hw.paperWidthLabel": nr("کاغذ کی چوڑائی"),
  "hw.renderModeLabel": nr("پرنٹ طریقہ"),
  "hw.languageLabel": nr("رسید کی زبان"),
  "hw.deviceTargetLabel": nr("ڈیوائس پاتھ / آئی پی"),
  "hw.saveConfig": nr("ہارڈویئر سیٹنگز محفوظ کریں"),
  "hw.savedToast": nr("ہارڈویئر سیٹنگز محفوظ ہو گئیں۔"),
  "hw.testPrint": nr("ٹیسٹ پرنٹ"),
  "hw.testDrawer": nr("کیش دراز ٹیسٹ"),
  "hw.supportBundle": nr("تشخیصی بنڈل ایکسپورٹ کریں"),
  "hw.supportBundleHint": nr(
    "تشخیصی بنڈل میں صرف ڈیوائس اور ڈیٹابیس کی حالت شامل ہے، فروخت یا گاہک کا کوئی ڈیٹا نہیں۔",
  ),
  "hw.statusReady": nr("پرنٹر تیار ہے"),
  "hw.statusProblem": nr("پرنٹر میں مسئلہ"),
  "hw.scannerSection": nr("بارکوڈ اسکینر اور ترازو ٹیسٹ"),
  "hw.scannerPrompt": nr("رفتار اور سیٹنگ چیک کرنے کے لیے یہاں کوئی بارکوڈ اسکین کریں"),
  "hw.scannerResult": nr("حاصل شدہ: {code} ({source}، اوسط {ms} ملی سیکنڈ)"),
  "hw.scalePrompt": nr("ترازو کا EAN-13 بارکوڈ چیک کریں (20 وزن / 21 قیمت)"),
  "hw.scaleTestAction": nr("ترازو بارکوڈ چیک کریں"),
  "hw.queueSection": nr("مقامی پرنٹ قطار"),
  "hw.queueEmpty": nr("ابھی تک کوئی پرنٹ جاب موجود نہیں۔"),
  "hw.colDoc": nr("دستاویز"),
  "hw.colMode": nr("فارمیٹ"),
  "hw.colStatus": nr("حالت"),
  "hw.colAttempts": nr("کوششیں"),
  "hw.colError": nr("تفصیل"),
  "hw.colActions": nr("عمل"),
  "hw.previewSection": nr("تھرمل رسید کا پیش منظر"),
  "hw.previewEn": nr("انگریزی (LTR)"),
  "hw.previewUr": nr("اردو (RTL)"),
  "hw.previewBilingual": nr("دو لسانی"),
  "hw.drawerSuccess": nr("کیش دراز کھولنے کا سگنل بھیج دیا گیا۔"),
  "hw.testPrintSuccess": nr("ٹیسٹ رسید پرنٹ ہو گئی۔"),
  "hw.testPrintFailed": nr("ٹیسٹ پرنٹ ناکام رہا۔ کیبل یا کاغذ چیک کر کے دوبارہ کوشش کریں۔"),

  // Phase 1D Navigation, Users, Shifts, Reports, Backup & Restore
  "nav.shifts": nr("شفٹ"),
  "nav.reports": nr("رپورٹس"),
  "nav.users": nr("صارفین"),
  "nav.backup": nr("بیک اپ"),
  "nav.switchUser": nr("صارف بدلیں"),
  "auth.switchTitle": nr("کاؤنٹر صارف تبدیل کریں"),
  "auth.pinMode": nr("کاؤنٹر پن"),
  "auth.passwordMode": nr("پاس ورڈ لاگ ان"),
  "auth.loginLabel": nr("لاگ ان"),
  "auth.pinLabel": nr("پن کوڈ"),
  "auth.passwordLabel": nr("پاس ورڈ"),
  "auth.signInAction": nr("اکاؤنٹ تبدیل کریں"),
  "auth.switchedToast": nr("{name} کے طور پر لاگ ان ہو گیا۔"),
  "shifts.title": nr("شفٹ اور کیش کنٹرول"),
  "shifts.activeShift": nr("جاری شفٹ"),
  "shifts.noOpenShift": nr(
    "اس کاؤنٹر پر کوئی شفٹ کھلی نہیں ہے۔ بلنگ شروع کرنے کے لیے افتتاحی رقم کے ساتھ شفٹ کھولیں۔",
  ),
  "shifts.openingFloatLabel": nr("افتتاحی کیش (روپے)"),
  "shifts.openShiftAction": nr("شفٹ کھولیں"),
  "shifts.cashMovementTitle": nr("کیش اندر / باہر / سیف ڈراپ"),
  "shifts.blindCloseTitle": nr("شفٹ بند کریں (بلائنڈ کاؤنٹ)"),
  "shifts.blindCloseHint": nr(
    "نوٹوں اور سکوں کی گنتی درج کریں۔ متوقع کیش جمع کرانے سے پہلے مخفی رہے گا۔",
  ),
  "shifts.countedTotalLabel": nr("گنتی شدہ کل کیش"),
  "shifts.closeShiftAction": nr("گنتی جمع کریں اور شفٹ بند کریں"),
  "shifts.xReportAction": nr("ایکس رپورٹ دیکھیں"),
  "shifts.zReportsTitle": nr("ناقابلِ تبدیلی زیڈ رپورٹس"),
  "shifts.dayCloseTitle": nr("برانچ کاروباری دن بند کریں"),
  "shifts.closeDayAction": nr("کاروباری دن بند کریں"),
  "reports.title": nr("دکان کی رپورٹس اور ایکسپورٹ"),
  "reports.presetToday": nr("آج"),
  "reports.presetMonth": nr("یہ مہینہ"),
  "reports.fromLabel": nr("از تاریخ"),
  "reports.toLabel": nr("تا تاریخ"),
  "reports.runAction": nr("رپورٹ چلائیں"),
  "reports.exportCsv": nr("CSV ایکسپورٹ"),
  "reports.exportXlsx": nr("ایکسل ایکسپورٹ"),
  "reports.exportPdf": nr("PDF ایکسپورٹ"),
  "users.title": nr("صارفین، کردار اور اجازت نامے"),
  "users.rolesSection": nr("کردار اور واضح اجازت نامے"),
  "users.usersSection": nr("عملے کے اکاؤنٹس"),
  "users.auditSection": nr("ناقابلِ تبدیلی آڈٹ ریکارڈ"),
  "users.addRoleAction": nr("نیا کردار بنائیں"),
  "users.addUserAction": nr("نیا صارف بنائیں"),
  "users.savePermissions": nr("اجازت نامے محفوظ کریں"),
  "backup.title": nr("خفیہ بیک اپ، بحالی اور ڈیٹا ایکسپورٹ"),
  "backup.createNow": nr("ابھی خفیہ بیک اپ بنائیں"),
  "backup.fullExport": nr("مکمل دکان کا ڈیٹا ایکسپورٹ کریں (ZIP)"),
  "backup.fullExportHint": nr(
    "اس میں تمام CSV اور PDF رپورٹس شامل ہیں۔ لائسنس لاک ہونے کی صورت میں بھی دستیاب ہے۔",
  ),
  "backup.historyTitle": nr("خفیہ بیک اپ ریکارڈ (14 روزانہ / 8 ہفتہ وار)"),
  "backup.verifyDrill": nr("بحالی ٹیسٹ چلائیں"),
  "backup.restoreNotice": nr(
    "بحالی سے پہلے بیک اپ کی صحت چیک کی جاتی ہے اور موجودہ ڈیٹابیس کی حفاظتی کاپی محفوظ کی جاتی ہے۔",
  ),
};
