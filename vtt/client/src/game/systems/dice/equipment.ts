import { reactive } from "vue";

export interface EquippedDiceAction {
    label: string;
    expression: string;
}

export interface EquippedDiceItem {
    id: string;
    name: string;
    attack?: EquippedDiceAction;
    damage?: EquippedDiceAction;
    // Dano de critico ja montado pela ficha, com o bonus de critico
    // dentro da expressao. critRange e a margem (19 quer dizer 19-20)
    // e critBonus e o bonus fixo somado so no critico.
    critical?: EquippedDiceAction;
    critRange?: number;
    critBonus?: number;
}

export const equippedDiceState = reactive({
    open: false,
    received: false,
    items: [] as EquippedDiceItem[],
});

// Expressao de dano critico a partir do dano normal: os dados se
// multiplicam, o modificador fixo entra uma vez so e o bonus de
// critico soma no fim. Serve de reserva quando a ficha manda o bonus
// mas nao manda a expressao pronta.
export function criticalExpression(expression: string, multiplier = 2, critBonus = 0): string | undefined {
    const factor = Math.trunc(multiplier);
    if (!Number.isFinite(factor) || factor < 1 || factor > 10) return undefined;
    if (!/^[\d dD+\-*/().]+$/.test(expression)) return undefined;

    let hasDice = false;
    const multiplied = expression.replace(/(\d*)d(\d+)/gi, (_match, count: string, faces: string) => {
        hasDice = true;
        const dice = count === "" ? 1 : Number.parseInt(count, 10);
        return `${dice * factor}d${faces}`;
    });
    if (!hasDice) return undefined;

    const bonus = Math.trunc(critBonus);
    if (!Number.isFinite(bonus) || bonus === 0) return multiplied.replace(/\s+/g, "");
    return `${multiplied.replace(/\s+/g, "")}${bonus > 0 ? "+" : ""}${bonus}`;
}
