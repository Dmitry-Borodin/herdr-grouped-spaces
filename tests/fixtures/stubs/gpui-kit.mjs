// SPDX-License-Identifier: Apache-2.0
import { element } from "./env.mjs";
export class View {}
export const div = (...a) => element("div", ...a);
export const svg = (...a) => element("svg", ...a);
export const image = (...a) => element("image", ...a);
