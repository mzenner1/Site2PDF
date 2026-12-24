import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "data/", "node_modules/"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
  },
  {
    files: ["src/crawler/**", "src/renderer/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: ["**/server/**", "**/web/**"] }],
    },
  },
);
