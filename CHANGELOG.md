# Changelog

## 0.4.0

### Minor Changes

- [#15](https://github.com/marlonmarcello/ringward/pull/15) [`02eea88`](https://github.com/marlonmarcello/ringward/commit/02eea88eda52a3f14638635538af9c8a000e8354) Thanks [@marlonmarcello](https://github.com/marlonmarcello)! - Open Nexus pages from linked mods, review filename suggestions in bulk, and correct or dismiss links across profiles. Connect an optional Nexus key for background checksum matching, existing-library scans and cached mod details.
  
  Choose separate folders for mods and save backups. Imports move archives and folders into the library by default, with an option to keep the source. Existing mods move into readable lowercase folders under `mods`, alongside `archives` for original downloads. Linked rows open Nexus details and display cached titles and thumbnails when available.
  
  Click any mod row to manage it, open its extracted folder, or open and reveal its original archive from the footer. Reimporting a matching download restores a missing archive. The Loadout trash button asks before removing a mod from just the current profile.
  
  The Nexus downloads tab and `nxm://` handling have been removed. Use Manual download in your browser, then drop the archive into Ringward. Existing Nexus links stay in the library. Storage and startup logo settings now have shorter descriptions.
  
  Follow links to pull requests, commits, and contributors from the changelog and in-app release notes.

## 0.3.2

### Patch Changes

- 43e1b67: Condense the loadout header into the top bar with the active profile and mod counts, move file drops into Load order, and keep profile controls beside the mod list.

## 0.3.1

### Patch Changes

- db0a22c: Keep local build outputs in release/latest, replacing older artifacts after each successful build and preserving the previous build if packaging fails.

## 0.3.0

### Minor Changes

- 2b97887: Choose a Ringward data location in Settings. Transfer existing mods, profiles, ReShade settings, backups, and managed tools to another local folder or drive with verification and recovery if the drive is unavailable. Choose whether to keep a safety copy or remove verified original files after the transfer.

## 0.2.0

### Minor Changes

- aee97b0: Check GitHub for Ringward updates at startup or from Settings. Open the sidebar update status to read release notes, download the portable ZIP, or install a verified update on an installed copy of Ringward.

## 0.1.14

### Patch Changes

- 2d56ae8: Open the configured save directory when multiple Steam accounts have saves, including accounts that only have modded saves.
- 2d56ae8: Ringward now remembers its window size, position, and maximized state between launches.
- 2d56ae8: Windows releases now offer a setup wizard alongside the portable ZIP, with SHA-256 checksums for both downloads.

## 0.1.13

### Patch Changes

- b1cf9c9: Rename or delete save backups and open individual snapshot folders from Manage. Restore now preserves all current saves in a Before restore snapshot, and the Save backups page can open the main save folder directly.
- 05a978d: Enter a load-order position directly and apply it with Enter or by leaving the field. Asset overrides now show one row per mod, with load-order numbers and a winner for each file. Regulation review compares competing values side by side and groups source versions, CSV tables, and change counts in a separate inputs table.

## [0.1.12] - 2026-11-08

First GitHub release of Ringward for Steam Elden Ring on Windows x64.

- Manage separate gameplay profiles, drag to reorder mods, search or filter the library, and switch to the built-in Vanilla profile.
- Import ZIP, supported 7z or RAR, and extracted mods with asset detection, duplicate checks, and import diagnostics.
- Review competing regulation edits and build a merged `regulation.bin` from binary mods and Smithbox CSV patches.
- Import Elden Sliders and Elden Bling Sliders JSON, manage in-game Favorites, and open image-based slider guides.
- Back up and restore saves, isolate profile saves, and automatically back up saves before Favorites edits.
- Install ReShade, select visual presets independently of gameplay, and retain tutorial progress and preset changes.
- Use Nexus Mods file lookup and download integration in the development preview.
- Use the branded Windows app and control startup logos on ME3 launches.

[0.1.12]: https://github.com/marlonmarcello/ringward/releases/tag/v0.1.12
