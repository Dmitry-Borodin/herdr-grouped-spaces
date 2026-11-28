// SPDX-License-Identifier: Apache-2.0
import { element } from "./env.mjs";
export const v_flex = (...a) => element("v_flex", ...a);
export const h_flex = (...a) => element("h_flex", ...a);
export const ScrollHandle = { new: () => ({ calls: [], scroll_to_item(i) { this.calls.push(i); } }) };
