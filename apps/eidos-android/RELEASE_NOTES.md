# Eidos Android 0.11.2

## "Open on your phone" second Space; clearer sync failures

Scanning a desktop "Open on your phone" invitation for a second Space now works on an already-paired phone: Android asks the desktop to add that Space to this device and opens (or downloads) exactly that Space. If the desktop has not opened that Space, Android says so instead of appearing to succeed.

Sync no longer blindly re-uploads everything when the desktop refuses the sync baseline, and an upload over the desktop's 256 MiB single-request limit now reports the size and what to do next. Your local files are kept in both cases. Expired pairing codes, a Space closed on the desktop, and an unopened Space each explain the next step.

## Install

Download `eidos-android-0.11.2.apk` and check it against `SHA256SUMS`. Install it over 0.11.1 to keep your local Spaces.

Pairing a second Space this way needs a desktop build that supports `existingToken` on `/pair` (Eidos Lite 0.45.0 or later). With older desktops Android reports that the Space is not open rather than failing silently.
