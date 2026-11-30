## What's new

### Set up Eidos on your phone

Choose **Help → Open on your phone** in Lite. The guide has install links for iOS and Android and a pairing code for the current Space. On the same Wi-Fi network, scan the code in the mobile app. You can generate a fresh code from the same screen.

### Connect to an existing synced Space

When setting up sync for a local folder, choose **Remote Space → Use existing** and enter the sync password for the encrypted Space you select. The list shows when each Space last changed, so you can tell apart entries with the same name. If an update time is unavailable, Lite labels the creation time instead.

## Improvements

### Sync edits across computers

When you edit the same `.eidos` database on two computers in turn, Lite can reuse database history already on the sync server. This cuts down on repeat uploads, especially when the database is large and each edit is small. Lite also makes fewer requests when several sync actions start together.

In our staging test, alternating edits between two copies of the same database cut the median encrypted sync round trip to about half its previous duration.

### Browse a large Files catalog

Files keeps a local index on each device. Once the index is built, you can filter, sort, and turn pages without rescanning the folder each time. To pick up changes made in Finder or another app, click the refresh button beside the folder name in Files.

### Create the first local version

Enabling version history now stages the whole Space in one pass. This reduces the time spent preparing the first checkpoint in folders with thousands of files. Your ignore rules still apply.

In a local test with 10,000 Markdown files, Lite created the first version in about five seconds.
