import { useEffect, useState } from "react"
import type { PiActivity, PiChangeSet } from "../../../shared/agent/pi"
import type { SpaceReference } from "../../../shared/agent/agent-references"
import { useEidosLiteI18n } from "../../i18n"
import { describe } from "../conversation/agent-work"

export function ChangeRow({
  spaceId,
  call,
  disabled,
  attach,
  open,
}: {
  spaceId: string
  call: PiActivity
  disabled: boolean
  attach: (items: SpaceReference[]) => void
  open?: (ref: SpaceReference) => void
}) {
  const { t } = useEidosLiteI18n()
  const [data, setData] = useState<PiChangeSet | null>()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const id = call.changeId!
  useEffect(() => {
    let live = true
    window.eidosLite.piChangeSet(spaceId, id).then(
      (result) => {
        if (live) setData(result)
      },
      () => {
        if (live) setData(null)
      }
    )
    return () => {
      live = false
    }
  }, [spaceId, id])
  const undo = async () => {
    setPending(true)
    try {
      const result = await window.eidosLite.piChangeSet(spaceId, id, true)
      setData(result)
      setFailed(result?.status !== "undone")
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }
  const ref = data && {
    path: data.path,
    table: data.table,
    tableId: data.tableId,
    rowIds: data.rowIds?.length ? data.rowIds : undefined,
  }
  return (
    <div className="pi-change-row">
      <button disabled={!open || !ref} onClick={() => ref && open?.(ref)}>
        {describe(call, t)}
      </button>
      {!!data?.fields?.length && <small>{data.fields.join(", ")}</small>}
      {data?.samples?.map((sample, i) => (
        <small className="pi-change-sample" key={i}>
          {sample}
        </small>
      ))}
      {data?.status === "undone" ? (
        <small>{t("Run undone")}</small>
      ) : (
        <>
          {ref?.rowIds && (
            <button onClick={() => attach([ref])}>{t("Add to chat")}</button>
          )}
          {data?.status === "available" && (
            <button disabled={disabled || pending} onClick={() => void undo()}>
              {t(pending ? "Undoing changes…" : "Undo this run")}
            </button>
          )}
          {data === null && <small>{t("Unavailable")}</small>}
          {failed && (
            <small role="alert">
              {t("Could not undo. Check for newer changes or unsaved edits.")}
            </small>
          )}
        </>
      )}
    </div>
  )
}
