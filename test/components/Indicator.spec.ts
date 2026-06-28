import { afterEach, describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import Indicator from "@/components/Indicator.vue";
import { nextTick } from "vue";

describe("Indicator", () => {
    afterEach(() => {
        window.dispatchEvent(new MouseEvent("mouseup"));
    });

    it("accumulates small drag deltas locally instead of adding each delta to the snapped prop", async () => {
        const wrapper = mount(Indicator, {
            props: {
                modelValue: 0,
            },
        });

        await wrapper.trigger("mousedown", { clientX: 0 });
        window.dispatchEvent(new MouseEvent("mousemove", { clientX: 1 }));
        window.dispatchEvent(new MouseEvent("mousemove", { clientX: 2 }));
        await nextTick();

        expect(wrapper.emitted("update:modelValue")).toEqual([[1], [2]]);
        expect(wrapper.find(".indicator").attributes("style")).toContain("translate3d(2px, 0, 0)");
    });

    it("returns to the parent-controlled offset after drag end", async () => {
        const wrapper = mount(Indicator, {
            props: {
                modelValue: 10,
            },
        });

        await wrapper.trigger("mousedown", { clientX: 10 });
        window.dispatchEvent(new MouseEvent("mousemove", { clientX: 15 }));
        await nextTick();
        expect(wrapper.find(".indicator").attributes("style")).toContain("translate3d(15px, 0, 0)");

        window.dispatchEvent(new MouseEvent("mouseup"));
        await nextTick();

        expect(wrapper.find(".indicator").attributes("style")).toContain("translate3d(10px, 0, 0)");
    });
});
