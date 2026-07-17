import { useState, useMemo, useRef, useEffect } from "react";
import {
  MousePointerClick,
  Type,
  CheckCircle2,
  MoveVertical,
  Plus,
  Trash2,
  Copy,
  Download,
  ArrowUp,
  ArrowDown,
  ChevronRight,
  ChevronDown,
  ListChecks,
  FileCode2,
  Check,
  Search,
  Play,
  Square,
  Terminal,
  XCircle,
  Loader2,
  X,
  Waypoints,
  Upload,
  Camera,
  GripVertical,
  Eye,
} from "lucide-react";

// ---------- design tokens (inline styles; no arbitrary Tailwind classes) ----------
const COLORS = {
  bg: "#1a1d23",
  panel: "#22262f",
  panelDeep: "#161920",
  border: "rgba(255,255,255,0.13)",
  borderFaint: "rgba(255,255,255,0.07)",
  textPrimary: "#f0f0f2",
  textMuted: "#9ca3af",
  textFaint: "#6b7280",
  amber: "#f5b840",
  amberBg: "rgba(245,184,64,0.15)",
  amberBorder: "rgba(245,184,64,0.40)",
  black30: "rgba(0,0,0,0.25)",
  white5: "rgba(255,255,255,0.07)",
};

const ACTION_META = {
  tap: { label: "Tap", icon: MousePointerClick, color: "#7ba3ff", bg: "rgba(91,140,255,0.22)", border: "rgba(123,163,255,0.55)" },
  input: { label: "Input Text", icon: Type, color: "#d4a5ff", bg: "rgba(192,132,252,0.22)", border: "rgba(212,165,255,0.55)" },
  assert: { label: "Assert", icon: CheckCircle2, color: "#6ee7a0", bg: "rgba(74,222,128,0.22)", border: "rgba(110,231,160,0.55)" },
  swipe: { label: "Swipe", icon: MoveVertical, color: "#ffb066", bg: "rgba(251,146,60,0.22)", border: "rgba(255,176,102,0.55)" },
  screenshot: { label: "Screenshot", icon: Camera, color: "#67e8f9", bg: "rgba(34,211,238,0.15)", border: "rgba(103,232,249,0.45)" },
};

function slugify(str) {
  return (
    (str || "elem")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/_+/g, "_") || "elem"
  );
}

// Lightweight heuristic coloring for pytest -v output lines, so failures and
// tracebacks stand out from the rest of the console instead of one flat color.
function runLineColor(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (/^E(\s|$)/.test(trimmed) || /^_{3,}/.test(trimmed)) return "#f87171";
  // Case-insensitive so "[runner] Failed to start pytest: ..." (mixed case) is
  // caught too, not just pytest's own all-caps FAILED/ERROR/PASSED markers.
  if (/\b(failed|error)\b/i.test(trimmed)) return "#f87171";
  if (/\bpassed\b/i.test(trimmed)) return "#4ade80";
  return null;
}

// Splits one CSV line respecting double-quoted fields, so a value containing
// a comma (common in xpath, e.g. //*[contains(@text,'x')]) doesn't get sliced apart.
// Standard CSV quoting: "" inside a quoted field is a literal ".
function splitCsvLine(line) {
  const result = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      result.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur);
  return result.map((s) => s.trim());
}

const LOCATOR_TYPE_KEYS = ["id", "accessibility_id", "xpath"];
const CSV_HEADER_KEYS = [...LOCATOR_TYPE_KEYS, "label", "type", "elementtype", "page"];

// Detects a header row like "accessibility_id,label,type,page" — the locator-type
// column's own name (id / accessibility_id / xpath) tells us the locatorType for every row.
function tryParseCsvHeader(line) {
  const cols = splitCsvLine(line).map((c) => c.toLowerCase());
  if (cols.length < 2 || cols.some((c) => !CSV_HEADER_KEYS.includes(c))) return null;
  const locatorKey = cols.find((c) => LOCATOR_TYPE_KEYS.includes(c));
  if (!locatorKey) return null;
  return { cols, locatorKey };
}

function parseElementsInput(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return { elements: [], error: null };

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      let data = JSON.parse(trimmed);
      if (!Array.isArray(data)) data = [data];
      const elements = data.map((item, i) => {
        const id = item.id ?? item.elementId ?? item.locator ?? item.value ?? `elem_${i}`;
        const label = item.label ?? item.name ?? item.description ?? String(id);
        const elementType = item.elementType ?? item.type ?? "";
        const page = item.page ?? item.screen ?? "General";
        let locatorType = (item.locatorType || "accessibility_id").toLowerCase();
        if (!["id", "accessibility_id", "xpath"].includes(locatorType)) {
          locatorType = String(id).startsWith("//") ? "xpath" : "accessibility_id";
        }
        return {
          uid: `e${i}_${Date.now()}`,
          locatorId: String(id),
          label: String(label),
          locatorType,
          elementType: String(elementType),
          page: String(page),
        };
      });
      return { elements, error: null };
    } catch (e) {
      return { elements: [], error: "Invalid JSON: " + e.message };
    }
  }

  const lines = trimmed.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return { elements: [], error: null };

  const header = tryParseCsvHeader(lines[0]);
  if (header) {
    const { cols, locatorKey } = header;
    const colIndex = (name) => cols.indexOf(name);
    const locatorIdx = colIndex(locatorKey);
    const labelIdx = colIndex("label");
    const typeIdx = colIndex("type") !== -1 ? colIndex("type") : colIndex("elementtype");
    const pageIdx = colIndex("page");
    const elements = lines.slice(1).map((line, i) => {
      const parts = splitCsvLine(line);
      const locatorId = parts[locatorIdx] || "";
      const label = (labelIdx !== -1 && parts[labelIdx]) || locatorId;
      const elementType = typeIdx !== -1 ? parts[typeIdx] || "" : "";
      const page = (pageIdx !== -1 && parts[pageIdx]) || "General";
      return { uid: `e${i}_${Date.now()}`, locatorId, label, locatorType: locatorKey, elementType, page };
    });
    return { elements, error: null };
  }

  const elements = lines.map((line, i) => {
    const parts = splitCsvLine(line);
    const id = parts[0];
    const label = parts[1] || id;
    const page = parts[2] || "General";
    const locatorType = id.startsWith("//") ? "xpath" : "accessibility_id";
    return { uid: `e${i}_${Date.now()}`, locatorId: id, label, locatorType, elementType: "", page };
  });
  return { elements, error: null };
}

// Merge newly-parsed elements into an existing list instead of replacing it, so
// steps already wired up to elements from a prior import/upload stay intact.
// Existing elements are never touched — only locatorIds not already present get added.
function mergeElements(prevElements, newElements) {
  const knownLocatorIds = new Set(prevElements.map((el) => el.locatorId));
  const toAdd = newElements.filter((newEl) => !knownLocatorIds.has(newEl.locatorId));
  return [...prevElements, ...toAdd];
}

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

const DRAFT_STORAGE_KEY = "mobile-flow-builder:draft";
const RUNNER_SETTINGS_KEY = "mobile-flow-builder:runner-settings";

// ---------- python script import ----------
// Pulls the (by, locatorId) pair out of a generated find_with_retry(...) /
// visibility_of_element_located((...)) line — locators are inlined per-step
// now (no more module-level CONST = (AppiumBy.X, '...') declarations).
function pyUnescapeSq(s) {
  return String(s ?? "").replace(/\\'/g, "'").replace(/\\\\/g, "\\");
}
function pyUnescapeDq(s) {
  return String(s ?? "").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}
function pyUnescapeFBody(s) {
  return pyUnescapeSq(String(s ?? "").replace(/\{\{/g, "{").replace(/\}\}/g, "}"));
}

function parseInlineLocator(line) {
  let m = line.match(/AppiumBy\.ID,\s*f?'\{APP_ID\}:id\/((?:[^'\\]|\\.)*)'/);
  if (m) return { locatorType: "id", locatorId: pyUnescapeFBody(m[1]) };
  m = line.match(/AppiumBy\.ACCESSIBILITY_ID,\s*f?'((?:[^'\\]|\\.)*)'/);
  if (m) return { locatorType: "accessibility_id", locatorId: pyUnescapeSq(m[1]) };
  m = line.match(/AppiumBy\.XPATH,\s*f?'((?:[^'\\]|\\.)*)'/);
  if (m) return { locatorType: "xpath", locatorId: pyUnescapeSq(m[1]) };
  return null;
}

// Parses a single self-contained generated script (locators inlined per step,
// one test_<name>(driver) function) back into elements + steps. Each step's
// label — read straight off its "# Step N: ..." comment — is kept on the
// reconstructed element even when nothing else about the original script
// (like a named constant) survives the round trip.
function parseGeneratedScript(text) {
  const fnMatch = text.match(/def test_(\w+)\(driver\):/);
  const flowName = fnMatch ? fnMatch[1].replace(/_/g, " ") : "Imported Flow";
  const appIdMatch = text.match(/APP_ID\s*=\s*"((?:[^"\\]|\\.)*)"/);
  const appId = appIdMatch ? pyUnescapeDq(appIdMatch[1]) : "";

  const elements = [];
  const elementByKey = new Map();
  const getOrCreateElement = (loc, label) => {
    const key = `${loc.locatorType}:${loc.locatorId}`;
    let el = elementByKey.get(key);
    if (!el) {
      el = { uid: uid(), label: label || loc.locatorId, locatorType: loc.locatorType, locatorId: loc.locatorId, page: "General", elementType: "" };
      elements.push(el);
      elementByKey.set(key, el);
    }
    return el;
  };

  const steps = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const sm = line.match(/^#\s*Step\s+\d+:\s+(.+)$/);
    if (!sm) continue;
    const desc = sm[1];

    if (desc.startsWith("Tap ") && desc !== "Tap (no element selected)") {
      const label = desc.slice("Tap ".length).trim();
      const loc = parseInlineLocator((lines[i + 1] || "").trim());
      const el = loc ? getOrCreateElement(loc, label) : null;
      steps.push({ uid: uid(), action: "tap", elementUid: el?.uid ?? null, unmatchedLabel: el ? null : label });
    } else if (desc.startsWith("Input text into ")) {
      const label = desc.slice("Input text into ".length).trim();
      const loc = parseInlineLocator((lines[i + 1] || "").trim());
      const el = loc ? getOrCreateElement(loc, label) : null;
      const vm = (lines[i + 3] || "").trim().match(/send_keys\("((?:[^"\\]|\\.)*)"\)/);
      steps.push({ uid: uid(), action: "input", elementUid: el?.uid ?? null, value: vm ? pyUnescapeDq(vm[1]) : "", unmatchedLabel: el ? null : label });
    } else if (desc.startsWith("Assert ") && desc.endsWith(" is visible")) {
      const label = desc.slice("Assert ".length, desc.length - " is visible".length).trim();
      const loc = parseInlineLocator((lines[i + 2] || "").trim());
      const el = loc ? getOrCreateElement(loc, label) : null;
      const etm = (lines[i + 4] || "").trim().match(/^expected_texts\s*=\s*\[(.*)\]/);
      let textEn = "";
      let textId = "";
      if (etm) {
        const values = (etm[1].match(/"(?:[^"\\]|\\.)*"/g) || []).map((s) => pyUnescapeDq(s.slice(1, -1)));
        textEn = values[0] || "";
        textId = values[1] || "";
      }
      steps.push({ uid: uid(), action: "assert", elementUid: el?.uid ?? null, unmatchedLabel: el ? null : label, textEn, textId });
    } else if (desc.startsWith("Swipe ")) {
      const next = (lines[i + 1] || "").trim();
      steps.push({ uid: uid(), action: "swipe", direction: next.includes("scroll_down") ? "up" : "down" });
    } else if (desc === "Screenshot") {
      const nm = (lines[i + 1] || "").trim().match(/take_screenshot\(driver,\s*["']([^"']+)["']\)/);
      steps.push({ uid: uid(), action: "screenshot", value: nm ? nm[1] : "" });
    }
  }
  return { flowName, appId, elements, steps };
}

// ---------- code generation ----------
// Single self-contained script per flow (locators inline, helpers + test in one
// file) — matches the existing hand-written style under automation/mobile_appium/
// (e.g. mobile_platform_android_stg.py) so generated code can be copy-pasted
// straight into that project without a pages/ import.
function toTestFnName(str) {
  return (
    (str || "Flow")
      .trim()
      .split(/[^a-zA-Z0-9]+/)
      .filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join("_") || "Flow"
  );
}

// Python literal escaping — generated locators/labels/values come from
// free-text user input (CSV, manual entry) and can contain quotes, backslashes,
// or (for f-strings) literal braces that would otherwise break the generated code.
function pySq(s) {
  return String(s ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}
function pyDq(s) {
  return String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
function pyFBody(s) {
  return pySq(s).replace(/\{/g, "{{").replace(/\}/g, "}}");
}

function pyLocator(el) {
  if (el.locatorType === "id") return { by: "AppiumBy.ID", literal: `f'{APP_ID}:id/${pyFBody(el.locatorId)}'` };
  if (el.locatorType === "accessibility_id") return { by: "AppiumBy.ACCESSIBILITY_ID", literal: `'${pySq(el.locatorId)}'` };
  return { by: "AppiumBy.XPATH", literal: `'${pySq(el.locatorId)}'` };
}

function stepsNeedAssert(steps) {
  return steps.some((s) => s.action === "assert" && s.elementUid);
}

function stepsScrollFns(steps) {
  const scrollFns = new Set();
  steps.forEach((s) => {
    if (s.action === "swipe") {
      const dir = s.direction || "up";
      scrollFns.add(dir === "up" ? "scroll_down" : "scroll_up");
    }
  });
  return scrollFns;
}

function indentBlock(text, spaces) {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => (line ? pad + line : line))
    .join("\n");
}

function buildStepLines(steps, elements) {
  return steps.map((s, i) => {
    const n = i + 1;
    const el = s.elementUid ? elements.find((e) => e.uid === s.elementUid) : null;

    if (s.action === "tap") {
      if (!el) return `    # Step ${n}: Tap (no element selected)\n    pass  # TODO: select an element for this step`;
      const { by, literal } = pyLocator(el);
      return `    # Step ${n}: Tap ${el.label}\n    find_with_retry(driver, ${by}, ${literal}, use_last=True).click()`;
    }
    if (s.action === "input") {
      if (!el) return `    # Step ${n}: Input text (no element selected)\n    pass  # TODO: select an element for this step`;
      const { by, literal } = pyLocator(el);
      const val = pyDq(s.value || "");
      return `    # Step ${n}: Input text into ${el.label}\n    el = find_with_retry(driver, ${by}, ${literal})\n    el.clear()\n    el.send_keys("${val}")`;
    }
    if (s.action === "assert") {
      if (!el) return `    # Step ${n}: Assert (no element selected)\n    pass  # TODO: select an element for this step`;
      const { by, literal } = pyLocator(el);
      const label = pyDq(el.label);
      const lines = [
        `    # Step ${n}: Assert ${el.label} is visible`,
        `    wait = WebDriverWait(driver, 10)`,
        `    el = wait.until(EC.visibility_of_element_located((${by}, ${literal})))`,
        `    assert el, "${label} is not visible"`,
      ];
      const expectedTexts = [s.textEn, s.textId].filter((t) => t && t.trim()).map((t) => pyDq(t.trim()));
      if (expectedTexts.length > 0) {
        const listLiteral = `[${expectedTexts.map((t) => `"${t}"`).join(", ")}]`;
        lines.push(`    expected_texts = ${listLiteral}`);
        lines.push(`    assert any(t in el.text for t in expected_texts), f"${label} text mismatch: got '{el.text}', expected to contain one of {expected_texts}"`);
      }
      return lines.join("\n");
    }
    if (s.action === "swipe") {
      const dir = s.direction || "up";
      const fn = dir === "up" ? "scroll_down" : "scroll_up";
      return `    # Step ${n}: Swipe ${dir}\n    ${fn}(driver)`;
    }
    if (s.action === "screenshot") {
      const name = s.value ? slugify(s.value) : `step_${n}`;
      return `    # Step ${n}: Screenshot\n    take_screenshot(driver, "${name}")`;
    }
    return `    # Step ${n}: (unknown action)`;
  });
}

function buildImportLines(needsAssert) {
  const importLines = [
    "import time",
    "",
    "from appium.webdriver.common.appiumby import AppiumBy",
    "from selenium.common.exceptions import NoSuchElementException",
  ];
  if (needsAssert) {
    importLines.push("from selenium.webdriver.support.ui import WebDriverWait");
    importLines.push("from selenium.webdriver.support import expected_conditions as EC");
  }
  return importLines;
}

function buildHelperBlocks(scrollFns) {
  const blocks = [];

  blocks.push(`def find_with_retry(driver, by, locator, max_retry=2, times=2, delay=2, use_last=False):
    global last_action, last_action_info

    attempt = 0
    while attempt <= max_retry:
        if attempt == 0:
            time.sleep(times)

        try:
            element = driver.find_element(by, locator)
            last_action = lambda: driver.find_element(by, locator).click()
            last_action_info = (by, locator)
            return element

        except NoSuchElementException:
            if attempt < max_retry:
                print(f"[Retry {attempt+1}] -> {locator}")
                time.sleep(delay)
                attempt += 1
            else:
                if use_last and last_action:
                    print(f"Execute last action -> by={last_action_info[0]}, locator={last_action_info[1]}")
                    last_action()
                    attempt = 0
                else:
                    raise`);

  if (scrollFns.has("scroll_down")) {
    blocks.push(`def scroll_down(driver, duration=800):
    size = driver.get_window_size()
    start_x = size['width'] // 2
    start_y = int(size['height'] * 0.8)
    end_y = int(size['height'] * 0.2)
    driver.swipe(start_x, start_y, start_x, end_y, duration)`);
  }
  if (scrollFns.has("scroll_up")) {
    blocks.push(`def scroll_up(driver, duration=800):
    size = driver.get_window_size()
    start_x = size['width'] // 2
    start_y = int(size['height'] * 0.2)
    end_y = int(size['height'] * 0.8)
    driver.swipe(start_x, start_y, start_x, end_y, duration)`);
  }

  blocks.push(`def take_screenshot(driver, test_name):
    timestamp = time.strftime("%Y%m%d-%H%M%S")
    filename = f"screenshots/{test_name}_{timestamp}.png"
    driver.save_screenshot(filename)`);

  return blocks;
}

function generateCode(flowName, elements, steps, appId) {
  const needsAssert = stepsNeedAssert(steps);
  const scrollFns = stepsScrollFns(steps);
  const stepLines = buildStepLines(steps, elements);

  const header = [
    buildImportLines(needsAssert).join("\n"),
    `APP_ID = "${pyDq(appId)}"`,
    "last_action = None\nlast_action_info = None",
  ].join("\n\n");

  const blocks = buildHelperBlocks(scrollFns);

  blocks.push(`def test_${toTestFnName(flowName)}(driver):

${stepLines.join("\n\n") || "    pass  # no steps yet"}`);

  return header + "\n\n\n" + blocks.join("\n\n\n") + "\n";
}

// Fully self-contained pytest file — unlike generateCode(), the `driver`
// fixture is defined right here instead of living in an external conftest.py,
// so the Run tab never needs to read anything off disk to execute.
function generateStandaloneScript(flowName, elements, steps, appId, { appiumServer, udid, platformName }) {
  const needsAssert = stepsNeedAssert(steps);
  const scrollFns = stepsScrollFns(steps);
  const stepLines = buildStepLines(steps, elements);

  const importLines = [
    "import os",
    ...buildImportLines(needsAssert),
    "import pytest",
    "from appium import webdriver",
    "from appium.options.android import UiAutomator2Options",
    "from appium.options.ios import XCUITestOptions",
  ];

  const header = [
    importLines.join("\n"),
    `APP_ID = "${pyDq(appId)}"`,
    `APPIUM_SERVER = "${pyDq(appiumServer)}"`,
    `DEVICE_UDID = "${pyDq(udid)}"`,
    `PLATFORM_NAME = "${pyDq(platformName)}"`,
    "last_action = None\nlast_action_info = None",
    'os.makedirs("screenshots", exist_ok=True)',
  ].join("\n\n");

  const blocks = [];

  blocks.push(`@pytest.fixture(scope="module")
def driver():
    if PLATFORM_NAME.lower() == "ios":
        options = XCUITestOptions()
        options.set_capability("platformName", "iOS")
        options.set_capability("automationName", "XCUITest")
    else:
        options = UiAutomator2Options()
        options.set_capability("platformName", "Android")
        options.set_capability("automationName", "UiAutomator2")

    if DEVICE_UDID:
        options.set_capability("udid", DEVICE_UDID)
    options.set_capability("noReset", True)

    d = webdriver.Remote(APPIUM_SERVER, options=options)
    yield d
    d.quit()`);

  blocks.push(...buildHelperBlocks(scrollFns));

  // Screenshot-on-failure via a plain try/except around the test body, not a
  // pytest_runtest_makereport hook — pytest only discovers that hook from
  // conftest.py/plugins, never from a regular test module, so a hookimpl
  // defined in this same file would silently never fire.
  const testName = toTestFnName(flowName);
  const stepsBody = indentBlock(stepLines.join("\n\n") || "    pass  # no steps yet", 4);
  blocks.push(`def test_${testName}(driver):
    try:
${stepsBody}
    except Exception:
        timestamp = time.strftime("%Y%m%d-%H%M%S")
        try:
            filename = f"screenshots/FAILED_${testName}_{timestamp}.png"
            driver.save_screenshot(filename)
            print(f"\\nScreenshot saved: {filename}")
        except Exception:
            pass
        raise`);

  return header + "\n\n\n" + blocks.join("\n\n\n") + "\n";
}

// ---------- UI ----------

function ElementBadge({ el }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        borderRadius: 4,
        border: `1px solid ${COLORS.border}`,
        background: COLORS.white5,
        padding: "4px 8px",
        fontSize: 11,
        fontFamily: "monospace",
        color: "#d4d4d8",
        width: "100%",
        maxWidth: "100%",
        boxSizing: "border-box",
        overflow: "hidden",
      }}
    >
      <span style={{ color: COLORS.textMuted, flexShrink: 0 }}>{el.locatorType === "accessibility_id" ? "acc_id" : el.locatorType}</span>
      <ChevronRight size={10} color={COLORS.textFaint} style={{ flexShrink: 0 }} />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{el.locatorId}</span>
    </span>
  );
}

function ElementTypeTag({ type }) {
  if (!type) return null;
  return (
    <span
      style={{
        fontSize: 10,
        fontFamily: "monospace",
        color: COLORS.textMuted,
        background: COLORS.white5,
        border: `1px solid ${COLORS.borderFaint}`,
        borderRadius: 4,
        padding: "1px 5px",
        flexShrink: 0,
      }}
    >
      {type}
    </span>
  );
}

function ElementCombobox({ elementsByPage, value, onChange, colors, baseStyle, onCreateElement, onUpdateElement, otherUsageCount = 0 }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [pageFilter, setPageFilter] = useState("all");
  const [mode, setMode] = useState("browse");
  const [editingUid, setEditingUid] = useState(null);
  const [newLocatorId, setNewLocatorId] = useState("");
  const [newLocatorType, setNewLocatorType] = useState("accessibility_id");
  const [newLabel, setNewLabel] = useState("");
  const [newElementType, setNewElementType] = useState("");
  const [newPage, setNewPage] = useState("");
  const [showCreateValidation, setShowCreateValidation] = useState(false);
  const wrapperRef = useRef(null);

  const allElements = Object.values(elementsByPage).flat();
  const selected = allElements.find((el) => el.uid === value);
  const pageNames = Object.keys(elementsByPage);

  const resetCreateForm = () => {
    setNewLocatorId("");
    setNewLocatorType("accessibility_id");
    setNewLabel("");
    setNewElementType("");
    setNewPage("");
    setShowCreateValidation(false);
    setEditingUid(null);
  };

  const openCreateTab = () => {
    if (selected) {
      setNewLocatorId(selected.locatorId || "");
      setNewLocatorType(selected.locatorType || "accessibility_id");
      setNewLabel(selected.label || "");
      setNewElementType(selected.elementType || "");
      setNewPage(selected.page || "");
      setShowCreateValidation(false);
      setEditingUid(selected.uid);
    } else {
      resetCreateForm();
    }
    setMode("create");
  };

  // Lets the user start a brand-new element even when this step already has
  // one bound — otherwise the only way in is openCreateTab(), which always
  // prefills from `selected` and would silently edit it instead of creating.
  const startFreshCreate = () => {
    resetCreateForm();
  };

  const closeModal = () => {
    setOpen(false);
    setSearch("");
    setMode("browse");
    resetCreateForm();
  };

  const handleCreateSubmit = () => {
    const locatorId = newLocatorId.trim();
    const label = newLabel.trim();
    if (!locatorId || !label) {
      setShowCreateValidation(true);
      return;
    }
    const patch = {
      locatorId,
      locatorType: newLocatorType,
      label,
      elementType: newElementType.trim(),
      page: newPage.trim(),
    };
    if (editingUid) {
      onUpdateElement(editingUid, patch);
      onChange(editingUid);
    } else {
      const newUid = onCreateElement(patch);
      onChange(newUid);
    }
    closeModal();
  };

  useEffect(() => {
    function handleClickOutside(e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        closeModal();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const q = search.trim().toLowerCase();
  const filteredGroups = Object.entries(elementsByPage)
    .filter(([page]) => pageFilter === "all" || page === pageFilter)
    .map(([page, els]) => [
      page,
      q
        ? page.toLowerCase().includes(q)
          ? els
          : els.filter(
              (el) =>
                el.label.toLowerCase().includes(q) ||
                el.locatorId.toLowerCase().includes(q) ||
                (el.elementType || "").toLowerCase().includes(q)
            )
        : els,
    ])
    .filter(([, els]) => els.length > 0);

  return (
    <div ref={wrapperRef} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        style={{
          ...baseStyle,
          textAlign: "left",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        {selected ? (
          <span style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 6, overflow: "hidden" }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: colors.textPrimary }}>{selected.label}</span>
            <ElementTypeTag type={selected.elementType} />
            <ElementTypeTag type={selected.page} />
            {selected.isManual && (
              <span
                style={{
                  fontSize: 10,
                  fontFamily: "monospace",
                  color: "#93c5fd",
                  background: "rgba(59,130,246,0.15)",
                  border: "1px solid rgba(147,197,253,0.4)",
                  borderRadius: 4,
                  padding: "1px 5px",
                  flexShrink: 0,
                }}
              >
                Manual
              </span>
            )}
          </span>
        ) : (
          <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: colors.textFaint }}>Select element…</span>
        )}
        <ChevronDown size={13} style={{ flexShrink: 0, opacity: 0.6 }} />
      </button>

      {open && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 100,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={closeModal}
        >
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            width: 640,
            maxWidth: "92vw",
            background: colors.panelDeep,
            border: `1px solid ${colors.border}`,
            borderRadius: 8,
            boxShadow: "0 12px 28px rgba(0,0,0,0.5)",
            maxHeight: "80vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, padding: 8, borderBottom: `1px solid ${colors.borderFaint}`, flexShrink: 0 }}>
            <Search size={12} color={colors.textFaint} style={{ flexShrink: 0 }} />
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search element…"
              style={{
                flex: 1,
                background: "transparent",
                border: "none",
                outline: "none",
                fontSize: 12,
                fontFamily: "monospace",
                color: colors.textPrimary,
              }}
            />
            <button
              type="button"
              onClick={closeModal}
              title="Close"
              style={{
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 4,
                borderRadius: 4,
                border: "none",
                background: "transparent",
                cursor: "pointer",
              }}
            >
              <X size={15} color={colors.textFaint} />
            </button>
          </div>

          {onCreateElement && (
            <div style={{ display: "flex", borderBottom: `1px solid ${colors.borderFaint}`, flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setMode("browse")}
                style={{
                  flex: 1,
                  fontSize: 10,
                  fontFamily: "monospace",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                  padding: "6px 0",
                  border: "none",
                  background: "transparent",
                  color: mode === "browse" ? colors.amber : colors.textMuted,
                  cursor: "pointer",
                }}
              >
                Browse
              </button>
              <button
                type="button"
                onClick={openCreateTab}
                style={{
                  flex: 1,
                  fontSize: 10,
                  fontFamily: "monospace",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                  padding: "6px 0",
                  border: "none",
                  background: "transparent",
                  color: mode === "create" ? colors.amber : colors.textMuted,
                  cursor: "pointer",
                }}
              >
                {selected ? "Edit Element" : "+ New Element"}
              </button>
            </div>
          )}

          {mode === "create" ? (
            <div style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8, overflowY: "auto" }}>
              {editingUid && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    fontSize: 10,
                    fontFamily: "monospace",
                    color: colors.textFaint,
                    background: colors.black30 ?? "rgba(0,0,0,0.25)",
                    border: `1px solid ${colors.border}`,
                    borderRadius: 6,
                    padding: "6px 8px",
                  }}
                >
                  <span>
                    {otherUsageCount > 0
                      ? `Editing this element updates it in ${otherUsageCount} other step${otherUsageCount === 1 ? "" : "s"} too.`
                      : "Editing this element."}
                  </span>
                  <button
                    type="button"
                    onClick={startFreshCreate}
                    style={{
                      flexShrink: 0,
                      fontSize: 10,
                      fontFamily: "monospace",
                      fontWeight: 600,
                      color: colors.amber,
                      background: "transparent",
                      border: "none",
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    Create new instead
                  </button>
                </div>
              )}
              <div>
                <div style={{ fontSize: 10, fontFamily: "monospace", color: colors.textFaint, marginBottom: 4 }}>Locator value *</div>
                <input
                  autoFocus
                  value={newLocatorId}
                  onChange={(e) => setNewLocatorId(e.target.value)}
                  placeholder="e.g. login_checkpin_digit_0_button"
                  style={{
                    width: "100%",
                    background: colors.black30 ?? "rgba(0,0,0,0.25)",
                    border: `1px solid ${showCreateValidation && !newLocatorId.trim() ? "#f87171" : colors.border}`,
                    borderRadius: 6,
                    padding: "6px 8px",
                    fontSize: 12,
                    fontFamily: "monospace",
                    color: colors.textPrimary,
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
                {showCreateValidation && !newLocatorId.trim() && (
                  <div style={{ fontSize: 10, color: "#f87171", marginTop: 3 }}>Locator value is required</div>
                )}
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                {["id", "accessibility_id", "xpath"].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setNewLocatorType(t)}
                    style={{
                      flex: 1,
                      fontSize: 10,
                      fontFamily: "monospace",
                      fontWeight: 600,
                      padding: "5px 0",
                      borderRadius: 5,
                      border: `1px solid ${newLocatorType === t ? colors.amberBorder : colors.border}`,
                      background: newLocatorType === t ? colors.amberBg : "transparent",
                      color: newLocatorType === t ? colors.amber : colors.textMuted,
                      cursor: "pointer",
                    }}
                  >
                    {t === "accessibility_id" ? "acc_id" : t}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 10, fontFamily: "monospace", color: colors.textFaint, marginBottom: 4 }}>Label *</div>
                  <input
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="e.g. Login Button"
                    style={{
                      width: "100%",
                      background: colors.black30 ?? "rgba(0,0,0,0.25)",
                      border: `1px solid ${showCreateValidation && !newLabel.trim() ? "#f87171" : colors.border}`,
                      borderRadius: 6,
                      padding: "6px 8px",
                      fontSize: 12,
                      fontFamily: "monospace",
                      color: colors.textPrimary,
                      outline: "none",
                      boxSizing: "border-box",
                    }}
                  />
                  {showCreateValidation && !newLabel.trim() && (
                    <div style={{ fontSize: 10, color: "#f87171", marginTop: 3 }}>Label is required</div>
                  )}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 10, fontFamily: "monospace", color: colors.textFaint, marginBottom: 4 }}>Type (optional)</div>
                  <input
                    value={newElementType}
                    onChange={(e) => setNewElementType(e.target.value)}
                    placeholder="e.g. button"
                    style={{
                      width: "100%",
                      background: colors.black30 ?? "rgba(0,0,0,0.25)",
                      border: `1px solid ${colors.border}`,
                      borderRadius: 6,
                      padding: "6px 8px",
                      fontSize: 12,
                      fontFamily: "monospace",
                      color: colors.textPrimary,
                      outline: "none",
                      boxSizing: "border-box",
                    }}
                  />
                </div>
              </div>
              <div>
                <div style={{ fontSize: 10, fontFamily: "monospace", color: colors.textFaint, marginBottom: 4 }}>Page (optional)</div>
                <input
                  value={newPage}
                  onChange={(e) => setNewPage(e.target.value)}
                  placeholder="e.g. Login"
                  style={{
                    width: "100%",
                    background: colors.black30 ?? "rgba(0,0,0,0.25)",
                    border: `1px solid ${colors.border}`,
                    borderRadius: 6,
                    padding: "6px 8px",
                    fontSize: 12,
                    fontFamily: "monospace",
                    color: colors.textPrimary,
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
              </div>
              <button
                type="button"
                onClick={handleCreateSubmit}
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: `1px solid ${colors.amberBorder}`,
                  background: colors.amberBg,
                  color: colors.amber,
                  padding: "7px 0",
                  cursor: "pointer",
                }}
              >
                {editingUid ? "Save Changes" : "Add & Select Element"}
              </button>
            </div>
          ) : (
            <>
          {pageNames.length > 1 && (
            <div
              className="page-filter-scroll"
              style={{
                display: "flex",
                gap: 4,
                paddingTop: 6,
                paddingRight: 8,
                paddingBottom: 14,
                paddingLeft: 8,
                borderBottom: `1px solid ${colors.borderFaint}`,
                overflowX: "auto",
                overflowY: "hidden",
                flexWrap: "nowrap",
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                onClick={() => setPageFilter("all")}
                style={{
                  flexShrink: 0,
                  fontSize: 10,
                  fontFamily: "monospace",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                  padding: "4px 8px",
                  lineHeight: 1.4,
                  borderRadius: 5,
                  border: `1px solid ${pageFilter === "all" ? colors.amberBorder : colors.border}`,
                  background: pageFilter === "all" ? colors.amberBg : "transparent",
                  color: pageFilter === "all" ? colors.amber : colors.textMuted,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                All
              </button>
              {pageNames.map((page) => (
                <button
                  key={page}
                  type="button"
                  onClick={() => setPageFilter(page)}
                  style={{
                    flexShrink: 0,
                    fontSize: 10,
                    fontFamily: "monospace",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    padding: "4px 8px",
                    lineHeight: 1.4,
                    borderRadius: 5,
                    border: `1px solid ${pageFilter === page ? colors.amberBorder : colors.border}`,
                    background: pageFilter === page ? colors.amberBg : "transparent",
                    color: pageFilter === page ? colors.amber : colors.textMuted,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  {page}
                </button>
              ))}
            </div>
          )}

          <div className="element-list-scroll" style={{ overflowY: "auto", padding: 6, flex: 1, minHeight: 0 }}>
            {filteredGroups.length === 0 && (
              <div style={{ fontSize: 11, color: colors.textFaint, padding: "8px 6px", fontStyle: "italic" }}>No matches</div>
            )}
            {filteredGroups.map(([page, els]) => (
              <div key={page}>
                <div
                  style={{
                    fontSize: 10,
                    fontFamily: "monospace",
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: colors.amber,
                    padding: "6px 6px 2px",
                  }}
                >
                  {page}
                </div>
                {els.map((el) => {
                  const isActive = el.uid === value;
                  return (
                    <div
                      key={el.uid}
                      onClick={() => {
                        onChange(el.uid);
                        setOpen(false);
                        setSearch("");
                      }}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "7px 8px",
                        borderRadius: 6,
                        fontSize: 12,
                        color: colors.textPrimary,
                        cursor: "pointer",
                        background: isActive ? colors.amberBg : "transparent",
                      }}
                      onMouseEnter={(e) => {
                        if (!isActive) e.currentTarget.style.background = colors.black30;
                      }}
                      onMouseLeave={(e) => {
                        if (!isActive) e.currentTarget.style.background = "transparent";
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1, overflow: "hidden" }}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{el.label}</span>
                        <ElementTypeTag type={el.elementType} />
                      </span>
                      <span style={{ flexShrink: 0, width: 220 }}>
                        <ElementBadge el={el} />
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
            </>
          )}
        </div>
        </div>
      )}
    </div>
  );
}

export default function MobileFlowBuilder() {
  const [flowName, setFlowName] = useState("");
  const [appId, setAppId] = useState("com.privygate.privyid.stg");
  const [rawInput, setRawInput] = useState("");
  const [elements, setElements] = useState([]);
  const [parseError, setParseError] = useState(null);
  const [bulkLocatorType, setBulkLocatorType] = useState("accessibility_id");
  const [uploadedFileName, setUploadedFileName] = useState(null);
  const [elementSearch, setElementSearch] = useState("");
  const [collapsedPages, setCollapsedPages] = useState({});
  const [steps, setSteps] = useState([]);
  const [selectedStepIds, setSelectedStepIds] = useState([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [confirmDeleteFile, setConfirmDeleteFile] = useState(false);
  const [confirmForceType, setConfirmForceType] = useState(false);
  const [showCsvView, setShowCsvView] = useState(false);
  const [testFilenameOverride, setTestFilenameOverride] = useState(null);
  const [isEditingFilename, setIsEditingFilename] = useState(false);
  const [filenameDraft, setFilenameDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importScriptText, setImportScriptText] = useState(null);
  const [showUploadMenu, setShowUploadMenu] = useState(false);
  const uploadMenuRef = useRef(null);
  const [draggingStepIndex, setDraggingStepIndex] = useState(null);
  const [dragOverStepIndex, setDragOverStepIndex] = useState(null);
  const dragHandleGrabbed = useRef(false);
  const flowCanvasScrollRef = useRef(null);
  const generatedCodeScrollRef = useRef(null);
  const prevStepsLengthRef = useRef(0);

  const [activeOutputTab, setActiveOutputTab] = useState("code"); // "code" | "run"
  const [runnerUrl, setRunnerUrl] = useState("");
  const [appiumServer, setAppiumServer] = useState("http://127.0.0.1:4723/wd/hub");
  const [deviceUdid, setDeviceUdid] = useState("");
  const [platformName, setPlatformName] = useState("Android");
  const [isRunning, setIsRunning] = useState(false);
  const [runOutput, setRunOutput] = useState("");
  const [runCopied, setRunCopied] = useState(false);
  const [runStatus, setRunStatus] = useState("idle"); // idle | running | success | failed | error
  const runAbortRef = useRef(null);
  const runOutputScrollRef = useRef(null);

  const scrollGeneratedCodeToBottom = () => {
    requestAnimationFrame(() => {
      const codeEl = generatedCodeScrollRef.current;
      if (codeEl) codeEl.scrollTo({ top: codeEl.scrollHeight, behavior: "smooth" });
    });
  };

  useEffect(() => {
    if (steps.length > prevStepsLengthRef.current) {
      const canvasEl = flowCanvasScrollRef.current;
      if (canvasEl) canvasEl.scrollTo({ top: canvasEl.scrollHeight, behavior: "smooth" });
      scrollGeneratedCodeToBottom();
    }
    prevStepsLengthRef.current = steps.length;
  }, [steps.length]);

  // Restore the last autosaved draft once on mount, so an accidental refresh
  // or tab close doesn't wipe out an in-progress flow.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.flowName) setFlowName(saved.flowName);
      if (saved.appId) setAppId(saved.appId);
      if (saved.rawInput) setRawInput(saved.rawInput);
      if (Array.isArray(saved.elements) && saved.elements.length > 0) setElements(saved.elements);
      if (Array.isArray(saved.steps) && saved.steps.length > 0) setSteps(saved.steps);
      if (saved.uploadedFileName) setUploadedFileName(saved.uploadedFileName);
    } catch (e) {
      // corrupt or inaccessible storage — ignore, start fresh
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Autosave the draft (debounced) whenever the flow's core data changes.
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({ flowName, appId, rawInput, elements, steps, uploadedFileName })
        );
      } catch (e) {
        // storage unavailable/full — autosave is best-effort, not critical
      }
    }, 500);
    return () => clearTimeout(t);
  }, [flowName, appId, rawInput, elements, steps, uploadedFileName]);

  // Restore runner connection settings (URL/UDID/platform) — these are
  // machine-specific, not part of the flow draft, so they get their own key.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(RUNNER_SETTINGS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.runnerUrl) setRunnerUrl(saved.runnerUrl);
      if (saved.appiumServer) setAppiumServer(saved.appiumServer);
      if (saved.deviceUdid) setDeviceUdid(saved.deviceUdid);
      if (saved.platformName) setPlatformName(saved.platformName);
    } catch (e) {
      // corrupt or inaccessible storage — ignore, start fresh
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(RUNNER_SETTINGS_KEY, JSON.stringify({ runnerUrl, appiumServer, deviceUdid, platformName }));
    } catch (e) {
      // storage unavailable/full — best-effort only
    }
  }, [runnerUrl, appiumServer, deviceUdid, platformName]);

  // Warn before closing/navigating away if there's meaningful unsaved work.
  useEffect(() => {
    const handler = (e) => {
      if (elements.length > 0 || steps.length > 0) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [elements.length, steps.length]);

  const handleCsvUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target.result;
      setRawInput(text);
      const { elements: parsed, error } = parseElementsInput(text);
      setParseError(error);
      if (!error) {
        setElements((prev) => mergeElements(prev, parsed));
        setUploadedFileName(file.name);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const updateElementLocatorType = (uidVal, type) => {
    setElements((prev) => prev.map((e) => (e.uid === uidVal ? { ...e, locatorType: type } : e)));
  };

  const handleCreateManualElement = ({ locatorId, locatorType, label, elementType, page }) => {
    const newUid = uid();
    setElements((prev) => [
      ...prev,
      { uid: newUid, locatorId, locatorType, label, elementType, page, isManual: true },
    ]);
    return newUid;
  };

  const handleUpdateElement = (uidVal, { locatorId, locatorType, label, elementType, page }) => {
    setElements((prev) =>
      prev.map((e) => (e.uid === uidVal ? { ...e, locatorId, locatorType, label, elementType, page } : e))
    );
  };

  const forceAllLocatorType = (type) => {
    setElements((prev) => prev.map((e) => ({ ...e, locatorType: type })));
  };

  const togglePageCollapsed = (page) => {
    setCollapsedPages((prev) => ({ ...prev, [page]: !prev[page] }));
  };

  const addStep = (action) => {
    setSteps((prev) => [
      ...prev,
      { id: uid(), action, elementUid: null, value: "", direction: "up" },
    ]);
  };

  const updateStep = (id, patch) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const removeStep = (id) => {
    setSteps((prev) => prev.filter((s) => s.id !== id));
    setSelectedStepIds((prev) => prev.filter((sid) => sid !== id));
  };

  const duplicateStep = (id) => {
    setSteps((prev) => {
      const index = prev.findIndex((s) => s.id === id);
      if (index === -1) return prev;
      const clone = { ...prev[index], id: uid() };
      const next = [...prev];
      next.splice(index + 1, 0, clone);
      return next;
    });
  };

  const moveStep = (index, dir) => {
    setSteps((prev) => {
      const next = [...prev];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const reorderSteps = (fromIndex, toIndex) => {
    setSteps((prev) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex >= prev.length
      ) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  };

  const handleStepDragStart = (e, index) => {
    if (!dragHandleGrabbed.current) {
      e.preventDefault();
      return;
    }
    setDraggingStepIndex(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(index));
  };

  const handleStepDragEnter = (e, index) => {
    e.preventDefault();
    if (draggingStepIndex === null || draggingStepIndex === index) return;
    setDragOverStepIndex(index);
  };

  const handleStepDragOver = (e) => {
    e.preventDefault();
  };

  const handleStepDrop = (e, index) => {
    e.preventDefault();
    if (draggingStepIndex !== null && draggingStepIndex !== index) {
      reorderSteps(draggingStepIndex, index);
    }
    setDraggingStepIndex(null);
    setDragOverStepIndex(null);
  };

  const handleStepDragEnd = () => {
    setDraggingStepIndex(null);
    setDragOverStepIndex(null);
    dragHandleGrabbed.current = false;
  };

  const toggleStepSelection = (id) => {
    setSelectedStepIds((prev) => (prev.includes(id) ? prev.filter((sid) => sid !== id) : [...prev, id]));
  };

  const toggleSelectAllSteps = () => {
    setSelectedStepIds((prev) => (prev.length === steps.length ? [] : steps.map((s) => s.id)));
  };

  const deleteSelectedSteps = () => {
    setSteps((prev) => prev.filter((s) => !selectedStepIds.includes(s.id)));
    setSelectedStepIds([]);
    setSelectionMode(false);
  };

  const deleteAllSteps = () => {
    setSteps([]);
    setSelectedStepIds([]);
    setSelectionMode(false);
    setConfirmDeleteAll(false);
  };

  const askDeleteAll = () => setConfirmDeleteAll(true);
  const cancelDeleteAll = () => setConfirmDeleteAll(false);

  const askDeleteFile = () => setConfirmDeleteFile(true);
  const cancelDeleteFile = () => setConfirmDeleteFile(false);
  const deleteUploadedFile = () => {
    setElements([]);
    setUploadedFileName(null);
    setRawInput("");
    setParseError(null);
    setElementSearch("");
    setCollapsedPages({});
    setConfirmDeleteFile(false);
  };

  const askForceAllLocatorType = () => setConfirmForceType(true);
  const cancelForceAllLocatorType = () => setConfirmForceType(false);
  const confirmForceAllLocatorType = () => {
    forceAllLocatorType(bulkLocatorType);
    setConfirmForceType(false);
  };

  const enterSelectionMode = () => setSelectionMode(true);

  const cancelSelectionMode = () => {
    setSelectionMode(false);
    setSelectedStepIds([]);
  };

  useEffect(() => {
    if (!showUploadMenu) return;
    const handler = (e) => {
      if (uploadMenuRef.current && !uploadMenuRef.current.contains(e.target)) {
        setShowUploadMenu(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showUploadMenu]);

  const testCode = useMemo(
    () => generateCode(flowName, elements, steps, appId),
    [flowName, elements, steps, appId]
  );

  // Recomputed only when runOutput actually changes, not on every unrelated
  // re-render — for a long, verbose pytest run this avoids re-splitting and
  // re-coloring the whole accumulated string on every parent render.
  const runOutputLines = useMemo(
    () => runOutput.split("\n").map((line) => ({ text: line, color: runLineColor(line) })),
    [runOutput]
  );

  const csvPreview = useMemo(() => {
    const trimmed = (rawInput || "").trim();
    if (!trimmed || trimmed.startsWith("[") || trimmed.startsWith("{")) return null;
    const lines = trimmed.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) return null;
    const rows = lines.map((line) => splitCsvLine(line));
    const header = tryParseCsvHeader(lines[0]);
    return {
      rows,
      hasHeader: Boolean(header),
      locatorKey: header?.locatorKey ?? null,
      columnCount: Math.max(...rows.map((r) => r.length)),
    };
  }, [rawInput]);

  const filteredElements = useMemo(() => {
    const q = elementSearch.trim().toLowerCase();
    if (!q) return elements;
    return elements.filter(
      (el) => el.label.toLowerCase().includes(q) || el.locatorId.toLowerCase().includes(q) || (el.page || "").toLowerCase().includes(q)
    );
  }, [elements, elementSearch]);

  const groupedElements = useMemo(() => {
    const groups = {};
    filteredElements.forEach((el) => {
      const page = el.page || "General";
      if (!groups[page]) groups[page] = [];
      groups[page].push(el);
    });
    return groups;
  }, [filteredElements]);

  const pageOrder = useMemo(() => Object.keys(groupedElements), [groupedElements]);

  const allElementsByPage = useMemo(() => {
    const groups = {};
    elements.forEach((el) => {
      const page = el.page || "General";
      if (!groups[page]) groups[page] = [];
      groups[page].push(el);
    });
    return groups;
  }, [elements]);

  const defaultTestFilename = `test_${slugify(flowName)}.py`;
  const testFilename = testFilenameOverride ?? defaultTestFilename;

  const startEditFilename = () => {
    setFilenameDraft(testFilename);
    setIsEditingFilename(true);
  };

  const saveFilenameDraft = () => {
    const trimmed = filenameDraft.trim();
    const finalName = trimmed || defaultTestFilename;
    setTestFilenameOverride(finalName === defaultTestFilename ? null : finalName);
    setIsEditingFilename(false);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(testCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) {}
  };

  const handleCopyRunOutput = async () => {
    try {
      await navigator.clipboard.writeText(runOutput);
      setRunCopied(true);
      setTimeout(() => setRunCopied(false), 1500);
    } catch (e) {}
  };

  const handleClearRunOutput = () => {
    setRunOutput("");
    if (!isRunning) setRunStatus("idle");
  };

  const downloadFile = (code, filename) => {
    const blob = new Blob([code], { type: "text/x-python" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownload = () => {
    downloadFile(testCode, testFilename);
  };

  const scrollRunOutputToBottom = () => {
    requestAnimationFrame(() => {
      const el = runOutputScrollRef.current;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    });
  };

  const handleRun = async () => {
    if (isRunning) return;
    setActiveOutputTab("run");
    setIsRunning(true);
    setRunStatus("running");
    setRunOutput("");

    const controller = new AbortController();
    runAbortRef.current = controller;

    let fullOutput = "";
    try {
      const script = generateStandaloneScript(flowName, elements, steps, appId, {
        appiumServer: appiumServer.trim() || "http://127.0.0.1:4723/wd/hub",
        udid: deviceUdid.trim(),
        platformName,
      });

      const res = await fetch(`${runnerUrl.trim().replace(/\/+$/, "")}/api/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: script,
          slug: slugify(flowName),
          udid: deviceUdid.trim(),
          platformName,
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        setRunOutput((prev) => prev + `[tool] Runner responded with ${res.status}. ${text}\n`);
        setRunStatus("error");
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        fullOutput += chunk;
        setRunOutput((prev) => prev + chunk);
        scrollRunOutputToBottom();
      }

      const exitMatch = fullOutput.match(/Process exited with code (\d+)/);
      // No exit-code line at all means the process never actually ran (e.g. pytest/python3
      // failed to spawn) — default to "error", not "success", so a run that never happened
      // can't show a false green "Passed" badge.
      setRunStatus(exitMatch ? (exitMatch[1] === "0" ? "success" : "failed") : "error");
    } catch (e) {
      if (e.name === "AbortError") {
        setRunOutput((prev) => prev + "\n[tool] Run stopped.\n");
        setRunStatus("idle");
      } else {
        const target = runnerUrl.trim() || "this page's dev server";
        setRunOutput((prev) => prev + `\n[tool] Could not connect to runner at ${target}. Make sure the dev server (or runner-server.cjs) is running.\n`);
        setRunStatus("error");
      }
    } finally {
      setIsRunning(false);
      runAbortRef.current = null;
    }
  };

  const handleStopRun = () => {
    if (runAbortRef.current) runAbortRef.current.abort();
  };


  const labelStyle = { fontSize: 11, fontFamily: "monospace", letterSpacing: "0.1em", textTransform: "uppercase", color: COLORS.textMuted };
  const panelStyle = { borderRadius: 8, border: `1px solid ${COLORS.border}`, background: COLORS.panel };
  const inputStyle = {
    width: "100%",
    background: COLORS.black30,
    border: `1px solid ${COLORS.border}`,
    borderRadius: 6,
    padding: "6px 8px",
    fontSize: 12,
    fontFamily: "monospace",
    color: "#e4e4e7",
    outline: "none",
    boxSizing: "border-box",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    overflow: "hidden",
  };

  const renderUploadControl = (variant = "compact") => (
    <div ref={uploadMenuRef} style={{ position: "relative" }} onClick={(e) => e.stopPropagation()}>
      <button
        onClick={() => setShowUploadMenu((v) => !v)}
        style={
          variant === "cta"
            ? {
                display: "flex", alignItems: "center", gap: 6,
                fontSize: 13, fontWeight: 700, borderRadius: 8,
                border: `1px solid ${COLORS.amberBorder}`, color: COLORS.amber,
                background: COLORS.amberBg, padding: "9px 18px", cursor: "pointer",
              }
            : {
                display: "flex", alignItems: "center", gap: 4,
                fontSize: 11, fontWeight: 600, borderRadius: 6,
                border: `1px solid ${COLORS.border}`, color: COLORS.textMuted,
                background: COLORS.black30, padding: "4px 8px", cursor: "pointer",
              }
        }
      >
        <Upload size={variant === "cta" ? 14 : 11} />
        Upload
        <ChevronDown size={variant === "cta" ? 12 : 10} style={{ marginLeft: 1 }} />
      </button>
      {showUploadMenu && (
        <div
          style={{
            position: "absolute", right: 0, top: "calc(100% + 4px)", zIndex: 50,
            background: COLORS.panel, border: `1px solid ${COLORS.border}`,
            borderRadius: 8, padding: 4, minWidth: 160,
            boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
            display: "flex", flexDirection: "column", gap: 2,
          }}
        >
          <label
            style={{
              display: "flex", alignItems: "center", gap: 8, padding: "7px 10px",
              borderRadius: 6, cursor: "pointer", fontSize: 12, color: COLORS.textPrimary,
            }}
            onMouseEnter={(e) => e.currentTarget.style.background = COLORS.white5}
            onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}
          >
            <Upload size={12} color={COLORS.textMuted} />
            Upload CSV
            <input type="file" accept=".csv" onChange={(e) => { handleCsvUpload(e); setShowUploadMenu(false); }} style={{ display: "none" }} />
          </label>
          <button
            onClick={() => { setImportScriptText(null); setShowImportModal(true); setShowUploadMenu(false); }}
            style={{
              display: "flex", alignItems: "center", gap: 8, padding: "7px 10px",
              borderRadius: 6, cursor: "pointer", fontSize: 12, color: COLORS.textPrimary,
              background: "transparent", border: "none", textAlign: "left", width: "100%",
            }}
            onMouseEnter={(e) => e.currentTarget.style.background = COLORS.white5}
            onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}
          >
            <FileCode2 size={12} color={COLORS.textMuted} />
            Import Script
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div style={{ height: "100vh", width: "100%", overflow: "hidden", display: "flex", flexDirection: "column", background: COLORS.bg, color: COLORS.textPrimary, fontFamily: "sans-serif" }}>
      {/* header rail */}
      <div style={{ borderBottom: `1px solid ${COLORS.border}`, background: COLORS.panel }}>
        <div
          style={{
            width: "100%",
            padding: "16px 24px",
            display: "flex",
            alignItems: "center",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 15 }}>
            <div
              style={{
                height: 34,
                width: 34,
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden",
              }}
            >
              <img src="/logo_privy.png" alt="Privy" style={{ height: 26, width: 26, objectFit: "contain" }} />
            </div>
            <span style={labelStyle}>Checkpoint Builder</span>
          </div>
          <div style={{ height: 16, width: 1, background: COLORS.border }} />
          <input
            value={flowName}
            onChange={(e) => setFlowName(e.target.value)}
            placeholder="Enter flow title here…"
            style={{
              background: "transparent",
              border: "none",
              borderBottom: `1px solid ${COLORS.border}`,
              outline: "none",
              fontSize: 16,
              fontWeight: 600,
              padding: "4px 2px",
              minWidth: 220,
              color: COLORS.textPrimary,
            }}
          />
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto" }}>
            <span style={labelStyle}>App ID</span>
            <input
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              style={{ ...inputStyle, width: 220 }}
            />
          </div>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          height: "100%",
          width: "100%",
          padding: "16px 24px",
          boxSizing: "border-box",
          display: "grid",
          gridTemplateColumns: "clamp(220px, 20vw, 300px) minmax(0, 1fr) clamp(320px, 26vw, 440px)",
          gridTemplateRows: "100%",
          gap: 20,
          overflow: "hidden",
        }}
        className="flow-builder-grid"
      >
        {/* Left: element library */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0, height: "100%" }}>
          <div style={labelStyle}>01 · Element Library</div>
          {elements.length > 0 && (
          <div style={{ ...panelStyle, padding: "16px 12px", display: "flex", flexDirection: "column", gap: 8, flexShrink: 0 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10, fontFamily: "monospace", color: COLORS.textMuted, textTransform: "uppercase", letterSpacing: "0.08em" }}>
                Element Source
                <span style={{ color: COLORS.amber, fontWeight: 700 }}>{elements.length}</span>
              </span>
              {renderUploadControl()}
            </div>
            {uploadedFileName && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 11,
                  fontFamily: "monospace",
                  color: COLORS.textFaint,
                  overflow: "hidden",
                }}
                title={uploadedFileName}
              >
                <FileCode2 size={11} style={{ flexShrink: 0 }} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{uploadedFileName}</span>
                <button
                  onClick={() => setShowCsvView(true)}
                  title="View uploaded CSV"
                  style={{
                    flexShrink: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 3,
                    borderRadius: 4,
                    border: "none",
                    background: "transparent",
                    cursor: "pointer",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = COLORS.white5)}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  <Eye size={11} color={COLORS.textMuted} />
                </button>
                <button
                  onClick={askDeleteFile}
                  title="Remove uploaded file"
                  style={{
                    flexShrink: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 3,
                    borderRadius: 4,
                    border: "none",
                    background: "transparent",
                    cursor: "pointer",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = COLORS.white5)}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  <Trash2 size={11} color="#f87171" />
                </button>
              </div>
            )}
          </div>
          )}

          {parseError && (
            <div style={{ fontSize: 12, color: "#f87171", fontFamily: "monospace", flexShrink: 0 }}>{parseError}</div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1, minHeight: 0 }}>
            {elements.length > 0 && (
              <div style={{ display: "flex", gap: 6, flexShrink: 0, alignItems: "center" }}>
                <input
                  value={elementSearch}
                  onChange={(e) => setElementSearch(e.target.value)}
                  placeholder="Search…"
                  style={{ ...inputStyle, flex: 1, minWidth: 0 }}
                />
                <select
                  value={bulkLocatorType}
                  onChange={(e) => setBulkLocatorType(e.target.value)}
                  style={{ ...inputStyle, padding: "4px 4px", fontSize: 11, color: COLORS.textMuted, width: 80 }}
                >
                  <option value="id">  id</option>
                  <option value="accessibility_id">  acc_id</option>
                  <option value="xpath">  xpath</option>
                </select>
                <button
                  onClick={askForceAllLocatorType}
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    borderRadius: 6,
                    border: `1px solid ${COLORS.border}`,
                    background: COLORS.black30,
                    color: COLORS.textMuted,
                    padding: "5px 8px",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  Apply
                </button>
              </div>
            )}

            {pageOrder.length === 0 && elementSearch && (
              <div style={{ fontSize: 12, color: COLORS.textFaint, fontStyle: "italic", padding: "0 4px", flexShrink: 0 }}>
                No elements match "{elementSearch}".
              </div>
            )}

            {elements.length === 0 && (
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 12,
                  padding: "24px 16px",
                  textAlign: "center",
                }}
              >
                <div style={{ position: "relative", width: 64, height: 64, display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      borderRadius: "50%",
                      background: "radial-gradient(circle, rgba(245,184,64,0.20) 0%, rgba(245,184,64,0) 70%)",
                      animation: "rocketGlow 2.4s ease-in-out infinite",
                    }}
                  />
                  <div
                    style={{
                      position: "relative",
                      height: 48,
                      width: 48,
                      borderRadius: 14,
                      background: COLORS.amberBg,
                      border: `1px solid ${COLORS.amberBorder}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Upload size={22} color={COLORS.amber} />
                  </div>
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.textPrimary }}>No elements yet</div>
                <div style={{ fontSize: 12, color: COLORS.textFaint, lineHeight: 1.6, maxWidth: 200 }}>
                  Upload a CSV or import an existing script to get started.
                </div>
                {renderUploadControl("cta")}
              </div>
            )}

            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6, paddingRight: 2 }}>
              {pageOrder.map((page) => {
                const isCollapsed = collapsedPages[page] !== false;
                return (
                  <div key={page} style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
                    <div
                      onClick={() => togglePageCollapsed(page)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 11,
                        fontFamily: "monospace",
                        letterSpacing: "0.08em",
                        textTransform: "uppercase",
                        color: COLORS.textPrimary,
                        padding: "2px 2px",
                        cursor: "pointer",
                        userSelect: "none",
                      }}
                    >
                      <ChevronRight
                        size={11}
                        color={COLORS.textFaint}
                        style={{
                          flexShrink: 0,
                          transform: isCollapsed ? "rotate(0deg)" : "rotate(90deg)",
                          transition: "transform 0.15s ease",
                        }}
                      />
                      {page}
                      <span style={{ color: COLORS.textFaint }}>({groupedElements[page].length})</span>
                      <span style={{ height: 1, flex: 1, background: COLORS.borderFaint }} />
                    </div>
                    {!isCollapsed &&
                      groupedElements[page].map((el) => (
                        <div key={el.uid} style={{ ...panelStyle, padding: 8, display: "flex", flexDirection: "column", gap: 6, minWidth: 0, maxWidth: "100%", boxSizing: "border-box" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span style={{ fontSize: 12, color: "#e4e4e7", fontWeight: 600 }}>{el.label}</span>
                            {el.isManual && (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontFamily: "monospace",
                                  color: "#93c5fd",
                                  background: "rgba(59,130,246,0.15)",
                                  border: "1px solid rgba(147,197,253,0.4)",
                                  borderRadius: 4,
                                  padding: "1px 5px",
                                }}
                              >
                                Manual
                              </span>
                            )}
                            <ElementTypeTag type={el.elementType} />
                          </div>
                          <ElementBadge el={el} />
                          <div style={{ display: "flex", gap: 4 }}>
                            {["id", "accessibility_id", "xpath"].map((t) => (
                              <button
                                key={t}
                                onClick={() => updateElementLocatorType(el.uid, t)}
                                style={{
                                  flex: 1,
                                  fontSize: 10,
                                  fontFamily: "monospace",
                                  fontWeight: 600,
                                  padding: "4px 0",
                                  borderRadius: 5,
                                  border: `1px solid ${el.locatorType === t ? COLORS.amberBorder : COLORS.border}`,
                                  background: el.locatorType === t ? COLORS.amberBg : "transparent",
                                  color: el.locatorType === t ? COLORS.amber : COLORS.textMuted,
                                  cursor: "pointer",
                                }}
                                title={t}
                              >
                                {t === "accessibility_id" ? "acc_id" : t}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Middle: flow canvas */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0, height: "100%" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, flexShrink: 0 }}>
            <div style={labelStyle}>02 · Flow Canvas</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {Object.entries(ACTION_META).map(([key, meta]) => {
                const Icon = meta.icon;
                const disabled = elements.length === 0 && key !== "swipe" && key !== "screenshot";
                return (
                  <button
                    key={key}
                    onClick={() => addStep(key)}
                    disabled={disabled}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                      fontSize: 11,
                      fontWeight: 600,
                      borderRadius: 6,
                      border: `1px solid ${meta.border}`,
                      color: meta.color,
                      background: meta.bg,
                      padding: "6px 10px",
                      opacity: disabled ? 0.3 : 1,
                      cursor: disabled ? "not-allowed" : "pointer",
                    }}
                  >
                    <Plus size={11} />
                    <Icon size={11} />
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>

          {steps.length > 0 && (
            <div
              style={{
                ...panelStyle,
                padding: "8px 10px",
                display: "flex",
                alignItems: "center",
                gap: 10,
                background: COLORS.black30,
                flexWrap: "wrap",
                flexShrink: 0,
              }}
            >
              {selectionMode ? (
                <>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: COLORS.textMuted, cursor: "pointer", userSelect: "none" }}>
                    <input
                      type="checkbox"
                      checked={selectedStepIds.length === steps.length}
                      onChange={toggleSelectAllSteps}
                      style={{ accentColor: COLORS.amber, cursor: "pointer" }}
                    />
                    Select all
                  </label>
                  <span style={{ fontSize: 11, color: COLORS.textFaint }}>
                    {selectedStepIds.length > 0 ? `${selectedStepIds.length} step(s) selected` : "nothing selected yet"}
                  </span>
                  <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                    <button
                      onClick={cancelSelectionMode}
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        borderRadius: 6,
                        border: `1px solid ${COLORS.border}`,
                        color: COLORS.textMuted,
                        background: "transparent",
                        padding: "5px 10px",
                        cursor: "pointer",
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      onClick={deleteSelectedSteps}
                      disabled={selectedStepIds.length === 0}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 11,
                        fontWeight: 600,
                        borderRadius: 6,
                        border: "1px solid rgba(248,113,113,0.4)",
                        color: "#f87171",
                        background: "rgba(248,113,113,0.12)",
                        padding: "5px 10px",
                        cursor: selectedStepIds.length === 0 ? "not-allowed" : "pointer",
                        opacity: selectedStepIds.length === 0 ? 0.35 : 1,
                      }}
                    >
                      <Trash2 size={11} />
                      Delete ({selectedStepIds.length})
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span style={{ fontSize: 11, color: COLORS.textFaint }}>{steps.length} steps total</span>
                  <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                    <button
                      onClick={askDeleteAll}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 11,
                        fontWeight: 600,
                        borderRadius: 6,
                        border: "1px solid rgba(248,113,113,0.4)",
                        color: "#f87171",
                        background: "transparent",
                        padding: "5px 10px",
                        cursor: "pointer",
                      }}
                    >
                      <Trash2 size={11} />
                      Delete All
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          <div ref={flowCanvasScrollRef} style={{ ...panelStyle, padding: 16, flex: 1, minHeight: 0, overflowY: "auto" }}>
            {steps.length === 0 ? (
              <div
                style={{
                  height: "100%",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 16,
                  color: COLORS.textFaint,
                  fontSize: 14,
                  padding: "64px 0",
                  textAlign: "center",
                }}
              >
                <div
                  style={{
                    position: "relative",
                    width: 88,
                    height: 88,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      borderRadius: "50%",
                      background: "radial-gradient(circle, rgba(245,184,64,0.20) 0%, rgba(245,184,64,0) 70%)",
                      animation: "rocketGlow 2.4s ease-in-out infinite",
                    }}
                  />
                  <div style={{ animation: "rocketFloat 2.4s ease-in-out infinite" }}>
                    <Waypoints size={40} color={COLORS.amber} strokeWidth={1.6} />
                  </div>
                </div>
                Add a step from the buttons above to start building the flow.
              </div>
            ) : (
              <div style={{ position: "relative" }}>
                <div
                  style={{
                    position: "absolute",
                    left: 19,
                    top: 24,
                    bottom: 24,
                    width: 1,
                    background: COLORS.border,
                  }}
                />
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {steps.map((step, i) => {
                    const meta = ACTION_META[step.action];
                    const Icon = meta.icon;
                    const isSelected = selectedStepIds.includes(step.id);
                    const isDragging = draggingStepIndex === i;
                    const showDropIndicator = dragOverStepIndex === i && draggingStepIndex !== null && draggingStepIndex !== i;
                    return (
                      <div
                        key={step.id}
                        draggable={!selectionMode}
                        onDragStart={(e) => handleStepDragStart(e, i)}
                        onDragEnter={(e) => handleStepDragEnter(e, i)}
                        onDragOver={handleStepDragOver}
                        onDrop={(e) => handleStepDrop(e, i)}
                        onDragEnd={handleStepDragEnd}
                        style={{ position: "relative", display: "flex", gap: 12, opacity: isDragging ? 0.4 : 1 }}
                      >
                        {showDropIndicator && (
                          <div
                            style={{
                              position: "absolute",
                              top: -7,
                              left: 40,
                              right: 0,
                              height: 2,
                              borderRadius: 2,
                              background: COLORS.amber,
                            }}
                          />
                        )}
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, flexShrink: 0 }}>
                          {selectionMode && (
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleStepSelection(step.id)}
                              style={{ accentColor: COLORS.amber, cursor: "pointer", position: "relative", zIndex: 10 }}
                            />
                          )}
                          {!selectionMode && (
                            <div
                              onMouseDown={() => {
                                dragHandleGrabbed.current = true;
                              }}
                              title="Drag to reorder"
                              style={{
                                cursor: "grab",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                padding: 2,
                                position: "relative",
                                zIndex: 10,
                              }}
                            >
                              <GripVertical size={14} color={COLORS.textFaint} />
                            </div>
                          )}
                          <div
                            style={{
                              position: "relative",
                              zIndex: 10,
                              height: 40,
                              width: 40,
                              flexShrink: 0,
                              borderRadius: "50%",
                              border: `1px solid ${meta.border}`,
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontFamily: "monospace",
                              fontSize: 11,
                              fontWeight: 700,
                              background: isSelected ? meta.bg : COLORS.panel,
                              color: meta.color,
                            }}
                          >
                            {String(i + 1).padStart(2, "0")}
                          </div>
                        </div>
                        <div
                          style={{
                            flex: 1,
                            borderRadius: 8,
                            border: `1px solid ${COLORS.border}`,
                            borderLeft: `3px solid ${meta.color}`,
                            background: COLORS.panel,
                            padding: 12,
                            display: "flex",
                            flexDirection: "column",
                            gap: 8,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: meta.color }}>
                              <Icon size={13} />
                              {meta.label}
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                              <button
                                onClick={() => moveStep(i, -1)}
                                disabled={i === 0}
                                style={{ padding: 4, borderRadius: 4, border: "none", background: "transparent", cursor: i === 0 ? "not-allowed" : "pointer", opacity: i === 0 ? 0.25 : 1 }}
                              >
                                <ArrowUp size={12} color="#a1a1aa" />
                              </button>
                              <button
                                onClick={() => moveStep(i, 1)}
                                disabled={i === steps.length - 1}
                                style={{
                                  padding: 4,
                                  borderRadius: 4,
                                  border: "none",
                                  background: "transparent",
                                  cursor: i === steps.length - 1 ? "not-allowed" : "pointer",
                                  opacity: i === steps.length - 1 ? 0.25 : 1,
                                }}
                              >
                                <ArrowDown size={12} color="#a1a1aa" />
                              </button>
                              <button onClick={() => duplicateStep(step.id)} title="Duplicate step" style={{ padding: 4, borderRadius: 4, border: "none", background: "transparent", cursor: "pointer" }}>
                                <Copy size={12} color="#a1a1aa" />
                              </button>
                              <button onClick={() => removeStep(step.id)} title="Delete step" style={{ padding: 4, borderRadius: 4, border: "none", background: "transparent", cursor: "pointer" }}>
                                <Trash2 size={12} color="#f87171" />
                              </button>
                            </div>
                          </div>

                          {step.action === "screenshot" ? (
                            <input
                              value={step.value || ""}
                              onChange={(e) => updateStep(step.id, { value: e.target.value })}
                              placeholder="screenshot name (optional)"
                              style={{ ...inputStyle, background: COLORS.black30, color: "#e4e4e7" }}
                            />
                          ) : step.action === "swipe" ? (
                            <select
                              value={step.direction}
                              onChange={(e) => updateStep(step.id, { direction: e.target.value })}
                              style={{ ...inputStyle, background: COLORS.black30, color: "#e4e4e7" }}
                            >
                              <option value="up">Swipe Up</option>
                              <option value="down">Swipe Down</option>
                            </select>
                          ) : (
                            <ElementCombobox
                              elementsByPage={allElementsByPage}
                              value={step.elementUid}
                              onChange={(newUid) => {
                                updateStep(step.id, { elementUid: newUid });
                                scrollGeneratedCodeToBottom();
                              }}
                              colors={COLORS}
                              baseStyle={{ ...inputStyle, background: COLORS.black30, color: "#e4e4e7" }}
                              onCreateElement={handleCreateManualElement}
                              onUpdateElement={handleUpdateElement}
                              otherUsageCount={
                                step.elementUid
                                  ? steps.filter((s) => s.id !== step.id && s.elementUid === step.elementUid).length
                                  : 0
                              }
                            />
                          )}

                          {!step.elementUid && step.unmatchedLabel && (
                            <div style={{ fontSize: 10, fontFamily: "monospace", color: "#fbbf24" }}>
                              ⚠ Imported label "{step.unmatchedLabel}" — select the matching element above.
                            </div>
                          )}

                          {step.action === "input" && (
                            <input
                              value={step.value}
                              onChange={(e) => updateStep(step.id, { value: e.target.value })}
                              placeholder="Text to input…"
                              style={{ ...inputStyle, background: COLORS.black30, color: "#e4e4e7" }}
                            />
                          )}

                          {step.action === "assert" && (
                            <>
                              <div style={{ fontSize: 11, color: COLORS.textMuted, fontStyle: "italic" }}>
                                Assert: element must be visible on screen
                              </div>
                              <div style={{ fontSize: 11, fontStyle: "italic", color: COLORS.textMuted }}>
                                Optional text check (element text just needs to contain either one)
                              </div>
                              <div style={{ display: "flex", gap: 8 }}>
                                <input
                                  value={step.textEn || ""}
                                  onChange={(e) => updateStep(step.id, { textEn: e.target.value })}
                                  placeholder="Expected text (EN)"
                                  style={{ ...inputStyle, flex: 1, background: COLORS.black30, color: "#e4e4e7" }}
                                />
                                <input
                                  value={step.textId || ""}
                                  onChange={(e) => updateStep(step.id, { textId: e.target.value })}
                                  placeholder="Expected text (ID)"
                                  style={{ ...inputStyle, flex: 1, background: COLORS.black30, color: "#e4e4e7" }}
                                />
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: code output */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0, height: "100%" }}>
          <div style={labelStyle}>03 · Generated Code</div>
          <div style={{ ...panelStyle, background: COLORS.panelDeep, overflow: "hidden", display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
            <div style={{ display: "flex", alignItems: "center", borderBottom: `1px solid ${COLORS.border}`, background: COLORS.panel }}>
              <button
                onClick={() => setActiveOutputTab("code")}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "8px 12px",
                  fontSize: 12,
                  fontWeight: 600,
                  border: "none",
                  borderBottom: `2px solid ${activeOutputTab === "code" ? COLORS.amber : "transparent"}`,
                  color: activeOutputTab === "code" ? COLORS.amber : COLORS.textMuted,
                  background: "transparent",
                  cursor: "pointer",
                }}
              >
                <FileCode2 size={12} />
                Test File
              </button>
              <button
                onClick={() => setActiveOutputTab("run")}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "8px 12px",
                  fontSize: 12,
                  fontWeight: 600,
                  border: "none",
                  borderBottom: `2px solid ${activeOutputTab === "run" ? COLORS.amber : "transparent"}`,
                  color: activeOutputTab === "run" ? COLORS.amber : COLORS.textMuted,
                  background: "transparent",
                  cursor: "pointer",
                }}
              >
                <Terminal size={12} />
                Run
                {runStatus !== "idle" && (
                  <span
                    style={{
                      display: "inline-block",
                      height: 6,
                      width: 6,
                      borderRadius: "50%",
                      background:
                        runStatus === "running" ? COLORS.amber : runStatus === "success" ? "#4ade80" : "#f87171",
                      animation: runStatus === "running" ? "rocketGlow 1.2s ease-in-out infinite" : "none",
                    }}
                  />
                )}
              </button>
              {activeOutputTab === "code" && (
                <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4, paddingRight: 8 }}>
                  <button onClick={handleCopy} title="Copy" style={{ padding: 6, borderRadius: 4, border: "none", background: "transparent", cursor: "pointer" }}>
                    {copied ? <Check size={13} color="#4ade80" /> : <Copy size={13} color="#a1a1aa" />}
                  </button>
                  <button onClick={handleDownload} title="Download" style={{ padding: 6, borderRadius: 4, border: "none", background: "transparent", cursor: "pointer" }}>
                    <Download size={13} color="#a1a1aa" />
                  </button>
                </div>
              )}
              {activeOutputTab === "run" && (
                <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4, paddingRight: 8 }}>
                  <button
                    onClick={handleCopyRunOutput}
                    title="Copy"
                    disabled={!runOutput}
                    style={{ padding: 6, borderRadius: 4, border: "none", background: "transparent", cursor: runOutput ? "pointer" : "default", opacity: runOutput ? 1 : 0.35 }}
                  >
                    {runCopied ? <Check size={13} color="#4ade80" /> : <Copy size={13} color="#a1a1aa" />}
                  </button>
                  <button
                    onClick={handleClearRunOutput}
                    title="Clear"
                    disabled={!runOutput}
                    style={{ padding: 6, borderRadius: 4, border: "none", background: "transparent", cursor: runOutput ? "pointer" : "default", opacity: runOutput ? 1 : 0.35 }}
                  >
                    <Trash2 size={13} color="#a1a1aa" />
                  </button>
                  <button
                    onClick={isRunning ? handleStopRun : handleRun}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12,
                      fontWeight: 700,
                      borderRadius: 6,
                      border: `1px solid ${isRunning ? "rgba(248,113,113,0.5)" : COLORS.amberBorder}`,
                      color: isRunning ? "#f87171" : COLORS.amber,
                      background: isRunning ? "rgba(248,113,113,0.12)" : COLORS.amberBg,
                      padding: "5px 12px",
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {isRunning ? (
                      <>
                        <Square size={12} />
                        Stop
                      </>
                    ) : (
                      <>
                        <Play size={12} />
                        Run
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
            {activeOutputTab === "code" ? (
              <>
                <div style={{ padding: "6px 12px", borderBottom: `1px solid ${COLORS.borderFaint}` }}>
                  {isEditingFilename ? (
                    <input
                      autoFocus
                      value={filenameDraft}
                      onChange={(e) => setFilenameDraft(e.target.value)}
                      onBlur={saveFilenameDraft}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                        if (e.key === "Escape") setIsEditingFilename(false);
                      }}
                      style={{
                        width: "100%",
                        background: COLORS.black30,
                        border: `1px solid ${COLORS.amberBorder}`,
                        borderRadius: 4,
                        padding: "2px 6px",
                        fontSize: 10,
                        fontFamily: "monospace",
                        color: COLORS.textPrimary,
                        outline: "none",
                        boxSizing: "border-box",
                      }}
                    />
                  ) : (
                    <span
                      onClick={startEditFilename}
                      title="Click to rename"
                      style={{ fontSize: 10, fontFamily: "monospace", color: COLORS.textFaint, cursor: "text" }}
                    >
                      {testFilename}
                    </span>
                  )}
                </div>
                <pre
                  ref={generatedCodeScrollRef}
                  style={{
                    flex: 1,
                    overflow: "auto",
                    padding: 12,
                    fontSize: 11,
                    lineHeight: 1.6,
                    fontFamily: "monospace",
                    color: "#d4d4d8",
                    whiteSpace: "pre",
                    margin: 0,
                  }}
                >
                  {testCode}
                </pre>
              </>
            ) : (
              <>
                <div
                  style={{
                    padding: "10px 12px",
                    borderBottom: `1px solid ${COLORS.borderFaint}`,
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 8,
                    alignItems: "flex-end",
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, flex: "1 1 160px", minWidth: 140 }}>
                    <label style={{ fontSize: 10, color: COLORS.textFaint }}>Appium Server</label>
                    <input
                      value={appiumServer}
                      onChange={(e) => setAppiumServer(e.target.value)}
                      placeholder="http://127.0.0.1:4723/wd/hub"
                      style={inputStyle}
                    />
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, flex: "1 1 120px", minWidth: 110 }}>
                    <label style={{ fontSize: 10, color: COLORS.textFaint }}>Device UDID</label>
                    <input
                      value={deviceUdid}
                      onChange={(e) => setDeviceUdid(e.target.value)}
                      placeholder="emulator-5554"
                      style={inputStyle}
                    />
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 96 }}>
                    <label style={{ fontSize: 10, color: COLORS.textFaint }}>Platform</label>
                    <select
                      value={platformName}
                      onChange={(e) => setPlatformName(e.target.value)}
                      style={{ ...inputStyle, cursor: "pointer" }}
                    >
                      <option value="Android">Android</option>
                      <option value="iOS">iOS</option>
                    </select>
                  </div>
                </div>
                {runStatus !== "idle" && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "8px 12px",
                      borderBottom: `1px solid ${COLORS.borderFaint}`,
                      background:
                        runStatus === "running"
                          ? COLORS.amberBg
                          : runStatus === "success"
                          ? "rgba(74,222,128,0.12)"
                          : "rgba(248,113,113,0.12)",
                      color: runStatus === "running" ? COLORS.amber : runStatus === "success" ? "#4ade80" : "#f87171",
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    {runStatus === "running" && <Loader2 size={13} className="run-spinner" />}
                    {runStatus === "success" && <CheckCircle2 size={13} />}
                    {(runStatus === "failed" || runStatus === "error") && <XCircle size={13} />}
                    {runStatus === "running" && "Running…"}
                    {runStatus === "success" && "Passed"}
                    {runStatus === "failed" && "Failed"}
                    {runStatus === "error" && "Could not run"}
                  </div>
                )}
                <div
                  ref={runOutputScrollRef}
                  style={{
                    flex: 1,
                    overflow: "auto",
                    padding: 12,
                    fontSize: 11,
                    lineHeight: 1.6,
                    fontFamily: "monospace",
                    color: "#d4d4d8",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {runOutputLines.map((line, i) => (
                    <div key={i} style={line.color ? { color: line.color, fontWeight: 600 } : undefined}>
                      {line.text || " "}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <div
        style={{
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          height: 32,
          marginBottom: 8,
          fontSize: 10,
          fontFamily: "monospace",
          color: COLORS.textFaint,
        }}
      >
        © 2026 Dendy Pratama
      </div>

      <style>{`
        #root {
          width: 100%;
          max-width: 100%;
        }
        * {
          box-sizing: border-box;
        }
        @keyframes rocketFloat {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-8px); }
        }
        @keyframes rocketGlow {
          0%, 100% { opacity: 0.5; transform: scale(0.9); }
          50% { opacity: 1; transform: scale(1.1); }
        }
        @keyframes runSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .run-spinner {
          animation: runSpin 0.8s linear infinite;
        }
        @media (max-width: 1024px) {
          .flow-builder-grid {
            grid-template-columns: 1fr !important;
          }
        }
        .page-filter-scroll::-webkit-scrollbar {
          height: 5px;
        }
        .page-filter-scroll::-webkit-scrollbar-track {
          background: transparent;
        }
        .page-filter-scroll::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.2);
          border-radius: 3px;
        }
        .element-list-scroll::-webkit-scrollbar {
          width: 8px;
        }
        .element-list-scroll::-webkit-scrollbar-track {
          background: transparent;
        }
        .element-list-scroll::-webkit-scrollbar-thumb {
          background: rgba(245, 184, 64, 0.35);
          border-radius: 4px;
        }
        .element-list-scroll::-webkit-scrollbar-thumb:hover {
          background: rgba(245, 184, 64, 0.55);
        }
      `}</style>

      {confirmDeleteAll && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
          }}
          onClick={cancelDeleteAll}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              ...panelStyle,
              width: 340,
              maxWidth: "90vw",
              padding: 20,
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div
                style={{
                  height: 32,
                  width: 32,
                  borderRadius: 8,
                  background: "rgba(248,113,113,0.15)",
                  border: "1px solid rgba(248,113,113,0.4)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Trash2 size={15} color="#f87171" />
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#e4e4e7" }}>Delete all steps?</div>
            </div>
            <div style={{ fontSize: 12, color: COLORS.textMuted, lineHeight: 1.6 }}>
              All {steps.length} steps in flow "{flowName || "this flow"}" will be permanently deleted. This action cannot be undone.
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button
                onClick={cancelDeleteAll}
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: `1px solid ${COLORS.border}`,
                  color: COLORS.textMuted,
                  background: "transparent",
                  padding: "7px 14px",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                onClick={deleteAllSteps}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 12,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: "1px solid rgba(248,113,113,0.5)",
                  color: "#fff",
                  background: "#dc2626",
                  padding: "7px 14px",
                  cursor: "pointer",
                }}
              >
                <Trash2 size={12} />
                Yes, Delete All
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteFile && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
          }}
          onClick={cancelDeleteFile}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              ...panelStyle,
              width: 340,
              maxWidth: "90vw",
              padding: 20,
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div
                style={{
                  height: 32,
                  width: 32,
                  borderRadius: 8,
                  background: "rgba(248,113,113,0.15)",
                  border: "1px solid rgba(248,113,113,0.4)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Trash2 size={15} color="#f87171" />
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#e4e4e7" }}>Remove uploaded file?</div>
            </div>
            <div style={{ fontSize: 12, color: COLORS.textMuted, lineHeight: 1.6 }}>
              "{uploadedFileName}" and all {elements.length} parsed element{elements.length === 1 ? "" : "s"} will be removed. Steps using
              these elements will need a new element selected. This action cannot be undone.
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button
                onClick={cancelDeleteFile}
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: `1px solid ${COLORS.border}`,
                  color: COLORS.textMuted,
                  background: "transparent",
                  padding: "7px 14px",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                onClick={deleteUploadedFile}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 12,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: "1px solid rgba(248,113,113,0.5)",
                  color: "#fff",
                  background: "#dc2626",
                  padding: "7px 14px",
                  cursor: "pointer",
                }}
              >
                <Trash2 size={12} />
                Yes, Remove
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmForceType && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
          }}
          onClick={cancelForceAllLocatorType}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              ...panelStyle,
              width: 340,
              maxWidth: "90vw",
              padding: 20,
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div
                style={{
                  height: 32,
                  width: 32,
                  borderRadius: 8,
                  background: COLORS.amberBg,
                  border: `1px solid ${COLORS.amberBorder}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <ListChecks size={15} color={COLORS.amber} />
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#e4e4e7" }}>Force locator type for all elements?</div>
            </div>
            <div style={{ fontSize: 12, color: COLORS.textMuted, lineHeight: 1.6 }}>
              All {elements.length} element{elements.length === 1 ? "" : "s"} will be switched to <strong style={{ color: COLORS.amber }}>{bulkLocatorType}</strong>,
              overwriting any type set individually per element. This action cannot be undone.
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button
                onClick={cancelForceAllLocatorType}
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: `1px solid ${COLORS.border}`,
                  color: COLORS.textMuted,
                  background: "transparent",
                  padding: "7px 14px",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                onClick={confirmForceAllLocatorType}
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: `1px solid ${COLORS.amberBorder}`,
                  color: "#1a1d23",
                  background: COLORS.amber,
                  padding: "7px 14px",
                  cursor: "pointer",
                }}
              >
                Yes, Apply
              </button>
            </div>
          </div>
        </div>
      )}

      {showCsvView && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
          }}
          onClick={() => setShowCsvView(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              ...panelStyle,
              width: 1100,
              maxWidth: "95vw",
              maxHeight: "80vh",
              padding: 20,
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 22, flexShrink: 0 }}>
              <div
                style={{
                  height: 32,
                  width: 32,
                  borderRadius: 8,
                  background: COLORS.amberBg,
                  border: `1px solid ${COLORS.amberBorder}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Eye size={15} color={COLORS.amber} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: "#e4e4e7" }}>Uploaded CSV</div>
                <div style={{ fontSize: 11, fontFamily: "monospace", color: COLORS.textFaint, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {uploadedFileName || "(pasted, no file)"}
                </div>
              </div>
              <button
                onClick={() => setShowCsvView(false)}
                style={{ flexShrink: 0, padding: 4, borderRadius: 4, border: "none", background: "transparent", cursor: "pointer" }}
              >
                <X size={16} color={COLORS.textMuted} />
              </button>
            </div>

            {csvPreview ? (
              <>
                <div style={{ fontSize: 11, color: COLORS.textMuted, flexShrink: 0 }}>
                  {csvPreview.hasHeader ? (
                    <>
                      Header detected — locator column: <strong style={{ color: COLORS.amber }}>{csvPreview.locatorKey}</strong> ·{" "}
                      {csvPreview.rows.length - 1} data row{csvPreview.rows.length - 1 === 1 ? "" : "s"}
                    </>
                  ) : (
                    <>No header row detected — read as positional columns (id, label, page) · {csvPreview.rows.length} row{csvPreview.rows.length === 1 ? "" : "s"}</>
                  )}
                </div>
                <div style={{ overflow: "auto", border: `1px solid ${COLORS.border}`, borderRadius: 8, flex: 1, minHeight: 0 }}>
                  <table style={{ borderCollapse: "collapse", tableLayout: "fixed", fontSize: 11, fontFamily: "monospace", width: "100%" }}>
                    <tbody>
                      {csvPreview.rows.map((row, rIdx) => {
                        const isHeaderRow = csvPreview.hasHeader && rIdx === 0;
                        return (
                          <tr key={rIdx} style={{ background: isHeaderRow ? COLORS.amberBg : rIdx % 2 === 0 ? "transparent" : COLORS.white5 }}>
                            {Array.from({ length: csvPreview.columnCount }).map((_, cIdx) => (
                              <td
                                key={cIdx}
                                title={row[cIdx] ?? ""}
                                style={{
                                  width: `${100 / csvPreview.columnCount}%`,
                                  padding: "6px 10px",
                                  borderBottom: `1px solid ${COLORS.borderFaint}`,
                                  borderRight: cIdx < csvPreview.columnCount - 1 ? `1px solid ${COLORS.borderFaint}` : "none",
                                  color: isHeaderRow ? COLORS.amber : "#d4d4d8",
                                  fontWeight: isHeaderRow ? 700 : 400,
                                  whiteSpace: "nowrap",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                }}
                              >
                                {row[cIdx] ?? ""}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div style={{ fontSize: 12, color: COLORS.textFaint, fontStyle: "italic" }}>
                No CSV content to preview — elements were parsed from JSON input.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---- Import Script Modal ---- */}
      {showImportModal && (() => {
        const preview = importScriptText ? parseGeneratedScript(importScriptText) : null;

        const readFile = (file, setter) => {
          const r = new FileReader();
          r.onload = (e) => setter(e.target.result);
          r.readAsText(file);
        };

        const handleConfirm = () => {
          if (!preview) return;
          const hasExistingWork = elements.length > 0 || steps.length > 0;
          if (hasExistingWork) {
            const ok = window.confirm(
              `This will replace your current flow (${elements.length} elements, ${steps.length} steps) with the imported script. This cannot be undone. Continue?`
            );
            if (!ok) return;
          }
          setAppId(preview.appId || appId);
          setElements(preview.elements);
          setFlowName(preview.flowName || "");
          setSteps(preview.steps);
          setShowImportModal(false);
        };

        const fileBoxStyle = (filled) => ({
          padding: "10px 12px", borderRadius: 8,
          border: `1px dashed ${filled ? "rgba(99,102,241,0.6)" : COLORS.border}`,
          background: filled ? "rgba(99,102,241,0.08)" : COLORS.panelDeep,
          cursor: "pointer", fontSize: 12, color: filled ? "#a5b4fc" : COLORS.textFaint,
          display: "flex", alignItems: "center", gap: 8,
        });

        return (
          <div
            style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200 }}
            onClick={() => setShowImportModal(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ ...panelStyle, width: 420, maxWidth: "92vw", padding: 24, display: "flex", flexDirection: "column", gap: 16 }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ height: 32, width: 32, borderRadius: 8, background: "rgba(99,102,241,0.15)", border: "1px solid rgba(99,102,241,0.4)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <FileCode2 size={15} color="#a5b4fc" />
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.textPrimary }}>Import Python Script</div>
                <button onClick={() => setShowImportModal(false)} style={{ marginLeft: "auto", background: "none", border: "none", cursor: "pointer", color: COLORS.textFaint, padding: 4 }}>
                  <X size={15} />
                </button>
              </div>

              <div style={{ fontSize: 12, color: COLORS.textMuted, lineHeight: 1.6 }}>
                Select an existing generated <span style={{ background: COLORS.panelDeep, padding: "1px 5px", borderRadius: 3, color: "#a5b4fc", fontFamily: "monospace" }}>test_xxx.py</span> script (locators + test in one file).
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <label style={fileBoxStyle(!!importScriptText)}>
                  <FileCode2 size={13} />
                  {importScriptText
                    ? `✓ Loaded — ${preview.elements.length} elements, ${preview.steps.length} steps found`
                    : "Click to select script file…"}
                  <input type="file" accept=".py" style={{ display: "none" }}
                    onChange={(e) => { if (e.target.files[0]) readFile(e.target.files[0], setImportScriptText); }} />
                </label>
              </div>

              {preview && (
                <div style={{ background: COLORS.panelDeep, border: `1px solid ${COLORS.borderFaint}`, borderRadius: 8, padding: "10px 14px", fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ color: COLORS.textMuted, fontWeight: 600, marginBottom: 4 }}>Preview</div>
                  {preview.appId && <div style={{ color: COLORS.textFaint }}>App ID: <span style={{ color: COLORS.textPrimary }}>{preview.appId}</span></div>}
                  <div style={{ color: COLORS.textFaint }}>Elements: <span style={{ color: "#6ee7a0" }}>{preview.elements.length}</span></div>
                  {preview.flowName && <div style={{ color: COLORS.textFaint }}>Flow name: <span style={{ color: COLORS.textPrimary }}>{preview.flowName}</span></div>}
                  <div style={{ color: COLORS.textFaint }}>Steps: <span style={{ color: "#7ba3ff" }}>{preview.steps.length}</span></div>
                  {preview.steps.some((s) => !s.elementUid && s.action !== "swipe" && s.action !== "screenshot") && (
                    <div style={{ color: "#fbbf24", marginTop: 4 }}>⚠ Some steps could not match an element — check after import.</div>
                  )}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button onClick={() => setShowImportModal(false)} style={{ fontSize: 12, fontWeight: 600, padding: "7px 16px", borderRadius: 6, border: `1px solid ${COLORS.border}`, background: "transparent", color: COLORS.textMuted, cursor: "pointer" }}>
                  Cancel
                </button>
                <button
                  onClick={handleConfirm}
                  disabled={!preview || preview.elements.length === 0}
                  style={{ fontSize: 12, fontWeight: 600, padding: "7px 16px", borderRadius: 6, border: "1px solid rgba(99,102,241,0.5)", background: preview && preview.elements.length > 0 ? "rgba(99,102,241,0.25)" : "rgba(99,102,241,0.05)", color: preview && preview.elements.length > 0 ? "#a5b4fc" : COLORS.textFaint, cursor: preview && preview.elements.length > 0 ? "pointer" : "not-allowed" }}
                >
                  Load into Builder
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
