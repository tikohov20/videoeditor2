import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useTrackStore } from "@/store/trackStore.ts";
import { createCanvasItem } from "../helpers/canvasItem";

describe("track store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });
    it("$_serialize works", () => {
        const trackStore = useTrackStore();
        const id = trackStore.createTrack({ name: "Video" });
        expect(trackStore.$_serialize()).toEqual({
            tracks: {
                [id]: {
                    id,
                    name: "Video",
                    itemIds: [],
                },
            },
        });
    });
    it("stores multiple item ids on one track without duplicating canvas item data", () => {
        const trackStore = useTrackStore();
        const id = trackStore.createTrack({ name: "Video" });

        trackStore.addItemToTrack(id, createCanvasItem({ id: 1 }));
        trackStore.addItemToTrack(id, createCanvasItem({ id: 2 }));
        trackStore.addItemToTrack(id, createCanvasItem({ id: 2 }));

        expect(trackStore.tracks.get(id)?.itemIds).toEqual([1, 2]);
        expect(trackStore.$_serialize()).toEqual({
            tracks: {
                [id]: {
                    id,
                    name: "Video",
                    itemIds: [1, 2],
                },
            },
        });
    });
    it("checks whether an item can be placed without overlapping other items", () => {
        const trackStore = useTrackStore();
        const existingItem = createCanvasItem({ id: 1, start: 0, duration: 1_000 });
        const movingItem = createCanvasItem({ id: 2, start: 2_000, duration: 1_000 });
        const id = trackStore.createTrack({ name: "Video", itemIds: [existingItem.id] });

        expect(trackStore.canPlaceItem(
            id,
            movingItem.id,
            { startMs: 500, durationMs: 1_000 },
            [existingItem, movingItem],
        )).toBe(false);
        expect(trackStore.canPlaceItem(
            id,
            movingItem.id,
            { startMs: 1_000, durationMs: 1_000 },
            [existingItem, movingItem],
        )).toBe(true);
        expect(trackStore.canPlaceItem(
            id,
            existingItem.id,
            { startMs: 500, durationMs: 1_000 },
            [existingItem, movingItem],
        )).toBe(true);
    });
    it("resolves overlapping moves to the closest legal boundary", () => {
        const trackStore = useTrackStore();
        const movingItem = createCanvasItem({ id: 1, start: 0, duration: 1_000 });
        const blockingItem = createCanvasItem({ id: 2, start: 1_500, duration: 1_000 });
        const id = trackStore.createTrack({ name: "Video", itemIds: [movingItem.id, blockingItem.id] });

        expect(trackStore.resolveMoveTiming(
            id,
            movingItem.id,
            { startMs: 800, durationMs: 1_000 },
            [movingItem, blockingItem],
            { startMs: movingItem.start, durationMs: movingItem.duration },
        )).toEqual({ startMs: 500, durationMs: 1_000 });
        expect(trackStore.resolveMoveTiming(
            id,
            movingItem.id,
            { startMs: 1_800, durationMs: 1_000 },
            [movingItem, blockingItem],
            { startMs: movingItem.start, durationMs: movingItem.duration },
        )).toEqual({ startMs: 2_500, durationMs: 1_000 });
    });
    it("resolves overlapping trims to the neighboring item boundary", () => {
        const trackStore = useTrackStore();
        const first = createCanvasItem({ id: 1, start: 0, duration: 1_000 });
        const second = createCanvasItem({ id: 2, start: 1_500, duration: 1_000 });
        const id = trackStore.createTrack({ name: "Video", itemIds: [first.id, second.id] });

        expect(trackStore.resolveTrimTiming(
            id,
            first.id,
            { startMs: 0, durationMs: 2_000 },
            "end",
            [first, second],
            { startMs: first.start, durationMs: first.duration },
        )).toEqual({ startMs: 0, durationMs: 1_500 });
        expect(trackStore.resolveTrimTiming(
            id,
            second.id,
            { startMs: 500, durationMs: 2_000 },
            "start",
            [first, second],
            { startMs: second.start, durationMs: second.duration },
        )).toEqual({ startMs: 1_000, durationMs: 1_500 });
    });
    it("orders canvas items by track stacking order for rendering", () => {
        const trackStore = useTrackStore();
        const top = createCanvasItem({ id: 1 });
        const bottom = createCanvasItem({ id: 2 });
        const untracked = createCanvasItem({ id: 3 });

        trackStore.createTrack({ name: "Top", itemIds: [top.id] });
        trackStore.createTrack({ name: "Bottom", itemIds: [bottom.id] });

        expect(trackStore.getCanvasItemsInRenderOrder([bottom, untracked, top])).toEqual([
            top,
            bottom,
            untracked,
        ]);
    });
    it("moves an item to another track when the target has room", () => {
        const trackStore = useTrackStore();
        const item = createCanvasItem({ id: 1, start: 0, duration: 1_000 });
        const sourceTrackId = trackStore.createTrack({ name: "Video 1", itemIds: [item.id] });
        const targetTrackId = trackStore.createTrack({ name: "Video 2" });

        expect(trackStore.moveItemToTrack(item.id, targetTrackId, [item])).toBe(true);

        expect(trackStore.tracks.get(sourceTrackId)?.itemIds).toEqual([]);
        expect(trackStore.tracks.get(targetTrackId)?.itemIds).toEqual([item.id]);
        expect(trackStore.getTrackIdForItem(item.id)).toBe(targetTrackId);
    });
    it("does not move an item to another track when it would overlap", () => {
        const trackStore = useTrackStore();
        const movingItem = createCanvasItem({ id: 1, start: 500, duration: 1_000 });
        const existingItem = createCanvasItem({ id: 2, start: 0, duration: 1_000 });
        const sourceTrackId = trackStore.createTrack({ name: "Video 1", itemIds: [movingItem.id] });
        const targetTrackId = trackStore.createTrack({ name: "Video 2", itemIds: [existingItem.id] });

        expect(trackStore.moveItemToTrack(movingItem.id, targetTrackId, [movingItem, existingItem])).toBe(false);

        expect(trackStore.tracks.get(sourceTrackId)?.itemIds).toEqual([movingItem.id]);
        expect(trackStore.tracks.get(targetTrackId)?.itemIds).toEqual([existingItem.id]);
        expect(trackStore.getTrackIdForItem(movingItem.id)).toBe(sourceTrackId);
    });
    it("hydrates object-shaped track state back into a Map", () => {
        const trackStore = useTrackStore();
        trackStore.tracks = {
            "track-1": {
                id: "track-1",
                name: "Restored",
            },
        } as unknown as typeof trackStore.tracks;
        trackStore.$_hydrate();
        expect(trackStore.tracks).toBeInstanceOf(Map);
        expect(trackStore.tracks.get("track-1")).toEqual({
            id: "track-1",
            name: "Restored",
            itemIds: [],
        });
    });
    it("hydrates legacy track items into item ids", () => {
        const trackStore = useTrackStore();
        trackStore.tracks = {
            "track-1": {
                id: "track-1",
                name: "Restored",
                items: [
                    createCanvasItem({ id: 1 }),
                    createCanvasItem({ id: 2 }),
                ],
            },
        } as unknown as typeof trackStore.tracks;

        trackStore.$_hydrate();

        expect(trackStore.tracks.get("track-1")).toEqual({
            id: "track-1",
            name: "Restored",
            itemIds: [1, 2],
        });
    });
});
