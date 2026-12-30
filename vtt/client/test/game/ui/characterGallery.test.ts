import { describe, expect, it } from "vitest";

import { normalizeGallery } from "../../../src/game/ui/characterGallery";

describe("normalizeGallery", () => {
    it("keeps chosen images and the active one", () => {
        const gallery = normalizeGallery({
            activeId: "b",
            images: [
                { id: "a", assetId: 1, hash: "aaa", name: "Normal", width: 100, height: 200 },
                { id: "b", assetId: 2, hash: "bbb", name: "Forma", width: 200, height: 100 },
            ],
        });
        expect(gallery.activeId).toBe("b");
        expect(gallery.images).toHaveLength(2);
    });

    it("drops broken entries, duplicates and dangling active id", () => {
        const gallery = normalizeGallery({
            activeId: "sumiu",
            images: [
                { id: "a", assetId: 1, hash: "aaa", name: "Normal", width: 10, height: 10 },
                { id: "a", assetId: 2, hash: "bbb", name: "Duplicada", width: 10, height: 10 },
                { id: "", assetId: 3, hash: "ccc", name: "", width: 10, height: 10 },
                "lixo",
            ],
        });
        expect(gallery.activeId).toBeNull();
        expect(gallery.images.map((image) => image.id)).toEqual(["a"]);
    });

    it("empty for garbage", () => {
        expect(normalizeGallery(undefined)).toEqual({ activeId: null, images: [] });
        expect(normalizeGallery("x")).toEqual({ activeId: null, images: [] });
    });
});
