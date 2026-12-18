import js from "@eslint/js";
import next from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const webFiles = ["apps/web/**/*.{js,mjs,ts,tsx}"];
const typeScriptFiles = ["apps/**/*.{ts,tsx}"];

export default [
  { ignores: [".npm-cache/**", "**/.next/**", "**/.next-demo/**", "**/.next-cloud/**", "**/dist/**", "**/next-env.d.ts", "**/coverage/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended.map((config) => ({ ...config, files: typeScriptFiles })),
  { ...next.configs["core-web-vitals"], files: webFiles },
  { ...reactHooks.configs.flat.recommended, files: webFiles },
  {
    files: webFiles,
    settings: { next: { rootDir: "apps/web/" } },
  },
  {
    files: ["apps/api/**/*.{ts,mjs}", "ops/**/*.mjs", "apps/web/next.config.mjs"],
    languageOptions: {
      globals: {
        console: "readonly",
        fetch: "readonly",
        process: "readonly",
        URL: "readonly",
      },
    },
  },
];
