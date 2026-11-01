import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mount } from "@vue/test-utils"
import MediaTracks from "../../../src/components/MediaTracks/MediaTracks.vue";
import MediaTrack from "../../../src/components/MediaTracks/MediaTrack.vue";
import { createPinia, setActivePinia } from "pinia";
import { createCanvasItem } from "../../helpers/canvasItem";
import { nextTick } from "vue";

const originalElementFromPoint = document.elementFromPoint;

describe("MediaTracks", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });

    afterEach(() => {
        window.dispatchEvent(new MouseEvent("mouseup"));
        document.elementFromPoint = originalElementFromPoint;
        vi.restoreAllMocks();
    });

    it('renders properly with empty props', async () => {
        const wrapper = mount(MediaTracks, {props: {tracks: [], canvasItems: []}});
        expect(wrapper.classes()).toContain("media-tracks");
        expect(wrapper.findAllComponents({ name: "MediaTrack" })).toHaveLength(0);
    });

    it('renders multiple items on one track row', async () => {
        const first = createCanvasItem({ id: 1 });
        const second = createCanvasItem({ id: 2, start: 1_000 });

        const wrapper = mount(MediaTracks, {
            props: {
                tracks: [{ id: "track-1", name: "Video", itemIds: [1, 2] }],
                canvasItems: [first, second],
            }
        });

        expect(wrapper.findAll(".media-track")).toHaveLength(1);
        expect(wrapper.findAllComponents({ name: "MediaTrack" })).toHaveLength(2);
        expect(wrapper.findAll(".media-track-item")).toHaveLength(2);
        expect(wrapper.find(".media-track").attributes("data-track-id")).toBe("track-1");
    });

    it('forwards the target track when an item is moved', async () => {
        const first = createCanvasItem({ id: 1 });

        const wrapper = mount(MediaTracks, {
            props: {
                tracks: [
                    { id: "track-1", name: "Video 1", itemIds: [1] },
                    { id: "track-2", name: "Video 2", itemIds: [] },
                ],
                canvasItems: [first],
            }
        });

        wrapper.findComponent({ name: "MediaTrack" }).vm.$emit("moveTrackItem", first.id, 500, "track-2");

        expect(wrapper.emitted("moveTrackItem")).toEqual([[first.id, 500, "track-2"]]);
    });

    it("emits selection when clicking a media item", async () => {
        const first = createCanvasItem({ id: 1 });

        const wrapper = mount(MediaTrack, {
            props: {
                canvasItem: first,
                scaling: 1,
            }
        });

        await wrapper.find(".media-track-item").trigger("click");

        expect(wrapper.emitted("selectTrackItem")).toEqual([[first.id]]);
    });

    it("forwards the selected track item", async () => {
        const first = createCanvasItem({ id: 1, isActive: true });
        const second = createCanvasItem({ id: 2, start: 1_000 });

        const wrapper = mount(MediaTracks, {
            props: {
                tracks: [{ id: "track-1", name: "Video", itemIds: [1, 2] }],
                canvasItems: [first, second],
            }
        });

        wrapper.findAllComponents(MediaTrack)[1].vm.$emit("selectTrackItem", second.id);

        expect(wrapper.emitted("selectTrackItem")).toEqual([[second.id]]);
    });

    it('renders the move skeleton on the target track while dragging', async () => {
        const first = createCanvasItem({ id: 1 });

        const wrapper = mount(MediaTracks, {
            props: {
                tracks: [
                    { id: "track-1", name: "Video 1", itemIds: [1] },
                    { id: "track-2", name: "Video 2", itemIds: [] },
                ],
                canvasItems: [first],
            }
        });

        wrapper.findComponent(MediaTrack).vm.$emit("previewMoveTrackItem", first.id, 500, "track-2");
        await nextTick();

        const sourceTrack = wrapper.find('[data-track-id="track-1"]');
        const targetTrack = wrapper.find('[data-track-id="track-2"]');
        const skeleton = targetTrack.find(".media-track-placement-preview--move");

        expect(sourceTrack.find(".media-track-placement-preview--move").exists()).toBe(false);
        expect(skeleton.exists()).toBe(true);
        expect(skeleton.attributes("style")).toContain("width: 100px");
        expect(skeleton.attributes("style")).toContain("translateX(50px)");

        wrapper.findComponent(MediaTrack).vm.$emit("clearTrackItemMovePreview");
        await nextTick();

        expect(wrapper.find(".media-track-placement-preview--move").exists()).toBe(false);
    });

    it('emits live move previews with the track under the cursor', async () => {
        const first = createCanvasItem({ id: 1 });
        const targetTrack = document.createElement("div");
        targetTrack.dataset.trackId = "track-2";
        document.elementFromPoint = vi.fn(() => targetTrack);

        const wrapper = mount(MediaTrack, {
            props: {
                canvasItem: first,
                scaling: 1,
            }
        });

        await wrapper.find(".media-track-item").trigger("mousedown", { clientX: 0 });
        window.dispatchEvent(new MouseEvent("mousemove", { clientX: 50, clientY: 10 }));
        await nextTick();

        expect(wrapper.emitted("previewMoveTrackItem")).toContainEqual([first.id, 500, "track-2"]);

        window.dispatchEvent(new MouseEvent("mouseup", { clientX: 50, clientY: 10 }));
        await nextTick();

        expect(wrapper.emitted("clearTrackItemMovePreview")).toHaveLength(1);
    });

    it('emits frame-snapped timeline movement values', async () => {
        const first = createCanvasItem({ id: 1 });
        const targetTrack = document.createElement("div");
        targetTrack.dataset.trackId = "track-2";
        document.elementFromPoint = vi.fn(() => targetTrack);

        const wrapper = mount(MediaTrack, {
            props: {
                canvasItem: first,
                scaling: 1,
            }
        });

        await wrapper.find(".media-track-item").trigger("mousedown", { clientX: 0 });
        window.dispatchEvent(new MouseEvent("mousemove", { clientX: 5, clientY: 10 }));
        window.dispatchEvent(new MouseEvent("mouseup", { clientX: 5, clientY: 10 }));
        await nextTick();

        expect(wrapper.emitted("previewMoveTrackItem")).toContainEqual([first.id, 67, "track-2"]);
        expect(wrapper.emitted("moveTrackItem")).toContainEqual([first.id, 67, "track-2"]);
    });

    it('emits frame-snapped resize deltas', async () => {
        const first = createCanvasItem({ id: 1 });

        const wrapper = mount(MediaTrack, {
            props: {
                canvasItem: first,
                scaling: 1,
            }
        });

        await wrapper.find(".media-track-item-resize-right").trigger("mousedown", { clientX: 0 });
        window.dispatchEvent(new MouseEvent("mousemove", { clientX: 5 }));
        window.dispatchEvent(new MouseEvent("mouseup", { clientX: 5 }));
        await nextTick();

        expect(wrapper.emitted("resizeTrackItem")).toContainEqual([first.id, "end", 67]);
    });
})
