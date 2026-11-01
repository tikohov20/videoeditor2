import type { Directive } from 'vue';

/**
 * Focus (and select) an input when it is inserted. Use instead of `autofocus`, which browsers
 * ignore for elements added after page load.
 */
export const vFocus: Directive<HTMLInputElement | HTMLTextAreaElement> = {
  mounted(el) {
    requestAnimationFrame(() => {
      el.focus();
      el.select?.();
    });
  },
};
