import { defineStore } from "pinia";
import { ref } from "vue";
import { CanvasItem } from "@/types.ts";
import { createId } from "@/lib/util";

interface Track {
    id: string;
    name: string;
    items?: Array<CanvasItem>;
}
interface CreateTrackOpt {
    name?: string;
}

type Tracks = Map<string, Track>
type SerializedTracks = Record<string, Track>

export const useTrackStore = defineStore('trackStore', () => {
    const tracks = ref<Tracks>(new Map());
    const createTrack = (opt: CreateTrackOpt):string=>{
        const {name = 'New Track'} = opt;
        const id = createId('track')
        tracks.value.set(id, {id, name});
        return id;
    };
    const addItemToTrack = (id: string, item: CanvasItem)=>{
        const track = tracks.value.get(id);
        if (!track)
            throw new Error('Track not found');
        if (!track.items)
            track.items = [];
        track.items.push(item);
    }
    const $_hydrate = () => {
        if (tracks.value instanceof Map) {
            return;
        }

        const tracksMap = new Map();
        if (typeof tracks.value === 'object' && tracks.value !== null)
        {
            Object.keys(tracks.value).forEach(key => {
                // @ts-ignore
                tracksMap.set(key, tracks.value[key]);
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
        createTrack,
        addItemToTrack,

        $_hydrate,
        $_serialize,
    };
});
