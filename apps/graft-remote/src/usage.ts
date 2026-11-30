import { DurableObject } from "cloudflare:workers"

const RESERVATION_TTL_MS = 24 * 60 * 60 * 1000

interface BytesRow {
  [key: string]: SqlStorageValue
  bytes: number
}

interface TotalsRow {
  [key: string]: SqlStorageValue
  used_bytes: number
  reserved_bytes: number
}

interface MinExpiryRow {
  [key: string]: SqlStorageValue
  min_expires_at: number | null
}

interface ReservationRow {
  [key: string]: SqlStorageValue
  id: string
  repository_id: string
  path: string
  bytes: number
}

export interface SyncUsageSummary {
  usedBytes: number
  reservedBytes: number
  quotaBytes: number
  remainingBytes: number
}

export type SyncUsageReservationResult =
  | {
      ok: true
      reservationId: string | null
      alreadyTracked: boolean
      wouldExceed: boolean
      summary: SyncUsageSummary
    }
  | {
      ok: false
      reason: "quota_exceeded"
      summary: SyncUsageSummary
    }

export class SyncUsageDurableObject extends DurableObject<Env> {
  private nextExpiryAt: number | null = null

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS immutable_objects (" +
        "repository_id TEXT NOT NULL, " +
        "path TEXT NOT NULL, " +
        "bytes INTEGER NOT NULL CHECK (bytes >= 0), " +
        "created_at INTEGER NOT NULL, " +
        "PRIMARY KEY (repository_id, path))"
    )
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS byte_reservations (" +
        "id TEXT PRIMARY KEY, " +
        "repository_id TEXT NOT NULL, " +
        "path TEXT NOT NULL, " +
        "bytes INTEGER NOT NULL CHECK (bytes >= 0), " +
        "expires_at INTEGER NOT NULL, " +
        "created_at INTEGER NOT NULL)"
    )
    this.ctx.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS idx_byte_reservations_expiry " +
        "ON byte_reservations(expires_at)"
    )
    this.ctx.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS idx_byte_reservations_path " +
        "ON byte_reservations(repository_id, path)"
    )
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS deleted_repositories (repository_id TEXT PRIMARY KEY)"
    )
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS usage_totals (" +
        "id INTEGER PRIMARY KEY CHECK (id = 1), " +
        "used_bytes INTEGER NOT NULL CHECK (used_bytes >= 0), " +
        "reserved_bytes INTEGER NOT NULL CHECK (reserved_bytes >= 0))"
    )
    this.ctx.storage.sql.exec(
      // An older Worker can change the ledger during a deployment rollback.
      // Reconcile once per DO activation before trusting the materialized row.
      "INSERT OR REPLACE INTO usage_totals(id, used_bytes, reserved_bytes) " +
        "VALUES (1, " +
        "(SELECT COALESCE(SUM(bytes), 0) FROM immutable_objects), " +
        "(SELECT COALESCE(SUM(bytes), 0) FROM byte_reservations))"
    )
    this.refreshNextExpiry()
  }

  reserve(input: {
    reservationId: string
    repositoryId: string
    path: string
    bytes: number
    quotaBytes: number
    enforce: boolean
  }): SyncUsageReservationResult {
    validateInput(input)
    return this.ctx.storage.transactionSync(() => {
      if (this.repositoryDeleted(input.repositoryId))
        throw new RangeError("Repository was deleted")
      const now = Date.now()
      this.removeExpired(now)
      if (this.objectExists(input.repositoryId, input.path)) {
        return {
          ok: true,
          reservationId: null,
          alreadyTracked: true,
          wouldExceed: false,
          summary: this.readSummary(input.quotaBytes),
        }
      }

      const existing = this.pathReservation(input.repositoryId, input.path)
      if (existing !== undefined) {
        if (existing.bytes !== input.bytes) {
          throw new RangeError("Existing reservation size does not match")
        }
        const expiresAt = now + RESERVATION_TTL_MS
        this.ctx.storage.sql.exec(
          "UPDATE byte_reservations SET expires_at = ? WHERE id = ?",
          expiresAt,
          existing.id
        )
        this.refreshNextExpiry()
        const summary = this.readSummary(input.quotaBytes)
        return {
          ok: true,
          reservationId: existing.id,
          alreadyTracked: false,
          wouldExceed:
            summary.usedBytes + summary.reservedBytes > input.quotaBytes,
          summary,
        }
      }

      const before = this.readSummary(input.quotaBytes)
      const wouldExceed =
        before.usedBytes + before.reservedBytes + input.bytes > input.quotaBytes
      if (wouldExceed && input.enforce) {
        return { ok: false, reason: "quota_exceeded", summary: before }
      }
      const expiresAt = now + RESERVATION_TTL_MS
      const inserted = this.ctx.storage.sql
        .exec<BytesRow>(
          "INSERT OR IGNORE INTO byte_reservations(" +
            "id, repository_id, path, bytes, expires_at, created_at" +
            ") VALUES (?, ?, ?, ?, ?, ?) RETURNING bytes",
          input.reservationId,
          input.repositoryId,
          input.path,
          input.bytes,
          expiresAt,
          now
        )
        .toArray()
      if (inserted.length > 0) {
        this.adjustTotals(0, inserted[0]!.bytes)
        if (this.nextExpiryAt === null || expiresAt < this.nextExpiryAt) {
          this.nextExpiryAt = expiresAt
        }
      }
      const afterReserved =
        before.reservedBytes + (inserted.length > 0 ? inserted[0]!.bytes : 0)
      return {
        ok: true,
        reservationId: input.reservationId,
        alreadyTracked: false,
        wouldExceed,
        summary: {
          usedBytes: before.usedBytes,
          reservedBytes: afterReserved,
          quotaBytes: input.quotaBytes,
          remainingBytes: Math.max(
            0,
            input.quotaBytes - before.usedBytes - afterReserved
          ),
        },
      }
    })
  }

  commit(input: {
    reservationId: string
    actualBytes: number
    quotaBytes: number
  }): SyncUsageSummary {
    validateBytes(input.actualBytes, "actualBytes")
    validateBytes(input.quotaBytes, "quotaBytes")
    return this.ctx.storage.transactionSync(() => {
      this.removeExpired(Date.now())
      const reservation = this.ctx.storage.sql
        .exec<ReservationRow>(
          "SELECT repository_id, path, bytes FROM byte_reservations WHERE id = ?",
          input.reservationId
        )
        .toArray()[0]
      if (reservation === undefined) return this.readSummary(input.quotaBytes)
      this.recordObject(
        reservation.repository_id,
        reservation.path,
        input.actualBytes
      )
      this.removePathReservations(reservation.repository_id, reservation.path)
      return this.readSummary(input.quotaBytes)
    })
  }

  observeExisting(input: {
    repositoryId: string
    path: string
    actualBytes: number
    quotaBytes: number
  }): SyncUsageSummary {
    validateObjectIdentity(input.repositoryId, input.path)
    validateBytes(input.actualBytes, "actualBytes")
    validateBytes(input.quotaBytes, "quotaBytes")
    return this.ctx.storage.transactionSync(() => {
      if (this.repositoryDeleted(input.repositoryId))
        return this.readSummary(input.quotaBytes)
      this.removeExpired(Date.now())
      this.recordObject(input.repositoryId, input.path, input.actualBytes)
      this.removePathReservations(input.repositoryId, input.path)
      return this.readSummary(input.quotaBytes)
    })
  }

  release(reservationId: string, quotaBytes: number): SyncUsageSummary {
    validateIdentifier(reservationId, "reservationId")
    validateBytes(quotaBytes, "quotaBytes")
    return this.ctx.storage.transactionSync(() => {
      const removed = this.ctx.storage.sql
        .exec<BytesRow>(
          "DELETE FROM byte_reservations WHERE id = ? RETURNING bytes",
          reservationId
        )
        .toArray()
      if (removed.length > 0) {
        this.adjustTotals(0, -removed.reduce((sum, row) => sum + row.bytes, 0))
        this.refreshNextExpiry()
      }
      this.removeExpired(Date.now())
      return this.readSummary(quotaBytes)
    })
  }

  renewPath(input: {
    repositoryId: string
    path: string
    quotaBytes: number
  }): SyncUsageSummary {
    validateObjectIdentity(input.repositoryId, input.path)
    validateBytes(input.quotaBytes, "quotaBytes")
    return this.ctx.storage.transactionSync(() => {
      const now = Date.now()
      this.removeExpired(now)
      this.ctx.storage.sql.exec(
        "UPDATE byte_reservations SET expires_at = ? " +
          "WHERE repository_id = ? AND path = ?",
        now + RESERVATION_TTL_MS,
        input.repositoryId,
        input.path
      )
      this.refreshNextExpiry()
      return this.readSummary(input.quotaBytes)
    })
  }

  releasePath(input: {
    repositoryId: string
    path: string
    quotaBytes: number
  }): SyncUsageSummary {
    validateObjectIdentity(input.repositoryId, input.path)
    validateBytes(input.quotaBytes, "quotaBytes")
    return this.ctx.storage.transactionSync(() => {
      this.removePathReservations(input.repositoryId, input.path)
      this.removeExpired(Date.now())
      return this.readSummary(input.quotaBytes)
    })
  }

  summary(quotaBytes: number): SyncUsageSummary {
    validateBytes(quotaBytes, "quotaBytes")
    return this.ctx.storage.transactionSync(() => {
      this.removeExpired(Date.now())
      return this.readSummary(quotaBytes)
    })
  }

  purgeRepository(repositoryId: string): void {
    validateIdentifier(repositoryId, "repositoryId")
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO deleted_repositories(repository_id) VALUES (?)",
        repositoryId
      )
      const removedReservations = this.ctx.storage.sql
        .exec<BytesRow>(
          "DELETE FROM byte_reservations WHERE repository_id = ? RETURNING bytes",
          repositoryId
        )
        .toArray()
      const removedObjects = this.ctx.storage.sql
        .exec<BytesRow>(
          "DELETE FROM immutable_objects WHERE repository_id = ? RETURNING bytes",
          repositoryId
        )
        .toArray()
      const usedDelta = -removedObjects.reduce((sum, row) => sum + row.bytes, 0)
      const reservedDelta = -removedReservations.reduce(
        (sum, row) => sum + row.bytes,
        0
      )
      if (usedDelta !== 0 || reservedDelta !== 0) {
        this.adjustTotals(usedDelta, reservedDelta)
      }
      if (removedReservations.length > 0) {
        this.refreshNextExpiry()
      }
    })
  }

  private repositoryDeleted(repositoryId: string): boolean {
    return (
      this.ctx.storage.sql
        .exec(
          "SELECT 1 FROM deleted_repositories WHERE repository_id = ?",
          repositoryId
        )
        .toArray().length > 0
    )
  }

  private recordObject(
    repositoryId: string,
    path: string,
    actualBytes: number
  ): void {
    const inserted = this.ctx.storage.sql
      .exec<BytesRow>(
        "INSERT OR IGNORE INTO immutable_objects(" +
          "repository_id, path, bytes, created_at" +
          ") VALUES (?, ?, ?, ?) RETURNING bytes",
        repositoryId,
        path,
        actualBytes,
        Date.now()
      )
      .toArray()
    if (inserted.length > 0) {
      this.adjustTotals(inserted[0]!.bytes, 0)
    }
  }

  private removePathReservations(repositoryId: string, path: string): void {
    const removed = this.ctx.storage.sql
      .exec<BytesRow>(
        "DELETE FROM byte_reservations WHERE repository_id = ? AND path = ? RETURNING bytes",
        repositoryId,
        path
      )
      .toArray()
    if (removed.length > 0) {
      this.adjustTotals(0, -removed.reduce((sum, row) => sum + row.bytes, 0))
      this.refreshNextExpiry()
    }
  }

  private removeExpired(now: number): void {
    if (this.nextExpiryAt === null || now < this.nextExpiryAt) return
    const expired = this.ctx.storage.sql
      .exec<ReservationRow>(
        "SELECT id, repository_id, path, bytes " +
          "FROM byte_reservations WHERE expires_at <= ?",
        now
      )
      .toArray()
    for (const reservation of expired) {
      // An expired reservation may represent an R2 write that completed just
      // before the Worker lost its usage-commit response. Converting it to
      // measured usage is deliberately fail-closed; reconciliation can remove
      // a false positive, while silently releasing it could oversell storage.
      this.recordObject(
        reservation.repository_id,
        reservation.path,
        reservation.bytes
      )
      const removed = this.ctx.storage.sql
        .exec<BytesRow>(
          "DELETE FROM byte_reservations WHERE id = ? RETURNING bytes",
          reservation.id
        )
        .toArray()
      if (removed.length > 0) {
        this.adjustTotals(0, -removed[0]!.bytes)
      }
    }
    this.refreshNextExpiry()
  }

  private refreshNextExpiry(): void {
    const row = this.ctx.storage.sql
      .exec<MinExpiryRow>(
        "SELECT MIN(expires_at) AS min_expires_at FROM byte_reservations"
      )
      .one()
    this.nextExpiryAt = row.min_expires_at
  }

  private adjustTotals(usedDelta: number, reservedDelta: number): void {
    if (usedDelta === 0 && reservedDelta === 0) return
    this.ctx.storage.sql.exec(
      "UPDATE usage_totals SET used_bytes = used_bytes + ?, reserved_bytes = reserved_bytes + ? WHERE id = 1",
      usedDelta,
      reservedDelta
    )
  }

  private objectExists(repositoryId: string, path: string): boolean {
    return (
      this.ctx.storage.sql
        .exec<BytesRow>(
          "SELECT bytes FROM immutable_objects " +
            "WHERE repository_id = ? AND path = ?",
          repositoryId,
          path
        )
        .toArray().length === 1
    )
  }

  private pathReservation(
    repositoryId: string,
    path: string
  ): ReservationRow | undefined {
    return this.ctx.storage.sql
      .exec<ReservationRow>(
        "SELECT id, repository_id, path, bytes FROM byte_reservations " +
          "WHERE repository_id = ? AND path = ? ORDER BY created_at LIMIT 1",
        repositoryId,
        path
      )
      .toArray()[0]
  }

  private readSummary(quotaBytes: number): SyncUsageSummary {
    const row = this.ctx.storage.sql
      .exec<TotalsRow>(
        "SELECT used_bytes, reserved_bytes FROM usage_totals WHERE id = 1"
      )
      .one()
    const usedBytes = row.used_bytes
    const reservedBytes = row.reserved_bytes
    validateBytes(usedBytes, "usedBytes")
    validateBytes(reservedBytes, "reservedBytes")
    return {
      usedBytes,
      reservedBytes,
      quotaBytes,
      remainingBytes: Math.max(0, quotaBytes - usedBytes - reservedBytes),
    }
  }
}

function validateInput(input: {
  reservationId: string
  repositoryId: string
  path: string
  bytes: number
  quotaBytes: number
}): void {
  validateIdentifier(input.reservationId, "reservationId")
  validateObjectIdentity(input.repositoryId, input.path)
  validateBytes(input.bytes, "bytes")
  validateBytes(input.quotaBytes, "quotaBytes")
}

function validateObjectIdentity(repositoryId: string, path: string): void {
  validateIdentifier(repositoryId, "repositoryId")
  validateIdentifier(path, "path")
}

function validateIdentifier(value: string, field: string): void {
  if (!value || value.length > 2_048 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new RangeError(`Invalid ${field}`)
  }
}

function validateBytes(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative safe integer`)
  }
}
