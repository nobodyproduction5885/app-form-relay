import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const webRoot = fileURLToPath(new URL("./web", import.meta.url));
const sourceMapsEnabled = process.env.FORM_RELAY_SOURCE_MAPS === "true";

export default defineConfig({
  root: webRoot,
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: path.resolve(webRoot, "../dist/widget"),
    emptyOutDir: false,
    sourcemap: sourceMapsEnabled,
    target: "es2022",
    rollupOptions: {
      input: path.join(webRoot, "mcp-app.html")
    }
  }
});
