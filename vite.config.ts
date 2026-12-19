import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { electrobunViteAliases } from "./.hutch/devkit/api/config/electrobun-vite.ts";

export default defineConfig({
  root: "src/view",
  base: "./",
  plugins: [tailwindcss()],
  resolve: { alias: electrobunViteAliases(`${import.meta.dirname}/.hutch/devkit`) },
  build: { outDir: "../../dist", emptyOutDir: true, assetsInlineLimit: 0 },
});
