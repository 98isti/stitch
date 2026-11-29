import { Bell } from 'lucide-react'

interface Props {
  unread: number
  onClick: () => void
  size?: 'sm' | 'md'
}

export default function NotificationBell({ unread, onClick, size = 'md' }: Props) {
  const iconSize = size === 'sm' ? 18 : 22
  return (
    <button onClick={onClick} className="relative p-2 rounded-xl hover:bg-gray-100 transition" aria-label="Notifications">
      <Bell size={iconSize} className="text-gray-600" />
      {unread > 0 && (
        <span className="absolute top-1 right-1 min-w-[16px] h-4 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center px-1 leading-none">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  )
}
