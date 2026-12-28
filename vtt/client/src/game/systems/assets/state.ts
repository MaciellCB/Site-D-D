import type { AssetEntryId, AssetId } from "../../../assets/models";
import { buildState } from "../../../core/systems/state";
import type { AssetCategoryAsset } from "../../ui/assets/categories";

interface ReactiveAssetState {
    managerOpen: boolean;
    shortcuts: AssetEntryId[];
    activeCategory: string | null;
    categoryAssets: Map<string, AssetCategoryAsset[]>;
    focusSearch: boolean;

    picker: ((value: AssetEntryId | null) => void) | null;
}

const state = buildState<ReactiveAssetState>({
    managerOpen: false,
    shortcuts: [],
    activeCategory: null,
    categoryAssets: new Map(),
    focusSearch: false,

    picker: null,
});

export const assetGameState = {
    ...state,
};

export function getAssetCategory(assetId: AssetId): string | undefined {
    return [...state.reactive.categoryAssets.entries()].find(([, assets]) =>
        assets.some((asset) => asset.assetId === assetId),
    )?.[0];
}
