// SPDX-License-Identifier: Apache-2.0
// JavaScript source with its comments blanked out, for the least-privilege counts in lint.mjs.
// A small lexer: strings, template literals (with nested ${...}), regular expression literals and
// comments. Blanked comments keep their line breaks, so positions and line numbers stay. Strings,
// template text and regular expressions are kept: a name there still counts, as before.
//
// codeOnly(text) -> { code, problems }. A problem (an unterminated string, template, regular
// expression or comment) means the lexer may have misread the file; lint.mjs then fails rather
// than trust the result, and it also syntax-checks the blanked code with `node --check`.

// After these keywords a "/" starts a regular expression; after any other word it divides.
const BEFORE_REGEX = new Set([
  "return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do",
  "else", "yield", "await",
]);

export function codeOnly(text) {
  const out = [];
  const problems = [];
  // Open template literals and the brace depth inside each one's current ${...}.
  const templates = [];
  // Whether a "/" here starts a regular expression: true after an operator or an opening bracket,
  // false after a value (a name, number, string, closing bracket).
  let regexOk = true;
  let i = 0;
  const n = text.length;
  const blank = (from, to) => out.push(text.slice(from, to).replace(/[^\n]/g, " "));
  const line = (at) => text.slice(0, at).split("\n").length;

  // Template text from i (just after ` or }) to the closing ` or the next ${.
  const templateText = () => {
    const start = i;
    while (i < n) {
      const c = text[i];
      if (c === "\\") { i += 2; continue; }
      if (c === "`") { i++; out.push(text.slice(start, i)); templates.pop(); regexOk = false; return; }
      if (c === "$" && text[i + 1] === "{") { i += 2; out.push(text.slice(start, i)); templates[templates.length - 1] = 0; regexOk = true; return; }
      i++;
    }
    out.push(text.slice(start));
    problems.push(`unterminated template literal from line ${line(start)}`);
  };

  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) {
        problems.push(`unterminated comment from line ${line(i)}`);
        blank(i, n);
        i = n;
        continue;
      }
      blank(i, end + 2);
      i = end + 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const start = i++;
      while (i < n && text[i] !== c && text[i] !== "\n") i += text[i] === "\\" ? 2 : 1;
      if (text[i] !== c) problems.push(`unterminated string from line ${line(start)}`);
      i = Math.min(i + 1, n);
      out.push(text.slice(start, i));
      regexOk = false;
      continue;
    }
    if (c === "`") {
      out.push(c);
      i++;
      templates.push(null);
      templateText();
      continue;
    }
    if (c === "/" && regexOk) {
      const start = i++;
      let inClass = false;
      while (i < n && text[i] !== "\n") {
        const r = text[i];
        if (r === "\\") { i += 2; continue; }
        if (r === "[") inClass = true;
        else if (r === "]") inClass = false;
        else if (r === "/" && !inClass) break;
        i++;
      }
      if (text[i] !== "/") problems.push(`unterminated regular expression from line ${line(start)}`);
      i = Math.min(i + 1, n);
      while (i < n && /[A-Za-z]/.test(text[i])) i++; // flags
      out.push(text.slice(start, i));
      regexOk = false;
      continue;
    }
    if (templates.length && templates[templates.length - 1] !== null) {
      if (c === "{") templates[templates.length - 1]++;
      else if (c === "}") {
        if (templates[templates.length - 1] === 0) {
          out.push(c);
          i++;
          templates[templates.length - 1] = null;
          templateText();
          continue;
        }
        templates[templates.length - 1]--;
      }
    }
    if (/[\w$]/.test(c)) {
      // A name or keyword, or a number (with its dot, exponent and suffix).
      const start = i;
      const pattern = /\d/.test(c) ? /[\w$.]/ : /[\w$]/;
      while (i < n && pattern.test(text[i])) i++;
      const word = text.slice(start, i);
      out.push(word);
      regexOk = BEFORE_REGEX.has(word);
      continue;
    }
    if (/\s/.test(c)) { out.push(c); i++; continue; }
    out.push(c);
    i++;
    regexOk = !(c === ")" || c === "]" || c === "}");
  }
  return { code: out.join(""), problems };
}
