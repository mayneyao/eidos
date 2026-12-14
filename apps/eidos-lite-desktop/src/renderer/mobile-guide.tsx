import {
  BatteryFull,
  BookOpen,
  ChevronRight,
  FileText,
  Folder,
  RefreshCw,
  Table2,
  Wifi,
} from "lucide-react"
import QRCode from "qrcode"
import { useEffect, useRef, useState } from "react"
import type { SpaceSnapshot } from "../shared/contracts"
import { useEidosLiteI18n } from "./i18n"
import "./mobile-guide.css"

const installLinks = {
  iOS: "https://testflight.apple.com/join/3TtKPpVz",
  Android: "https://download.eidos.space/android",
}

const platformIconPaths = {
  iOS: "M17.05 12.54c.03 3.1 2.72 4.13 2.75 4.14-.02.07-.43 1.48-1.42 2.94-.86 1.26-1.75 2.51-3.16 2.54-1.39.03-1.84-.82-3.43-.82-1.59 0-2.09.79-3.4.85-1.36.05-2.4-1.36-3.27-2.62-1.78-2.57-3.14-7.26-1.31-10.43.91-1.57 2.53-2.57 4.29-2.6 1.34-.02 2.6.9 3.42.9.82 0 2.36-1.12 3.98-.96.68.03 2.57.27 3.78 2.04-.1.06-2.26 1.32-2.23 4.02zM14.44 4.8c.72-.87 1.21-2.08 1.08-3.29-1.04.04-2.3.69-3.05 1.56-.67.77-1.26 2-1.1 3.18 1.16.09 2.34-.59 3.07-1.45z",
  Android:
    "M17.52 9.48l1.84-3.18a.4.4 0 0 0-.69-.4l-1.86 3.22a11.47 11.47 0 0 0-9.62 0L5.33 5.9a.4.4 0 0 0-.69.4l1.84 3.18A11.16 11.16 0 0 0 1 18.5h22a11.16 11.16 0 0 0-5.48-9.02zM7 15.5a.94.94 0 1 1 0-1.88.94.94 0 0 1 0 1.88zm10 0a.94.94 0 1 1 0-1.88.94.94 0 0 1 0 1.88z",
}

export function MobileGuide({
  space,
}: {
  space: Pick<SpaceSnapshot, "name" | "entries">
}) {
  const { t } = useEidosLiteI18n()
  const [install, setInstall] = useState(false)
  const [platform, setPlatform] = useState<keyof typeof installLinks>("Android")
  const [generation, setGeneration] = useState(0)
  const [issuing, setIssuing] = useState(true)
  const [code, setCode] = useState<{ value: string; qr: string } | null>(null)
  const [stopped, setStopped] = useState(false)
  const [ended, setEnded] = useState(false)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const link = installLinks[platform]
  useEffect(() => {
    if (stopped) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    setError("")
    setIssuing(true)
    const issue = async () => {
      if (!active) return
      try {
        const next = await window.eidosLite.peerSync("space-invite")
        if (!active) return
        if (!next.invitation || !next.qr)
          throw new Error("Missing Space QR code")
        const image = new Image()
        image.src = next.qr
        await image.decode()
        if (!active) return
        setCode({ value: next.invitation, qr: next.qr })
        setEnded(false)
        const poll = async () => {
          try {
            const status = await window.eidosLite.peerSync("status")
            if (!active) return
            if (status.invitationId !== next.invitationId) {
              setCode(null)
              setEnded(true)
              return
            }
          } catch {
            /* Retry status while the guide is open. */
          }
          if (active) timer = setTimeout(() => void poll(), 2000)
        }
        timer = setTimeout(() => void poll(), 2000)
      } catch (cause) {
        if (active) {
          setCode(null)
          setError(String(cause))
        }
      } finally {
        if (active) setIssuing(false)
      }
    }
    void Promise.resolve().then(issue)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [generation, stopped])
  useEffect(() => {
    if (install && canvas.current)
      void QRCode.toCanvas(canvas.current, link, {
        width: 168,
        margin: 4,
      }).catch((cause: unknown) => setError(String(cause)))
  }, [install, link])
  const entries = space.entries
    .filter((entry) => !entry.name.startsWith(".") && !entry.ignored)
    .slice(0, 5)
  return (
    <section
      className="mobile-guide"
      aria-labelledby={
        install ? "mobile-install-heading" : "mobile-space-heading"
      }
    >
      <div className="mobile-guide-layout">
        <div>
          <nav
            className="mobile-guide-steps"
            aria-label={t("Open on your phone")}
          >
            {["Install mobile app", "Open current Space"].map(
              (label, index) => (
                <button
                  key={label}
                  type="button"
                  aria-current={install === (index === 0) ? "step" : undefined}
                  onClick={() => {
                    setInstall(index === 0)
                    setCopied(false)
                    if (index === 1 && !stopped && (ended || error))
                      setGeneration((value) => value + 1)
                  }}
                >
                  {index + 1} · {t(label)}
                </button>
              )
            )}
          </nav>
          <div className="mobile-guide-panels">
            <div aria-hidden={!install}>
              <h1 id="mobile-install-heading">
                {t("Install Eidos on your phone")}
              </h1>
              <p>{t("Scan with your phone’s camera to install Eidos.")}</p>
              <div className="mobile-guide-install">
                <div>
                  <div
                    className="mobile-guide-platform-picker"
                    role="group"
                    aria-label={t("Platform")}
                  >
                    {(["iOS", "Android"] as const).map((os) => (
                      <button
                        key={os}
                        aria-pressed={os === platform}
                        onClick={() => {
                          setPlatform(os)
                          setCopied(false)
                          setError("")
                        }}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d={platformIconPaths[os]} fillRule="evenodd" />
                        </svg>
                        {os}
                      </button>
                    ))}
                  </div>
                  <button
                    className="mobile-guide-link"
                    onClick={() =>
                      void window.eidosLite
                        .openExternalUrl(link)
                        .catch((cause: unknown) => setError(String(cause)))
                    }
                  >
                    {platform === "iOS"
                      ? t("Open TestFlight")
                      : t("Download Android APK")}
                  </button>
                  <button
                    className="mobile-guide-link"
                    onClick={() =>
                      void navigator.clipboard.writeText(link).then(
                        () => setCopied(true),
                        (cause: unknown) => setError(String(cause))
                      )
                    }
                  >
                    {copied ? t("Copied") : t("Copy install link")}
                  </button>
                </div>
                <canvas
                  ref={canvas}
                  role="img"
                  aria-label={t("Installation QR code for {platform}", {
                    platform,
                  })}
                />
              </div>
            </div>
            <div aria-hidden={install}>
              <h1 id="mobile-space-heading">
                {t("Open “{name}” on your phone", { name: space.name })}
              </h1>
              <p>
                {t(
                  stopped
                    ? "This Space is not shared for LAN sync."
                    : "On the same Wi-Fi, scan this code in Eidos to open this Space."
                )}
              </p>
              <div className="mobile-guide-code">
                {code && (
                  <img
                    className="peer-sync-qr"
                    src={code.qr}
                    alt={t("Space QR code")}
                  />
                )}
                {ended && (
                  <p role="status">
                    {t(
                      "This code is no longer valid. Generate a new one to scan."
                    )}
                  </p>
                )}
                <div className="mobile-guide-code-actions">
                  {code && (
                    <button
                      className="mobile-guide-link"
                      aria-disabled={issuing}
                      onClick={() => {
                        if (issuing) return
                        void navigator.clipboard.writeText(code.value).then(
                          () => setCopied(true),
                          (cause: unknown) => setError(String(cause))
                        )
                      }}
                    >
                      {copied ? t("Copied") : t("Copy pairing code")}
                    </button>
                  )}
                  <button
                    className="mobile-guide-link"
                    aria-disabled={issuing}
                    onClick={() => {
                      if (issuing) return
                      setCopied(false)
                      setStopped(false)
                      setGeneration((value) => value + 1)
                    }}
                  >
                    {t("Generate a new code")}
                  </button>
                  {!stopped && (code || ended) && (
                    <button
                      className="mobile-guide-link"
                      disabled={issuing}
                      onClick={async () => {
                        setIssuing(true)
                        try {
                          await window.eidosLite.peerSync("stop")
                          setStopped(true)
                          setCode(null)
                          setEnded(false)
                          setError("")
                        } catch (cause) {
                          setError(String(cause))
                        } finally {
                          setIssuing(false)
                        }
                      }}
                    >
                      {t("Stop sharing this Space")}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="mobile-guide-phone" aria-hidden="true">
          <div className="mobile-guide-status">
            <span>9:41</span>
            <Wifi />
            <BatteryFull />
          </div>
          <div className="mobile-guide-screen">
            <span className="mobile-guide-phone-brand">Eidos</span>
            <h2>{space.name}</h2>
            <div className="mobile-guide-phone-label">{t("Files")}</div>
            {entries.map((entry) => (
              <div className="mobile-guide-phone-row" key={entry.relativePath}>
                {entry.kind === "directory" ? (
                  <Folder />
                ) : entry.kind === "eidos" ? (
                  <Table2 />
                ) : (
                  <FileText />
                )}
                <span>{entry.name}</span>
                <ChevronRight />
              </div>
            ))}
          </div>
          <div className="mobile-guide-phone-nav">
            <span data-active={true}>
              <BookOpen />
              {t("Library")}
            </span>
            <span>
              <RefreshCw />
              {t("Sync")}
            </span>
          </div>
        </div>
      </div>
    </section>
  )
}
