import { DIMENSION_META, type DimensionKey, type RadarScores } from '../types'

interface RadarChartProps {
  scores: RadarScores
  pendingCalibration?: boolean
  onBoostDimension?: (dim: DimensionKey) => void
}

export function RadarChart({
  scores,
  pendingCalibration = true,
  onBoostDimension,
}: RadarChartProps) {
  const cx = 180
  const cy = 138
  const rMax = 80

  const polar = (index: number, value: number): [number, number] => {
    const angle = (Math.PI * 2 * index) / DIMENSION_META.length - Math.PI / 2
    const r = (Math.min(100, Math.max(0, value)) / 100) * rMax
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)]
  }

  const polyPoints = (values: number[]) =>
    values.map((v, i) => polar(i, v).map((n) => n.toFixed(1)).join(',')).join(' ')

  const values = DIMENSION_META.map((d) => scores[d.key] ?? 0)
  const avg = Math.round(values.reduce((a, b) => a + b, 0) / values.length)

  const ranked = DIMENSION_META.map((d) => ({ ...d, score: scores[d.key] ?? 0 })).sort(
    (a, b) => b.score - a.score,
  )
  const weaknesses = ranked.slice(-2).reverse()

  return (
    <div className="space-y-3">
      {/* 标题栏 + 待晚间复盘校准胶囊 */}
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-serif-cn text-[17px] font-bold text-[#1f1f1f]">六维能力雷达图</h3>
        {pendingCalibration ? (
          <span className="pill text-[11.5px]">待晚间复盘校准</span>
        ) : (
          <span className="pill text-[11.5px]">综合 {avg} 分</span>
        )}
      </div>

      {/* 居中六边形蛛网雷达图 */}
      <div className="flex justify-center">
        <svg
          viewBox="0 0 360 284"
          className="w-full max-w-[336px] h-auto overflow-visible"
          role="img"
          aria-label="六维能力雷达图"
        >
          {/* 暖棕色极细网格环 */}
          {[25, 50, 75, 100].map((lvl) => (
            <polygon
              key={lvl}
              points={polyPoints(DIMENSION_META.map(() => lvl))}
              fill="none"
              stroke="rgba(138, 126, 114, 0.22)"
              strokeWidth="0.9"
              strokeDasharray={lvl === 75 ? '3,3' : undefined}
            />
          ))}

          {/* 暖棕极细轴线 */}
          {DIMENSION_META.map((d, i) => {
            const [x, y] = polar(i, 100)
            return (
              <line
                key={d.key}
                x1={cx}
                y1={cy}
                x2={x}
                y2={y}
                stroke="rgba(138, 126, 114, 0.2)"
                strokeWidth="0.9"
              />
            )
          })}

          {/* 半透明赤陶色填充能力多边形 */}
          <polygon
            points={polyPoints(values)}
            fill="rgba(217, 119, 87, 0.2)"
            stroke="#D97757"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />

          {/* 顶点与维度标签 */}
          {DIMENSION_META.map((d, i) => {
            const [px, py] = polar(i, scores[d.key] ?? 0)
            const [lx, ly] = polar(i, 120)
            let anchor: 'start' | 'middle' | 'end' = 'middle'
            if (lx < cx - 16) anchor = 'end'
            else if (lx > cx + 16) anchor = 'start'
            const dy = ly < cy - 50 ? -10 : ly > cy + 50 ? 8 : 1

            return (
              <g key={d.key}>
                <circle cx={px} cy={py} r="3.5" fill="#D97757" stroke="#FFFFFF" strokeWidth="1.5" />
                <text
                  x={lx}
                  y={ly + dy}
                  textAnchor={anchor}
                  fontSize="12"
                  fill="#1F1F1F"
                  fontWeight="600"
                >
                  {d.shortLabel}
                </text>
                <text
                  x={lx}
                  y={ly + dy + 15}
                  textAnchor={anchor}
                  fontSize="11.5"
                  fill="#8A7E72"
                >
                  {scores[d.key] ?? 0}
                </text>
              </g>
            )
          })}
        </svg>
      </div>

      {/* 低调短板引导条 */}
      {onBoostDimension && weaknesses.length > 0 && (
        <div className="pt-1 flex items-center justify-between gap-2 rounded-2xl bg-[#faf7f3] px-3.5 py-2.5 text-[12.5px]">
          <span className="text-[#8a7e72] truncate">
            优先补强：
            <strong className="text-[#1f1f1f] font-medium ml-0.5">
              {weaknesses.map((w) => w.shortLabel).join(' · ')}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => onBoostDimension(weaknesses[0].key)}
            className="shrink-0 text-[#b9613f] font-medium active:opacity-70"
          >
            去练一关 →
          </button>
        </div>
      )}
    </div>
  )
}
