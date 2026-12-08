import { createContext, useContext, useEffect, useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, supabase } from '../services/api'

export const OrganizationContext = createContext(null)
export const useOrganization = () => useContext(OrganizationContext)

export function useData(path, enabled = true, keepPrevious = false) {
  const organization = useOrganization()
  return useQuery({
    queryKey: [organization.id, path],
    queryFn: ({ signal }) => api(path, { organization: organization.id, signal }),
    enabled,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
  })
}

const affected = {
  orders: ['orders', 'invoices', 'payments', 'inventory', 'products', 'outstanding', 'dashboard', 'notifications'],
  payments: ['payments', 'orders', 'invoices', 'outstanding', 'dashboard', 'notifications'],
  inventory: ['inventory', 'products', 'dashboard'],
  products: ['products', 'inventory', 'dashboard'],
  shops: ['shops', 'outstanding', 'dashboard'],
  targets: ['targets', 'dashboard'],
  notifications: ['notifications', 'dashboard'],
}

export function refreshRecords(client, organization, ...changes) {
  const resources = new Set(changes.flatMap(change => affected[change] || [change]))
  return client.invalidateQueries({
    predicate: ({ queryKey: [tenant, path] }) =>
      tenant === organization && resources.has(path?.split(/[/?]/)[1]),
  })
}

export function useDebouncedSearch(value) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timeout = setTimeout(() => setDebounced(value), 250)
    return () => clearTimeout(timeout)
  }, [value])
  return debounced
}

export function useRealtime(organization) {
  const queryClient = useQueryClient()
  useEffect(() => {
    const channel = supabase.channel('salesflow:' + organization)
    const changes = new Set()
    let timer
    for (const table of ['orders', 'payments', 'inventory_transactions', 'notifications', 'sales_targets']) {
      for (const event of ['INSERT', 'UPDATE']) {
        channel.on('postgres_changes', {
          event, schema: 'public', table, filter: 'organization_id=eq.' + organization,
        }, () => {
          changes.add({ inventory_transactions: 'inventory', sales_targets: 'targets' }[table] || table)
          if (timer) return
          timer = setTimeout(() => {
            timer = undefined
            void refreshRecords(queryClient, organization, ...changes)
            changes.clear()
          }, 200)
        })
      }
    }
    channel.subscribe()
    return () => { clearTimeout(timer); supabase.removeChannel(channel) }
  }, [organization, queryClient])
}

