import base from "./eslint.config.mjs";
import { defineConfig } from "eslint/config";

export default defineConfig([
  ...base,
  {
    files: ["convex/**/*.ts"],
    ignores: ["convex/_generated/**", "convex/lib/functions.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "./_generated/server",
              importNames: ["query", "mutation"],
              message:
                "Use the wrappers in convex/lib/functions.ts so every public function checks access.",
            },
            {
              name: "../_generated/server",
              importNames: ["query", "mutation"],
              message:
                "Use the wrappers in convex/lib/functions.ts so every public function checks access.",
            },
          ],
        },
      ],
      "@typescript-eslint/no-floating-promises": "error",
    },
  },
]);
