"use strict";

// Only the HQ operations switch uses this staging policy.
function allowsDirectEnable(environment, productId) {
  return environment === "staging" && productId === "karryam";
}

module.exports = { allowsDirectEnable };
