// SPDX-License-Identifier: Apache-2.0
// Node module hooks: the mod's Herdr-provided imports resolve to recording stubs.
const STUBS = { herdr: "herdr.mjs", "gpui-kit": "gpui-kit.mjs", "gpui-base": "gpui-base.mjs" };
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(STUBS, specifier)) return { url: new URL(STUBS[specifier], import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
