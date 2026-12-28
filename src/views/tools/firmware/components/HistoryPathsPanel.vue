<template>
  <section class="panel-body">
    <header class="panel-head">
      <div class="panel-head-text">
        <div class="panel-title-row">
          <span class="panel-title">{{ $t("firmware.historyTitle") }}</span>
          <span class="panel-meta">
            {{ filteredItems.length }} {{ $t("firmware.itemUnit") }}
          </span>
        </div>
        <p class="panel-hint">{{ $t("firmware.historyHint") }}</p>
      </div>
    </header>

    <a-input-search
      v-model:value="keyword"
      :placeholder="$t('firmware.historySearch')"
      allow-clear
      class="panel-search"
    />

    <div class="item-scroll">
      <div v-if="filteredItems.length === 0" class="firmware-empty">
        <PlaceholderHint :text="emptyText" />
      </div>
      <div v-else class="item-stack">
        <a-dropdown
          v-for="item in pagedItems"
          :key="item.key"
          :trigger="['contextmenu']"
        >
          <article
            class="fw-item"
            :class="{ 'is-pinned': item.pinned }"
          >
            <div class="fw-item-main">
              <div class="fw-item-title-row">
                <a-tag
                  :color="item.configType === 'idf' ? 'blue' : 'green'"
                  class="type-tag"
                >
                  {{ item.configType === "idf" ? "IDF" : "PIO" }}
                </a-tag>
                <a-tag v-if="item.pinned" color="gold" class="type-tag">
                  {{ $t("firmware.pinned") }}
                </a-tag>
                <span class="fw-item-title" :title="item.title">{{
                  item.title
                }}</span>
              </div>
              <div class="fw-item-path" :title="item.description">
                {{ item.description }}
              </div>
              <div
                v-if="item.note"
                class="fw-item-note"
                :title="item.note"
              >
                {{ item.note }}
              </div>
            </div>
            <div class="fw-item-actions">
              <a-button type="primary" size="small" @click="onImport(item.path)">
                {{ $t("firmware.importFlash") }}
              </a-button>
              <a-button size="small" @click="openFileInExplorer(item.path)">
                {{ $t("firmware.open") }}
              </a-button>
              <a-popconfirm
                :title="$t('firmware.removeConfirm')"
                @confirm="onRemove(item.path)"
              >
                <a-button size="small" danger>
                  {{ $t("firmware.remove") }}
                </a-button>
              </a-popconfirm>
            </div>
          </article>
          <template #overlay>
            <a-menu @click="onItemMenu($event, item)">
              <a-menu-item key="pin">
                {{ item.pinned ? $t("firmware.unpin") : $t("firmware.pin") }}
              </a-menu-item>
              <a-menu-item key="note">
                {{ item.note ? $t("firmware.editNote") : $t("firmware.addNote") }}
              </a-menu-item>
            </a-menu>
          </template>
        </a-dropdown>
      </div>
    </div>

    <div v-if="filteredItems.length > pageSize" class="panel-pagination">
      <a-pagination
        v-model:current="page"
        size="small"
        :total="filteredItems.length"
        :page-size="pageSize"
        :show-size-changer="false"
      />
    </div>

    <a-modal
      v-model:open="noteModalOpen"
      :title="noteModalTitle"
      :ok-text="$t('firmware.saveNote')"
      :cancel-text="$t('firmware.cancelNote')"
      destroy-on-close
      @ok="saveNote"
      @cancel="closeNoteModal"
    >
      <a-textarea
        v-model:value="editingNote"
        :maxlength="200"
        :rows="4"
        :placeholder="$t('firmware.notePlaceholder')"
        show-count
      />
    </a-modal>
  </section>
</template>
<script setup lang="ts">
import { computed, onDeactivated, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { storeToRefs } from "pinia";
import { message } from "ant-design-vue";
import PlaceholderHint from "@/components/PlaceholderHint.vue";
import { openFileInExplorer } from "@/utils/common";
import { useHistoryStore, type HistoryPathItem } from "@/stores/history";
import { useImportToFlash } from "../composables/useImportToFlash";

const { t } = useI18n();
const historyStore = useHistoryStore();
const { keyword, filteredItems } = storeToRefs(historyStore);
const { importConfig } = useImportToFlash();

const page = ref(1);
const pageSize = 8;
const noteModalOpen = ref(false);
const editingPath = ref<string | null>(null);
const editingNote = ref("");
const editingHasNote = ref(false);

const pagedItems = computed(() => {
  const start = (page.value - 1) * pageSize;
  return filteredItems.value.slice(start, start + pageSize);
});

const noteModalTitle = computed(() =>
  editingHasNote.value ? t("firmware.editNote") : t("firmware.addNote")
);

const emptyText = computed(() =>
  keyword.value.trim() ? t("firmware.searchEmpty") : t("firmware.emptyHistory")
);

watch(keyword, () => {
  page.value = 1;
});

watch(filteredItems, (items) => {
  const maxPage = Math.max(1, Math.ceil(items.length / pageSize));
  if (page.value > maxPage) {
    page.value = maxPage;
  }
});

onDeactivated(() => {
  if (noteModalOpen.value) {
    closeNoteModal();
  }
});

function openNoteModal(item: HistoryPathItem) {
  editingPath.value = item.path;
  editingNote.value = item.note;
  editingHasNote.value = Boolean(item.note);
  noteModalOpen.value = true;
}

function closeNoteModal() {
  noteModalOpen.value = false;
  editingPath.value = null;
  editingNote.value = "";
  editingHasNote.value = false;
}

function saveNote() {
  const path = editingPath.value;
  if (!path) {
    closeNoteModal();
    return;
  }
  historyStore.setNote(path, editingNote.value);
  closeNoteModal();
}

function onTogglePin(path: string) {
  historyStore.togglePin(path);
  page.value = 1;
}

function onItemMenu(info: { key: string | number }, item: HistoryPathItem) {
  const key = String(info.key);
  if (key === "pin") {
    onTogglePin(item.path);
    return;
  }
  if (key === "note") {
    openNoteModal(item);
  }
}

function onRemove(path: string) {
  if (editingPath.value === path) {
    closeNoteModal();
  }
  historyStore.removePath(path);
}

async function onImport(path: string) {
  try {
    const ok = await importConfig(path);
    if (!ok) {
      message.warning(t("firmware.unsupportedConfig"));
    }
  } catch {
    message.error(t("firmware.importFailed"));
  }
}
</script>
