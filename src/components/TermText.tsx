import { useMemo } from 'react'
import { splitByTerms } from '../lib/terms'
import { useAsk } from './AskLayer'

/** 自动给 FDE 关键术语加虚线下划线，轻点弹出「✨ 问一下」 */
export function TermText({ text, terms }: { text: string; terms: string[] }) {
  const { showTermCapsule, activeTerm } = useAsk()
  const parts = useMemo(() => splitByTerms(text, terms), [text, terms])
  return (
    <>
      {parts.map((p, i) =>
        p.term ? (
          <span
            key={i}
            role="button"
            tabIndex={0}
            className={`term ${activeTerm === p.text ? 'is-active' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              showTermCapsule(p.text, e.currentTarget)
            }}
          >
            {p.text}
          </span>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}
