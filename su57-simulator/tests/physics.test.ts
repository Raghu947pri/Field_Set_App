/**
 * Physics validation suite. Each check is defined in src/validation/physicsChecks.ts and is
 * also shown, with its numbers, in the in-app Validation panel.
 */
import { describe, expect, test } from 'vitest';
import { PHYSICS_CHECKS } from '../src/validation/physicsChecks';

describe('flight-dynamics validation', () => {
  for (const c of PHYSICS_CHECKS) {
    test(c.title, () => {
      const r = c.run();
      if (!r.passed) console.log(JSON.stringify(r, null, 1));
      expect(r.passed, r.summary).toBe(true);
    });
  }
});
