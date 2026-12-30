<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import { getImageSrcFromHash } from "../../assets/utils";
import { baseAdjust } from "../../core/http";
import type { GlobalId } from "../../core/id";
import { socket } from "../api/socket";
import { pickAsset } from "../systems/assets/ui";
import { normalizeHealthConfig, type FallenStyle, type HealthImageConfig } from "../systems/tokenFx/logic";

import { galleryShortcutLabel, movedGallery, normalizeGallery, type CharacterGallery } from "./characterGallery";

const props = defineProps<{ shape: GlobalId }>();
const { t } = useI18n();

const gallery = ref<CharacterGallery>({ activeId: null, images: [] });
const healthConfig = ref<HealthImageConfig>(normalizeHealthConfig(undefined));
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const fileInput = ref<HTMLInputElement>();

interface GalleryResult {
    ok: boolean;
    error?: string;
    shape?: string;
    gallery?: unknown;
    healthConfig?: unknown;
}

function applyResult(result: GalleryResult | undefined): boolean {
    if (result?.ok !== true) {
        error.value = t("game.ui.shell.images_error");
        return false;
    }
    gallery.value = normalizeGallery(result.gallery);
    if (result.healthConfig !== undefined) {
        healthConfig.value = normalizeHealthConfig(result.healthConfig);
    }
    error.value = "";
    return true;
}

async function load(): Promise<void> {
    loading.value = true;
    try {
        const result = (await socket.emitWithAck("Character.Images.Get", {
            shape: props.shape,
        })) as GalleryResult;
        applyResult(result);
    } catch {
        error.value = t("game.ui.shell.images_error");
    } finally {
        loading.value = false;
    }
}

function onSync(data: GalleryResult): void {
    if (data.shape !== props.shape) return;
    gallery.value = normalizeGallery(data.gallery);
    if (data.healthConfig !== undefined && data.healthConfig !== null) {
        healthConfig.value = normalizeHealthConfig(data.healthConfig);
    }
}

onMounted(() => {
    socket.on("Character.Images.Sync", onSync);
    void load();
});
onBeforeUnmount(() => socket.off("Character.Images.Sync", onSync));
watch(
    () => props.shape,
    () => void load(),
);

async function upload(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = input.files;
    if (files === null || files.length === 0) return;
    busy.value = true;
    error.value = "";
    try {
        const form = new FormData();
        for (const file of files) form.append("files", file);
        const response = await fetch(
            baseAdjust(`api/character-images/upload?shape=${encodeURIComponent(props.shape)}`),
            { method: "POST", body: form, credentials: "same-origin" },
        );
        const result = (await response.json().catch(() => undefined)) as GalleryResult | undefined;
        if (!response.ok || !applyResult(result)) {
            error.value =
                result?.error === "not_an_image"
                    ? t("game.ui.shell.images_not_image")
                    : result?.error === "file_too_large" || result?.error === "total_too_large"
                      ? t("game.ui.shell.images_too_large")
                      : t("game.ui.shell.images_error");
        }
    } catch {
        error.value = t("game.ui.shell.images_error");
    } finally {
        busy.value = false;
        input.value = "";
    }
}

async function addFromAssets(): Promise<void> {
    const entryId = await pickAsset();
    if (entryId === null) return;
    busy.value = true;
    try {
        const result = (await socket.emitWithAck("Character.Images.AddExisting", {
            shape: props.shape,
            entryId,
        })) as GalleryResult;
        if (!applyResult(result)) error.value = t("game.ui.shell.images_not_image");
    } catch {
        error.value = t("game.ui.shell.images_error");
    } finally {
        busy.value = false;
    }
}

async function setActive(imageId: string | null): Promise<void> {
    if (busy.value || gallery.value.activeId === imageId) return;
    busy.value = true;
    try {
        const result = (await socket.emitWithAck("Character.Images.SetActive", {
            shape: props.shape,
            imageId,
        })) as GalleryResult;
        applyResult(result);
    } catch {
        error.value = t("game.ui.shell.images_error");
    } finally {
        busy.value = false;
    }
}

async function move(imageId: string, direction: -1 | 1): Promise<void> {
    if (busy.value || movedGallery(gallery.value, imageId, direction) === null) return;
    busy.value = true;
    try {
        const result = (await socket.emitWithAck("Character.Images.Move", {
            shape: props.shape,
            imageId,
            direction,
        })) as GalleryResult;
        applyResult(result);
    } catch {
        error.value = t("game.ui.shell.images_error");
    } finally {
        busy.value = false;
    }
}

async function remove(imageId: string): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    try {
        const result = (await socket.emitWithAck("Character.Images.Remove", {
            shape: props.shape,
            imageId,
        })) as GalleryResult;
        applyResult(result);
    } catch {
        error.value = t("game.ui.shell.images_error");
    } finally {
        busy.value = false;
    }
}
// Imagens por estado de vida e estilo do caido: mesma permissao da
// galeria, configuracao acompanha o personagem entre cenas.
async function saveHealthConfig(patch: Partial<HealthImageConfig>): Promise<void> {
    if (busy.value) return;
    const next = normalizeHealthConfig({ ...healthConfig.value, ...patch, manualHoldBand: null });
    busy.value = true;
    try {
        const result = (await socket.emitWithAck("Character.HealthImages.Set", {
            shape: props.shape,
            config: next,
        })) as GalleryResult;
        applyResult(result);
    } catch {
        error.value = t("game.ui.shell.images_error");
    } finally {
        busy.value = false;
    }
}

function healthImageValue(event: Event): string | null {
    const value = (event.target as HTMLSelectElement).value;
    return value === "" ? null : value;
}

function healthPctValue(event: Event, fallback: number): number {
    const value = Number((event.target as HTMLInputElement).value);
    return Number.isFinite(value) ? value : fallback;
}
</script>

<template>
    <section class="character-images" :aria-label="t('game.ui.shell.images_title')">
        <div class="character-images-title">{{ t("game.ui.shell.images_title") }}</div>
        <p class="character-images-hint">{{ t("game.ui.shell.images_hint") }}</p>
        <div v-if="loading" class="character-images-empty shell-empty">{{ t("game.ui.shell.images_loading") }}</div>
        <div v-else-if="gallery.images.length === 0" class="character-images-empty shell-empty">
            {{ t("game.ui.shell.images_empty") }}
        </div>
        <div v-else class="character-images-grid">
            <div
                v-for="(image, index) in gallery.images"
                :key="image.id"
                class="character-image"
                :class="{ 'is-active': gallery.activeId === image.id }"
            >
                <button
                    type="button"
                    class="character-image-pick"
                    :disabled="busy"
                    :aria-pressed="gallery.activeId === image.id"
                    :aria-label="`${t('game.ui.shell.images_use')} ${image.name} (${
                        index < 10
                            ? t('game.ui.shell.images_key', { key: galleryShortcutLabel(index) })
                            : t('game.ui.shell.images_position', { position: index + 1 })
                    })`"
                    :title="image.name"
                    @click="setActive(image.id)"
                >
                    <img :src="getImageSrcFromHash(image.hash, { thumbnailFormat: 'webp' })" :alt="image.name" />
                    <span class="character-image-number" aria-hidden="true">{{ galleryShortcutLabel(index) }}</span>
                    <span v-if="gallery.activeId === image.id" class="character-image-active">
                        {{ t("game.ui.shell.images_active") }}
                    </span>
                </button>
                <button
                    type="button"
                    class="character-image-remove"
                    :disabled="busy"
                    :aria-label="`${t('game.ui.shell.images_remove')} ${image.name}`"
                    :title="t('game.ui.shell.images_remove')"
                    @click="remove(image.id)"
                >
                    <font-awesome-icon icon="trash-alt" />
                </button>
                <div class="character-image-move">
                    <button
                        type="button"
                        :disabled="busy || index === 0"
                        :aria-label="`${t('game.ui.shell.images_move_left')} ${image.name}`"
                        :title="t('game.ui.shell.images_move_left')"
                        @click="move(image.id, -1)"
                    >
                        <font-awesome-icon icon="chevron-left" />
                    </button>
                    <button
                        type="button"
                        :disabled="busy || index === gallery.images.length - 1"
                        :aria-label="`${t('game.ui.shell.images_move_right')} ${image.name}`"
                        :title="t('game.ui.shell.images_move_right')"
                        @click="move(image.id, 1)"
                    >
                        <font-awesome-icon icon="chevron-right" />
                    </button>
                </div>
            </div>
        </div>
        <div class="character-health">
            <div class="character-images-title">{{ t("game.ui.shell.health_images_title") }}</div>
            <p class="character-images-hint">{{ t("game.ui.shell.health_images_hint") }}</p>
            <label class="character-health-row">
                <input
                    type="checkbox"
                    :checked="healthConfig.enabled"
                    :disabled="busy"
                    @change="saveHealthConfig({ enabled: ($event.target as HTMLInputElement).checked })"
                />
                {{ t("game.ui.shell.health_images_enabled") }}
            </label>
            <label class="character-health-row">
                <span>{{ t("game.ui.shell.health_wounded_image") }}</span>
                <select
                    :value="healthConfig.woundedId ?? ''"
                    :disabled="busy || gallery.images.length === 0"
                    @change="saveHealthConfig({ woundedId: healthImageValue($event) })"
                >
                    <option value="">{{ t("game.ui.shell.health_no_image") }}</option>
                    <option v-for="image in gallery.images" :key="image.id" :value="image.id">
                        {{ image.name || t("game.ui.shell.images_unnamed") }}
                    </option>
                </select>
            </label>
            <label class="character-health-row">
                <span>{{ t("game.ui.shell.health_wounded_pct") }}</span>
                <input
                    type="number"
                    min="2"
                    max="99"
                    :value="healthConfig.woundedPct"
                    :disabled="busy"
                    @change="saveHealthConfig({ woundedPct: healthPctValue($event, healthConfig.woundedPct) })"
                />
            </label>
            <label class="character-health-row">
                <span>{{ t("game.ui.shell.health_severe_image") }}</span>
                <select
                    :value="healthConfig.severeId ?? ''"
                    :disabled="busy || gallery.images.length === 0"
                    @change="saveHealthConfig({ severeId: healthImageValue($event) })"
                >
                    <option value="">{{ t("game.ui.shell.health_no_image") }}</option>
                    <option v-for="image in gallery.images" :key="image.id" :value="image.id">
                        {{ image.name || t("game.ui.shell.images_unnamed") }}
                    </option>
                </select>
            </label>
            <label class="character-health-row">
                <span>{{ t("game.ui.shell.health_severe_pct") }}</span>
                <input
                    type="number"
                    min="1"
                    max="98"
                    :value="healthConfig.severePct"
                    :disabled="busy"
                    @change="saveHealthConfig({ severePct: healthPctValue($event, healthConfig.severePct) })"
                />
            </label>
            <label class="character-health-row">
                <input
                    type="checkbox"
                    :checked="healthConfig.desaturateLow"
                    :disabled="busy"
                    @change="saveHealthConfig({ desaturateLow: ($event.target as HTMLInputElement).checked })"
                />
                {{ t("game.ui.shell.health_desaturate") }}
            </label>
            <label class="character-health-row">
                <span>{{ t("game.ui.shell.fallen_style") }}</span>
                <select
                    :value="healthConfig.fallenStyle"
                    :disabled="busy"
                    @change="
                        saveHealthConfig({
                            fallenStyle: ($event.target as HTMLSelectElement).value as FallenStyle,
                        })
                    "
                >
                    <option value="tombado">{{ t("game.ui.shell.fallen_tombado") }}</option>
                    <option value="tombado-cinza">{{ t("game.ui.shell.fallen_tombado_cinza") }}</option>
                    <option value="cinza">{{ t("game.ui.shell.fallen_cinza") }}</option>
                    <option value="icone">{{ t("game.ui.shell.fallen_icone") }}</option>
                </select>
            </label>
            <p class="character-images-hint">{{ t("game.ui.shell.health_manual_hint") }}</p>
        </div>
        <div class="character-images-actions">
            <button type="button" :disabled="busy" @click="fileInput?.click()">
                <font-awesome-icon icon="plus" />
                {{ t("game.ui.shell.images_add") }}
            </button>
            <button type="button" :disabled="busy" @click="addFromAssets">
                {{ t("game.ui.shell.images_from_assets") }}
            </button>
            <button v-if="gallery.activeId !== null" type="button" :disabled="busy" @click="setActive(null)">
                {{ t("game.ui.shell.images_none") }}
            </button>
        </div>
        <input
            ref="fileInput"
            class="character-images-input"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            @change="upload"
        />
        <div v-if="error" class="character-images-error" role="alert">{{ error }}</div>
    </section>
</template>

<style scoped lang="scss">
.character-images {
    margin-top: 1rem;
}

.character-images-title {
    font-weight: 700;
    margin-bottom: 0.25rem;
}

.character-images-hint {
    color: var(--shell-text-dim);
    font-size: 0.85rem;
    line-height: 1.45;
    margin: 0 0 0.5rem;
}

.character-images-empty {
    margin: 0 0 0.5rem;
}

.character-images-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
    gap: 0.5rem;
}

.character-image {
    position: relative;
}

.character-image-pick {
    position: relative;
    display: block;
    width: 100%;
    min-height: 44px;
    aspect-ratio: 1;
    padding: 0;
    overflow: hidden;
    border: 2px solid transparent;
    border-radius: 0.5rem;
    background: rgba(255, 255, 255, 0.06);
    cursor: pointer;

    img {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
    }

    &:focus-visible {
        outline: 2px solid #c4b5fd;
        outline-offset: 2px;
    }
}

.character-image.is-active .character-image-pick {
    border-color: #c4b5fd;
}

.character-image-active {
    position: absolute;
    left: 0.25rem;
    bottom: 0.25rem;
    padding: 0.1rem 0.35rem;
    border-radius: 999px;
    background: rgba(30, 16, 48, 0.9);
    color: #f3e8ff;
    font-size: 0.72rem;
}

.character-image-number {
    position: absolute;
    top: 0.25rem;
    left: 0.25rem;
    min-width: 1.5rem;
    padding: 0.1rem 0.3rem;
    border-radius: 0.4rem;
    background: rgba(30, 16, 48, 0.9);
    color: #f3e8ff;
    font-size: 0.85rem;
    font-weight: 700;
    line-height: 1.2;
    text-align: center;
}

.character-image-move {
    display: flex;
    gap: 0.25rem;
    margin-top: 0.25rem;

    button {
        flex: 1;
        min-height: 44px;
        border: none;
        border-radius: 0.5rem;
        background: rgba(255, 255, 255, 0.08);
        color: inherit;
        cursor: pointer;

        &:disabled {
            opacity: 0.35;
            cursor: default;
        }

        &:focus-visible {
            outline: 2px solid #c4b5fd;
            outline-offset: 2px;
        }
    }
}

.character-image-remove {
    position: absolute;
    top: 0.25rem;
    right: 0.25rem;
    width: 44px;
    height: 44px;
    border: none;
    border-radius: 0.5rem;
    background: rgba(30, 16, 48, 0.85);
    color: #fff;
    cursor: pointer;
}

.character-images-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.5rem;

    button {
        min-height: 44px;
        padding: 0.5rem 0.75rem;
        border-radius: 0.5rem;
        cursor: pointer;
    }
}

.character-health {
    margin-top: 1rem;
}

.character-health-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-height: 44px;

    select,
    input[type="number"] {
        max-width: 55%;
        min-height: 36px;
    }

    input[type="number"] {
        width: 4.5rem;
    }
}

.character-images-input {
    display: none;
}

.character-images-error {
    margin-top: 0.5rem;
    color: #ffb4b4;
}
</style>
