import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

async function loadTypeScript() {
  try {
    const module = await import("typescript");
    return module.default ?? module;
  } catch {
    const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
    const module = await import(pathToFileURL(path.join(globalRoot, "typescript/lib/typescript.js")).href);
    return module.default ?? module;
  }
}

const ts = await loadTypeScript();

const ROOTS = ["src", "web", "tests", "scripts"];
const EXTENSIONS = new Set([".ts", ".tsx"]);

async function collect(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await collect(absolute)));
    else if (EXTENSIONS.has(path.extname(entry.name))) files.push(absolute);
  }
  return files;
}

const files = (
  await Promise.all(
    ROOTS.map(async (root) => {
      try {
        return await collect(path.resolve(root));
      } catch (error) {
        if (error?.code === "ENOENT") return [];
        throw error;
      }
    })
  )
).flat();

let failures = 0;
for (const file of files) {
  const source = await readFile(file, "utf8");
  const result = ts.transpileModule(source, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      jsx: ts.JsxEmit.ReactJSX,
      verbatimModuleSyntax: true,
      allowImportingTsExtensions: true,
      rewriteRelativeImportExtensions: true
    }
  });
  for (const diagnostic of result.diagnostics ?? []) {
    if (diagnostic.category !== ts.DiagnosticCategory.Error) continue;
    failures += 1;
    const location = diagnostic.file && diagnostic.start !== undefined
      ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
      : undefined;
    const prefix = location
      ? `${path.relative(process.cwd(), file)}:${location.line + 1}:${location.character + 1}`
      : path.relative(process.cwd(), file);
    console.error(`${prefix} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`);
  }
}

if (failures > 0) {
  console.error(`Syntax/transformation check failed with ${failures} error(s).`);
  process.exitCode = 1;
} else {
  console.log(`Syntax/transformation check passed for ${files.length} TypeScript file(s).`);
}
