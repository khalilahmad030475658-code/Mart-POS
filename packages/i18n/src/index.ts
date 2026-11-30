/**
 * @mart-pos/i18n — Bilingual English (LTR) & Urdu (RTL) ICU catalogs & formatting helpers
 * (Blueprint 7.8 & Appendix E).
 *
 * Invariants:
 * - Zero direct Date() usage: pure Gregorian/Asia-Karachi string arithmetic.
 * - Every UI string originates from ICU catalogs (no concatenated sentences).
 * - Every machine-drafted Urdu entry is marked needs-review until native speaker sign-off.
 */
import { IntlMessageFormat } from "intl-messageformat";
import { EN_CATALOG, type MessageKey } from "./catalog-en.js";
import { UR_CATALOG, type UrduCatalogEntry } from "./catalog-ur.js";

export { EN_CATALOG, UR_CATALOG, type MessageKey, type UrduCatalogEntry };

export type LocaleCode = "en" | "ur";
export type TextDirection = "ltr" | "rtl";
export type HourFormat = "12h" | "24h";
export type MessageValues = Readonly<Record<string, string | number>>;
export type Translator = (key: MessageKey, values?: MessageValues) => string;

const PKT_OFFSET_HOURS = 5;

export function getLocaleDirection(locale: LocaleCode): TextDirection {
  return locale === "ur" ? "rtl" : "ltr";
}

export function createTranslator(locale: LocaleCode): Translator {
  const cache = new Map<MessageKey, IntlMessageFormat>();
  const rawTable = locale === "ur" ? UR_CATALOG : EN_CATALOG;

  return (key: MessageKey, values?: MessageValues): string => {
    const rawMessage =
      locale === "ur"
        ? (rawTable as typeof UR_CATALOG)[key].message
        : (rawTable as typeof EN_CATALOG)[key];
    // Fast path for static labels with zero ICU placeholders (no AST/formatter allocation)
    if (!values && !rawMessage.includes("{")) {
      return rawMessage;
    }
    let formatter = cache.get(key);
    if (!formatter) {
      formatter = new IntlMessageFormat(rawMessage, locale === "ur" ? "ur-PK" : "en-PK");
      cache.set(key, formatter);
    }
    const formatted = formatter.format(values);
    return Array.isArray(formatted) ? formatted.map(String).join("") : String(formatted);
  };
}

/**
 * Formats an ISO Gregorian business date ("YYYY-MM-DD") into Blueprint 7.8 default "DD/MM/YYYY".
 */
export function formatBusinessDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const [, year, month, day] = match;
  return `${day}/${month}/${year}`;
}

/**
 * Formats a UTC ISO timestamp into Asia/Karachi (UTC+05:00, no DST) local HH:MM time
 * without calling new Date() (AGENTS.md Rule 5).
 */
export function formatShiftTime(utcIso: string, hourFormat: HourFormat = "24h"): string {
  const match = /T(\d{2}):(\d{2})/.exec(utcIso);
  if (!match) return utcIso;
  const utcHour = Number.parseInt(match[1] ?? "0", 10);
  const minute = match[2] ?? "00";
  const pktHour24 = (utcHour + PKT_OFFSET_HOURS) % 24;

  if (hourFormat === "24h") {
    return `${String(pktHour24).padStart(2, "0")}:${minute}`;
  }
  const period = pktHour24 >= 12 ? "PM" : "AM";
  const hour12 = pktHour24 % 12 === 0 ? 12 : pktHour24 % 12;
  return `${String(hour12).padStart(2, "0")}:${minute} ${period}`;
}
