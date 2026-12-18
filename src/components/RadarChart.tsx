import { Sparkles, TrendingUp, AlertTriangle } from 'lucide-react'
import { DIMENSION_META, type DimensionKey, type RadarScores } from '../types'

interface RadarChartProps {
  scores: RadarScores
  compact?: boolean
  onBoostDimension?: (dim: DimensionKey) => void
}

const TARGET_SCORES: RadarScores = {
  biz: 80,
  agent: 85,
  rag: 80,
  eng: 75,
  eval: 75,
  feynman: 85,
}

export function RadarChart({ scores, compact = false, onBoostDimension }: RadarChartProps) {
  const cx = 170
  const cy = 135
  const rMax = compact ? 80 : 88

  const polar = (index: number, value: number): [number, number] => {
    const angle = (Math.PI * 2 * index) / DIMENSION_META.length - Math.PI / 2
    const r = (Math.min(100, Math.max(0, value)) / 100) * rMax
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)]
  }

  const polyPoints = (values: number[]) =>
    values.map((v, i) => polar(i, v).map((n) => n.toFixed(1)).join(',')).join(' ')

  const values = DIMENSION_META.map((d) => scores[d.key] ?? 0)
  const targetValues = DIMENSION_META.map((d) => TARGET_SCORES[d.key])
  const avg = Math.round(values.reduce((a, b) => a + b, 0) / values.length)

  const ranked = DIMENSION_META.map((d) => ({ ...d, score: scores[d.key] ?? 0 })).sort(
    (a, b) => b.score - a.score
  )
  const strengths = ranked.slice(0, 2)
  const weaknesses = ranked.slice(-2).reverse()

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#f0b354]" />
          <h3 className="text-sm font-semibold tracking-wide text-[#f7efe4]">
            FDE 六维能力雷达图
          </h3>
        </div>
        <span className="text-xs font-mono px-2.5 py-1 rounded-full bg-[#e8a849]/15 border border-[#e8a849]/35 text-[#f5c36c]">
          综合 {avg} / 100
        </span>
      </div>

      <div className="flex justify-center">
        <svg
          viewBox="0 0 340 272"
          className={compact ? 'w-full max-w-[300px] h-auto' : 'w-full max-w-[340px] h-auto'}
          role="img"
          aria-label="FDE 六维能力雷达图"
        >
          <defs>
            <radialGradient id="amberFill" cx="50%" cy="50%" r="60%">
              <stop offset="0%" stopColor="#f5c36c" stopOpacity="0.42" />
              <stop offset="100%" stopColor="#d48b35" stopOpacity="0.14" />
            </radialGradient>
          </defs>

          {/* 网格环 */}
          {[20, 40, 60, 80, 100].map((lvl) => (
            <polygon
              key={lvl}
              points={polyPoints(DIMENSION_META.map(() => lvl))}
              fill="none"
              stroke={lvl === 60 ? 'rgba(232,168,73,0.34)' : 'rgba(217,160,72,0.16)'}
              strokeWidth="1"
              strokeDasharray={lvl === 60 ? '3,3' : undefined}
            />
          ))}

          {/* 轴线 */}
          {DIMENSION_META.map((d, i) => {
            const [x, y] = polar(i, 100)
            return (
              <line
                key={d.key}
                x1={cx}
                y1={cy}
                x2={x}
                y2={y}
                stroke="rgba(217,160,72,0.18)"
                strokeWidth="1"
              />
            )
          })}

          {/* 独立交付目标虚线框 */}
          <polygon
            points={polyPoints(targetValues)}
            fill="none"
            stroke="rgba(107,196,151,0.55)"
            strokeWidth="1.25"
            strokeDasharray="4,3"
          />

          {/* 当前能力多边形 */}
          <polygon
            points={polyPoints(values)}
            fill="url(#amberFill)"
            stroke="#f0b354"
            strokeWidth="2.2"
          />

          {/* 顶点和文字 */}
          {DIMENSION_META.map((d, i) => {
            const [px, py] = polar(i, scores[d.key] ?? 0)
            const [lx, ly] = polar(i, compact ? 124 : 122)
            let anchor: 'start' | 'middle' | 'end' = 'middle'
            if (lx < cx - 15) anchor = 'end'
            else if (lx > cx + 15) anchor = 'start'
            const dy = ly < cy - 50 ? -4 : ly > cy + 50 ? 11 : 3

            return (
              <g key={d.key}>
                <circle cx={px} cy={py} r="4" fill="#f5c36c" stroke="#1a1410" strokeWidth="1.5" />
                <text
                  x={lx}
                  y={ly + dy}
                  textAnchor={anchor}
                  fontSize="12"
                  fill="#f7efe4"
                  fontWeight="600"
                >
                  {d.shortLabel}
                </text>
                <text
                  x={lx}
                  y={ly + dy + 15}
                  textAnchor={anchor}
                  fontSize="11.5"
                  fill="#e8a849"
                  fontFamily="ui-monospace, monospace"
                >
                  {scores[d.key] ?? 0}分
                </text>
              </g>
            )
          })}
        </svg>
      </div>

      {!compact && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl p-3 bg-[#241c16] border border-[#6bc497]/30 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#6bc497]">
              <TrendingUp className="w-3.5 h-3.5" />
              当前擅长项（继续放大）
            </div>
            {strengths.map((s) => (
              <div key={s.key} className="flex items-center justify-between text-[#f7efe4]">
                <span>{s.label}</span>
                <span className="font-mono text-[#6bc497]">{s.score} 分</span>
              </div>
            ))}
          </div>

          <div className="rounded-xl p-3 bg-[#241c16] border border-[#e8835a]/35 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#e8835a]">
              <AlertTriangle className="w-3.5 h-3.5" />
              优先补强项（自动降难度拆解）
            </div>
            {weaknesses.map((w) => (
              <div key={w.key} className="flex items-center justify-between text-[#f7efe4]">
                <span>{w.label}</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[#e8835a]">{w.score} 分</span>
                  {onBoostDimension && (
                    <button
                      onClick={() => onBoostDimension(w.key)}
                      className="px-2 py-0.5 rounded bg-[#e8a849]/20 border border-[#e8a849]/45 text-[#f5c36c] hover:bg-[#e8a849]/30 transition"
                    >
                      去补强
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
