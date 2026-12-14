const P = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true } as const;
export const IconPlay = () => (<svg {...P}><path d="M7 4.5v15l12.5-7.5z" /></svg>);
export const IconPause = () => (<svg {...P}><path d="M6 4.5h4v15H6zM14 4.5h4v15h-4z" /></svg>);
export const IconStop = () => (<svg {...P}><path d="M6 6h12v12H6z" /></svg>);
export const IconBack = () => (<svg {...P}><path d="M11.5 6v12L3 12zM21 6v12l-8.5-6z" /></svg>);
export const IconRestart = () => (
  <svg {...P} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4.5h4.5" /></svg>
);
export const IconFullscreen = () => (
  <svg {...P} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
);
export const IconMove = () => (
  <svg {...P} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" /></svg>
);
export const IconEdit = () => (
  <svg {...P} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
);
export const IconMic = () => (
  <svg {...P} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
);
