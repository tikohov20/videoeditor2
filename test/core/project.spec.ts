import { describe, expect, it, vi } from "vitest";
import { addLayer, createLayer, createProject, selectLayer } from "../../src/core/project";

describe("project model", () => {
    it("creates a project with MVP canvas defaults", () => {
        const project = createProject({ id: "project-1", name: "Launch cut" });

        expect(project).toMatchObject({
            id: "project-1",
            name: "Launch cut",
            canvas: {
                width: 1280,
                height: 720,
                background: "#111318",
            },
            layers: [],
            selectedLayerId: null,
        });
    });

    it("creates a layer with deterministic overrides", () => {
        const layer = createLayer({
            id: "layer-1",
            name: "Intro",
            kind: "text",
            timing: { durationMs: 2_000 },
            transform: { x: 40, y: 80 },
        });

        expect(layer).toMatchObject({
            id: "layer-1",
            name: "Intro",
            kind: "text",
            timing: {
                startMs: 0,
                durationMs: 2_000,
            },
            transform: {
                x: 40,
                y: 80,
                width: 480,
                height: 270,
                rotation: 0,
            },
            opacity: 1,
            visible: true,
        });
    });

    it("adds and selects a layer without mutating the previous project", () => {
        const project = createProject({ id: "project-1" });
        const layer = createLayer({ id: "layer-1" });

        const nextProject = addLayer(project, layer);

        expect(project.layers).toEqual([]);
        expect(project.selectedLayerId).toBeNull();
        expect(nextProject.layers).toEqual([layer]);
        expect(nextProject.selectedLayerId).toBe("layer-1");
    });

    it("only selects layers that exist in the project", () => {
        const project = addLayer(
            createProject({ id: "project-1" }),
            createLayer({ id: "layer-1" }),
        );

        expect(selectLayer(project, "missing-layer").selectedLayerId).toBe("layer-1");
        expect(selectLayer(project, null).selectedLayerId).toBeNull();
    });

    it("generates ids when ids are not provided", () => {
        vi.spyOn(crypto, "randomUUID").mockReturnValue("00000000-0000-4000-8000-000000000000");

        expect(createProject().id).toBe("project-00000000-0000-4000-8000-000000000000");
        expect(createLayer().id).toBe("layer-00000000-0000-4000-8000-000000000000");
    });
});
