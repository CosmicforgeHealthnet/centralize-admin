"use strict";

// Karryam scope for referral campaign commands and reads. Karryam Admin
// accepts one exact market/organization/zone/tenant (its enrolled Bridge
// scope); without all four, drafting still works and pushes/live reads answer
// 503 KARRYAM_REFERRAL_SCOPE_NOT_CONFIGURED.
//
//   KARRYAM_REFERRAL_SCOPE_MARKET / _ORGANIZATION / _ZONE / _TENANT
//   KARRYAM_REFERRAL_PROGRAMME_ID   referral programme subject (default karryam)
//   KARRYAM_REFERRAL_READ_PURPOSE   read purpose (default marketing_referral)

const SCOPE_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const PROGRAMME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const PURPOSE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

function loadReferralCampaignConfig(env = process.env) {
  const values = ["MARKET", "ORGANIZATION", "ZONE", "TENANT"].map((k) => String(env[`KARRYAM_REFERRAL_SCOPE_${k}`] || "").trim());
  const scope = values.every((v) => SCOPE_VALUE.test(v)) ? { market: values[0], organization: values[1], zone: values[2], tenant: values[3] } : null;
  const programmeId = String(env.KARRYAM_REFERRAL_PROGRAMME_ID || "karryam").trim();
  const purpose = String(env.KARRYAM_REFERRAL_READ_PURPOSE || "marketing_referral").trim();
  return {
    scope,
    programmeId: PROGRAMME.test(programmeId) ? programmeId : "karryam",
    purpose: PURPOSE.test(purpose) ? purpose : "marketing_referral",
  };
}

module.exports = { loadReferralCampaignConfig };
