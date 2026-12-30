import { baseAdjust } from "../../../core/http";

// Catalogo do site (magias e itens) servido pelo servidor do VTT em
// GET /api/catalog, ja filtrado por papel: player nunca recebe Item
// Magico no payload. Aqui so busca, cache em memoria e leitura dos
// campos estruturados (area e dano) sem inventar numero de texto livre.

export interface CatalogSpell {
    id: string;
    name: string;
    levelNumber: number;
    school: string;
    spellClass?: string;
    damage?: string;
    scaling?: string;
    components?: { V?: boolean; S?: boolean; M?: boolean };
    material?: string;
    attrs?: {
        execucao?: string;
        alcance?: string;
        area?: string;
        alvo?: string;
        duracao?: string;
        resistencia?: string;
    };
    description: string;
    concentration?: boolean;
    ritual?: boolean;
}

export interface CatalogItem {
    id: string;
    name: string;
    category: string;
    subcategory: string;
    type: string;
    rarity?: string;
    attunement?: string;
    source?: string;
    damage?: string;
    damageType?: string[];
    defense?: string | number;
    proficiency?: string;
    tipoArma?: string;
    empunhadura?: string;
    caracteristicas?: string[];
    alcance?: string;
    attackBonus?: number;
    damageBonus?: number;
    defenseBonus?: number;
    minStrength?: number;
    description: string;
}

export interface CatalogData {
    spells: CatalogSpell[];
    items: CatalogItem[];
    isMaster: boolean;
    roleVerified: boolean;
    counts: { spells: number; items: number };
}

export type CatalogKind = "all" | "spells" | "items";

export interface CatalogEntry {
    kind: "spell" | "item";
    spell?: CatalogSpell;
    item?: CatalogItem;
    name: string;
    detail: string;
}

export const RESULT_LIMIT = 60;
const CACHE_MS = 5 * 60 * 1000;

let cached: { data: CatalogData; fetchedAt: number } | undefined;
let inFlight: Promise<CatalogData> | undefined;

// Cache so em memoria, nunca em localStorage: item magico de uma sessao
// de mestre nao fica guardado no navegador para a proxima conta.
export async function loadCatalog(force = false): Promise<CatalogData> {
    if (!force && cached !== undefined && Date.now() - cached.fetchedAt < CACHE_MS) {
        return cached.data;
    }
    inFlight ??= (async () => {
        const response = await fetch(baseAdjust("api/catalog"), { credentials: "same-origin" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as CatalogData;
        if (!Array.isArray(data.spells) || !Array.isArray(data.items)) {
            throw new Error("Resposta do catalogo invalida");
        }
        cached = { data, fetchedAt: Date.now() };
        return data;
    })().finally(() => {
        inFlight = undefined;
    });
    return inFlight;
}

export function normalizeText(value: string): string {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();
}

export interface CatalogFilter {
    query: string;
    kind: CatalogKind;
    level?: number;
    category?: string;
}

export function searchCatalog(data: CatalogData, filter: CatalogFilter): { results: CatalogEntry[]; total: number } {
    const query = normalizeText(filter.query);
    const matches: CatalogEntry[] = [];

    if (filter.kind !== "items" && filter.category === undefined) {
        for (const spell of data.spells) {
            if (filter.level !== undefined && spell.levelNumber !== filter.level) continue;
            if (query.length > 0 && !normalizeText(`${spell.name} ${spell.school}`).includes(query)) continue;
            matches.push({
                kind: "spell",
                spell,
                name: spell.name,
                detail: spell.levelNumber === 0 ? spell.school : `${spell.levelNumber} · ${spell.school}`,
            });
        }
    }
    if (filter.kind !== "spells" && filter.level === undefined) {
        for (const item of data.items) {
            if (filter.category !== undefined && item.category !== filter.category) continue;
            if (
                query.length > 0 &&
                !normalizeText(`${item.name} ${item.category} ${item.subcategory}`).includes(query)
            ) {
                continue;
            }
            matches.push({
                kind: "item",
                item,
                name: item.name,
                detail: item.rarity ?? item.subcategory,
            });
        }
    }

    matches.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    return { results: matches.slice(0, RESULT_LIMIT), total: matches.length };
}

export interface ParsedArea {
    shape: "circle" | "square" | "cone";
    sizeMeters: number;
}

function meters(raw: string): number {
    return Number(raw.replace(",", "."));
}

// So forma e tamanho quando o texto do catalogo e exatamente isso.
// "Linha 30m x 1,5m", "Muralha", "Raio de visao" e afins voltam
// undefined: a tela mostra o texto e o mestre ajusta na ferramenta.
const AREA_PATTERNS: { regex: RegExp; shape: ParsedArea["shape"] }[] = [
    { regex: /^esfera (?:de )?([\d,]+)m(?: de raio)?$/i, shape: "circle" },
    { regex: /^raio ([\d,]+)m$/i, shape: "circle" },
    { regex: /^cilindro ([\d,]+)m raio(?: x [\d,]+m altura)?$/i, shape: "circle" },
    { regex: /^cilindro ([\d,]+)m x [\d,]+m$/i, shape: "circle" },
    { regex: /^cone ([\d,]+)m$/i, shape: "cone" },
    { regex: /^cubo ([\d,]+)m$/i, shape: "square" },
    { regex: /^quadrado ([\d,]+)m$/i, shape: "square" },
];

export function parseArea(area: string | undefined): ParsedArea | undefined {
    if (area === undefined) return undefined;
    const text = area.trim();
    if (text === "" || text === "-") return undefined;
    for (const pattern of AREA_PATTERNS) {
        const match = pattern.regex.exec(text);
        if (match?.[1] !== undefined) {
            const sizeMeters = meters(match[1]);
            if (Number.isFinite(sizeMeters) && sizeMeters > 0) {
                return { shape: pattern.shape, sizeMeters };
            }
        }
    }
    return undefined;
}

const DICE_EXPRESSION = /^\d+d\d+(?:\s*[+-]\s*(?:\d+d\d+|\d+))*$/i;

// Alternativas rolaveis do campo de dano: "8d6", "1d10 + 2d6" e escolhas
// simples "1d8 ou 1d12" / "2d6 / 4d6". Numero fixo ("50") e texto livre
// ("Arma + Mod. Conjuracao") voltam vazio, sem inventar dado.
export function parseDamageAlternatives(damage: string | undefined): string[] {
    if (damage === undefined) return [];
    const text = damage.trim();
    if (text === "" || text === "-") return [];
    const parts = text.split(/\s+(?:ou|\/)\s+/i).map((part) => part.trim());
    if (parts.length > 0 && parts.every((part) => DICE_EXPRESSION.test(part))) {
        return parts.map((part) => part.replace(/\s+/g, ""));
    }
    return [];
}
