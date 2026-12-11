import { useState } from "react"
import type { CreateEidosFileSourceFieldInput } from "@eidos.space/eidos-file"
import { EidosFileFieldCreatePicker } from "@eidos.space/eidos-file-ui"

const types = [
  "text",
  "number",
  "integer",
  "checkbox",
  "select",
  "multi-select",
  "rating",
  "date",
  "datetime",
  "url",
] as const

export function FilePropertiesCreate({
  disabled,
  onCreate,
  onCancel,
}: {
  disabled: boolean
  onCreate(input: CreateEidosFileSourceFieldInput): Promise<void>
  onCancel(): void
}) {
  const [name, setName] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <EidosFileFieldCreatePicker
      name={name}
      setName={setName}
      availableTypes={types}
      busy={saving || disabled}
      error={error}
      onChoose={async (type, name) => {
        if (type === "formula" || type === "relation" || type === "lookup")
          return
        setSaving(true)
        setError(null)
        try {
          await onCreate({
            type,
            name,
            ...(type === "multi-select"
              ? { storageCodec: "json_array" as const }
              : {}),
            ...(type === "select" || type === "multi-select"
              ? { property: { options: [] } }
              : {}),
          })
          onCancel()
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setSaving(false)
        }
      }}
    />
  )
}
