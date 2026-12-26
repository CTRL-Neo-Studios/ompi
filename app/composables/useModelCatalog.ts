import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { Model } from '~/utils/omp/schema'

// Every role selector, the context editor and the resume picker share one `omp models` per revision.
export function useModelCatalog(offline = true) {
  const catalog = useState<Model[] | undefined>('omp-models-offline', () => undefined)
  const revision = useState('omp-model-revision', () => 0)
  const pending = useState<number>('omp-models-pending', () => -1)
  const loading = computed(() => pending.value === revision.value)
  const toast = useToast()
  if (offline) watch(revision, async (version) => {
    if (catalog.value || loading.value) return
    pending.value = version
    try {
      const rows = await host.ompModels()
      if (version !== revision.value) return
      catalog.value = rows.flatMap((m) => {
        const parsed = Model.safeParse(m)
        return parsed.success ? [parsed.data] : []
      })
    }
    catch (e) {
      if (version === revision.value) toast.add({ title: 'Couldn’t load models', description: errorText(e), color: 'error' })
    }
    finally {
      if (version === revision.value) pending.value = -1
    }
  }, { immediate: true })

  function invalidate() {
    catalog.value = undefined
    revision.value++
  }
  return { catalog, loading, revision, invalidate }
}
