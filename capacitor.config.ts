import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.edca.mobile",
  appName: "EDCA",
  webDir: "dist",
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
    StatusBar: {
      style: "DARK",
      backgroundColor: "#070A11",
    },
  },
  android: {
    allowMixedContent: true,
    backgroundColor: "#070A11",
  },
};

export default config;
