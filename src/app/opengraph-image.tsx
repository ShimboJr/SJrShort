import { ImageResponse } from "next/og";

export const alt = "SJr Short — Shorten links. Share anywhere.";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background:
            "linear-gradient(135deg, #0B1020 0%, #111827 55%, #1E1B4B 100%)",
          color: "#F8FAFC",
          fontFamily:
            "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        {/* Top brand lockup */}
        <div style={{ display: "flex", alignItems: "center", gap: "20px" }}>
          <svg
            width="64"
            height="64"
            viewBox="0 0 48 48"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <linearGradient
                id="og-bg"
                x1="4"
                y1="2"
                x2="44"
                y2="46"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#6366F1" />
                <stop offset="50%" stopColor="#4F46E5" />
                <stop offset="100%" stopColor="#312E81" />
              </linearGradient>
              <linearGradient
                id="og-link"
                x1="14"
                y1="35.75"
                x2="34"
                y2="27.25"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#22D3EE" />
                <stop offset="55%" stopColor="#A5F3FC" />
                <stop offset="100%" stopColor="#FFFFFF" />
              </linearGradient>
            </defs>
            <rect
              x="2"
              y="2"
              width="44"
              height="44"
              rx="12"
              fill="url(#og-bg)"
            />
            <rect
              x="2.6"
              y="2.6"
              width="42.8"
              height="42.8"
              rx="11.4"
              stroke="#FFFFFF"
              strokeOpacity="0.2"
              strokeWidth="1.2"
            />
            <path
              d="M33.25 12.25H18.75A4.25 4.25 0 0 0 18.75 20.75H28.25"
              stroke="#FFFFFF"
              strokeWidth="4.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M14.75 35.75H29.25A4.25 4.25 0 0 0 29.25 27.25H19.75"
              stroke="url(#og-link)"
              strokeWidth="4.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: "10px",
              fontSize: "40px",
              letterSpacing: "-0.03em",
            }}
          >
            <span style={{ fontWeight: 700, color: "#FFFFFF" }}>SJr</span>
            <span style={{ fontWeight: 600, color: "#818CF8" }}>Short</span>
          </div>
        </div>

        {/* Center headline */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "20px",
            maxWidth: "960px",
          }}
        >
          <div
            style={{
              fontSize: "64px",
              fontWeight: 800,
              lineHeight: 1.08,
              letterSpacing: "-0.035em",
              color: "#FFFFFF",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <span>Shorten links. Share anywhere.</span>
            <span style={{ color: "#818CF8" }}>No account needed.</span>
          </div>
          <div
            style={{
              fontSize: "26px",
              color: "#94A3B8",
              lineHeight: 1.4,
            }}
          >
            Edge-speed redirects, crisp QR codes, smart routing, and
            privacy-first analytics.
          </div>
        </div>

        {/* Bottom badges */}
        <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
          {[
            "Edge Redirects",
            "Custom QR Codes",
            "Cookie-less Analytics",
            "Public REST API",
          ].map((label) => (
            <div
              key={label}
              style={{
                padding: "10px 20px",
                borderRadius: "999px",
                border: "1px solid rgba(129, 140, 248, 0.35)",
                backgroundColor: "rgba(79, 70, 229, 0.16)",
                color: "#E0E7FF",
                fontSize: "18px",
                fontWeight: 500,
              }}
            >
              {label}
            </div>
          ))}
        </div>
      </div>
    ),
    {
      ...size,
    },
  );
}

