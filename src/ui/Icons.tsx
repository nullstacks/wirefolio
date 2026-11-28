import type { ReactNode } from 'react';

export type IconName =
  | 'record' | 'stop' | 'reload' | 'clear' | 'rules' | 'sliders' | 'popout' | 'search'
  | 'close' | 'copy' | 'back' | 'download' | 'help' | 'play' | 'block' | 'pause' | 'pin';

const P: Record<IconName, ReactNode> = {
  record: <circle cx="12" cy="12" r="6.5" fill="currentColor" stroke="none" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" />,
  reload: <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4.2h-4.2" />,
  clear: (
    <>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M6.7 6.7l10.6 10.6" />
    </>
  ),
  rules: <path d="M6 8h12l-3.2-3.2M18 16H6l3.2 3.2" />,
  sliders: (
    <>
      <path d="M4 8h8.5M17.5 8H20M4 16h2.5M11.5 16H20" />
      <circle cx="15" cy="8" r="2.5" />
      <circle cx="9" cy="16" r="2.5" />
    </>
  ),
  popout: <path d="M14 4.5h5.5V10M19.5 4.5L11 13M17.5 14v4.5a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1H11" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="M20 20l-4.4-4.4" />
    </>
  ),
  close: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </>
  ),
  back: <path d="M19 12H5.5M11.5 6l-6 6 6 6" />,
  download: <path d="M12 4.5v10M7.5 10.5l4.5 4.5 4.5-4.5M5 19.5h14" />,
  help: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M9.6 9.6a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1.1.8-1.1 1.6M12 16.6v.1" />
    </>
  ),
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />,
  block: (
    <>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M6.7 6.7l10.6 10.6" />
    </>
  ),
  pin: <path d="m16 3 5 5-3 1-3 3v4l-2 2-7-7 2-2h4l3-3 1-3ZM9.5 14.5 4 20" />,
  pause: (
    <>
      <rect x="7" y="5.5" width="3.4" height="13" rx="1" fill="currentColor" stroke="none" />
      <rect x="13.6" y="5.5" width="3.4" height="13" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
};

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {P[name]}
    </svg>
  );
}
