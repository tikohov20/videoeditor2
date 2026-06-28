import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useTrackStore } from "@/store/trackStore.ts";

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
                },
            },
        });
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
        });
    });
});
