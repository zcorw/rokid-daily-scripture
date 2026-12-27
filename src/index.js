import { handleBibleRequest } from './bible.js';
import { handleDocHubProxyRequest } from './dochub-proxy.js';

/** Strict, timezone-independent proleptic Gregorian date validation. */
export function isIsoDate(value) {
  if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "*",
      ...extraHeaders,
    },
  });
}

function failure(status, code, message, date, extraHeaders) {
  const body = { error: { code, message } };
  if (date !== undefined) body.date = date;
  return json(body, status, extraHeaders);
}

const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = (value) => typeof value === "string" && value.trim().length > 0;

/** Validate the response boundary without altering original language or text. */
export const isSupportedLanguage = (language) => language === 'ja' || language === 'zh-CN';

export function validRecord(record, date, language = record?.language) {
  return object(record)
    && record.schema_version === 1
    && record.date === date
    && isSupportedLanguage(record.language) && record.language === language
    && nonempty(record.date_label)
    && object(record.scripture)
    && nonempty(record.scripture.text)
    && nonempty(record.scripture.reference)
    && (record.scripture.reference_note === undefined || typeof record.scripture.reference_note === 'string')
    && object(record.commentary)
    && Array.isArray(record.commentary.paragraphs)
    && record.commentary.paragraphs.length > 0
    && record.commentary.paragraphs.every((paragraph) => object(paragraph)
      && nonempty(paragraph.text) && nonempty(paragraph.xhtml))
    && object(record.source);
}

/** Version 2 stores source-language records beneath an unchanged ISO date key. */
export function validLocalizedRecord(record, date) {
  if (record?.schema_version === 1) return validRecord(record, date);
  return object(record) && record.schema_version === 2 && record.date === date
    && object(record.locales) && Object.keys(record.locales).length > 0
    && Object.entries(record.locales).every(([language, value]) =>
      isSupportedLanguage(language) && validRecord(value, date, language));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/bible/')) return handleBibleRequest(request, env);
    if (url.pathname.startsWith('/dochub/')) return handleDocHubProxyRequest(request, env);
    if (url.pathname !== "/") {
      return failure(404, "NOT_FOUND", "Route not found.");
    }
    if (request.method !== "GET") {
      return failure(405, "METHOD_NOT_ALLOWED", "Use GET.", undefined, { Allow: "GET" });
    }

    const values = url.searchParams.getAll("date");
    if (values.length !== 1 || !isIsoDate(values[0])) {
      return failure(400, "INVALID_DATE", "Provide exactly one valid YYYY-MM-DD date (year 0001–9999).");
    }
    const date = values[0];
    const languages = url.searchParams.getAll('lang');
    if (languages.length > 1 || (languages.length === 1 && !isSupportedLanguage(languages[0]))) {
      return failure(400, 'INVALID_LANGUAGE', 'Use exactly one lang=ja or lang=zh-CN, or omit lang for Japanese.', date);
    }
    const language = languages[0] || 'ja';
    if (!env?.SCRIPTURE_KV || typeof env.SCRIPTURE_KV.get !== "function") {
      return failure(503, "KV_UNAVAILABLE", "Daily scripture storage is unavailable.", date);
    }

    let raw;
    try {
      raw = await env.SCRIPTURE_KV.get(date, { type: "text" });
    } catch {
      return failure(503, "KV_READ_FAILED", "Daily scripture storage could not be read.", date);
    }
    if (raw === null) {
      return failure(404, "NO_DATA", "No daily scripture is available for this date.", date);
    }

    let record;
    try {
      if (typeof raw !== "string") throw new TypeError("Unexpected KV value type");
      record = JSON.parse(raw);
    } catch {
      return failure(502, "INVALID_DATA", "Stored daily scripture data is invalid.", date);
    }
    if (!validLocalizedRecord(record, date)) {
      return failure(502, "INVALID_DATA", "Stored daily scripture data is invalid.", date);
    }
    const localized = record.schema_version === 2 ? record.locales[language] :
      (record.language === language ? record : undefined);
    if (!localized) return failure(404, 'NO_LANGUAGE', 'This date is not available in the requested language.', date);
    return json(localized);
  },
};
