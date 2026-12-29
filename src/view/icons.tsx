/** Our own icons, drawn on a 20 grid. Plain markup, because the editor draws some outside React. */
const ICONS = {
  doc: '<path d="M5 2.8h6.4L15 6.4v10.8H5zM11.2 3v3.6h3.6"/>',
  sun: '<circle cx="10" cy="10" r="3.2"/><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7 6 6M14 14l1.3 1.3M15.3 4.7 14 6M6 14l-1.3 1.3"/>',
  moon: '<path d="M16.500 11.800A6.800 6.800 0 0 1 8.200 3.500a6.800 6.800 0 1 0 8.300 8.300z"/>',
  auto: '<path d="M8 4.500 9.300 8.700 13.500 10l-4.200 1.300L8 15.500l-1.300-4.200L2.500 10l4.200-1.300zM15 3v3.600M13.200 4.800h3.600M15.500 14v2.800M14.100 15.400h2.800"/>',
  minus: '<path d="M4.500 10h11"/>',
  palette: '<path d="M10 3a7 7 0 1 0 0 14c1.200 0 1.600-.900 1.200-1.800-.500-1.200.200-2.200 1.500-2.200H15a2 2 0 0 0 2-2.200C16.700 6.300 13.700 3 10 3z"/><g class="f"><circle cx="6.600" cy="9.800" r="1.100"/><circle cx="8.600" cy="6.500" r="1.100"/><circle cx="12.300" cy="6.700" r="1.100"/></g>',
  book: '<path d="M3.5 4.6c2.2-.9 4.6-.7 6.5.7 1.9-1.4 4.3-1.6 6.5-.7v10.8c-2.2-.9-4.6-.7-6.5.7-1.9-1.4-4.3-1.6-6.5-.7zM10 5.3v10.8"/>',
  list: '<path d="m3.2 5.8 1.4 1.4L7 4.4M10 6h7M3.2 13.6 4.6 15 7 12.2M10 13.8h7"/>',
  box: '<path d="M3.5 6.6 10 3.2l6.5 3.4v6.8L10 16.8l-6.5-3.4zM3.5 6.6 10 10l6.5-3.4M10 10v6.8"/>',
  table: '<rect x="3" y="4" width="14" height="12" rx="1.4"/><path d="M3 8h14M3 12h14M8 8v8"/>',
  truck: '<path d="M4.2 13.8H2.6V5h8.8v8.8H7.8M11.4 8h3.3l2.7 3v2.8h-1.2M12.6 13.8h-1.2"/><circle cx="6" cy="14" r="1.7"/><circle cx="14.4" cy="14" r="1.7"/>',
  mark: '<path d="M5.5 3h9v14L10 13.6 5.5 17z"/>',
  pencil: '<path d="m3.8 16.2.8-3.5 8.9-8.9 2.7 2.7-8.9 8.9zM11.6 5.7l2.7 2.7"/>',
  cal: '<rect x="3" y="4.4" width="14" height="12.4" rx="1.4"/><path d="M3 8.4h14M7 2.8v3M13 2.8v3"/>',
  person: '<circle cx="10" cy="6.8" r="3"/><path d="M4 16.8c.6-3.2 3-5 6-5s5.400 1.800 6 5"/>',
  home: '<path d="M3.2 9.200 10 3.400l6.800 5.800M5 8v8.600h10V8"/>',
  search: '<circle cx="9" cy="9" r="5.200"/><path d="m12.900 12.900 3.900 3.900"/>',
  plus: '<path d="M10 4.500v11M4.500 10h11"/>',
  compose: '<path d="M10.500 4H4v12h12V9.500M8 12l.5-2.200 7-7L17.200 4.500l-7 7z"/>',
  dots: '<g class="f"><circle cx="4.800" cy="10" r="1.400"/><circle cx="10" cy="10" r="1.400"/><circle cx="15.200" cy="10" r="1.400"/></g>',
  grip: '<g class="f"><circle cx="7.500" cy="5" r="1.300"/><circle cx="12.500" cy="5" r="1.300"/><circle cx="7.500" cy="10" r="1.300"/><circle cx="12.500" cy="10" r="1.300"/><circle cx="7.500" cy="15" r="1.300"/><circle cx="12.500" cy="15" r="1.300"/></g>',
  right: '<path d="m7.500 4.500 5.500 5.500-5.500 5.500"/>',
  left: '<path d="M12.500 4.500 7 10l5.500 5.500"/>',
  down: '<path d="m4.500 7.500 5.500 5.500 5.500-5.500"/>',
  side: '<rect x="3" y="4" width="14" height="12" rx="1.600"/><path d="M8 4v12"/>',
  star: '<path d="m10 3 2.100 4.500 4.900.600-3.600 3.400.9 4.900L10 14l-4.300 2.400.9-4.900L3 8.100l4.900-.600z"/>',
  trash: '<path d="M3.800 5.800h12.400M7.600 5.800V3.500h4.800v2.300M5.200 5.800l.800 10.900h8l.800-10.900M8.400 9v4.500M11.600 9v4.500"/>',
  folder: '<path d="M3 15.500V4.800h5l1.700 2H17v8.700z"/>',
  x: '<path d="m5 5 10 10M15 5 5 15"/>',
  text: '<path d="M4.500 6V4.500h11V6M10 4.500v11M8 15.500h4"/>',
  head: '<path d="M5 4v12M15 4v12M5 10h10"/>',
  bullet: '<path d="M8 6h9M8 14h9"/><g class="f"><circle cx="4.200" cy="6" r="1.300"/><circle cx="4.200" cy="14" r="1.300"/></g>',
  check: '<rect x="3.500" y="3.500" width="13" height="13" rx="2"/><path d="m7 10.200 2.100 2.100L13.200 8"/>',
  quote: '<path d="M4 4.500v11M8 6.500h8M8 10h8M8 13.500h5"/>',
  info: '<circle cx="10" cy="10" r="7"/><path d="M10 6v4.800"/><circle class="f" cx="10" cy="13.600" r="1"/>',
  code: '<path d="M6.800 6 3 10l3.800 4M13.200 6 17 10l-3.800 4M11.200 4.500l-2.400 11"/>',
  link: '<path d="m8.500 11.500 3-3M9 6.500l1.700-1.700a3.200 3.200 0 0 1 4.500 4.500L13.500 11M11 13.500l-1.700 1.700a3.200 3.200 0 0 1-4.500-4.500L6.500 9"/>',
  tick: '<path d="m4 10.500 4 4 8-9"/>',
  num: '<path d="M8.500 6h8.500M8.500 14h8.500M3.600 4.600 5 3.600v5M3.400 11.800a1.300 1.300 0 0 1 2.500.400c0 .900-2.500 2-2.500 3.400h2.700"/>',
  dup: '<rect x="3.500" y="7" width="9.500" height="9.500" rx="1.400"/><path d="M7 7V3.500h9.500V13H13"/>',
  turn: '<path d="M4 7.500h11.500L12.500 4.500M16 12.500H4.500l3 3"/>',
  hi: '<path d="m6.500 12 6.500-8 3.500 3-6.500 8-3.500-3zM6.500 12l-1.500 3h3.500M3.500 17.200h13"/>',
  cover: '<rect x="3" y="3.500" width="14" height="5" rx="1"/><path d="M3.500 12h13M3.500 15.500h8"/>',
  image: '<rect x="3" y="4" width="14" height="12" rx="1.400"/><circle cx="7" cy="8" r="1.200"/><path d="m3.500 14.500 4-3.500 2.500 2 3.500-3.500 3.200 3"/>',
  divider: '<path d="M3 10h14"/>',
  back: '<path d="M4 9.5 8 5.500M4 9.500 8 13.500M4.500 9.500H12a4 4 0 0 1 0 8h-1"/>',
  out: '<path d="M9 5H4.500v10.500H15V11M11.500 4.500H16V9M15.500 5 9.500 11"/>',
  up: '<path d="M4.500 12.500 10 7l5.500 5.500"/>',
  updown: '<path d="M6.500 8 10 4.500 13.500 8M6.500 12l3.500 3.500 3.500-3.500"/>',
  board: '<rect x="3" y="4" width="3.800" height="12" rx=".8"/><rect x="8.100" y="4" width="3.800" height="8" rx=".8"/><rect x="13.200" y="4" width="3.800" height="10" rx=".8"/>',
  filter: '<path d="M3.500 6h13M6 10h8M8.500 14h3"/>',
  sort: '<path d="M6.500 4.500v11M4 13l2.500 2.500L9 13M13.500 15.500v-11M11 7l2.500-2.500L16 7"/>',
  full: '<path d="M11.500 3.800h4.700v4.700M16 4l-5 5M8.500 16.200H3.800v-4.700M4 16l5-5"/>',
  status: '<circle cx="10" cy="10" r="6.500"/><path d="M10 6.500V10l2.500 1.500"/>',
  tags: '<path d="M3.500 4h5.300l7.700 7.700-4.800 4.800L4 8.800V4z"/><circle class="f" cx="6.700" cy="7.200" r="1.100"/>',
  gear: '<path d="M8.5 4.7 8.7 2.7h2.6l.2 2 1.2.5L14.3 4 16 5.7l-1.2 1.6.5 1.2 2 .2v2.6l-2 .2-.5 1.2 1.2 1.6-1.7 1.7-1.6-1.2-1.2.5-.2 2H8.7l-.2-2-1.2-.5L5.7 16 4 14.3l1.2-1.6-.5-1.2-2-.2V8.7l2-.2.5-1.2L4 5.7 5.7 4l1.6 1.2z"/><circle cx="10" cy="10" r="2.3"/>',
  hash: '<path d="M8 3.500 6.500 16.500M13.500 3.500 12 16.500M4 7.500h12.500M3.500 12.500H16"/>',
} as const;
export type IconName = keyof typeof ICONS;

const has = (name: string): name is IconName => Object.hasOwn(ICONS, name);

export const iconSvg = (name: string) =>
  `<svg viewBox="0 0 20 20" aria-hidden="true" data-n="${has(name) ? name : "doc"}">${ICONS[has(name) ? name : "doc"]}</svg>`;

export const Icon = ({ name, className }: { name: string; className?: string }) => (
  <svg
    viewBox="0 0 20 20"
    aria-hidden="true"
    data-n={has(name) ? name : "doc"}
    className={className}
    dangerouslySetInnerHTML={{ __html: ICONS[has(name) ? name : "doc"] }}
  />
);
