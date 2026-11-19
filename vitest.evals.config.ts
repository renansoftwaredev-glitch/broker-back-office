import { defineConfig } from "vitest/config";
import unit from "./vitest.config.ts";

// Phase 3 Task 27a (spec §17.3, §17.4): the eval sets in replay mode, `npm run eval:grants`. The unit config's aliases and its env block (every
// provider pointed at a port where nothing listens) are reused as they are; only the files differ. No eval calls the model or a paid API.
export default defineConfig({
  ...unit,
  test: { ...unit.test, include: ["tests/grants/evals/**/*.test.ts"] },
});
