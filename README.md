# FraiTube

[Download](https://github.com/NixSar/FraiTube#download) · [Features](https://github.com/NixSar/FraiTube#features) · [Sync](https://github.com/NixSar/FraiTube#sync-across-your-devices) · [Android](https://github.com/NixSar/FraiTube#android) · [Screenshots](https://github.com/NixSar/FraiTube#screenshots) · [Privacy](https://github.com/NixSar/FraiTube#privacy) · [Known issues](https://github.com/NixSar/FraiTube#known-issues-and-limitations)

**FraiTube is an app for watching YouTube videos on Windows, Linux and Android, without an account and in sync on all your devices.** Your subscriptions, history, favorites, playlists and watch positions live on your own devices and follow you from one to the next.

**[Download FraiTube for Windows, Linux and Android](https://github.com/NixSar/FraiTube/releases/latest)**

On Windows (x64 and ARM), you can also install it with winget:

```
winget install NixSar.FraiTube
```

![New videos from your subscriptions, with the filter bar and Continue watching in the side column](docs/screenshots/new-videos.png)

## Sync across your devices

**Pause a video on your computer and pick it up at the same second on your phone.** Subscribe to a channel on one device and find its new videos on all of them.

FraiTube syncs your **subscriptions, history, watch positions, favorites, playlists, search history and settings**. The sync files go where you choose: a **shared folder** kept by Syncthing or a cloud service, a **WebDAV** address such as a Nextcloud account or a home server, or **any cloud storage through rclone**.

Once that place is set, FraiTube syncs when it starts, every 5 to 60 minutes while it is open, when you close it, or manually.

**No account, no sign-up and no FraiTube server.** Your data goes only to the place you chose.

**Encrypted when you want it.** FraiTube asks when you set up sync, and "Turn on" under Encryption in the Sync settings does it later. Enter the code it shows on your other devices, or scan it with FraiTube on your phone. Until you do, those devices send nothing and keep their changes. Only your devices can then read the sync files. "Turn off" in the same place goes back, and each other device asks before it continues without encryption.

- The storage provider can still see how many devices you sync, when they sync and roughly how much.
- FraiTube deletes its old readable files, but a copy in the provider's trash or version history stays there until you delete it.
- Keep the code. If every device loses it, the encrypted files cannot be opened; the data on your devices stays, and "Make a new code" starts again.
- If you lose a device, press "Make a new code", and change the password of your sync place too, because the lost device has it.

## Why FraiTube

FraiTube builds on what FreeTube and NewPipe made possible. Many thanks to both teams for their wonderful work, which showed that YouTube can be watched freely and privately.

FraiTube's focus is syncing: the same subscriptions, history and watch positions on every computer and phone you use.

The options are pruned on purpose, but are not set in stone. FraiTube stays tight and gives you the best viewing experience instead of a wall of settings.

The developer uses it as their primary way to watch YouTube, so you can rest assured it will be maintained and made to work if it is technically possible by this code and the 3rd party code this app uses.

## Features

- **Sync across all your devices** through a shared folder, WebDAV or rclone, encrypted if you turn it on.
- **Search and watch**, with chapters, frame previews on the timeline and **SponsorBlock** segment skipping.
- **Subtitles** in the font, size, color and position you choose, and **volume up to 200%**.
- **Audio languages**: pick another one, dubbed or auto-dubbed, in videos that have more than one.
- The **description, channel and comments** under every video.
- **Subscriptions without an account**, with new videos fetched every hour or at an interval of up to 24 hours that you choose, or only when you press Refresh, and **filters** for videos or live streams, unwatched or in progress, date, channel and title.
- **History** that remembers where you stopped, with progress shown on every video card and **Continue watching** for unfinished videos.
- **Favorites** for the videos you want to keep at hand.
- **Playlists**: open YouTube playlists from search, a channel's Playlists tab or a pasted link, save them, make your own, and play through any of them with Previous and Next.
- **Search history** under the search box, which syncs and can be turned off or cleared in Settings.
- **Picture-in-picture** in its own always-on-top window.
- **As many windows** as you like.
- **Import subscriptions and history** from FreeTube and NewPipe, merged with what you already have.
- **Backups** to a single zip file.
- On **Android**: full screen, picture-in-picture, playback with the screen off, and YouTube links **shared to FraiTube** from any app. Tapped links open in it too, once allowed under "Open by default" in Android's app settings.

## Screenshots

![A video playing](docs/screenshots/watch.png)

| | |
| --- | --- |
| ![Subscriptions](docs/screenshots/subscriptions.png) | ![Favorites](docs/screenshots/favorites.png) |
| ![Search results](docs/screenshots/search.png) | ![Settings](docs/screenshots/settings.png) |

## Privacy

FraiTube connects to YouTube's and Google's servers to find and play videos, to the SponsorBlock server when you turn SponsorBlock on, and to GitHub to check for a newer version when it starts and on its About page; "Check for updates when FraiTube starts" in Settings turns off the check on start. While you type in the search box, the typed text goes to YouTube's suggestion service; "Suggest searches while typing" in Settings turns this off, and then nothing you type leaves FraiTube until you search. It has no account, no tracking and no usage reports. On a computer every video comes to YouTube as a new visitor, unless YouTube refuses its desktop site and FraiTube goes on in another way. In the other ways, and in the Android app, YouTube sees the videos you watch and your searches as coming from one visitor, as in a browser without an account, so it can link them to each other. The visitor number is never saved, and FraiTube gets a new one each time it starts and whenever YouTube refuses the old one; under Debugging in Settings you can choose for each way whether every video gets a new one. Your subscriptions, history and settings stay on your devices and in the sync folder, WebDAV address or rclone remote you choose. With encryption turned on on all your devices, whoever runs that place cannot read them, and sees only how many devices sync, when, and roughly how much. The Android app uses the camera only while you scan a sync code, and the picture never leaves the phone. The Android app asks GitHub only when you press "Check for updates" on its About page, or when it starts if you turn on "Check for updates when FraiTube starts" in its Settings, which is off on the phone by default; it downloads a new version from GitHub only after you agree.

"Verbose logging", under Debugging at the end of Settings, is off unless you turn it on, and warns you first. While it is on, a banner on every page says so, and FraiTube writes what it does into a log file on your device: the videos you open, your searches, the channels you visit and every request to YouTube with its answer and timing. Passwords and playback tokens are left out. The app never sends the log anywhere; the file is in the `logs` folder of FraiTube's data folder on a computer, and in the app's own storage on a phone, where "Save a copy of the log" gets it out. It holds at most 20 MB, and "Delete log" removes it.

## Known issues and limitations

YouTube limits apps like FraiTube. FraiTube works around these limits as much as it can, but some cannot be avoided.

- **Bot check**: YouTube sometimes asks you to "Sign in to confirm you're not a bot" instead of playing the video. This happens more often in the Android app. FraiTube tries again by itself, in three different ways. If the message stays, try again later.
- **VPN**: YouTube often blocks VPN connections. If videos don't play, switch to another VPN server or turn the VPN off.
- **Skipping**: YouTube makes FraiTube wait before it sends a new part of the video. Skipping ahead or back can take 10 seconds or more.

One limitation is our own choice:

- **Picture-in-picture**: FraiTube opens picture-in-picture as a full player on your computer, with the same subtitles, controls and SponsorBlock skipping as the main window. The video has to load again there, so opening and closing it takes a few seconds.

## Download

Get the latest version from the [Releases page](https://github.com/NixSar/FraiTube/releases).

- Windows: install it with winget:

  ```
  winget install NixSar.FraiTube
  ```

  Or download `FraiTube-<version>-setup.exe`, or `FraiTube-<version>-setup-arm64.exe` for a Windows on ARM computer, and run it. The installer is not signed, so Windows SmartScreen may show "Windows protected your PC"; click "More info", then "Run anyway".
- Linux: download `FraiTube-<version>-x86_64.AppImage`, or `FraiTube-<version>-aarch64.AppImage` for an ARM64 computer, make it executable with `chmod +x FraiTube-*.AppImage` or in its file properties, and run it.
- Android: download `FraiTube-<version>.apk` and open it. Android asks once to allow installing apps from your browser or file manager.

## Android

FraiTube for Android runs on phones and tablets with Android 11 or newer. It has the same screens as the desktop app, sized for touch, and the same subscriptions, history, favorites, playlists, imports and backups. A backup made on one opens on the other.

It syncs through a folder you pick on the phone or through a WebDAV address; rclone is on Windows and Linux. The WebDAV password and the sync code are kept encrypted on the phone.

## Running from the source code

You need pnpm and Node.js 22.13 or newer. Run `pnpm install` once, then double-click start.cmd on Windows or run start.sh on Linux.

## Development

FraiTube is a pnpm workspace: the app is in packages/shell, its parts are in the other folders under packages, and the tests are in tests. The android folder holds the Gradle project of the Android app, for Android 11 and newer. These commands run from the project folder:

- `pnpm dev` starts the app and reloads it as you change the code.
- `pnpm typecheck` checks the types.
- `pnpm lint` checks the code style.
- `pnpm test` runs the tests. They need Node.js 22.13 or newer in the 22 line, or version 24, or 26 and newer.
- `pnpm build` builds the app.
- `pnpm package` builds the app and packs it for the system it runs on: the Windows installer on Windows, the AppImage on Linux. The files land in the release folder.
- `pnpm test:linux` runs on Windows with WSL 2 and its Ubuntu, which needs Node.js 24 and pnpm. It copies the project into Ubuntu, runs the checks above there, makes the AppImage and starts it in a window on the Windows desktop.
- `pnpm start:linux` runs on Windows with the same Ubuntu. It copies the project into Ubuntu, builds the app there and starts it in a window on the Windows desktop.
- `pnpm --filter @fraitube/android-web build` builds the Android app's pages, and `./android/gradlew -p android assembleDebug` then builds the app into android/app/build/outputs/apk. This needs the Android SDK and a Java 17 or newer with its compiler. The app takes its version from package.json.

Every push to main and every pull request is built and checked on Windows and Linux by GitHub Actions. To publish a release:

1. Set the new version in package.json and packages/shell/package.json.
2. Add the version's entry to [CHANGELOG.md](CHANGELOG.md), with a heading such as `## 0.9.0 - 2026-12-15`.
3. Push those changes to main, then push the tag `v<version>`, for example `git tag v0.9.0` and `git push origin v0.9.0`.

GitHub Actions then builds the Windows installer and the AppImage and publishes them as a release, with the CHANGELOG entry as its notes. A tag that does not match both versions stops the release.

The release also gets the Android app, as `FraiTube-<version>.apk`, when the repository has the signing key in its secrets: `ANDROID_KEYSTORE_BASE64` (the key store file as base64), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Without them the release holds the desktop files only.

## Credits

FraiTube uses youtubei.js, googlevideo and bgutils-js by LuanRT, Vue, vue-router, Electron and fflate. Skip segments come from SponsorBlock by Ajay Ramachandran and its contributors, under CC BY-NC-SA 4.0. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for every license.

## License

Copyright (C) 2026 NixSar

FraiTube is free software under the GNU Affero General Public License, version 3 or later. See [LICENSE](LICENSE).

FraiTube is not affiliated with, endorsed by or sponsored by YouTube or Google. YouTube is a trademark of Google LLC.
