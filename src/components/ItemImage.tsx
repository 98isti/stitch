/**
 * ItemImage — catalogue item image with consistent placeholder fallback.
 *
 * Shows the image when imageUrl is set and loads successfully.
 * Falls back to a Package icon placeholder when:
 *   - imageUrl is absent/empty (item has no photo)
 *   - imageUrl fails to load (broken or expired Firebase Storage URL)
 *
 * Photos are optional — this component never substitutes stock images.
 * Size and shape are configurable; defaults match the catalogue list row.
 */

import { useState } from 'react'
import { Package } from 'lucide-react'

interface Props {
  imageUrl?: string | null
  /** Tailwind size class for the container, e.g. "w-10 h-10" */
  size?: string
  /** Tailwind class for the icon size, e.g. "size={16}" numeric */
  iconSize?: number
  /** Additional className on the container */
  className?: string
}

export default function ItemImage({
  imageUrl,
  size = 'w-10 h-10',
  iconSize = 16,
  className = '',
}: Props) {
  const [failed, setFailed] = useState(false)

  const showPlaceholder = !imageUrl || failed

  const containerCls = `${size} rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0 overflow-hidden ${className}`

  if (showPlaceholder) {
    return (
      <div className={containerCls}>
        <Package size={iconSize} className="text-gray-300" />
      </div>
    )
  }

  return (
    <div className={containerCls}>
      <img
        src={imageUrl}
        alt=""
        className="w-full h-full object-cover"
        onError={() => setFailed(true)}
      />
    </div>
  )
}
