import type { ReactNode } from "react"
import { useEidosLiteI18n } from "../i18n"

export function useCopy() {
  const { locale, t } = useEidosLiteI18n()
  return (zh: string, en: string) => (locale === "zh" ? zh : t(en))
}

export const books = [
  ["小王子", "小说", "已读"],
  ["沙丘", "小说", "在读"],
  ["设计心理学", "设计", "已读"],
  ["设计中的设计", "设计", "想读"],
  ["乡土中国", "社会", "已读"],
  ["江城", "社会", "在读"],
] as const

const englishBooks = [
  ["The Little Prince", "Fiction", "Read"],
  ["Dune", "Fiction", "Reading"],
  ["Design of Everyday Things", "Design", "Read"],
  ["Designing Design", "Design", "To read"],
  ["From the Soil", "Society", "Read"],
  ["River Town", "Society", "Reading"],
] as const

export function useBooks() {
  const { locale } = useEidosLiteI18n()
  return (locale === "zh" ? books : englishBooks).map(
    ([title, topic, status]) => ({ title, topic, status })
  )
}

export function Scene({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode
  description: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <>
      <div className="tour-stage">{children}</div>
      <div className="tour-caption">
        <h2 id="tour-heading" tabIndex={-1}>
          {title}
        </h2>
        <div>{description}</div>
        {actions && <div className="tour-actions">{actions}</div>}
      </div>
    </>
  )
}

const palette = [
  ["#253457", "#fff3cd", "#f5b74f"],
  ["#ec633e", "#432638", "#ffdc92"],
  ["#f2cb56", "#25292e", "#d14434"],
  ["#f2efea", "#151c1d", "#cc2721"],
  ["#176e68", "#ffecbb", "#8dc29d"],
  ["#bddde4", "#123d5b", "#4488a4"],
] as const
export function BookCover({ index }: { index: number }) {
  const { title } = useBooks()[index]!
  const [bg, ink, accent] = palette[index]!
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 240 175"
      style={{ display: "block", width: "100%", height: "auto" }}
      fill={accent}
    >
      <rect width="240" height="175" fill={bg} />
      {index === 0 && (
        <>
          <circle cx="186" cy="174" r="69" fill="#a65e57" />
          <circle cx="92" cy="85" r="23" />
          {Array.from({ length: 19 }, (_, k) => (
            <circle
              key={k}
              cx={(k * 53) % 220}
              cy={(k * k * 57) % 138}
              r={((k % 3) + 1) * 0.65}
            />
          ))}
          <path
            d="M40 80L46 64L52 80L68 86L52 92L46 108L40 92L24 86Z"
            fill={ink}
          />
        </>
      )}
      {index === 1 && (
        <>
          <circle cx="154" cy="91" r="49" />
          <path fill="#b03e30" d="M0 142L190 73L260 144V180H0" />
          <path fill="#542e3a" d="M0 111Q96 186 240 106V180H0" />
        </>
      )}
      {index === 2 && (
        <>
          <rect x="121" y="49" width="81" height="103" fill="#20262a" />
          <circle cx="103" cy="109" r="36" />
          <circle cx="172" cy="100" r="14" fill="#f8e9ac" />
        </>
      )}
      {index === 3 && (
        <>
          {Array.from({ length: 8 }, (_, k) => (
            <rect
              key={k}
              x={49 + k * 9}
              y={46 + k * 4}
              width="80"
              height="83"
              stroke="#242424"
              fill="none"
            />
          ))}
          <circle cx="101" cy="99" r="24" />
        </>
      )}
      {index === 4 && (
        <>
          {Array.from({ length: 12 }, (_, k) => (
            <path
              key={k}
              d={`M-10 ${52 + k * 10} Q54 ${97 + k * 6} 115 ${62 + k * 10}T250 ${60 + k * 10}`}
              stroke="#afd3a8"
              fill="none"
              strokeWidth="2"
            />
          ))}
          <circle cx="185" cy="60" r="24" fill="#ebbe57" />
        </>
      )}
      {index === 5 && (
        <>
          {Array.from({ length: 10 }, (_, k) => (
            <rect
              key={k}
              x={k * 24}
              y={50 + ((k * 37) % 60)}
              width="20"
              height="88"
            />
          ))}
          <path d="M0 129Q49 95 113 124T240 112V180H0" fill="#153d58" />
          <path d="M80 149H178M53 159H115" stroke="#bddde4" strokeWidth="2" />
        </>
      )}
      <text
        x="15"
        y="32"
        fontSize={title.length > 20 ? 15 : 21}
        fontWeight="650"
        fill={ink}
      >
        {title}
      </text>
    </svg>
  )
}
