/** Push with backoff — GitHub push over flaky sandbox network. Usage: node scripts/push-with-backoff.mjs [remote] [branch] */
import { execSync } from "child_process";
const remote = process.argv[2] || "origin";
const branch = process.argv[3] || "main";
const delays = [0, 20000, 45000];
for (let i = 0; i < delays.length; i++) {
  if (delays[i]) await new Promise((r) => setTimeout(r, delays[i]));
  try {
    const out = execSync(`git push ${remote} ${branch} 2>&1`, { cwd: "/home/z/my-project", encoding: "utf8", timeout: 180000 });
    console.log(out);
    console.log(`PUSH OK -> ${remote}/${branch}`);
    process.exit(0);
  } catch (e) {
    console.log(`attempt ${i + 1} failed: ${String(e.stdout || e.message).slice(-300)}`);
  }
}
console.log(`PUSH FAILED after retries -> ${remote}/${branch}`);
process.exit(1);
