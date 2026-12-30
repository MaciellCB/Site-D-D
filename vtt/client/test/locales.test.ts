/// <reference types="node" />

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

type Messages = { [key: string]: string | Messages };

// import.meta.url não é file:// no ambiente de teste, então a raiz do
// cliente é localizada subindo a partir do diretório de trabalho.
function clientRoot(): string {
    let dir = process.cwd();
    for (;;) {
        if (existsSync(join(dir, "src/locales/en.json"))) return dir;
        const parent = dirname(dir);
        if (parent === dir) throw new Error("src/locales/en.json não encontrado a partir do cwd");
        dir = parent;
    }
}

function loadLocale(name: string): Map<string, string> {
    const raw = readFileSync(join(clientRoot(), `src/locales/${name}.json`), "utf-8");
    const messages = JSON.parse(raw) as Messages;
    const flat = new Map<string, string>();
    const walk = (node: Messages, prefix: string): void => {
        for (const [key, value] of Object.entries(node)) {
            const path = prefix === "" ? key : `${prefix}.${key}`;
            if (typeof value === "string") flat.set(path, value);
            else walk(value, path);
        }
    };
    walk(messages, "");
    return flat;
}

function placeholders(value: string): string[] {
    return [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? "").sort();
}

const en = loadLocale("en");
const pt = loadLocale("pt");

describe("locales en/pt", () => {
    it("have exactly the same keys, so nothing falls back to English", () => {
        expect([...pt.keys()].sort()).toEqual([...en.keys()].sort());
    });

    it("keep the same {placeholders} in both languages", () => {
        const mismatches = [...en.entries()]
            .filter(([key, value]) => placeholders(value).join() !== placeholders(pt.get(key) ?? "").join())
            .map(([key]) => key);
        expect(mismatches).toEqual([]);
    });

    it("have no empty messages", () => {
        const empty = [...en.entries(), ...pt.entries()].filter(([, value]) => value.trim() === "");
        expect(empty).toEqual([]);
    });

    it("cover every statically used translation key", () => {
        const srcDir = join(clientRoot(), "src");
        const used = new Set<string>();
        const pattern = /(?:\$t|(?<![\w$.])t|i18n\.global\.t)\(\s*["'`]([\w.-]+)["'`]/g;
        for (const entry of readdirSync(srcDir, { recursive: true, withFileTypes: true })) {
            if (!entry.isFile() || !(entry.name.endsWith(".vue") || entry.name.endsWith(".ts"))) continue;
            const source = readFileSync(join(entry.parentPath, entry.name), "utf-8");
            for (const match of source.matchAll(pattern)) {
                const key = match[1] ?? "";
                // Prefixos de chaves montadas em tempo de execução (ex.: "locale." + codigo).
                if (key.endsWith(".") || key.endsWith("_")) continue;
                used.add(key);
            }
        }
        const missing = [...used].filter((key) => !en.has(key) || !pt.has(key)).sort();
        expect(missing).toEqual([]);
    });
});
