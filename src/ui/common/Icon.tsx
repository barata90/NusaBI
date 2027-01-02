import type { SVGProps } from 'react';

/** Ikon garis sederhana (24×24, stroke currentColor). Dekoratif kecuali diberi aria-label. */
const PATHS = {
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  save: 'M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 3v6h8V3M7 21v-7h10v7',
  sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  report: 'M4 20V10M10 20V4M16 20v-8M22 20H2',
  table: 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14',
  model: 'M4 4h6v6H4zM14 14h6v6h-6zM14 4h6v6h-6zM7 10v4h7M17 10v4',
  chevronDown: 'M6 9l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  arrowUp: 'M12 19V5M5 12l7-7 7 7',
  drill: 'M12 4v12M7 11l5 5 5-5M5 20h14',
  drillAll: 'M8 4v10M4 10l4 4 4-4M16 4v10M12 10l4 4 4-4M4 20h16',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5',
  check: 'M5 12l5 5L20 7',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  info: 'M12 8h.01M11 12h1v4h1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff: 'M3 3l18 18M10.6 5.1A10.7 10.7 0 0 1 12 5c6 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s4 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2',
  undo: 'M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
  redo: 'M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  unlock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 7.5-2',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z',
  comment: 'M4 5h16v11H11l-5 4v-4H4z',
  pencil: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  sync: 'M4 12a8 8 0 0 1 14-5.3M20 4v4h-4M20 12a8 8 0 0 1-14 5.3M4 20v-4h4',
  image: 'M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 8h.01',
  file: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6',
  sigma: 'M18 5H6l6 7-6 7h12',
  column: 'M12 3v18M3 12h18',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  hash: 'M5 9h14M5 15h14M10 4 8 20M16 4l-2 16',
  text: 'M5 6h14M12 6v13M9 19h6',
  toggle: 'M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7zM16 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  wand: 'M15 4V2M15 10V8M11 6h2M17 6h2M4 20 14 10M18 13h2M19 12v2',
  arrowLeft: 'M19 12H5M12 5l-7 7 7 7',
  arrowRight: 'M5 12h14M12 5l7 7-7 7',
  arrowDown: 'M12 5v14M5 12l7 7 7-7',
  home: 'M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10',
  gallery: 'M3 4h18v12H3zM3 12l5-4 4 3 3-2 6 4M8 20h8',
  warehouse: 'M3 20V9l9-5 9 5v11M7 20v-8h10v8M7 16h10',
  studio: 'M9 3h6M10 3v6l-5.5 9.2A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.8L14 9V3M7.5 15h9',
  tv: 'M3 5h18v12H3zM8 21h8M12 17v4',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  filterOff: 'M3 4h18l-7 8v6l-4 2v-8zM16 16l5 5M21 16l-5 5',
  palette: 'M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4A4.6 4.6 0 0 0 22 9.8C22 6 17.5 3 12 3zM7.5 12h.01M9 7.5h.01M14 7h.01M17.5 10h.01',
  // Ikon jenis visual
  vCard: 'M4 6h16v12H4zM8 12h8',
  vKpi: 'M4 18l5-6 4 3 7-8M15 7h5v5',
  vBar: 'M4 5h10M4 10h16M4 15h7M4 20h12',
  vColumn: 'M5 20V10M10 20V4M15 20v-7M20 20V8',
  vLine: 'M3 17l5-6 4 4 9-9',
  vArea: 'M3 18l5-7 4 4 9-9v12z',
  vPie: 'M12 3v9h9a9 9 0 1 1-9-9zM15 3.5A9 9 0 0 1 20.5 9H15z',
  vScatter: 'M6 16h.01M10 10h.01M15 14h.01M18 6h.01M8 6h.01M4 20h16M4 4v16',
  vTable: 'M3 5h18v14H3zM3 10h18M3 15h18',
  vMatrix: 'M3 5h18v14H3zM3 10h18M9 5v14M15 5v14',
  vSlicer: 'M4 6h16M4 12h10M4 18h6M18 15l2 2 2-2',
  vButton: 'M3 8h18v8H3zM8 12h8',
  vWaterfall: 'M3 20h18M5 20v-7h3v7M10 13V7h3v6M15 7v6h3V7',
  vFunnel: 'M3 5h18M6 10h12M9 15h6M11 20h2',
  vGauge: 'M4 17a8 8 0 1 1 16 0M12 17l4-5',
  vTreemap: 'M3 4h18v16H3zM12 4v16M12 12h9M3 14h9',
  vText: 'M4 6h16M4 11h16M4 16h10',
  vTimeline: 'M4 5h9M8 10h10M5 15h6M12 20h8',
  vLines: 'M2 12h20M6 12V6M12 12V4M18 12V8M6 12v4M12 12v6M18 12v3',
  vCalendar: 'M3 5h18v15H3zM3 10h18M8 3v4M16 3v4M7 14h.01M12 14h.01M17 14h.01M7 17h.01M12 17h.01',
  vDots: 'M5 5h.01M10 5h.01M15 5h.01M20 5h.01M5 10h.01M10 10h.01M15 10h.01M20 10h.01M5 15h.01M10 15h.01M15 15h.01M20 15h.01M5 20h.01M10 20h.01',
  vProcess: 'M2 10h5v5H2zM10 10h5v5h-5zM18 10h4v5h-4zM7 12.5h3M15 12.5h3M4.5 10c0-6 15-6 15.5 0M12.5 15c0 5-8 5-8 0',
  vWalk: 'M4 3v18M4 6h15M9 11h6M12 16h5M4 20h13',
  vPyramid: 'M12 3v18M11 6H7M13 6h3M11 11H3M13 11h8M11 16H6M13 16h5',
  vFlow: 'M3 4v6M3 14v6M21 4v9M21 17v3M3 7c9 0 9 1 18 1M3 17c9 0 9-6 18-6M3 19c9 0 9 0 18 0',
  vBoard: 'M3 4h5v5H3zM10 4h5v5h-5zM17 4h4v5h-4zM3 11h5v4H3zM10 11h5v4h-5zM17 11h4v4h-4zM3 17h5v3H3zM10 17h5v3h-5z',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14',
  play: 'M7 5l11 7-11 7z',
  shield: 'M12 3l7 3v5c0 4.6-2.9 8.2-7 10-4.1-1.8-7-5.4-7-10V6zM9 12l2 2 4-4',
  vCompare: 'M3 8h18M3 16h18M7 5v6M15 5v6M10 13v6M19 13v6M11 8h.01M14.5 16h.01',
  vDrivers: 'M12 3v18M12 6h8M12 11h5M12 16H5M12 20H8',
  vBreakdown: 'M3 12h4M7 5v14M7 5h4M7 12h4M7 19h4M11 3h9v4h-9zM11 10h6v4h-6zM11 17h4v4h-4z',
  vGroups: 'M7 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM17 6a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM12 14a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
  vCohort: 'M3 4h18v4H3zM3 8h15v4H3zM3 12h11v4H3zM3 16h7v4H3zM7 4v16M11 4v12M15 4v8',
  vMultiples: 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8zM4.5 9l2-3 2 1.5L10 5M14.5 6l2 2 3-3M4.5 16l2.5 3 3-1M14.5 19l2-3 3 1',
  vParameter: 'M3 12h18M14 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM3 5h.01M21 5h.01M3 19h.01M21 19h.01',
  vSensitivity: 'M12 3v18M4 6h16M7 12h10M10 18h4',
  vReading: 'M4 5h16M4 10h16M4 15h9M16 14l1.2 2.8L20 18l-2.8 1.2L16 22l-1.2-2.8L12 18l2.8-1.2z',
  vChanges: 'M4 7h7M4 12h7M4 17h7M14 12h6M17 9l3 3-3 3',
  vHeatmap: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18M6 6h.01M12 12h.01M18 18h.01',
  vMap: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  // Sub-fase 3A: visual Insight (bintang empat sudut) dan penanda kartu insight.
  vInsight: 'M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9zM18 15l.8 2.2 2.2.8-2.2.8L18 21l-.8-2.2-2.2-.8 2.2-.8z',
  triangleUp: 'M12 5l8 14H4z',
  triangleDown: 'M12 19L4 5h16z',
  minus: 'M5 12h14',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={rest['aria-label'] ? undefined : true}
      focusable="false"
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
