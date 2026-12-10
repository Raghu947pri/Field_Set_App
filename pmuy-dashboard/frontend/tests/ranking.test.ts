// The ranking and composite formulas printed on the methodology page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classOf, composite, quantileBreaks, rank } from "../lib/ranking.ts";

test("competition ranking: ties share a rank, the next rank is skipped", () => {
  const r = rank([
    { code: "A", value: 5 }, { code: "B", value: 9 }, { code: "C", value: 5 }, { code: "D", value: 1 },
    { code: "E", value: null },
  ], "up");
  assert.deepEqual(r.map((x) => [x.code, x.rank]), [["A", 2], ["B", 1], ["C", 2], ["D", 4], ["E", null]]);
  assert.ok(r.every((x) => x.of === 4));
});

test("for a 'down' indicator the lowest value ranks first", () => {
  const r = rank([{ code: "A", value: 30 }, { code: "B", value: 10 }], "down");
  assert.deepEqual(r.map((x) => x.rank), [2, 1]);
});

test("composite = sum(w * min-max score) / sum(w) * 100", () => {
  const values = {
    A: { x: 0, y: 10 },
    B: { x: 10, y: 0 },
    C: { x: 5, y: 5 },
  };
  const rows = composite(values, [
    { id: "x", weight: 3, direction: "up" },
    { id: "y", weight: 1, direction: "down" },
  ]);
  const score = Object.fromEntries(rows.map((r) => [r.code, r.score]));
  assert.equal(score.A, 0);                      // worst on both
  assert.equal(score.B, 100);                    // best on both
  assert.equal(score.C, 50);
  assert.deepEqual(rows.find((r) => r.code === "C")!.parts, { x: 0.5, y: 0.5 });
});

test("a State missing a component gets no score: nothing is imputed", () => {
  const rows = composite({ A: { x: 1, y: null }, B: { x: 2, y: 3 } },
    [{ id: "x", weight: 1, direction: "up" }, { id: "y", weight: 1, direction: "up" }]);
  const a = rows.find((r) => r.code === "A")!;
  assert.equal(a.score, null);
  assert.deepEqual(a.missing, ["y"]);
});

test("zero-weight components are ignored", () => {
  const rows = composite({ A: { x: 1, y: null }, B: { x: 3, y: 2 } },
    [{ id: "x", weight: 1, direction: "up" }, { id: "y", weight: 0, direction: "up" }]);
  assert.deepEqual(rows.map((r) => r.score), [0, 100]);
});

test("quantile breaks and classes", () => {
  const breaks = quantileBreaks([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5);
  assert.equal(breaks.length, 4);
  assert.ok(breaks.every((b, i) => i === 0 || b > breaks[i - 1]));
  assert.equal(classOf(1, breaks), 0);
  assert.equal(classOf(10, breaks), 4);
  assert.deepEqual(quantileBreaks([7], 5), []);
});
