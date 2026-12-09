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
    publicKey: "wWTfrMM05eAYtnNjtTbb5D+kK7d8kdUzjEmc84kbx28=",
    github: "milesmou/ZHKY",
  },

  windows: {
    displayName: "职业健康数据质检中心",
    installDirName: "ZHKY",
  },
});
