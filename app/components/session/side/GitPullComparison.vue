<script setup lang="ts">
import { errorText } from '~/utils/background'
import { comparisonDiff } from '~/utils/omp/pull-create'
import type { Comparison } from '~/utils/omp/pull-create'
import type { CommitFile, Runner } from '~/utils/omp/repo'
import type { GitDiff } from '~/utils/omp/git'

const props = defineProps<{ run: Runner, comparison: Comparison }>()
const chosen = shallowRef<CommitFile>()
const diff = shallowRef<GitDiff>()
const error = ref('')
async function toggle(file: CommitFile) {
  diff.value = undefined
  error.value = ''
  if (chosen.value === file) {
    chosen.value = undefined
    return
  }
  chosen.value = file
  try {
    const result = await comparisonDiff(props.run, props.comparison.revision, file)
    if (chosen.value === file) diff.value = result
  }
  catch (e) {
    if (chosen.value === file) error.value = errorText(e)
  }
}
</script>

<template>
  <div class="tab-card text-xs">
    <details>
      <summary class="cursor-pointer text-highlighted">
        {{ comparison.commits.length }} {{ comparison.commits.length === 1 ? 'commit' : 'commits' }}
      </summary>
      <div
        v-for="c in comparison.commits"
        :key="c.sha"
        class="my-1 wrap-anywhere"
      >
        <code
          class="text-muted"
          :title="c.sha"
        >{{ c.sha.slice(0, 8) }}</code> {{ c.subject }}
        <p
          v-if="c.body"
          class="whitespace-pre-wrap text-muted"
        >
          {{ c.body }}
        </p>
      </div>
    </details>
    <details class="mt-1">
      <summary class="cursor-pointer text-highlighted">
        {{ comparison.files.length }} {{ comparison.files.length === 1 ? 'file' : 'files' }} · <span class="text-success">+{{ comparison.additions }}</span>
        <span class="text-error">−{{ comparison.deletions }}</span>
      </summary>
      <template
        v-for="f in comparison.files"
        :key="f.path"
      >
        <button
          type="button"
          class="flex w-full items-center gap-1 rounded py-1 text-left hover:bg-elevated"
          :aria-expanded="chosen === f"
          @click="toggle(f)"
        >
          <span class="min-w-0 flex-1 wrap-anywhere">{{ f.origPath ? `${f.origPath} → ${f.path}` : f.path }}</span>
          <span
            v-if="f.additions === undefined"
            class="text-muted"
          >binary</span>
          <template v-else>
            <span class="text-success">+{{ f.additions }}</span>
            <span class="text-error">−{{ f.deletions }}</span>
          </template>
        </button>
        <template v-if="chosen === f">
          <p
            v-if="error"
            class="text-error"
          >
            {{ error }}
          </p>
          <GitDiff
            v-else-if="diff"
            :diff="diff"
          />
          <USkeleton
            v-else
            class="h-20 w-full"
          />
        </template>
      </template>
    </details>
    <p class="mt-1 text-muted">
      Uncommitted changes are excluded.
    </p>
  </div>
</template>
