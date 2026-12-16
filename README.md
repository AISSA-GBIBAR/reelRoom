# Reelroom

A personal Windows video library with two launch options. Both run the same interface and playback service on this PC and share folders, artwork, watch history, API settings and subtitle preferences.

## Choose how to open Reelroom

| Version | First setup | Launch |
| --- | --- | --- |
| Web | Extract the source ZIP to a permanent folder. Install Python 3.10+ with pip and Tk, then double-click `Install.cmd`. | **Reelroom** on your desktop opens the default browser. |
| Desktop | Run `dist/Reelroom-Setup.exe` on x64 Windows with the Microsoft Edge WebView2 Runtime and .NET Framework 4.6.2 or newer. Python and FFmpeg are bundled. | **Reelroom Desktop** on your desktop or Start menu opens a dedicated window. |

The installer is unsigned and installs for the current user under `%LOCALAPPDATA%\Programs\Reelroom`. It leaves the browser shortcut in place. To uninstall the desktop version, stop Reelroom in Settings, close the window, then use Windows Installed apps. The shared library data stays on disk. Install [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) if Windows reports it missing.

Select **Add video folder** and choose a folder. Repeat for other drives or folders. The first scan generates thumbnails in the background and can take time for a large collection.

## Using your library

- Click a movie, series or episode cover to open its details. Use the small play button in the lower-right corner to start or resume immediately. On a series cover it resumes the latest unfinished episode or plays the first unwatched episode available. Personal clips play directly. To use your Windows player, change **Settings → Open videos in** and save.
- Type in the library search box to see matching movies, series and episodes, with artwork and IMDb scores when available. Typing leaves your current page in place. Choose a row or use ↑, ↓ and Enter for details. Escape closes suggestions. Select Play or Resume when ready. Series details include season and episode choices. Back returns to the previous view. TMDB descriptions, genres and dates are cached after lookup.
- Click the pencil to change a title, category, year, episode details or cover. On a series card, the pencil edits a representative episode. The whole-series checkbox applies the cover to current episodes. Edit individual episodes inside the series. Changes stay in the library database.
- Use **Refresh** after adding or moving files. The desktop shortcut also checks for changes. If an external drive is offline, reconnect it and refresh. Removing a folder in Settings stops showing its files unless another selected folder includes them.
- Close the tab to leave the local service available. Choose **Settings → Stop Reelroom** to quit. Relaunch with the shortcut.

## Title pages

View the story, release date, director, creators, lead cast, production countries, genres, rating and vote count when available. Select **Read more** to expand long stories. **Watch trailer** and additional trailer links open a video inside Reelroom. **Full details on IMDb** opens the matched title.

Series details appear above the season tabs. Episodes show their file duration, even before playback. A time in minutes is a published TMDB runtime used when the file duration is unavailable. Refresh after reconnecting a drive to measure the actual files. Match TV folders such as `Show Name 2024` by series name and premiere year.

With online lookup configured, Reelroom checks the matched IMDb title page for public metadata and uses TMDB for additional credits, trailers and fallback descriptions. Some IMDb pages may not provide this data. The page identifies the available sources. Descriptions and links are cached locally for 30 days and retained for offline use. Trailers play in a dialog on the title page and require internet access. If the provider blocks embedded playback, the link below the video opens its website. Escape closes the dialog.

Hover over a poster for three seconds for a compact preview. Use **Play** or **Resume** for a local copy, or the magnifying glass to find releases for that film, series or episode.

## Streaming

Open **Streaming** for title search with poster and IMDb suggestions, trending films and series, top-rated lists, recent releases and genre shelves. Chart labels identify the data source. IMDb is preferred, with TMDB or Cinemeta available as fallbacks. Select a poster for information, trailers and episodes. Disconnected library cards open cached details with **Stream now** and **Find torrent**. Local files still use your preferred player.

The **Stream now** label appears when you hover over or focus a cover. It opens movie details or a series guide. Press Play on the details page or use the quick-play icon to connect automatically. Auto prefers 1080p with more reported seeds and peers, then lower resolutions, leaving 3K and 4K for last. If the first source is slow, one backup at the same quality can start connecting after three seconds. The player tries another source if playback stalls. Use the quality badge to lock playback to a listed resolution or return to Auto. The stacked server icon lets you override the selection before or during playback. Actual quality, available languages and buffering depend on peers and the source. The pale segment of the timeline shows the browser buffer. Audio settings, preview frames, queue, fullscreen, playback speed, SubDL and custom captions use the same in-app player. Automatic subtitles require an exact release match. Manual subtitle search is also available.

Streaming requires internet access and the libtorrent Python wheel included in requirements and the desktop build. Peers can see your IP address and receive pieces. Use only authorized media. Reelroom requests pieces around playback and seeks. Temporary storage can approach the size of the video. The service removes this cache on close, reaps inactive streams and cleans its stream-cache folders at startup. Watch history and subtitles stay local. Streaming history is separate from library files and appears after one minute. The × hides an entry without resetting its resume point.

The streaming code lives in `backend/streaming.py`, `frontend/scripts/streaming.js` and `frontend/styles/streaming.css`. Run `python -m tests.verify_streaming` to exercise a private, generated loopback torrent and browser playback.

## Watching in Reelroom

**View all** includes a separate section for unavailable files and their saved covers. On Home, the divider at the end of a row opens that section. Reconnecting a drive and refreshing restores playback. A **versions** badge opens the matching files and their paths. Deleting a version permanently removes the selected file after confirmation. Recognized film collections show your copies in release order. IMDb scores include the vote count when available.

Reelroom starts unfinished videos at zero until the saved position reaches one minute. From 01:00 onward, the cover shows **Resume**. Hover over the cover and choose **Start over** to replace the saved position after confirmation.

The × on a Continue Watching card hides it from that shelf. Opening the video again resumes from the saved position. The gear in the player controls the skip interval, playback speed, audio track, sound mode and subtitle appearance. **Video and audio information** lists the streams detected in the source file.

Hover over the timeline to preview a frame and click to seek. The clock shows elapsed time, full length and time remaining. The skip buttons and left/right arrow keys move five seconds by default. Change the interval in Settings. Press **F** to enter or leave fullscreen and **C** to toggle captions. Use the padlock to lock or unlock the controls.

**Next** opens the following local episode or movie. The bottom-center **Up next** arrow pauses playback while you browse covers. Closing the shelf restores the previous play or pause state. Closing a video saves its position. Movie and episode covers display **Resume** with the timestamp or **Completed** after playback reaches the end.

Choose **Library settings → Playback and subtitles → Subtitle appearance** to style captions before watching. The preview uses a sample background here and a paused frame inside the player. Appearance changes save as you change each control. Use **Save playback settings** for language, player and time intervals.

Open **Subtitles** to search SubDL or upload an SRT, VTT, ASS or SSA file. Arabic is the default language. Change it in Settings. On opening a movie or episode, Reelroom checks for a saved selection and a matching language file beside the video, then searches SubDL. Automatic downloads require a matching release filename. For other versions, select a result manually. Adjust caption size, color, background, opacity and width in the player settings. **Earlier** and **Later** shift the current track by half a second by default. The step is adjustable, and Reelroom remembers the offset for that file and language.

SubDL receives the title or IMDb ID and the season and episode numbers for TV. Its API key and selected subtitle cues are stored locally. Saved subtitles and uploaded files work offline.

### Choosing the sound

Open the player gear → **Audio & subtitles**. **Volume boost** is enabled by default in Reelroom. It adds 7 dB of gain after compression, compresses the louder passages and softens peaks. Start at a comfortable volume. Turn boost off and select Original mix for unprocessed dynamics. Choose a source track, then a sound mode. Check the Info button for the stream and the actual audio delivery. The source files stay unchanged.

| Mode | Best use |
| --- | --- |
| Original mix (default) | Preserve the original balance and dynamic range. |
| Cinema clarity | Gently reduce low-mid buildup, lift speech and treble, and limit peaks. Try this first for muffled dialogue. |
| Dialogue boost | Emphasize voices more strongly and reduce low rumble. |
| Night listening | Compress loud peaks for quieter viewing. |

Processing cannot restore missing source detail. Playback uses the browser decoder when possible. With **Original mix**, the player keeps compatible audio untouched, including while converting the picture. For other tracks it prefers lossless FLAC when supported, with high-bitrate AAC as a fallback. Conversion retains the source channel layout where the codec supports it. The speakers, Windows sound configuration and browser determine the channels you hear. Converting object-based audio can lose its spatial metadata. HDR output depends on browser, codec and screen support. Software conversion tone-maps supported HDR material to SDR.

The top-right **Info** button shows the source streams and how the current audio is delivered. The transparent controls along the bottom move between titles, skip by your chosen interval and play or pause. **Subtitle appearance** pauses the video and shows a live sample of the selected colors, background opacity, width and size. Closing the preview restores the previous playback state.

## Find torrents

Open **Find torrents** to browse trending and top titles. The genre selector ranks the current genre catalogue by IMDb score. Choose a poster or type a title and use the arrow keys and Enter to select a suggestion. Clear the field to return to browsing.

The Watch order shelf follows the first search match or the suggestion you select. Movie collections use TMDB release dates, including separately listed prequel and sequel collections with the same base name. Click a numbered poster to see releases. TV season covers select that season. The shelf requires TMDB access and at least two entries.

A Missing badge means no episode of that season is available on connected drives. Episode cards link to IMDb and show scores and vote totals from the IMDb ratings snapshot when published. Reelroom caches IMDb images as you browse, tries an episode still from MetaHub if needed, and keeps the episode number visible when artwork is unavailable.

YTS releases appear first by default. Filter by quality, listed language and source format (Blu-ray, WEB, HDTV, DVD, CAM / TS or Other), or switch sorting to seeds or file size. Formats are inferred from release tags. Open the information icon and expand folders to inspect file names, types and sizes when the torrent metadata is available. TV results skip season zero, episode zero and episodes with no releases. Choose **Full season packs only** to see torrents indexed for every numbered episode in a season. The estimated size sums the listed episode sizes. **Full season magnet** opens the whole torrent, which can include extras or additional seasons. **Episode magnet** passes a file index when available. Your Windows client controls selection, destination and automatic start.

**ⓘ** shows release language, audio and subtitle tags. When available, Reelroom retrieves torrent metadata from iTorrents, checks its info hash and lists each file and size. The file list can identify separate subtitle and audio files. Embedded tracks depend on the source video. Missing details appear as **Unlisted**. Add your download folder to Reelroom to index completed videos.

## Covers and privacy

Episodes use an episode still from TMDB or a frame from the local episode. The series poster appears on the series card. Hover over a local cover or focus it with the keyboard to reveal the play icon.

The Home banner shows movie duration or TV season details and rotates every 15 seconds when there is another available title. Use the arrow to advance immediately. Rotation pauses while a dialog is open or the browser tab is hidden.

Home and Settings show the total library file count. Category headings and shelf captions count titles available on connected drives, grouping duplicate versions and counting a show once if any episode is available. Each season button shows how many episodes are in the library, including disconnected drives. Series details show published totals separately. When online lookup is enabled, Reelroom streams IMDb’s compressed title.episode dataset during a scan at most weekly after a successful match, retaining numbered episodes and their IMDb IDs for matched series. TMDB adds episode names, dates and runtimes. Open a show and choose a season to see which episodes are on your drives, disconnected, upcoming or missing. **Find torrent** opens a search filtered to that episode. **Find full season** checks the whole season for packs. Neither action starts a download. TMDB supplies fallback totals when available.

Home tracks the movies and episodes you open in Reelroom. PotPlayer can resume from a saved position when its window displays the video filename. Other Windows players use their own resume settings. Mark a title as watched to finish it. After a completed episode, Home offers the next available episode in your library. With no viewing history, Home suggests a local title.

Four discovery shelves open titles on IMDb. Trending and recent releases refresh daily on a library scan. The all-time lists refresh weekly. Each shelf shows its source and update date. If IMDb's chart pages are unavailable, Reelroom ranks movies and series using IMDb ratings with at least 25,000 votes. This uses IMDb's streamed title catalogue, about 230 MB for an update. Trending can use growth in IMDb votes across two recent snapshots, or TMDB's weekly list. TMDB supplies recent premieres when IMDb release listings are unavailable. Saved lists and artwork work offline.

Use the left and right arrows beside each home-page row to scroll through its cards. A dimmed arrow means you have reached that end.

IMDb badges link directly to the matching movie, series, or episode in a new tab. Reelroom gets title IDs through TMDB and scores from the [IMDb non-commercial ratings dataset](https://developer.imdb.com/non-commercial-datasets/), intended for personal use. It caches the compressed snapshot locally and checks its age during scans. Ratings updates download a shared dataset. Opening a title page can send the matched title ID to IMDb. A missing match or score never falls back to a TMDB score. For ambiguous movie titles, Reelroom can compare the local runtime with TMDB's runtimes.

Without credentials, Reelroom uses saved covers and local frames. For online posters, enter a [TMDB API key or read access token](https://www.themoviedb.org/settings/api) in the sliders menu at the top right. Saving starts a refresh. You can also set TMDB_API_KEY before launching. The saved key is plain text in the local database.

TMDB receives inferred movie or series titles and movie years. Check classifications before enabling lookup if you have private filenames. The app does not upload videos or send full paths. This product uses the TMDB API but is not endorsed or certified by TMDB.

Recognition uses naming patterns. For example, Movies/Arrival (2016).mkv and Café/Season 1/Café.S01E02.Pilot.mp4 are easy to identify. Plain filenames may need manual categorization. Ambiguous poster matches keep a local frame. Unreadable videos get a title card. Reparse-point subfolders are skipped to avoid loops. Renames preserve edits when Windows supplies a stable file identity. Cross-drive moves may require correcting details again.

## Setup and storage

Keep the project folder in place. To reinstall or move it, stop the service, install Windows Python 3.10+ with Tk and pip, and double-click Install.cmd. Setup needs internet for missing packages. The imageio-ffmpeg package supplies FFmpeg. No separate web server is required.

The app listens only on 127.0.0.1 port 48372. The database, cached images and app.log are in %LOCALAPPDATA%\Reelroom. Stop the service before backing up this folder. Removed entries and artwork are retained for reconnection. If a video fails to launch, check its Windows default app and whether the drive is connected.

## Project structure and technologies

| Path | Responsibility |
| --- | --- |
| `app.py` | Browser entry point, packaged service and native folder picker dispatch. |
| `frontend/index.html` | Shared HTML5 interface, dialogs and video element. |
| `frontend/scripts/` | Vanilla JavaScript. `ui.js` manages library, navigation and search. `player.js` manages playback, progress and captions. `releases.js` manages catalogue and release browsing. |
| `frontend/styles/`, `frontend/assets/` | Responsive CSS by feature, icons and artwork. |
| `backend/server.py` | Python loopback HTTP server, static files, session and origin checks, JSON actions. |
| `backend/library.py` | SQLite catalogue, scan worker, classification, artwork, title details and IMDb data. Pillow processes images. |
| `backend/media.py`, `backend/playback.py` | FFmpeg stream inspection, playback preferences, browser streaming, conversion, audio filters and progress handling. |
| `backend/subtitles.py`, `backend/picker.py` | Subtitle selection, parsing, offsets and SubDL. Tk opens the native Windows folder dialog. |
| `backend/details.py` | Matched IMDb and TMDB metadata, cached credits, synopsis and trailer links. |
| `backend/discovery.py`, `backend/releases.py` | Discovery shelves, release searches, bencodepy torrent metadata checks and Windows magnet handoff. |
| `windows/` | PowerShell web shortcut and C# WinForms desktop host using WebView2. |
| `packaging/windows/` | Desktop build and NSIS per-user installer definition. |
| `tests/` | Isolated Chrome and WebView2 integration checks using Playwright and generated video files. |

The desktop host starts the bundled local service when needed and embeds the same page used by the browser. The service validates requests, reads local files and returns JSON, images or media streams. No Node.js server or cloud account is needed for local playback. Browser and WebView2 codec support may differ. External links use the Windows browser.

## Development and builds

Run from the extracted project root in PowerShell with x64 Python. Chrome is used for browser tests.

```powershell
python -m pip install -r requirements.txt
python app.py
```

For a separate test library set `REELROOM_HOME` to an empty directory and `REELROOM_PORT` to a free port in that shell before launching. Use `python app.py --no-browser` for service-only mode. Refresh the page for frontend changes. Stop the service and relaunch after backend changes.

```powershell
python -m pip install playwright pyinstaller==6.22.3
python -m tests.verify
python -m tests.verify_player
python packaging/windows/build.py
python -m tests.verify_desktop
python packaging/source.py
```

The Windows build uses curl.exe and tar.exe to fetch and unpack checksum-pinned WebView2 SDK and NSIS tools, the .NET Framework x64 C# compiler to build the host and PyInstaller to bundle the service. Intermediate files are in `build/`. Keep all files in `build/desktop/` together for local testing. Distribute `dist/Reelroom-Setup.exe` for desktop installation or `Reelroom.zip` for the browser and source code. The source archive excludes local settings, media, build products and credentials.

If the page loses its connection, reopen the shortcut. If artwork is missing, check the configured keys and connection, then Refresh. For failed scans, inspect `%LOCALAPPDATA%\Reelroompp.log`. Avoid sharing the database, logs or API keys publicly.
