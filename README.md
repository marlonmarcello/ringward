<p align="center"><img src="src/ui/assets/icon.png" width="104" height="104" alt=""></p>

<h1 align="center">Ringward</h1>

<p align="center">An Elden Ring mod manager for Windows. Organize your loadout, review conflicts, and launch through Mod Engine 3.</p>

<p align="center">
  <a href="https://github.com/marlonmarcello/ringward/releases">Download for Windows</a>
  · <a href="#getting-started">Getting started</a>
  · <a href="#nexus-integration">Nexus integration</a>
  · <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center"><img src="src/ui/assets/main.png" width="960" alt="Ringward loadout showing mod priority, search, and compatibility checks"></p>

## What Ringward does

| Feature | What you can do |
| --- | --- |
| **Profiles and load order** | Keep separate loadouts, reorder mods by dragging or entering a position, and search or filter by enabled status. The built-in **Vanilla** profile is always available. |
| **Mod library** | Import ZIP, supported 7z or RAR archives, and extracted folders. Ringward detects asset roots, flags unknown layouts, and checks for duplicate files and content. |
| **Regulation automation** | Combine `regulation.bin` files and Smithbox CSV patches using Smithbox definitions. Review competing edits, then let load order resolve the approved conflicts. Build a standalone file or have Ringward build it at launch. |
| **Character presets** | Paste or import JSON from **Elden Sliders** and **Elden Bling Sliders**. Add, replace, or remove entries in the selected save’s in-game Favorites. Ringward backs up the save before each edit. |
| **Save backups** | Keep an isolated save per profile, take manual or automatic snapshots, and restore an earlier snapshot while preserving all current saves. Rename, delete, or open a snapshot from its Manage menu. |
| **ReShade** | Install the standard runtime and managed shader collections, then import a preset archive or INI. Presets are independent of gameplay profiles. Tutorial progress, overlay settings, and saved preset edits carry over between launches. |
| **[Nexus integration](#nexus-integration)** | Link imported mods to their Nexus pages. Connect an optional API key for checksum matching, thumbnails, and cached mod details. |

## Getting started

1. Choose a Windows x64 download from [GitHub Releases](https://github.com/marlonmarcello/ringward/releases).
   - **Installer (`*-setup.exe`)**. Run setup and follow the wizard. Launch Ringward from the Start menu.
   - **Portable ZIP (`*-win-x64.zip`)**. Extract the whole archive and run `Ringward.exe` inside `win-unpacked`.

   Both builds are unsigned and use the same Ringward app data folder for settings, mods, and backups.
2. In **Settings → Game & loader**, confirm the Steam copy of Elden Ring. If ME3 is missing, choose **Install ME3** or point Ringward at an existing `me3.exe`.
3. On Nexus Mods, choose **Manual download** in your browser. In Ringward, drop the archive or an extracted folder onto **Loadout**, or choose **Import mod** to select a file.
4. Click a mod row and choose **Manage** to select an asset folder, configure DLLs, or select CSV patches. Mods farther down the load order have higher priority.
5. For mods with regulation edits, install **Smithbox** in Settings and select **Review & build**. Then choose **Launch offline** to start with your loadout.

For a standard Steam launch, choose **Vanilla** and unselect any active ReShade preset. **Settings → Game options → Startup logos** controls the logos for ME3 launches.

## Nexus integration

Ringward works with files you download in your browser. You can import mods and link them to Nexus pages without an account or API key.

### Link a mod to its page

- **Review suggestions.** Open **Mod library → Find Nexus matches**. Ringward suggests pages from archive names. Check each suggested page in your browser, then confirm or dismiss the selected matches.
- **Add or correct a link.** Click a mod row in **Mod library** and choose **Manage**. Under **Nexus Mods**, paste an Elden Ring mod URL or ID and choose **Link page**. Use **Change** or **Unlink** to correct an existing link. Changes apply across profiles.
- **Visit a linked page.** Click the mod row and choose **Nexus page** to open it in your browser.

### Match exact files with an optional API key

Open **Settings → Nexus Mods → Connect** to save a personal API key using Windows encryption. **Identify new archives** sends the archive’s MD5 checksum to Nexus after import. The archive stays on your computer. Turn this option off for manual checks, or choose **Identify existing mods** to scan your library.

A page link identifies the mod. A unique checksum match also identifies the installed file and version. For example, REVENANT Grim and Lush share a Nexus page but have different files.

Connected accounts load titles, thumbnails, and mod details. Previously viewed details are available offline. To undo a custom title, open the mod in **Mod library**, choose **Manage → Use Nexus name**, and save.

Personal API keys are for testing and personal use. See the [Nexus Mods API policy](https://help.nexusmods.com/article/114-api-acceptable-use-policy).

## Storage and archive imports

**Settings → Storage** lets you move the data folder, mods and ReShade packs, or save backups independently. Choose an empty local folder. Ringward verifies the transfer and restarts. You can keep a safety copy (selected by default) or remove verified originals. Changed or locked originals are kept. Custom locations stay in place when you move the data folder. **Use default** requires an empty destination, so move any previous safety copy aside first. App caches, update downloads, and `storage-location.json` stay in `%APPDATA%\Ringward`.

The library is the single folder shown under **Mods & ReShade packs**. By default it lives in `library` under application data. Ringward organizes it into two subfolders.

- **`archives/`** stores original ZIP, RAR and 7z downloads.
- **`mods/`** holds extracted mods and imported folders under readable lowercase names. Mods with the same name get separate folders, such as `armor` and `armor (2)`. Names inside each mod keep their original case.

Close Elden Ring before the first launch after upgrading. Ringward reorganizes existing mod folders automatically, keeping profile assignments and load order. Update any absolute paths you set in external tools or mod configs.

Confirming an import moves archives and folders after Ringward verifies the copy and saves the mod. Select **Keep a copy in the original location** to leave the source in place. Duplicates, failed imports and loose files stay at their source.

Click any mod row to see **In your library** and the actions along the bottom. **Open folder** opens the extracted files. When the original archive is available, **Open archive** uses the default Windows app and **Show in Explorer** selects the archive. Import the same archive again to restore a missing copy without adding another mod. Older imports without a fingerprint require matching extracted contents.

The trash icon in **Loadout** removes a mod from the current profile after confirmation. To remove the extracted files and all profile entries, open the mod in **Mod library** and choose **Delete from library**. Ringward keeps the original archive.

The data folder can be on a different local drive from Elden Ring. Prefer a short path on a local SSD with enough room for launch files and backups, and keep the drive available while playing. Network storage is unsupported by ME3. Cloud sync and offline files can interrupt loading. Individual DLL mods may have additional location requirements, and custom absolute paths inside mod configs may need updating after a transfer. [ME3 profile guidance](https://github.com/garyttierney/me3/blob/main/docs/user-guide/creating-mod-profiles.md)

Ringward checks GitHub at startup and on demand in **Settings → App updates**. The update status below ME3 opens the release notes and download. Installed copies verify the installer against the signed build attestation from Ringward’s release workflow on `main` before offering **Restart and install**. Portable copies open the ZIP download. Windows can still show an unknown-publisher prompt for the installer.

## Regulation merges

Ringward compares each mod’s regulation file against a vanilla baseline of the same version, then applies the differences to the installed game’s regulation. Independent edits combine. If two mods change the same field differently, Ringward shows the conflict before building and the later mod wins once you approve the load order.

A Smithbox CSV applies after that mod’s own binary regulation. Ringward identifies the target table from the filename or fields, with a manual table option for ambiguous files. Older binary regulations require their matching baseline. Incompatible edits are reported with the affected mod and table.

## Character presets, ReShade, and saves

| Character presets | ReShade | Save backups |
| --- | --- | --- |
| <img src="src/ui/assets/character-preset.png" width="310" alt="Import character JSON and manage in-game Favorites"> | <img src="src/ui/assets/reshade-preset.png" width="310" alt="ReShade setup and preset selection"> | <img src="src/ui/assets/save-backup.png" width="310" alt="Save backup history with restore controls"> |

- **Appearance.** Export JSON from [Elden Sliders](https://eldensliders.com/) or [Elden Bling Sliders](https://eldenblingsliders.com/), then import it under **Presets**. Close the game, select the PC save you play, and add the appearance to Favorites. Image-only slider guides can be viewed from the library and entered by hand.
- **ReShade.** Open **ReShade**, install the runtime, and select an imported preset. Ringward uses bundled shaders and textures and reports missing effects. **Uninstall ReShade** removes the managed runtime and shader collections while keeping your imported presets.
- **Saves.** Use **Save backups** for manual snapshots and restores. A restore makes a **Before restore** snapshot of your current saves first. The page can open your main save folder or the backups folder in File Explorer. Use **Profile settings** to control automatic backups and isolated saves.

## Build from source

Use Windows x64, Node.js 24, and the .NET 10 SDK.

```powershell
npm ci
npm test
npm run build:merge
npm start
```

Run `npm run build:unpacked` to package the app into `release/latest/win-unpacked`, or `npm run build` to create both the unpacked app and installer in `release/latest`. Each successful build replaces that folder, removing older build artifacts. A failed build keeps the previous successful build. Close Ringward before rebuilding if you are running it from that folder.

The merge build fetches pinned Smithbox reference assemblies. Set `SMITHBOX_DIR` to use an extracted Smithbox 2.2.6 release or `RINGWARD_DOTNET` to select a specific SDK executable.

### Publishing a release

1. Run `npm run changeset` on a feature branch and include the resulting note in the PR. Pick the version bump and describe the change from a user's perspective.
2. After changes merge to `main` and CI passes, Changesets opens or updates **Version Ringward** with the version bump, lockfile, and [changelog](CHANGELOG.md). [@changesets/changelog-github](https://changesets.dev/packages/changelog-github) links entries to commits, pull requests, and contributors when available. Review and merge the version PR through the usual branch protection checks.
3. The version bump on `main` triggers a Windows build. After it passes, GitHub Actions creates the tag and publishes the installer, portable ZIP, SHA-256 checksums, signed build attestation, and release notes from the changelog. The 0.x builds are development previews.

CI supplies `GITHUB_TOKEN` for changelog generation. To preview a release locally, set it in your shell and run `npm run version:release` in a disposable checkout. This command bumps the version and consumes pending changesets. Writing a changeset with `npm run changeset` requires no token.

The version PR requires **Allow GitHub Actions to create and approve pull requests** under **Settings → Actions → General → Workflow permissions**. Ringward's workflow creates the PR and leaves review and merge to maintainers. GitHub may require a maintainer to approve workflow runs on bot-created PRs. [Changesets automation](https://github.com/changesets/changesets/blob/main/docs/automating-changesets.md), [GitHub token behavior](https://docs.github.com/en/actions/concepts/security/github_token)

## Credits

Ringward uses [Mod Engine 3](https://github.com/garyttierney/me3) for offline loading, [Smithbox](https://github.com/vawser/Smithbox) for regulation definitions and file libraries, and [ReShade](https://reshade.me/) for visual effects. [ME3 Manager](https://github.com/2Pz/me3-manager) informed the profile and library workflows.
