"use strict";

// The setting versions that apply at one instant.
const inForce = (now) => ({ status: "PUBLISHED", validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] });

module.exports = { inForce };
