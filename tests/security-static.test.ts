import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("SEC-303: transaction rendering does not use dangerouslySetInnerHTML", () => {
  const p = path.join(process.cwd(), "components", "TransactionList.tsx");
  const src = fs.readFileSync(p, "utf8");
  assert.equal(src.includes("dangerouslySetInnerHTML"), false);
});
