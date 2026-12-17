import { useState } from "react";
import { ArrowUpRight } from "lucide-react";

const ranges = { "1D": 1, "1W": 7, "1M": 30, "3M": 90, "1Y": 365 };
const end = 128462.8;
const money = (value: number) =>
  value.toLocaleString("en-US", { style: "currency", currency: "USD" });

export function Portfolio() {
  const [period, setPeriod] = useState<keyof typeof ranges>("1M");
  const days = ranges[period];
  const gain = [1230, 3640, 8240, 16500, 28462.8][
    Object.keys(ranges).indexOf(period)
  ];
  const shape = [
    0, 0.08, 0.04, 0.24, 0.18, 0.32, 0.27, 0.14, 0.21, 0.18, 0.37, 0.43, 0.38,
    0.6, 0.65, 0.51, 0.56, 0.48, 0.62, 0.69, 0.66, 0.86, 0.78, 0.83, 0.77, 0.91,
    1,
  ];
  const data = Array.from({ length: 157 }, (_, i) => {
    const j = Math.floor(i / 6);
    const fraction = (i % 6) / 6;
    const noise = fraction
      ? 0.04 * Math.sin(i * days * 3.8) + 0.022 * Math.cos(i * 5)
      : 0;
    const level =
      shape[j] + ((shape[j + 1] ?? 1) - shape[j]) * fraction + noise;
    const date = new Date(
      Date.UTC(2026, 11, 17, 15) - days * 86400000 * (1 - i / 156),
    );
    return {
      x: i * 4,
      y: 218 - level * 190,
      value: end - gain + level * gain,
      date: date.toISOString().slice(0, 16).replace("T", " "),
    };
  });
  const path = data
    .map(({ x, y }, i) => (i ? "L" : "M") + x + " " + y)
    .join(" ");
  return (
    <article className="portfolio">
      <h2>Portfolio value</h2>
      <div className="balance">{money(end)}</div>
      <div className="up change">
        <ArrowUpRight />+{money(gain)} (
        {((100 * gain) / (end - gain)).toFixed(2)}%){" "}
        <sub>
          Past {days} {days === 1 ? "day" : "days"}
        </sub>
      </div>
      <div className="ranges" role="group" aria-label="Chart period">
        {(Object.keys(ranges) as (keyof typeof ranges)[]).map((key) => (
          <button
            key={key}
            aria-pressed={key === period}
            onClick={() => setPeriod(key)}
          >
            {key}
          </button>
        ))}
      </div>
      <svg
        className="chart"
        viewBox="0 0 624 240"
        preserveAspectRatio="none"
        role="img"
        aria-label={"Synthetic portfolio value over " + days + " days in USD"}
      >
        <defs>
          <linearGradient id="area" x2="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".32" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[28, 91, 154, 218].map((y) => (
          <path
            key={y}
            d={"M0 " + y + "h624"}
            stroke="var(--border)"
            strokeDasharray="4 5"
          />
        ))}
        <path d={path + "L624 240H0Z"} fill="url(#area)" />
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinejoin="round"
        />
        <circle
          cx="624"
          cy="28"
          r="5"
          fill="currentColor"
          stroke="var(--panel)"
          strokeWidth="2"
        />
      </svg>
      <div className="axis">
        {[0, 39, 78, 117, 156].map((i) => (
          <span key={i}>
            {days === 1 ? data[i].date.slice(11) : data[i].date.slice(5, 10)}
          </span>
        ))}
      </div>
      <details>
        <summary>Chart data (UTC)</summary>
        <div className="scroll" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>UTC</th>
                <th>Virtual USD</th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.date}>
                  <td>{row.date}</td>
                  <td>{money(row.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </article>
  );
}
