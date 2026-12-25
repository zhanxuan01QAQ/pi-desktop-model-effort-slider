import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * Builds the PI-Desktop plugin renderer entry as a single ES module at
 * renderer/index.mjs. React / ReactDOM stay external and resolve through the
 * host window's import map; Radix Slider and Motion are bundled inline.
 */
export default defineConfig({
  plugins: [react()],
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  build: {
    outDir: "renderer",
    emptyOutDir: true,
    cssCodeSplit: false,
    minify: true,
    sourcemap: false,
    lib: {
      entry: fileURLToPath(new URL("./src/plugin/renderer-entry.tsx", import.meta.url)),
      formats: ["es"],
      fileName: () => "index.mjs",
    },
    rollupOptions: {
      external: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "react-dom/client",
      ],
      output: {
        codeSplitting: false,
      },
    },
  },
});
