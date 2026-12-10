import { ArrowDown, Plus } from "lucide-react"
import type { EidosFileFieldInfo } from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import {
  EIDOS_FILE_FIELD_TYPE_OPTIONS,
  EidosFileFieldTypeIcon,
} from "./eidos-file-field-type-picker"
import type { GridPaste } from "./grid-range-writes"

export function PasteColumnComparison({
  existing,
  added,
  samples,
  total,
}: {
  existing: readonly EidosFileFieldInfo[]
  added: GridPaste["newFields"]
  samples: string[][]
  total: number
}) {
  const { translate: t } = useEidosFileUI()
  // Keep the insertion boundary in view even when the table has many columns.
  const adjacent = existing.slice(-1)
  const omitted = existing.length - adjacent.length
  const originalHeaders = adjacent.map(({ id, name }) => (
    <th
      key={id}
      scope="col"
      title={name}
      className="w-28 max-w-28 truncate border bg-muted px-2 py-2 text-left font-normal text-muted-foreground"
    >
      {name}
    </th>
  ))
  const prefix = omitted > 0 && (
    <th
      scope="col"
      className="w-8 border bg-muted text-center font-normal text-muted-foreground"
      aria-label={t("{count} earlier columns", { count: omitted })}
    >
      …
    </th>
  )
  const fixedColumns = adjacent.length + (omitted > 0 ? 1 : 0)
  return (
    <div
      className="overflow-x-auto pb-1"
      tabIndex={0}
      role="region"
      aria-label={t("Field preview")}
    >
      <div className="w-max min-w-full text-sm">
        <div className="mb-1.5 text-xs font-medium text-muted-foreground">
          {t("Before paste")}
        </div>
        {fixedColumns > 0 && (
          <table
            aria-label={t("Before paste")}
            className="table-fixed border-collapse"
          >
            <thead>
              <tr>
                {prefix}
                {originalHeaders}
              </tr>
            </thead>
          </table>
        )}
        <div className="my-2 flex items-center gap-2">
          <ArrowDown
            className="size-4 text-muted-foreground"
            aria-hidden="true"
          />
          <span className="text-xs font-medium">{t("After paste")}</span>
          <span className="text-xs text-muted-foreground">
            {t("Fields to create ({count})", { count: added.length })}
          </span>
        </div>
        <table
          aria-label={t("After paste")}
          className="table-fixed border-collapse"
        >
          <thead>
            <tr>
              {prefix}
              {originalHeaders}
              {added.map((field) => (
                <th
                  key={field.name}
                  scope="col"
                  className="border border-(--success-border) bg-[color-mix(in_oklab,var(--success)_18%,var(--popover))] px-2 py-2 text-left align-top font-medium text-(--success)"
                >
                  <div className="flex w-32 items-center gap-1">
                    <Plus className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate" title={field.name}>
                      {field.name}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-1 text-xs font-normal text-muted-foreground">
                    <EidosFileFieldTypeIcon
                      type={field.type}
                      className="size-3.5 shrink-0"
                    />
                    {t(
                      EIDOS_FILE_FIELD_TYPE_OPTIONS.find(
                        (option) => option.value === field.type
                      )?.label ?? field.type
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {samples.map((row, i) => (
              <tr key={i}>
                {fixedColumns > 0 && i === 0 && (
                  <th
                    colSpan={fixedColumns}
                    rowSpan={samples.length}
                    className="pr-2 pt-2 text-right align-top text-xs font-normal text-muted-foreground"
                  >
                    {t("Preview")}
                    {total > samples.length && (
                      <>
                        {" "}
                        · 1–{samples.length} / {total}
                      </>
                    )}
                  </th>
                )}
                {added.map((field, j) => (
                  <td
                    key={field.name}
                    className="border border-(--success-border) bg-(--success-surface) px-2 py-1"
                  >
                    <div className="w-32 truncate" title={row[j]}>
                      {row[j]}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
