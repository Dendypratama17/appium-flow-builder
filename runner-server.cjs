// QA Runner — standalone local server for the Mobile Flow Builder tool.
//
// This runs ON YOUR MACHINE ONLY. It's an alternative to the runner
// middleware built into `npm run dev` — use this instead when you're serving
// a `vite build` output from a static host that isn't Vite (so no dev/preview
// server is around to host the middleware), or want the runner on a separate
// machine/port from the browser tool.
//
// The script the tool sends is a fully self-contained pytest file (Appium
// driver fixture, server URL, UDID, and platform are all baked in by the
// tool) — this server just writes it to a scratch folder and runs pytest on
// it, no separate pytest project or external conftest.py needed.
//
// Setup:
//   npm install express cors
//   node runner-server.cjs

const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const app = express();
app.use(cors());
app.use(express.json({ limit: "5mb" }));

const PORT = process.env.RUNNER_PORT || 4000;
const RUN_DIR = path.join(__dirname, ".runner-tmp");
const PYTHON_BIN = process.env.PYTHON_BIN || "python3";

app.get("/api/health", (req, res) => {
  res.json({ ok: true, runDir: RUN_DIR });
});

app.post("/api/run", (req, res) => {
  const { code, slug, udid, platformName } = req.body || {};

  if (!code || !slug) {
    res.status(400).json({ error: "Missing code or slug" });
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/plain; charset=utf-8",
    "Transfer-Encoding": "chunked",
  });

  const write = (line) => res.write(line + "\n");

  try {
    fs.mkdirSync(RUN_DIR, { recursive: true });

    const scriptFile = path.join(RUN_DIR, `run_${slug}.py`);
    fs.writeFileSync(scriptFile, code, "utf-8");
    write(`[runner] Wrote ${path.relative(__dirname, scriptFile)}`);
    if (udid) write(`[runner] Device UDID: ${udid}`);
    if (platformName) write(`[runner] Platform: ${platformName}`);
    write(`[runner] Running: pytest run_${slug}.py -v`);
    write("");

    const child = spawn(PYTHON_BIN, ["-m", "pytest", `run_${slug}.py`, "-v", "-s", "--color=no", "-p", "no:cacheprovider"], {
      cwd: RUN_DIR,
      shell: true,
    });

    child.stdout.on("data", (data) => res.write(data));
    child.stderr.on("data", (data) => res.write(data));

    child.on("close", (code) => {
      write("");
      write(`[runner] Process exited with code ${code}`);
      res.end();
    });

    child.on("error", (err) => {
      write("");
      write(`[runner] Failed to start pytest: ${err.message}`);
      write("[runner] Make sure Python + pytest + Appium-Python-Client are installed and in PATH.");
      // Always emit an explicit exit-code line, even on a spawn failure —
      // the client parses this to tell "ran and failed" apart from "never ran",
      // and a spawn error otherwise looks exactly like a silent success.
      write(`[runner] Process exited with code 1`);
      res.end();
    });

    // Use res' close (response/connection lifecycle), not req's — the
    // request stream already ends as soon as express.json() finishes reading
    // the body, which fires well before the client actually disconnects.
    res.on("close", () => {
      if (!res.writableEnded) child.kill();
    });
  } catch (err) {
    write(`[runner] Error: ${err.message}`);
    write(`[runner] Process exited with code 1`);
    res.end();
  }
});

app.listen(PORT, () => {
  console.log(`QA Runner listening on http://localhost:${PORT}`);
  console.log(`Scratch dir: ${RUN_DIR}`);
  console.log("Point the Mobile Flow Builder tool's Runner URL to this address.");
});
