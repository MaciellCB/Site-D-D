import { describe, expect, it } from "vitest";

import {
    RESULT_LIMIT,
    parseArea,
    parseDamageAlternatives,
    searchCatalog,
    type CatalogData,
} from "../../../../src/game/ui/compendium/catalog";

describe("parseArea", () => {
    it("le forma e tamanho do texto estruturado do catalogo", () => {
        expect(parseArea("Esfera 6m")).toEqual({ shape: "circle", sizeMeters: 6 });
        expect(parseArea("Esfera de 3m de raio")).toEqual({ shape: "circle", sizeMeters: 3 });
        expect(parseArea("Raio 9m")).toEqual({ shape: "circle", sizeMeters: 9 });
        expect(parseArea("Cone 4,5m")).toEqual({ shape: "cone", sizeMeters: 4.5 });
        expect(parseArea("Cubo 1,5m")).toEqual({ shape: "square", sizeMeters: 1.5 });
        expect(parseArea("Quadrado 6m")).toEqual({ shape: "square", sizeMeters: 6 });
        expect(parseArea("Cilindro 6m raio x 12m altura")).toEqual({ shape: "circle", sizeMeters: 6 });
    });

    it("nao inventa tamanho de texto livre", () => {
        for (const area of [
            "-",
            "",
            undefined,
            "Linha 30m x 1,5m",
            "Muralha",
            "Linha de visão",
            "Cubo 12m a 27m",
            "Esfera até 12m",
            "Raio 30m ou 800m",
            "4 Esferas 12m",
            "Círculo 1,5m",
        ]) {
            expect(parseArea(area)).toBeUndefined();
        }
    });
});

describe("parseDamageAlternatives", () => {
    it("le expressao de dado e escolha simples", () => {
        expect(parseDamageAlternatives("8d6")).toEqual(["8d6"]);
        expect(parseDamageAlternatives("1d10 + 2d6")).toEqual(["1d10+2d6"]);
        expect(parseDamageAlternatives("1d8 ou 1d12")).toEqual(["1d8", "1d12"]);
        expect(parseDamageAlternatives("2d6 / 4d6")).toEqual(["2d6", "4d6"]);
    });

    it("nao inventa dado de numero fixo nem texto livre", () => {
        for (const damage of ["-", "", undefined, "50", "Arma + Mod. Conjuração", "1d6 + 3 + círculo"]) {
            expect(parseDamageAlternatives(damage)).toEqual([]);
        }
    });
});

const data: CatalogData = {
    spells: Array.from({ length: 100 }, (_, index) => ({
        id: `s_${index}`,
        name: `Magia ${index}`,
        levelNumber: index % 10,
        school: "Evocação",
        description: "",
    })),
    items: [
        {
            id: "i_foco",
            name: "Foco Arcano",
            category: "Utensílios",
            subcategory: "Focos Mágicos",
            type: "Geral",
            description: "",
        },
    ],
    isMaster: false,
    roleVerified: true,
    counts: { spells: 100, items: 1 },
};

describe("searchCatalog", () => {
    it("limita o renderizado e conta o total", () => {
        const search = searchCatalog(data, { query: "", kind: "spells" });
        expect(search.results).toHaveLength(RESULT_LIMIT);
        expect(search.total).toBe(100);
    });

    it("busca sem acento e filtra por circulo e categoria", () => {
        expect(searchCatalog(data, { query: "foco arcano", kind: "all" }).total).toBe(1);
        expect(searchCatalog(data, { query: "", kind: "spells", level: 3 }).total).toBe(10);
        expect(searchCatalog(data, { query: "", kind: "items", category: "Utensílios" }).total).toBe(1);
        expect(searchCatalog(data, { query: "", kind: "items", category: "Armas" }).total).toBe(0);
    });
});
