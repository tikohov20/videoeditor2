<script setup lang="ts">
import { ref } from "vue";

import { faEye, faEyeSlash } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";

import AccordionComponent from "@/components/Accordion/Accordion.vue";
interface Props {
  visible: boolean
}

const props = defineProps<Props>();
const emit = defineEmits(['update:visible']);
const accordion = ref<typeof AccordionComponent | null>(null);
const accordionExpanded = ref(false);
// const secondExpanded = ref(false);
</script>

<template>
  <AccordionComponent v-model:expanded="accordionExpanded" ref="accordion" v-bind="$attrs">
    <template #icons>
      <a class="accordion-heading-icon" @click="() => emit('update:visible', !props.visible)">
        <FontAwesomeIcon v-if="props.visible" :icon="faEyeSlash" />
        <FontAwesomeIcon v-else :icon="faEye" />
      </a>
<!--      <a class="accordion-heading-icon trigger" @click="() => accordion?.expand()">-->
<!--        <FontAwesomeIcon :icon="faAngleRight" />-->
<!--      </a>-->
    </template>

    <slot />

<!--    <template #content>-->
<!--      <slot name="content">-->
<!--        <div>-->
<!--          <AccordionComponent class="inner-accordion" v-model:expanded="secondExpanded">-->
<!--            Effects-->

<!--            <template #content>-->
<!--              <slot name="effects" />-->
<!--            </template>-->
<!--          </AccordionComponent>-->
<!--          <AccordionComponent class="inner-accordion" v-model:expanded="secondExpanded">-->
<!--            Transform-->
<!--            <template #content>-->
<!--              <slot name="transform" />-->
<!--            </template>-->
<!--          </AccordionComponent>-->
<!--        </div>-->
<!--      </slot>-->
<!--    </template>-->
  </AccordionComponent>
</template>

<style scoped lang="scss">
.accordion {
  padding: 0 16px;
  :deep(.accordion-heading-icon) {
    @include transition;
    @include icon-container(16px);
    margin-right: 8px;
    color: $color-primary-dark;
  }
  :deep(.accordion-heading) {
    height: $timelineLayerHeight;
  }
  &.expanded {
    :deep(.accordion-heading-icon) {
      &.trigger {
        transform: rotate(90deg);
      }
    }
  }
}

.inner-accordion {
  padding: 0;
}
</style>
