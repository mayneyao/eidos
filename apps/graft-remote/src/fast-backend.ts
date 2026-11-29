import {
  openCloudflareRepository,
  type CloudflareRepositoryStorage,
  type RepositoryDurableObject as GraftRepositoryDurableObject,
} from "@eidos.space/graft-remote-cloudflare"

import { createBurstCachedLoader } from "./burst-cache"
import type { RepositoryProfile } from "./directory"

export const ENCRYPTED_OBJECT_CACHE_TTL_MS = 10_000
const ENCRYPTED_OBJECT_CACHE_MAX_ENTRIES = 2_048

export type EncryptedObjectRecord = NonNullable<
  Awaited<ReturnType<GraftRepositoryDurableObject["getEncryptedObject"]>>
>

export type EncryptedObjectLookup = (input: {
  metadata: DurableObjectStub<GraftRepositoryDurableObject>
  repositoryId: string
  path: string
}) => Promise<EncryptedObjectRecord | null>

export function createEncryptedObjectBurstCache(
  options: {
    ttlMs?: number
    maxEntries?: number
    now?: () => number
  } = {}
): EncryptedObjectLookup {
  return createBurstCachedLoader(
    async (input: {
      metadata: DurableObjectStub<GraftRepositoryDurableObject>
      repositoryId: string
      path: string
    }) => await input.metadata.getEncryptedObject(input.path),
    ({ repositoryId, path }) => repositoryId + "\0" + path,
    {
      ttlMs: options.ttlMs ?? ENCRYPTED_OBJECT_CACHE_TTL_MS,
      maxEntries: options.maxEntries ?? ENCRYPTED_OBJECT_CACHE_MAX_ENTRIES,
      now: options.now,
      // Only published immutable encrypted objects are cached; negative lookups
      // are never cached because an upload may publish the object immediately.
      cacheValue: (record) => record !== null,
    }
  )
}

export async function openOptimizedCloudflareRepository(
  storage: CloudflareRepositoryStorage,
  repositoryId: string,
  knownProfile: RepositoryProfile | undefined,
  objectLookup: EncryptedObjectLookup
) {
  // Only this request's already admitted repository can use the directory
  // observation. All storage and protocol operations stay in the Graft adapter.
  const repositories = new Proxy(storage.repositories, {
    get(namespace, property) {
      if (property !== "getByName") return boundMember(namespace, property)
      return (id: string) => {
        const stub = namespace.getByName(id)
        if (id !== repositoryId) return stub
        return new Proxy(stub, {
          get(target, method) {
            if (method === "getProfile" && knownProfile !== undefined)
              return async () => knownProfile
            if (
              method === "registerProfile" &&
              knownProfile?.profile === "plain"
            )
              return (profile: RepositoryProfile) =>
                profile.profile === "plain"
                  ? Promise.resolve(true)
                  : target.registerProfile(profile)
            if (method === "getEncryptedObject")
              return (path: string) =>
                objectLookup({ metadata: target, repositoryId, path })
            return boundMember(target, method)
          },
        })
      }
    },
  })
  const backend = await openCloudflareRepository(
    { objects: storage.objects, repositories },
    repositoryId
  )
  const resolvedProfile: RepositoryProfile = backend.encryption ?? {
    profile: "plain",
  }
  return {
    backend,
    resolvedProfile,
    backfillNeeded: knownProfile === undefined,
  }
}

function boundMember(target: object, property: PropertyKey): unknown {
  const member: unknown = Reflect.get(target, property, target)
  return typeof member === "function"
    ? (...args: unknown[]) => Reflect.apply(member, target, args)
    : member
}
