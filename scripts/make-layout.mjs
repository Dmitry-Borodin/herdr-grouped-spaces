// SPDX-License-Identifier: Apache-2.0
// Build layouts/main-grouped.json from the pristine shipped main layout in base/<version>/:
// the `spaces` block shows the grouped-spaces mod instead of the shipped sheet-side's `spaces` part,
// and cloned_from records the source, as Herdr's own layout.clone does. Everything else stays as
// shipped.
//
//   node scripts/make-layout.mjs [--check] [version]   version: default the app in .herdr-version
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const OUTPUT = "layouts/main-grouped.json";
// The shipped mod whose `spaces` part grouped-spaces is a copy of.
export const SHIPPED_MOD = "sheet-side";

export function pinnedVersion() {
  const line = readFileSync(join(root, ".herdr-version"), "utf8").split("\n").find((l) => /^app\s/.test(l));
  if (!line) throw new Error(".herdr-version has no app line");
  return line.split(/\s+/)[1];
}

export function makeLayout(version) {
  const layout = JSON.parse(readFileSync(join(root, "base", version, "layouts/main.json"), "utf8"));
  let found = 0;
  const visit = (node) => {
    if (node?.id === "spaces") {
      if (node.content?.mod !== SHIPPED_MOD || JSON.stringify(node.content?.props) !== '{"part":"spaces"}') {
        throw new Error(`base ${version}: node "spaces" does not show the ${SHIPPED_MOD} mod's spaces part (props {"part":"spaces"})`);
      }
      node.content.mod = "grouped-spaces";
      // Without props: Herdr keys a mod's store by its name and props, and main-grouped's block had
      // none before Herdr 0.1.19, so folds and reconnects saved then stay. The mod draws the
      // spaces part when props has no part.
      delete node.content.props;
      found++;
    }
    for (const child of node?.children ?? []) visit(child);
  };
  visit(layout);
  if (found !== 1) throw new Error(`base ${version}: expected one node "spaces", found ${found}`);
  const { id, ...rest } = layout;
  return JSON.stringify({ id, cloned_from: { name: "main", version }, ...rest }, null, 2) + "\n";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const check = args[0] === "--check";
  if (check) args.shift();
  const text = makeLayout(args[0] ?? pinnedVersion());
  const path = join(root, OUTPUT);
  if (check) {
    let current = null;
    try { current = readFileSync(path, "utf8"); } catch {}
    if (current !== text) {
      console.error(`${OUTPUT} is not what scripts/make-layout.mjs builds; run node scripts/make-layout.mjs`);
      process.exit(1);
    }
  } else {
    writeFileSync(path, text);
    console.log(`wrote ${OUTPUT}`);
  }
}
