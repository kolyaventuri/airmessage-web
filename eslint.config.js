import js from "@eslint/js";
import {defineConfig} from "eslint/config";
import hooks from "eslint-plugin-react-hooks";
import globals from "globals";
import ts from "typescript-eslint";

export default defineConfig(
	{ignores: ["build/**", "coverage/**"]},
	{
		files: ["**/*.{js,mjs}"],
		extends: [js.configs.recommended],
		languageOptions: {globals: globals.node}
	},
	{
		files: ["**/*.{ts,tsx}"],
		extends: [js.configs.recommended, ts.configs.recommended],
		plugins: {"react-hooks": hooks},
		rules: {
			"react-hooks/rules-of-hooks": "error",
			"react-hooks/exhaustive-deps": "warn"
		}
	},
	{
		files: ["src/**/*.{ts,tsx}"],
		rules: {
			"@typescript-eslint/no-explicit-any": "off",
			"@typescript-eslint/no-unused-vars": "off"
		}
	}
);
