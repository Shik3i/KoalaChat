// F-08: formulas in formatted messages. Matrix marks them as `<span data-mx-maths="…">` (inline) or
// `<div data-mx-maths="…">` (display) with the sender's own fallback inside. KoalaChat replaces the
// fallback with MathML built by Temml, which the browser draws with its system maths font. Temml
// runs with `trust: false`, so no \href, \url, \html… and no links or styles from the sender, and
// with tight size limits. On any error the sender's fallback simply stays.
type Temml = typeof import("temml").default;

const maxTex = 2_000;
const rendered = new Map<string, Element>();
let loading: Promise<Temml> | undefined;

function loadTemml(): Promise<Temml> {
  loading ??= Promise.all([import("temml"), import("temml/dist/Temml-Local.css")]).then(([module]) => module.default);
  return loading;
}

function build(temml: Temml, tex: string, display: boolean): Element | undefined {
  const key = (display ? "d:" : "i:") + tex;
  const cached = rendered.get(key);
  if (cached) return cached.cloneNode(true) as Element;
  const host = document.createElement(display ? "div" : "span");
  try {
    temml.render(tex, host, { displayMode: display, throwOnError: true, trust: false, strict: false, maxSize: [20, 20], maxExpand: 300 });
  } catch {
    return undefined;
  }
  const math = host.querySelector("math");
  if (!math) return undefined;
  if (rendered.size >= 300) rendered.delete(rendered.keys().next().value!);
  rendered.set(key, math);
  return math.cloneNode(true) as Element;
}

/** Renders every maths element below `root`; resolves when done. Safe to call repeatedly. */
export async function renderMaths(root: ParentNode): Promise<void> {
  const nodes = [...root.querySelectorAll<HTMLElement>("span[data-mx-maths], div[data-mx-maths]")]
    .filter((node) => !node.dataset.mathsDone);
  if (!nodes.length) return;
  let temml: Temml;
  try { temml = await loadTemml(); }
  catch { loading = undefined; return; }
  for (const node of nodes) {
    const tex = node.getAttribute("data-mx-maths") ?? "";
    node.dataset.mathsDone = "1";
    if (!tex.trim() || tex.length > maxTex) continue;
    const math = build(temml, tex, node.tagName === "DIV");
    if (!math) continue;
    node.classList.add("maths", node.tagName === "DIV" ? "maths-display" : "maths-inline");
    node.title = tex;
    node.replaceChildren(math);
  }
}
