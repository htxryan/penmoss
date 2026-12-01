/**
 * The site's 24×24 stroke icons, from the "Penmoss public release UX" design canvas: the inner
 * SVG of each, drawn by Icon.astro. The home page's animated icons stay in index.astro.
 */
export const ICONS = {
  calendar:
    '<rect x="4" y="5" width="16" height="15" rx="2"></rect><path d="M4 10h16M9 3v4M15 3v4"></path>',
  devices:
    '<rect x="2" y="5" width="14" height="10" rx="1.6"></rect><path d="M6 19h6"></path><rect x="17" y="9" width="5" height="10" rx="1.2"></rect>',
  download: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"></path>',
  folder:
    '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>',
  git: '<circle cx="6" cy="5" r="2"></circle><circle cx="6" cy="19" r="2"></circle><circle cx="18" cy="9" r="2"></circle><path d="M6 7v10M18 11c0 4-6 3-11.5 6.5"></path>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"></rect><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"></path>',
  palette:
    '<circle cx="12" cy="12" r="8"></circle><path d="M12 4a8 8 0 0 0 0 16z" fill="#2E5A3A"></path>',
  pen: '<path d="M4 20h13" stroke="#6E9A47"></path><path d="M16 3.5l3.5 3.5-8.5 8.5H7.5V12z"></path>',
  search: '<circle cx="10" cy="10" r="5.5"></circle><path d="M14.2 14.2L19 19"></path>',
  sparkle: '<path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"></path>',
  sparkles:
    '<path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"></path><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"></path>',
  terminal: '<path d="M4 17l6-5-6-5M12 19h8"></path>',
} as const;

export type IconName = keyof typeof ICONS;
