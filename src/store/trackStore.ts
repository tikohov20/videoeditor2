import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { CanvasItem, CanvasItemId, Track } from "@/types.ts";
import { createId } from "@/lib/util";
import { MIN_CLIP_DURATION_MS } from "@/lib/timeline";
import type { ClipTiming, TrimEdge } from "@/lib/timeline";

interface CreateTrackOpt {
    name?: string;
    itemIds?: CanvasItemId[];
}

type TrackMap = Map<string, Track>
type SerializedTracks = Record<string, Track>
type LegacyTrack = Partial<Track> & {
    id: string;
    name?: string;
    items?: Array<CanvasItem>;
};

function uniqueItemIds(itemIds: CanvasItemId[]) {
    return [...new Set(itemIds)];
}

function normalizeTrack(track: LegacyTrack): Track {
    return {
        id: track.id,
        name: track.name ?? "New Track",
        itemIds: uniqueItemIds(track.itemIds ?? track.items?.map(item => item.id) ?? []),
    };
}

function getCanvasItemId(item: CanvasItem | CanvasItemId): CanvasItemId {
    return typeof item === "number" ? item : item.id;
}

function getCanvasItemTiming(item: CanvasItem): ClipTiming {
    return {
        startMs: item.start,
        durationMs: item.duration,
    };
}

function isOverlapping(first: ClipTiming, second: ClipTiming) {
    return first.startMs < second.startMs + second.durationMs &&
        first.startMs + first.durationMs > second.startMs;
}

function getTimingEnd(timing: ClipTiming) {
    return timing.startMs + timing.durationMs;
}

export const useTrackStore = defineStore('trackStore', () => {
    const tracks = ref<TrackMap>(new Map());
    const trackList = computed(() => Array.from(tracks.value.values()));

    const createTrack = (opt: CreateTrackOpt):string=>{
        const {name = 'New Track', itemIds = []} = opt;
        const id = createId('track')
        tracks.value.set(id, {id, name, itemIds: uniqueItemIds(itemIds)});
        return id;
    };

    const getFirstTrackId = () => {
        return trackList.value[0]?.id ?? null;
    };

    const getOrCreateDefaultTrack = () => {
        return getFirstTrackId() ?? createTrack({});
    };

    const getTrackIdForItem = (itemId: CanvasItemId) => {
        for (const [trackId, track] of tracks.value.entries()) {
            if (track.itemIds.includes(itemId)) {
                return trackId;
            }
        }

        return null;
    };

    const getCanvasItemsInRenderOrder = (canvasItems: CanvasItem[]): CanvasItem[] => {
        const canvasItemById = new Map(canvasItems.map((canvasItem) => [canvasItem.id, canvasItem]));
        const trackedItemIds = new Set<CanvasItemId>();

        const orderedItems = trackList.value.flatMap((track) => {
            return track.itemIds
                .map((itemId) => {
                    const canvasItem = canvasItemById.get(itemId);
                    if (canvasItem) {
                        trackedItemIds.add(itemId);
                    }

                    return canvasItem;
                })
                .filter((canvasItem): canvasItem is CanvasItem => !!canvasItem);
        });
        const untrackedItems = canvasItems.filter(canvasItem => !trackedItemIds.has(canvasItem.id));

        return [...orderedItems, ...untrackedItems];
    };

    const getTrackClipTimings = (
        trackId: string,
        itemId: CanvasItemId,
        canvasItems: CanvasItem[],
    ) => {
        const track = tracks.value.get(trackId);
        if (!track) return [];

        const canvasItemById = new Map(canvasItems.map((canvasItem) => [canvasItem.id, canvasItem]));

        return track.itemIds
            .filter(trackItemId => trackItemId !== itemId)
            .map((trackItemId) => {
                const canvasItem = canvasItemById.get(trackItemId);
                if (!canvasItem) return null;

                return {
                    itemId: trackItemId,
                    timing: getCanvasItemTiming(canvasItem),
                };
            })
            .filter((clipTiming): clipTiming is { itemId: CanvasItemId, timing: ClipTiming } => !!clipTiming)
            .toSorted((first, second) => first.timing.startMs - second.timing.startMs);
    };

    const canPlaceItem = (
        trackId: string,
        itemId: CanvasItemId,
        timing: ClipTiming,
        canvasItems: CanvasItem[],
    ) => {
        const track = tracks.value.get(trackId);
        if (!track) return false;

        return !getTrackClipTimings(trackId, itemId, canvasItems)
            .some(trackItem => isOverlapping(timing, trackItem.timing));
    };

    const getClosestAvailableTiming = (
        trackId: string,
        itemId: CanvasItemId,
        desiredTiming: ClipTiming,
        canvasItems: CanvasItem[],
        candidateTimings: ClipTiming[],
    ) => {
        const uniqueCandidateTimings = Array.from(
            new Map(candidateTimings.map(timing => [`${timing.startMs}:${timing.durationMs}`, timing])).values()
        );
        return uniqueCandidateTimings
            .filter(timing => timing.startMs >= 0)
            .filter(timing => timing.durationMs >= MIN_CLIP_DURATION_MS)
            .filter(timing => canPlaceItem(trackId, itemId, timing, canvasItems))
            .toSorted((first, second) => {
                const firstDistance = Math.abs(first.startMs - desiredTiming.startMs);
                const secondDistance = Math.abs(second.startMs - desiredTiming.startMs);

                if (firstDistance !== secondDistance) {
                    return firstDistance - secondDistance;
                }

                return first.startMs - second.startMs;
            })[0] ?? null;
    };

    const resolveMoveTiming = (
        trackId: string,
        itemId: CanvasItemId,
        timing: ClipTiming,
        canvasItems: CanvasItem[],
        fallbackTiming: ClipTiming = timing,
    ): ClipTiming => {
        if (canPlaceItem(trackId, itemId, timing, canvasItems)) {
            return timing;
        }

        const candidateTimings = getTrackClipTimings(trackId, itemId, canvasItems)
            .flatMap(trackItem => [
                {
                    ...timing,
                    startMs: trackItem.timing.startMs - timing.durationMs,
                },
                {
                    ...timing,
                    startMs: getTimingEnd(trackItem.timing),
                },
            ]);

        const resolvedTiming = getClosestAvailableTiming(
            trackId,
            itemId,
            timing,
            canvasItems,
            [{ ...timing, startMs: 0 }, ...candidateTimings],
        );

        return resolvedTiming ?? fallbackTiming;
    };

    const resolveTrimTiming = (
        trackId: string,
        itemId: CanvasItemId,
        timing: ClipTiming,
        edge: TrimEdge,
        canvasItems: CanvasItem[],
        fallbackTiming: ClipTiming,
    ): ClipTiming => {
        if (canPlaceItem(trackId, itemId, timing, canvasItems)) {
            return timing;
        }

        const desiredEndMs = getTimingEnd(timing);
        const candidateTimings = getTrackClipTimings(trackId, itemId, canvasItems)
            .map(trackItem => {
                if (edge === "start") {
                    const startMs = getTimingEnd(trackItem.timing);
                    return {
                        startMs,
                        durationMs: desiredEndMs - startMs,
                    };
                }

                return {
                    startMs: timing.startMs,
                    durationMs: trackItem.timing.startMs - timing.startMs,
                };
            });

        const resolvedTiming = getClosestAvailableTiming(
            trackId,
            itemId,
            timing,
            canvasItems,
            candidateTimings,
        );

        return resolvedTiming ?? fallbackTiming;
    };

    const addItemToTrack = (id: string, item: CanvasItem | CanvasItemId)=>{
        const track = tracks.value.get(id);
        if (!track)
            throw new Error('Track not found');

        const itemId = getCanvasItemId(item);
        if (!track.itemIds.includes(itemId)) {
            track.itemIds.push(itemId);
        }
    }

    const moveItemToTrack = (
        itemId: CanvasItemId,
        targetTrackId: string,
        canvasItems: CanvasItem[],
        timing?: ClipTiming,
    ) => {
        const targetTrack = tracks.value.get(targetTrackId);
        if (!targetTrack) return false;

        const item = canvasItems.find(canvasItem => canvasItem.id === itemId);
        if (!item) return false;

        if (!canPlaceItem(targetTrackId, itemId, timing ?? getCanvasItemTiming(item), canvasItems)) {
            return false;
        }

        removeItemFromTracks(itemId);
        targetTrack.itemIds.push(itemId);
        return true;
    }

    const removeItemFromTracks = (itemId: CanvasItemId) => {
        tracks.value.forEach((track) => {
            track.itemIds = track.itemIds.filter(id => id !== itemId);
        });
    }

    const removeTrack = (id: string) => {
        tracks.value.delete(id);
    }

    const updateTrackName = (id: string, name: string) => {
        const track = tracks.value.get(id);
        if (!track)
            throw new Error('Track not found');
        if (!name)
            throw new Error('name is required');

        track.name = name;
        return track;
    }

    const $_hydrate = () => {
        if (tracks.value instanceof Map) {
            tracks.value = new Map(
                Array.from(tracks.value.entries()).map(([id, track]) => [id, normalizeTrack({ ...track, id })])
            );
            return;
        }

        const tracksMap = new Map<string, Track>();
        if (typeof tracks.value === 'object' && tracks.value !== null)
        {
            const storedTracks = tracks.value as unknown as Record<string, LegacyTrack>;
            Object.keys(storedTracks).forEach(key => {
                tracksMap.set(key, normalizeTrack({ ...storedTracks[key], id: storedTracks[key].id ?? key }));
            })
            tracks.value = tracksMap;
        }
    }
    function $_serialize() {
        return {
            tracks: Object.fromEntries(tracks.value.entries()) as SerializedTracks,
        };
    }
    return {
        tracks,
        trackList,
        createTrack,
        getFirstTrackId,
        getOrCreateDefaultTrack,
        getTrackIdForItem,
        getCanvasItemsInRenderOrder,
        canPlaceItem,
        resolveMoveTiming,
        resolveTrimTiming,
        addItemToTrack,
        moveItemToTrack,
        removeItemFromTracks,
        removeTrack,
        updateTrackName,

        $_hydrate,
        $_serialize,
    };
});
