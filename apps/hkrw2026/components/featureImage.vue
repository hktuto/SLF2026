<script setup lang="ts">
const props = defineProps<{
  img: string;
  blurImage: string;
}>();
</script>

<template>
  <div class="innerGrid noPadding">
    <div class="featureContainer bgGradient">
      <div
        class="blurImage"
        :style="`background-image:url(${imgUrlConverter(blurImage)})`"
      ></div>
      <div class="featureImage innerGrid">
        <img :src="imgUrlConverter(img)" alt="" />
      </div>
    </div>
  </div>
</template>
