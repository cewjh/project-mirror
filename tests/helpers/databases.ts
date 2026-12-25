import { join } from "node:path";
import { buildSeeds, readSource } from "../../scripts/build-seed.ts";
import { loadDatabase, root } from "../data/load.ts";

export function loadDatabases() {
  const seeds = buildSeeds(readSource(join(root, "data/source")));
  return {
    company: loadDatabase("company", seeds.company),
    finance: loadDatabase("finance", seeds.finance),
  };
}
