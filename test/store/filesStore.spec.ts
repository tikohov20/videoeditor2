import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useFilesStore } from "../../src/store/filesStore";

const parseMock = vi.hoisted(() => vi.fn());

vi.mock("../../src/lib/parsers/index.ts", () => ({
    parse: parseMock,
}));

describe("files store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        parseMock.mockReset();
    });

    it("stores parsed file metadata and preview", async () => {
        const store = useFilesStore();
        const file = new File(["image"], "hero.png", { type: "image/png" });
        parseMock.mockResolvedValue({
            name: "hero.png",
            preview: { src: "blob:hero" },
            duration: 1_000,
        });

        await store.parseFile(file);

        expect(parseMock).toHaveBeenCalledWith(file, { width: 1, height: 1 });
        expect(store.files).toEqual([
            {
                name: "hero.png",
                fileType: "image/png",
                file,
                preview: "blob:hero",
                duration: 1_000,
            },
        ]);
    });

    it("does not leave partial entries when parsing fails", async () => {
        const store = useFilesStore();
        const file = new File(["bad"], "bad.png", { type: "image/png" });
        parseMock.mockRejectedValue(new Error("parse failed"));

        await expect(store.parseFile(file)).rejects.toThrow("parse failed");

        expect(store.files).toEqual([]);
    });
});
