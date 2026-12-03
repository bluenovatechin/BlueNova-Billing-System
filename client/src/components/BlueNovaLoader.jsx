import React from 'react';

/**
 * BlueNova signature SVG loader:
 * Rounded blue-gradient hexagon with orbital vertex trace and the "B / N" pulse-bolt
 * drawing itself across the core.
 */
export default function BlueNovaLoader({ label = '', size = 'md', fullScreen = false }) {
  const px = size === 'sm' ? 40 : size === 'lg' ? 84 : 60;
  const uid = React.useId().replace(/:/g, '');

  const inner = (
    <div className={`bn-loader bn-loader-${size}`} role="status" aria-live="polite">
      <div className="bn-loader-stage" style={{ width: px, height: px }}>
        <svg
          viewBox="0 0 100 100"
          width={px}
          height={px}
          className="bn-loader-svg"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={`bn-hex-${uid}`} x1="12%" y1="88%" x2="88%" y2="12%">
              <stop offset="0%" stopColor="#1640b8" />
              <stop offset="55%" stopColor="var(--primary, #2a56c6)" />
              <stop offset="100%" stopColor="#0ea5e9" />
            </linearGradient>
            <linearGradient id={`bn-bolt-${uid}`} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#93c5fd" />
              <stop offset="50%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#bae6fd" />
            </linearGradient>
            <linearGradient id={`bn-sheen-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="rgba(255,255,255,0)" />
              <stop offset="50%" stopColor="rgba(255,255,255,0.32)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0)" />
            </linearGradient>
            <clipPath id={`bn-clip-${uid}`}>
              <polygon points="50,11 84,30.5 84,69.5 50,89 16,69.5 16,30.5" />
            </clipPath>
          </defs>

          {/* Outer orbital hexagon trace */}
          <polygon
            points="50,4 90,27 90,73 50,96 10,73 10,27"
            fill="none"
            stroke="var(--primary, #2a56c6)"
            strokeWidth="2.2"
            strokeOpacity="0.2"
            strokeLinejoin="round"
          />
          <polygon
            className="bn-orbit-trace"
            points="50,4 90,27 90,73 50,96 10,73 10,27"
            fill="none"
            stroke={`url(#bn-hex-${uid})`}
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* 6 orbital corner nodes */}
          {[[50, 4], [90, 27], [90, 73], [50, 96], [10, 73], [10, 27]].map(([cx, cy], idx) => (
            <circle
              key={idx}
              cx={cx}
              cy={cy}
              r="2.4"
              className="bn-node"
              style={{ animationDelay: `${idx * 0.22}s` }}
            />
          ))}

          {/* Core BlueNova Hexagon */}
          <g className="bn-hex-core">
            <polygon
              points="50,11 84,30.5 84,69.5 50,89 16,69.5 16,30.5"
              fill={`url(#bn-hex-${uid})`}
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1"
              strokeLinejoin="round"
            />

            {/* Specular diagonal shimmer across hexagon */}
            <g clipPath={`url(#bn-clip-${uid})`}>
              <rect
                className="bn-sheen"
                x="-60"
                y="0"
                width="45"
                height="110"
                fill={`url(#bn-sheen-${uid})`}
                transform="rotate(24 50 50)"
              />
            </g>

            {/* White "B" split by the "N" pulse channel */}
            <path
              d="M36 30 H52 C59 30 63 34 63 40 C63 43.5 61 46 58 47.5 L53 56 L47 45 L36 63 Z"
              fill="#ffffff"
              opacity="0.96"
            />
            <path
              d="M39 70 L50 52 L55 61 L61 50 C65 52.5 67 56.5 67 61 C67 67 62 70 54 70 Z"
              fill="#ffffff"
              opacity="0.96"
            />

            {/* Signature "N" energy pulse bolt */}
            <path
              className="bn-bolt-pulse"
              d="M34 67 L47.5 44.5 L53.5 56.5 L64.5 37"
              fill="none"
              stroke={`url(#bn-bolt-${uid})`}
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </svg>
      </div>
      {label && <div className="bn-loader-label">{label}</div>}
    </div>
  );

  if (fullScreen) {
    return <div className="bn-loader-fullscreen">{inner}</div>;
  }
  return inner;
}
