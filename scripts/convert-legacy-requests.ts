// Moves days off from January 1, 2027 that were agreed under the old rules (paid back with
// make-up hours) onto the 2027 PTO policy.
//
//   bun scripts/convert-legacy-requests.ts                 report only, changes nothing
//   bun scripts/convert-legacy-requests.ts --apply         converts the requests marked READY
//
// Requests that can't be paid for are never converted: they are listed so the policy owner can
// decide. Run sql/2026-12-18-pto-only-policy.sql before --apply.
import { describePlan } from "../src/lib/policy-conversion";

const apply = process.argv.includes("--apply");
const actor = process.argv.find((arg) => arg.startsWith("--actor="))?.slice("--actor=".length) || "policy-conversion";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const { applyLegacyConversion, planLegacyConversion } = await import("../src/lib/app-data");
const plans = apply ? await applyLegacyConversion(actor) : await planLegacyConversion();
const ready = plans.filter((plan) => plan.outcome === "ready");
const short = plans.filter((plan) => plan.outcome === "short");

console.log(`${plans.length} request(s) under the old rules with a day off from January 1, 2027.`);
console.log(`\n${apply ? "Converted" : "Ready to convert"}: ${ready.length}`);
for (const plan of ready) console.log(`  - ${describePlan(plan)}`);
console.log(`\nNot enough hours, left as they are: ${short.length}`);
for (const plan of short) console.log(`  - ${describePlan(plan)}`);
if (!apply) console.log("\nNothing was changed. Add --apply to convert the ready ones.");
process.exit(0);
