"use strict";

// Canonical values shared by HQ contracts: stable digests, decimal arithmetic,
// safe CSV cells and strict Zod building blocks.

const crypto = require("node:crypto");
const { z } = require("zod");
const { Prisma } = require("../../generated/admin-client");

const Decimal = Prisma.Decimal;

function canonical(value) {
  if (value === null || value === undefined) return "null";
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (Decimal.isDecimal(value)) return JSON.stringify(value.toFixed());
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
const digest = (value) => crypto.createHash("sha256").update(canonical(value)).digest("hex");
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

// JSON-safe projection: decimals and bigints become strings, never floats.
function plain(value) {
  if (value === null || value === undefined) return value ?? null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (Decimal.isDecimal(value)) return value.toFixed();
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, plain(v)]));
  return value;
}

// Spreadsheet programs evaluate cells starting with these characters.
function csvCell(value) {
  let text = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(plain(value)) : String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
const csv = (columns, rows) => `${[columns, ...rows.map((row) => columns.map((c) => row[c]))].map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const TEXT_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const isZone = (zone) => {
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone: zone }));
  } catch {
    return false;
  }
};
const CURRENCIES = new Set(Intl.supportedValuesOf("currency"));
const currencyScale = (currency) => new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;

const label = (max = 160, min = 1) => z.string().overwrite((v) => v.normalize("NFC").trim()).min(min).max(max).refine((v) => !CONTROL.test(v), "Control characters are not allowed");
const text = (max = 4000, min = 0) => z.string().overwrite((v) => v.normalize("NFC").trim()).min(min).max(max).refine((v) => !TEXT_CONTROL.test(v), "Control characters are not allowed");

const t = {
  id: z.uuid(),
  legacyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  name: label(160),
  label,
  text,
  reason: text(1000, 10),
  description: text(4000),
  code: z.string().regex(/^[A-Z][A-Z0-9_-]{0,31}$/),
  slug: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
  key: z.string().regex(/^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/),
  reference: label(200),
  time: z.iso.datetime({ offset: false }).transform((v) => new Date(v)),
  date: z.iso.date(),
  zone: z.string().max(64).refine(isZone, "Unknown IANA time zone"),
  currency: z.string().regex(/^[A-Z]{3}$/).refine((v) => CURRENCIES.has(v), "Unknown ISO currency"),
  country: z.string().regex(/^[A-Z]{2}$/),
  money: z.string().regex(/^\d{1,14}(\.\d{1,6})?$/),
  percent: z.string().regex(/^\d{1,3}(\.\d{1,6})?$/).refine((v) => Number(v) > 0 && Number(v) <= 100, "Use a percentage above 0 and up to 100"),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  environment: z.enum(["STAGING", "PRODUCTION"]),
  ids: z.array(z.uuid()).max(50).refine((v) => new Set(v).size === v.length, "Values must be distinct"),
  bool: z.boolean(),
  flag: z.enum(["true", "false"]).transform((v) => v === "true"),
  int: (min, max) => z.number().int().min(min).max(max),
};
t.term = z.strictObject({ startsAt: t.time, endsAt: t.time.optional() }).refine((v) => !v.endsAt || v.endsAt > v.startsAt, "endsAt must be after startsAt");
t.boundedTerm = z.strictObject({ startsAt: t.time, endsAt: t.time }).refine((v) => v.endsAt > v.startsAt, "endsAt must be after startsAt");
t.ref = z.strictObject({ type: z.string().regex(/^[A-Z][A-Z_]{1,31}$/), id: t.id, version: z.number().int().min(1).optional() });
t.scope = z.strictObject({
  entityId: t.id, departmentId: t.id.optional(), unitId: t.id.optional(), productId: t.id.optional(), siteId: t.id.optional(),
  market: t.label(80).optional(), tenant: t.label(80).optional(), zone: t.label(80).optional(), organization: t.label(120).optional(),
  environment: t.environment, classification: z.enum(["INTERNAL", "CONFIDENTIAL", "RESTRICTED"]).optional(), purpose: t.label(200),
  resourceRef: t.ref.optional(), relation: z.enum(["SELF", "ASSIGNED", "UNIT", "DEPARTMENT", "ENTITY", "RESOURCE"]).optional(),
});

module.exports = { Decimal, canonical, digest, sha256, plain, csvCell, csv, currencyScale, isZone, t, z };
