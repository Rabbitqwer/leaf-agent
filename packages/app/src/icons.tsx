import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

/**
 * Icons follow one filled, duotone system: 100% currentColor for the symbol and
 * a 38% tone layer (40% in dark themes) for its base. Shapes are separated by
 * transparent gaps instead of strokes.
 */
function Icon({ size = 20, children, ...props }: IconProps) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true" {...props}>
    {children}
  </svg>
}

export const MenuIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3" y="3.6" width="18" height="16.8" rx="5" />
  <rect fill="currentColor" x="5.9" y="6.4" width="2.8" height="11.2" rx="1.4" />
  <rect fill="currentColor" x="10.4" y="6.4" width="7.7" height="2.4" rx="1.2" />
  <rect fill="currentColor" x="10.4" y="10.8" width="5.7" height="2.4" rx="1.2" />
</Icon>

export const CloseIcon = (p: IconProps) => <Icon {...p}>
  <rect fill="currentColor" x="4.2" y="10.7" width="15.6" height="2.6" rx="1.3" transform="rotate(45 12 12)" />
  <rect fill="currentColor" x="4.2" y="10.7" width="15.6" height="2.6" rx="1.3" transform="rotate(-45 12 12)" />
</Icon>

export const ChevronRightIcon = (p: IconProps) => <Icon {...p}>
  <path fill="currentColor" d="M9.1 4.7a1.6 1.6 0 0 1 2.3 0l6.3 6.3a1.6 1.6 0 0 1 0 2.3l-6.3 6.3a1.6 1.6 0 0 1-2.3-2.3l5.6-5.6-5.6-5.6a1.6 1.6 0 0 1 0-2.4Z" />
</Icon>

export const ChevronLeftIcon = (p: IconProps) => <Icon {...p}>
  <g transform="translate(24 0) scale(-1 1)">
    <path fill="currentColor" d="M9.1 4.7a1.6 1.6 0 0 1 2.3 0l6.3 6.3a1.6 1.6 0 0 1 0 2.3l-6.3 6.3a1.6 1.6 0 0 1-2.3-2.3l5.6-5.6-5.6-5.6a1.6 1.6 0 0 1 0-2.4Z" />
  </g>
</Icon>

export const AllNotesIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3.4" y="3.4" width="17.2" height="17.2" rx="4.6" />
  <rect fill="currentColor" x="6.6" y="7.1" width="8" height="2.4" rx="1.2" />
  <rect fill="currentColor" x="6.6" y="10.8" width="10.8" height="2.4" rx="1.2" />
  <rect fill="currentColor" x="6.6" y="14.5" width="6.2" height="2.4" rx="1.2" />
</Icon>

// Bottom navigation: a page-shaped note glyph and a landscape photo glyph.
export const NotesTabIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3.2" y="3.4" width="17.6" height="17.2" rx="5" />
  <path fill="currentColor" fillRule="evenodd"
    d="M7.5 5.9h5.3l4.1 4.1v7.8a1.9 1.9 0 0 1-1.9 1.9H7.5a1.9 1.9 0 0 1-1.9-1.9V7.8a1.9 1.9 0 0 1 1.9-1.9Zm1.5 5.5a.95.95 0 0 0 0 1.9h5.6a.95.95 0 0 0 0-1.9H9Zm0 3.2a.95.95 0 0 0 0 1.9h3.7a.95.95 0 0 0 0-1.9H9Z" />
</Icon>

export const PhotosTabIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3.2" y="3.4" width="17.6" height="17.2" rx="5" />
  <circle fill="currentColor" cx="9" cy="9.3" r="1.9" />
  <path fill="currentColor"
    d="M5.4 16.9l3.4-4.4a1.6 1.6 0 0 1 2.5 0l1.5 2 1.6-2a1.6 1.6 0 0 1 2.5 0l2.2 2.8v.9a1.8 1.8 0 0 1-1.8 1.8H7.2a1.8 1.8 0 0 1-1.8-1.8v-.3Z" />
</Icon>

export const HeartIcon = ({ filled = false, ...p }: IconProps & { filled?: boolean }) => <Icon {...p}>
  {filled
    ? <path fill="currentColor"
      d="M12 20.4c-.3 0-.6-.1-.8-.3C7.9 17.4 3.5 13.9 3.5 9.5c0-2.8 2.1-4.9 4.7-4.9 1.6 0 3 .8 3.8 2 .8-1.2 2.2-2 3.8-2 2.6 0 4.7 2.1 4.7 4.9 0 4.4-4.4 7.9-7.7 10.6-.2.2-.5.3-.8.3Z" />
    : <path fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
      d="M12 20.4c-.3 0-.6-.1-.8-.3C7.9 17.4 3.5 13.9 3.5 9.5c0-2.8 2.1-4.9 4.7-4.9 1.6 0 3 .8 3.8 2 .8-1.2 2.2-2 3.8-2 2.6 0 4.7 2.1 4.7 4.9 0 4.4-4.4 7.9-7.7 10.6-.2.2-.5.3-.8.3Z" />}
</Icon>

export const FolderIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone"
    d="M2.8 8.4a3.6 3.6 0 0 1 3.6-3.6h3.1c1 0 2 .4 2.7 1.2l1.1 1.3h4.9a3.6 3.6 0 0 1 3.6 3.6v6.3a3.6 3.6 0 0 1-3.6 3.6H6.4a3.6 3.6 0 0 1-3.6-3.6V8.4Z" />
  <path fill="currentColor" d="M6.4 6.1h3.1c.8 0 1.6.3 2.2.9l.9 1H6.4a1.3 1.3 0 0 1 0-1.9Z" />
</Icon>

export const FolderPlusIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone"
    d="M2.8 8.4a3.6 3.6 0 0 1 3.6-3.6h3.1c1 0 2 .4 2.7 1.2l1.1 1.3h4.9a3.6 3.6 0 0 1 3.6 3.6v6.3a3.6 3.6 0 0 1-3.6 3.6H6.4a3.6 3.6 0 0 1-3.6-3.6V8.4Z" />
  <rect fill="currentColor" x="10.1" y="9.7" width="3.8" height="9.4" rx="1.5" />
  <rect fill="currentColor" x="7.3" y="12.5" width="9.4" height="3.8" rx="1.5" />
</Icon>

export const FilePlusIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone"
    d="M13.4 3.2H7.8A3.8 3.8 0 0 0 4 7v10a3.8 3.8 0 0 0 3.8 3.8h8.4A3.8 3.8 0 0 0 20 17V9.4l-6.6-6.2Z" />
  <path fill="currentColor" d="M13.4 3.2v5c0 .8.7 1.5 1.5 1.5H20l-6.6-6.5Z" />
  <rect fill="currentColor" x="10.5" y="12" width="3" height="6.4" rx="1.2" />
  <rect fill="currentColor" x="8.8" y="13.7" width="6.4" height="3" rx="1.2" />
</Icon>

export const SettingsIcon = (p: IconProps) => <Icon {...p}>
  <g className="icon-tone">
    {[0, 45, 90, 135].map(angle => <rect key={angle} x="10.7" y="1.8" width="2.6" height="20.4" rx="1.3" transform={`rotate(${angle} 12 12)`} />)}
  </g>
  <path fill="currentColor" fillRule="evenodd"
    d="M12 5.4a6.6 6.6 0 1 0 0 13.2 6.6 6.6 0 0 0 0-13.2Zm0 4a2.6 2.6 0 1 1 0 5.2 2.6 2.6 0 0 1 0-5.2Z" />
</Icon>

export const MoreIcon = (p: IconProps) => <Icon {...p}>
  <circle fill="currentColor" cx="5.4" cy="12" r="1.5" />
  <circle fill="currentColor" cx="12" cy="12" r="1.5" />
  <circle fill="currentColor" cx="18.6" cy="12" r="1.5" />
</Icon>

export const PencilIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone"
    d="M15.1 4.5a3.1 3.1 0 0 1 4.4 4.4l-8.8 8.8-4.9 1.3a1 1 0 0 1-1.2-1.2l1.3-4.9 8.9-8.4Z" />
  <circle fill="currentColor" cx="18.2" cy="5.8" r="2.1" />
  <path fill="currentColor" d="M5.1 18.9l.4-1.8 1.4 1.4-1.8.4Z" />
</Icon>

export const EyeIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone"
    d="M12 5.8c-5.9 0-9.4 6.2-9.4 6.2s3.5 6.2 9.4 6.2 9.4-6.2 9.4-6.2S17.9 5.8 12 5.8Z" />
  <circle fill="currentColor" cx="12" cy="12" r="3.2" />
</Icon>

export const MoveIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone"
    d="M2.8 8.4a3.6 3.6 0 0 1 3.6-3.6h3.1c1 0 2 .4 2.7 1.2l1.1 1.3h3.7a3.6 3.6 0 0 1 3.6 3.6v6.3a3.6 3.6 0 0 1-3.6 3.6H6.4a3.6 3.6 0 0 1-3.6-3.6V8.4Z" />
  <path fill="currentColor"
    d="M12.2 10.6h5.3l-1.6-1.6a1.2 1.2 0 0 1 1.7-1.7l3.1 3.1a1.2 1.2 0 0 1 0 1.7l-3.1 3.1a1.2 1.2 0 0 1-1.7-1.7l1.6-1.6h-5.3a1.2 1.2 0 0 1 0-2.3Z" />
</Icon>

export const CopyIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="8.2" y="3.2" width="12" height="14" rx="3.6" />
  <path fill="currentColor"
    d="M5.9 7.1A3.7 3.7 0 0 0 2.2 10.8v7.5a3.7 3.7 0 0 0 3.7 3.7h7.5a3.7 3.7 0 0 0 3.7-3.7v-1.8H9.6a3.7 3.7 0 0 1-3.7-3.7V7.1Z" />
</Icon>

export const MergeIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="2.8" y="3.2" width="7.4" height="8.4" rx="2.6" />
  <rect className="icon-tone" x="2.8" y="12.4" width="7.4" height="8.4" rx="2.6" />
  <rect fill="currentColor" x="13.2" y="7.4" width="8" height="9.2" rx="3" />
  <rect fill="currentColor" x="8.6" y="6.2" width="6.6" height="2.2" rx="1.1" transform="rotate(23 11.9 7.3)" />
  <rect fill="currentColor" x="8.6" y="15.6" width="6.6" height="2.2" rx="1.1" transform="rotate(-23 11.9 16.7)" />
</Icon>

export const HistoryIcon = (p: IconProps) => <Icon {...p}>
  <circle className="icon-tone" cx="12" cy="12" r="9" />
  <path fill="currentColor" fillRule="evenodd"
    d="M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8Zm0 2.6a5.8 5.8 0 1 1 0 11.6 5.8 5.8 0 0 1 0-11.6Z" />
  <rect fill="currentColor" x="11.1" y="7.2" width="1.8" height="5.4" rx=".9" />
  <rect fill="currentColor" x="11.8" y="11.2" width="4.2" height="1.8" rx=".9" />
</Icon>

export const ShareIcon = (p: IconProps) => <Icon {...p}>
  <circle fill="currentColor" cx="6" cy="12" r="2.6" />
  <circle className="icon-tone" cx="18" cy="5.6" r="2.6" />
  <circle className="icon-tone" cx="18" cy="18.4" r="2.6" />
  <rect fill="currentColor" x="7.2" y="10.1" width="9" height="1.9" rx=".95" transform="rotate(-27 12 11)" />
  <rect fill="currentColor" x="7.2" y="12" width="9" height="1.9" rx=".95" transform="rotate(27 12 13)" />
</Icon>

export const DownloadIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3.6" y="16.4" width="16.8" height="4.4" rx="2.2" />
  <path fill="currentColor"
    d="M12 14.6c-.3 0-.6-.1-.9-.4l-3.7-3.6a1.2 1.2 0 0 1 1.6-1.7l1.8 1.7V3.9a1.2 1.2 0 0 1 2.4 0v6.7l1.8-1.7a1.2 1.2 0 0 1 1.6 1.7l-3.7 3.6c-.3.3-.6.4-.9.4Z" />
</Icon>

export const ImageIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3.2" y="4.2" width="17.6" height="15.6" rx="4.6" />
  <circle fill="currentColor" cx="8.7" cy="9.4" r="1.9" />
  <path fill="currentColor"
    d="M4.8 17.8l4-4.3a2.5 2.5 0 0 1 3.7 0l1.6 1.7 1.6-1.7a2.5 2.5 0 0 1 3.7 0l2.9 3.1v.8a1.8 1.8 0 0 1-1.8 1.8H6.6a1.8 1.8 0 0 1-1.8-1.8v-.6Z" />
</Icon>

export const FileTextIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone"
    d="M13.4 3.2H7.8A3.8 3.8 0 0 0 4 7v10a3.8 3.8 0 0 0 3.8 3.8h8.4A3.8 3.8 0 0 0 20 17V9.4l-6.6-6.2Z" />
  <path fill="currentColor" d="M13.4 3.2v5c0 .8.7 1.5 1.5 1.5H20l-6.6-6.5Z" />
  <rect fill="currentColor" x="7.4" y="11.6" width="9.2" height="2.2" rx="1.1" />
  <rect fill="currentColor" x="7.4" y="15.2" width="6.4" height="2.2" rx="1.1" />
</Icon>

export const TrashIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="5.2" y="6.6" width="13.6" height="14" rx="3.6" />
  <rect fill="currentColor" x="3.8" y="4" width="16.4" height="2.4" rx="1.2" />
  <rect fill="currentColor" x="9.2" y="2.4" width="5.6" height="2.2" rx="1.1" />
  <rect fill="currentColor" x="9" y="9.4" width="1.8" height="8" rx=".9" />
  <rect fill="currentColor" x="13.2" y="9.4" width="1.8" height="8" rx=".9" />
</Icon>

export const PlusIcon = (p: IconProps) => <Icon {...p}>
  <rect fill="currentColor" x="10.2" y="3.4" width="3.6" height="17.2" rx="1.8" />
  <rect fill="currentColor" x="3.4" y="10.2" width="17.2" height="3.6" rx="1.8" />
</Icon>

export const SearchIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone" fillRule="evenodd"
    d="M10.6 3.3a7.3 7.3 0 1 0 0 14.6 7.3 7.3 0 0 0 0-14.6Zm0 2.6a4.7 4.7 0 1 1 0 9.4 4.7 4.7 0 0 1 0-9.4Z" />
  <rect fill="currentColor" x="14.5" y="16.7" width="7.2" height="2.8" rx="1.4" transform="rotate(45 18.1 18.1)" />
</Icon>

export const CheckIcon = (p: IconProps) => <Icon {...p}>
  <path fill="currentColor"
    d="M4.4 12.7a1.6 1.6 0 0 1 2.3 0l3 3 7.4-7.4a1.6 1.6 0 0 1 2.3 2.3l-8.6 8.6a1.6 1.6 0 0 1-2.3 0l-4.1-4.2a1.6 1.6 0 0 1 0-2.3Z" />
</Icon>

export const ChecklistIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3.4" y="3.4" width="17.2" height="17.2" rx="4.6" />
  <path fill="currentColor" d="M6.1 12.3l1.4 1.4 2.5-2.5 1.4 1.4-3.9 3.9-2.8-2.8 1.4-1.4Z" />
  <rect fill="currentColor" x="12.4" y="7" width="5.6" height="2.2" rx="1.1" />
  <rect fill="currentColor" x="12.4" y="12.2" width="5.6" height="2.2" rx="1.1" />
  <rect fill="currentColor" x="7" y="7" width="3.2" height="2.2" rx="1.1" />
</Icon>

export const WorkspaceIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone" d="M12 3.2 20.4 7.8v8.4L12 20.8 3.6 16.2V7.8L12 3.2Z" />
  <path fill="currentColor" d="M12 3.2 20.4 7.8 12 12.4 3.6 7.8 12 3.2Z" />
  <path fill="currentColor" d="M11.2 12.4v8.4l-7.6-4.2V8.2l7.6 4.2Z" />
</Icon>

export const SwitchIcon = (p: IconProps) => <Icon {...p}>
  <rect fill="currentColor" x="3.4" y="6.6" width="12.4" height="2.2" rx="1.1" />
  <path fill="currentColor"
    d="M15.8 3.4a1.3 1.3 0 0 1 1.9 0l4.4 4.2a1.3 1.3 0 0 1 0 1.9l-4.4 4.2a1.3 1.3 0 0 1-1.9-1.8l2.2-2.1H15.8a1.1 1.1 0 0 1 0-2.2h2.2l-2.2-2.1a1.3 1.3 0 0 1 0-2.1Z" />
  <rect fill="currentColor" x="8.2" y="15.2" width="12.4" height="2.2" rx="1.1" />
  <path fill="currentColor"
    d="M8.2 12a1.3 1.3 0 0 1 1.9 1.8l-2.2 2.1h2.2a1.1 1.1 0 0 1 0 2.2H7.9l2.2 2.1a1.3 1.3 0 0 1-1.9 1.8L3.8 17.8a1.3 1.3 0 0 1 0-1.9L8.2 12Z" />
</Icon>

export const SortIcon = (p: IconProps) => <Icon {...p}>
  <rect fill="currentColor" x="4.2" y="5.4" width="15.6" height="2.6" rx="1.3" />
  <rect fill="currentColor" x="7.2" y="10.7" width="9.6" height="2.6" rx="1.3" />
  <rect fill="currentColor" x="10.2" y="16" width="3.6" height="2.6" rx="1.3" />
</Icon>

export const PluginIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="2.2" y="2.2" width="19.6" height="19.6" rx="5.4" />
  <g transform="translate(12 12) scale(.84) translate(-12 -12)">
    <path fill="currentColor"
      d="M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5A2.5 2.5 0 0 0 10.5 1 2.5 2.5 0 0 0 8 3.5V5H4a2 2 0 0 0-2 2v3.8h1.5a2.7 2.7 0 0 1 0 5.4H2V20a2 2 0 0 0 2 2h3.8v-1.5a2.7 2.7 0 0 1 5.4 0V22H17a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5Z" />
  </g>
</Icon>

export const GatewayIcon = (p: IconProps) => <Icon {...p}>
  <circle className="icon-tone" cx="12" cy="12" r="9" />
  <circle fill="currentColor" cx="12" cy="12" r="2.3" />
  <circle fill="currentColor" cx="12" cy="4.4" r="1.6" />
  <circle fill="currentColor" cx="5.2" cy="18.2" r="1.6" />
  <circle fill="currentColor" cx="18.8" cy="18.2" r="1.6" />
  <path fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"
    d="M12 6v3.7M10.2 13.6l-3.2 3M13.8 13.6l3.2 3" />
</Icon>

export const PlayIcon = (p: IconProps) => <Icon {...p}>
  <circle className="icon-tone" cx="12" cy="12" r="9" />
  <path fill="currentColor"
    d="M9.8 7.7c0-.8.9-1.3 1.6-.9l6.2 4.3c.6.4.6 1.4 0 1.8l-6.2 4.3c-.7.4-1.6-.1-1.6-.9V7.7Z" />
</Icon>

export const PaletteIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone"
    d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.7 1.8-1.6 0-.8-.7-1.5-.7-2.4 0-1.1.9-1.9 2-1.9h1.5A4.4 4.4 0 0 0 21 10.7C21 6.4 17 3 12 3Z" />
  <circle fill="currentColor" cx="7.6" cy="9.6" r="1.5" />
  <circle fill="currentColor" cx="11.2" cy="7.2" r="1.5" />
  <circle fill="currentColor" cx="15.4" cy="8.2" r="1.5" />
  <circle fill="currentColor" cx="17.2" cy="12" r="1.5" />
</Icon>

export const ShieldIcon = (p: IconProps) => <Icon {...p}>
  <path className="icon-tone"
    d="M12 2.8 19.2 5.9v6.2c0 4.3-3 7.2-7.2 8.6-4.2-1.4-7.2-4.3-7.2-8.6V5.9L12 2.8Z" />
  <circle fill="currentColor" cx="12" cy="10.2" r="2.6" />
  <rect fill="currentColor" x="10.9" y="11.5" width="2.2" height="4.2" rx="1.1" />
</Icon>

export const MicIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3.4" y="3.4" width="17.2" height="17.2" rx="5" />
  <rect fill="currentColor" x="9.4" y="5.2" width="5.2" height="8.6" rx="2.6" />
  <path fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" d="M6.9 11.1a5.1 5.1 0 0 0 10.2 0M12 16.4v2.5" />
</Icon>

export const BrushIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3.4" y="3.4" width="17.2" height="17.2" rx="5" />
  <path fill="currentColor"
    d="M15.9 5.6a2 2 0 0 1 2.8 0l.1.1a2 2 0 0 1 0 2.8l-5.2 5.2-2.9-2.9 5.2-5.2Z" />
  <path fill="currentColor"
    d="M9.3 11.7l3.1 3.1c-.5 1.3-1.7 2.3-3.8 2.7-1 .2-1.6.9-1.9 1.9-.2.8-1 1.3-1.8 1.1-.9-.2-1.4-.9-1.5-1.8-.2-1.9.4-3.9 1.7-5 1-1 2.6-1.6 4.2-2Z" />
</Icon>

export const TextStyleIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3.4" y="3.4" width="17.2" height="17.2" rx="5" />
  <text x="7.4" y="16.6" textAnchor="middle" fontSize="10.5" fontWeight="750"
    fontFamily="Manrope, 'Noto Sans SC', system-ui, sans-serif" fill="currentColor">A</text>
  <text x="15.6" y="17.2" textAnchor="middle" fontSize="8" fontWeight="650"
    fontFamily="Manrope, 'Noto Sans SC', system-ui, sans-serif" fill="currentColor" opacity=".75">a</text>
</Icon>

export const EraserIcon = (p: IconProps) => <Icon {...p}>
  <rect className="icon-tone" x="3.4" y="3.4" width="17.2" height="17.2" rx="5" />
  <path fill="currentColor"
    d="M13.2 5.9a1.7 1.7 0 0 1 2.4 0l2.5 2.5a1.7 1.7 0 0 1 0 2.4l-6.4 6.4H8.2l-2.6-2.6a1.7 1.7 0 0 1 0-2.4l7.6-6.3Z" />
  <rect fill="currentColor" x="6" y="17.4" width="12" height="2.2" rx="1.1" />
</Icon>

export const UndoIcon = (p: IconProps) => <Icon {...p}>
  <path fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" d="M9 5 4 10l5 5M4 10h9.5a5.5 5.5 0 0 1 0 11" />
</Icon>
