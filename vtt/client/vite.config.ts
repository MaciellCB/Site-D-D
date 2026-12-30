/// <reference types="vitest" />

import { EsmExternalsPlugin } from "@esbuild-plugins/esm-externals";
import vueI18n from "@intlify/unplugin-vue-i18n/vite";
import vue from "@vitejs/plugin-vue";
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import path from "path";
import { transformLazyShow } from "v-lazy-show";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { ViteEjsPlugin } from "vite-plugin-ejs";
// import VueDevTools from "vite-plugin-vue-devtools";

const isProduction = (process.env.NODE_ENV ?? "production") === "production";
const viteEnv = loadEnv(process.env.NODE_ENV ?? "production", import.meta.dirname);

// VITE_VUE_URL só existe no .env.development. Sem ela (clone limpo, testes,
// build de produção e Docker, onde não há .env local), o Vue vem do
// node_modules: o arquivo é emitido junto do build e o importmap do
// index.html aponta para ele, mantendo "vue" externo para o host e os mods
// compartilharem a mesma instância. Com a variável, nada muda.
const vueUrl = viteEnv.VITE_VUE_URL;
const assetsDir = isProduction ? "static/vite" : "dev-static";
const localVueFile = "vue.esm-browser.js";
const localVuePath = `${assetsDir}/${localVueFile}`;
const nodeModulesVue = fileURLToPath(
    new URL(
        `./node_modules/vue/dist/${isProduction ? "vue.esm-browser.prod.js" : "vue.esm-browser.js"}`,
        import.meta.url,
    ),
);

function localVueFallback(): Plugin {
    return {
        name: "local-vue-fallback",
        configureServer(server) {
            server.middlewares.use(`/${localVuePath}`, (_req, res) => {
                res.setHeader("Content-Type", "text/javascript");
                res.end(readFileSync(nodeModulesVue));
            });
        },
        generateBundle() {
            this.emitFile({
                type: "asset",
                fileName: localVuePath,
                source: readFileSync(nodeModulesVue),
            });
        },
    };
}

// https://vitejs.dev/config/
export default defineConfig({
    plugins: [
        vue({ template: { compilerOptions: { nodeTransforms: [transformLazyShow] } } }),
        vueI18n({
            include: path.resolve(import.meta.dirname, "./src/locales/**"),
        }),
        ViteEjsPlugin({
            localVue: vueUrl === undefined || vueUrl.startsWith("."),
            vueUrl: vueUrl === undefined ? localVuePath : vueUrl.replace("../server/", ""),
        }),
        ...(vueUrl === undefined ? [localVueFallback()] : []),
        // ...(!isProduction ? [VueDevTools()] : []),
    ],
    server: {
        host: "0.0.0.0",
        port: 8080,
        hmr: {
            port: 9324,
        },
        fs: {
            strict: false,
        },
    },
    base: process.env.PA_BASEPATH,
    build: {
        assetsDir,
        outDir: "../server",
        chunkSizeWarningLimit: 2500,
        rolldownOptions: {
            external: ["vue"],
            output: { globals: { vue: "Vue" } },
        },
        commonjsOptions: {
            esmExternals: true,
        },
    },
    optimizeDeps: {
        rolldownOptions: {
            plugins: [EsmExternalsPlugin({ externals: ["vue"] })],
        },
        exclude: ["@babylonjs/havok"],
    },
    resolve: {
        // this is only here for testing against a local planarally-dice copy
        dedupe: ["@babylonjs/core", "@babylonjs/havok"],
        alias: [
            {
                find: "@planarally/mod-api",
                replacement: fileURLToPath(new URL("../mod-api/src/index.ts", import.meta.url)),
            },
            {
                find: new RegExp("^vue$"),
                replacement:
                    vueUrl === undefined
                        ? nodeModulesVue
                        : vueUrl.startsWith(".")
                          ? fileURLToPath(new URL(vueUrl, import.meta.url))
                          : vueUrl,
            },
        ],
    },
    test: {
        environment: "happy-dom",
        setupFiles: ["./test/setup.ts"],
        coverage: {
            reporter: ["text", "html"],
        },
    },
});
