import { defineStore, storeToRefs } from "pinia";
import { useCanvasItemsStore } from "../canvasItemsStore.ts";
import { Ref, ref } from "vue";
import { CanvasItem, CanvasItemAction, CanvasItemId } from "@/types.ts";
import { inverseMatrix } from "@/lib/shared/helpers.ts";
import { stickCanvasItemToImportantPositions } from "./utils.ts";
import { useSettingsStore } from "@/store/settingsStore.ts";
import { useTimeStore } from "@/store/timeStore.ts";
import { handleKeyframes } from "@/lib/keyframes";
import { useCanvasContextStore } from "@/store/canvas/canvasContextStore.ts";
import { moveClip, trimClip } from "@/lib/timeline";
import type { ClipTiming, TrimEdge } from "@/lib/timeline";
import { useTrackStore } from "@/store/trackStore.ts";
import { frameToTimeMs } from "@/lib/time";

//TODO don't like the name...
export const useCanvasUtilsStore = defineStore('canvasUtilsStore', () => {
    const canvasItemsStore = useCanvasItemsStore();
    const canvasContextStore= useCanvasContextStore();
    const settingsStore = useSettingsStore();
    const timeStore = useTimeStore();
    const trackStore = useTrackStore();

    const { canvasItems } = storeToRefs(canvasItemsStore);
    const { magnetise } = storeToRefs(settingsStore);
    const { timeStamp } = storeToRefs(timeStore);
    const activeItem = ref<CanvasItem | null>(null);

    const canvasItemMouseMoveData = ref(getDefaultCanvasItemMouseMoveData());

    function getDefaultCanvasItemMouseMoveData() {
        return {
            isResizing: false,
            canvasItem: null as CanvasItem | null,
            initialMouseX: 0,
            initialMouseY: 0,
            initialX: 0,
            initialY: 0,
            initialWidth: 0,
            initialHeight: 0,
            actionType: CanvasItemAction.DRAG
        }
    }

    function clickOnCanvas(x: number, y: number): { clickedItem: Ref<CanvasItem | null>, actionType: CanvasItemAction, cursor: string } {
        x = settingsStore.canvasRatio.x * x;
        y = settingsStore.canvasRatio.y * y;

        let actionType = CanvasItemAction.DRAG;
        let clickedElement = null;

        if (activeItem.value !== null) {
            actionType = getActionType(activeItem.value, x, y);
            if (actionType !== CanvasItemAction.DRAG) {
                setActiveCanvasItem(activeItem.value.id);
                return { clickedItem: activeItem, actionType, cursor: getCursorFromActionType(actionType) }
            }
        }
        clickedElement = findItemAtCoordinates(x, y, timeStamp.value);

        if (!clickedElement) {
            clearActiveCanvasItem();
            return { clickedItem: activeItem, actionType, cursor: getCursorFromActionType(actionType) };
        }

        setActiveCanvasItem(clickedElement.id);

        return { clickedItem: activeItem, actionType, cursor: getCursorFromActionType(actionType) };
    }

    function setActiveCanvasItem(id: CanvasItemId) {
        activeItem.value = canvasItemsStore.setActiveCanvasItem(id) ?? null;
        return activeItem.value;
    }

    function clearActiveCanvasItem() {
        canvasItemsStore.clearActiveCanvasItem();
        activeItem.value = null;
    }

    function findItemAtCoordinates(x: number, y: number, timeStamp = 0) {
        // The first item is the visual top-most item.
        let x1, y1 = 0;
        const orderedItems = trackStore.getCanvasItemsInRenderOrder(canvasItems.value);
        for (let i = 0; i < orderedItems.length; i++) {
            const item: CanvasItem = orderedItems[i];
            const localItem = { ...item };
            if (!item.isVisible) continue;
            if (item.isHidden) continue;

            if (item.keyframes) {
                const keyFrameResult = handleKeyframes(timeStamp, item.keyframes);
                localItem.x = keyFrameResult?.x ?? localItem.x;
                localItem.y = keyFrameResult?.y ?? localItem.y;
                localItem.width = keyFrameResult?.width ?? localItem.width;
                localItem.height = keyFrameResult?.height ?? localItem.height;
            }
            //TODO doesn't work lol ( next time explain what doesn't work you dummy... )
            //Change coordinate system

            const { a,b,c,d,e,f } = item.matrix.scale(1/item.scaleX, 1/item.scaleY)
            const centerX = localItem.x + localItem.width / 2;
            const centerY = localItem.y + localItem.height / 2;
            const localX = x - centerX;
            const localY = y - centerY;

            const matrix = [[a, c, e], [b, d, f], [0, 0, 1]];
            const inverse = inverseMatrix(matrix);
            x1 = localX * inverse[0][0] + localY * inverse[0][1];
            y1 = localX * inverse[1][0] + localY * inverse[1][1];

            if (
                x1 >= -localItem.width / 2 &&
                x1 <= localItem.width / 2 &&
                y1 >= -localItem.height / 2 &&
                y1 <= localItem.height / 2
            ) {
                return item;
            }
        }
        return null;
    }

    function getActionType(canvasItem: CanvasItem, x: number, y: number) {
        if (canvasItem.x - 6 < x && canvasItem.y - 6 < y && canvasItem.x + 6 > x && canvasItem.y + 6 > y) {
            return CanvasItemAction.RESIZE_TOP_LEFT;
        }

        if (canvasItem.x - 6 < x && canvasItem.y + canvasItem.height - 6 < y && canvasItem.x + 6 > x && canvasItem.y + canvasItem.height + 6 > y) {
            return CanvasItemAction.RESIZE_BOTTOM_LEFT;
        }

        if (canvasItem.x + canvasItem.width - 6 < x && canvasItem.y + canvasItem.height - 6 < y && canvasItem.x + canvasItem.width + 6 > x && canvasItem.y + canvasItem.height + 6 > y) {
            return CanvasItemAction.RESIZE_BOTTOM_RIGHT;
        }

        if (canvasItem.x + canvasItem.width - 6 < x && canvasItem.y - 6 < y && canvasItem.x + canvasItem.width + 6 > x && canvasItem.y + 6 > y) {
            return CanvasItemAction.RESIZE_TOP_RIGHT;
        }

        return CanvasItemAction.DRAG;
    }

    function initCanvasItemMouseMoveAction(
        movingItem: CanvasItem,
        initialX: number,
        initialY: number,
        initialMouseX: number,
        initialMouseY: number,
        actionType: CanvasItemAction,

    ) {
        canvasItemMouseMoveData.value.canvasItem = movingItem;
        canvasItemMouseMoveData.value.initialX = initialX;
        canvasItemMouseMoveData.value.initialY = initialY
        canvasItemMouseMoveData.value.initialMouseX = Math.round(initialMouseX * settingsStore.canvasRatio.x);
        canvasItemMouseMoveData.value.initialMouseY = Math.round(initialMouseY * settingsStore.canvasRatio.y);
        canvasItemMouseMoveData.value.actionType = actionType;

        if (actionType !== CanvasItemAction.DRAG) {
            canvasItemMouseMoveData.value.isResizing = true;
            canvasItemMouseMoveData.value.initialWidth = movingItem.width;
            canvasItemMouseMoveData.value.initialHeight = movingItem.height;
        }
    }
    function canvasItemMouseMoveAction(event: MouseEvent) {
        (function() {
            const {
                isResizing,
                canvasItem,
                initialX,
                initialY,
                initialMouseY,
                initialMouseX,
                initialWidth,
                initialHeight,
                actionType,
            } = canvasItemMouseMoveData.value;
            if (!canvasItem) return;
            const { offsetX: offsetXInitial, offsetY: offsetYInitial } = event;
            const offsetX = Math.round(offsetXInitial * settingsStore.canvasRatio.x);
            const offsetY = Math.round(offsetYInitial * settingsStore.canvasRatio.y);
            if (isResizing) {
                const coordinates = {} as any;
                const dimensions = {} as any;

                switch (actionType) {
                    case CanvasItemAction.RESIZE_TOP_LEFT:
                        coordinates.x = initialX + offsetX - initialMouseX;
                        coordinates.y = initialY + offsetY - initialMouseY;
                        dimensions.width = initialWidth - offsetX + initialMouseX;
                        dimensions.height = initialHeight - offsetY + initialMouseY;
                        break;
                    case CanvasItemAction.RESIZE_BOTTOM_LEFT:
                        coordinates.x = initialX + offsetX - initialMouseX;
                        coordinates.y = initialY;
                        dimensions.width = initialWidth - offsetX + initialMouseX;
                        dimensions.height = initialHeight + offsetY - initialMouseY;
                        break;
                    case CanvasItemAction.RESIZE_BOTTOM_RIGHT:
                        coordinates.x = initialX;
                        coordinates.y = initialY;
                        dimensions.width = initialWidth + offsetX - initialMouseX;
                        dimensions.height = initialHeight + offsetY - initialMouseY;
                        break;
                    case CanvasItemAction.RESIZE_TOP_RIGHT:
                        coordinates.x = initialX;
                        coordinates.y = initialY + offsetY - initialMouseY;
                        dimensions.width = initialWidth + offsetX - initialMouseX;
                        dimensions.height = initialHeight - offsetY + initialMouseY;
                        break;
                }

                return void canvasItemsStore.updateCanvasItemProperties(canvasItem.id, {
                    coordinates,
                    dimensions,
                    rotation: canvasItem.rotation,
                    opacity: canvasItem.opacity
                });
            }
            let x = initialX + offsetX - initialMouseX;
            let y = initialY + offsetY - initialMouseY;
            if (magnetise.value) {
                [x, y] = stickCanvasItemToImportantPositions(x, y, canvasItem, canvasItems.value);
            }
            canvasItemsStore.moveCanvasItem(canvasItem.id, x, y);
        })();
    }

    function resetCanvasItemMouseMoveAction() {
        canvasItemMouseMoveData.value = getDefaultCanvasItemMouseMoveData();
    }

    function getMinimumFrameDurationMs() {
        return frameToTimeMs(1, timeStore.fps);
    }

    function snapClipTimingToFrames(timing: ClipTiming): ClipTiming {
        const startMs = timeStore.snapTimeStamp(timing.startMs);
        const endMs = Math.max(
            startMs + getMinimumFrameDurationMs(),
            timeStore.snapTimeStamp(timing.startMs + timing.durationMs),
        );

        return {
            startMs,
            durationMs: endMs - startMs,
        };
    }

    function moveTrackItem(id: number, startMs: number, targetTrackId?: string): CanvasItem {
        const canvasItem = canvasItemsStore.canvasItem(id)
        if (!canvasItem) throw new Error('Item not found');
        const fallbackTiming = snapClipTimingToFrames({
            startMs: canvasItem.start,
            durationMs: canvasItem.duration,
        });
        let timing = snapClipTimingToFrames(moveClip(fallbackTiming, startMs));
        const currentTrackId = trackStore.getTrackIdForItem(id);
        const validationTrackId = targetTrackId ?? currentTrackId;

        if (validationTrackId) {
            timing = snapClipTimingToFrames(trackStore.resolveMoveTiming(
                validationTrackId,
                id,
                timing,
                canvasItems.value,
                fallbackTiming,
            ));

            if (!trackStore.canPlaceItem(validationTrackId, id, timing, canvasItems.value)) {
                return canvasItem;
            }
        }
        if (targetTrackId && targetTrackId !== currentTrackId) {
            const moved = trackStore.moveItemToTrack(id, targetTrackId, canvasItems.value, timing);

            if (!moved) {
                return canvasItem;
            }
        }
        canvasItem.preview.start = timing.startMs;
        canvasItem.preview.id = Math.random();
        canvasItem.start = timing.startMs;
        canvasItem.duration = timing.durationMs;
        canvasContextStore.renderCanvas();
        return canvasItem;
    }

    function resizeTrackItem(id: number, edge: TrimEdge, deltaMs: number): CanvasItem {
        const canvasItem = canvasItemsStore.canvasItem(id);

        if (!canvasItem) throw new Error('Item not found');

        const fallbackTiming = snapClipTimingToFrames({
            startMs: canvasItem.start,
            durationMs: canvasItem.duration,
        });
        let timing = snapClipTimingToFrames(trimClip(
            fallbackTiming,
            edge,
            timeStore.snapTimeDelta(deltaMs),
            { minDurationMs: getMinimumFrameDurationMs() },
        ));
        const currentTrackId = trackStore.getTrackIdForItem(id);

        if (currentTrackId) {
            timing = snapClipTimingToFrames(trackStore.resolveTrimTiming(
                currentTrackId,
                id,
                timing,
                edge,
                canvasItems.value,
                fallbackTiming,
            ));

            if (!trackStore.canPlaceItem(currentTrackId, id, timing, canvasItems.value)) {
                return canvasItem;
            }
        }

        canvasItem.start = timing.startMs;
        canvasItem.duration = timing.durationMs;
        canvasItem.preview.start = timing.startMs;
        canvasItem.preview.id = Math.random();
        canvasContextStore.renderCanvas();
        return canvasItem;
    }

    function getCursorFromActionType(actionType: CanvasItemAction) {
        switch (actionType) {
            case CanvasItemAction.RESIZE_TOP_LEFT:
            case CanvasItemAction.RESIZE_BOTTOM_RIGHT:
                return 'nwse-resize';
            case CanvasItemAction.RESIZE_BOTTOM_LEFT:
            case CanvasItemAction.RESIZE_TOP_RIGHT:
                return 'nesw-resize';
            case CanvasItemAction.DRAG:
                return 'grab';
            default:
                return 'initial';
        }
    }

    return {
        clickOnCanvas,
        activeItem,
        canvasItemMouseMoveAction,
        resetCanvasItemMouseMoveAction,
        initCanvasItemMouseMoveAction,
        moveTrackItem,
        resizeTrackItem,
        setActiveCanvasItem,
        clearActiveCanvasItem
    }
})
