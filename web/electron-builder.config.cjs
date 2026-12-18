"use strict";

const pkg = require("./package.json");
const rawElectronVersion = pkg.devDependencies?.electron ?? pkg.dependencies?.electron ?? "";
const electronVersion = rawElectronVersion.replace(/^[~^]/, "");

module.exports = {
  appId: "com.agenteda.desktop",
  productName: "Agent EDA",
  electronVersion,
  directories: {
    output: "../apps/eda-desktop/dist",
  },
  files: [
    "electron/main.mjs",
    "electron/dashboard-backend.mjs",
    "package.json",
  ],
  extraResources: [
    {
      from: "../apps/eda-desktop/build/agent-payload",
      to: "agent-payload",
      filter: ["**/*", "!.build-*", "!.build-*/**"],
    },
  ],
  asar: true,
  compression: "normal",
  artifactName: "Agent-EDA-${version}-${arch}.${ext}",
  win: {
    icon: "electron/icon.ico",
    target: ["nsis"],
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    shortcutName: "Agent EDA",
    differentialPackage: false,
  },
};
