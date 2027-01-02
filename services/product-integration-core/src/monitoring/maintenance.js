"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Display only. The report never controls authorizations or service state.
function readMaintenance(row, now) {
  if (row.environment !== "staging" || !/^[a-z][a-z0-9_-]{0,62}$/.test(row.product_id)) return null;
  let fd;
  try {
    fd = fs.openSync(path.join("/run/cosmicforge/pic", "maintenance-" + row.product_id + ".json"),
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== 0 || (st.mode & 0o027) !== 0 || st.size > 1024) return null;
    return parseReport(JSON.parse(fs.readFileSync(fd, "utf8")), row, now);
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function parseReport(report, row, now) {
  const { environment, product, observed, renewal, worker, certificate_expires_at } = report;
  if (environment !== row.environment || product !== row.product_id || !Number.isSafeInteger(observed) ||
      observed * 1000 > now || now - observed * 1000 > 900000 ||
      !["SCHEDULED","PENDING","FAILED","UNCONFIGURED"].includes(renewal) ||
      !["held","unchanged","disabled","recovered","failed"].includes(worker)) return null;
  return { renewal, worker, observed_at: new Date(observed * 1000).toISOString(),
    certificate_expires_at: typeof certificate_expires_at === "string" && Number.isFinite(Date.parse(certificate_expires_at))
      ? new Date(certificate_expires_at).toISOString() : null };
}

module.exports = { readMaintenance, parseReport };
