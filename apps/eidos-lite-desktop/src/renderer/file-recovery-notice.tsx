import { FolderOpen, History, RotateCw, ShieldAlert, X } from "lucide-react"

import type { EidosFileIssue } from "../shared/contracts"
import { useEidosLiteI18n } from "./i18n"

interface FileRecoveryNoticeProps {
  issue: EidosFileIssue
  canRetry: boolean
  canReviewHistory: boolean
  onRetry(): void
  onReveal(): void
  onReviewHistory(): void
  onDismiss(): void
}

export function FileRecoveryNotice({
  issue,
  canRetry,
  canReviewHistory,
  onRetry,
  onReveal,
  onReviewHistory,
  onDismiss,
}: FileRecoveryNoticeProps) {
  const { t } = useEidosLiteI18n()
  return (
    <section
      className="file-recovery-notice"
      data-file-issue={issue.reason}
      data-file-local-safe="true"
      role="alert"
    >
      <ShieldAlert />
      <div>
        <header>
          <div>
            <strong>{t(issue.title)}</strong>
            <code>{issue.relativePath}</code>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onDismiss}
            aria-label={t("Dismiss file recovery")}
          >
            <X />
          </button>
        </header>
        <p>{t(issue.message)}</p>
        {issue.diagnosticCode ? <code>{issue.diagnosticCode}</code> : null}
        <small>
          {t("Original local file preserved · No automatic repair")}
        </small>
        <div className="file-recovery-actions">
          {issue.retryable && canRetry ? (
            <button type="button" onClick={onRetry} data-file-retry>
              <RotateCw /> {t("Retry open")}
            </button>
          ) : null}
          {issue.canReveal ? (
            <button type="button" onClick={onReveal} data-file-reveal>
              <FolderOpen /> {t("Reveal file")}
            </button>
          ) : null}
          {issue.canReviewHistory && canReviewHistory ? (
            <button type="button" onClick={onReviewHistory} data-file-history>
              <History /> {t("Review History")}
            </button>
          ) : null}
        </div>
      </div>
    </section>
  )
}
