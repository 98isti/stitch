import { useNavigate } from 'react-router-dom'
import { ChevronRight, Tag, Sliders, Ruler } from 'lucide-react'

export default function SupplySettingsPage() {
  const navigate = useNavigate()
  const sections = [
    { label: 'Categories', icon: <Tag size={18} />, desc: 'Manage categories and subcategories', path: '/mgmt-supply/categories' },
    { label: 'Attributes', icon: <Sliders size={18} />, desc: 'Define product attributes and options', path: '/mgmt-supply/attributes' },
    { label: 'Quantity Units', icon: <Ruler size={18} />, desc: 'Configure quantity units (cones, packs, metres…)', path: '/mgmt-supply/units' },
  ]
  return (
    <div className="h-full flex flex-col bg-gray-50">
      <div className="bg-white border-b border-gray-200 px-5 pt-14 pb-4 flex-shrink-0">
        <button onClick={() => navigate('/mgmt-supply')} className="text-sm text-navy mb-3">← Back</button>
        <h1 className="text-xl font-bold text-gray-900">Catalogue Settings</h1>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-3">
        {sections.map(s => (
          <button key={s.path} onClick={() => navigate(s.path)}
            className="w-full bg-white rounded-2xl border border-gray-200 px-4 py-4 flex items-center gap-4 shadow-sm hover:shadow-md transition text-left">
            <div className="w-10 h-10 bg-gray-100 rounded-xl flex items-center justify-center text-gray-600 flex-shrink-0">{s.icon}</div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-sm text-gray-900">{s.label}</p>
              <p className="text-xs text-gray-400 mt-0.5">{s.desc}</p>
            </div>
            <ChevronRight size={16} className="text-gray-300 flex-shrink-0" />
          </button>
        ))}
      </div>
    </div>
  )
}
