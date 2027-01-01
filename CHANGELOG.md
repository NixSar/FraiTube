# Changelog

## 1.5.0 - 2027-01-01

- Sync data can be encrypted, so the storage provider cannot read it. FraiTube asks once, and it can be turned on and off under Encryption in the Sync settings. Your other devices need the code shown there, typed or scanned with the phone.
- Once encryption is on, your other devices send nothing until you enter the code there, and then send what changed meanwhile. Update FraiTube on them first: changes made on 1.4.0 or older stay on that device until then.
- When you turn encryption off, each other device asks before it continues without it.
- A device on which you set up sync sends nothing until you choose whether to encrypt.
- The Sync settings list your other devices, and one you no longer use can be removed.
- "Make a new code" replaces the code, for example after losing a phone.
- FraiTube deletes its old readable sync files. Copies in the provider's trash or version history have to be deleted there.
- FraiTube no longer freezes while it syncs a long history, above all on Android.
- A playlist no longer loses its videos when one of the sync files cannot be read.
- Android: FraiTube asks for the camera when you press "Scan" to read a sync code.

## 1.4.0 - 2026-12-31

- FraiTube can load videos from YouTube in three ways: through the desktop site, the mobile site, or the way YouTube's own app does. If YouTube blocks one, FraiTube tries the others by itself. The next video starts with whichever worked last.
- Under Debugging in Settings you can choose the YouTube connection, and whether each one keeps the same visitor number or gets a new one for every video. Changes apply to the next video you open.
- After you pick another audio language, jumping back plays the new language, even in parts you already watched.
- Android: FraiTube has a new permission to see whether the phone is online. Android needs it to load videos.

## 1.3.0 - 2026-12-30

- A video with more than one audio language has an audio button in the player to pick one, including dubbed and auto-dubbed ones. Videos start in their original language, and the language you pick counts for that video.

## 1.2.8 - 2026-12-29

- Desktop: videos play without short bursts of skipped frames.
- A video keeps playing while it changes to another quality.
- A quality picked while a video reconnects is applied once the video is back.
- A video that waits for data reconnects after 15 seconds instead of 10, and stops with "Try again" after 30 instead of 20.

## 1.2.7 - 2026-12-29

- A star under the playing video adds it to the favorites, and removes it again.
- A video YouTube refuses is no longer saved to a playlist or the history without its title.

## 1.2.6 - 2026-12-22

- The videos under Perhaps This Next and in search results have the same menu as other videos: play in a new window, mark as watched, add to favorites and add to playlist.

## 1.2.5 - 2026-12-20

- A video whose data cannot be fetched is asked for two more times. If that fails as well, the page shows "The video could not be loaded" with a "Try again" button.

## 1.2.4 - 2026-12-17

- A video that gets stuck while buffering recovers by itself. After 20 seconds without success it stops and shows a "Try again" button, which carries on from the same second.
- Android: going to another page keeps the video playing in a small player at the bottom of the screen.
- Android: play, pause, next and previous work from headphones and the lock screen.
- Android: a video in full screen keeps playing when the phone is locked.
- Android: Play in the notification starts a video that was paused before leaving the app.
- Android: the touch that brings up the controls does nothing else, and a touch on the picture does not pause.
- Android: the buttons on the video have round touch areas.
- Volume up to 100% plays without extra sound processing, against crackling.

## 1.2.3 - 2026-12-14

- A video YouTube answers with "Sign in to confirm you're not a bot" is loaded up to three more times, each with a fresh page and token.
- Verbose logging under Debugging in Settings. While it is on, a banner shows on every page, and Settings links to the log folder.
- A search suggestion you pick shows in the search box.
- Android: a video with no picture yet shows a black frame, not Android's grey play circle.

## 1.2.2 - 2026-12-11

- Android: fewer videos that stop with "YouTube is limiting this connection". The playback token is made under the phone browser's own name, so YouTube accepts it.

## 1.2.1 - 2026-12-11

- Fewer videos that stop with "YouTube is limiting this connection": the app tells YouTube that it runs on Electron, and asks for each video's streams with its token.

## 1.2.0 - 2026-12-05

- Playlists: open YouTube playlists from search, channel pages and links, save them, and make your own. A playlist plays through in order, with Previous and Next on the player, in picture-in-picture and in the phone's notification. Playlists sync.
- The Android app checks for a new version, downloads it from GitHub and installs it after you agree.
- A video that stalls or is refused by YouTube reconnects sooner and keeps playing what is buffered, and says when YouTube is limiting the connection.
- New videos loads 8 channels at a time and skips a channel feed that does not exist for a day.
- Reload, Add to playlist and Share on the watch page are icon buttons, so they fit on narrow screens.
- Messages over the video have a dark background, so they read over a bright picture.
- On narrow screens, the watched filter of New videos is a dropdown, so the whole filter bar fits.

## 1.1.0 - 2026-12-05

- Perhaps This Next: YouTube's next videos, listed beside the video. When a video ends, the next one plays; a setting turns this off.
- The side column can be folded down to its icons.

## 1.0.1 - 2026-11-29

- Sync now shows that a sync is running, and an earlier error message goes away as soon as the next sync starts.
- On phones, New videos, History and Subscriptions have smaller headers, and the import and clear buttons of History and Subscriptions are in a ⋮ menu.

## 1.0.0 - 2026-11-28

- Backups are zip files. A 7z backup made by version 0.9.10 or older is restored with version 0.9.10; make a new backup after updating.
- Sync through a WebDAV address, such as a Nextcloud account or a home server, on Windows, Linux and Android. The password is kept encrypted on the device.
- 7-Zip is no longer part of FraiTube. Zip files are read and written with fflate.
- The timeline's frame preview shows while a finger drags it, and a finger tap shows hidden player controls without pausing.
- Android app, for Android 11 and newer: the desktop's screens sized for touch, full screen, picture-in-picture, playback with the screen off, YouTube links from other apps, and sync through a picked folder or a WebDAV address.

## 0.9.10 - 2026-11-27

- Search shows videos and channels together, and suggests searches as you type.
- Going back to a search brings its results back right away.
- Shorts can be shown. Turn on Show Shorts in Settings.
- Settings are in a new order, the most important ones first.
- Clicking the timeline right next to the current position jumps there.

## 0.9.9 - 2026-11-25

- ARM64 versions for Windows and Linux: FraiTube-0.9.9-setup-arm64.exe for Windows on ARM and FraiTube-0.9.9-aarch64.AppImage for ARM64 Linux. The update check downloads the file for the computer's processor.

## 0.9.8 - 2026-11-24

- Back and forward: arrows in the top bar, Alt+Left and Alt+Right, and the mouse side buttons. A page reached by going back or forward returns to where it was scrolled.
- A search button in the search field.
- New window on a video's page opens the start page, not the same video again.

## 0.9.7 - 2026-11-24

- Update check: when FraiTube starts, a banner says when a newer version is out, and the About page checks for updates. Download fetches the installer from GitHub and checks it against GitHub's checksum. On Windows it can then install it, and on Linux it shows the AppImage in its folder. A setting in General turns off the check on start.

## 0.9.6 - 2026-11-24

- Default quality replaces Highest automatic quality: choose Max, any YouTube quality from 4320p to 144p, or Auto. Videos start at the nearest quality they have, and Auto is no longer held at 1080p.

## 0.9.5 - 2026-11-24

- Channel pages: click a channel's name or icon to see its newest videos, with a search field that searches inside the channel.
- Live streams: a Live filter in search, live playback, and the live streams of subscribed channels in New videos.
- A setting for how often New videos refreshes, from every hour to every 24 hours, or only on Refresh.
- Filters on New videos: videos or live streams, unwatched or in progress, date, channel and title.
- Search history under the search box. It syncs, and Settings can turn it off, set how many searches are kept, and clear it.
- Screenshots and a download link in the README.

## 0.9.0 - 2026-11-23

- Favorites: add a video from its ⋮ menu and find it on the Favorites page.
- A ⋮ menu on every video: play in a new window, mark as watched or unwatched, add to favorites.
- Videos are marked as watched once they play to their end.
- New videos shows the last loaded videos at once while it checks for more.
- An About page with the version, license, links, data folder and the projects FraiTube is built on.
- Reload and Share on the watch page, and a clear message when YouTube refuses subtitles.
- A setting to move the video to picture-in-picture when leaving its page.
- Clear buttons ask before clearing.
- Icons in the side column, a one-row player bar with a subtitles menu, and layouts that fit narrow windows.
- The side column has New videos for the video feed and Subscriptions for the channel list.
- Starting FraiTube while it runs opens a new window in the running app.

## 0.8.0 - 2026-11-23

The first version.

- Search for videos and channels, and open a YouTube video link from the search bar.
- A player with chapters, frame previews on the timeline, subtitles and volume up to 200%.
- SponsorBlock segment skipping.
- The video's description, channel and comments under the player.
- Subscriptions without an account, with a feed of new videos and each channel's icon.
- History that remembers where each video stopped, with Continue watching.
- Picture-in-picture in its own always-on-top window.
- Many windows.
- Import of subscriptions and history from FreeTube and NewPipe.
- Sync between computers through a shared folder or rclone.
- Backup to a single 7z file, and restore from it.
- Themes, an accent color and a choice of start page.
