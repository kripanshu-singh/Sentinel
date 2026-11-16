#!/usr/bin/env node

/**
 * scripts/dev.mjs
 *
 * Turnkey development runner for Sentinel.
 * Concurrently spawns both the Next.js frontend and the agent worker backend,
 * piping their formatted logs to stdout and handling graceful shutdown.
 */

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const workerDir = path.resolve(rootDir, "worker");

// ANSI color helpers
const colors = {
  reset: "\x1b[0m",
  teal: "\x1b[36m",
  blue: "\x1b[34m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  dim: "\x1b[2m",
};

console.log(`${colors.teal}====================================================${colors.reset}`);
console.log(`${colors.teal}  Sentinel — Starting Full-Stack Agent Environment  ${colors.reset}`);
console.log(`${colors.teal}====================================================${colors.reset}`);
console.log(`${colors.dim}  Frontend: http://localhost:3000${colors.reset}`);
console.log(`${colors.dim}  Worker:   http://127.0.0.1:3001${colors.reset}`);
console.log(`${colors.dim}  Press Ctrl+C to stop all services cleanly.${colors.reset}\n`);

const processes = [];

function pipeLogs(proc, prefix, color) {
  proc.stdout.on("data", (data) => {
    const lines = data.toString().trimEnd().split("\n");
    for (const line of lines) {
      if (line.trim()) {
        console.log(`${color}[${prefix}]${colors.reset} ${line}`);
      }
    }
  });

  proc.stderr.on("data", (data) => {
    const lines = data.toString().trimEnd().split("\n");
    for (const line of lines) {
      if (line.trim()) {
        console.error(`${color}[${prefix}]${colors.reset} ${line}`);
      }
    }
  });
}

// 1. Spawn Worker Service
const workerProcess = spawn("npm", ["run", "dev"], {
  cwd: workerDir,
  env: {
    ...process.env,
    PORT: process.env.WORKER_PORT || "3001",
  },
  shell: true,
});
processes.push({ name: "worker", proc: workerProcess });
pipeLogs(workerProcess, "worker", colors.teal);

// 2. Spawn Next.js Frontend
const nextProcess = spawn("npx", ["next", "dev"], {
  cwd: rootDir,
  env: {
    ...process.env,
    PORT: process.env.PORT || "3000",
  },
  shell: true,
});
processes.push({ name: "frontend", proc: nextProcess });
pipeLogs(nextProcess, "frontend", colors.blue);

// Handle process termination
function shutdown() {
  console.log(`\n${colors.yellow}[dev] Shutting down Sentinel services...${colors.reset}`);
  for (const { proc } of processes) {
    try {
      proc.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
  setTimeout(() => {
    for (const { proc } of processes) {
      try {
        proc.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
    process.exit(0);
  }, 1000);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
