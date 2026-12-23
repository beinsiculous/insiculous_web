// Runs the real Worker over dist/ for a gate: `wrangler dev` on a free loopback port, its state in
// a throwaway directory, and the whole process group stopped when the gate is done with it.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const ROOT = resolve(import.meta.dirname, "..", "..");
const READY_TIMEOUT_MILLISECONDS = 60_000;

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

/** Start the Worker. Returns { origin, stop }; callers await stop() when done. */
export async function startWranglerDev() {
  const stateDirectory = mkdtempSync(join(tmpdir(), "party-room-check-"));
  const [port, inspectorPort] = [await freePort(), await freePort()];
  const origin = `http://127.0.0.1:${port}`;
  const output = [];
  // Its own process group: wrangler runs workerd as a child, and both must go together.
  const wrangler = spawn(
    join(ROOT, "node_modules", ".bin", "wrangler"),
    ["dev", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspectorPort),
      "--persist-to", stateDirectory, "--show-interactive-dev-session=false"],
    { cwd: ROOT, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } }
  );
  let exited = false;
  const exit = new Promise((resolveExit) => {
    const settle = () => { exited = true; resolveExit(); };
    wrangler.once("exit", settle);
    wrangler.once("error", (error) => { output.push(error.message); settle(); });
  });
  for (const stream of [wrangler.stdout, wrangler.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));

  const signal = (name) => {
    try {
      process.kill(-wrangler.pid, name);
    } catch {
      // The group is already gone.
    }
  };
  async function stop() {
    if (!exited) {
      signal("SIGTERM");
      await Promise.race([exit, delay(5000)]);
      if (!exited) signal("SIGKILL");
      await exit;
    }
    rmSync(stateDirectory, { recursive: true, force: true });
  }

  const deadline = Date.now() + READY_TIMEOUT_MILLISECONDS;
  while (Date.now() < deadline && !exited) {
    const ready = await fetch(`${origin}/join/`, { signal: AbortSignal.timeout(5000) }).then((response) => response.ok, () => false);
    if (ready) return { origin, stop };
    await delay(200);
  }
  await stop();
  throw new Error(`wrangler dev did not serve ${origin}\n${output.join("").slice(-4000)}`);
}
