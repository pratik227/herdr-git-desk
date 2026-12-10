// PyCharm-style syntax colours for diff rows, which are drawn as text rather than in an editor.
// A small line lexer: keywords, strings (with triple-quote state carried across lines), numbers, comments,
// decorators, def/class names, self/this, builtins and keyword arguments. Darcula and IntelliJ Light colours.
// Kept identical in mods/pycharm and mods/changes-ide (a mod can't import another mod's files).
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

const PY_KW = new Set("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case".split(" "));
const PY_BUILTIN = new Set("print len range str int float bool list dict set tuple object type isinstance issubclass super open enumerate zip map filter sorted reversed min max sum any all abs round getattr setattr hasattr Exception ValueError KeyError TypeError IndexError RuntimeError".split(" "));
const JS_KW = new Set("break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return super switch throw try typeof var void while with yield async await of static get set from as interface type enum implements private public protected readonly".split(" "));
const JS_CONST = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"]);
const SH_KW = new Set("if then else elif fi for while do done case esac in function return local export echo exit".split(" "));
const SQL_KW = new Set("select from where and or not insert into values update set delete create table drop alter join left right inner outer on group by order having limit as distinct union all null is in like between case when then else end".split(" "));

export function langOf(path = "") {
  const ext = path.split(".").pop().toLowerCase();
  if (ext === "py" || ext === "pyi") return "py";
  if (["js", "mjs", "cjs", "jsx", "ts", "tsx", "vue", "json"].includes(ext)) return "js";
  if (["sh", "bash", "zsh"].includes(ext)) return "sh";
  if (ext === "sql") return "sql";
  if (["html", "htm", "xml", "svg"].includes(ext)) return "html";
  if (["css", "scss", "less"].includes(ext)) return "css";
  return "text";
}

export function colours(dark) {
  return dark
    ? { plain: "#A9B7C6", keyword: "#CC7832", string: "#6A8759", number: "#6897BB", comment: "#808080", decorator: "#BBB529",
        def: "#FFC66D", self: "#94558D", builtin: "#8888C6", kwarg: "#AA4926", constant: "#CC7832", tag: "#E8BF6A", attr: "#BABABA", call: "#A9B7C6" }
    : { plain: "#080808", keyword: "#0033B3", string: "#067D17", number: "#1750EB", comment: "#8C8C8C", decorator: "#9E880D",
        def: "#00627A", self: "#94558D", builtin: "#000080", kwarg: "#660099", constant: "#0033B3", tag: "#0033B3", attr: "#174AD4", call: "#080808" };
}

// One line → [[text, kind], ...]. `state` is the open triple-quote/comment delimiter, or null; returns the new one.
export function lexLine(line, lang, state = null) {
  const out = [], push = (text, kind) => { if (text) out.push([text, kind]); };
  let i = 0;
  if (state) {
    const end = line.indexOf(state);
    if (end < 0) { push(line, state === "*/" ? "comment" : "string"); return { tokens: out, state }; }
    push(line.slice(0, end + state.length), state === "*/" ? "comment" : "string");
    i = end + state.length; state = null;
  }
  if (lang === "text") { push(line.slice(i), "plain"); return { tokens: out, state }; }
  if (lang === "html") return { tokens: lexHtml(line, out, i), state };
  const kw = lang === "py" ? PY_KW : lang === "js" ? JS_KW : lang === "sh" ? SH_KW : lang === "sql" ? SQL_KW : new Set();
  let prevWord = "", depth = 0;
  while (i < line.length) {
    const c = line[i], rest = line.slice(i);
    // comments
    if ((lang === "py" || lang === "sh") && c === "#") { push(rest, "comment"); break; }
    if ((lang === "js" || lang === "css") && rest.startsWith("//") && lang === "js") { push(rest, "comment"); break; }
    if (lang === "sql" && rest.startsWith("--")) { push(rest, "comment"); break; }
    if ((lang === "js" || lang === "css") && rest.startsWith("/*")) {
      const end = line.indexOf("*/", i + 2);
      if (end < 0) { push(rest, "comment"); state = "*/"; break; }
      push(line.slice(i, end + 2), "comment"); i = end + 2; continue;
    }
    // decorators
    if (lang === "py" && c === "@" && /^\s*$/.test(line.slice(0, i))) {
      const m = /^@[\w.]+/.exec(rest); push(m[0], "decorator"); i += m[0].length; continue;
    }
    // strings (with optional py prefix)
    const sm = /^([rRbBuUfF]{0,2})("""|'''|"|'|`)/.exec(rest);
    if (sm && (sm[1] === "" || lang === "py") && !(sm[2] === "`" && lang !== "js" && lang !== "sh")) {
      const q = sm[2], start = i;
      let j = i + sm[0].length;
      if (q.length === 3 || (q === "`" && lang === "js")) {
        const end = line.indexOf(q, j);
        if (end < 0) { push(line.slice(start), "string"); state = q; i = line.length; break; }
        j = end + q.length;
      } else {
        while (j < line.length && line[j] !== q) j += line[j] === "\\" ? 2 : 1;
        j = Math.min(line.length, j + 1);
      }
      push(line.slice(start, j), "string"); i = j; prevWord = ""; continue;
    }
    // numbers
    const nm = /^(0[xX][\da-fA-F_]+|\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?j?)/.exec(rest);
    if (nm && !/[\w]/.test(line[i - 1] ?? "")) { push(nm[0], "number"); i += nm[0].length; prevWord = ""; continue; }
    // words
    const wm = /^[A-Za-z_$][\w$]*/.exec(rest);
    if (wm) {
      const w = wm[0], after = line.slice(i + w.length);
      let kind = "plain";
      if (lang === "sql" ? kw.has(w.toLowerCase()) : kw.has(w)) kind = "keyword";
      else if (lang === "py" && (w === "self" || w === "cls")) kind = "self";
      else if (lang === "js" && w === "this") kind = "self";
      else if (lang === "js" && JS_CONST.has(w)) kind = "constant";
      else if (prevWord === "def" || prevWord === "class" || prevWord === "function") kind = "def";
      else if (lang === "py" && PY_BUILTIN.has(w) && /^\s*\(/.test(after)) kind = "builtin";
      else if (lang === "py" && depth > 0 && /^\s*=(?!=)/.test(after)) kind = "kwarg";
      else if (lang === "css" && /^\s*:/.test(after)) kind = "attr";
      push(w, kind); i += w.length; prevWord = w; continue;
    }
    if (c === "(") depth++; else if (c === ")") depth = Math.max(0, depth - 1);
    // run of other characters
    const om = /^[^A-Za-z_$\d"'`#@/\-(]+|^./.exec(rest);
    push(om[0], "plain"); i += om[0].length;
    if (!/^\s+$/.test(om[0])) prevWord = prevWord === "def" || prevWord === "class" || prevWord === "function" ? prevWord : "";
  }
  return { tokens: out, state };
}

function lexHtml(line, out, i) {
  const push = (text, kind) => { if (text) out.push([text, kind]); };
  while (i < line.length) {
    const rest = line.slice(i);
    if (rest.startsWith("<!--")) { const e = line.indexOf("-->", i); const j = e < 0 ? line.length : e + 3; push(line.slice(i, j), "comment"); i = j; continue; }
    const tm = /^<\/?[\w:-]+/.exec(rest);
    if (tm) {
      push(tm[0], "tag"); i += tm[0].length;
      while (i < line.length && line[i] !== ">") {
        const r = line.slice(i), am = /^[\w:@.-]+/.exec(r), sm = /^("[^"]*"?|'[^']*'?)/.exec(r);
        if (am) { push(am[0], "attr"); i += am[0].length; } else if (sm) { push(sm[0], "string"); i += sm[0].length; } else { push(line[i], "plain"); i++; }
      }
      if (line[i] === ">") { push(">", "tag"); i++; }
      continue;
    }
    const pm = /^[^<]+/.exec(rest) ?? [rest[0]];
    push(pm[0], "plain"); i += pm[0].length;
  }
  return out;
}

// Only the open multi-line string/comment at each line's start, found with indexOf: cheap even for a 10,000-line file.
function scanState(line, st, lang) {
  const opens = lang === "py" ? ['"""', "'''"] : lang === "js" || lang === "css" ? ["/*", "`"] : [];
  if (!opens.length) return null;
  let i = 0;
  for (let guard = 0; guard < 200; guard++) {
    if (st) { const e = line.indexOf(st, i); if (e < 0) return st; i = e + st.length; st = null; continue; }
    let at = -1, d = null;
    for (const o of opens) { const k = line.indexOf(o, i); if (k >= 0 && (at < 0 || k < at)) { at = k; d = o; } }
    if (at < 0) return null;
    if (lang === "py") { const hash = line.indexOf("#", i); if (hash >= 0 && hash < at && !/["']/.test(line.slice(i, hash))) return null; }
    st = d === "/*" ? "*/" : d; i = at + d.length;
  }
  return st;
}

// A lexer over a run of lines (null for none): tokens are made only for the lines asked for, and kept.
const cache = new WeakMap();
export function lexLines(lines, lang) {
  let hit = cache.get(lines);
  if (hit && hit.lang === lang) return hit.get;
  const starts = new Array(lines.length);
  let st = null;
  for (let i = 0; i < lines.length; i++) { starts[i] = st; if (lines[i] != null) st = scanState(lines[i], st, lang); }
  const memo = new Map();
  const get = (i) => {
    const l = lines[i];
    if (l == null) return null;
    if (!memo.has(i)) memo.set(i, l.length > 800 ? [[l, "plain"]] : lexLine(l, lang, starts[i] ?? null).tokens);
    return memo.get(i);
  };
  cache.set(lines, { lang, get });
  return get;
}

// A row of coloured spans. Spaces are kept as-is, so indentation lines up with the plain-text rows.
export function codeLine(tokens, pal, fallback) {
  if (!tokens || !tokens.length) return div().child(fallback ?? " ");
  return h_flex().flex_none().overflow_hidden().children(tokens.map(([text, kind]) => div().flex_none().text_color(pal[kind] ?? pal.plain)
    .when(kind === "comment", (el) => el.italic()).child(text)));
}
