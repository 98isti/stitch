import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { getCategories, getItems } from '../lib/supply'
import type { SupplyCategory, SupplyItem } from '../types/supply'
import { Search, Package, Settings, ChevronRight, PlusCircle } from 'lucide-react'

export default function SupplyCataloguePage() {
  const navigate = useNavigate()
  const { accountId } = useAuth()

  const [categories, setCategories] = useState<SupplyCategory[]>([])
  const [allItems, setAllItems] = useState<SupplyItem[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!accountId) return
    Promise.all([getCategories(accountId), getItems(accountId)])
      .then(([cats, items]) => { setCategories(cats); setAllItems(items) })
      .catch(console.error)
      .finally(() => setLoading(false))
  }, [accountId])

  const activeCategories = categories.filter(c => c.isActive)
  const searchResults = search.trim().length >= 2
    ? allItems.filter(i => i.name.toLowerCase().includes(search.toLowerCase()))
    : []

  const countForCategory = (catId: string) =>
    allItems.filter(i => i.categoryId === catId && i.isActive).length

  return (
    <div className="h-full flex flex-col bg-gray-50 overflow-y-auto">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-5 pt-14 pb-4 flex-shrink-0">
        <button onClick={() => navigate('/mgmt-more')} className="text-sm text-navy mb-3">← More</button>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Supply Catalogue</h1>
            <p className="text-sm text-gray-500 mt-0.5">{allItems.filter(i => i.isActive).length} products across {activeCategories.length} categories</p>
          </div>
          <button onClick={() => navigate('/mgmt-supply/settings')}
            className="p-2 rounded-xl bg-gray-100 hover:bg-gray-200 transition">
            <Settings size={18} className="text-gray-600" />
          </button>
        </div>
        {/* Search */}
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search products…"
            className="w-full pl-9 pr-4 py-2.5 bg-gray-100 rounded-xl text-sm outline-none focus:ring-2 focus:ring-navy/20"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-5">
        {loading ? (
          <div className="flex items-center justify-center h-48 text-gray-400 text-sm">Loading…</div>
        ) : search.trim().length >= 2 ? (
          /* Search results */
          <div>
            <p className="text-xs text-gray-400 uppercase tracking-wide mb-3">{searchResults.length} results</p>
            <div className="space-y-2">
              {searchResults.map(item => (
                <button key={item.id} onClick={() => navigate(`/mgmt-supply/items/${item.id}`)}
                  className="w-full bg-white rounded-2xl border border-gray-200 px-4 py-3 flex items-center gap-3 text-left shadow-sm">
                  {item.imageUrl
                    ? <img src={item.imageUrl} className="w-10 h-10 rounded-lg object-cover flex-shrink-0" />
                    : <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0"><Package size={18} className="text-gray-400" /></div>
                  }
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm text-gray-900 truncate">{item.name}</p>
                    <p className="text-xs text-gray-400 mt-0.5">{item.isActive ? 'Active' : 'Inactive'}</p>
                  </div>
                  <ChevronRight size={16} className="text-gray-300 flex-shrink-0" />
                </button>
              ))}
              {searchResults.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-10">No products found for "{search}"</p>
              )}
            </div>
          </div>
        ) : (
          /* Category grid */
          <div>
            <div className="flex items-center justify-between mb-4">
              <p className="text-xs text-gray-400 uppercase tracking-wide">Categories</p>
              <button onClick={() => navigate('/mgmt-supply/items/new')}
                className="flex items-center gap-1.5 text-sm font-semibold text-navy">
                <PlusCircle size={16} />
                Add Product
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {activeCategories.map(cat => (
                <button key={cat.id}
                  onClick={() => navigate(`/mgmt-supply/items?category=${cat.id}`)}
                  className="bg-white rounded-2xl border border-gray-200 p-4 text-left shadow-sm hover:shadow-md transition">
                  <div className="text-2xl mb-2">{cat.iconEmoji || '📦'}</div>
                  <p className="font-semibold text-sm text-gray-900 truncate">{cat.name}</p>
                  <p className="text-xs text-gray-400 mt-0.5">{countForCategory(cat.id)} products</p>
                </button>
              ))}
              {activeCategories.length === 0 && (
                <div className="col-span-2 py-16 text-center">
                  <p className="text-gray-400 text-sm mb-4">No categories yet</p>
                  <button onClick={() => navigate('/mgmt-supply/settings')}
                    className="bg-navy text-white px-5 py-2.5 rounded-xl text-sm font-semibold">
                    Set up categories
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
