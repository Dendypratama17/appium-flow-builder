# QA Mobile Flow Builder

Visual tool untuk membuat Test File Appium (Python) secara otomatis dari UI, tanpa perlu menulis kode manual.

---

## Fitur

- Drag-and-drop flow builder untuk langkah-langkah test (Tap, Input Text, Assert, Swipe)
- Auto-generate satu file test Python yang self-contained (import, locator, helper, dan fungsi test dalam satu file — siap copy-paste)
- Import element dari JSON atau upload file CSV
- Copy & download kode hasil generate

---

## Prasyarat

Pastikan sudah terinstall:

- [Node.js](https://nodejs.org/) v18+
- [Python](https://www.python.org/) 3.8+
- [Appium](https://appium.io/) 2.x
- [pytest](https://pytest.org/)
- Appium Python Client: `pip install Appium-Python-Client`
- Android SDK + ADB (untuk testing Android)

---

## Setup

### 1. Clone repo

```bash
git clone https://github.com/Dendypratama17/mobile-flow-builder.git
cd mobile-flow-builder
```

### 2. Install dependencies

```bash
npm install
```

### 3. (Opsional) Project automation Python untuk hasil Copy/Download

Fitur **Run** (lihat bagian 4 di bawah) tidak butuh apa pun ini — script yang dikirim ke runner sudah self-contained (driver Appium dibuat inline dari Runner URL/UDID/Platform yang kamu isi di tool).

Bagian ini hanya relevan kalau kamu juga memakai tombol **Copy**/**Download** di tab **Test File** untuk menyimpan hasil generate sebagai file pytest ke project automation kamu sendiri (yang dijalankan manual lewat `pytest`, di luar tool ini). Kalau begitu, project itu butuh `conftest.py` dengan fixture `driver`, contoh:

```python
import os
import time
import warnings

import pytest
from appium import webdriver
from appium.options.android import UiAutomator2Options
from appium.options.ios import XCUITestOptions

warnings.filterwarnings("ignore", category=DeprecationWarning)

APPIUM_SERVER = os.getenv("APPIUM_SERVER", "http://127.0.0.1:4723/wd/hub")
DEVICE_UDID = os.getenv("DEVICE_UDID", "emulator-5554")  # ganti sesuai device kamu
PLATFORM_NAME = os.getenv("PLATFORM_NAME", "Android")

os.makedirs("screenshots", exist_ok=True)


@pytest.fixture(scope="module")
def driver():
    if PLATFORM_NAME.lower() == "ios":
        options = XCUITestOptions()
        options.set_capability("platformName", "iOS")
        options.set_capability("automationName", "XCUITest")
    else:
        options = UiAutomator2Options()
        options.set_capability("platformName", "Android")
        options.set_capability("automationName", "UiAutomator2")

    options.set_capability("udid", DEVICE_UDID)
    options.set_capability("noReset", True)

    d = webdriver.Remote(APPIUM_SERVER, options=options)
    yield d
    d.quit()


@pytest.hookimpl(tryfirst=True, hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    rep = outcome.get_result()
    if rep.when == "call" and rep.failed:
        driver = item.funcargs.get("driver")
        if driver:
            timestamp = time.strftime("%Y%m%d-%H%M%S")
            filename = f"screenshots/FAILED_{item.name}_{timestamp}.png"
            driver.save_screenshot(filename)
            print(f"\nScreenshot saved: {filename}")
```

---

## Menjalankan Aplikasi

```bash
npm run dev
```

Buka browser ke `http://localhost:5173`. Cukup satu proses ini — fitur **Run** (lihat bagian "4. Run Test" di bawah) sudah otomatis tersedia lewat dev server yang sama, jadi tidak perlu menjalankan `runner-server.cjs` atau menyiapkan project Python apa pun secara terpisah.

Script yang dijalankan bersifat self-contained: server Appium, UDID, dan platform yang kamu isi di tab Run langsung dipakai untuk membuat driver session-nya — tidak ada file/project lokal yang dibaca. Runner cuma menulis script itu ke folder scratch `.runner-tmp/` (gitignored) lalu menjalankannya dengan `python3`.

> Pastikan Appium server juga sudah jalan dan device/emulator terhubung (`adb devices`).

### Runner Server standalone (opsional)

`runner-server.cjs` masih tersedia sebagai alternatif berdiri sendiri — berguna kalau kamu men-serve hasil `vite build` (folder `dist/`) lewat static file host lain yang tidak menjalankan Vite, atau ingin runner-nya berjalan di mesin/port terpisah. Kalau dipakai, isi field **Runner URL** di tab Run dengan alamatnya:

```bash
node /path/to/mobile-flow-builder/runner-server.cjs
```

Runner akan berjalan di `http://localhost:4000`.

---

## Cara Pakai

### 1. Input Element

Ada dua cara memasukkan element:

**Upload CSV** — klik tombol `Upload CSV` dan pilih file `.csv` dengan format:

```
id,label,page
btn_login,Login Button,Login
input_username,Username Field,Login
tv_home_title,Home Title,Home
```

**Paste JSON** — paste langsung di textarea:

```json
[
  {"id": "btn_login", "label": "Login Button", "page": "Login"},
  {"id": "input_username", "label": "Username Field", "page": "Login"}
]
```

Klik **Parse Elements** untuk memuat element.

### 2. Build Flow

Tambahkan langkah-langkah test di Flow Canvas menggunakan tombol:
- **Tap** — klik/tap element
- **Input Text** — isi field dengan teks
- **Assert** — verifikasi element tampil
- **Swipe** — swipe layar

### 3. Generated Code

Satu file test Python (self-contained: import, locator, helper, dan fungsi test) otomatis terbentuk di panel kanan. Klik **Copy** atau **Download** untuk menyimpan kode.

### 4. Run Test (via Runner Server)

Buka tab **Run** di panel kanan (sebelah tab Test File):

1. Biarkan **Runner URL** kosong (pakai dev server yang sama) — isi hanya kalau kamu pakai `runner-server.cjs` standalone di mesin/port lain.
2. Isi **Appium Server** (default `http://127.0.0.1:4723/wd/hub`).
3. Isi **Device UDID**.
4. Pilih **Platform** (`Android`/`iOS`).
5. Pastikan Appium server-nya sudah jalan.
6. Klik **Run** — tool men-generate script Python yang sudah lengkap dengan setup driver Appium (bukan hasil di tab Test File — itu format pytest untuk project terpisah), mengirimkannya ke runner, lalu outputnya di-stream live ke console di tab Run. Klik **Stop** untuk menghentikan proses yang sedang berjalan.

---

## Format CSV

| Kolom | Wajib | Keterangan |
|-------|-------|------------|
| `id` | Ya | Resource ID element (atau XPath jika diawali `//`) |
| `label` | Tidak | Nama deskriptif element (default: sama dengan id) |
| `page` | Tidak | Nama halaman/screen (default: `General`) |

---

## Struktur Project

```
mobile-flow-builder/
├── src/
│   ├── MobileFlowBuilder.jsx   # komponen utama
│   ├── App.jsx
│   └── main.jsx
├── runner-server.cjs           # local runner server untuk pytest
├── package.json
└── vite.config.js
```

---

## Environment Variables Runner

Server Appium, UDID, dan platform diisi langsung di tab Run pada tool (dan sudah baked-in ke script yang dikirim) — jadi tidak perlu env var untuk itu. Yang tersisa cuma konfigurasi runner itu sendiri (dipakai baik oleh middleware `npm run dev` maupun `runner-server.cjs` standalone):

| Variable | Default | Keterangan |
|----------|---------|------------|
| `RUNNER_PORT` | `4000` | Port runner server (`runner-server.cjs` standalone saja) |
| `PYTHON_BIN` | `python3` | Command Python yang dipakai untuk menjalankan script |
