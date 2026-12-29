import { useEffect, useId, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Check, ChevronDown, Search } from "lucide-react"
import type { AsrLanguagePackStatus } from "../../../shared/agent/contracts"
import { useEidosLiteI18n } from "../../i18n"
import {
  buildSpeechLanguageOptions,
  filterSpeechLanguageOptions,
  findSpeechLanguageOption,
  type SpeechLanguageOption,
} from "./speech-language-options"

interface PickerPosition {
  left: number
  top?: number
  bottom?: number
  width: number
  maxHeight: number
}

function positionForTrigger(trigger: HTMLElement): PickerPosition {
  const rect = trigger.getBoundingClientRect()
  const edge = 8
  const gap = 4
  const preferredWidth = Math.max(rect.width, 300)
  const width = Math.min(preferredWidth, window.innerWidth - edge * 2)
  const left = Math.min(
    Math.max(edge, rect.right - width),
    window.innerWidth - width - edge
  )
  const spaceBelow = window.innerHeight - rect.bottom - gap - edge
  const spaceAbove = rect.top - gap - edge
  const openAbove = spaceBelow < 280 && spaceAbove > spaceBelow
  const maxHeight = Math.max(
    220,
    Math.min(420, openAbove ? spaceAbove : spaceBelow)
  )
  return {
    left,
    ...(openAbove
      ? { bottom: window.innerHeight - rect.top + gap }
      : { top: rect.bottom + gap }),
    width,
    maxHeight,
  }
}

function OptionRow({
  active,
  checked,
  id,
  option,
  onHover,
  onSelect,
}: {
  active: boolean
  checked: boolean
  id: string
  option: SpeechLanguageOption
  onHover: () => void
  onSelect: () => void
}) {
  const { t } = useEidosLiteI18n()
  return (
    <button
      type="button"
      id={id}
      role="option"
      aria-selected={checked}
      className="speech-option"
      data-active={active || undefined}
      onPointerMove={onHover}
      onClick={onSelect}
    >
      <span className="speech-option-copy">
        <strong>
          <span>{option.label}</span>
          <small>{option.code}</small>
        </strong>
        <small>{option.detail}</small>
      </span>
      {checked && <Check aria-hidden="true" className="speech-option-check" />}
      {option.code && option.installed ? (
        <span className="speech-option-badge">{t("Installed")}</span>
      ) : null}
    </button>
  )
}

/**
 * Accessible searchable picker for the default speech language.
 *
 * Options are derived from the packs reported by the ASR service,
 * deduplicated by language with an installed pack preferred, so new
 * packs appear without UI changes. Selecting an option only sets the
 * default language: an uninstalled language stays a download prompt
 * and is never auto-downloaded here.
 */
export function SpeechLanguagePicker({
  label,
  packs,
  value,
  disabled,
  onChange,
}: {
  label: string
  packs: readonly AsrLanguagePackStatus[]
  value: string | null
  disabled?: boolean
  onChange: (language: string | null) => void
}) {
  const { t, locale } = useEidosLiteI18n()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  const [position, setPosition] = useState<PickerPosition | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listboxId = useId()

  const options = useMemo(
    () => buildSpeechLanguageOptions(packs, locale),
    [packs, locale]
  )
  const selected = useMemo(
    () => findSpeechLanguageOption(options, value),
    [options, value]
  )
  const filtered = useMemo(
    () => filterSpeechLanguageOptions(options, query),
    [options, query]
  )
  // Keep a "Not configured" entry first (when it matches the search) so
  // the default can be cleared from the same list.
  const rows = useMemo(() => {
    const search = query.trim().toLocaleLowerCase(locale)
    const clearOption = {
      code: "",
      label: t("Not configured"),
      detail: t("No default speech language"),
      searchText: `${t("Not configured")} clear none`.toLocaleLowerCase(locale),
      pack: selected?.pack ?? packs[0]!,
      installed: false,
    } satisfies SpeechLanguageOption
    const showClear = !search || clearOption.searchText.includes(search)
    return [
      ...(showClear ? [clearOption] : []),
      ...filtered.filter((option) => option.code !== ""),
    ]
  }, [filtered, locale, packs, query, selected, t])

  const close = (restoreFocus = true) => {
    setOpen(false)
    setQuery("")
    setActiveIndex(0)
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus())
    }
  }

  const choose = (option: SpeechLanguageOption) => {
    if ((option.code || null) !== (selected?.code ?? null)) {
      onChange(option.code || null)
    }
    close()
  }

  useEffect(() => {
    if (!open) return
    const update = () => {
      if (triggerRef.current)
        setPosition(positionForTrigger(triggerRef.current))
    }
    update()
    inputRef.current?.focus()
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      )
        close(false)
    }
    window.addEventListener("resize", update)
    window.addEventListener("scroll", update, true)
    document.addEventListener("pointerdown", onPointerDown)
    return () => {
      window.removeEventListener("resize", update)
      window.removeEventListener("scroll", update, true)
      document.removeEventListener("pointerdown", onPointerDown)
    }
    // close is stable enough for this lifecycle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => setActiveIndex(0), [query])

  useEffect(() => {
    document
      .getElementById(`${listboxId}-${activeIndex}`)
      ?.scrollIntoView?.({ block: "nearest" })
  }, [activeIndex, listboxId])

  const activeRow = rows[activeIndex]
  const triggerText = selected ? selected.label : t("Not configured")

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="settings-inline-picker speech-picker-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        disabled={disabled}
        title={selected ? `${selected.label} · ${selected.code}` : undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(event) => {
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <span className="speech-picker-trigger-copy">
          <strong>{triggerText}</strong>
        </span>
        <ChevronDown aria-hidden="true" />
      </button>
      {open && position
        ? createPortal(
            <div
              ref={popoverRef}
              data-lite-menu
              className="speech-popover"
              style={{
                left: position.left,
                top: position.top,
                bottom: position.bottom,
                width: position.width,
                maxHeight: position.maxHeight,
              }}
            >
              <div className="speech-search">
                <Search aria-hidden="true" />
                <input
                  ref={inputRef}
                  type="search"
                  role="combobox"
                  aria-label={t("Search languages")}
                  aria-controls={listboxId}
                  aria-expanded="true"
                  aria-autocomplete="list"
                  aria-activedescendant={
                    activeRow ? `${listboxId}-${activeIndex}` : undefined
                  }
                  placeholder={t("Search languages…")}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault()
                      setActiveIndex((current) =>
                        rows.length ? (current + 1) % rows.length : 0
                      )
                    } else if (event.key === "ArrowUp") {
                      event.preventDefault()
                      setActiveIndex((current) =>
                        rows.length
                          ? (current - 1 + rows.length) % rows.length
                          : 0
                      )
                    } else if (event.key === "Home") {
                      event.preventDefault()
                      setActiveIndex(0)
                    } else if (event.key === "End") {
                      event.preventDefault()
                      setActiveIndex(Math.max(0, rows.length - 1))
                    } else if (event.key === "Enter") {
                      event.preventDefault()
                      if (activeRow) choose(activeRow)
                    } else if (event.key === "Escape") {
                      event.preventDefault()
                      close()
                    }
                  }}
                />
              </div>
              <div
                id={listboxId}
                className="speech-list"
                role="listbox"
                aria-label={label}
              >
                {rows.length === 0 ? (
                  <p className="speech-empty">{t("No matching languages")}</p>
                ) : (
                  rows.map((option, index) => (
                    <OptionRow
                      key={option.code || "__none"}
                      active={index === activeIndex}
                      checked={
                        option.code ? option.code === selected?.code : !selected
                      }
                      id={`${listboxId}-${index}`}
                      option={option}
                      onHover={() => setActiveIndex(index)}
                      onSelect={() => choose(option)}
                    />
                  ))
                )}
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
