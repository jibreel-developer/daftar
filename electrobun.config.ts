import type { ElectrobunConfig } from "electrobun";

export default {
  app: { name: "Daftar", identifier: "local.daftar.app", version: "0.0.1" },
  build: {
    bun: { entrypoint: "src/main.ts" },
    copy: { dist: "views/main" },
    // "expanded" ships the app as is. The default unpacks itself on first launch.
    mac: { bundleMode: "expanded", bundleCEF: false, codesign: false, notarize: false },
  },
  // "native" keeps UI messages on WKWebView's own bridge. Electrobun's default opens a localhost socket.
  runtime: { rpcTransport: "native" },
  release: { updateAuthority: "none", generatePatch: false },
} satisfies ElectrobunConfig;
