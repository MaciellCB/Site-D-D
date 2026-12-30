/**
 * Logica pura dos efeitos visuais do token: virar, dano e cura, cair a
 * zero, limiares de vida, condicao no corpo e vez na iniciativa.
 *
 * Nada aqui conhece canvas, socket ou posicao real: tudo e estado
 * efemero chaveado pelo uuid da shape, ou decisao pura a partir de
 * vida e configuracao. A posicao no grid nunca muda.
 */

function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value));
}

// ---------------------------------------------------------------- virar

export type Facing = "left" | "right";

/**
 * Tecla de virar o token: [ ou virgula para a esquerda, ] ou ponto
 * para a direita. Codigo fisico manda (BracketLeft e amigos), o
 * caractere entra de reserva para teclado sem codigo. Modificador
 * qualquer fica de fora, para nao brigar com atalho existente.
 *
 * A imagem original conta como olhando para a direita: esquerda e o
 * espelho (mirrored) que ja existia no menu de contexto, direita e
 * sem espelho. So a imagem espelha, nunca nome, barra ou condicao.
 */
export function facingForKey(event: {
    code?: string;
    key?: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    repeat?: boolean;
}): Facing | null {
    if (event.ctrlKey === true || event.metaKey === true || event.altKey === true || event.repeat === true) {
        return null;
    }
    switch (event.code) {
        case "BracketLeft":
        case "Comma":
            return "left";
        case "BracketRight":
        case "Period":
            return "right";
        default:
            break;
    }
    if (event.code !== undefined && event.code !== "") return null;
    switch (event.key) {
        case "[":
        case ",":
            return "left";
        case "]":
        case ".":
            return "right";
        default:
            return null;
    }
}

export function mirroredForFacing(facing: Facing): boolean {
    return facing === "left";
}

// ------------------------------------------------------- limiares de vida

export type HealthBand = "unknown" | "normal" | "wounded" | "severe" | "down";

export type FallenStyle = "tombado" | "tombado-cinza" | "cinza" | "icone";

export const FALLEN_STYLES: readonly FallenStyle[] = ["tombado", "tombado-cinza", "cinza", "icone"];

export interface HealthImageConfig {
    /** Troca automatica ligada. Desligada, a imagem ativa manda sempre. */
    enabled: boolean;
    /** Porcentagem (1 a 99) em que entra a imagem machucada. Padrao 50. */
    woundedPct: number;
    /** Porcentagem (1 a 99, abaixo da machucada) da imagem grave. Padrao 25. */
    severePct: number;
    /** Id da galeria para machucado, ou null sem imagem escolhida. */
    woundedId: string | null;
    /** Id da galeria para grave e para o zero, ou null. */
    severeId: string | null;
    /** Dessaturar leve abaixo do limiar grave, mesmo com imagem grave. */
    desaturateLow: boolean;
    /** Estilo do caido escolhido por dono ou mestre para este token. */
    fallenStyle: FallenStyle;
    /**
     * Faixa em que a troca manual (teclas 1 a 0) esta segurando: a
     * automatica so volta quando a vida cruzar para outra faixa.
     */
    manualHoldBand: HealthBand | null;
}

export const DEFAULT_HEALTH_CONFIG: HealthImageConfig = {
    enabled: true,
    woundedPct: 50,
    severePct: 25,
    woundedId: null,
    severeId: null,
    desaturateLow: true,
    fallenStyle: "tombado",
    manualHoldBand: null,
};

function pct(value: unknown, fallback: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
    return Math.min(99, Math.max(1, Math.round(value)));
}

function imageId(value: unknown): string | null {
    return typeof value === "string" && value !== "" ? value : null;
}

/** Configuracao valida a partir do que estiver salvo, sem inventar. */
export function normalizeHealthConfig(raw: unknown): HealthImageConfig {
    if (typeof raw !== "object" || raw === null) return { ...DEFAULT_HEALTH_CONFIG };
    const data = raw as Partial<Record<keyof HealthImageConfig, unknown>>;
    const woundedPct = pct(data.woundedPct, DEFAULT_HEALTH_CONFIG.woundedPct);
    let severePct = pct(data.severePct, DEFAULT_HEALTH_CONFIG.severePct);
    // Grave sempre abaixo de machucado, senao a faixa machucada some.
    if (severePct >= woundedPct) severePct = Math.max(1, woundedPct - 1);
    const hold = data.manualHoldBand;
    return {
        enabled: data.enabled !== false,
        woundedPct,
        severePct,
        woundedId: imageId(data.woundedId),
        severeId: imageId(data.severeId),
        desaturateLow: data.desaturateLow !== false,
        fallenStyle: FALLEN_STYLES.includes(data.fallenStyle as FallenStyle)
            ? (data.fallenStyle as FallenStyle)
            : "tombado",
        manualHoldBand: hold === "wounded" || hold === "severe" || hold === "down" ? hold : null,
    };
}

/**
 * Faixa de vida. So vida atual e maxima contam: temporaria fica de
 * fora por construcao (nem entra aqui). Sem maxima conhecida, ou sem
 * vida conhecida, a faixa e desconhecida e nada dispara.
 */
export function healthBand(
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    config: HealthImageConfig,
): HealthBand {
    if (typeof hp !== "number" || !Number.isFinite(hp)) return "unknown";
    if (typeof maxHp !== "number" || !Number.isFinite(maxHp) || maxHp <= 0) return "unknown";
    if (hp <= 0) return "down";
    const fraction = hp / maxHp;
    if (fraction <= config.severePct / 100) return "severe";
    if (fraction <= config.woundedPct / 100) return "wounded";
    return "normal";
}

export interface EffectiveImage {
    /** Imagem que o token mostra, ou null para token de texto. */
    imageId: string | null;
    /** Sem imagem escolhida para a faixa: vale a reserva visual. */
    fallback: boolean;
    /** Dessaturacao leve do limiar grave, sem duplicar com a reserva. */
    desaturate: boolean;
}

/**
 * Imagem efetiva do token. Acima do limiar, a ativa dos numeros 1 a 0.
 * Machucado e grave trocam para a escolhida; zero usa a grave, e sem
 * grave cai para a machucada. Sem imagem escolhida, mantem a ativa e
 * marca a reserva visual (dessaturar e tom avermelhado discreto).
 * Troca manual segurando na faixa mantem a ativa escolhida na mao.
 */
export function effectiveHealthImage(
    band: HealthBand,
    activeId: string | null,
    config: HealthImageConfig,
): EffectiveImage {
    const desaturate = config.enabled && config.desaturateLow && (band === "severe" || band === "down");
    if (!config.enabled || band === "normal" || band === "unknown") {
        return { imageId: activeId, fallback: false, desaturate: false };
    }
    if (config.manualHoldBand === band) {
        return { imageId: activeId, fallback: false, desaturate };
    }
    const chosen = band === "wounded" ? config.woundedId : (config.severeId ?? config.woundedId);
    if (chosen !== null) return { imageId: chosen, fallback: false, desaturate };
    return { imageId: activeId, fallback: true, desaturate };
}

/**
 * Troca manual de imagem (1 a 0 ou toque na galeria) com a vida numa
 * faixa machucada, grave ou zero: segura a escolha ate a vida cruzar
 * para outra faixa. Escolher justamente a imagem automatica da faixa
 * solta a trava. Na faixa normal, a escolha e a nova base e nao trava.
 */
export function manualHoldFor(band: HealthBand, chosenId: string | null, config: HealthImageConfig): HealthBand | null {
    if (!config.enabled || band === "normal" || band === "unknown") return null;
    const auto = effectiveHealthImage(band, null, { ...config, manualHoldBand: null });
    if (chosenId !== null && chosenId === auto.imageId) return null;
    return band;
}

/**
 * Vida cruzou para outra faixa: a trava manual da faixa antiga cai e
 * a automatica volta a mandar. Mesma faixa, nada muda.
 */
export function holdAfterBandChange(config: HealthImageConfig, newBand: HealthBand): HealthBand | null {
    if (config.manualHoldBand === null) return null;
    return config.manualHoldBand === newBand ? config.manualHoldBand : null;
}

// ------------------------------------------------------------ dano e cura

export const HP_FX_TTL_MS = 1600;
export const HP_SHAKE_MS = 380;

export interface HpFxEntry {
    /** Diferenca aplicada: negativo dano, positivo cura. */
    delta: number;
    startedAt: number;
}

export interface HpFxView {
    delta: number;
    /** 0 a 1, some no fim. */
    alpha: number;
    /** Subida do numero em pixels de tela (negativo sobe). */
    risePx: number;
    /** Tremida horizontal do dano, em pixels. Zero na cura. */
    shakePx: number;
    /** Pulso do anel: 0 a 1, forte no comeco. */
    pulse: number;
}

export class HpFxTracker {
    private entries = new Map<string, HpFxEntry[]>();

    add(shapeId: string, delta: number, now: number): void {
        if (!Number.isFinite(delta) || delta === 0) return;
        const list = this.entries.get(shapeId) ?? [];
        // Rajada de dano soma no numero vivo em vez de empilhar texto.
        const live = list[list.length - 1];
        if (live !== undefined && now - live.startedAt < 450 && Math.sign(live.delta) === Math.sign(delta)) {
            live.delta += delta;
            live.startedAt = now;
        } else {
            list.push({ delta, startedAt: now });
        }
        this.entries.set(shapeId, list.slice(-3));
    }

    views(shapeId: string, now: number, animate: boolean): HpFxView[] {
        const list = this.entries.get(shapeId) ?? [];
        const views: HpFxView[] = [];
        for (const entry of list) {
            const age = now - entry.startedAt;
            if (age < 0 || age >= HP_FX_TTL_MS) continue;
            const progress = age / HP_FX_TTL_MS;
            const shake =
                animate && entry.delta < 0 && age < HP_SHAKE_MS
                    ? Math.sin((age / HP_SHAKE_MS) * Math.PI * 5) * 3 * (1 - age / HP_SHAKE_MS)
                    : 0;
            views.push({
                delta: entry.delta,
                alpha: clamp01(1 - Math.max(0, progress - 0.55) / 0.45),
                risePx: animate ? -34 * progress : -10,
                shakePx: shake,
                pulse: clamp01(1 - age / 700),
            });
        }
        return views;
    }

    prune(now: number): string[] {
        const removed: string[] = [];
        for (const [shapeId, list] of this.entries) {
            const live = list.filter((entry) => now - entry.startedAt < HP_FX_TTL_MS);
            if (live.length === 0) {
                this.entries.delete(shapeId);
                removed.push(shapeId);
            } else if (live.length !== list.length) {
                this.entries.set(shapeId, live);
            }
        }
        return removed;
    }

    delete(shapeId: string): void {
        this.entries.delete(shapeId);
    }

    clear(): void {
        this.entries.clear();
    }

    ids(): string[] {
        return [...this.entries.keys()];
    }

    get size(): number {
        return this.entries.size;
    }
}

/**
 * Memoria da vida conhecida por token. Primeira vez que ve o token e
 * so semente (carga inicial, troca de cena): nao dispara. Depois,
 * so mudanca de verdade dispara, e o numero e a diferenca aplicada.
 * Sincronizacao repetida com o mesmo valor nao dispara.
 */
export class HpMemory {
    private known = new Map<string, number>();

    /** Registra sem disparar: carga inicial e troca de cena. */
    seed(shapeId: string, hp: number): void {
        if (Number.isFinite(hp)) this.known.set(shapeId, hp);
    }

    /** Devolve a diferenca aplicada, ou null quando nao dispara. */
    observe(shapeId: string, hp: number): number | null {
        if (!Number.isFinite(hp)) return null;
        const previous = this.known.get(shapeId);
        this.known.set(shapeId, hp);
        if (previous === undefined || previous === hp) return null;
        return hp - previous;
    }

    forget(shapeId: string): void {
        this.known.delete(shapeId);
    }

    clear(): void {
        this.known.clear();
    }
}

/** Tracker que conta como barra de vida (nunca o temporario). */
export function isHpTrackerName(name: string): boolean {
    if (/temp/i.test(name)) return false;
    return /^(hp|vida|pv|health|pontos de vida)$/i.test(name.trim()) || /\b(hp|vida|pv)\b/i.test(name);
}

// ----------------------------------------------------------------- caido

export const FALLEN_TRANSITION_MS = 450;

/**
 * Angulo do tombado: gira a imagem 90 graus em torno do centro, com
 * transicao curta ao cair e ao levantar. Movimento reduzido pula
 * direto para o angulo final, sem girar.
 */
export class FallenTracker {
    private entries = new Map<string, { from: number; to: number; startedAt: number }>();

    angle(shapeId: string, fallen: boolean, now: number, animate: boolean): number {
        const target = fallen ? Math.PI / 2 : 0;
        const entry = this.entries.get(shapeId);
        if (entry === undefined) {
            // Primeira vez que ve: ja nasce no angulo certo, sem girar
            // na carga da cena.
            this.entries.set(shapeId, { from: target, to: target, startedAt: now });
            return target;
        }
        if (entry.to !== target) {
            const current = this.currentAngle(entry, now, animate);
            entry.from = animate ? current : target;
            entry.to = target;
            entry.startedAt = now;
        }
        return this.currentAngle(entry, now, animate);
    }

    private currentAngle(
        entry: { from: number; to: number; startedAt: number },
        now: number,
        animate: boolean,
    ): number {
        if (!animate) return entry.to;
        const progress = clamp01((now - entry.startedAt) / FALLEN_TRANSITION_MS);
        const eased = 1 - (1 - progress) * (1 - progress);
        return entry.from + (entry.to - entry.from) * eased;
    }

    /** Ainda girando: precisa de redesenho continuo. */
    animating(shapeId: string, now: number): boolean {
        const entry = this.entries.get(shapeId);
        return entry !== undefined && entry.from !== entry.to && now - entry.startedAt < FALLEN_TRANSITION_MS;
    }

    ids(): string[] {
        return [...this.entries.keys()];
    }

    delete(shapeId: string): void {
        this.entries.delete(shapeId);
    }

    clear(): void {
        this.entries.clear();
    }
}

/** O estilo escolhido tomba, cinza, os dois ou so mostra icone. */
export function fallenVisual(style: FallenStyle): { rotate: boolean; gray: boolean; icon: boolean } {
    switch (style) {
        case "tombado":
            return { rotate: true, gray: false, icon: false };
        case "tombado-cinza":
            return { rotate: true, gray: true, icon: false };
        case "cinza":
            return { rotate: false, gray: true, icon: false };
        case "icone":
            return { rotate: false, gray: false, icon: true };
    }
}

// -------------------------------------------------------- condicao no corpo

export interface ConditionFx {
    /** Caido ou inconsciente: tomba igual ao zero de vida. */
    fallen: boolean;
    /** Concentrando: brilho e anel proprio. */
    concentrating: boolean;
    /** Invisivel: translucido para dono e mestre, some para os outros. */
    invisible: boolean;
    /** Envenenado: tom esverdeado discreto. */
    poisoned: boolean;
    /** Paralisado ou atordoado: icone e imagem parada (sem pulo). */
    frozen: boolean;
    /** Amedrontado: tremendo leve. */
    frightened: boolean;
    /** Cego: olhos fechados sobre o token. */
    blinded: boolean;
}

/**
 * Mapa das 16 condicoes sincronizadas para efeito no corpo. As que
 * nao tem efeito proprio (enfeiticado, surdo, agarrado, incapacitado,
 * petrificado, impedido, exaustao) ficam so com o icone que ja existe.
 */
export function conditionFx(conditions: readonly string[] | undefined): ConditionFx {
    const set = new Set(conditions ?? []);
    return {
        fallen: set.has("prone") || set.has("unconscious"),
        concentrating: set.has("concentrating"),
        invisible: set.has("invisible"),
        poisoned: set.has("poisoned"),
        frozen: set.has("paralyzed") || set.has("stunned"),
        frightened: set.has("frightened"),
        blinded: set.has("blinded"),
    };
}

/** Rotulos em portugues das 16 condicoes, como no inspetor. */
export const CONDITION_LABELS: Record<string, string> = {
    Cego: "blinded",
    Enfeitiçado: "charmed",
    Surdo: "deafened",
    Amedrontado: "frightened",
    Agarrado: "grappled",
    Incapacitado: "incapacitated",
    Invisível: "invisible",
    Paralisado: "paralyzed",
    Petrificado: "petrified",
    Envenenado: "poisoned",
    Caído: "prone",
    Impedido: "restrained",
    Atordoado: "stunned",
    Inconsciente: "unconscious",
    Exaustão: "exhaustion",
    Concentrando: "concentrating",
};

/**
 * Token sem ficha guarda condicao como indicador sincronizado com o
 * rotulo dela. Esses nomes viram os mesmos ids da ficha aqui.
 */
export function conditionIdsFromLabels(names: readonly string[]): string[] {
    return names.flatMap((name) => {
        const id = CONDITION_LABELS[name];
        return id === undefined ? [] : [id];
    });
}

export const CONDITIONS_WITHOUT_BODY_FX = [
    "charmed",
    "deafened",
    "grappled",
    "incapacitated",
    "petrified",
    "restrained",
    "exhaustion",
] as const;

// ------------------------------------------------------- vez na iniciativa

export const TURN_FX_TTL_MS = 1100;

export class TurnFxTracker {
    private entries = new Map<string, number>();

    /** Chegou a vez: pulinho e linha embaixo varrendo, uma vez so. */
    start(shapeId: string, now: number): void {
        this.entries.set(shapeId, now);
    }

    view(shapeId: string, now: number, animate: boolean): { hopPx: number; sweep: number; alpha: number } | undefined {
        const startedAt = this.entries.get(shapeId);
        if (startedAt === undefined) return undefined;
        const age = now - startedAt;
        if (age < 0 || age >= TURN_FX_TTL_MS) return undefined;
        const progress = age / TURN_FX_TTL_MS;
        return {
            hopPx: animate ? -Math.sin(Math.min(1, progress * 1.6) * Math.PI) * 6 : 0,
            sweep: progress,
            alpha: clamp01(1 - progress),
        };
    }

    prune(now: number): string[] {
        const removed: string[] = [];
        for (const [shapeId, startedAt] of this.entries) {
            if (now - startedAt >= TURN_FX_TTL_MS) {
                this.entries.delete(shapeId);
                removed.push(shapeId);
            }
        }
        return removed;
    }

    delete(shapeId: string): void {
        this.entries.delete(shapeId);
    }

    clear(): void {
        this.entries.clear();
    }

    ids(): string[] {
        return [...this.entries.keys()];
    }

    get size(): number {
        return this.entries.size;
    }
}

// ----------------------------------------------------------------- reacao

export const REACTION_MIN_INTERVAL_MS = 800;

/** Limite simples contra spam de reacao, no cliente e no servidor. */
export class ReactionRateLimiter {
    private last = new Map<string, number>();

    allow(key: string, now: number, minIntervalMs: number = REACTION_MIN_INTERVAL_MS): boolean {
        const previous = this.last.get(key);
        if (previous !== undefined && now - previous < minIntervalMs) return false;
        this.last.set(key, now);
        return true;
    }

    clear(): void {
        this.last.clear();
    }
}
