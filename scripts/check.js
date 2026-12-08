import fs from "node:fs";
import { spawnSync } from "node:child_process";
let n = 0;
for (const dir of ["src", "scripts", "tests"])
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".js") || f.endsWith(".k6.js")) continue;
    const r = spawnSync(process.execPath, ["--check", dir + "/" + f], {
      stdio: "inherit",
    });
    if (r.status !== 0) process.exit(1);
    n++;
  }
console.log("Syntax checked", n, "JavaScript files");
