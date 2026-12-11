import type { NetworkInterfaceInfo } from "node:os"
import { isIPv4 } from "node:net"

// The OS supplies local interface addresses. Custom LANs can use unicast
// addresses outside RFC 1918; a prefix alone cannot establish reachability.
export function isPeerLanAddress(address: string): boolean {
  if (!isIPv4(address)) return false
  const first = Number(address.split(".")[0])
  return first > 0 && first < 224 && first !== 127
}

export function peerLanAddresses(
  interfaces: Record<string, NetworkInterfaceInfo[] | undefined>
): string[] {
  const candidates = Object.entries(interfaces).flatMap(([name, entries]) =>
    (entries ?? [])
      .filter(
        (entry) =>
          entry.family === "IPv4" &&
          !entry.internal &&
          isPeerLanAddress(entry.address)
      )
      .map((entry) => ({
        address: entry.address,
        virtual:
          /vethernet|virtual|vmware|vbox|docker|bridge|^br[-\d]|^virbr|^veth|^utun|^tun|^tap|tailscale|zerotier|wireguard|^wg\d|vpn|wsl|hyper-v/i.test(
            name
          ),
      }))
  )
  // Interface names are only a preference: a bridge/VPN may be the usable LAN.
  candidates.sort(
    (a, b) =>
      Number(a.virtual) - Number(b.virtual) ||
      Number(a.address.startsWith("169.254.")) -
        Number(b.address.startsWith("169.254."))
  )
  return [...new Set(candidates.map(({ address }) => address))].slice(0, 8)
}
