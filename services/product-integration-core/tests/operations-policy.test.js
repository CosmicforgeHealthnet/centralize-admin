"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { allowsDirectEnable } = require("../src/config/operations");

test("direct operations enable is limited to the designated staging product", () => {
  assert.equal(allowsDirectEnable("staging", "karryam"), true);
  for (const environment of ["production", "test", "development", undefined]) {
    assert.equal(allowsDirectEnable(environment, "karryam"), false);
  }
  for (const product of ["other", "karryam-demo", undefined]) {
    assert.equal(allowsDirectEnable("staging", product), false);
  }
});
