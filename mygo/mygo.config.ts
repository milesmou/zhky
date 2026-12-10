import { defineConfig } from "mygo-cli";
import pkg from "./package.json" with { type: "json" };

export default defineConfig({
  name: "ZHKY",
  slug: "zhky",
  identifier: "com.zhky.qualitycenter",
  version: pkg.version,

  devUrl: "http://localhost:1420",
  devCommand: "npm run dev:web",
  buildCommand: "npm run build:web",
  frontendDist: "dist",
  bindings: "src/mygo.ts",
  out: "build",
  icon: "resources/icon.png",

  updates: {
    publicKey: "TZ5FTxt0GbYjRF2bJ6Tf0edIgrQOduafllLXCPUrN+I=",
    github: "milesmou/ZHKY",
  },

  windows: {
    displayName: "数据质检中心",
    installDirName: "ZHKY",
  },

  macos: process.env.MYGO_MACOS_SIGN_COMMAND
    ? {
        signCommand: process.env.MYGO_MACOS_SIGN_COMMAND,
      }
    : undefined,
});
