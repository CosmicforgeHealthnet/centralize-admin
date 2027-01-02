"use strict";

// One truthful projection of a payslip, shared by HR lists, detail, reports
// and the employee's own view. A recorded PAID flag is a record, not proof:
// paymentState is CONFIRMED only with matching verified evidence.

const { Prisma } = require("../../../generated/admin-client");

const Decimal = Prisma.Decimal;
const PAYROLL_SELECT = { id: true, adminUserId: true, month: true, year: true, status: true, grossPay: true, netPay: true, totalDeductions: true };
const PAYSLIP_INCLUDE = { payrollRecord: { select: PAYROLL_SELECT } };
const text = (value) => new Decimal(value ?? 0).toFixed(2);

// Latest evidence per payslip, or null while the HQ tables are not installed.
// "Not installed" and "no evidence" both read as UNKNOWN, never as paid.
async function loadPayEvidence(client, payslipIds) {
  const byPayslip = new Map();
  if (!payslipIds.length || !client.hqPayEvidence) return byPayslip;
  let rows;
  try {
    rows = await client.hqPayEvidence.findMany({ where: { payslipId: { in: payslipIds } }, orderBy: [{ recordedAt: "asc" }, { evidenceVersion: "asc" }] });
  } catch (error) {
    if (error?.code === "P2021") return byPayslip;
    throw error;
  }
  const superseded = new Set(rows.map((r) => r.supersedesId).filter(Boolean));
  for (const row of rows) if (!superseded.has(row.id)) byPayslip.set(row.payslipId, [...(byPayslip.get(row.payslipId) || []), row]);
  return byPayslip;
}

function paymentOf(payslip, evidence, recorded) {
  const reasons = [];
  const net = new Decimal(payslip.netPay ?? 0);
  const own = evidence.filter((e) => e.adminUserId === payslip.adminUserId && (!e.payrollRecordId || e.payrollRecordId === payslip.payrollRecordId));
  if (own.length !== evidence.length) reasons.push("EVIDENCE_EMPLOYEE_MISMATCH");
  const matches = own.filter((e) => e.result === "CONFIRMED" && e.verifiedBy && e.verifiedAt && e.currency && e.amount && new Decimal(e.amount).equals(net));
  if (own.some((e) => e.result === "CONFIRMED") && !matches.length) reasons.push("EVIDENCE_AMOUNT_MISMATCH");
  const has = (result) => own.some((e) => e.result === result);
  const currencies = [...new Set(own.map((e) => e.currency).filter(Boolean))];
  if (currencies.length > 1) reasons.push("EVIDENCE_CURRENCY_CONFLICT");
  let state = "UNKNOWN";
  if (has("DISPUTED") || (has("REVERSED") && matches.length) || currencies.length > 1) state = "DISPUTED";
  else if (has("REVERSED")) state = "REVERSED";
  else if (matches.length && !reasons.length) state = "CONFIRMED";
  else if (has("PENDING") || recorded === "PENDING") state = "PENDING";
  if (recorded === "PAID" && state === "UNKNOWN") reasons.push("RECORDED_PAID_WITHOUT_EVIDENCE");
  if (recorded === "PENDING" && state === "CONFIRMED") reasons.push("RECORD_NOT_UPDATED");
  return { state, reasons, currency: currencies.length === 1 ? currencies[0] : null, verifiedAt: state === "CONFIRMED" ? matches[matches.length - 1].verifiedAt : null, contradiction: reasons.some((r) => /MISMATCH|CONFLICT/.test(r)) || state === "DISPUTED" };
}

function projectPayslip(payslip, evidence = []) {
  const linked = payslip.payrollRecord || null;
  const consistentLink = linked && linked.adminUserId === payslip.adminUserId && linked.month === payslip.month && linked.year === payslip.year;
  const recordedStatus = consistentLink ? linked.status : null;
  const gross = new Decimal(payslip.basicSalary ?? 0).plus(payslip.allowance ?? 0).plus(payslip.bonus ?? 0);
  const deductions = gross.minus(payslip.netPay ?? 0);
  const payment = paymentOf(payslip, evidence, recordedStatus);
  const issues = [...payment.reasons];
  if (!linked) issues.push("NO_PAYROLL_RECORD");
  else if (!consistentLink) issues.push("PAYROLL_RECORD_MISMATCH");
  else if (!new Decimal(linked.netPay).equals(payslip.netPay ?? 0) || !new Decimal(linked.grossPay).equals(gross)) issues.push("PAYROLL_AMOUNT_MISMATCH");
  if (deductions.isNegative()) issues.push("NET_EXCEEDS_GROSS");
  return {
    recordedStatus, paymentState: payment.state, currency: payment.currency, grossPay: text(gross), deductionsTotal: text(deductions.isNegative() ? 0 : deductions), netPayAmount: text(payslip.netPay),
    verifiedAt: payment.verifiedAt ? payment.verifiedAt.toISOString() : null, consistent: !issues.some((i) => /MISMATCH|CONFLICT|EXCEEDS/.test(i)), issues,
    contradiction: payment.contradiction || issues.some((i) => ["PAYROLL_RECORD_MISMATCH", "PAYROLL_AMOUNT_MISMATCH", "NET_EXCEEDS_GROSS"].includes(i)),
  };
}

// A payroll record is confirmed only through a confirmed payslip of its own.
function projectPayroll(record, evidence = new Map()) {
  const views = (record.payslips || []).map((p) => projectPayslip({ ...p, payrollRecord: record }, evidence.get(p.id)));
  const confirmed = views.find((v) => v.paymentState === "CONFIRMED" && v.consistent);
  const other = ["DISPUTED", "REVERSED"].map((state) => views.find((v) => v.paymentState === state)).find(Boolean);
  const view = other || confirmed;
  const paymentState = view?.paymentState || (record.status === "PENDING" ? "PENDING" : "UNKNOWN");
  return { recordedStatus: record.status, paymentState, currency: view?.currency || null, verifiedAt: view?.verifiedAt || null };
}

// What an older client may print as the status: PAID only when proven.
const safeStatus = ({ paymentState }) => (paymentState === "CONFIRMED" ? "PAID" : paymentState);

module.exports = { projectPayslip, projectPayroll, safeStatus, loadPayEvidence, PAYSLIP_INCLUDE, PAYROLL_INCLUDE: { payslips: true } };
