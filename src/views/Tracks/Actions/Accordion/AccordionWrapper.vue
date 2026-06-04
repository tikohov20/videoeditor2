<script setup lang="ts">
import TrackAccordion from "@/views/Tracks/Actions/Accordion/Accordion.vue";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import { faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { CanvasItem } from "@/types.ts";
import Transform from "@/views/Tracks/Actions/Transform/Transform.vue";
interface Props {
  visible: boolean
  track: CanvasItem
}

const props = defineProps<Props>();
const emit = defineEmits(['update:visible', 'delete-track']);
</script>

<template>
  <TrackAccordion :visible="props.visible" @update:visible="() => emit('update:visible', !props.visible)" v-bind="$attrs">
    <template #default>
      <div class="accordion-title-and-icon">
        <slot />
        <a class="accordion-title-icon" @click="emit('delete-track')">
          <FontAwesomeIcon :icon="faTrashCan" />
        </a>
      </div>
    </template>

<!--    <template #effects>-->
<!--      - -->
<!--    </template>-->

<!--    <template #transform>-->
<!--      <Transform :track="track" />-->
<!--    </template>-->
  </TrackAccordion>
</template>

<style lang="scss" scoped>
.accordion-title-and-icon {
  @include flex-container;

  .accordion-title-icon {
    @include icon-button();
  }
}
</style>