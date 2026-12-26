/**
 * Built-in inline SVG glyph set for PluginMarketSurface.
 *
 * The composite package must not import lucide-react (hard boundary). These
 * path nodes are the exact lucide-react@0.577 icon geometry used by the
 * promoted prototype (ISC-licensed path data), rendered as stroke icons with
 * the same 24x24 viewBox and 1.8-ish default stroke geometry. Hosts may pass
 * `icons` overrides per glyph name via PluginMarketSurfaceProps.
 */
import type { ReactNode } from 'react';
import type { MarketIconName } from './plugin-market.types';

type IconNode = readonly [string, Record<string, string>];

const ICON_NODES: Record<MarketIconName, readonly IconNode[]> = {
  "arrow-left": [
    [
      "path",
      {
        "d": "m12 19-7-7 7-7"
      }
    ],
    [
      "path",
      {
        "d": "M19 12H5"
      }
    ]
  ],
  "arrow-left-right": [
    [
      "path",
      {
        "d": "M8 3 4 7l4 4"
      }
    ],
    [
      "path",
      {
        "d": "M4 7h16"
      }
    ],
    [
      "path",
      {
        "d": "m16 21 4-4-4-4"
      }
    ],
    [
      "path",
      {
        "d": "M20 17H4"
      }
    ]
  ],
  "badge-check": [
    [
      "path",
      {
        "d": "M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"
      }
    ],
    [
      "path",
      {
        "d": "m9 12 2 2 4-4"
      }
    ]
  ],
  "bot": [
    [
      "path",
      {
        "d": "M12 8V4H8"
      }
    ],
    [
      "rect",
      {
        "width": "16",
        "height": "12",
        "x": "4",
        "y": "8",
        "rx": "2"
      }
    ],
    [
      "path",
      {
        "d": "M2 14h2"
      }
    ],
    [
      "path",
      {
        "d": "M20 14h2"
      }
    ],
    [
      "path",
      {
        "d": "M15 13v2"
      }
    ],
    [
      "path",
      {
        "d": "M9 13v2"
      }
    ]
  ],
  "check": [
    [
      "path",
      {
        "d": "M20 6 9 17l-5-5"
      }
    ]
  ],
  "link": [
    [
      "path",
      {
        "d": "M9 17H7A5 5 0 0 1 7 7h2"
      }
    ],
    [
      "path",
      {
        "d": "M15 7h2a5 5 0 1 1 0 10h-2"
      }
    ],
    [
      "line",
      {
        "x1": "8",
        "x2": "16",
        "y1": "12",
        "y2": "12"
      }
    ]
  ],
  "maximize": [
    [
      "path",
      {
        "d": "M15 3h6v6"
      }
    ],
    [
      "path",
      {
        "d": "m21 3-7 7"
      }
    ],
    [
      "path",
      {
        "d": "m3 21 7-7"
      }
    ],
    [
      "path",
      {
        "d": "M9 21H3v-6"
      }
    ]
  ],
  "minimize": [
    [
      "path",
      {
        "d": "m14 10 7-7"
      }
    ],
    [
      "path",
      {
        "d": "M20 10h-6V4"
      }
    ],
    [
      "path",
      {
        "d": "m3 21 7-7"
      }
    ],
    [
      "path",
      {
        "d": "M4 14h6v6"
      }
    ]
  ],
  "package-open": [
    [
      "path",
      {
        "d": "M12 22v-9"
      }
    ],
    [
      "path",
      {
        "d": "M15.17 2.21a1.67 1.67 0 0 1 1.63 0L21 4.57a1.93 1.93 0 0 1 0 3.36L8.82 14.79a1.655 1.655 0 0 1-1.64 0L3 12.43a1.93 1.93 0 0 1 0-3.36z"
      }
    ],
    [
      "path",
      {
        "d": "M20 13v3.87a2.06 2.06 0 0 1-1.11 1.83l-6 3.08a1.93 1.93 0 0 1-1.78 0l-6-3.08A2.06 2.06 0 0 1 4 16.87V13"
      }
    ],
    [
      "path",
      {
        "d": "M21 12.43a1.93 1.93 0 0 0 0-3.36L8.83 2.2a1.64 1.64 0 0 0-1.63 0L3 4.57a1.93 1.93 0 0 0 0 3.36l12.18 6.86a1.636 1.636 0 0 0 1.63 0z"
      }
    ]
  ],
  "pin": [
    [
      "path",
      {
        "d": "M12 17v5"
      }
    ],
    [
      "path",
      {
        "d": "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
      }
    ]
  ],
  "pin-off": [
    [
      "path",
      {
        "d": "M12 17v5"
      }
    ],
    [
      "path",
      {
        "d": "M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89"
      }
    ],
    [
      "path",
      {
        "d": "m2 2 20 20"
      }
    ],
    [
      "path",
      {
        "d": "M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"
      }
    ]
  ],
  "plus": [
    [
      "path",
      {
        "d": "M5 12h14"
      }
    ],
    [
      "path",
      {
        "d": "M12 5v14"
      }
    ]
  ],
  "search": [
    [
      "path",
      {
        "d": "m21 21-4.34-4.34"
      }
    ],
    [
      "circle",
      {
        "cx": "11",
        "cy": "11",
        "r": "8"
      }
    ]
  ],
  "shield": [
    [
      "path",
      {
        "d": "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"
      }
    ],
    [
      "path",
      {
        "d": "m9 12 2 2 4-4"
      }
    ]
  ],
  "x": [
    [
      "path",
      {
        "d": "M18 6 6 18"
      }
    ],
    [
      "path",
      {
        "d": "m6 6 12 12"
      }
    ]
  ],
  "download": [
    [
      "path",
      {
        "d": "M12 15V3"
      }
    ],
    [
      "path",
      {
        "d": "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"
      }
    ],
    [
      "path",
      {
        "d": "m7 10 5 5 5-5"
      }
    ]
  ],
  "external": [
    [
      "path",
      {
        "d": "M15 3h6v6"
      }
    ],
    [
      "path",
      {
        "d": "M10 14 21 3"
      }
    ],
    [
      "path",
      {
        "d": "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"
      }
    ]
  ],
  "trash": [
    [
      "path",
      {
        "d": "M10 11v6"
      }
    ],
    [
      "path",
      {
        "d": "M14 11v6"
      }
    ],
    [
      "path",
      {
        "d": "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"
      }
    ],
    [
      "path",
      {
        "d": "M3 6h18"
      }
    ],
    [
      "path",
      {
        "d": "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"
      }
    ]
  ],
  "refresh": [
    [
      "path",
      {
        "d": "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"
      }
    ],
    [
      "path",
      {
        "d": "M21 3v5h-5"
      }
    ],
    [
      "path",
      {
        "d": "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"
      }
    ],
    [
      "path",
      {
        "d": "M8 16H3v5"
      }
    ]
  ],
  "wifi-off": [
    [
      "path",
      {
        "d": "M12 20h.01"
      }
    ],
    [
      "path",
      {
        "d": "M8.5 16.429a5 5 0 0 1 7 0"
      }
    ],
    [
      "path",
      {
        "d": "M5 12.859a10 10 0 0 1 5.17-2.69"
      }
    ],
    [
      "path",
      {
        "d": "M19 12.859a10 10 0 0 0-2.007-1.523"
      }
    ],
    [
      "path",
      {
        "d": "M2 8.82a15 15 0 0 1 4.177-2.643"
      }
    ],
    [
      "path",
      {
        "d": "M22 8.82a15 15 0 0 0-11.288-3.764"
      }
    ],
    [
      "path",
      {
        "d": "m2 2 20 20"
      }
    ]
  ],
  "wifi": [
    [
      "path",
      {
        "d": "M12 20h.01"
      }
    ],
    [
      "path",
      {
        "d": "M2 8.82a15 15 0 0 1 20 0"
      }
    ],
    [
      "path",
      {
        "d": "M5 12.859a10 10 0 0 1 14 0"
      }
    ],
    [
      "path",
      {
        "d": "M8.5 16.429a5 5 0 0 1 7 0"
      }
    ]
  ],
  "info": [
    [
      "circle",
      {
        "cx": "12",
        "cy": "12",
        "r": "10"
      }
    ],
    [
      "path",
      {
        "d": "M12 16v-4"
      }
    ],
    [
      "path",
      {
        "d": "M12 8h.01"
      }
    ]
  ],
  "device": [
    [
      "path",
      {
        "d": "M18 8V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h8"
      }
    ],
    [
      "path",
      {
        "d": "M10 19v-3.96 3.15"
      }
    ],
    [
      "path",
      {
        "d": "M7 19h5"
      }
    ],
    [
      "rect",
      {
        "width": "6",
        "height": "10",
        "x": "16",
        "y": "12",
        "rx": "2"
      }
    ]
  ],
  "list": [
    [
      "path",
      {
        "d": "M13 5h8"
      }
    ],
    [
      "path",
      {
        "d": "M13 12h8"
      }
    ],
    [
      "path",
      {
        "d": "M13 19h8"
      }
    ],
    [
      "path",
      {
        "d": "m3 17 2 2 4-4"
      }
    ],
    [
      "path",
      {
        "d": "m3 7 2 2 4-4"
      }
    ]
  ],
  "fingerprint": [
    [
      "path",
      {
        "d": "M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"
      }
    ],
    [
      "path",
      {
        "d": "M14 13.12c0 2.38 0 6.38-1 8.88"
      }
    ],
    [
      "path",
      {
        "d": "M17.29 21.02c.12-.6.43-2.3.5-3.02"
      }
    ],
    [
      "path",
      {
        "d": "M2 12a10 10 0 0 1 18-6"
      }
    ],
    [
      "path",
      {
        "d": "M2 16h.01"
      }
    ],
    [
      "path",
      {
        "d": "M21.8 16c.2-2 .131-5.354 0-6"
      }
    ],
    [
      "path",
      {
        "d": "M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"
      }
    ],
    [
      "path",
      {
        "d": "M8.65 22c.21-.66.45-1.32.57-2"
      }
    ],
    [
      "path",
      {
        "d": "M9 6.8a6 6 0 0 1 9 5.2v2"
      }
    ]
  ],
  "sparkles": [
    [
      "path",
      {
        "d": "M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"
      }
    ],
    [
      "path",
      {
        "d": "M20 2v4"
      }
    ],
    [
      "path",
      {
        "d": "M22 4h-4"
      }
    ],
    [
      "circle",
      {
        "cx": "4",
        "cy": "20",
        "r": "2"
      }
    ]
  ],
  "plug": [
    [
      "path",
      {
        "d": "M12 22v-5"
      }
    ],
    [
      "path",
      {
        "d": "M15 8V2"
      }
    ],
    [
      "path",
      {
        "d": "M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z"
      }
    ],
    [
      "path",
      {
        "d": "M9 8V2"
      }
    ]
  ],
  "book": [
    [
      "path",
      {
        "d": "M12 7v14"
      }
    ],
    [
      "path",
      {
        "d": "M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"
      }
    ]
  ],
  "sliders": [
    [
      "path",
      {
        "d": "M10 5H3"
      }
    ],
    [
      "path",
      {
        "d": "M12 19H3"
      }
    ],
    [
      "path",
      {
        "d": "M14 3v4"
      }
    ],
    [
      "path",
      {
        "d": "M16 17v4"
      }
    ],
    [
      "path",
      {
        "d": "M21 12h-9"
      }
    ],
    [
      "path",
      {
        "d": "M21 19h-5"
      }
    ],
    [
      "path",
      {
        "d": "M21 5h-7"
      }
    ],
    [
      "path",
      {
        "d": "M8 10v4"
      }
    ],
    [
      "path",
      {
        "d": "M8 12H3"
      }
    ]
  ],
  "package": [
    [
      "path",
      {
        "d": "M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"
      }
    ],
    [
      "path",
      {
        "d": "M12 22V12"
      }
    ],
    [
      "polyline",
      {
        "points": "3.29 7 12 12 20.71 7"
      }
    ],
    [
      "path",
      {
        "d": "m7.5 4.27 9 5.15"
      }
    ]
  ]
} as Record<MarketIconName, readonly IconNode[]>;

export interface MarketIconProps {
  name: MarketIconName;
  size?: number;
  className?: string;
  strokeWidth?: number;
}

/** Render one market glyph as an inline SVG; no icon library dependency. */
export function MarketIcon({ name, size = 16, className, strokeWidth = 2 }: MarketIconProps) {
  const nodes = ICON_NODES[name] ?? [];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {nodes.map(([tag, attrs], index) => {
        const Tag = tag as 'path' | 'circle' | 'rect' | 'line' | 'polyline';
        return <Tag key={index} {...attrs} />;
      })}
    </svg>
  );
}

/** Resolve a host icon override or the built-in glyph. */
export function resolveMarketIcon(
  name: MarketIconName,
  overrides: Partial<Record<MarketIconName, ReactNode>> | undefined,
  size: number,
): ReactNode {
  const override = overrides?.[name];
  if (override !== undefined) return override;
  return <MarketIcon name={name} size={size} />;
}
