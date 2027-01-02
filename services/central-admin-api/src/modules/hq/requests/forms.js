"use strict";

// Validated request forms. A form is data, but only these field kinds and
// limits exist, so a designed template can never introduce executable content.

const { z, t } = require("../../../shared/hq/values");

const KINDS = {
  text: (f) => t.text(Math.min(f.max || 1000, 2000), f.min || 0), label: (f) => t.label(Math.min(f.max || 160, 300)), money: () => t.money, currency: () => t.currency,
  date: () => t.date, time: () => t.time.pipe(z.date()).transform((v) => v.toISOString()), id: () => t.id, legacyId: () => t.legacyId, ids: () => t.ids, int: (f) => t.int(f.min ?? 0, f.max ?? 1_000_000),
  bool: () => z.boolean(), enum: (f) => z.enum(f.values), labels: (f) => z.array(t.label(160)).min(f.min || 0).max(50), ref: () => t.ref, digest: () => t.digest, actions: () => z.array(z.string().regex(/^[a-z]+(\.[a-z]+)+$/)).min(1).max(50),
  object: () => z.record(z.string().max(80), z.any()).refine((v) => JSON.stringify(v).length <= 6000, "Too large"),
};

const fieldSpec = z.strictObject({
  kind: z.enum(Object.keys(KINDS)), required: z.boolean().optional(), label: t.label(120).optional(), min: z.number().int().optional(), max: z.number().int().optional(),
  values: z.array(z.string().regex(/^[A-Z0-9_]{1,40}$/)).min(1).max(50).optional(), personal: z.boolean().optional(),
}).refine((f) => f.kind !== "enum" || f.values, "Enum fields need values");
const formSpec = z.strictObject({ fields: z.record(z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/), fieldSpec).refine((v) => Object.keys(v).length >= 1 && Object.keys(v).length <= 40, "Use 1 to 40 fields"), evidenceRequired: z.boolean().optional(), rules: z.array(z.enum(["endsAfterStarts", "commitment"])).max(5).optional() });

function compileForm(form) {
  const shape = Object.fromEntries(Object.entries(form.fields).map(([name, f]) => [name, f.required ? KINDS[f.kind](f) : KINDS[f.kind](f).optional()]));
  return z.strictObject(shape);
}
// Drafts may be incomplete but never malformed.
const draftForm = (form) => compileForm(form).partial();

const policySteps = z.array(z.strictObject({
  stage: z.number().int().min(1).max(10), label: t.label(80), slots: z.number().int().min(1).max(9), quorum: z.number().int().min(1).max(9),
  mandatory: z.boolean(), requiredAction: z.string().regex(/^(@controlled|[a-z]+(\.[a-z]+)+)$/), officeId: t.id.optional(), dueMinutes: z.number().int().min(15).max(60 * 24 * 60),
})).min(1).max(10).superRefine((steps, ctx) => {
  const stages = steps.map((s) => s.stage);
  if (new Set(stages).size !== stages.length || Math.max(...stages) !== steps.length) ctx.addIssue({ code: "custom", message: "Stages must run 1..n without gaps or repeats" });
  for (const s of steps) if (s.quorum > s.slots) ctx.addIssue({ code: "custom", message: "A quorum cannot exceed its reviewer slots" });
  if (!steps.some((s) => s.mandatory)) ctx.addIssue({ code: "custom", message: "At least one mandatory stage is required" });
});

module.exports = { formSpec, compileForm, draftForm, policySteps };
