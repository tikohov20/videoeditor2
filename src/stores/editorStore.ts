import { computed, ref } from "vue";
import { defineStore } from "pinia";
import { addLayer, createLayer, createProject, selectLayer } from "@/core/project";
import type { CreateLayerInput } from "@/core/project";

export const useEditorStore = defineStore("editor", () => {
    const project = ref(createProject());

    const selectedLayer = computed(() => {
        return project.value.layers.find((layer) => layer.id === project.value.selectedLayerId) ?? null;
    });

    function addDemoLayer(input: CreateLayerInput = {}) {
        const layer = createLayer({
            name: "Scene layer",
            ...input,
        });

        project.value = addLayer(project.value, layer);
    }

    function select(layerId: string | null) {
        project.value = selectLayer(project.value, layerId);
    }

    return {
        project,
        selectedLayer,
        addDemoLayer,
        select,
    };
});
