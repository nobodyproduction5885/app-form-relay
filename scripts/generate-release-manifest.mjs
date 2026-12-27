import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const root = process.cwd();
const manifestPath = path.join(root, "RELEASE_MANIFEST.json");

const { stdout } = await execFileAsync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024 }
);

const paths = stdout
  .split("\0")
  .filter((relative) => relative && relative !== "RELEASE_MANIFEST.json")
  .sort((left, right) => left.localeCompare(right, "en"));

const files = await Promise.all(
  paths.map(async (relative) => {
    const workingContent = await readFile(path.join(root, relative));
    const content = workingContent.includes(0)
      ? workingContent
      : Buffer.from(workingContent.toString("utf8").replaceAll("\r\n", "\n"), "utf8");
    return {
      path: relative.replaceAll("\\", "/"),
      bytes: content.byteLength,
      sha256: createHash("sha256").update(content).digest("hex")
    };
  })
);

const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
manifest.generatedAt = new Date().toISOString();
manifest.files = files;
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log(`Generated RELEASE_MANIFEST.json with ${files.length} file records.`);
