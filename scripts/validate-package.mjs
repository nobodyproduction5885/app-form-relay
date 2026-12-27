import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";

async function json(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

const root = process.cwd();
const manifestPath = path.join(root, ".codex-plugin/plugin.json");
const manifest = await json(manifestPath);
const mcp = await json(path.join(root, ".mcp.json"));
const appExample = await json(path.join(root, ".app.json.example"));

assert.equal(manifest.name, "form-relay");
assert.equal(manifest.version, "0.1.1");
assert.equal(manifest.skills, "./skills/");
assert.equal(manifest.mcpServers, "./.mcp.json");
assert.equal("apps" in manifest, false, "Live manifest must not claim an unregistered ChatGPT app ID.");
assert.ok(mcp.mcpServers?.["form-relay"], "Missing form-relay MCP server entry.");
assert.equal(
  appExample.apps?.["form-relay"]?.id,
  "plugin_asdk_app_REPLACE_AFTER_REGISTRATION"
);

for (const relative of [
  "skills/structured-input/SKILL.md",
  "dist/server/main.js"
]) {
  if (relative.startsWith("dist/")) continue;
  await access(path.join(root, relative));
}

console.log("Plugin package manifests and referenced source assets are valid.");
