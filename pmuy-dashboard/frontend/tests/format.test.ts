// Formatting is part of the data contract: Indian grouping and units as the sources print them.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fmtAxis, fmtCompact, fmtDate, fmtDateDots, fmtNum, fmtPct, fmtRs, fmtSigned, fmtValue, fyEnding,
} from "../lib/format.ts";

test("Indian digit grouping, minus sign and missing values", () => {
  assert.equal(fmtNum(105717531), "10,57,17,531");
  assert.equal(fmtNum(999), "999");
  assert.equal(fmtNum(1000), "1,000");
  assert.equal(fmtNum(-123456.789, 2), "−1,23,456.79");
  assert.equal(fmtNum(null), "—");
  assert.equal(fmtNum(Number.NaN), "—");
});

test("compact lakh and crore", () => {
  assert.equal(fmtCompact(105717531), "10.57 crore");
  assert.equal(fmtCompact(2443000), "24.43 lakh");
  assert.equal(fmtCompact(25630), "25,630");
  assert.equal(fmtCompact(-2500000), "−25.00 lakh");
});

test("axis ticks never mix units of a different size", () => {
  assert.equal(fmtAxis(150000000), "15 Cr");
  assert.equal(fmtAxis(2500000), "25 L");
  assert.equal(fmtAxis(15000), "15,000");
  assert.equal(fmtAxis(9000), "9,000");
  assert.equal(fmtAxis(0), "0");
});

test("percentages, signed numbers and rupees", () => {
  assert.equal(fmtPct(12.345, 1, true), "+12.3%");
  assert.equal(fmtPct(-4.06, 1), "−4.1%");
  assert.equal(fmtSigned(1250), "+1,250");
  assert.equal(fmtSigned(-3), "−3");
  assert.equal(fmtRs(853), "₹853");
});

test("dates are formatted without time zones", () => {
  assert.equal(fmtDate("2026-10-01"), "1 Oct 2026");
  assert.equal(fmtDate("2016-05"), "May 2016");
  assert.equal(fmtDate("end-2023"), "end-2023");
  assert.equal(fmtDate(undefined), "—");
  assert.equal(fmtDateDots("2026-10-01"), "01.10.2026");
  assert.equal(fyEnding(2026), "FY 2025-26");
});

test("values follow their unit", () => {
  assert.equal(fmtValue(3.68, "refills/year"), "3.68");
  assert.equal(fmtValue(300, "Rs/cylinder"), "₹300");
  assert.equal(fmtValue(0.5, "%"), "0.50%");
  assert.equal(fmtValue(37.25, "%"), "37.3%");
  assert.equal(fmtValue(105717531, "connections", { compact: true }), "10.57 crore");
  assert.equal(fmtValue(105717531, "connections"), "10,57,17,531");
  assert.equal(fmtValue(null, "connections"), "—");
});
