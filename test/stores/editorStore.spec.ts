import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useEditorStore } from "../../src/stores/editorStore";

describe("editor store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        vi.spyOn(crypto, "randomUUID").mockReturnValue("00000000-0000-4000-8000-000000000000");
    });

    it("adds a layer and exposes it as selected", () => {
        const editor = useEditorStore();

        editor.addDemoLayer({ name: "Hero shot" });

        expect(editor.project.layers).toHaveLength(1);
        expect(editor.selectedLayer?.name).toBe("Hero shot");
        expect(editor.project.selectedLayerId).toBe("layer-00000000-0000-4000-8000-000000000000");
    });

    it("clears the active selection", () => {
        const editor = useEditorStore();

        editor.addDemoLayer({ id: "layer-1" });
        editor.select(null);

        expect(editor.selectedLayer).toBeNull();
    });
});
