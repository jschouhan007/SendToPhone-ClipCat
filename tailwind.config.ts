import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        bg: "#090b0c",
        panel: "#111517",
        border: "#22292d",
        accent: "#c1fb79",
      },
    },
  },
  plugins: [],
};

export default config;
