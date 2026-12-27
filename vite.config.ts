import path from "node:path";
import { defineConfig, loadEnv } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { nitro } from "nitro/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [
    {
      name: "agentroom-server-env",
      config: (_config, { mode }) => {
        // Load .env into process.env for server routes without exposing secrets to client bundles.
        const serverEnv = loadEnv(mode, process.cwd(), "");
        Object.assign(process.env, serverEnv);
      },
    },
    tsConfigPaths({ projects: ["./tsconfig.json"] }),
    tailwindcss(),
    tanstackStart({
      server: { entry: "server" },
    }),
    nitro({
      preset: "node-server",
    }),
    viteReact(),
  ],
  resolve: {
    alias: [
      {
        find: "@",
        replacement: path.resolve(__dirname, "src"),
      },
      {
        find: "entities/lib/decode.js",
        replacement: path.resolve(__dirname, "node_modules/entities/lib/decode.js"),
      },
      {
        find: "entities/lib/encode.js",
        replacement: path.resolve(__dirname, "node_modules/entities/lib/encode.js"),
      },
      { find: /^entities$/, replacement: path.resolve(__dirname, "node_modules/entities") },
    ],
  },
});
