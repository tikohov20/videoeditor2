import { defineStore } from "pinia";
import { ref } from "vue";
import { CanvasItem } from "@/types.ts";
import {create_id} from "@/lib/util";

interface Track {
    id: string;
    name: string;
    items?: Array<CanvasItem>;
}
interface CreateTrackOpt {
    name?: string;
}

type Tracks = Map<string, Track>

export const use_track_store = defineStore('track_store', () => {
    const tracks = ref<Tracks>(new Map());
    const create_track = (opt: CreateTrackOpt):string=>{
        const {name = 'New Track'} = opt;
        const id = create_id('track')
        tracks.value.set(id, {id, name});
        return id;
    };
    const add_item_to_track = (id: string, item: CanvasItem)=>{
        const track = tracks.value.get(id);
        if (!track)
            throw new Error('Track not found');
        if (!track.items)
            track.items = [];
        track.items.push(item);
    }
    return {
        tracks,
        create_track,
        add_item_to_track
    };
});
