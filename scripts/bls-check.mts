/**
 * The one runnable check on BLS parsing: `node scripts/bls-check.mts`.
 *
 * Same shape as `reads-check.mts` — no framework, the `@/` alias mapped by hand. What is
 * covered is what was silently wrong: BLS sends "-" for a month it never published
 * (October 2025), which used to become NaN and print "US CPI NaN%" in the brief. Now that
 * month is dropped, and every change is taken against the month it names, by date.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith("@/")) return next(pathToFileURL(resolve("src", spec.slice(2) + ".ts")).href, ctx);
    return next(spec, ctx);
  },
});

const { blsPoints } = await import("../src/lib/sources/macro.ts");

const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// 2025-01 .. 2026-10 at 100, 101, 102, ... with October 2025 unpublished and an annual M13 row; BLS sends newest first.
const rows = [];
for (let i = 0; i < 22; i++) {
  const y = 2025 + Math.floor(i / 12), m = i % 12;
  rows.push({ year: String(y), period: `M${String(m + 1).padStart(2, "0")}`, periodName: NAMES[m], value: y === 2025 && m === 9 ? "-" : String(100 + i) });
}
rows.push({ year: "2025", period: "M13", periodName: "Annual", value: "105" });
rows.reverse();

const pts = blsPoints(rows);
const at = (label: string) => pts.find((p) => p.label === label);

assert.equal(pts.length, 21, "the unpublished month and the annual row are dropped");
assert.ok(pts.every((p) => Number.isFinite(p.value)), "no NaN survives");
assert.ok(pts.every((p, i) => i === 0 || p.t > pts[i - 1].t), "sorted oldest first");
assert.equal(at("Oct 2025"), undefined);
assert.equal(at("Oct 2026")!.yoy, null, "a year-ago gap gives no year-on-year change, not NaN");
assert.equal(at("Nov 2025")!.mom, null, "a prior-month gap gives no monthly change");
assert.equal(at("Nov 2025")!.yoy, null, "no Nov 2024 in the data");
assert.ok(Math.abs(at("Sep 2026")!.yoy! - ((120 - 108) / 108) * 100) < 1e-9, "matched to Sep 2025 by date");
assert.ok(Math.abs(at("Dec 2025")!.mom! - ((111 - 110) / 110) * 100) < 1e-9);
assert.ok(Math.abs(at("Jan 2026")!.mom! - ((112 - 111) / 111) * 100) < 1e-9, "month-back crosses the year boundary");
assert.equal(blsPoints([{ year: "2026", period: "M01", periodName: "January", value: "" }]).length, 0, "an empty value is not zero");

console.log("bls-check: all assertions passed");
