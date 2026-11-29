import { useState, useRef } from 'react'
import { Camera, X, Check } from 'lucide-react'

interface Props {
  onAdd: (name: string, quantity: number, notes?: string, photoDataUrl?: string) => void
  onClose: () => void
}

export default function WishListCustomSheet({ onAdd, onClose }: Props) {
  const [name, setName] = useState('')
  const [quantity, setQuantity] = useState(1)
  const [notes, setNotes] = useState('')
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>()
  const fileRef = useRef<HTMLInputElement>(null)

  async function handlePhoto(file: File) {
    const reader = new FileReader()
    reader.onload = e => setPhotoDataUrl(e.target?.result as string)
    reader.readAsDataURL(file)
  }

  function handleAdd() {
    if (!name.trim() || quantity <= 0) return
    onAdd(name.trim(), quantity, notes || undefined, photoDataUrl)
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl px-5 pt-5 pb-12">
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-bold text-gray-900 text-lg">Custom Request</h2>
          <button onClick={onClose} className="p-2 text-gray-400"><X size={20} /></button>
        </div>

        <div className="mb-4">
          <label className="text-xs text-gray-500 mb-1 block">What do you need? *</label>
          <input value={name} onChange={e => setName(e.target.value)}
            placeholder="e.g. Black elastic 25mm wide"
            autoFocus
            className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
        </div>

        <div className="mb-4">
          <label className="text-xs text-gray-500 mb-1 block">Quantity</label>
          <div className="flex items-center gap-3">
            <div className="flex items-center border border-gray-200 rounded-xl overflow-hidden">
              <button onClick={() => setQuantity(q => Math.max(1, q - 1))}
                className="px-4 py-3 text-gray-400 hover:bg-gray-50 font-bold text-xl leading-none">−</button>
              <input type="number" value={quantity} min={1}
                onChange={e => setQuantity(parseInt(e.target.value) || 1)}
                className="w-20 text-center font-bold text-lg text-gray-900 py-3 border-x border-gray-200 outline-none" />
              <button onClick={() => setQuantity(q => q + 1)}
                className="px-4 py-3 text-gray-400 hover:bg-gray-50 font-bold text-xl leading-none">+</button>
            </div>
          </div>
        </div>

        <div className="mb-4">
          <label className="text-xs text-gray-500 mb-1 block">Notes (optional)</label>
          <textarea value={notes} onChange={e => setNotes(e.target.value)}
            placeholder="Colour, size, brand, any other details…"
            rows={2}
            className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20 resize-none" />
        </div>

        <div className="mb-6">
          <label className="text-xs text-gray-500 mb-2 block">Photo (optional)</label>
          {photoDataUrl ? (
            <div className="relative w-24 h-24">
              <img src={photoDataUrl} className="w-24 h-24 rounded-xl object-cover border border-gray-200" />
              <button onClick={() => setPhotoDataUrl(undefined)}
                className="absolute -top-2 -right-2 bg-white border border-gray-200 rounded-full p-1 shadow-sm">
                <X size={12} className="text-gray-500" />
              </button>
            </div>
          ) : (
            <button onClick={() => fileRef.current?.click()}
              className="flex items-center gap-2 border border-dashed border-gray-300 rounded-xl px-4 py-3 text-sm text-gray-400 hover:border-navy hover:text-navy transition">
              <Camera size={16} /> Add photo
            </button>
          )}
          <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) handlePhoto(f) }} />
        </div>

        <button onClick={handleAdd} disabled={!name.trim() || quantity <= 0}
          className="w-full bg-navy text-white py-4 rounded-2xl font-bold text-base disabled:opacity-40 flex items-center justify-center gap-2">
          <Check size={18} /> Add to Wish List
        </button>
      </div>
    </div>
  )
}
