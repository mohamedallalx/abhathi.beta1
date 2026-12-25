"use strict";

const fs = require("node:fs");
const { withPaymentStateLock } = require("../server");

const marker = process.argv[2];
const holdMs = Number(process.argv[3]) || 500;

withPaymentStateLock(() => {
  fs.writeFileSync(marker, String(process.pid), { flag: "wx" });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, holdMs);
}).then(() => process.exit(0), error => {
  process.stderr.write((error && error.stack) || String(error));
  process.exit(1);
});
