export function CardScanIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      className={`card-scan-icon ${className}`.trim()}
      viewBox="0 0 28 28"
      width="28"
      height="28"
      fill="none"
      aria-hidden="true"
    >
      <g className="card-scan-brackets" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M4.2 9.2V5.6A1.4 1.4 0 0 1 5.6 4.2H9.2" />
        <path d="M18.8 4.2H22.4A1.4 1.4 0 0 1 23.8 5.6V9.2" />
        <path d="M23.8 18.8V22.4A1.4 1.4 0 0 1 22.4 23.8H18.8" />
        <path d="M9.2 23.8H5.6A1.4 1.4 0 0 1 4.2 22.4V18.8" />
      </g>
      <rect
        x="9.1"
        y="6.4"
        width="9.8"
        height="15.2"
        rx="1.3"
        stroke="currentColor"
        strokeWidth="1.45"
      />
      <g className="card-scan-line">
        <path d="M8.2 14h11.6" stroke="#EC4899" strokeWidth="1.5" strokeLinecap="round" />
      </g>
    </svg>
  )
}
