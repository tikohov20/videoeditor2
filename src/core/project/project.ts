import type { CreateLayerInput, CreateProjectInput, EditorProject, Layer } from "./types";

const DEFAULT_CANVAS = {
    width: 1280,
    height: 720,
    background: "#111318",
};

const DEFAULT_TIMING = {
    startMs: 0,
    durationMs: 5_000,
};

const DEFAULT_TRANSFORM = {
    x: 160,
    y: 120,
    width: 480,
    height: 270,
    rotation: 0,
};

export function createProject(input: CreateProjectInput = {}): EditorProject {
    return {
        id: input.id ?? createId("project"),
        name: input.name ?? "Untitled project",
        canvas: {
            ...DEFAULT_CANVAS,
            ...input.canvas,
        },
        layers: [],
        selectedLayerId: null,
    };
}

export function createLayer(input: CreateLayerInput = {}): Layer {
    return {
        id: input.id ?? createId("layer"),
        name: input.name ?? "New layer",
        kind: input.kind ?? "shape",
        timing: {
            ...DEFAULT_TIMING,
            ...input.timing,
        },
        transform: {
            ...DEFAULT_TRANSFORM,
            ...input.transform,
        },
        opacity: input.opacity ?? 1,
        visible: input.visible ?? true,
    };
}

export function addLayer(project: EditorProject, layer: Layer): EditorProject {
    return {
        ...project,
        layers: [...project.layers, layer],
        selectedLayerId: layer.id,
    };
}

export function selectLayer(project: EditorProject, layerId: string | null): EditorProject {
    if (layerId === null) {
        return {
            ...project,
            selectedLayerId: null,
        };
    }

    const exists = project.layers.some((layer) => layer.id === layerId);
    return {
        ...project,
        selectedLayerId: exists ? layerId : project.selectedLayerId,
    };
}

function createId(prefix: string) {
    return `${prefix}-${crypto.randomUUID()}`;
}
