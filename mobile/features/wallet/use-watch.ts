// Watch to build your block: no holdings or wallet needed. Keyed by this install's device id.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { API_URL } from '@/features/city/city-data'
import { getDeviceId } from './device-id'
import { pushPermission, registerForPush } from './notifications'
import { walletApi } from './wallet-api'

const KEY = ['watched']

export function useWatched() {
  return useQuery({
    queryKey: KEY,
    enabled: Boolean(API_URL),
    queryFn: async () => (await walletApi.watched(await getDeviceId())).building_ids,
  })
}

export function useWatchToggle(wallet: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ buildingId, watch }: { buildingId: string; watch: boolean }) => {
      const device_id = await getDeviceId()
      const res = watch ? await walletApi.watch(device_id, buildingId) : await walletApi.unwatch(device_id, buildingId)
      // The first watch is the moment alerts start to matter: ask for notifications then, not at launch.
      if (watch && (await pushPermission()) !== 'denied') await registerForPush(wallet).catch(() => {})
      return res.building_ids
    },
    onMutate: async ({ buildingId, watch }) => {
      await qc.cancelQueries({ queryKey: KEY })
      const prev = qc.getQueryData<string[]>(KEY) ?? []
      qc.setQueryData<string[]>(KEY, watch ? [...new Set([...prev, buildingId])] : prev.filter((b) => b !== buildingId))
      return { prev }
    },
    onError: (_e, _v, ctx) => qc.setQueryData(KEY, ctx?.prev),
    onSuccess: (ids) => qc.setQueryData(KEY, ids),
  })
}
