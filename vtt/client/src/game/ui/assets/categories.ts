import type { AssetEntryId, AssetId } from "../../../assets/models";

export const assetCategoryDefinitions = [
    { folderName: "Mapa", label: "assets.categories.map", icon: "map-location-dot" },
    { folderName: "Cenários", label: "assets.categories.scenarios", icon: "dungeon" },
    { folderName: "Montarias", label: "assets.categories.mounts", icon: "compass" },
    { folderName: "Personagens", label: "assets.categories.characters", icon: "user" },
    { folderName: "Itens", label: "assets.categories.items", icon: "folder" },
] as const;

export type AssetCategoryFolderName = (typeof assetCategoryDefinitions)[number]["folderName"];

export interface AssetCategoryFolder {
    id?: AssetEntryId;
    folderName: AssetCategoryFolderName;
    label: (typeof assetCategoryDefinitions)[number]["label"];
    icon: (typeof assetCategoryDefinitions)[number]["icon"];
}

export interface AssetCategoryAsset {
    entryId: AssetEntryId;
    assetId: AssetId;
    hash: string;
    name: string;
}
