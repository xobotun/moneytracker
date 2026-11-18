// UX probe for the moneytracker app. Tested way to run it: serve this folder and,
// in browser_run_code_unsafe, fetch the file with page.request.get(...) and call
// page.evaluate('(' + src + '\n)()') — a bare function string passed to
// page.evaluate is NOT called (it returned {}). See references/browser.md, "The probe".
// It reads the current page and any open dialog and returns a small JSON
// summary to compare across pages.
// Heuristic: it sees the DOM and computed styles only. It cannot see click
// handlers, hover-only states, animations, or whether a value is *meant* to be
// derived; every hit is a lead to check by eye, not a finding.
() => {
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(e);
    return cs.visibility !== "hidden" && cs.display !== "none";
  };
  const opacityOf = (e) => {
    let o = 1;
    for (let n = e; n && n !== document.documentElement; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity) || 1;
    return Math.round(o * 100) / 100;
  };
  const text = (e) => (e.innerText || "").replace(/\s+/g, " ").trim();
  const cap = (arr, n = 12) => arr.slice(0, n);
  const root = document.querySelector("[role=dialog]:last-of-type") && [...document.querySelectorAll("[role=dialog]")].filter(vis).pop();
  const scope = root || document.querySelector("main") || document.body;
  const main = document.querySelector("main");
  const clear = (c) => c === "transparent" || /rgba\(.*,\s*0\)$/.test(c);
  const clsOf = (x) => (x.className && x.className.toString ? x.className.toString() : "");
  // PrimeVue's filled button: p-button without a secondary/text/outlined/link variant.
  const isPrimaryBtn = (x) => x.tagName === "BUTTON" && /\bp-button\b/.test(clsOf(x))
    && !/p-button-(secondary|text|outlined|link|danger|contrast)/.test(clsOf(x));

  // Layout
  const layout = {
    viewport: innerWidth,
    pageOverflowX: document.documentElement.scrollWidth > innerWidth + 1,
    mainOverflowX: main ? main.scrollWidth > main.clientWidth + 1 : null,
    wideElements: cap([...scope.querySelectorAll("*")].filter((e) => vis(e) && e.getBoundingClientRect().right > innerWidth + 1)
      .map((e) => e.tagName.toLowerCase() + " " + text(e).slice(0, 40)), 5),
  };

  // Buttons and links
  const btns = [...scope.querySelectorAll("button, a[href], [role=button], [role=link]")].filter(vis);
  const buttons = btns.map((b) => {
    const cs = getComputedStyle(b);
    const t = text(b);
    const label = b.getAttribute("aria-label") || "";
    const hasIcon = !!b.querySelector("svg, i, [class*=icon], [class*=pi-]");
    const noFill = clear(cs.backgroundColor);
    const noBorder = cs.borderStyle === "none" || parseFloat(cs.borderWidth) === 0 || clear(cs.borderColor);
    // A footer-style Cancel next to a primary button is a convention, not a plain-text lookalike.
    const besidePrimary = b.parentElement && [...b.parentElement.children].some((s) => s !== b && isPrimaryBtn(s));
    return {
      text: t.slice(0, 40), ariaLabel: label.slice(0, 60),
      iconOnly: !t && hasIcon,
      unnamed: !t && !label,
      // Looks like plain text: no fill, no visible border, no icon, no underline, not a footer Cancel.
      looksLikeText: !!t && b.tagName !== "A" && noFill && noBorder && !hasIcon && !cs.textDecorationLine.includes("underline") && !besidePrimary,
      linkWithoutCue: b.tagName === "A" && !!t && !cs.textDecorationLine.includes("underline") && !hasIcon && noFill && noBorder,
      primary: isPrimaryBtn(b),
      disabled: b.disabled || b.getAttribute("aria-disabled") === "true",
    };
  });

  // Elements that look clickable (pointer) but are not interactive elements
  const interactive = "button, a, input, select, textarea, label, summary, [role=button], [role=link], [role=option], [role=menuitem], [role=tab], [role=switch], [role=radio], [role=checkbox], [role=combobox], [tabindex]";
  const pointerNonButtons = cap([...scope.querySelectorAll("*")].filter((e) => vis(e) && getComputedStyle(e).cursor === "pointer"
    && !e.closest(interactive) && !(e.parentElement && getComputedStyle(e.parentElement).cursor === "pointer"))
    .map((e) => e.tagName.toLowerCase() + " " + text(e).slice(0, 40)), 8);

  // Form fields without an accessible name
  const fields = [...scope.querySelectorAll("input:not([type=hidden]), select, textarea, [role=combobox]")].filter(vis);
  const unnamedFields = cap(fields.filter((f) => !f.getAttribute("aria-label") && !f.getAttribute("aria-labelledby")
    && !(f.id && document.querySelector(`label[for="${CSS.escape(f.id)}"]`)) && !f.closest("label"))
    .map((f) => f.tagName.toLowerCase() + (f.placeholder ? " placeholder=" + f.placeholder : "")), 8);

  // Faint (derived-looking) values: with and without a hover source
  const leaves = [...scope.querySelectorAll("*")].filter((e) => vis(e) && e.children.length === 0 && text(e));
  const faint = leaves.map((e) => ({ e, o: opacityOf(e) })).filter((x) => x.o < 0.95);
  const faintValues = {
    withTitle: cap(faint.filter((x) => x.e.closest("[title]")).map((x) => `${text(x.e).slice(0, 30)} (${x.o}) — ${x.e.closest("[title]").getAttribute("title").slice(0, 60)}`), 8),
    withoutTitle: cap(faint.filter((x) => !x.e.closest("[title]")).map((x) => `${text(x.e).slice(0, 30)} (${x.o})`), 8),
  };

  // Date and money formats in visible text (input values included: a date field's value is not innerText)
  const inputValues = [...scope.querySelectorAll("input")].filter(vis).map((i) => i.value).filter(Boolean).join(" ");
  const all = text(scope) + " " + inputValues;
  const sample = (re) => { const m = all.match(re) || []; return { count: m.length, samples: [...new Set(m)].slice(0, 4) }; };
  const dates = {
    iso: sample(/\b\d{4}-\d{2}-\d{2}\b/g),
    monthDay: sample(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s\d{1,2}\b(?!,)/g),
    dayMonth: sample(/\b\d{1,2}\s(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g),
    withYear: sample(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s\d{1,2},\s\d{4}\b/g),
    numeric: sample(/\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b/g),
  };
  const money = {
    symbolAfter: sample(/-?\d[\d,]*\.\d+\s?[€$£₸₾₽]/g),
    symbolBefore: sample(/[€$£]\s?-?\d[\d,]*\.\d+/g),
    codeAmounts: sample(/\b[A-Z]{3,4}\s-?\d[\d,]*\.\d+\b/g),
    approx: sample(/[≈≥≤]\s?-?\d[\d,]*\.\d+/g),
  };

  // Dialog anatomy (when a dialog is open)
  let dialog = null;
  if (root) {
    const title = root.querySelector("[class*=title], h1, h2, h3");
    const content = root.querySelector("[class*=content]") || root;
    const box = content.getBoundingClientRect();
    const inView = (e) => { const r = e.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; };
    const errors = [...root.querySelectorAll("[role=alert], .p-message, [class*=error], small")].filter(vis).filter((e) => text(e));
    const invalid = [...root.querySelectorAll("[aria-invalid=true]")];
    dialog = {
      title: title ? text(title).slice(0, 60) : "",
      // The last three visible buttons: usually the footer (order and which one is primary).
      lastButtons: [...root.querySelectorAll("button")].filter(vis).slice(-3).map((b) => (text(b) || b.getAttribute("aria-label")) + (isPrimaryBtn(b) ? " [primary]" : "")),
      scrollable: content.scrollHeight > content.clientHeight + 1,
      errorsShown: cap(errors.map((e) => text(e).slice(0, 80)), 6),
      errorsOutOfView: errors.filter((e) => !inView(e)).length,
      invalidFields: invalid.length,
      firstInvalidInView: invalid.length ? inView(invalid[0]) : null,
      focus: document.activeElement ? (document.activeElement.getAttribute("aria-label") || document.activeElement.tagName) : null,
    };
  }

  return {
    url: location.pathname + location.search,
    title: (document.querySelector("h1") || {}).innerText || "",
    layout,
    headings: cap([...scope.querySelectorAll("h1, h2, h3")].filter(vis).map((h) => h.tagName + " " + text(h).slice(0, 50))),
    buttons: {
      total: buttons.length,
      primary: buttons.filter((b) => b.primary).map((b) => b.text || b.ariaLabel),
      iconOnly: cap(buttons.filter((b) => b.iconOnly).map((b) => b.ariaLabel || "(no name)")),
      unnamed: buttons.filter((b) => b.unnamed).length,
      looksLikeText: cap(buttons.filter((b) => b.looksLikeText).map((b) => b.text)),
      linksWithoutCue: cap(buttons.filter((b) => b.linkWithoutCue).map((b) => b.text)),
    },
    pointerNonButtons,
    unnamedFields,
    faintValues,
    dates,
    money,
    dialog,
  };
}
