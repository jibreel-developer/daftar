import type { ElectrobunConfig } from "electrobun";

export default {
  app: { name: "Daftar", identifier: "local.daftar.app", version: "0.0.1" },
  build: {
    bun: { entrypoint: "src/main.ts" },
    copy: { dist: "views/main", "THIRD_PARTY_NOTICES.md": "THIRD_PARTY_NOTICES.md" },
    // "expanded" ships the app as is. The default unpacks itself on first launch.
    // The app icon comes from icon.iconset (Electrobun's default path).
    // Needs macOS 14 or newer: Electrobun's launcher and libraries are built for 14.0, Bun for 13.0.
    // Electrobun 2.0.8 has no option for LSMinimumSystemVersion, so Info.plist does not say it.
    mac: { bundleMode: "expanded", bundleCEF: false, codesign: false, notarize: false },
  },
  // "native" keeps UI messages on WKWebView's own bridge. Electrobun's default opens a localhost socket.
  runtime: { rpcTransport: "native" },
  release: { updateAuthority: "none", generatePatch: false },
} satisfies ElectrobunConfig;
