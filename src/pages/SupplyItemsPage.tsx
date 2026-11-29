import { useState, useEffect, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { getItems, getCategories, toggleItem } from '../lib/supply'
import type { SupplyItem, SupplyCategory } from '../types/supply'
import { Plus, Package, ChevronRight, Search, ToggleLeft, ToggleRight } from 'lucide-react'

export default function SupplyItemsPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { accountId } = useAuth()

  const [items, setItems] = useState<SupplyItem[]>([])
  const [categories, setCategories] = useState<SupplyCategory[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterCat, setFilterCat] = useState(params.get('category') ?? '')
  const [showInactive, setShowInactive] = useState(false)

  const reload = useCallback(async () => {
    if (!accountId) return
    const [its, cats] = await Promise.all([getItems(accountId), getCategories(accountId)])
    setItems(its); setCategories(cats)
  }, [accountId])

  useEffect(() => { reload().finally(() => setLoading(false)) }, [reload])

  const filtered = items.filter(i => {
    if (!showInactive && !i.isActive) return false
    if (filterCat && i.categoryId !== filterCat) return false
    if (search.trim()) return i.name.toLowerCase().includes(search.toLowerCase())
    return true
  })

  // Group by category
  const grouped = categories.reduce<Record<string, SupplyItem[]>>((acc, cat) => {
    const its = filtered.filter(i => i.categoryId === cat.id)
    if (its.length) acc[cat.id] = its
    return acc
  }, {})
  const uncategorised = filtered.filter(i => !categories.find(c => c.id === i.categoryId))

  async function handleToggle(item: SupplyItem) {
    if (!accountId) return
    await toggleItem(accountId, item.id, !item.isActive)
    await reload()
  }

  if (loading) return <div className="flex items-center justify-center h-screen text-sm text-gray-400">Loading…</div>

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-5 pt-14 pb-4">
        <button onClick={() => navigate('/mgmt-supply')} className="text-sm text-navy mb-3">← Catalogue</button>
        <div className="flex items-center justify-between mb-3">
          <h1 className="text-xl font-bold text-gray-900">Products</h1>
          <button onClick={() => navigate('/mgmt-supply/items/new')}
            className="flex items-center gap-1.5 bg-navy text-white px-3 py-2 rounded-xl text-sm font-semibold">
            <Plus size={15} /> Add
          </button>
        </div>
        {/* Search */}
        <div className="relative mb-3">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search products…"
            className="w-full pl-9 pr-4 py-2 bg-gray-100 rounded-xl text-sm outline-none focus:ring-2 focus:ring-navy/20" />
        </div>
        {/* Filters */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          <button onClick={() => setFilterCat('')}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold flex-shrink-0 ${!filterCat ? 'bg-navy text-white' : 'bg-gray-100 text-gray-600'}`}>
            All
          </button>
          {categories.filter(c => c.isActive).map(cat => (
            <button key={cat.id} onClick={() => setFilterCat(filterCat === cat.id ? '' : cat.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold flex-shrink-0 ${filterCat === cat.id ? 'bg-navy text-white' : 'bg-gray-100 text-gray-600'}`}>
              {cat.iconEmoji} {cat.name}
            </button>
          ))}
          <button onClick={() => setShowInactive(v => !v)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold flex-shrink-0 ml-auto ${showInactive ? 'bg-orange-100 text-orange-600' : 'bg-gray-100 text-gray-500'}`}>
            {showInactive ? 'Hide inactive' : 'Show inactive'}
          </button>
        </div>
      </div>

      <div className="px-5 py-5 space-y-5">
        {filtered.length === 0 && (
          <div className="text-center py-16 text-sm text-gray-400">
            {items.length === 0 ? (
              <>
                <Package size={36} className="mx-auto mb-3 text-gray-200" />
                <p className="mb-4">No products yet.</p>
                <button onClick={() => navigate('/mgmt-supply/items/new')}
                  className="bg-navy text-white px-5 py-2.5 rounded-xl text-sm font-semibold">
                  Add first product
                </button>
              </>
            ) : <p>No products match your filters.</p>}
          </div>
        )}

        {Object.entries(grouped).map(([catId, its]) => {
          const cat = categories.find(c => c.id === catId)
          return (
            <div key={catId}>
              <p className="text-xs text-gray-400 uppercase tracking-wide mb-2 font-semibold">
                {cat?.iconEmoji} {cat?.name ?? 'Unknown'}
              </p>
              <div className="space-y-2">
                {its.map(item => (
                  <div key={item.id} className="bg-white rounded-2xl border border-gray-200 shadow-sm flex items-center px-4 py-3 gap-3">
                    {item.imageUrl
                      ? <img src={item.imageUrl} className="w-10 h-10 rounded-lg object-cover flex-shrink-0" />
                      : <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0"><Package size={18} className="text-gray-300" /></div>
                    }
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-semibold text-sm text-gray-900 truncate">{item.name}</p>
                        {!item.isActive && <span className="text-xs bg-gray-100 text-gray-400 px-1.5 py-0.5 rounded-full flex-shrink-0">Inactive</span>}
                      </div>
                      <p className="text-xs text-gray-400 mt-0.5">
                        {item.attributeIds.length} attributes · {item.availableAtAll ? 'All locations' : `${item.restrictedToLocationIds.length} location(s)`}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button onClick={() => handleToggle(item)}
                        className="p-1.5 text-gray-300 hover:bg-gray-100 rounded-lg">
                        {item.isActive ? <ToggleRight size={18} className="text-green-500" /> : <ToggleLeft size={18} />}
                      </button>
                      <button onClick={() => navigate(`/mgmt-supply/items/${item.id}`)}
                        className="p-1.5 text-gray-300 hover:bg-gray-100 rounded-lg">
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
        })}

        {uncategorised.length > 0 && (
          <div>
            <p className="text-xs text-gray-400 uppercase tracking-wide mb-2 font-semibold">Uncategorised</p>
            <div className="space-y-2">
              {uncategorised.map(item => (
                <button key={item.id} onClick={() => navigate(`/mgmt-supply/items/${item.id}`)}
                  className="w-full bg-white rounded-2xl border border-gray-200 shadow-sm flex items-center px-4 py-3 gap-3 text-left">
                  <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0"><Package size={18} className="text-gray-300" /></div>
                  <p className="flex-1 font-semibold text-sm text-gray-900 truncate">{item.name}</p>
                  <ChevronRight size={16} className="text-gray-300 flex-shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
