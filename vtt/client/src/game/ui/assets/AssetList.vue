<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue";
import { useI18n } from "vue-i18n";

import { assetSystem } from "../../../assets";
import { getFolder, sendCreateFolder } from "../../../assets/emits";
import type { AssetEntryId } from "../../../assets/models";
import { socket } from "../../../assets/socket";
import { assetState } from "../../../assets/state";
import { canEdit } from "../../../assets/ui/access";
import AssetListCore from "../../../assets/ui/AssetListCore.vue";
import AssetListCoreActions from "../../../assets/ui/AssetListCoreActions.vue";
import AssetSearchCore from "../../../assets/ui/AssetSearchCore.vue";
import AssetUploadProgress from "../../../assets/ui/AssetUploadProgress.vue";
import { assetGameSystem } from "../../systems/assets";
import { assetGameState } from "../../systems/assets/state";
import { closeAssetManager } from "../../systems/assets/ui";

import { assetCategoryDefinitions, type AssetCategoryAsset, type AssetCategoryFolder } from "./categories";

const { t } = useI18n();

const assetsDialogFooter = useTemplateRef<HTMLDivElement>("assetsDialogFooter");
const searchCore = useTemplateRef<InstanceType<typeof AssetSearchCore>>("searchCore");
const categoryFolders = ref<AssetCategoryFolder[]>(assetCategoryDefinitions.map((category) => ({ ...category })));
let categoryFoldersInitialized = false;

function normalizeFolderName(name: string): string {
    return name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase();
}

async function refreshCategoryFolders(createMissing = false): Promise<void> {
    const root = assetState.reactive.root;
    if (root === undefined) return;

    const rootData = await getFolder(root);
    const rootFolders = (rootData?.folder.children ?? []).filter((entry) => entry.asset === null);
    const foldersByName = new Map(rootFolders.map((folder) => [normalizeFolderName(folder.name), folder]));

    if (createMissing && !categoryFoldersInitialized && canEdit(root)) {
        categoryFoldersInitialized = true;
        for (const category of assetCategoryDefinitions) {
            if (!foldersByName.has(normalizeFolderName(category.folderName))) {
                sendCreateFolder({ name: category.folderName, parent: root });
            }
        }
    }

    categoryFolders.value = assetCategoryDefinitions.map((category) => {
        const folder = foldersByName.get(normalizeFolderName(category.folderName));
        return folder === undefined ? { ...category } : { ...category, id: folder.id };
    });

    const categoryAssets = new Map<string, AssetCategoryAsset[]>(
        await Promise.all(
            categoryFolders.value.map(async (category) => {
                if (category.id === undefined) return [category.folderName, [] as AssetCategoryAsset[]] as const;
                const folder = await getFolder(category.id);
                const assets =
                    folder?.folder.children
                        ?.filter((entry) => entry.asset !== null)
                        .map((entry) => ({
                            entryId: entry.id,
                            assetId: entry.asset!.id,
                            hash: entry.asset!.fileHash,
                            name: entry.name,
                        })) ?? [];
                return [category.folderName, assets] as const;
            }),
        ),
    );
    assetGameState.mutableReactive.categoryAssets = categoryAssets;
}

async function load(): Promise<void> {
    await assetSystem.loadFolder(assetState.currentFolder.value);
    await refreshCategoryFolders(true);
    await focusSearchIfRequested();
}

async function focusSearchIfRequested(): Promise<void> {
    if (assetGameState.raw.focusSearch) {
        await nextTick(() => searchCore.value?.focus());
        assetGameState.mutableReactive.focusSearch = false;
    }
}

onMounted(async () => {
    socket.on("Asset.Add", onAssetAdded);
    if (socket.connected) {
        await load();
    } else {
        socket.connect();
        socket.once("connect", load);
    }
});

onUnmounted(() => {
    socket.off("Asset.Add", onAssetAdded);
});

watch(
    () => assetGameState.reactive.managerOpen,
    (isOpen) => {
        if (isOpen) void load();
    },
);

function onAssetAdded(data: { asset: { id: AssetEntryId; name: string }; parent: AssetEntryId }): void {
    const root = assetState.reactive.root;
    if (
        root !== undefined &&
        (data.parent === root || categoryFolders.value.some((folder) => folder.id === data.parent))
    ) {
        const category = assetCategoryDefinitions.find(
            (definition) => normalizeFolderName(definition.folderName) === normalizeFolderName(data.asset.name),
        );
        if (category !== undefined && data.parent === root) {
            categoryFolders.value = categoryFolders.value.map((folder) =>
                folder.folderName === category.folderName ? { ...folder, id: data.asset.id } : folder,
            );
        }
        void refreshCategoryFolders();
    }
}

const shortcuts = computed(() => {
    const categories = categoryFolders.value.map((folder) => ({
        key: `category-${folder.folderName}`,
        name: t(folder.label),
        id: folder.id,
        icon: folder.icon,
        disabled: folder.id === undefined,
    }));
    const root = {
        key: "all-assets",
        name: t("assets.all_assets"),
        id: assetState.reactive.root,
        icon: "folder-open",
    };
    const _shortcuts = assetGameState.reactive.shortcuts.map((id) => {
        const asset = assetState.reactive.entryIdMap.get(id);
        return { key: `shortcut-${id}`, name: asset?.name ?? "Unknown", id, icon: "folder", disabled: false };
    });
    return [...categories, { ...root, disabled: false }, ..._shortcuts];
});

const activeShortcut = computed(() => assetState.currentFolder.value);

async function open(id: AssetEntryId | undefined): Promise<void> {
    const target = id ?? assetState.reactive.root;
    if (target) await assetSystem.changeDirectory(target);
}

function setLayersBackground(color: string): void {
    const layers = document.getElementById("layers")!;
    layers.style.background = color;
    layers.style.opacity = color === "unset" ? "1" : "0.5";
}

function onDragStart(event: DragEvent): void {
    setLayersBackground("#92bbed");
    assetsDialogFooter.value!.style.display = "flex";
}

function onDragEnd(event: DragEvent): void {
    setLayersBackground("unset");
    assetsDialogFooter.value!.style.display = "none";
}

function onDragLeave(event: DragEvent): void {
    const fromElement = event.target as HTMLElement;
    const toElement = event.relatedTarget as HTMLElement;

    if (fromElement.id === "assets" && !fromElement.contains(toElement)) {
        closeAssetManager();
        setLayersBackground("unset");
    }
}

const contextAsset = computed(() => {
    if (assetState.reactive.selected.length !== 1) return undefined;
    if (assetState.raw.selected[0] === undefined) return undefined;
    return assetState.reactive.entryIdMap.get(assetState.raw.selected[0]);
});

const canShortcut = computed(() => {
    if (assetState.reactive.selected.length !== 1) return false;
    if (contextAsset.value === undefined) return false;
    if (assetGameState.reactive.shortcuts.includes(contextAsset.value.id)) return false;
    return contextAsset.value.asset === null;
});

const canRemoveShortcut = computed(() => {
    if (assetState.reactive.selected.length !== 1) return false;
    if (contextAsset.value === undefined) return false;
    return assetGameState.reactive.shortcuts.includes(contextAsset.value.id);
});

function addToShortcuts(): boolean {
    if (contextAsset.value === undefined) return false;
    assetGameSystem.addShortcut(contextAsset.value.id);
    return true;
}

function removeFromShortcuts(): boolean {
    if (contextAsset.value === undefined) return false;
    assetGameSystem.removeShortcut(contextAsset.value.id);
    return true;
}

function moveSelectionToCategory(folderId: AssetEntryId): boolean {
    const selected = [...assetState.raw.selected];
    if (selected.length === 0) return false;
    for (const inode of selected) {
        assetSystem.moveInode(inode, folderId);
    }
    return true;
}

const extraContextSections = computed(() => {
    const categoryActions =
        contextAsset.value === undefined
            ? []
            : categoryFolders.value.flatMap((folder) =>
                  folder.id === undefined
                      ? []
                      : [
                            {
                                title: t("assets.move_to_category", { category: t(folder.label) }),
                                action: () => moveSelectionToCategory(folder.id!),
                                disabled:
                                    assetState.currentFolder.value === folder.id ||
                                    assetState.raw.selected.some((id) =>
                                        categoryFolders.value.some((category) => category.id === id),
                                    ),
                            },
                        ],
              );

    return [
        {
            title: t("assets.add_shortcut"),
            action: addToShortcuts,
            disabled: !canShortcut.value,
        },
        {
            title: t("assets.remove_shortcut"),
            action: removeFromShortcuts,
            disabled: !canRemoveShortcut.value,
        },
        ...categoryActions,
    ];
});

const canPick = computed(() => {
    const selection = assetState.reactive.selected[0];
    if (selection === undefined) return false;
    return (
        assetState.reactive.selected.length === 1 &&
        assetGameState.reactive.picker !== null &&
        assetState.reactive.entryIdMap.get(selection)?.asset !== null
    );
});

function pickAsset(): void {
    assetGameState.raw.picker?.(assetState.raw.selected[0]!);
    closeAssetManager();
}
</script>

<template>
    <header>
        <div>{{ t("common.assets") }}</div>
        <AssetListCoreActions />
    </header>
    <AssetSearchCore ref="searchCore" />
    <div id="assets-dialog-body">
        <div
            v-if="searchCore?.search.results.value.length === 0 && searchCore?.search.filter.value.length > 0"
            id="assets-loading"
        >
            <template v-if="searchCore?.search.loading.value">
                <div class="loader"></div>
                <div>Fetching data...</div>
            </template>
            <template v-else>
                <div>
                    {{ t("assets.no_search_results", { query: searchCore?.search.filter.value }) }}
                </div>
            </template>
        </div>
        <template v-else>
            <section id="assets-shortcuts">
                <button class="asset-search-shortcut" type="button" @click="searchCore?.focus()">
                    <font-awesome-icon icon="magnifying-glass" />
                    <span>{{ t("assets.search") }}</span>
                </button>
                <button
                    v-for="shortcut of shortcuts"
                    :key="shortcut.key"
                    type="button"
                    :class="{ active: activeShortcut === shortcut.id }"
                    :aria-current="activeShortcut === shortcut.id ? 'page' : undefined"
                    :title="shortcut.name"
                    :disabled="shortcut.disabled"
                    @click="open(shortcut.id)"
                >
                    <font-awesome-icon :icon="shortcut.icon" />
                    {{ shortcut.name }}
                </button>
            </section>

            <AssetListCore
                font-size="5.5em"
                :search-results="searchCore?.search.results.value ?? []"
                :extra-context-sections="extraContextSections"
                :hidden-folder-ids="
                    assetState.currentFolder.value === assetState.reactive.root
                        ? categoryFolders.flatMap((folder) => (folder.id === undefined ? [] : [folder.id]))
                        : []
                "
                @on-drag-end="onDragEnd"
                @on-drag-leave="onDragLeave"
                @on-drag-start="onDragStart"
            />

            <div v-if="assetGameState.reactive.picker !== null" id="asset-picker" class="asset-footer">
                <button @click="closeAssetManager">{{ t("common.cancel") }}</button>
                <button :disabled="!canPick" @click="pickAsset">{{ t("common.select") }}</button>
            </div>

            <div class="asset-footer">
                <AssetUploadProgress />
            </div>

            <div id="drag-info-helper" ref="assetsDialogFooter" class="asset-footer">
                <font-awesome-icon icon="map-location-dot" />
                {{ t("assets.drag_to_map") }}
            </div>
        </template>
    </div>
</template>

<style scoped lang="scss">
header {
    position: relative;
    display: flex;
    min-height: 2.5em;
    align-items: center;
    border-bottom: 1px solid rgba(148, 163, 184, 0.18);

    > :first-child {
        flex-grow: 1;
        margin-right: 1rem;
        font-weight: bold;
        font-size: 1.15rem;
        letter-spacing: 0.04em;
        text-transform: uppercase;
    }

    :deep(img) {
        width: 1.15rem;
        height: 1.15rem;
        filter: brightness(0) invert(1);
    }
}

#assets-dialog-body {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: hidden;
}

#assets-search {
    margin: 1rem 0;
    position: relative;

    > div {
        position: relative;
        display: flex;
        align-items: center;
        height: 2.7rem;
        border: solid 1px rgba(139, 92, 246, 0.4);
        border-radius: 1rem;

        > #kind-selector {
            flex-shrink: 0;
            height: calc(100% + 4px); // 2px border on top and bottom
            margin-left: -2px; // 2px border on left
            border-radius: 1rem;
            border: solid 1px rgba(139, 92, 246, 0.4);
            outline: none;
            text-transform: capitalize;
            font-size: 1.25em;
            text-align-last: center;
            padding: 0 0.5em;
            background-color: rgba(238, 244, 255, 1);
            > option {
                background-color: rgba(245, 245, 245, 1);
            }
        }

        > svg:first-of-type {
            margin-left: 1rem;
        }

        > .shape-name {
            flex-shrink: 0;
            margin-left: 0.5rem;
            font-weight: bold;

            &:hover {
                text-decoration: line-through;
                cursor: pointer;
            }
        }

        > #search-field {
            flex-grow: 1;
            flex-shrink: 1;

            outline: none;
            border: none;
            border-radius: 1rem;

            display: flex;
            align-items: center;
            width: 100%;

            > input {
                padding: 0.5rem 1rem;
                outline: none;
                border: none;
                border-radius: 1rem;
                flex-grow: 1;

                font-size: 1.25em;
            }
            > #clear-button {
                border: 0;
                font-size: 1rem;
                cursor: pointer;
                margin-right: 1rem;
            }
        }
        > #search-options-icon {
            margin: 0 1rem;
        }

        #search-options-close-icon {
            position: absolute;
            right: 1rem;
            top: 0.7rem;
        }

        #search-filter {
            z-index: 1;
            position: absolute;
            top: -2px;
            right: -2px;

            display: grid;
            grid-template-columns: repeat(2, auto);
            gap: 0.5rem;

            padding: 1rem;
            padding-top: 2rem;
            border: solid 1px rgba(139, 92, 246, 0.4);
            border-radius: 1rem;

            background-color: #171a2b;
            color: #ece9f7;

            label {
                display: inline-block;
            }
        }
    }
}

#assets-shortcuts {
    flex: 0 0 13rem;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0.6rem 0.75rem 0.6rem 0;
    margin-right: 1rem;
    border-right: 1px solid rgba(148, 163, 184, 0.18);
    overflow-y: auto;

    > div,
    > button {
        display: flex;
        align-items: center;
        gap: 0.65rem;
        width: 100%;
        min-height: 2.5rem;
        box-sizing: border-box;
        padding: 0.55rem 0.75rem;
        border: 1px solid transparent;
        border-radius: 0.65rem;
        background: transparent;
        color: #cbd5e1;
        font: inherit;
        text-align: left;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        cursor: pointer;

        &.active {
            border-color: rgba(167, 139, 250, 0.38);
            background: rgba(139, 92, 246, 0.2);
            color: #fff;
        }

        &:hover {
            border-color: rgba(167, 139, 250, 0.28);
            background: rgba(139, 92, 246, 0.12);
            color: #fff;
        }

        > svg {
            flex: 0 0 1rem;
            width: 1rem;
            color: #c4b5fd;
        }
    }

    .asset-search-shortcut {
        margin-bottom: 0.4rem;
        border-color: rgba(148, 163, 184, 0.22);
        background: rgba(30, 41, 59, 0.55);
        color: #f1f5f9;
    }
}

.asset-footer {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    padding: 1rem;
    align-items: center;
    justify-content: center;
    font-size: 1.5em;
    gap: 1rem;
}

#drag-info-helper {
    display: none;
    background: rgba(51, 42, 87, 0.96);
    color: #f5f3ff;
}

#assets-loading {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1rem;
}

.loader {
    display: inline-block;
    width: 2rem;
    height: 2rem;

    border: 5px solid #a82929;
    border-bottom-color: transparent;
    border-radius: 50%;

    animation: rotation 1s linear infinite;
}

@keyframes rotation {
    0% {
        transform: rotate(0deg);
    }
    100% {
        transform: rotate(360deg);
    }
}

#asset-picker {
    display: flex;
    justify-content: flex-end;
    z-index: 1; // otherwise the footer overlaps the bottom half of the buttons

    button {
        min-width: 7rem;
        height: 2.4rem;
        border: 1px solid rgba(167, 139, 250, 0.35);
        border-radius: 0.5rem;
        background: #373477;
        color: #fff;
        cursor: pointer;

        &:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }
    }
}

@media (max-width: 700px) {
    #assets-shortcuts {
        flex-basis: 9rem;
        margin-right: 0.65rem;
        padding-right: 0.5rem;
    }
}
</style>
