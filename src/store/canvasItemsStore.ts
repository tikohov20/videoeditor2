import { defineStore, storeToRefs } from "pinia";
import { CanvasItem, CanvasItemId } from "../types.ts";
import { getTransformationMatrix } from "../lib/shared/helpers.ts";
import { parse } from "@/lib/parsers";
import { isNumber } from "mathjs";
import { KeyFrames, RenderItemTypes } from "@/lib/shared/types.ts";
import { useTimeStore } from "@/store/timeStore.ts";

interface CanvasItemPropertyUpdate {
    coordinates?: { x: number, y: number },
    dimensions?: { width: number, height: number },
    rotation?: number,
    opacity?: number
}

function updateCanvasItemMatrix(canvasItem: CanvasItem) {
    let scaleX = canvasItem.width / canvasItem.initialWidth;
    let scaleY = canvasItem.height / canvasItem.initialHeight;
    if (canvasItem.itemType === RenderItemTypes.TEXT) {
        scaleX = 1;
        scaleY = 1;
    }
    canvasItem.matrix = getTransformationMatrix({
        x: canvasItem.x,
        y: canvasItem.y,
        rotation: {
            angle: canvasItem.rotation,
            x: canvasItem.width / 2,
            y: canvasItem.height / 2
        },
        scaleX,
        scaleY
    });
    canvasItem.scaleX = scaleX;
    canvasItem.scaleY = scaleY;
}

function normalizeKeyframes(keyframes: KeyFrames | null | undefined, snapTimeStamp: (timeMs: number) => number): KeyFrames | null | undefined {
    if (!keyframes) return keyframes;

    return Object.entries(keyframes).reduce<KeyFrames>((normalizedKeyframes, [time, keyframe]) => {
        normalizedKeyframes[snapTimeStamp(Number(time))] = keyframe;
        return normalizedKeyframes;
    }, {});
}

export const useCanvasItemsStore = defineStore('canvasItems', {
    state() {
        return {
            canvasItems: [] as Array<CanvasItem>,
        }
    },
    async hydrate(storeState, initialState) {
        const media = import.meta.glob('../assets/*');
        storeState.canvasItems = await Promise.all(initialState.canvasItems.map(async item => {
            const mediaItem = await media[`../assets/${item.name}`]() as any;
            const mediaItemUrl = mediaItem.default;
            try {
                const response = await fetch(mediaItemUrl);
                const contentType = response.headers.get('content-type')
                const blob = await response.blob();
                const file = new File([blob], item.name, { type: contentType ?? undefined  });
                const data = await parse(file, {width: 1024, height: 576});

                item.bitMap = data.bitMap;
                item.preview = data.preview;
                item.matrix = getTransformationMatrix({
                    x: item.x,
                    y: item.y,
                    rotation: {
                        angle: item.rotation,
                        x: item.width / 2,
                        y: item.height / 2
                    },
                    scaleX: item.width / item.initialWidth,
                    scaleY: item.height / item.initialHeight
                });
                item.preview.renderItemId = item.id;
                return item;
            } catch (e) {
                item.bitMap = null;
                return item;
            }

        }));
    },
    getters: {
        canvasItem: (state) => {
            return (id: number) => state.canvasItems.find(item => item.id === id);
        }
    },
    actions: {
        addCanvasItem(canvasItem: CanvasItem) {
            const timeStore = useTimeStore();
            canvasItem.keyframes = normalizeKeyframes(canvasItem.keyframes, timeStore.snapTimeStamp);
            this.canvasItems.push(canvasItem);
        },
        removeCanvasItem(id: number) {
            this.canvasItems = this.canvasItems.filter(item => item.id !== id);
        },
        hideCanvasItem(id: number) {
            let item = this.canvasItems.find(item => item.id === id);
            if (!item) return;

            const nextHiddenValue = !item.isHidden;
            item.isHidden = nextHiddenValue;
            item.isVisible = !nextHiddenValue;
        },
        changeCanvasItemActive(id: number) {
            const canvasItem = this.canvasItem(id);
            if (!canvasItem) return;

            canvasItem.isActive = !canvasItem.isActive;

            return canvasItem;
        },
        setActiveCanvasItem(id: CanvasItemId) {
            let activeCanvasItem: CanvasItem | undefined;

            this.canvasItems.forEach((canvasItem) => {
                const isActive = canvasItem.id === id;
                canvasItem.isActive = isActive;
                if (isActive) {
                    activeCanvasItem = canvasItem;
                }
            });

            return activeCanvasItem;
        },
        clearActiveCanvasItem() {
            this.canvasItems.forEach((canvasItem) => {
                canvasItem.isActive = false;
            });
        },
        updateCanvasItemName(id: CanvasItemId, name: string) {
            const canvasItem = this.canvasItem(id);
            if (!canvasItem)
                throw new Error('Item doesnt exist')
            if (!name)
                throw new Error('name is required')
            canvasItem.name = name;
            return canvasItem;
        },
        updateCanvasItemProperties(
            id: number,
            properties: CanvasItemPropertyUpdate) {

            const timeStore = useTimeStore();
            const { timeStamp } = storeToRefs(timeStore);
            let canvasItem = null;
            if (properties.coordinates) {
                canvasItem = this.moveCanvasItem(id, properties.coordinates.x, properties.coordinates.y);
            } else {
                canvasItem = this.canvasItem(id);
            }
            if (!canvasItem) return;
            if (properties.dimensions) {
                canvasItem.width = properties.dimensions.width;
                canvasItem.height = properties.dimensions.height;
            }
            if (isNumber(properties.rotation)) {
                canvasItem.rotation = properties.rotation;
            }
            if (isNumber(properties.opacity)) {
                canvasItem.opacity = properties.opacity;
            }
            if (canvasItem.keyframes && !canvasItem.keyframes[timeStamp.value])
                this.addOrRemoveKeyFrameToCanvasItem(canvasItem.id, timeStamp.value);
            if (canvasItem.keyframes?.[timeStamp.value]) {
                if (properties.coordinates) {
                    canvasItem.keyframes[timeStamp.value].x = properties.coordinates.x;
                    canvasItem.keyframes[timeStamp.value].y = properties.coordinates.y;
                }
                if (properties.dimensions) {
                    canvasItem.keyframes[timeStamp.value].width = properties.dimensions.width;
                    canvasItem.keyframes[timeStamp.value].height = properties.dimensions.height;
                }
                if (isNumber(properties.opacity))
                    canvasItem.keyframes[timeStamp.value].opacity = properties.opacity;
                if (isNumber(properties.rotation))
                    canvasItem.keyframes[timeStamp.value].rotation = properties.rotation;
            }
            updateCanvasItemMatrix(canvasItem);
            return canvasItem;
        },
        moveCanvasItem(id: number, x: number, y: number) {
            const canvasItem = this.canvasItem(id);
            if (!canvasItem)
                throw new Error('Item doesnt exist')
            canvasItem.x = x;
            canvasItem.y = y;
            const timeStore = useTimeStore();
            const { timeStamp } = storeToRefs(timeStore);
            if (canvasItem.keyframes) {
                if (!canvasItem.keyframes[timeStamp.value])
                    this.addOrRemoveKeyFrameToCanvasItem(canvasItem.id, timeStamp.value);
                canvasItem.keyframes[timeStamp.value].x = x
                canvasItem.keyframes[timeStamp.value].y = y
            }
            if (canvasItem.matrix instanceof DOMMatrix) {
                canvasItem.matrix = getTransformationMatrix({
                    x: canvasItem.x,
                    y: canvasItem.y,
                    scaleX: canvasItem.scaleX,
                    scaleY: canvasItem.scaleY,
                    rotation: {
                        angle: canvasItem.rotation,
                        x: canvasItem.width / 2,
                        y: canvasItem.height / 2
                    }
                })
            }
            return canvasItem;
        },
        addOrRemoveKeyFrameToCanvasItem(id: number, timeStamp: number) {
            const canvasItem = this.canvasItem(id);
            if(!canvasItem) return;
            const timeStore = useTimeStore();
            const keyframeTime = timeStore.snapTimeStamp(timeStamp);
            if (!canvasItem.keyframes) {
                canvasItem.keyframes = {};
            }
            if(!canvasItem.keyframes[keyframeTime]) {
                canvasItem.keyframes[keyframeTime] = {
                    x: canvasItem.x,
                    y: canvasItem.y,
                    width: canvasItem.width,
                    height: canvasItem.height,
                    opacity: canvasItem.opacity,
                    rotation: canvasItem.rotation
                };
                if(!canvasItem.keyframes[0]) {
                    canvasItem.keyframes[0] = { ...canvasItem.keyframes[keyframeTime] }
                }
            } else {
                delete canvasItem.keyframes[keyframeTime];
            }
            if(!Object.keys(canvasItem.keyframes).length) {
                canvasItem.keyframes = null;
            }
        },
        $_hydrate() {
            const timeStore = useTimeStore();
            this.canvasItems.forEach((canvasItem) => {
                canvasItem.keyframes = normalizeKeyframes(canvasItem.keyframes, timeStore.snapTimeStamp);
            });
        }
    }
})
