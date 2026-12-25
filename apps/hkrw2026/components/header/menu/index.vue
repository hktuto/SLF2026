<script setup lang="ts">
import { breakpointsTailwind, useBreakpoints } from "@vueuse/core";
const breakpoints = useBreakpoints(breakpointsTailwind);

const emit = defineEmits(["menuToggle"]);
const props = defineProps<{ menu: any[] }>();
const router = useRouter();

const { tObj } = useLang({});
const opened = ref(false);

function itemClick(item: any) {
  const url = item.url ? item.url : item.url_EN ? tObj("url_", item) : "#";

  // direct file links (e.g. /uploads/xxx.pdf) must not go through the router,
  // otherwise client-side navigation hits 404; open them in a new tab instead
  const isFileUrl = /\/uploads\//.test(url) || /\.(pdf|jpg|jpeg|png|gif|svg|webp|doc|docx|xls|xlsx|ppt|pptx|zip|mp3|mp4)$/i.test(url)
  if (url.includes("http") || isFileUrl) {
    window.open(url, "_blank");
  } else {
    let path = url;
    if (url.includes('?')) {
      // url has query options
      let query = url.split('?')[1].split('&').reduce((acc, curr) => {
        const [key, value] = curr.split('=');
        acc[key] = value;
        return acc;
      }, {} as Record<string, string>);
      path = url.split('?')[0];
      router.push({
        path,
        query,
      })
      return
    }
    router.push({
      path: url,
    });
  }
}
</script>

<template>
  <div :class="{ container: true, blue: !opened }">
    <!-- <template v-if="isDesktop">
        <HeaderMenuDesktop :menu="menu" @itemClick="itemClick" />

    </template> -->
    <div class="action">

      <HeaderFont class="desktopOnly" />
      <HeaderSearch  class="desktopOnly" primary />
      <HeaderLang class="desktopOnly" />
    </div>
    <HeaderMenuMobile
      :menu="menu"
      @itemClick="itemClick"
      @menuToggle="(v) => (opened = v)"
    />
  </div>
</template>

<style scoped lang="scss">
.action{
  padding:6px;
  border-radius:4px;
  /* background: var(--app-primary-color); */
  margin-right: 6px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 12px;
  :deep(.languageContainer){
    color: var(--app-primary-color) !important;
  }
}
.container {
  display: flex;
  flex-flow: row nowrap;
  gap: 0;
  justify-content: flex-end;
  align-items: center;
  isolation: isolate;
  z-index: 99;
  &.blue {
    backdrop-filter: blur(20px);
  }
  &.isDesktop {
    justify-content: flex-start;
  }
}
</style>
