import { useId, useState } from "react"
import { createPortal } from "react-dom"
import {
  ArrowLeft,
  Check,
  List,
  Search,
  ChevronRight,
  Plus,
  Trash2,
} from "lucide-react"
import { useEidosFileUI } from "./context"
import { MobilePropertyColors } from "./mobile-property-colors"
import { Popover, PopoverTrigger, PopoverContent } from "./ui/adaptive-popover"
import { SelectOptionItem } from "./ui/select-option-item"
import { type EidosFileSelectOption } from "./eidos-file-field-properties"

type Props = {
  option?: EidosFileSelectOption
  draft?: "sheet" | "page"
  disabled: boolean
  isDefault?: boolean
  allowRename?: boolean
  options: EidosFileSelectOption[]
  duplicate: (value: string, target?: EidosFileSelectOption) => boolean
  onSave: (value: string, color: string, target?: EidosFileSelectOption) => void
  onDelete: (target: EidosFileSelectOption) => void
}

export function MobileOptionButton({
  option,
  draft,
  options,
  disabled,
  isDefault,
  allowRename = true,
  duplicate,
  onSave,
  onDelete,
}: Props) {
  const { translate: t } = useEidosFileUI()
  const [open, setOpen] = useState(false)
  const validationId = useId()
  const [name, setName] = useState("")
  const [color, setColor] = useState("default")
  const [deleting, setDeleting] = useState(false)
  const [active, setActive] = useState<string>()
  const [listing, setListing] = useState(false)
  const [query, setQuery] = useState("")
  const [blocked, setBlocked] = useState(false)
  const target =
    open && active !== undefined
      ? options.find((item) => item.value === active)
      : undefined
  const edit = (item?: EidosFileSelectOption) => {
    setActive(item?.value)
    setName(item?.value ?? "")
    setColor(item?.color ?? "blue")
    setDeleting(false)
    setListing(false)
    setBlocked(false)
  }
  const value = name.trim()
  const conflict = Boolean(open && value && duplicate(value, target))
  const empty = open && !value && (target !== undefined || name.length > 0)
  const dirty =
    name !== (target?.value ?? "") || color !== (target?.color ?? "blue")
  const matches =
    listing && open
      ? options.filter((item) =>
          item.name
            .toLocaleLowerCase()
            .includes(query.trim().toLocaleLowerCase())
        )
      : []
  const title = option
    ? t("Edit option {name}", { name: option.value })
    : t("Add option")
  const back = () =>
    listing ? setListing(false) : deleting ? setDeleting(false) : setOpen(false)
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          edit(option)
          setQuery("")
        }
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={option ? "mobile-option-edit" : "mobile-option-add"}
          disabled={disabled}
          aria-label={title}
        >
          {option ? (
            <>
              <SelectOptionItem option={option} />
              {isDefault && <small>{t("default")}</small>}
              <ChevronRight size={16} />
            </>
          ) : (
            <>
              <Plus size={18} />
              {title}
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={
          listing
            ? t("Options")
            : deleting
              ? t("Delete option")
              : target
                ? t("Edit option {name}", { name: target.name })
                : t("Add option")
        }
        onEscapeKeyDown={(event) => {
          if (deleting || listing) {
            event.preventDefault()
            back()
          }
        }}
        mobileHeader={
          <header className="mobile-option-header">
            <button type="button" aria-label={t("Back")} onClick={back}>
              <ArrowLeft size={20} />
            </button>
            <h2 tabIndex={-1}>
              {listing
                ? t("Options")
                : deleting
                  ? t("Delete option")
                  : target
                    ? t("Edit option")
                    : t("Add option")}
            </h2>
            {!listing && !deleting && options.length > 0 && (
              <button
                type="button"
                aria-label={t("Options")}
                onClick={() => {
                  setListing(true)
                  setBlocked(false)
                }}
              >
                <List size={18} />
              </button>
            )}
          </header>
        }
      >
        <div className="mobile-option-page">
          {draft === "sheet" &&
            open &&
            createPortal(
              <span hidden data-mobile-property-route="" />,
              document.body
            )}
          {listing ? (
            <div className="mobile-directory" data-directory="options">
              <label>
                <Search size={18} />
                <input
                  type="search"
                  value={query}
                  aria-label={t("Search options…")}
                  placeholder={t("Search options…")}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              {blocked && (
                <p role="alert" className="mobile-switch-warning">
                  {t("Finish editing the current option first.")}
                </p>
              )}
              <div className="directory-scroll">
                {matches.map((item) => (
                  <button
                    type="button"
                    key={item.value}
                    data-directory-row="option"
                    aria-current={item === target ? "true" : undefined}
                    onClick={() => {
                      if (item === target) return back()
                      if (dirty) return setBlocked(true)
                      edit(item)
                    }}
                  >
                    <SelectOptionItem option={item} />
                    {item === target ? (
                      <Check size={16} />
                    ) : (
                      <ChevronRight size={16} />
                    )}
                  </button>
                ))}
                {!matches.length && <p role="status">{t("No options")}</p>}
              </div>
            </div>
          ) : (
            <>
              <div className="mobile-property-scroll">
                {deleting && target ? (
                  <p>
                    {t(
                      draft
                        ? "Delete “{name}”?"
                        : "Removing “{name}” affects records that use this option.",
                      {
                        name: target.value,
                      }
                    )}
                  </p>
                ) : (
                  <>
                    <label className="mobile-property-setting">
                      <strong>{t("Option name")}</strong>
                      <input
                        type="text"
                        value={name}
                        disabled={Boolean(target && !allowRename) || disabled}
                        aria-invalid={conflict || empty || undefined}
                        aria-describedby={
                          conflict || empty ? validationId : undefined
                        }
                        onChange={(event) => setName(event.target.value)}
                      />
                    </label>
                    <MobilePropertyColors
                      label={t("Option color")}
                      value={color}
                      disabled={disabled}
                      onChange={setColor}
                    />
                    {target && (
                      <button
                        type="button"
                        className="mobile-option-delete"
                        disabled={disabled}
                        onClick={() => setDeleting(true)}
                      >
                        <Trash2 size={17} />
                        {t("Delete option")}
                      </button>
                    )}
                  </>
                )}
              </div>
              {!deleting && (conflict || empty) && (
                <p role="alert" className="mobile-validation" id={validationId}>
                  {empty
                    ? t("This field is required.")
                    : t("Option values must be unique.")}
                </p>
              )}
              <div className="mobile-choice-actions">
                <button type="button" onClick={back}>
                  {t("Cancel")}
                </button>
                <button
                  type="button"
                  className="mobile-cell-confirm"
                  data-delete={deleting || undefined}
                  disabled={disabled || (!deleting && (!value || conflict))}
                  onClick={() => {
                    if (deleting && target) onDelete(target)
                    else if (
                      !target ||
                      value !== target.value ||
                      color !== (target.color ?? "blue")
                    )
                      onSave(value, color, target)
                    setOpen(false)
                  }}
                >
                  {deleting ? t("Confirm deletion") : t("Done")}
                </button>
              </div>
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function MobileDefaultOption({
  value,
  options,
  disabled,
  onChange,
}: {
  value: string | null
  options: EidosFileSelectOption[]
  disabled: boolean
  onChange: (value: string | null) => void
}) {
  const { translate: t } = useEidosFileUI()
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="mobile-option-default"
          type="button"
          disabled={disabled}
          aria-label={t("Default option for new records")}
        >
          <Check size={17} />
          {t("Default option")}
          <span>{value ?? t("None")}</span>
          <ChevronRight size={16} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={t("Default option")}
        mobileHeader={
          <header className="mobile-option-header">
            <button
              type="button"
              aria-label={t("Back")}
              onClick={() => setOpen(false)}
            >
              <ArrowLeft size={20} />
            </button>
            <h2 tabIndex={-1}>{t("New record default")}</h2>
          </header>
        }
      >
        <div className="mobile-option-page">
          <div className="mobile-option-defaults mobile-property-scroll">
            {[null, ...options].map((option) => {
              const next = option?.value ?? null
              return (
                <button
                  key={option ? "option:" + option.value : "none"}
                  type="button"
                  disabled={disabled}
                  aria-pressed={value === next}
                  onClick={() => {
                    onChange(next)
                    setOpen(false)
                  }}
                >
                  <span>{option?.name ?? t("No default")}</span>
                  {value === next && <Check size={16} />}
                </button>
              )
            })}
          </div>
          <div className="mobile-choice-actions">
            <button
              className="mobile-cell-confirm"
              type="button"
              onClick={() => setOpen(false)}
            >
              {t("Back")}
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
