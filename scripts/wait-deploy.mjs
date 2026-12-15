#!/usr/bin/env node
/** Wait for the Vercel deployment of a given origin commit (via GitHub commit statuses). */
import { execSync as exec } from "node:child_process";
const token = (() => {
  const u = exec("git -C /home/z/my-project remote get-url origin").toString().trim();
  const m = u.match(/https:\/\/[^:]*:([^@]+)@github\.com/);
  return m ? m[1] : process.env.GH_TOKEN;
})();
const REPO = "ishwarbmule/B2B-DMK-Mart-Final";
const SHA = process.argv[2] || "81ecd38";
const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const H = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "deploy-wait" };
  for (let i = 0; i < 60; i++) {
    const res = await fetch(`https://api.github.com/repos/${REPO}/commits/${SHA}/status`, { headers: H });
    const d = await res.json();
    const states = (d.statuses || []).map((s) => `${s.context}=${s.state}`);
    log(`try ${i + 1}: state=${d.state} ${states.join(" ") || "(no statuses yet)"}`);
    if (d.state === "success") { log("DEPLOY SUCCESS"); process.exit(0); }
    if (d.state === "failure" || d.state === "error") { log("DEPLOY FAILED"); process.exit(1); }
    await sleep(20000);
  }
  log("TIMEOUT waiting for deploy");
  process.exit(2);
})();
