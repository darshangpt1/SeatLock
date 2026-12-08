import fs from "node:fs/promises";
import os from "node:os";
export async function report(name, data) {
  await fs.mkdir("reports", { recursive: true });
  const result = {
    timestamp: new Date().toISOString(),
    node: process.version,
    cpu: os.cpus()[0]?.model,
    logicalCpus: os.cpus().length,
    memoryBytes: os.totalmem(),
    ...data,
  };
  await fs.writeFile(`reports/${name}.json`, JSON.stringify(result, null, 2));
  await fs.writeFile(
    `reports/${name}.md`,
    "# " + name + "\n\n```json\n" + JSON.stringify(result, null, 2) + "\n```\n",
  );
  console.log("Report: reports/" + name + ".json and .md");
}
