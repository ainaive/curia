/** Curia mark from the design canvas: a columned hall on the brand indigo. */
export function CuriaMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden="true">
      <rect width="30" height="30" rx="8" fill="#4F63E6" />
      <path
        d="M7 12 15 7l8 5H7zM9 13.5v8M13 13.5v8M17 13.5v8M21 13.5v8M7 22.5h16"
        stroke="#FFFFFF"
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
