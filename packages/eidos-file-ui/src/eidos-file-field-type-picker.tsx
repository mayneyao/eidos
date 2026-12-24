import { useLayoutEffect, useRef, useState, type ComponentType } from "react"
import type { CreateEidosFileFieldInput } from "@eidos.space/eidos-file"
import {
  Baseline,
  CircleDot,
  List,
  Type,
  CalendarDays,
  CalendarPlus,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock3,
  Fingerprint,
  Hash,
  History,
  ImageIcon,
  Link,
  Link2,
  Sigma,
  Star,
  Tag,
  Tags,
  TextSearch,
} from "lucide-react"

import { useEidosFileUI } from "./context"
import { cn } from "./lib/cn"
import { EidosFileCommandCombobox } from "./eidos-file-command-combobox"
import { CommandGroup, CommandItem } from "./ui/primitives"

export type EidosFileCreatableFieldType = CreateEidosFileFieldInput["type"]

const EIDOS_FILE_FIELD_TYPE_ICONS = {
  text: Baseline,
  number: Hash,
  integer: Hash,
  select: Tag,
  "multi-select": Tags,
  checkbox: CheckSquare,
  rating: Star,
  url: Link2,
  date: CalendarDays,
  datetime: Clock3,
  file: ImageIcon,
  formula: Sigma,
  relation: Link,
  lookup: TextSearch,
} satisfies Record<
  EidosFileCreatableFieldType,
  ComponentType<{ className?: string }>
>

const EIDOS_FILE_SYSTEM_FIELD_TYPE_ICONS = {
  "row-id": Fingerprint,
  "created-time": CalendarPlus,
  "last-edited-time": History,
} satisfies Record<string, ComponentType<{ className?: string }>>

/** Icon for a creatable or system Field type, undefined for unknown types. */
export function eidosFileFieldTypeIcon(
  type: string,
  interactionMode?: "mobile" | "desktop"
): ComponentType<{ className?: string }> | undefined {
  if (interactionMode === "mobile") {
    if (type === "text") return Type
    if (type === "select") return CircleDot
    if (type === "multi-select") return List
  }
  return (
    EIDOS_FILE_FIELD_TYPE_ICONS[type as EidosFileCreatableFieldType] ??
    EIDOS_FILE_SYSTEM_FIELD_TYPE_ICONS[
      type as keyof typeof EIDOS_FILE_SYSTEM_FIELD_TYPE_ICONS
    ]
  )
}

/** Shared visual identity for every field-type choice and selected value. */
export function EidosFileFieldTypeIcon({
  type,
  className,
}: {
  type: EidosFileCreatableFieldType
  className?: string
}) {
  const { interactionMode } = useEidosFileUI()
  const Icon = eidosFileFieldTypeIcon(type, interactionMode) ?? Baseline
  return (
    <Icon
      aria-hidden="true"
      data-eidos-file-field-type-icon={type}
      className={className}
    />
  )
}

export interface EidosFileFieldTypeOption {
  value: EidosFileCreatableFieldType
  label: string
  description: string
  keywords: string[]
  icon: ComponentType<{ className?: string }>
}

interface EidosFileFieldTypeGroup {
  label: string
  options: EidosFileFieldTypeOption[]
}

export const EIDOS_FILE_FIELD_TYPE_GROUPS: EidosFileFieldTypeGroup[] = [
  {
    label: "Basic",
    options: [
      {
        value: "text",
        label: "Text",
        description: "Free-form text content",
        keywords: ["string"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.text,
      },
      {
        value: "number",
        label: "Number",
        description: "Values, currency, percent, or progress",
        keywords: ["numeric", "currency", "percent"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.number,
      },
      {
        value: "integer",
        label: "Integer",
        description: "A whole signed 64-bit value",
        keywords: ["whole number", "int64"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.integer,
      },
      {
        value: "checkbox",
        label: "Checkbox",
        description: "A true or false value",
        keywords: ["boolean", "done"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.checkbox,
      },
      {
        value: "select",
        label: "Select",
        description: "Choose one predefined option",
        keywords: ["single choice", "status"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.select,
      },
      {
        value: "multi-select",
        label: "Multi-select",
        description: "Choose multiple predefined options",
        keywords: ["multiple choice", "tags"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS["multi-select"],
      },
      {
        value: "rating",
        label: "Rating",
        description: "A five-star score",
        keywords: ["stars", "score"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.rating,
      },
      {
        value: "date",
        label: "Date",
        description: "A calendar date",
        keywords: ["calendar", "day"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.date,
      },
      {
        value: "datetime",
        label: "Date & time",
        description: "A calendar date with time",
        keywords: ["timestamp", "calendar"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.datetime,
      },
      {
        value: "url",
        label: "URL",
        description: "A clickable web address",
        keywords: ["website", "link"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.url,
      },
      {
        value: "file",
        label: "File",
        description: "Portable file and image references",
        keywords: ["attachment", "asset", "image"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.file,
      },
    ],
  },
  {
    label: "Advanced",
    options: [
      {
        value: "formula",
        label: "Formula",
        description: "Calculate a value from other fields",
        keywords: ["expression", "computed"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.formula,
      },
      {
        value: "relation",
        label: "Relation",
        description: "Connect records in another table",
        keywords: ["link", "reference"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.relation,
      },
      {
        value: "lookup",
        label: "Lookup / rollup",
        description: "Read or aggregate related values",
        keywords: ["aggregate", "relation"],
        icon: EIDOS_FILE_FIELD_TYPE_ICONS.lookup,
      },
    ],
  },
]

/**
 * Canonical presentation order for Field types. Surfaces should filter this
 * registry by capability instead of maintaining their own display order.
 */
export const EIDOS_FILE_FIELD_TYPE_OPTIONS =
  EIDOS_FILE_FIELD_TYPE_GROUPS.flatMap((group) => group.options)

/** Canonical translated-source label for a field type. */
export function eidosFileFieldTypeLabel(type: string): string | undefined {
  return EIDOS_FILE_FIELD_TYPE_OPTIONS.find((option) => option.value === type)
    ?.label
}

export function eidosFileFieldTypeOptions<
  Type extends EidosFileCreatableFieldType,
>(
  allowedTypes: readonly Type[]
): Array<EidosFileFieldTypeOption & { value: Type }> {
  const allowed = new Set<EidosFileCreatableFieldType>(allowedTypes)
  return EIDOS_FILE_FIELD_TYPE_OPTIONS.filter((option) =>
    allowed.has(option.value)
  ) as Array<EidosFileFieldTypeOption & { value: Type }>
}

export function EidosFileFieldTypePicker({
  value,
  onChange,
  allowedTypes,
  disabled = false,
  compact = false,
}: {
  value: EidosFileCreatableFieldType
  onChange: (value: EidosFileCreatableFieldType) => void
  allowedTypes?: readonly EidosFileCreatableFieldType[]
  disabled?: boolean
  compact?: boolean
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const [open, setOpen] = useState(false)
  const [below, setBelow] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!open || interactionMode === "mobile") return
    const update = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      // Use the existing vertical layout when neither side can fit the menu,
      // the parent form's inset and the viewport collision padding.
      setBelow(Math.max(rect.left, window.innerWidth - rect.right) < 372)
    }
    update()
    window.addEventListener("resize", update)
    return () => window.removeEventListener("resize", update)
  }, [open, interactionMode])
  const Indicator = below ? ChevronDown : ChevronRight
  const allowed = allowedTypes ? new Set(allowedTypes) : null
  const availableGroups = EIDOS_FILE_FIELD_TYPE_GROUPS.map((group) => ({
    ...group,
    options: allowed
      ? group.options.filter((option) => allowed.has(option.value))
      : group.options,
  })).filter((group) => group.options.length > 0)
  const selected =
    availableGroups
      .flatMap((group) => group.options)
      .find((option) => option.value === value) ??
    availableGroups[0]?.options[0]

  if (!selected) return null

  return (
    <EidosFileCommandCombobox
      open={open}
      onOpenChange={setOpen}
      searchPlaceholder={t("Search field types…")}
      title={t("Field type")}
      emptyText={t("No matching field type.")}
      side={below ? "bottom" : "right"}
      // Clear the parent form's 16px inset and keep a 4px surface gap.
      sideOffset={below ? 4 : 20}
      collisionPadding={12}
      filter={(value, search, keywords) =>
        [value, ...(keywords ?? [])]
          .join(" ")
          .toLowerCase()
          .includes(search.trim().toLowerCase())
          ? 1
          : 0
      }
      contentClassName="w-[340px] max-w-[calc(100vw-24px)]"
      listClassName="max-h-80"
      trigger={
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-expanded={open}
          data-eidos-file-field-type-trigger={value}
          disabled={disabled}
          className={cn(
            "flex items-center text-xs shadow-none outline-none disabled:opacity-50",
            compact
              ? "eidos-field-property-control eidos-field-property-select-trigger h-7 w-fit max-w-full flex-none justify-end gap-1.5 px-1 text-muted-foreground hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
              : "h-9 w-full gap-2 rounded-md border border-border/70 bg-background px-3 text-left hover:bg-editor-hover focus-visible:ring-1 focus-visible:ring-ring"
          )}
          aria-label={t("Field type")}
        >
          <EidosFileFieldTypeIcon
            type={selected.value}
            className="size-4 shrink-0 text-muted-foreground"
          />
          {compact ? (
            <span className="min-w-0 truncate font-medium text-foreground">
              {t(selected.label)}
            </span>
          ) : (
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">
                {t(selected.label)}
              </span>
              <span className="block truncate text-[10px] text-muted-foreground">
                {t(selected.description)}
              </span>
            </span>
          )}
          <Indicator className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
      }
    >
      {availableGroups.map((group) => (
        <CommandGroup
          key={group.label}
          heading={
            <span className="block px-2 py-1 text-xs font-medium text-muted-foreground">
              {t(group.label)}
            </span>
          }
        >
          {group.options.map((option) => {
            const active = option.value === value
            return (
              <CommandItem
                key={option.value}
                value={option.value}
                keywords={[
                  option.label,
                  t(option.label),
                  option.description,
                  t(option.description),
                  ...option.keywords,
                ]}
                data-eidos-file-field-type={option.value}
                onSelect={() => {
                  onChange(option.value)
                  setOpen(false)
                }}
                className="items-start gap-2 px-2 py-1.5"
              >
                <EidosFileFieldTypeIcon
                  type={option.value}
                  className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1">
                  <span className="eidos-editor-label block font-medium">
                    {t(option.label)}
                  </span>
                  <span className="block text-xs leading-4 text-muted-foreground">
                    {t(option.description)}
                  </span>
                </span>
                {active ? (
                  <Check className="mt-0.5 h-3.5 w-3.5 text-primary" />
                ) : null}
              </CommandItem>
            )
          })}
        </CommandGroup>
      ))}
    </EidosFileCommandCombobox>
  )
}
