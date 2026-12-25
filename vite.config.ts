import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import react from "@vitejs/plugin-react";
import {defineConfig} from "vite";
import {VitePWA} from "vite-plugin-pwa";
import {directBridge} from "./bridge/directBridge.ts";
import pkg from "./package.json" with {type: "json"};

function localHeaders(development: boolean) {
	return {
		"Content-Security-Policy": [
			"default-src 'self'",
			"connect-src 'self' ws://localhost:* ws://127.0.0.1:*",
			// Vite injects React's refresh preamble during development.
			development ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
			"style-src 'self' 'unsafe-inline'",
			"img-src 'self' data: blob:",
			"media-src 'self' data: blob:",
			"object-src 'none'",
			"frame-ancestors 'none'",
			"base-uri 'none'",
			"form-action 'self'"
		].join("; "),
		"X-DNS-Prefetch-Control": "off",
		"Referrer-Policy": "no-referrer"
	};
}

export default defineConfig(({mode}) => ({
	// Only the Node bridge needs settings. Keep old environment files out of the browser.
	envPrefix: [],
	plugins: [
		react(),
		directBridge(),
		VitePWA({
			filename: "service-worker.js",
			// The entry point registers the worker and index.html links the existing manifest.
			injectRegister: false,
			manifest: false,
			workbox: {
				globPatterns: ["**/*.{js,css,html,png,svg,wav,json}"]
			}
		})
	],
	resolve: {
		alias: {shared: fileURLToPath(new URL("./src", import.meta.url))}
	},
	define: {
		"WPEnv.PACKAGE_VERSION": JSON.stringify(pkg.version),
		"WPEnv.RELEASE_HASH": JSON.stringify(process.env.GITHUB_SHA?.slice(0, 7)) ?? "undefined",
		"WPEnv.BUILD_DATE": Date.now()
	},
	server: {
		headers: localHeaders(true),
		port: 8080,
		strictPort: true,
		https: mode === "secure" ? {
			key: readFileSync("webpack.key"),
			cert: readFileSync("webpack.crt")
		} : undefined
	},
	preview: {headers: localHeaders(false)},
	build: {
		outDir: "build",
		rolldownOptions: {
			output: {
				// Keep large, stable libraries cached across application releases.
				codeSplitting: {
					groups: [
						{name: "react", test: /node_modules\/(react|react-dom|scheduler)\//},
						{name: "material", test: /node_modules\/(@mui|@emotion)\//}
					]
				}
			}
		}
	}
}));
