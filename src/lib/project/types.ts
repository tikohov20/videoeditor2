export type LayerId = string;

export type LayerKind = "media" | "text" | "shape";

export interface EditorProject {
    id: string;
    name: string;
    canvas: CanvasSettings;
    layers: Layer[];
    selectedLayerId: LayerId | null;
}

export interface CanvasSettings {
    width: number;
    height: number;
    background: string;
}

export interface Layer {
    id: LayerId;
    name: string;
    kind: LayerKind;
    timing: LayerTiming;
    transform: LayerTransform;
    opacity: number;
    visible: boolean;
}

export interface LayerTiming {
    startMs: number;
    durationMs: number;
}

export interface LayerTransform {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
}

export interface CreateProjectInput {
    id?: string;
    name?: string;
    canvas?: Partial<CanvasSettings>;
}

export interface CreateLayerInput {
    id?: string;
    name?: string;
    kind?: LayerKind;
    timing?: Partial<LayerTiming>;
    transform?: Partial<LayerTransform>;
    opacity?: number;
    visible?: boolean;
}
