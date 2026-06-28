import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useSettingsStore } from "../../src/store/settingsStore";
import environment from "../../src/environment";

describe("settings store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });

    it("exposes canvas and container sizing state", () => {
        const settings = useSettingsStore();

        expect(settings.canvasWidth).toBe(environment.canvasDefaultWidth);
        expect(settings.canvasHeight).toBe(environment.canvasDefaultHeight);
        expect(settings.canvasRatio).toEqual({
            x: environment.canvasDefaultWidth / 1024,
            y: environment.canvasDefaultHeight / 576,
        });
    });

    it("updates canvas ratio when container size changes", () => {
        const settings = useSettingsStore();

        settings.setCanvasContainerSize(512, 288);

        expect(settings.canvasRatio).toEqual({
            x: environment.canvasDefaultWidth / 512,
            y: environment.canvasDefaultHeight / 288,
        });
    });

    it("keeps ratio finite when container dimensions are zero", () => {
        const settings = useSettingsStore();

        settings.setCanvasContainerSize(0, 0);

        expect(settings.canvasRatio).toEqual({
            x: environment.canvasDefaultWidth,
            y: environment.canvasDefaultHeight,
        });
    });
});
