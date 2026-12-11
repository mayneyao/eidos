package space.eidos.android

/** A peer may use any unicast IPv4 subnet. TLS pinning identifies the computer. */
internal fun isPeerLanHost(host: String): Boolean {
    val parts = host.split('.')
    if (parts.size != 4 || parts.any { it.isEmpty() || it.any { c -> c !in '0'..'9' } || (it.length > 1 && it[0] == '0') }) return false
    val bytes = parts.map { it.toIntOrNull() ?: return false }
    if (bytes.any { it !in 0..255 }) return false
    return bytes[0] in 1..223
}
