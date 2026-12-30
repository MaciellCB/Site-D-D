<script setup lang="ts">
import DOMPurify from "dompurify";
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { POSITION, useToast } from "vue-toastification";

import { ToolMode, ToolName } from "../../models/tools";
import { roomState } from "../../systems/room/state";
import { activeToolMode, activateTool, toggleActiveMode } from "../../tools/tools";
import { diceTool } from "../../tools/variants/dice";
import { SpellShape, spellTool } from "../../tools/variants/spell";

import {
    loadCatalog,
    parseArea,
    parseDamageAlternatives,
    searchCatalog,
    type CatalogData,
    type CatalogEntry,
    type CatalogKind,
} from "./catalog";

const emit = defineEmits<(e: "close") => void>();

const { t } = useI18n();
const toast = useToast();

const data = ref<CatalogData | undefined>();
const loading = ref(true);
const failed = ref(false);
const query = ref("");
const kind = ref<CatalogKind>("all");
const level = ref<number | undefined>();
const category = ref<string | undefined>();
const selected = ref<CatalogEntry | undefined>();
const damageInput = ref("");

async function load(force = false): Promise<void> {
    loading.value = true;
    failed.value = false;
    try {
        data.value = await loadCatalog(force);
    } catch (error) {
        console.error("Nao foi possivel carregar o catalogo do site.", error);
        failed.value = true;
    } finally {
        loading.value = false;
    }
}

onMounted(() => {
    void load();
});

watch(kind, () => {
    level.value = undefined;
    category.value = undefined;
});

const categories = computed(() =>
    data.value === undefined
        ? []
        : [...new Set(data.value.items.map((item) => item.category))].sort((a, b) => a.localeCompare(b, "pt-BR")),
);

const search = computed(() =>
    data.value === undefined
        ? { results: [], total: 0 }
        : searchCatalog(data.value, {
              query: query.value,
              kind: kind.value,
              level: level.value,
              category: category.value,
          }),
);

const spell = computed(() => selected.value?.spell);
const item = computed(() => selected.value?.item);

const spellAreaText = computed(() => {
    const area = spell.value?.attrs?.area?.trim();
    return area === undefined || area === "" || area === "-" ? undefined : area;
});
const parsedArea = computed(() => parseArea(spellAreaText.value));

const damageText = computed(() => {
    const damage = (spell.value?.damage ?? item.value?.damage)?.trim();
    return damage === undefined || damage === "" || damage === "-" ? undefined : damage;
});
const damageAlternatives = computed(() => parseDamageAlternatives(damageText.value));

watch(selected, () => {
    damageInput.value = damageAlternatives.value[0] ?? "";
});

function choose(entry: CatalogEntry): void {
    selected.value = entry;
}

function cleanDescription(html: string): string {
    return DOMPurify.sanitize(html, {
        ALLOWED_TAGS: ["p", "strong", "em", "ul", "li", "br"],
        ALLOWED_ATTR: [],
    });
}

function levelLabel(levelNumber: number): string {
    return levelNumber === 0
        ? t("game.ui.compendium.catalog.cantrip")
        : t("game.ui.compendium.catalog.level", { level: levelNumber });
}

function componentsLabel(): string | undefined {
    const components = spell.value?.components;
    if (components === undefined) return undefined;
    const parts = [
        ...(components.V === true ? ["V"] : []),
        ...(components.S === true ? ["S"] : []),
        ...(components.M === true ? ["M"] : []),
    ];
    if (parts.length === 0) return undefined;
    const material = spell.value?.material?.trim();
    return material === undefined || material === "" ? parts.join(", ") : `${parts.join(", ")} (${material})`;
}

function factRows(): { label: string; value: string }[] {
    const rows: { label: string; value: string }[] = [];
    const push = (label: string, value: string | number | undefined): void => {
        if (value === undefined || value === "" || value === "-") return;
        rows.push({ label, value: String(value) });
    };
    if (spell.value !== undefined) {
        const attrs = spell.value.attrs;
        push(t("game.ui.compendium.catalog.casting_time"), attrs?.execucao);
        push(t("game.ui.compendium.catalog.range"), attrs?.alcance);
        push(t("game.ui.compendium.catalog.area"), spellAreaText.value);
        push(t("game.ui.compendium.catalog.target"), attrs?.alvo);
        push(t("game.ui.compendium.catalog.duration"), attrs?.duracao);
        push(t("game.ui.compendium.catalog.save"), attrs?.resistencia);
        push(t("game.ui.compendium.catalog.damage"), damageText.value);
        push(t("game.ui.compendium.catalog.scaling"), spell.value.scaling);
        push(t("game.ui.compendium.catalog.components"), componentsLabel());
        push(t("game.ui.compendium.catalog.classes"), spell.value.spellClass);
    }
    if (item.value !== undefined) {
        push(t("game.ui.compendium.catalog.rarity"), item.value.rarity);
        push(t("game.ui.compendium.catalog.attunement"), item.value.attunement);
        push(
            t("game.ui.compendium.catalog.damage"),
            damageText.value === undefined ? undefined : [damageText.value, ...(item.value.damageType ?? [])].join(" "),
        );
        push(t("game.ui.compendium.catalog.defense"), item.value.defense);
        push(t("game.ui.compendium.catalog.range"), item.value.alcance);
        push(t("game.ui.compendium.catalog.proficiency"), item.value.proficiency);
        push(t("game.ui.compendium.catalog.source"), item.value.source);
    }
    return rows;
}

async function activateArea(): Promise<void> {
    if (activeToolMode.value === ToolMode.Build) toggleActiveMode();
    await spellTool.setInteractionMode("create");
    const area = parsedArea.value;
    if (area !== undefined) {
        spellTool.setSpellShape(
            area.shape === "circle" ? SpellShape.Circle : area.shape === "cone" ? SpellShape.Cone : SpellShape.Square,
        );
        spellTool.setSizeInMeters(area.sizeMeters);
    }
    activateTool(ToolName.Spell);
    emit("close");
}

async function rollDamage(expression: string): Promise<void> {
    const name = selected.value?.name;
    if (name === undefined || expression.trim() === "") return;
    try {
        await diceTool.roll(expression.trim(), { label: `${name}: ${expression.trim()}` });
    } catch (error) {
        console.error("Nao foi possivel rolar o dano do catalogo.", error);
        toast.error(t("game.ui.compendium.catalog.roll_error"), { position: POSITION.TOP_RIGHT });
    }
}
</script>

<template>
    <div id="site-catalog">
        <div class="catalog-controls">
            <input
                v-model="query"
                type="search"
                :placeholder="t('game.ui.compendium.catalog.search')"
                :aria-label="t('game.ui.compendium.catalog.search')"
            />
            <div class="catalog-kinds" role="group">
                <button
                    v-for="option of ['all', 'spells', 'items'] as const"
                    :key="option"
                    type="button"
                    :class="{ selected: kind === option }"
                    :aria-pressed="kind === option"
                    @click="kind = option"
                >
                    {{ t(`game.ui.compendium.catalog.${option}`) }}
                </button>
            </div>
            <select v-if="kind === 'spells'" v-model="level" :aria-label="t('game.ui.compendium.catalog.all_levels')">
                <option :value="undefined">{{ t("game.ui.compendium.catalog.all_levels") }}</option>
                <option v-for="n of 10" :key="n - 1" :value="n - 1">{{ levelLabel(n - 1) }}</option>
            </select>
            <select
                v-if="kind === 'items'"
                v-model="category"
                :aria-label="t('game.ui.compendium.catalog.all_categories')"
            >
                <option :value="undefined">{{ t("game.ui.compendium.catalog.all_categories") }}</option>
                <option v-for="name of categories" :key="name" :value="name">{{ name }}</option>
            </select>
        </div>

        <p v-if="loading" class="catalog-note shell-empty">{{ t("game.ui.compendium.catalog.loading") }}</p>
        <div v-else-if="failed" class="catalog-note shell-empty">
            <p>{{ t("game.ui.compendium.catalog.error") }}</p>
            <button type="button" class="catalog-action" @click="load(true)">
                {{ t("game.ui.compendium.catalog.retry") }}
            </button>
        </div>
        <template v-else-if="data">
            <p class="catalog-note">
                {{ t("game.ui.compendium.catalog.total", { spells: data.counts.spells, items: data.counts.items }) }}
            </p>
            <p v-if="!data.roleVerified" class="catalog-note catalog-warning">
                {{ t("game.ui.compendium.catalog.role_unverified") }}
            </p>
            <div id="catalog-body" :class="{ split: selected !== undefined }">
                <div id="catalog-list">
                    <p v-if="search.total === 0" class="catalog-note shell-empty">
                        {{ t("game.ui.compendium.catalog.empty") }}
                    </p>
                    <button
                        v-for="entry of search.results"
                        :key="`${entry.kind}:${entry.spell?.id ?? entry.item?.id}`"
                        type="button"
                        :class="{ selected: selected?.name === entry.name && selected?.kind === entry.kind }"
                        @click="choose(entry)"
                    >
                        <span>{{ entry.name }}</span>
                        <small>{{ entry.detail }}</small>
                    </button>
                    <p v-if="search.total > search.results.length" class="catalog-note">
                        {{
                            t("game.ui.compendium.catalog.showing", {
                                shown: search.results.length,
                                total: search.total,
                            })
                        }}
                    </p>
                </div>
                <div v-if="selected" id="catalog-detail">
                    <h2>{{ selected.name }}</h2>
                    <p class="catalog-subtitle">
                        <template v-if="spell">{{ levelLabel(spell.levelNumber) }} · {{ spell.school }}</template>
                        <template v-else-if="item">
                            {{ item.category }} · {{ item.subcategory }} · {{ item.type }}
                        </template>
                        <span v-if="spell?.concentration" class="catalog-badge">
                            {{ t("game.ui.compendium.catalog.concentration") }}
                        </span>
                        <span v-if="spell?.ritual" class="catalog-badge">
                            {{ t("game.ui.compendium.catalog.ritual") }}
                        </span>
                    </p>
                    <dl class="catalog-facts">
                        <template v-for="row of factRows()" :key="row.label">
                            <dt>{{ row.label }}</dt>
                            <dd>{{ row.value }}</dd>
                        </template>
                    </dl>
                    <p v-if="item?.caracteristicas?.length" class="catalog-note">
                        {{ item.caracteristicas.join(" · ") }}
                    </p>
                    <div class="catalog-actions">
                        <button v-if="spellAreaText" type="button" class="catalog-action" @click="activateArea">
                            <font-awesome-icon icon="shapes" />
                            {{
                                parsedArea
                                    ? t("game.ui.compendium.catalog.activate_area", { area: spellAreaText })
                                    : t("game.ui.compendium.catalog.activate_area_manual")
                            }}
                        </button>
                        <template v-if="roomState.reactive.enableDice && damageText">
                            <button
                                v-for="expression of damageAlternatives"
                                :key="expression"
                                type="button"
                                class="catalog-action"
                                @click="rollDamage(expression)"
                            >
                                <font-awesome-icon icon="dice-d20" />
                                {{ t("game.ui.compendium.catalog.roll_damage", { expression }) }}
                            </button>
                        </template>
                    </div>
                    <p v-if="spellAreaText && !parsedArea" class="catalog-note">
                        {{ t("game.ui.compendium.catalog.area_manual_hint") }}
                    </p>
                    <div v-if="roomState.reactive.enableDice && damageText" class="catalog-roll-manual">
                        <input
                            v-model="damageInput"
                            type="text"
                            :placeholder="t('game.ui.compendium.catalog.damage_expression')"
                            :aria-label="t('game.ui.compendium.catalog.damage_expression')"
                            @keydown.enter="rollDamage(damageInput)"
                        />
                        <button type="button" class="catalog-action" @click="rollDamage(damageInput)">
                            {{ t("game.ui.compendium.catalog.roll") }}
                        </button>
                    </div>
                    <p
                        v-if="roomState.reactive.enableDice && damageText && damageAlternatives.length === 0"
                        class="catalog-note"
                    >
                        {{ t("game.ui.compendium.catalog.damage_manual_hint") }}
                    </p>
                    <!-- Descricao do catalogo do site, sanitizada: so texto e lista. -->
                    <!-- eslint-disable-next-line vue/no-v-html -->
                    <div
                        class="catalog-description"
                        v-html="cleanDescription(selected.spell?.description ?? selected.item?.description ?? '')"
                    ></div>
                </div>
            </div>
        </template>
    </div>
</template>

<style lang="scss">
#site-catalog {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-height: 0;

    .catalog-controls {
        display: flex;
        flex-wrap: wrap;
        gap: 0.45rem;

        input[type="search"] {
            flex: 1 1 12rem;
            min-height: 2.75rem;
            padding: 0.4rem 0.7rem;
            border: 1px solid rgba(139, 92, 246, 0.4);
            border-radius: 0.6rem;
            background: rgba(255, 255, 255, 0.05);
            color: inherit;
            font: inherit;
        }

        select {
            min-height: 2.75rem;
            padding: 0.4rem 0.5rem;
            border: 1px solid rgba(139, 92, 246, 0.4);
            border-radius: 0.6rem;
            background: #232742;
            color: inherit;
            font: inherit;
        }
    }

    .catalog-kinds {
        display: flex;
        gap: 0.3rem;

        button {
            min-height: 2.75rem;
            padding: 0.3rem 0.8rem;
            border: 1px solid rgba(139, 92, 246, 0.4);
            border-radius: 1rem;
            background: transparent;
            color: #c4b5fd;
            cursor: pointer;
            font: inherit;

            &.selected {
                border-color: #c4b5fd;
                background: #c4b5fd;
                color: #171a2b;
                font-weight: 700;
            }
        }
    }

    .catalog-note {
        margin: 0;
        color: var(--shell-text-dim);
        font-size: 0.85rem;
    }

    .catalog-warning {
        color: #fbbf24;
    }

    #catalog-body {
        display: grid;
        grid-template-columns: 1fr;
        gap: 1rem;
        min-height: 0;
        overflow: hidden;

        &.split {
            grid-template-columns: 16rem 1fr;
        }
    }

    #catalog-list,
    #catalog-detail {
        overflow: auto;
        max-height: 52vh;
        min-height: 0;
    }

    #catalog-list > button {
        display: flex;
        justify-content: space-between;
        gap: 0.75rem;
        width: 100%;
        min-height: 2.75rem;
        align-items: center;
        padding: 0.4rem 0.5rem;
        border: none;
        background: transparent;
        color: inherit;
        text-align: left;
        cursor: pointer;
        font: inherit;

        &.selected,
        &:hover {
            background: rgba(139, 92, 246, 0.18);
        }

        small {
            margin-left: auto;
            color: var(--shell-text-dim);
            white-space: nowrap;
        }
    }

    #catalog-detail {
        h2 {
            margin: 0 0 0.25rem;
        }

        .catalog-subtitle {
            margin: 0 0 0.6rem;
            color: var(--shell-text-dim);
        }

        .catalog-badge {
            margin-left: 0.4rem;
            padding: 0.1rem 0.5rem;
            border: 1px solid rgba(196, 181, 253, 0.55);
            border-radius: 1rem;
            color: #c4b5fd;
            font-size: 0.75rem;
        }
    }

    .catalog-facts {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 0.2rem 0.8rem;
        margin: 0 0 0.7rem;

        dt {
            color: var(--shell-text-dim);
            font-weight: 650;
        }

        dd {
            margin: 0;
        }
    }

    .catalog-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.45rem;
        margin: 0.4rem 0;
    }

    .catalog-action {
        min-height: 2.75rem;
        padding: 0.4rem 0.9rem;
        border: 1px solid rgba(196, 181, 253, 0.55);
        border-radius: 0.6rem;
        background: rgba(99, 102, 241, 0.28);
        color: #fff;
        cursor: pointer;
        font: inherit;
        font-weight: 650;

        &:hover {
            background: rgba(99, 102, 241, 0.45);
        }
    }

    .catalog-roll-manual {
        display: flex;
        gap: 0.45rem;
        margin: 0.4rem 0;

        input {
            flex: 0 1 12rem;
            min-height: 2.75rem;
            padding: 0.4rem 0.7rem;
            border: 1px solid rgba(139, 92, 246, 0.4);
            border-radius: 0.6rem;
            background: rgba(255, 255, 255, 0.05);
            color: inherit;
            font: inherit;
        }
    }

    .catalog-description {
        line-height: 1.45;

        ul {
            padding-left: 1.1rem;
        }
    }

    @media (max-width: 700px) {
        #catalog-body.split {
            grid-template-columns: 1fr;
        }

        #catalog-list {
            max-height: 32vh;
        }

        #catalog-detail {
            max-height: 40vh;
        }
    }
}
</style>
