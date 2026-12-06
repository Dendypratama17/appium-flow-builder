# Appium Flow Builder

**A visual, no-code builder that turns mobile test steps into ready-to-run Appium (Python) tests — and runs them on a real device or emulator from the browser.**

![Appium Flow Builder](docs/screenshot.png)

Built by a QA engineer to cut the time spent hand-writing locators, waits and boilerplate for Android and iOS UI tests.

---

## Features

- **Drag-and-drop flow canvas**: build a test from steps — Tap, Input Text, Assert, Swipe, Screenshot.
- **Element library**: import elements from a CSV file or JSON (resource ID, XPath or accessibility ID), grouped by screen.
- **Self-contained test file**: generates one Python file with imports, locators, a retry helper and the test function — copy or download it straight into a pytest project.
- **One-click Run**: sends the generated script to a local runner and streams the Appium output live in the browser; Stop at any time.
- **Android and iOS**: UiAutomator2 and XCUITest capabilities.

## Tech stack

React 19 · Vite · Node.js (Express runner) · Python · Appium 2 · pytest

---

## Getting started

### Prerequisites

- Node.js 18+
- Python 3.8+ with `pip install Appium-Python-Client pytest`
- Appium 2.x server running (`appium`)
- Android SDK + ADB (Android) or Xcode (iOS), with a device or emulator connected

### Install and run

```bash
git clone https://github.com/Dendypratama17/appium-flow-builder.git
cd appium-flow-builder
npm install
npm run dev
```

Open `http://localhost:5173`. The **Run** feature is served by the same dev server — no separate process needed.

> Optional: `npm run runner` starts `runner-server.cjs` on port 4000 as a standalone runner, for example when serving the `vite build` output from another host. Put its address in the **Runner URL** field on the Run tab.

---

## How to use

1. **Load elements** — upload a CSV or paste JSON, then click **Parse Elements**.

   ```csv
   id,label,page
   btn_login,Login Button,Login
   input_username,Username Field,Login
   tv_home_title,Home Title,Home
   ```

   | Column | Required | Notes |
   |---|---|---|
   | `id` | Yes | Resource ID, or an XPath when it starts with `//` |
   | `label` | No | Readable name (defaults to `id`) |
   | `page` | No | Screen name (defaults to `General`) |

2. **Build the flow** — add Tap, Input Text, Assert, Swipe and Screenshot steps on the canvas.
3. **Get the code** — the **Test File** tab shows the generated Python test; use **Copy** or **Download**.
4. **Run it** — on the **Run** tab, fill in the Appium server (default `http://127.0.0.1:4723/wd/hub`), device UDID and platform, then click **Run**.

### Using the downloaded file in your own pytest project

The downloaded test expects a `driver` fixture. A minimal `conftest.py`:

```python
import os, pytest
from appium import webdriver
from appium.options.android import UiAutomator2Options

@pytest.fixture(scope="module")
def driver():
    options = UiAutomator2Options()
    options.set_capability("udid", os.getenv("DEVICE_UDID", "emulator-5554"))
    options.set_capability("noReset", True)
    d = webdriver.Remote(os.getenv("APPIUM_SERVER", "http://127.0.0.1:4723/wd/hub"), options=options)
    yield d
    d.quit()
```

---

## Project structure

```
appium-flow-builder/
├── src/
│   ├── MobileFlowBuilder.jsx   # main UI: element library, canvas, code generator, runner client
│   ├── App.jsx
│   └── main.jsx
├── runner-server.cjs           # optional standalone runner (port 4000)
├── vite.config.js              # dev server + built-in runner middleware
└── package.json
```

## Runner configuration

| Variable | Default | Notes |
|---|---|---|
| `RUNNER_PORT` | `4000` | Port for the standalone `runner-server.cjs` |

The runner writes each script to `.runner-tmp/` (git-ignored) and runs it with `python3`.

---

## Author

**Dendy Pratama** — Senior QA Engineer · [Portfolio](https://dendypratama17.github.io) · [LinkedIn](https://www.linkedin.com/in/dendypratama)
